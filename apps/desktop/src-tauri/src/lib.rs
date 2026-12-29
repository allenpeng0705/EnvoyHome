use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use tauri::Manager;

mod app_update;
mod update_daemon;

#[cfg(target_os = "macos")]
mod dmg_cleanup;

struct DaemonState {
  child: Mutex<Option<Child>>,
  /// When the supervised child last started (boot grace for `/health` probes).
  child_spawned_at: Mutex<Option<Instant>>,
  /// Cooldown / rate-limit for logical (turn-stale) restarts.
  restart_gate: Mutex<RestartGate>,
}

struct RestartGate {
  last_restart: Option<Instant>,
  recent: Vec<Instant>,
}

impl RestartGate {
  fn new() -> Self {
    Self {
      last_restart: None,
      recent: Vec::new(),
    }
  }

  /// Allow at most 5 logical restarts / 15 min, and ≥60s between them.
  fn allow_logical_restart(&mut self) -> bool {
    let now = Instant::now();
    self.recent.retain(|t| now.duration_since(*t) < Duration::from_secs(15 * 60));
    if self.recent.len() >= 5 {
      return false;
    }
    if let Some(last) = self.last_restart {
      if now.duration_since(last) < Duration::from_secs(60) {
        return false;
      }
    }
    true
  }

  fn note_restart(&mut self) {
    let now = Instant::now();
    self.last_restart = Some(now);
    self.recent.push(now);
  }
}

#[derive(Debug)]
enum HealthProbe {
  Unreachable,
  Ok {
    active_turns: u64,
    suggest_restart: bool,
    managed_by_app: bool,
  },
}

fn health_http_port() -> u16 {
  std::env::var("ENVOYHOME_WS_PORT")
    .ok()
    .and_then(|s| s.parse::<u16>().ok())
    .unwrap_or(4780)
    .saturating_add(1)
}

/// Loopback HTTP GET /health — process-alive is not enough; body carries turn liveness.
fn probe_daemon_health(http_port: u16) -> HealthProbe {
  let Ok(addr) = format!("127.0.0.1:{http_port}").parse::<std::net::SocketAddr>() else {
    return HealthProbe::Unreachable;
  };
  let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_secs(2)) else {
    return HealthProbe::Unreachable;
  };
  let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
  let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
  let req = format!(
    "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{http_port}\r\nConnection: close\r\n\r\n"
  );
  if std::io::Write::write_all(&mut stream, req.as_bytes()).is_err() {
    return HealthProbe::Unreachable;
  }
  let mut buf = Vec::new();
  let _ = stream.read_to_end(&mut buf);
  let text = String::from_utf8_lossy(&buf);
  let Some(body) = text.split("\r\n\r\n").nth(1) else {
    return HealthProbe::Unreachable;
  };
  let Ok(v) = serde_json::from_str::<serde_json::Value>(body.trim()) else {
    // Old daemon: `{ok:true}` only — treat as reachable, not logically stale.
    if body.contains("\"ok\"") {
      return HealthProbe::Ok {
        active_turns: 0,
        suggest_restart: false,
        managed_by_app: true,
      };
    }
    return HealthProbe::Unreachable;
  };
  if v.get("ok").and_then(|x| x.as_bool()) != Some(true) {
    return HealthProbe::Unreachable;
  }
  // healthExtra threw — still reachable; do not logical-restart (managedBy unknown → fail closed).
  if v.get("healthExtraError").and_then(|x| x.as_bool()) == Some(true) {
    return HealthProbe::Ok {
      active_turns: 0,
      suggest_restart: false,
      managed_by_app: false,
    };
  }
  let active_turns = v
    .get("activeTurns")
    .and_then(|x| x.as_u64())
    .unwrap_or(0);
  let liveness = v.get("liveness");
  let suggest_restart = liveness
    .and_then(|l| l.get("suggestRestart"))
    .and_then(|x| x.as_bool())
    .unwrap_or(false)
    || liveness
      .and_then(|l| l.get("stale"))
      .and_then(|x| x.as_bool())
      .unwrap_or(false);
  let managed_by = v
    .get("managedBy")
    .and_then(|x| x.as_str())
    .unwrap_or("app");
  HealthProbe::Ok {
    active_turns,
    suggest_restart,
    managed_by_app: managed_by != "service",
  }
}

