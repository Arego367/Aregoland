/**
 * What may not be in the browser extension's bundle (3724, `13 Passwords
 * Module.md` 13.9). The extension runs a handful of the app's modules; four
 * hubs they import are put out by stand-ins (`extension/src/stand-ins/`), and
 * the build refuses a bundle that still reaches the app beyond them: the
 * core's WebAssembly, the app core, a locale, a stood-in module, the identity
 * hub or the P2P manager — or one that grew past {@link EXTENSION_MAX_BYTES}.
 *
 * Used by `vite.extension.config.ts` (the module graph) and
 * `scripts/build-extension.ts` (the packed folder); pure, so the smoke
 * `tests/extension-bundle-guard.smoke.mjs` drives it without a build.
 */

/** App module (repo-relative) → the extension's stand-in for it. */
export const EXTENSION_STAND_INS: Readonly<Record<string, string>> = {
  "src/app/lib/arego-code.ts": "extension/src/stand-ins/arego-code.ts",
  "src/app/lib/core/ice-hold-core.ts": "extension/src/stand-ins/ice-hold-core.ts",
  "src/app/lib/cross-owner-crypto.ts": "extension/src/stand-ins/cross-owner-crypto.ts",
  "src/app/lib/device-sync-link.ts": "extension/src/stand-ins/device-sync-link.ts",
  "src/app/lib/diagnostics.ts": "extension/src/stand-ins/diagnostics.ts",
  "src/app/lib/identities/haus-identity.ts": "extension/src/stand-ins/haus-identity.ts",
  "src/app/lib/identity-proof-state.ts": "extension/src/stand-ins/identity-proof-state.ts",
  "src/app/lib/learned-identity-keys.ts": "extension/src/stand-ins/learned-identity-keys.ts",
  "src/app/lib/mux-care.ts": "extension/src/stand-ins/mux-care.ts",
  "src/app/lib/passwords/domain-match.ts": "extension/src/stand-ins/domain-match.ts",
  "src/app/lib/native/bridge.ts": "extension/src/stand-ins/native-bridge.ts",
};

/**
 * The packed folder of one browser (`dist-extension/<browser>/`, icons and
 * manifest included) may hold at most this many bytes. Measured after the cut
 * (3724): 383 000 bytes (Chromium and Firefox alike, was 12 MB). Since 6785
 * the extension's own texts stand in the app's 27 languages — ~138 000 bytes,
 * once per package — which makes 521 000; the bound leaves ~25 % room for the
 * extension's own growth and is still far below anything of the app.
 */
export const EXTENSION_MAX_BYTES = 650_000;

const NEVER: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.wasm$/, "WebAssembly"],
  [/(^|\/)src\/app\/lib\/core\//, "the app core"],
  [/(^|\/)src\/i18n\/locales\//, "an app locale"],
  [/(^|\/)src\/app\/auth\/identity\.ts$/, "the identity hub"],
  [/(^|\/)src\/app\/lib\/p2p-manager\.ts$/, "the P2P manager"],
];

function plain(id: string, root: string): string {
  const path = id.split("?")[0].replace(/\\/g, "/");
  const base = root.replace(/\\/g, "/").replace(/\/?$/, "/");
  return path.startsWith(base) ? path.slice(base.length) : path;
}

/** One refusal per module of the graph that may not be in the extension. */
export function moduleRefusals(moduleIds: Iterable<string>, root: string): string[] {
  const refusals: string[] = [];
  for (const id of moduleIds) {
    const rel = plain(id, root);
    if (EXTENSION_STAND_INS[rel]) refusals.push(`${rel}: stood in by ${EXTENSION_STAND_INS[rel]}, yet bundled`);
    for (const [pattern, what] of NEVER) if (pattern.test(rel)) refusals.push(`${rel}: ${what} in the extension`);
  }
  return refusals;
}

/** One refusal per file that may not be packed, and one for a folder past the bound. */
export function folderRefusals(files: ReadonlyArray<{ path: string; size: number }>, maxBytes = EXTENSION_MAX_BYTES): string[] {
  const refusals: string[] = [];
  let total = 0;
  for (const f of files) {
    total += f.size;
    if (/\.wasm$/.test(f.path)) refusals.push(`${f.path}: WebAssembly in the extension`);
  }
  if (total > maxBytes) refusals.push(`${total} bytes — more than the extension's ${maxBytes} (scripts/extension-bundle-guard.ts)`);
  return refusals;
}
