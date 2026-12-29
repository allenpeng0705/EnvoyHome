import { test } from "node:test";
import assert from "node:assert/strict";
import { installAppUpdate } from "../public/app-update.js";
import en from "../public/i18n/en.js";

const t = (key, vars = {}) => en[key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name]));

function shell(install) {
  let handler;
  const state = { unlistened: false, calls: [] };
  const bridge = {
    core: {
      invoke: async (command, args) => {
        state.calls.push([command, args]);
        return install((payload) => handler?.({ payload }));
      },
    },
    event: {
      listen: async (_, next) => {
        handler = next;
        return () => {
          state.unlistened = true;
        };
      },
    },
  };
  return { bridge, state };
}

test("installs the chosen version and reports progress", async () => {
  const { bridge, state } = shell((emit) => {
    emit({ phase: "downloading", percent: 55 });
    emit({ phase: "installing", percent: null });
  });
  const shown = [];
  const result = await installAppUpdate({ bridge, t, show: (m) => shown.push(m), version: "0.8.0" });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(state.calls, [["install_app_update", { version: "0.8.0" }]]);
  assert.ok(shown.some((m) => m.includes("55%")));
  assert.equal(shown.at(-1), en["appUpdate.installing"]);
  assert.equal(state.unlistened, true);
});

test("explains download and install failures", async () => {
  for (const [stage, key] of [["download", "downloadFailed"], ["install", "installFailed"]]) {
    const { bridge, state } = shell(() => {
      throw { stage, detail: "x" };
    });
    const result = await installAppUpdate({ bridge, t, show: () => {}, version: "0.8.0" });
    assert.deepEqual(result, { ok: false, message: en[`appUpdate.${key}`] });
    assert.equal(state.unlistened, true);
  }
});