fn default_state_dir() -> PathBuf {
  let home = std::env::var_os("HOME")
    .or_else(|| std::env::var_os("USERPROFILE"))
    .map(PathBuf::from)
    .unwrap_or_else(|| PathBuf::from("."));
  home.join(".envoyhome")
}

/// Cap before rotating `logs/daemon.log` → `daemon.log.1` (EnvoyDev pattern).
const DAEMON_LOG_CAP_BYTES: u64 = 2 * 1024 * 1024;

fn open_daemon_log(state_dir: &Path) -> Option<File> {
  let dir = state_dir.join("logs");
  fs::create_dir_all(&dir).ok()?;
  let path = dir.join("daemon.log");
  if let Ok(metadata) = fs::metadata(&path) {
    if metadata.len() >= DAEMON_LOG_CAP_BYTES {
      let _ = fs::rename(&path, dir.join("daemon.log.1"));
    }
  }
  OpenOptions::new().create(true).append(true).open(path).ok()
}

fn resolve_daemon_js(app: &tauri::AppHandle) -> Option<PathBuf> {
  if let Ok(explicit) = std::env::var("ENVOYHOME_DAEMON_JS") {
    let p = PathBuf::from(explicit);
    if p.exists() {
      return Some(p);
    }
  }
  // Packaged installer (scripts/stage-desktop-bundle.mjs → resources/daemon/).
  // Prefer `.mjs` (always ESM). A legacy `envoyhome-daemon.js` copy is not staged.
  if let Ok(resource) = app.path().resource_dir() {
    for rel in [
      "daemon/main.mjs",
      "resources/daemon/main.mjs",
    ] {
      let candidate = resource.join(rel);
      if candidate.is_file() {
        return Some(candidate);
      }
    }
  }
  // Dev / local: prefer the live workspace daemon so a stale apps/desktop/dist-daemon
  // (installer payload) cannot mask missing npm deps like smol-toml.
  // Packaged installs already hit resources/daemon above.
  if let Ok(cwd) = std::env::current_dir() {
    let workspace_first = [
      "packages/daemon/dist/bin/envoyhome-daemon.js",
      "../packages/daemon/dist/bin/envoyhome-daemon.js",
      "../../packages/daemon/dist/bin/envoyhome-daemon.js",
      "../../../packages/daemon/dist/bin/envoyhome-daemon.js",
    ];
    let packaged_local = ["dist-daemon/main.mjs", "../dist-daemon/main.mjs"];
    let order: Vec<&str> = if cfg!(debug_assertions) {
      workspace_first
        .into_iter()
        .chain(packaged_local)
        .collect()
    } else {
      packaged_local
        .into_iter()
        .chain(workspace_first)
        .collect()
    };
    for rel in order {
      let candidate = cwd.join(rel);
      if candidate.exists() {
        return Some(candidate.canonicalize().unwrap_or(candidate));
      }
    }
  }
  None
}

/// Prefer `ENVOYHOME_NODE`, then the staged Node sidecar (installer), then PATH `node`.
fn resolve_node_exe(app: &tauri::AppHandle) -> PathBuf {
  if let Ok(raw) = std::env::var("ENVOYHOME_NODE") {
    let trimmed = raw.trim();
    if !trimmed.is_empty() {
      return PathBuf::from(trimmed);
    }
  }
  if let Ok(resource) = app.path().resource_dir() {
    for rel in [
      "node-runtime/bin/node",
      "node-runtime/node.exe",
      "resources/node-runtime/bin/node",
      "resources/node-runtime/node.exe",
    ] {
      let candidate = resource.join(rel);
      if candidate.is_file() {
        return candidate;
      }
    }
  }
  PathBuf::from("node")
}

