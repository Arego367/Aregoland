import { test, expect, chromium, type Page, type BrowserContext } from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash, createPublicKey, verify } from "node:crypto";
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
    cwd: ROOT, stdio: "pipe", env: { ...process.env, AREGOLAND_EXTENSION_ORIGIN: ORIGIN, AREGOLAND_EXTENSION_TEST_HOSTS: "1" },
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
    // 3435b: the vault list asks only with this run's session token; the route
    // above signs the call instead, so any token opens the door here.
    const { setSessionToken } = await import("/src/app/auth/session-token.ts");
    setSessionToken("tok-extension-pair");
    const { getVaultFeed } = await import("/src/app/lib/passwords/vault-feed.ts");
    await getVaultFeed().start();
    const { addPasswordEntry } = await import("/src/app/lib/passwords/entries.ts");
    addPasswordEntry({
      name: "GitHub", username: "aras", password: "Geheim-123!", url: "github.com", note: "NUR-HIER",
      otp: { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", account: "aras", issuer: "GitHub", algorithm: "SHA1", digits: 6, period: 30 },
    });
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
  await expect(pop.locator("header .chip")).toHaveText(/^entsperrt · \d+ min$/);

  // The feed: the full device learns of the extension, they meet, the vault comes.
  await phone.evaluate(async () => (await import("/src/app/lib/passwords/vault-feed.ts")).getVaultFeed().reseed());
  await expect.poll(async () => { await pop.reload(); await pop.locator("header").waitFor(); await pop.waitForTimeout(800); return pop.locator("li.row").count(); }, { timeout: 60_000, intervals: [2000] }).toBe(2);

  await phone.evaluate(async () => {
    const { addPasswordEntry } = await import("/src/app/lib/passwords/entries.ts");
    addPasswordEntry({ name: "Posteo", username: "a", password: "x", url: "posteo.de" });
  });
  await expect.poll(async () => { await pop.reload(); await pop.locator("header").waitFor(); await pop.waitForTimeout(800); return pop.locator("li.row").count(); }, { timeout: 30_000, intervals: [2000] }).toBe(3);

  // ── the window (597aw) ──
  // A login page of the entry's site, opened in the extension's browser.
  await extCtx!.route("http://login.github.com/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><form><input id="u" type="email" autocomplete="username"><input id="p" type="password"></form>',
  }));
  const site = await extCtx!.newPage();
  await site.goto("http://login.github.com/login");
  const tabId = await pop.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url?.startsWith("http://login.github.com"))?.id);
  expect(typeof tabId).toBe("number");
  await pop.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await expect(pop.getByRole("heading", { name: "Für diese Seite · login.github.com" })).toBeVisible();
  const forPage = pop.locator("h2 + ul").first();
  await expect(forPage.locator("li.row")).toHaveCount(1);
  await expect(forPage).toContainText("GitHub");
  await expect(pop.getByRole("heading", { name: "Alle Einträge" })).toBeVisible();
  await expect(pop.getByRole("button", { name: "Ausfüllen" })).toHaveCount(1);
  // The running code: the same RFC 6238 key as on the phone, a tap copies.
  await expect(pop.getByRole("button", { name: /^Code für GitHub kopieren: \d \d \d \d \d \d, noch \d+ Sekunden$/ })).toBeVisible();
  await pop.getByRole("button", { name: /^Code für GitHub kopieren/ }).click();
  await expect(pop.getByRole("status")).toHaveText("Code für GitHub kopiert");
  // Another site's entry is refused by the background, whatever the window asks.
  const refused = await pop.evaluate(async (id) => {
    const items = (await chrome.runtime.sendMessage({ kind: "vault" })) as { items: { id: string; name: string }[] };
    const sparkasse = items.items.find((i) => i.name === "Sparkasse")!;
    return chrome.runtime.sendMessage({ kind: "fill", tabId: id, id: sparkasse.id });
  }, tabId);
  expect(refused).toEqual({ ok: false, reason: "not_this_page" });
  await expect(site.locator("#p")).toHaveValue("");
  // „Ausfüllen" writes the login into the page.
  await pop.getByRole("button", { name: "Ausfüllen" }).click();
  await expect(site.locator("#u")).toHaveValue("aras");
  await expect(site.locator("#p")).toHaveValue("Geheim-123!");

  // Own filter from the phone → in the window's filter menu; search.
  await phone.evaluate(async () => {
    const { addVaultFilter } = await import("/src/app/lib/passwords/vault-filters.ts");
    const { loadPasswordEntries } = await import("/src/app/lib/passwords/entries.ts");
    addVaultFilter({ name: "Arbeit", entryIds: loadPasswordEntries().filter((e) => e.name === "Posteo").map((e) => e.id) });
  });
  await expect.poll(async () => {
    await pop.reload();
    await pop.getByRole("button", { name: "Filter: Alle" }).click({ timeout: 5000 });
    return pop.getByRole("menuitemradio", { name: "Arbeit" }).count();
  }, { timeout: 30_000, intervals: [2000] }).toBe(1);
  await pop.getByRole("menuitemradio", { name: "Arbeit" }).click();
  await expect(pop.getByRole("button", { name: "Filter: Arbeit" })).toBeVisible();
  await expect(pop.locator("li.row")).toHaveCount(1);
  await expect(pop.locator("li.row")).toContainText("Posteo");
  await expect(pop.getByText("Kein Eintrag passt zu login.github.com.")).toBeVisible();
  await pop.getByRole("button", { name: "Filter: Arbeit" }).click();
  await pop.getByRole("menuitemradio", { name: "Alle" }).click();
  await pop.getByRole("button", { name: "Suchen" }).click();
  await pop.getByRole("searchbox", { name: "Im Tresor suchen" }).fill("spark");
  await expect(pop.locator("li.row")).toHaveCount(1);
  await expect(pop.locator("li.row")).toContainText("Sparkasse");
  // ── the fill card on the page (597ax) ──
  await extCtx!.route("http://github.com.evil.example/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><form><input id="u" type="email" autocomplete="username"><input id="p" type="password"></form>',
  }));
  await extCtx!.route("http://login.github.com/2fa", (route) => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><form><input id="c" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></form>',
  }));
  await site.goto("http://login.github.com/login");
  await site.locator("#u").click();
  await expect(site.locator("aregoland-fill")).toHaveCount(1);
  await expect(site.locator("#u")).toHaveAttribute("aria-expanded", "true");
  await site.keyboard.press("ArrowDown");
  await site.keyboard.press("Enter");
  await expect(site.locator("#u")).toHaveValue("aras");
  await expect(site.locator("#p")).toHaveValue("Geheim-123!");
  await expect(site.locator("aregoland-fill")).toHaveCount(0);
  // Esc closes and returns to the field.
  await site.locator("#p").click();
  await expect(site.locator("aregoland-fill")).toHaveCount(1);
  await site.keyboard.press("Escape");
  await expect(site.locator("aregoland-fill")).toHaveCount(0);
  await expect(site.locator("#p")).toBeFocused();
  // A code field gets the running code of the entry with the RFC 6238 key.
  await site.goto("http://login.github.com/2fa");
  await site.locator("#c").click();
  await expect(site.locator("aregoland-fill")).toHaveCount(1);
  const before = await phone.evaluate(async () => {
    const { totp } = await import("/src/app/lib/passwords/totp.ts");
    return totp(new TextEncoder().encode("12345678901234567890"), Date.now(), { algorithm: "SHA1", digits: 6, period: 30 });
  });
  await site.keyboard.press("ArrowDown");
  await site.keyboard.press("Enter");
  const after = await phone.evaluate(async () => {
    const { totp } = await import("/src/app/lib/passwords/totp.ts");
    return totp(new TextEncoder().encode("12345678901234567890"), Date.now(), { algorithm: "SHA1", digits: 6, period: 30 });
  });
  expect([before, after]).toContain(await site.locator("#c").inputValue());
  // A look-alike domain gets nothing at all.
  await site.goto("http://github.com.evil.example/login");
  await site.locator("#u").click();
  await site.waitForTimeout(800);
  await expect(site.locator("aregoland-fill")).toHaveCount(0);
  await expect(site.locator("#u")).not.toHaveAttribute("aria-expanded", "true");
  // Locked: one row that opens the window — no PIN field in the page.
  await pop.evaluate(() => chrome.runtime.sendMessage({ kind: "lock" }));
  await site.goto("http://login.github.com/login");
  await site.locator("#u").click();
  await expect(site.locator("aregoland-fill")).toHaveCount(1);
  expect(await site.locator("input[type=password]").count()).toBe(1);
  const opened = extCtx!.waitForEvent("page");
  await site.keyboard.press("ArrowDown");
  await site.keyboard.press("Enter");
  const win = await opened;
  expect(win.url()).toContain("popup.html?tab=");
  await expect(win.getByRole("button", { name: "Entsperren" })).toBeVisible();
  await win.close();
  // Unlock again for the passkey part.
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  await pop.locator("#pin").fill("246810");
  await pop.getByRole("button", { name: "Entsperren" }).click();
  await expect(pop.locator("header .chip")).toHaveText(/^entsperrt/);

  // ── passkeys on the PC (597cv) ──
  const pk = await phone.evaluate(async () => {
    const { makePasskeyKey } = await import("/src/app/lib/passwords/webauthn.ts");
    const { addPasskey } = await import("/src/app/lib/passwords/passkeys.ts");
    const { loadPasswordEntries } = await import("/src/app/lib/passwords/entries.ts");
    const gh = loadPasswordEntries().find((e) => e.name === "GitHub")!;
    const key = await makePasskeyKey();
    addPasskey({ id: key.credentialId, entryId: gh.id, rpId: "github.com", userName: "aras-wilkat", userHandle: "dXNlci0x", privateKey: key.privateJwk, createdAt: "2026-10-02T10:00:00Z", createdOn: "Pixel 8" });
    return { id: key.credentialId, x: key.publicJwk.x!, y: key.publicJwk.y! };
  });
  const page = '<!doctype html><title>login</title><p>login</p>';
  for (const host of ["login.github.com", "github.com.evil.example"]) {
    await extCtx!.route(`https://${host}/**`, (route) => route.fulfill({ contentType: "text/html", body: page }));
  }
  const ask = (p: import("@playwright/test").Page, rpId: string, kind: "get" | "create" = "get") => p.evaluate(async ([rp, k]) => {
    const challenge = new Uint8Array([7, 7, 7, 1, 2, 3, 4, 5]);
    const b64 = (b: ArrayBuffer | null) => (b ? btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : null);
    try {
      if (k === "create") {
        await navigator.credentials.create({ publicKey: { challenge, rp: { id: rp, name: "x" }, user: { id: new Uint8Array([1]), name: "a", displayName: "a" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], timeout: 3000 } });
        return { created: true };
      }
      const c = (await navigator.credentials.get({ publicKey: { challenge, rpId: rp, allowCredentials: [], timeout: 3000 } })) as PublicKeyCredential;
      const r = c.response as AuthenticatorAssertionResponse;
      return { id: c.id, isPkc: c instanceof PublicKeyCredential, clientDataJSON: b64(r.clientDataJSON), authenticatorData: b64(r.authenticatorData), signature: b64(r.signature), userHandle: b64(r.userHandle) };
    } catch (e) {
      return { error: (e as DOMException).name };
    }
  }, [rpId, kind] as const);
  // The phone's new passkey reaches the extension with the next snapshot.
  await expect.poll(async () => pop.evaluate(async () => {
    const v = (await chrome.runtime.sendMessage({ kind: "vault" })) as { ok: boolean };
    return v.ok;
  }), { timeout: 30_000 }).toBe(true);
  await site.goto("https://login.github.com/");
  let result: Record<string, unknown> = {};
  await expect.poll(async () => {
    const opened = extCtx!.waitForEvent("page", { timeout: 4000 }).catch(() => null);
    const pending = ask(site, "github.com");
    const prompt = await opened;
    if (!prompt) { await pending; return false; }
    await expect(prompt.getByRole("heading", { name: "Mit Passkey anmelden" })).toBeVisible();
    await expect(prompt.getByText("github.com fragt nach einem Passkey.")).toBeVisible();
    await expect(prompt.getByText("aras-wilkat")).toBeVisible();
    await expect(prompt.getByText("angelegt 02.10.2026 auf Pixel 8")).toBeVisible();
    await prompt.getByRole("button", { name: "Anmelden", exact: true }).click();
    result = await pending;
    return true;
  }, { timeout: 40_000, intervals: [2000] }).toBe(true);
  expect(result.id).toBe(pk.id);
  expect(result.isPkc).toBe(true);
  const fromB64 = (t: string) => Buffer.from(t.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const cd = JSON.parse(fromB64(result.clientDataJSON as string).toString());
  expect(cd).toMatchObject({ type: "webauthn.get", origin: "https://login.github.com", challenge: "BwcHAQIDBAU" });
  const ad = fromB64(result.authenticatorData as string);
  expect(ad.subarray(0, 32).equals(createHash("sha256").update("github.com").digest())).toBe(true);
  const pub = createPublicKey({ key: { kty: "EC", crv: "P-256", x: pk.x, y: pk.y }, format: "jwk" });
  const signed = Buffer.concat([ad, createHash("sha256").update(fromB64(result.clientDataJSON as string)).digest()]);
  expect(verify("sha256", signed, pub, fromB64(result.signature as string))).toBe(true);
  expect(result.userHandle).toBe("dXNlci0x");

  // „Anders anmelden": the request goes on to the browser (which has nothing here and refuses).
  {
    const opened = extCtx!.waitForEvent("page");
    const pending = ask(site, "github.com");
    const prompt = await opened;
    await prompt.getByRole("button", { name: "Anders anmelden" }).click();
    expect((await pending).error).toBeTruthy();
  }
  // Creating: the window says it, „Abbrechen" refuses as a browser does.
  {
    const opened = extCtx!.waitForEvent("page");
    const pending = ask(site, "github.com", "create");
    const prompt = await opened;
    await expect(prompt.getByRole("heading", { name: "Neuer Passkey" })).toBeVisible();
    await expect(prompt.getByText("Neue Passkeys legst du am Handy an.", { exact: false })).toBeVisible();
    await prompt.getByRole("button", { name: "Abbrechen" }).click();
    expect((await pending).error).toBe("NotAllowedError");
  }
  // A look-alike site asking for github.com: no window of ours at all.
  await site.goto("https://github.com.evil.example/");
  let windowOpened = false;
  const watch = (p: import("@playwright/test").Page) => { if (p.url().includes("passkey=")) windowOpened = true; };
  extCtx!.on("page", watch);
  expect((await ask(site, "github.com")).error).toBeTruthy();
  await site.waitForTimeout(800);
  extCtx!.off("page", watch);
  expect(windowOpened).toBe(false);
  await site.close();

  // Nothing readable at rest: no password, no note in the extension's storage.
  const stored = await pop.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  expect(stored).not.toContain("Geheim-123!");
  expect(stored).not.toContain("NUR-HIER");
  expect(stored).not.toContain("github.com");

  await phoneCtx.close();
});
