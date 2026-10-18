/**
 * The extension's content scripts — built on their own, because a content
 * script is one classic script: no `import`, no shared chunks. Library mode,
 * IIFE, into the same `dist-extension/build` as the rest (run after
 * `vite.extension.config.ts`, which empties the folder). One build per script,
 * picked by `AREGOLAND_CONTENT_ENTRY`: `content` (597ax, the fill card) and
 * `webauthn-page` (597cv, the page's own world).
 */
import { defineConfig } from "vite";
import { resolve } from "node:path";

const entry = process.env.AREGOLAND_CONTENT_ENTRY ?? "content";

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
      entry: resolve(import.meta.dirname, `extension/src/${entry}.ts`),
      formats: ["iife"],
      name: entry === "content" ? "AregolandFill" : "AregolandWebauthn",
      fileName: () => `${entry}.js`,
    },
  },
});