/// Staged `resources/push/push-config.json` from `stage-desktop-bundle.mjs`.
/// The daemon loads it via `ENVOYHOME_PUSH_CONFIG` and resolves AuthKey / FCM
/// paths relative to that file's directory.
fn resolve_push_config(app: &tauri::AppHandle) -> Option<PathBuf> {
  if let Ok(explicit) = std::env::var("ENVOYHOME_PUSH_CONFIG") {
    let p = PathBuf::from(explicit.trim());
    if p.is_file() {
      return Some(p);
    }
  }
  if let Ok(resource) = app.path().resource_dir() {
    for rel in ["push/push-config.json", "resources/push/push-config.json"] {
      let candidate = resource.join(rel);
      if candidate.is_file() {
        return Some(candidate);
      }
    }
  }
  None
}

fn process_alive(pid: u32) -> bool {
  if pid == 0 {
    return false;
  }
  #[cfg(unix)]
  {
    Command::new("kill")
      .args(["-0", &pid.to_string()])
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status()
      .map(|s| s.success())
      .unwrap_or(false)
  }
  #[cfg(windows)]
  {
    Command::new("tasklist")
      .args(["/FI", &format!("PID eq {pid}"), "/NH"])
      .stdout(Stdio::piped())
      .stderr(Stdio::null())
      .output()
      .map(|o| String::from_utf8_lossy(&o.stdout).contains(&pid.to_string()))
      .unwrap_or(false)
  }
  #[cfg(not(any(unix, windows)))]
  {
    let _ = pid;
    false
  }
}

fn kill_pid(pid: u32, force: bool) {
  #[cfg(unix)]
  {
    let sig = if force { "-9" } else { "-TERM" };
    let _ = Command::new("kill")
      .args([sig, &pid.to_string()])
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status();
  }
  #[cfg(windows)]
  {
    let _ = force;
    let _ = Command::new("taskkill")
      .args(["/PID", &pid.to_string(), "/F"])
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status();
  }
}

fn wait_pid_exit(pid: u32) {
  for _ in 0..20 {
    if !process_alive(pid) {
      return;
    }
    thread::sleep(Duration::from_millis(50));
  }
  if process_alive(pid) {
    kill_pid(pid, true);
    thread::sleep(Duration::from_millis(100));
  }
}

/// Stop a leftover `managedBy=app` daemon from a prior launch so we always
/// boot the current `dist/` (otherwise RPCs like `home.startDemoHa` fail with
/// `version_too_low` against a stale process holding the claim port).
fn stop_stale_claim_daemon(state_dir: &PathBuf) {
  let claim_path = state_dir.join("daemon.claim.json");
  let Ok(raw) = fs::read_to_string(&claim_path) else {
    return;
  };
  let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
    return;
  };
  let managed = v.get("managedBy").and_then(|x| x.as_str()).unwrap_or("");
  if managed != "app" {
    return;
  }
  let Some(pid) = v.get("pid").and_then(|x| x.as_u64()).map(|p| p as u32) else {
    return;
  };
  if !process_alive(pid) {
    return;
  }
  eprintln!("EnvoyHome: replacing stale managed daemon pid={pid}");
  kill_pid(pid, false);
  wait_pid_exit(pid);
}

/// Claim files may live in a different state dir than this launch (dev cwd
/// `.envoyhome` vs `~/.envoyhome`). Sweep common locations before bind.
fn stop_stale_claim_daemons(primary: &PathBuf) {
  let mut dirs = vec![primary.clone()];
  dirs.push(default_state_dir());
  if let Ok(cwd) = std::env::current_dir() {
    dirs.push(cwd.join(".envoyhome"));
    if let Some(parent) = cwd.parent() {
      dirs.push(parent.join(".envoyhome"));
    }
  }
  let mut seen = std::collections::HashSet::new();
  for dir in dirs {
    let key = dir.to_string_lossy().to_string();
    if !seen.insert(key) {
      continue;
    }
    stop_stale_claim_daemon(&dir);
  }
}

