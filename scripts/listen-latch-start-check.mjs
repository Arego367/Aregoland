#!/usr/bin/env node
// LISTEN LATCH AT START — does the BUILT app, with a fresh account, open its
// listen latch? (cover sheet 5897, follow-up of 5819.)
//
// WHY. On 04.12.2026 a build landed in which EVERY start ended with the listen
// latch shut (5819: a value pot's stamp key missing in core STAMP_KEYS, so
// `initSyncEngine` threw inside `BackgroundPiece`). The app built, the signaling
// server started — scripts/build-start-check.sh was green, and the build went
// out. No message reached anybody until the fix. The failure is not a crash the
// build can see: the piece reports it (`reportListenSetupFailure`, a
// console.warn the production build drops) and the latch simply stays shut.
//
// WHAT IT DOES. Serves the built `dist/` from a throwaway local port (a few
// lines of node:http, SPA fallback), opens it in headless Chromium, creates an
// account the way a person does (welcome → consent → „new account" → level
// choice) and then waits for exactly one of two window events from
// src/app/lib/listen-latch.ts:
//   · `aregoland-listen-latch-open`    → GREEN, exit 0;
//   · `aregoland-listen-setup-failed`  → RED, exit 1 (the 5819 class);
// neither within LATCH_BUDGET_MS → RED too: the latch counts as „stuck"
// (LISTEN_LATCH_WATCH_MS, 30 s, is the app's own bound for that).
//
// NOTHING LEAVES THE MACHINE. Every request that is not to the local port is
// aborted and every WebSocket closed, so the check never creates an account on
// a real server. The id collision question is answered „free" locally — the
// one answer account creation waits for. The latch opens on local setup alone
// (BackgroundPiece step 7 comes after registration, not after a connection).
//
// TEXTS FROM THE LOCALE, NOT FROM HERE. The buttons are found by their German
// text read from src/i18n/locales/de.json by key, so a wording change does not
// turn this red; a missing key or a step that never shows does, with its name.
//
//   node scripts/listen-latch-start-check.mjs [--dist dist] [--url http://…]
// --url measures a running server instead (a dev server, for the counter-test
// with a broken source); without it `--dist` (default `dist`) is served.
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const LATCH_BUDGET_MS = 45_000;
const STEP_MS = 30_000;
const say = (s) => console.log(`[listen-latch-start] ${s}`);
const red = (s) => {
  say(`RED — ${s}`);
  process.exitCode = 1;
};

// ── the texts, by key ─────────────────────────────────────────────────────
const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
const text = (key) => {
  const v = key.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), de);
  if (typeof v !== "string") throw new Error(`de.json has no text for ${key}`);
  return v;
};
const T = {
  welcome: text("onboarding.welcomeTitle"),
  consent: text("onboarding.consentCheckbox"),
  consentContinue: text("onboarding.consentContinue"),
  newAccount: text("onboarding.doorEudiTitle"),
  levelTitle: text("settings.fskChoiceTitle"),
  levelContinue: text("settings.fskChoiceContinue"),
  levelAnyway: text("settings.fskChoiceContinueAnyway"),
};

// ── the built app on a local port ─────────────────────────────────────────
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff",
  ".txt": "text/plain", ".mp3": "audio/mpeg", ".ogg": "audio/ogg",
};
async function serveDist(dir) {
  const root = resolve(dir);
  if (!existsSync(join(root, "index.html"))) throw new Error(`${root}/index.html missing — build first`);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = resolve(root, "." + path);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      // A file that is not there is a 404 when it has an extension (an asset),
      // the app shell otherwise (a client route).
      if (extname(path)) { res.writeHead(404).end(); return; }
      file = join(root, "index.html");
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

// ── the browser (installed on first need) ─────────────────────────────────
async function launch() {
  const { chromium } = await import("@playwright/test");
  try {
    return await chromium.launch({ headless: true });
  } catch (e) {
    if (!/Executable doesn't exist|playwright install/i.test(String(e?.message))) throw e;
    say("no Chromium for Playwright on this machine — installing it once (npx playwright install chromium)");
    execFileSync("npx", ["playwright", "install", "chromium"], { stdio: "inherit" });
    return await chromium.launch({ headless: true });
  }
}

const started = Date.now();
let served = null;
let browser = null;
try {
  const url = arg("--url", null) ?? (served = await serveDist(arg("--dist", "dist"))).url;
  say(`app: ${url}${served ? ` (served from ${arg("--dist", "dist")})` : ""}`);
  browser = await launch();
  const context = await browser.newContext();
  const origin = new URL(url).origin;
  await context.addInitScript(() => {
    localStorage.setItem("aregoland_language", "de");
    const seen = { open: false, failed: false };
    window.__listenLatchSeen = seen;
    window.addEventListener("aregoland-listen-latch-open", () => { seen.open = true; });
    window.addEventListener("aregoland-listen-setup-failed", () => { seen.failed = true; });
  });
  let aborted = 0;
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin) return route.continue();
    if (u.pathname.includes("/identity/id-taken")) {
      return route.fulfill({ contentType: "application/json", body: '{"taken":false}' });
    }
    aborted++;
    return route.abort();
  });
  await context.routeWebSocket(/.*/, (ws) => ws.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      throw new Error(`step „${name}" did not happen: ${String(e?.message ?? e).split("\n")[0]}`);
    }
  };
  await page.goto(url);
  await step("welcome", () => page.getByText(T.welcome).first().waitFor({ timeout: STEP_MS }));
  await step("consent", async () => {
    await page.getByText(T.consent).first().click({ timeout: STEP_MS });
    await page.getByRole("button", { name: T.consentContinue }).first().click({ timeout: STEP_MS });
  });
  await step("new account", () => page.getByText(T.newAccount).first().click({ timeout: STEP_MS }));
  say(`account asked for (${Math.round((Date.now() - started) / 1000)} s)`);

  // From here: the latch's verdict, taking the level choice if it stands.
  const seen = () => page.evaluate(() => window.__listenLatchSeen);
  const level = page.getByRole("heading", { name: T.levelTitle });
  const anyway = page.getByRole("button", { name: T.levelAnyway });
  const until = Date.now() + LATCH_BUDGET_MS;
  let verdict = null;
  while (Date.now() < until) {
    const s = await seen().catch(() => null);
    if (s?.failed) { verdict = "failed"; break; }
    if (s?.open) { verdict = "open"; break; }
    if (await level.isVisible().catch(() => false)) {
      await page.getByRole("button", { name: T.levelContinue }).first().click({ timeout: 5_000 }).catch(() => {});
    }
    if (await anyway.isVisible().catch(() => false)) await anyway.click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
  const secs = Math.round((Date.now() - started) / 1000);
  if (verdict === "open") {
    say(`GREEN — the listen latch opened with a fresh account (${secs} s; ${aborted} outside requests kept local)`);
  } else if (verdict === "failed") {
    red(`aregoland-listen-setup-failed fired: the receive setup threw, the shared line stays shut on every start (the 5819 class). Page errors: ${pageErrors.join(" | ") || "none"}`);
  } else {
    red(`the listen latch did not open within ${LATCH_BUDGET_MS / 1000} s of creating an account and no failure was reported (stuck). Page errors: ${pageErrors.join(" | ") || "none"}`);
  }
} catch (e) {
  red(String(e?.message ?? e));
} finally {
  await browser?.close().catch(() => {});
  served?.server.close();
}
