import { test, expect, chromium, type Page, type BrowserContext } from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The browser extension pairs as a vault device and gets the vault (597av),
 * end to end: a real signaling server, an own FULL device (a browser page
 * running the app's own code with an account), and the real extension built
 * against that server, loaded in Chromium.
 *
 *   1. the extension shows its `AG1v:` code; the full device registers it and
 *      sends the parcel; the extension takes it only with the right short code;
 *   2. the PIN is set; the extension meets the full device in the `vtrtc:` room,
 *      asks `want`, gets `key` + `snap` — and shows the entries' count;
 *   3. an entry added on the full device arrives;
 *   4. what lies in the extension's storage carries no password in the clear.
 *
 * Needs the full Chromium (`channel: "chromium"`); skipped with the reason where
 * it is not installed.
 */

const ROOT = resolve(import.meta.dirname, "..");
const SERVER = join(ROOT, "signaling-server/server.js");
const PORT = String(24000 + (process.pid % 3000));
const ORIGIN = `http://127.0.0.1:${PORT}`;
const DB = `/tmp/aregoland-extpair-${process.pid}.db`;
const EUDI = `eudi-extpair-${process.pid}`;

let server: ChildProcess;
let extCtx: BrowserContext | null = null;
let profile = "";
let extId = "";
let skipReason = "";

test.beforeAll(async () => {
  test.setTimeout(180_000);
  for (const p of [DB, DB + "-wal", DB + "-shm"]) { try { if (existsSync(p)) unlinkSync(p); } catch { /* none */ } }
  server = spawn(process.execPath, [SERVER], { env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: "test", S3_BUCKET: "" }, stdio: "ignore" });
  const end = Date.now() + 15_000;
  while (Date.now() < end) { try { if ((await fetch(`${ORIGIN}/api/health`)).ok) break; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 100)); }
  execFileSync(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), "scripts/build-extension.ts"], {
    cwd: ROOT, stdio: "pipe", env: { ...process.env, AREGOLAND_EXTENSION_ORIGIN: ORIGIN },
  });
  profile = mkdtempSync(join(tmpdir(), "aregoland-extpair-"));
  const ext = join(ROOT, "dist-extension/chromium");
  try {
    extCtx = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  } catch (err) {
    skipReason = `full Chromium not available: ${String(err).split("\n")[0]}`;
    return;
  }
  let [sw] = extCtx.serviceWorkers();
  if (!sw) sw = await extCtx.waitForEvent("serviceworker", { timeout: 15_000 });
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await extCtx?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
  server?.kill("SIGKILL");
  for (const p of [DB, DB + "-wal", DB + "-shm"]) { try { if (existsSync(p)) unlinkSync(p); } catch { /* none */ } }
});

/** Sign like the app: base64 of the raw ECDSA signature. */
async function sign(privateJwk: JsonWebKey, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(text))).toString("base64");
}

/** The own full device: app code in a page, account linked at the test server. */
async function fullDevice(page: Page): Promise<{ id: string }> {
  await page.addInitScript((port) => {
    localStorage.setItem("aregoland_language", "de");
    const Orig = window.WebSocket;
    // @ts-expect-error — test shim onto the test server
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === "string" && url.includes("/ws-signal")) url = `ws://127.0.0.1:${port}/ws-signal`;
        super(url, protocols);
      }
    };
  }, PORT);
  await page.route("**/turn-credentials", (r) => r.fulfill({ status: 404, body: "" }));
  await page.route("**/extpair-blank", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
  let ident: { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey } | null = null;
  // The app's own /identity/* calls go to the test server; the list call is
  // signed here (the page has no session at the test server).
  await page.route("**/identity/**", async (r) => {
    const url = new URL(r.request().url());
    let body = r.request().postData() ?? "";
    if (url.pathname === "/identity/list" && ident) {
      const timestamp = new Date().toISOString();
      body = JSON.stringify({ eudi_hash: EUDI, device_id: ident.deviceId, public_key_jwk: ident.publicKeyJwk, timestamp, signature: await sign(ident.privateKeyJwk, ident.deviceId + "identity_list" + EUDI + timestamp) });
    }
    const resp = await fetch(`${ORIGIN}${url.pathname}`, { method: r.request().method(), headers: { "Content-Type": "application/json" }, body: r.request().method() === "GET" ? undefined : body });
    await r.fulfill({ status: resp.status, contentType: "application/json", body: await resp.text() });
  });
  await page.goto("/extpair-blank");
  ident = await page.evaluate(async (eudi) => {
    const { createIdentity } = await import("/src/app/auth/identity.ts");
    const id = await createIdentity("Handy");
    localStorage.setItem("aregoland_eudi_hash", eudi);
    const { ensureAccountSecret } = await import("/src/app/auth/account-secret.ts");
    ensureAccountSecret();
    return { deviceId: id.deviceId, publicKeyJwk: id.publicKeyJwk, privateKeyJwk: id.privateKeyJwk! };
  }, EUDI);
  const timestamp = new Date().toISOString();
  const link = await fetch(`${ORIGIN}/identity/link`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eudi_hash: EUDI, device_id: ident!.deviceId, public_key_jwk: ident!.publicKeyJwk, timestamp, signature: await sign(ident!.privateKeyJwk, ident!.deviceId + "identity_link" + EUDI + timestamp) }),
  });
  expect(link.status).toBe(200);
  await page.evaluate(async () => {
    const { getVaultFeed } = await import("/src/app/lib/passwords/vault-feed.ts");
    await getVaultFeed().start();
    const { addPasswordEntry } = await import("/src/app/lib/passwords/entries.ts");
    addPasswordEntry({ name: "GitHub", username: "aras", password: "Geheim-123!", url: "github.com", note: "NUR-HIER" });
    addPasswordEntry({ name: "Sparkasse", username: "aras.w", password: "Konto-456?", url: "sparkasse.de" });
  });
  return { id: ident!.deviceId };
}