/// If an orphan `envoyhome-daemon.js` still holds the default WS/HTTP ports
/// (claim missing or wrong state dir), free them so spawn does not EADDRINUSE-loop.
#[cfg(unix)]
fn stop_orphan_daemon_on_port(port: u16) {
  let output = Command::new("lsof")
    .args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-t"])
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .output();
  let Ok(out) = output else {
    return;
  };
  let text = String::from_utf8_lossy(&out.stdout);
  for line in text.lines() {
    let Ok(pid) = line.trim().parse::<u32>() else {
      continue;
    };
    if !process_alive(pid) {
      continue;
    }
    // Only reclaim our own binary — never kill unrelated listeners.
    let cmd = Command::new("ps")
      .args(["-p", &pid.to_string(), "-o", "command="])
      .stdout(Stdio::piped())
      .stderr(Stdio::null())
      .output()
      .ok()
      .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
      .unwrap_or_default();
    if !cmd.contains("envoyhome-daemon") {
      continue;
    }
    eprintln!("EnvoyHome: freeing port {port} held by orphan daemon pid={pid}");
    kill_pid(pid, false);
    wait_pid_exit(pid);
  }
}

/// Windows: reclaim default WS/HTTP ports from a prior `node … main.mjs` daemon (no `lsof`).
#[cfg(windows)]
fn stop_orphan_daemon_on_port(port: u16) {
  let Ok(out) = Command::new("netstat")
    .args(["-ano"])
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .output()
  else {
    return;
  };
  let text = String::from_utf8_lossy(&out.stdout);
  let needle = format!(":{port}");
  for line in text.lines() {
    let upper = line.to_uppercase();
    if !upper.contains("LISTENING") || !line.contains(&needle) {
      continue;
    }
    let Some(pid_str) = line.split_whitespace().last() else {
      continue;
    };
    let Ok(pid) = pid_str.parse::<u32>() else {
      continue;
    };
    if pid == 0 || !process_alive(pid) {
      continue;
    }
    let cmd = windows_process_command_line(pid);
    let lower = cmd.to_ascii_lowercase();
    let ours = lower.contains("main.mjs")
      || lower.contains("envoyhome-daemon")
      || lower.contains("envoyhome_daemon");
    if !ours {
      continue;
    }
    eprintln!("EnvoyHome: freeing port {port} held by orphan daemon pid={pid}");
    kill_pid(pid, false);
    wait_pid_exit(pid);
  }
}

#[cfg(not(any(unix, windows)))]
fn stop_orphan_daemon_on_port(_port: u16) {}

#[cfg(windows)]
fn windows_process_command_line(pid: u32) -> String {
  Command::new("wmic")
    .args([
      "process",
      "where",
      &format!("ProcessId={pid}"),
      "get",
      "CommandLine",
      "/VALUE",
    ])
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .output()
    .ok()
    .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    .unwrap_or_default()
}

