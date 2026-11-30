/**
 * Packages the browser extension (597au): runs the extension build, then for
 * each store writes the folder `dist-extension/<browser>/` (build + manifest +
 * icons) and the zip a store takes, `dist-extension/aregoland-tresor-<browser>-<version>.zip`.
 * The zip is made with the app's own writer (`src/app/lib/zip-writer.ts`) —
 * no third-party packer.
 *
 * Run: npx tsx scripts/build-extension.ts [--server=dev|live]   (default live)
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { buildLocales, buildManifest, type Browser } from "../extension/manifest";
import { ZipWriter } from "../src/app/lib/zip-writer";
import { folderRefusals } from "./extension-bundle-guard";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, "dist-extension");
const BUILD = join(OUT, "build");
const ICONS = join(ROOT, "public");
const version = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
const server = process.argv.includes("--server=dev") ? "dev" : "live";

// 597ax/597cv: each content script is its own build (one classic script), after the main one.
for (const [config, entry] of [["vite.extension.config.ts", ""], ["vite.extension-content.config.ts", "content"], ["vite.extension-content.config.ts", "webauthn-page"]]) {
  execFileSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--config", config], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, AREGOLAND_EXTENSION_SERVER: server, AREGOLAND_CONTENT_ENTRY: entry },
  });
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

/**
 * The icon in the sizes the stores want: the ones rendered from the app's
 * `icon.svg` (`scripts/extension-icons.ts`, 597r) first; a missing size is
 * named, not skipped.
 */
function copyIcons(target: string): void {
  for (const size of [16, 32, 48, 128]) {
    const rendered = join(ROOT, "extension/icons", `icon-${size}.png`);
    const candidates = [`icon-${size}.png`, `icon-${size}x${size}.png`, `favicon-${size}x${size}.png`, `pwa-${size}x${size}.png`];
    const found = existsSync(rendered) ? rendered : candidates.map((c) => join(ICONS, c)).find((p) => existsSync(p));
    const fallback = join(ICONS, "pwa-192x192.png");
    const src = found ?? (existsSync(fallback) ? fallback : null);
    if (!src) throw new Error(`no app icon for ${size}px in public/`);
    cpSync(src, join(target, `icon-${size}.png`));
  }
}

const browsers: Browser[] = ["chromium", "firefox"];
for (const browser of browsers) {
  const dir = join(OUT, browser);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(BUILD, dir, { recursive: true });
  copyIcons(dir);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(buildManifest(browser, version), null, 2) + "\n");
  // 5494: name and description per language (default_locale en).
  for (const [lang, messages] of Object.entries(buildLocales())) {
    mkdirSync(join(dir, "_locales", lang), { recursive: true });
    writeFileSync(join(dir, "_locales", lang, "messages.json"), JSON.stringify(messages, null, 2) + "\n");
  }
  // 3724: no WebAssembly, and not past the measured size — the app stays out.
  const refusals = folderRefusals(files(dir).map((f) => ({ path: relative(dir, f), size: statSync(f).size })));
  if (refusals.length) throw new Error(`[extension] ${browser} refused (3724):\n  ${refusals.join("\n  ")}`);
  const zip = new ZipWriter(new Date());
  for (const f of files(dir).sort()) zip.addFile(relative(dir, f).split("\\").join("/"), new Uint8Array(readFileSync(f)));
  const blob = zip.finish();
  // 597dh: a test build (host access everywhere) is named so — it must never reach a store.
  const testHosts = process.env.AREGOLAND_EXTENSION_TEST_HOSTS === "1";
  const target = join(OUT, `aregoland-tresor-${browser}-${version}${server === "dev" ? "-dev" : ""}${testHosts ? "-test" : ""}.zip`);
  writeFileSync(target, new Uint8Array(await blob.arrayBuffer()));
  console.log(`[extension] ${relative(ROOT, target)}`);
}