test("pair, set the PIN, receive the vault, see a new entry arrive", async ({ browser }) => {
  test.skip(!!skipReason, skipReason);
  test.setTimeout(150_000);
  const phoneCtx = await browser.newContext({ ignoreHTTPSErrors: true });
  const phone = await phoneCtx.newPage();
  await fullDevice(phone);

  const pop = await extCtx!.newPage();
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  const qr = (await pop.locator("code.long").textContent())!.trim();
  expect(qr.startsWith("AG1v:")).toBe(true);

  const code = await phone.evaluate(async (scanned) => {
    const { parseVaultDeviceQr, pairVaultDevice } = await import("/src/app/lib/passwords/vault-pairing.ts");
    const target = await parseVaultDeviceQr(scanned);
    if (!target) throw new Error("code not read");
    return pairVaultDevice(target, "Chrome-Erweiterung");
  }, qr);
  expect(code).toMatch(/^[A-Z0-9]{6}$/);

  // A wrong code is refused; the right one leads to the PIN.
  await pop.locator("#code").fill("ZZZZZZ");
  await pop.getByRole("button", { name: "Weiter" }).click();
  await expect(pop.getByText("Der Code passt nicht. Schau noch einmal aufs Handy.")).toBeVisible();
  await expect.poll(async () => {
    if (await pop.locator("#p1").count()) return 1;
    await pop.locator("#code").fill(code);
    await pop.getByRole("button", { name: "Weiter" }).click();
    return pop.locator("#p1").count();
  }, { timeout: 20_000, intervals: [1000] }).toBe(1);

  await pop.locator("#p1").fill("246810");
  await pop.locator("#p2").fill("246810");
  await pop.getByRole("button", { name: "PIN festlegen" }).click();
  await expect(pop.locator("header .chip")).toHaveText("Entsperrt");

  // The feed: the full device learns of the extension, they meet, the vault comes.
  await phone.evaluate(async () => (await import("/src/app/lib/passwords/vault-feed.ts")).getVaultFeed().reseed());
  await expect.poll(async () => { await pop.reload(); return pop.getByText("2 Einträge aus deinem Tresor").count(); }, { timeout: 60_000, intervals: [2000] }).toBe(1);

  await phone.evaluate(async () => {
    const { addPasswordEntry } = await import("/src/app/lib/passwords/entries.ts");
    addPasswordEntry({ name: "Posteo", username: "a", password: "x", url: "posteo.de" });
  });
  await expect.poll(async () => { await pop.reload(); return pop.getByText("3 Einträge aus deinem Tresor").count(); }, { timeout: 30_000, intervals: [2000] }).toBe(1);

  // Nothing readable at rest: no password, no note in the extension's storage.
  const stored = await pop.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  expect(stored).not.toContain("Geheim-123!");
  expect(stored).not.toContain("NUR-HIER");
  expect(stored).not.toContain("github.com");

  await phoneCtx.close();
});