fn spawn_daemon(app: &tauri::AppHandle) -> Result<(), String> {
  let Some(_starting) = update_daemon::enter() else {
    return Ok(());
  };
  let state = app.state::<DaemonState>();
  {
    let mut guard = state.child.lock().map_err(|e| e.to_string())?;
    if let Some(child) = guard.as_mut() {
      // Still running — keep supervising this child.
      match child.try_wait() {
        Ok(None) => return Ok(()),
        Ok(Some(status)) => {
          eprintln!("EnvoyHome: supervised daemon exited ({status}); respawning");
          *guard = None;
        }
        Err(err) => {
          eprintln!("EnvoyHome: daemon wait failed ({err}); respawning");
          *guard = None;
        }
      }
    }
  }

  let script =
    resolve_daemon_js(app).ok_or_else(|| {
      "envoyhome-daemon not found — run `pnpm --filter @envoyhome/daemon build` (dev) or `./scripts/build-desktop.sh` (installer), or set ENVOYHOME_DAEMON_JS".to_string()
    })?;
  let node = resolve_node_exe(app);

  let state_dir = std::env::var("ENVOYHOME_STATE_DIR")
    .map(PathBuf::from)
    .unwrap_or_else(|_| default_state_dir());

  stop_stale_claim_daemons(&state_dir);
  // Default ports from packages/daemon (ENVOYHOME_WS_PORT / HTTP = WS+1).
  let ws_port: u16 = std::env::var("ENVOYHOME_WS_PORT")
    .ok()
    .and_then(|s| s.parse().ok())
    .unwrap_or(4780);
  stop_orphan_daemon_on_port(ws_port);
  stop_orphan_daemon_on_port(ws_port.saturating_add(1));

  let log = open_daemon_log(&state_dir);
  let log_err = log.as_ref().and_then(|f| f.try_clone().ok());
  if let Some(mut banner) = log.as_ref().and_then(|f| f.try_clone().ok()) {
    let _ = writeln!(
      banner,
      "\n---- EnvoyHome daemon spawn {} ----\nnode={}\nscript={}\nstate_dir={}",
      chrono_like_now(),
      node.display(),
      script.display(),
      state_dir.display(),
    );
  }

  let bundle_dir = script.parent().map(|p| p.to_path_buf());

  let mut cmd = Command::new(&node);
  cmd
    // Oasis SDK executes ES-module page graphs in Node vm realms.
    .arg("--experimental-vm-modules")
    .arg(&script)
    .env("ENVOYHOME_STATE_DIR", &state_dir)
    .env("ENVOYHOME_DAEMON_JS", &script)
    .env("ENVOYHOME_MANAGED_BY", "app");
  if let Some(dir) = bundle_dir.as_ref() {
    cmd.env("ENVOYHOME_DAEMON_BUNDLE_DIR", dir);
  }
  cmd
    .stdin(Stdio::null())
    // Prefer file log (EnvoyDev pattern). Inherit only if the log file cannot open.
    .stdout(log.map(Stdio::from).unwrap_or_else(Stdio::null))
    .stderr(log_err.map(Stdio::from).unwrap_or_else(Stdio::inherit));
  // Packaged push credentials (APNs + FCM) — see scripts/stage-desktop-bundle.mjs.
  if let Some(push_config) = resolve_push_config(app) {
    cmd.env("ENVOYHOME_PUSH_CONFIG", &push_config);
  }
  // Windows: node.exe is a console subsystem binary. Without CREATE_NO_WINDOW,
  // a blank console flashes beside the GUI and dies with the crash-loop.
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
  }
  #[cfg(unix)]
  {
    use std::os::unix::process::CommandExt;
    cmd.process_group(0);
  }

  let child = cmd
    .spawn()
    .map_err(|e| format!("spawn daemon ({node:?}): {e}"))?;

  let mut guard = state.child.lock().map_err(|e| e.to_string())?;
  *guard = Some(child);
  if let Ok(mut at) = state.child_spawned_at.lock() {
    *at = Some(Instant::now());
  }
  Ok(())
}

fn boot_grace_over(state: &DaemonState) -> bool {
  let Ok(guard) = state.child_spawned_at.lock() else {
    return true;
  };
  let Some(started) = *guard else {
    return true;
  };
  let grace = if cfg!(windows) {
    Duration::from_secs(90)
  } else {
    Duration::from_secs(45)
  };
  started.elapsed() >= grace
}

/// Local timestamp for daemon.log banners (avoid a chrono dependency).
fn chrono_like_now() -> String {
  use std::time::SystemTime;
  match SystemTime::now().duration_since(SystemTime::UNIX_EPOCH) {
    Ok(d) => format!("unix_ms={}", d.as_millis()),
    Err(_) => "unix_ms=?".to_string(),
  }
}

