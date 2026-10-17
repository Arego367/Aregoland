/**
 * Build of the browser extension (597au): its own Rollup graph, apart from the
 * app's (`vite.config.ts`). Entries: the background (service worker / Firefox
 * background page) and the window. Output to `dist-extension/build`; the
 * packaging script (`scripts/build-extension.ts`) writes the manifests and one
 * zip per store from there.
 */
import { defineConfig } from "vite";
import { resolve } from "node:path";

/**
 * 597av: which server the extension talks to — `dev` (dev.aregoland.eu) or
 * `live` (app.aregoland.eu); the end-to-end test sets a full local origin.
 */
const origin = process.env.AREGOLAND_EXTENSION_ORIGIN
  ?? (process.env.AREGOLAND_EXTENSION_SERVER === "dev" ? "https://dev.aregoland.eu" : "https://app.aregoland.eu");

export default defineConfig({
  define: {
    __AREGOLAND_ORIGIN__: JSON.stringify(origin),
    // The app's signaling line (`server-base.ts` signalingWsUrl) reads this override.
    "import.meta.env.VITE_SIGNALING_URL": JSON.stringify(`${origin.replace(/^http/, "ws")}/ws-signal`),
  },
  root: resolve(import.meta.dirname, "extension/src"),
  base: "./",
  publicDir: false,
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  build: {
    outDir: resolve(import.meta.dirname, "dist-extension/build"),
    emptyOutDir: true,
    target: "es2022",
    modulePreload: false,
    // Store reviewers read the code: no minification, no eval-like transforms.
    minify: false,
    sourcemap: false,
    rollupOptions: {
      input: {
        background: resolve(import.meta.dirname, "extension/src/background.ts"),
        popup: resolve(import.meta.dirname, "extension/src/popup.html"),
        // Chrome's offscreen document for the engine (Firefox runs it in the background page).
        engine: resolve(import.meta.dirname, "extension/src/engine.html"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
