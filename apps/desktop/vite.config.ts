/**
 * Browser-only Settings shell for local development (family `social:dev`).
 *
 * Source stays under `public/` + root `index.html` (vanilla JS — no React).
 * Release / Tauri still uses `scripts/bundle-frontend.mjs` → `ui-dist/`.
 *
 * Port **6174** — avoid EnvoyMesh Social (5173) and EnvoyCoder (6173).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, type Plugin } from "vite";

const desktopRoot = path.dirname(fileURLToPath(import.meta.url));

/** Map `/styles.css`, `/logo.png`, `/favicon.png` → files under `public/`. */
function publicStaticPlugin(): Plugin {
  const map: Record<string, string> = {
    "/styles.css": "/public/styles.css",
    "/logo.png": "/public/logo.png",
    "/favicon.png": "/public/favicon.png",
  };
  return {
    name: "envoyhome-public-static",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url?.split("?", 1)[0] ?? "";
        const dest = map[url];
        if (dest) req.url = dest + (req.url?.includes("?") ? "?" + req.url.split("?", 2)[1] : "");
        next();
      });
    },
  };
}

export default defineConfig({
  root: desktopRoot,
  // Do not use Vite `publicDir: "public"` — that would serve `public/app.js` as a
  // static file and skip transforming bare imports (`qrcode`, `marked`, …).
  publicDir: false,
  clearScreen: false,
  plugins: [publicStaticPlugin()],
  server: {
    host: "127.0.0.1",
    port: 6174,
    strictPort: true,
    open: false,
  },
  optimizeDeps: {
    include: ["qrcode", "marked", "isomorphic-dompurify", "yaml"],
  },
});
