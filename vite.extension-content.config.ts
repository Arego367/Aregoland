/**
 * The extension's content script (597ax) — built on its own, because a content
 * script is one classic script: no `import`, no shared chunks. Library mode,
 * IIFE, into the same `dist-extension/build` as the rest (run after
 * `vite.extension.config.ts`, which empties the folder).
 */
import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(import.meta.dirname, "extension/src"),
  publicDir: false,
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  build: {
    outDir: resolve(import.meta.dirname, "dist-extension/build"),
    emptyOutDir: false,
    target: "es2022",
    // Store reviewers read the code: no minification.
    minify: false,
    sourcemap: false,
    lib: {
      entry: resolve(import.meta.dirname, "extension/src/content.ts"),
      formats: ["iife"],
      name: "AregolandFill",
      fileName: () => "content.js",
    },
  },
});
