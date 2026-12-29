//! The daemon around an in-app update: stopped with its children and the background
//! service before the app is replaced, then started again.

use std::fs;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::Manager;

use crate::{default_state_dir, spawn_daemon, DaemonState};

static HELD: AtomicBool = AtomicBool::new(false);
/// Held while a daemon is being started, so stopping for an update cannot miss one.
static STARTING: Mutex<()> = Mutex::new(());

const STOP_GRACE: Duration = Duration::from_secs(10);

pub fn held() -> bool {
  HELD.load(Ordering::SeqCst)
}

/// Take this before starting the daemon. `None` while an update is being installed.
pub fn enter() -> Option<MutexGuard<'static, ()>> {
  let guard = STARTING.lock().unwrap_or_else(|e| e.into_inner());
  (!held()).then_some(guard)
}

fn state_dir() -> PathBuf {
  std::env::var("ENVOYHOME_STATE_DIR")
    .map(PathBuf::from)
    .unwrap_or_else(|_| default_state_dir())
}

fn service_marker() -> PathBuf {
  state_dir().join("update-service")
}

fn quiet(program: &str, args: &[&str]) -> Option<String> {
  let mut command = Command::new(program);
  command.args(args).stdin(Stdio::null()).stderr(Stdio::null());
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  let output = command.output().ok()?;
  output
    .status
    .success()
    .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

#[cfg(unix)]
fn alive(pid: u32) -> bool {
  quiet("ps", &["-o", "stat=", "-p", &pid.to_string()])
    .is_some_and(|stat| !stat.trim().is_empty() && !stat.trim().starts_with('Z'))
}

#[cfg(not(unix))]
fn alive(pid: u32) -> bool {
  quiet("tasklist", &["/FI", &format!("PID eq {pid}"), "/NH"]).is_some_and(|out| out.contains(&pid.to_string()))
}

fn wait_until_gone(pid: u32, grace: Duration) -> bool {
  let deadline = Instant::now() + grace;
  while alive(pid) {
    if Instant::now() >= deadline {
      return false;
    }
    thread::sleep(Duration::from_millis(100));
  }
  true
}

/// Stop a daemon and everything it started.
#[cfg(unix)]
fn stop_tree(pid: u32) {
  let id = pid.to_string();
  // Signal the process alone first so it can shut down, then clear its group.
  quiet("kill", &["-TERM", &id]);
  let exited = wait_until_gone(pid, STOP_GRACE);
  let group = format!("-{pid}");
  quiet("kill", &["-TERM", "--", &group]);
  if !exited {
    quiet("kill", &["-KILL", &id]);
  }
  thread::sleep(Duration::from_millis(300));
  quiet("kill", &["-KILL", "--", &group]);
  wait_until_gone(pid, Duration::from_secs(2));
}

#[cfg(not(unix))]
fn stop_tree(pid: u32) {
  quiet("taskkill", &["/PID", &pid.to_string(), "/T", "/F"]);
  wait_until_gone(pid, Duration::from_secs(5));
}

fn claim_pid(raw: &str) -> Option<u32> {
  let claim: serde_json::Value = serde_json::from_str(raw).ok()?;
  if claim.get("product")?.as_str()? != "EnvoyHome" {
    return None;
  }
  let pid = u32::try_from(claim.get("pid")?.as_u64()?).ok()?;
  (pid > 1).then_some(pid)
}

/// The pid a leftover claim names, when that pid still looks like our daemon.
fn leftover_daemon() -> Option<u32> {
  let pid = claim_pid(&fs::read_to_string(state_dir().join("daemon.claim.json")).ok()?)?;
  #[cfg(unix)]
  {
    let command = quiet("ps", &["-o", "command=", "-p", &pid.to_string()])?;
    (command.contains("main.mjs") || command.contains("envoyhome-daemon")).then_some(pid)
  }
  #[cfg(not(unix))]
  {
    let listing = quiet("tasklist", &["/FI", &format!("PID eq {pid}"), "/NH"])?;
    listing.to_ascii_lowercase().contains("node").then_some(pid)
  }
}

#[cfg(not(windows))]
fn unit_path() -> Option<PathBuf> {
  let (dir, name) = if cfg!(target_os = "macos") {
    ("Library/LaunchAgents", "sh.envoymesh.envoyhome.plist")
  } else if cfg!(target_os = "linux") {
    (".config/systemd/user", "envoyhome.service")
  } else {
    return None;
  };
  let root = match std::env::var_os("ENVOYHOME_SERVICE_DIR").filter(|v| !v.is_empty()) {
    Some(root) => PathBuf::from(root),
    None => PathBuf::from(std::env::var_os("HOME")?).join(dir),
  };
  Some(root.join(name)).filter(|path| path.is_file())
}

#[cfg(target_os = "macos")]
fn launchd_domain() -> Option<String> {
  Some(format!("gui/{}", quiet("id", &["-u"])?.trim()))
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn launchd_pid(listing: &str) -> Option<u32> {
  listing
    .lines()
    .find_map(|line| line.trim().strip_prefix("pid = "))
    .and_then(|pid| pid.trim().parse().ok())
    .filter(|pid| *pid > 1)
}

/// Running pid of the installed background service.
fn service_pid() -> Option<u32> {
  if std::env::var("ENVOYHOME_SERVICE_DRY_RUN").as_deref() == Ok("1") {
    return None;
  }
  #[cfg(target_os = "macos")]
  {
    unit_path()?;
    let target = format!("{}/sh.envoymesh.envoyhome", launchd_domain()?);
    launchd_pid(&quiet("launchctl", &["print", &target])?)
  }
  #[cfg(target_os = "linux")]
  {
    unit_path()?;
    quiet("systemctl", &["--user", "show", "envoyhome.service", "--property=MainPID", "--value"])?
      .trim()
      .parse()
      .ok()
      .filter(|pid: &u32| *pid > 1)
  }
  #[cfg(not(any(target_os = "macos", target_os = "linux")))]
  None
}

fn stop_service(pid: u32) {
  #[cfg(target_os = "macos")]
  if let Some(domain) = launchd_domain() {
    quiet("launchctl", &["bootout", &format!("{domain}/sh.envoymesh.envoyhome")]);
  }
  #[cfg(target_os = "linux")]
  quiet("systemctl", &["--user", "stop", "envoyhome.service"]);
  if !wait_until_gone(pid, STOP_GRACE) {
    stop_tree(pid);
  }
}

fn start_service() -> bool {
  #[cfg(target_os = "macos")]
  if let (Some(unit), Some(domain)) = (unit_path(), launchd_domain()) {
    let unit = unit.to_string_lossy();
    return quiet("launchctl", &["bootstrap", &domain, &unit]).is_some()
      || quiet("launchctl", &["kickstart", &format!("{domain}/sh.envoymesh.envoyhome")]).is_some();
  }
  #[cfg(target_os = "linux")]
  if unit_path().is_some() {
    return quiet("systemctl", &["--user", "start", "--no-block", "envoyhome.service"]).is_some();
  }
  false
}

pub fn stop(app: &tauri::AppHandle, current: &str) {
  let _guard = STARTING.lock().unwrap_or_else(|e| e.into_inner());
  HELD.store(true, Ordering::SeqCst);

  let marker = service_marker();
  let _ = fs::remove_file(&marker);
  if let Some(pid) = service_pid() {
    let _ = fs::create_dir_all(state_dir());
    let _ = fs::write(&marker, current);
    stop_service(pid);
  }

  let state = app.state::<DaemonState>();
  let child = state.child.lock().ok().and_then(|mut slot| slot.take());
  if let Some(mut child) = child {
    if matches!(child.try_wait(), Ok(None)) {
      stop_tree(child.id());
    }
    let _ = child.kill();
    let _ = child.wait();
  }
  if let Some(pid) = leftover_daemon() {
    stop_tree(pid);
  }
}

/// Start the background service again if an update stopped it.
pub fn resume_service() {
  let marker = service_marker();
  if !marker.exists() {
    return;
  }
  let _ = fs::remove_file(marker);
  if !start_service() {
    return;
  }
  // Give the service time to claim the port before this app starts its own daemon.
  let claim = state_dir().join("daemon.claim.json");
  let deadline = Instant::now() + Duration::from_secs(10);
  while Instant::now() < deadline {
    if let Some(pid) = service_pid() {
      if fs::read_to_string(&claim).ok().as_deref().and_then(claim_pid) == Some(pid) {
        return;
      }
    }
    thread::sleep(Duration::from_millis(100));
  }
}

pub fn restore(app: &tauri::AppHandle) {
  resume_service();
  HELD.store(false, Ordering::SeqCst);
  if let Err(err) = spawn_daemon(app) {
    eprintln!("EnvoyHome: daemon restart after a failed update: {err}");
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reads_only_our_claim() {
    assert_eq!(claim_pid(r#"{"product":"EnvoyHome","pid":42}"#), Some(42));
    assert_eq!(claim_pid(r#"{"product":"Other","pid":42}"#), None);
    assert_eq!(claim_pid(r#"{"product":"EnvoyHome","pid":0}"#), None);
    assert_eq!(claim_pid("not json"), None);
  }

  #[test]
  fn reads_the_launchd_pid() {
    assert_eq!(launchd_pid("gui/501/x = {\n\tstate = running\n\tpid = 812\n}"), Some(812));
    assert_eq!(launchd_pid("gui/501/x = {\n\tstate = not running\n}"), None);
  }
}
