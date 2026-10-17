/**
 * Build of the browser extension (597au): its own Rollup graph, apart from the
 * app's (`vite.config.ts`). Entries: the background (service worker / Firefox
 * background page) and the window. Output to `dist-extension/build`; the
 * packaging script (`scripts/build-extension.ts`) writes the manifests and one
 * zip per store from there.
 */
import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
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
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
