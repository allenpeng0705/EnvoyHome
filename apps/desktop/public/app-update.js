/** Download and install the offered desktop update, reporting progress. */

/**
 * @param {{
 *   bridge: any,
 *   t: (key: string, vars?: object) => string,
 *   show: (message: string) => void,
 *   version: string,
 * }} deps
 * @returns {Promise<{ ok: true } | { ok: false, message: string }>}
 */
export async function installAppUpdate({ bridge, t, show, version }) {
  show(t("appUpdate.downloading", { percent: 0 }));
  let unlisten;
  try {
    unlisten = await bridge.event?.listen?.("app-update-progress", ({ payload }) => {
      const { phase, percent } = payload ?? {};
      if (phase === "installing") show(t("appUpdate.installing"));
      else if (phase === "relaunching") show(t("appUpdate.relaunching"));
      else if (phase === "downloading") {
        show(typeof percent === "number" ? t("appUpdate.downloading", { percent }) : t("appUpdate.downloadingUnknown"));
      }
    });
    await bridge.core.invoke("install_app_update", { version });
    return { ok: true };
  } catch (err) {
    unlisten?.();
    unlisten = undefined;
    console.warn("install_app_update failed", err);
    const key = err?.stage === "download" ? "appUpdate.downloadFailed" : "appUpdate.installFailed";
    return { ok: false, message: t(key) };
  } finally {
    unlisten?.();
  }
}