/// Kill the supervised child so `spawn_daemon` will start a fresh process.
fn force_restart_supervised_daemon(app: &tauri::AppHandle, reason: &str) {
  eprintln!("EnvoyHome: restarting supervised daemon ({reason})");
  stop_daemon(app);
  // Free claim / ports from the just-killed child before respawn.
  let state_dir = std::env::var("ENVOYHOME_STATE_DIR")
    .map(PathBuf::from)
    .unwrap_or_else(|_| default_state_dir());
  stop_stale_claim_daemons(&state_dir);
  let ws_port: u16 = std::env::var("ENVOYHOME_WS_PORT")
    .ok()
    .and_then(|s| s.parse().ok())
    .unwrap_or(4780);
  stop_orphan_daemon_on_port(ws_port);
  stop_orphan_daemon_on_port(ws_port.saturating_add(1));
  if let Err(err) = spawn_daemon(app) {
    eprintln!("EnvoyHome: daemon restart failed: {err}");
  }
}

/// Keep the Node daemon alive for the life of the Settings window.
///
/// Two layers:
/// 1. Process exit → respawn (existing).
/// 2. Logical staleness — HTTP `/health` reachable but turn-path `suggestRestart`
///    (consecutive turn errors with no active turn) → kill + respawn with backoff.
///    Also restart when `/health` is unreachable while we still hold a child (wedged).
fn start_daemon_watchdog(app: tauri::AppHandle) {
  thread::spawn(move || {
    let mut unreachable_streak: u32 = 0;
    loop {
      thread::sleep(Duration::from_secs(2));
      if update_daemon::held() {
        unreachable_streak = 0;
        continue;
      }
      if let Err(err) = spawn_daemon(&app) {
        eprintln!("EnvoyHome: daemon watchdog: {err}");
        continue;
      }

      let http_port = health_http_port();
      match probe_daemon_health(http_port) {
        HealthProbe::Unreachable => {
          unreachable_streak = unreachable_streak.saturating_add(1);
          // Child may still be starting — give it a few probes.
          let has_child = app
            .state::<DaemonState>()
            .child
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false);
          let state = app.state::<DaemonState>();
          let min_streak = if boot_grace_over(&state) { 3 } else { 30 };
          if has_child && unreachable_streak >= min_streak && boot_grace_over(&state) {
            let mut gate = match state.restart_gate.lock() {
              Ok(g) => g,
              Err(_) => continue,
            };
            if gate.allow_logical_restart() {
              gate.note_restart();
              drop(gate);
              unreachable_streak = 0;
              force_restart_supervised_daemon(&app, "health unreachable");
            }
          }
        }
        HealthProbe::Ok {
          active_turns,
          suggest_restart,
          managed_by_app,
        } => {
          unreachable_streak = 0;
          if !managed_by_app {
            continue;
          }
          if !suggest_restart || active_turns > 0 {
            continue;
          }
          let state = app.state::<DaemonState>();
          let mut gate = match state.restart_gate.lock() {
            Ok(g) => g,
            Err(_) => continue,
          };
          if !gate.allow_logical_restart() {
            continue;
          }
          gate.note_restart();
          drop(gate);
          force_restart_supervised_daemon(&app, "turn-path stale (suggestRestart)");
        }
      }
    }
  });
}

fn stop_daemon(app: &tauri::AppHandle) {
  let state = app.state::<DaemonState>();
  if let Ok(mut guard) = state.child.lock() {
    if let Some(mut child) = guard.take() {
      let _ = child.kill();
      let _ = child.wait();
    }
  };
}

#[tauri::command]
fn daemon_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
  let state = app.state::<DaemonState>();
  let running = state.child.lock().map(|g| g.is_some()).unwrap_or(false);
  Ok(serde_json::json!({ "supervised": running }))
}

/// Native folder picker for Skills → path install.
#[tauri::command]
fn pick_skill_folder() -> Result<Option<String>, String> {
  let path = rfd::FileDialog::new()
    .set_title("Select skill folder")
    .pick_folder();
  Ok(path.map(|p| p.to_string_lossy().into_owned()))
}

