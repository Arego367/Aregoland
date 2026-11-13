#!/usr/bin/env node
// Self-test of the bundle-split runtime probe (scripts/check-split-runtime.mjs,
// 1059b; screen check reworked at 3206 / P5-10). 3372j test gap.
//
// The probe serves dist/ and opens every lazy screen in the demo world; it
// counts a screen as open only when the app reports it in `data-screen`, no
// full-screen overlay covers it, and the root has text. A probe that never
// fires looks exactly like a green one — so this drives the LITERAL script on
// throwaway dist/ trees that imitate the app's two hooks (the demo swaps
// `window.localStorage` via Object.defineProperty, the app reads
// `aregoland_last_spot` and sets `data-screen`):
//
//   S1 every screen opens                       → exit 0
//   S2 one screen lands somewhere else           → exit 1, names the screen
//   S3 one screen is covered (data-vollbild)     → exit 1, says covered
//   S4 one screen throws                         → exit 1, names the error
//   S5 the precache cannot start the app offline → exit 1, offline probe
//
// Runs as:  node tests/check-split-runtime-selftest.mjs

import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../scripts/check-split-runtime.mjs");

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

/** The fake app's page: an empty root and one start chunk. */
const PAGE = `<!doctype html><html><body><div id="root"></div><script src="/assets/boot.js"></script></body></html>`;

/** The start chunk; `fault` = { screen, kind: 'elsewhere' | 'covered' | 'throws' } or null. */
function boot(fault) {
  return `
(() => {
  const fault = ${JSON.stringify(fault)};
  const demo = new URLSearchParams(location.search).has('demo');
  if (demo) {
    const mem = new Map();
    const store = { getItem: (k) => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k), clear: () => mem.clear(), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
    Object.defineProperty(window, 'localStorage', { value: store, configurable: true, writable: true });
  }
  let screen = 'dashboard';
  try { screen = JSON.parse(localStorage.getItem('aregoland_last_spot') || '{}').screen || 'dashboard'; } catch {}
  if (fault && fault.screen === screen) {
    if (fault.kind === 'elsewhere') screen = 'dashboard';
    if (fault.kind === 'covered') document.documentElement.dataset.vollbild = 'welcome';
    if (fault.kind === 'throws') setTimeout(() => { throw new Error('chunk eval order broke ' + screen); }, 0);
  }
  document.documentElement.dataset.screen = screen;
  document.getElementById('root').innerText = 'Screen ' + screen;
})();`;
}

function run({ fault = null, precacheBoot = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "split-selftest-"));
  const dist = join(dir, "dist");
  spawnSync("mkdir", ["-p", join(dist, "assets")]);
  writeFileSync(join(dist, "index.html"), PAGE);
  writeFileSync(join(dist, "assets", "boot.js"), boot(fault));
  const entries = [{ revision: "1", url: "index.html" }];
  if (precacheBoot) entries.push({ revision: null, url: "assets/boot.js" });
  writeFileSync(join(dist, "sw.js"), `self.__WB_MANIFEST=${JSON.stringify(entries)};`);
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8", timeout: 240_000 });
  rmSync(dir, { recursive: true, force: true });
  return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

const s1 = run();
ok(s1.status === 0 && /Bildschirme geoeffnet: (\d+)\/\1\b/.test(s1.out), `S1 every screen opens → green${s1.status ? ": " + s1.out.slice(-400) : ""}`);

const s2 = run({ fault: { screen: "cloud", kind: "elsewhere" } });
ok(s2.status === 1 && /cloud: nicht geoeffnet/.test(s2.out), "S2 a screen that lands elsewhere is red and named");

const s3 = run({ fault: { screen: "money", kind: "covered" } });
ok(s3.status === 1 && /money: verdeckt \(welcome\)/.test(s3.out), "S3 a covered screen is red");

const s4 = run({ fault: { screen: "diary", kind: "throws" } });
ok(s4.status === 1 && /diary: .*chunk eval order broke/.test(s4.out), "S4 a screen that throws is red with its error");

const s5 = run({ precacheBoot: false });
ok(s5.status === 1 && /Offline-Probe: der erste Bildschirm bleibt leer/.test(s5.out), "S5 a precache that cannot start the app is red");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncheck-split-runtime-selftest: all checks green");
