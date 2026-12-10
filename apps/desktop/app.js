/**
 * Vite-only entry shim. `index.html` loads `/app.js` for both Vite and the
 * esbuild → ui-dist path; release bundling still uses `public/app.js` directly.
 */
import "./public/app.js";