/// Native folder picker for profile workspace root (Design §4.2.1).
/// Works on macOS / Windows / Linux (rfd). Starts in the user home directory
/// when available so “Add folder” is consistent across platforms.
#[tauri::command]
fn pick_workspace_folder() -> Result<Option<String>, String> {
  let mut dialog = rfd::FileDialog::new()
    .set_title("Select workspace folder (or computer root)");
  // HOME (Unix) / USERPROFILE (Windows) — avoid a new crate just for this.
  let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
  if let Some(home) = home {
    dialog = dialog.set_directory(home);
  }
  let path = dialog.pick_folder();
  Ok(path.map(|p| p.to_string_lossy().into_owned()))
}

/// Native file picker for a SKILL.md (or any .md) skill file.
#[tauri::command]
fn pick_skill_file() -> Result<Option<String>, String> {
  let path = rfd::FileDialog::new()
    .set_title("Select SKILL.md")
    .add_filter("Skill markdown", &["md"])
    .pick_file();
  Ok(path.map(|p| p.to_string_lossy().into_owned()))
}

/// Open http(s) URLs in the system browser (webview `target=_blank` is a no-op).
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
  let trimmed = url.trim();
  if trimmed.is_empty() {
    return Err("empty url".into());
  }
  let lower = trimmed.to_ascii_lowercase();
  if !(lower.starts_with("https://") || lower.starts_with("http://")) {
    return Err("only http(s) URLs allowed".into());
  }
  // Reject control chars and quoting tricks. Query `&` / `%` stay allowed for
  // real http(s) URLs — Windows must not route through unquoted `cmd /C start`.
  if trimmed.bytes().any(|b| b <= 0x1f || matches!(b, b';' | b'"' | b'\\' | b'|')) {
    return Err("url contains disallowed characters".into());
  }

  #[cfg(target_os = "macos")]
  {
    Command::new("open")
      .arg(trimmed)
      .spawn()
      .map_err(|e| format!("open: {e}"))?;
  }
  #[cfg(target_os = "linux")]
  {
    Command::new("xdg-open")
      .arg(trimmed)
      .spawn()
      .map_err(|e| format!("xdg-open: {e}"))?;
  }
  #[cfg(target_os = "windows")]
  {
    // Pass the URL via env so `&` / `%` / `^` in query strings cannot become
    // extra `cmd` tokens (Bugbot: cmd injection via open_external_url).
    Command::new("powershell.exe")
      .args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "Start-Process -FilePath $env:ENVOYHOME_OPEN_URL",
      ])
      .env("ENVOYHOME_OPEN_URL", trimmed)
      .spawn()
      .map_err(|e| format!("start: {e}"))?;
  }
  #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
  {
    return Err("open_external_url unsupported on this OS".into());
  }
  Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(DaemonState {
      child: Mutex::new(None),
      child_spawned_at: Mutex::new(None),
      restart_gate: Mutex::new(RestartGate::new()),
    })
    .invoke_handler(tauri::generate_handler![
      daemon_status,
      pick_skill_folder,
      pick_skill_file,
      pick_workspace_folder,
      open_external_url,
      app_update::app_product_version,
      app_update::check_app_update,
      app_update::install_app_update
    ])
    .setup(|app| {
      // macOS DMG: eject the installer volume (closes its Finder window) and offer to trash
      // the downloaded `.dmg`. Cannot run during the drag — only once the installed app opens.
      #[cfg(target_os = "macos")]
      dmg_cleanup::after_launch();

      update_daemon::resume_service();
      let handle = app.handle().clone();
      if let Err(err) = spawn_daemon(&handle) {
        eprintln!("EnvoyHome: daemon supervise skipped: {err}");
      }
      start_daemon_watchdog(handle);
      Ok(())
    })
    .on_window_event(|window, event| {
      if let tauri::WindowEvent::Destroyed = event {
        if window.label() == "main" {
          stop_daemon(window.app_handle());
        }
      }
    })
    .run(tauri::generate_context!())
    .expect("error while running EnvoyHome");
}
