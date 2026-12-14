/**
 * Pure Strata local-engine UI rules (desktop + tests).
 * @typedef {Record<string, unknown>} StrataStatus
 */

/**
 * @param {StrataStatus|undefined|null} st
 * @returns {"install"|"start"|"starting"|"stop"|"none"|"busy"}
 */
export function strataPrimaryAction(st) {
  if (!st || typeof st !== "object") return "none";
  if (st.borrowed) return "none";
  if (!st.cliInstalled) return "install";
  if (!st.packReady) return "none";
  const busy = st.operationInProgress === true;
  const sel = st.providerSelected === true;
  const run = st.running === true;
  if (busy) {
    const dl =
      st.download && typeof st.download === "object" ? st.download : null;
    const starting = st.phase === "starting" || dl?.phase === "starting";
    return starting ? "starting" : "busy";
  }
  if (sel && run) return "stop";
  return "start";
}

/** @param {StrataStatus|undefined|null} st */
export function strataUninstallVisible(st) {
  if (!st || typeof st !== "object") return false;
  if (!st.cliInstalled || st.operationInProgress) return false;
  if (st.running || st.providerSelected) return false;
  return true;
}

/** @param {StrataStatus|undefined|null} st */
export function strataInstallVisible(st) {
  if (!st || typeof st !== "object") return false;
  return Boolean(!st.borrowed && !st.operationInProgress && !st.cliInstalled);
}

/** @param {StrataStatus|undefined|null} st */
export function strataSummaryInUse(st) {
  if (!st || typeof st !== "object") return false;
  return Boolean(st.providerSelected && st.running);
}

/** @param {StrataStatus|undefined|null} st */
export function strataServingAwaitingSelect(st) {
  if (!st || typeof st !== "object") return false;
  return Boolean(
    st.packReady && st.running && !st.providerSelected && !st.borrowed,
  );
}

/**
 * Merge partial WS progress onto last full getStrataStatus snapshot.
 * @param {StrataStatus|undefined|null} st
 * @param {StrataStatus|undefined|null} lastFull
 */
export function mergeStrataStatusForActions(st, lastFull) {
  if (!st || typeof st !== "object") return st;
  if (typeof st.cliInstalled === "boolean") return st;
  if (!lastFull || typeof lastFull !== "object") return st;
  return {
    ...lastFull,
    ...st,
    running:
      typeof st.running === "boolean" ? st.running : lastFull.running,
    providerSelected:
      typeof st.providerSelected === "boolean"
        ? st.providerSelected
        : lastFull.providerSelected,
    operationInProgress:
      typeof st.operationInProgress === "boolean"
        ? st.operationInProgress
        : lastFull.operationInProgress,
  };
}

/**
 * Models-tab “Chat engine” badge — managed locals only (V-LLM-13).
 * @param {{ id?: string, kind?: string, placement?: string, enabled?: boolean }} p
 * @param {StrataStatus|undefined|null} strataStatus
 * @param {Record<string, unknown>|undefined|null} localEngine
 */
export function isLocalChatEngineProvider(p, strataStatus, localEngine) {
  if (!p || p.enabled !== true) return false;
  const kind = String(p.kind || "");
  const place = String(p.placement || "");
  if (kind.startsWith("cloud_") || place === "cloud") return false;
  const id = String(p.id || "");
  const strataChatActive = Boolean(
    strataStatus?.providerSelected === true && strataStatus?.running === true,
  );
  if (id === "envoyhome-strata") return strataChatActive;
  if (strataChatActive) return false;
  if (id === "envoyhome-local") {
    return (
      localEngine?.enabled === true &&
      localEngine?.healthy === true &&
      localEngine?.mode === "spawn"
    );
  }
  if (id === "ollama") {
    return (
      localEngine?.enabled === true && localEngine?.mode === "ollama"
    );
  }
  return false;
}

/** @param {StrataStatus|undefined|null} st */
export function strataChatEngineSignature(st) {
  if (!st || typeof st !== "object") return "";
  return `${st.providerSelected === true ? 1 : 0}:${st.running === true ? 1 : 0}`;
}