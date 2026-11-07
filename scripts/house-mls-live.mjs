// The house's MLS group live on dev, both ways (card 6 part 11, 4018a; N1
// acceptance 3642i/3640l): the headless core CLI (core/cli) against the web
// app of THIS checkout, every server call and the signaling line on
// dev.aregoland.eu.
//
//   A  the web founder adds the CLI: the web founds and anchors a house, invites,
//      the CLI joins with the code (the core's lookup, join mark and request),
//      the web approves and syncs, the two become contacts, the CLI offers its
//      KeyPackages on the pair line, the web runs the MLS switch and sends the
//      Welcome, the CLI judges the sender (core: founder of the house it holds)
//      and joins — then one application message each way.
//   B  the CLI as founder adds a web device: the core founds, anchors and
//      invites; the web joins with the code; the CLI approves, syncs the house
//      and publishes the house rooms' readers; contacts; the web's KeyPackage
//      comes on the pair line, the CLI founds the group, adds it and sends the
//      Welcome; the web takes it (sender = founder of the house it holds) —
//      then one application message each way.
//
// Each check prints ✓ or ✗; exit 0 only when every check of both ways is ✓.
//
//   node scripts/house-mls-live.mjs            (both ways)
//   node scripts/house-mls-live.mjs A|B        (one way)
//
// Needs: the CLI built (`cargo build` in core/cli; AREGOLAND_CLI overrides the
// binary), Playwright's Chromium. A test tool: it creates fresh dev accounts,
// which the nightly playground sweep takes.

/* global window, localStorage */ // inside page.evaluate: the web device's own
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEV = process.env.AREGOLAND_HTTP ?? "https://dev.aregoland.eu";
const WS = DEV.replace(/^http/, "ws") + "/ws-signal";
const CLI = process.env.AREGOLAND_CLI ?? [join(process.env.CARGO_TARGET_DIR ?? join(ROOT, "core/cli/target"), "debug/aregoland-cli"), join(ROOT, "core/cli/target/debug/aregoland-cli")].find(existsSync);
const PORT = Number(process.env.LIVE_PORT ?? 5400 + (process.pid % 400));
const BASE = `http://127.0.0.1:${PORT}`;
const ways = process.argv[2] ? [process.argv[2]] : ["A", "B"];

let failed = 0;
const results = [];
function ok(cond, msg, extra) {
  const line = `${cond ? "✓" : "✗"} ${msg}${!cond && extra ? `\n   → ${extra}` : ""}`;
  results.push(line);
  console.log(line);
  if (!cond) failed++;
  return cond;
}
const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;

// ── the CLI ─────────────────────────────────────────────────────────────────
function run(args, env = {}) {
  return new Promise((res) => {
    const p = spawn(CLI, args, { env: { ...process.env, ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("exit", (code) => res({ code, out }));
  });
}
/** A long CLI run: its JSON events as they come. */
function cli(dir, cmd, secs) {
  const p = spawn(CLI, ["--state", dir, cmd, String(secs)], { env: process.env });
  const events = [];
  const waiters = [];
  createInterface({ input: p.stdout }).on("line", (l) => {
    let e;
    try { e = JSON.parse(l); } catch { return; }
    events.push(e);
    if (process.env.LIVE_VERBOSE) console.log("  cli:", l.slice(0, 1500));
    for (const w of [...waiters]) if (w.pred(e)) { waiters.splice(waiters.indexOf(w), 1); w.res(e); }
  });
  let err = "";
  p.stderr.on("data", (d) => (err += d));
  const done = new Promise((res) => p.on("exit", (code) => res({ code, err })));
  const wait = (pred, ms) => {
    const hit = events.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((res) => {
      const w = { pred, res };
      waiters.push(w);
      setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); res(null); } }, ms);
    });
  };
  return { p, events, wait, done };
}
async function cliDevice(name) {
  const dir = mkdtempSync(join(tmpdir(), "house-mls-cli-"));
  const r = await run(["--state", dir, "init", name]);
  const id = JSON.parse(r.out.trim().split("\n").pop()).deviceId;
  const show = JSON.parse((await run(["--state", dir, "show"])).out.trim().split("\n").pop());
  return { dir, id, jwk: show.publicKeyJwk };
}

// ── the web device ──────────────────────────────────────────────────────────
const VITE_PATH = /^\/(src|node_modules|@|tests|@vite|@id|@fs)\//;
async function webDevice(browser) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(({ ws }) => {
    localStorage.setItem("aregoland_language", "de");
    localStorage.setItem("aregoland_mls_threshold", "2");
    const Orig = window.WebSocket;
    // @ts-expect-error — the signaling line goes to dev.
    window.WebSocket = class extends Orig {
      constructor(url, protocols) {
        if (typeof url === "string" && url.includes("/ws-signal")) url = ws;
        super(url, protocols);
      }
    };
  }, { ws: WS });
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const kind = req.resourceType();
    if (url.origin !== BASE || (kind !== "fetch" && kind !== "xhr") || VITE_PATH.test(url.pathname)) return route.continue();
    try {
      const up = await fetch(`${DEV}${url.pathname}${url.search}`, {
        method: req.method(),
        body: req.postDataBuffer() ?? undefined,
        headers: Object.fromEntries(Object.entries(req.headers()).filter(([k]) => !["host", "origin", "referer", "content-length"].includes(k))),
      });
      await route.fulfill({ status: up.status, headers: { "content-type": up.headers.get("content-type") ?? "application/json" }, body: Buffer.from(await up.arrayBuffer()) });
    } catch {
      await route.abort();
    }
  });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (process.env.LIVE_VERBOSE && /mls|welcome|space/i.test(m.text())) console.log("  web:", m.text().slice(0, 300)); });
  await page.goto(BASE + "/");
  await page.waitForFunction(() => !!localStorage.getItem("aregoland_identity") && !!localStorage.getItem("aregoland_fsk"), undefined, { timeout: 60_000 });
  const id = await page.evaluate(async () => {
    (await import("/src/app/lib/privacy-consent.ts")).recordPrivacyConsent();
    await (await import("/src/app/lib/fsk-actions.ts")).createOwnAccount();
    (await import("/src/app/auth/fsk.ts")).markOnboardingDone();
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    const me = loadIdentity();
    const r = await (await import("/src/app/lib/fsk-actions.ts")).setOwnFskLevel(me, 18);
    if (!r.ok) throw new Error(`fsk: ${r.errorCode}`);
    return me.deviceId;
  });
  await page.reload();
  await page.waitForFunction(() => { try { return Number(JSON.parse(localStorage.getItem("aregoland_fsk") ?? "null")?.level) >= 18; } catch { return false; } }, undefined, { timeout: 60_000 });
  return { ctx, page, id };
}
const poll = async (fn, ms, every = 1000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, every));
  }
};
/** Web: a contact request to the CLI (the house is the reason); the CLI answers it. */
async function contact(page, cliId, cliJwk, spaceId) {
  return page.evaluate(async ({ cliId, cliJwk, spaceId }) => {
    const { sendContactRequest } = await import("/src/app/lib/contact-pairing.ts");
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    return (await sendContactRequest(loadIdentity(), cliId, { spaceId, recipientPublicKeyJwk: cliJwk })).ok;
  }, { cliId, cliJwk, spaceId });
}
const isContact = (page, id) => page.evaluate((id) => (localStorage.getItem("aregoland_contacts") ?? "").includes(id), id);
/** Web: the group's epoch, then one message each way through the files the CLI reads. */
async function proveWeb(page, c, cliRun, spaceId, way) {
  const out = await cliRun.wait((e) => e.event === "mls-out", 60_000);
  ok(!!out, `${way}: the CLI sent an MLS application message`, out ? "" : "no mls-out");
  if (!out) return;
  const opened = await page.evaluate(async ({ spaceId, msg }) => {
    const m = await import("/src/app/lib/mls/index.ts");
    const reg = await m.getMlsRegistrationId(spaceId);
    return m.decryptApplicationMessage({ spaceId, registrationId: reg, encodedMessage: msg });
  }, { spaceId, msg: out.msg });
  ok(opened?.plaintext === out.text, `${way}: the web opened the CLI's message (epoch ${opened?.epoch}, CLI epoch ${out.epoch})`, JSON.stringify(opened));
  const text = `[Testlauf] mls vom Web ${Math.random().toString(36).slice(2, 10)}`;
  const sent = await page.evaluate(async ({ spaceId, text }) => {
    const m = await import("/src/app/lib/mls/index.ts");
    const reg = await m.getMlsRegistrationId(spaceId);
    const r = await m.encryptApplicationMessage({ spaceId, registrationId: reg, plaintext: text });
    return { msg: m.bytesToBase64(r.messageBytes), epoch: r.epoch };
  }, { spaceId, text });
  writeFileSync(join(c.dir, "mls-in-text"), text);
  writeFileSync(join(c.dir, "mls-in"), sent.msg);
  const got = await cliRun.wait((e) => e.event === "mls-ok" || e.event === "mls-in", 60_000);
  ok(got?.event === "mls-ok" || got?.text === text, `${way}: the CLI opened the web's message`, JSON.stringify(got));
}

// ── A: the web founder adds the CLI ────────────────────────────────────────
async function wayA(browser) {
  const c = await cliDevice("Kern-CLI A");
  const web = await webDevice(browser);
  console.log(`A  web ${web.id}  cli ${c.id}  (${since()})`);
  const r = cli(c.dir, "house-member", 420);
  ok(!!(await r.wait((e) => e.event === "ready", 60_000)), "A: the CLI signed in on dev and set its level");
  const spaceId = await web.page.evaluate(async () => {
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    const { newHouseRecord, tryOwnerAuth } = await import("/src/app/lib/house-actions.ts");
    const me = loadIdentity();
    const space = await newHouseRecord({ founderId: me.deviceId, name: "Testlauf MLS A", description: "", template: "club", color: "blue", tags: [], features: {} });
    localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
    const { initSpaceSubscription } = await import("/src/app/lib/spaces-api.ts");
    const a = await initSpaceSubscription(space.id, me.deviceId, tryOwnerAuth(me), space.name);
    if (!a.ok) throw new Error(`anchor: ${a.reason}`);
    return space.id;
  });
  ok(/^space-/.test(spaceId), `A: the web founded and anchored ${spaceId}`);
  const code = await web.page.evaluate(async (id) => {
    const { issueHouseInvite } = await import("/src/app/lib/house-actions.ts");
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    const sp = JSON.parse(localStorage.getItem("aregoland_spaces")).find((s) => s.id === id);
    const r = await issueHouseInvite(loadIdentity(), sp, "guest", null);
    return r.ok ? r.code : `fail:${r.error}`;
  }, spaceId);
  ok(/^[A-Z0-9]{4,8}$/.test(code), `A: the web made the invite code ${code}`);
  writeFileSync(join(c.dir, "invite-code"), code);
  ok(!!(await r.wait((e) => e.event === "join-sent", 60_000)), "A: the CLI joined through the core (lookup, mark, request)");
  const approved = await web.page.evaluate(async ({ id, cli }) => {
    const { fetchJoinRequests } = await import("/src/app/lib/spaces-api.ts");
    const { approveJoinRequestFromStore } = await import("/src/app/lib/space-join-approve.ts");
    const { loadIdentity, getSigningKey } = await import("/src/app/auth/identity.ts");
    const { getOpeningKey } = await import("/src/app/lib/device-seal-key.ts");
    const me = loadIdentity();
    for (let i = 0; i < 60; i++) {
      const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((x) => x.user_id === cli && x.space_id === id && x.status === "pending");
      if (row) return approveJoinRequestFromStore(me, row);
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }, { id: spaceId, cli: c.id });
  ok(approved === true, "A: the web approved the CLI");
  ok(!!(await r.wait((e) => e.event === "approved", 90_000)), "A: the CLI took the approval");
  ok(!!(await r.wait((e) => e.event === "house-sync", 90_000)), "A: the CLI opened the web's house sync (Olm)");
  ok(await contact(web.page, c.id, c.jwk, spaceId), "A: the web asked the CLI to be a contact");
  ok(!!(await poll(() => isContact(web.page, c.id), 60_000)), "A: the CLI answered, a contact on the web");
  const kp = await poll(() => web.page.evaluate((id) => (localStorage.getItem("aregoland_mls_learned_keypackages") ?? "").includes(id), c.id), 120_000);
  ok(!!kp, "A: the web learned the CLI's KeyPackages on the pair line");
  const sw = await web.page.evaluate(async (id) => {
    const { runMlsBootstrapForSpace } = await import("/src/app/lib/mls/auto-switch.ts");
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    const space = JSON.parse(localStorage.getItem("aregoland_spaces")).find((s) => s.id === id);
    return runMlsBootstrapForSpace({ space, identity: loadIdentity() });
  }, spaceId);
  ok(sw?.triggered && sw.addedDevices >= 1, `A: the web ran the MLS switch (${JSON.stringify(sw)})`);
  const joined = await r.wait((e) => e.event === "mls-joined", 120_000);
  const welcome = r.events.find((e) => e.event === "mls-welcome");
  ok(!!joined && welcome?.verdict === "founder", `A: the CLI took the Welcome from the founder and joined (epoch ${joined?.epoch})`, JSON.stringify(welcome));
  if (joined) await proveWeb(web.page, c, r, spaceId, "A");
  const end = await Promise.race([r.done, new Promise((res) => setTimeout(() => res({ code: "timeout" }), 90_000))]);
  ok(end.code === 0, `A: the CLI ended green (${since()})`, end.err?.slice(-400));
  r.p.kill();
  await web.ctx.close();
}

// ── B: the CLI as founder adds a web device ────────────────────────────────
async function wayB(browser) {
  const c = await cliDevice("Kern-CLI B");
  const web = await webDevice(browser);
  console.log(`B  web ${web.id}  cli ${c.id}  (${since()})`);
  await web.page.evaluate(async () => {
    const { replenishHandshakeKeyPackages } = await import("/src/app/lib/mls/key-package.ts");
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    await replenishHandshakeKeyPackages(loadIdentity().deviceId);
  });
  const r = cli(c.dir, "house-found", 420);
  const founded = await r.wait((e) => e.event === "founded", 90_000);
  ok(founded?.anchor === true, `B: the core founded and anchored ${founded?.spaceId}`);
  const inv = await r.wait((e) => e.event === "invite-code", 60_000);
  ok(!!inv?.code, `B: the core made the invite code ${inv?.code}`);
  if (!inv) { r.p.kill(); await web.ctx.close(); return; }
  const spaceId = inv.spaceId;
  const joined = await web.page.evaluate(async (code) => {
    const { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } = await import("/src/app/lib/house-actions.ts");
    const { loadIdentity } = await import("/src/app/auth/identity.ts");
    const look = await lookupHouseInvite(code);
    if (!look.ok) return `lookup:${look.reason}`;
    const me = loadIdentity();
    const r = await sendHouseJoin(me, tryOwnerAuth(me), { spaceId: look.invite.spaceId, spaceName: look.invite.spaceName, founderId: look.invite.founderId, user_name: "Web B", name_kind: "displayName", inviteCode: look.invite.inviteCode });
    return r.ok ? "ok" : `join:${r.reason}`;
  }, inv.code);
  ok(joined === "ok", `B: the web joined with the code (${joined})`);
  ok(!!(await r.wait((e) => e.event === "approved", 90_000)), "B: the CLI approved the web device");
  const sync = await r.wait((e) => e.event === "house-sync-sent", 60_000);
  ok(sync?.answer?.ok === true, `B: the CLI synced the house (${JSON.stringify(sync?.answer)}, readers ${sync?.acl})`);
  const holds = await poll(() => web.page.evaluate(({ id, f }) => (JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]")).some((s) => s.id === id && s.founderId === f && (s.members ?? []).length >= 2), { id: spaceId, f: c.id }), 90_000);
  ok(!!holds, "B: the web holds the house with the CLI as founder");
  const pool = await web.page.evaluate(() => (JSON.parse(localStorage.getItem("aregoland_mls_handshake_pool") ?? "[]")).length);
  ok(pool > 0, `B: the web holds KeyPackages to offer (${pool})`);
  ok(await contact(web.page, c.id, c.jwk, spaceId), "B: the web asked the CLI to be a contact");
  ok(!!(await poll(() => isContact(web.page, c.id), 60_000)), "B: the CLI answered, a contact on the web");
  const added = await r.wait((e) => e.event === "mls-added", 150_000);
  ok(!!added, `B: the CLI took the web's KeyPackage, founded the group and added it (epoch ${added?.epoch})`);
  const inGroup = await poll(() => web.page.evaluate(async (id) => {
    const m = await import("/src/app/lib/mls/index.ts");
    const reg = await m.getMlsRegistrationId(id);
    return (await m.hasGroupForSpace(id, reg)) ? await m.getLocalEpoch(id, reg) : null;
  }, spaceId), 90_000);
  ok(inGroup != null && inGroup === added?.epoch, `B: the web took the CLI's Welcome (epoch ${inGroup})`);
  if (inGroup != null) await proveWeb(web.page, c, r, spaceId, "B");
  const end = await Promise.race([r.done, new Promise((res) => setTimeout(() => res({ code: "timeout" }), 90_000))]);
  ok(end.code === 0, `B: the CLI ended green (${since()})`, end.err?.slice(-400));
  r.p.kill();
  await web.ctx.close();
}

// ── run ─────────────────────────────────────────────────────────────────────
if (!CLI) { console.error("aregoland-cli not built (cargo build in core/cli, or AREGOLAND_CLI)"); process.exit(2); }
const vite = spawn(join(ROOT, "node_modules/.bin/vite"), ["--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { cwd: ROOT, env: { ...process.env, VITE_PORT: String(PORT) }, stdio: "ignore" });
try {
  await poll(async () => (await fetch(BASE + "/")).ok, 90_000, 500);
  const browser = await chromium.launch({ headless: true });
  try {
    for (const w of ways) {
      try { await (w === "A" ? wayA : wayB)(browser); } catch (e) { ok(false, `${w}: the run broke`, String(e?.stack ?? e).slice(0, 600)); }
    }
  } finally {
    await browser.close();
  }
} finally {
  vite.kill();
}
console.log(`\n${failed ? `RED — ${failed} of ${results.length} checks failed` : `GREEN — all ${results.length} checks`} (${since()}, ${DEV})`);
process.exit(failed ? 1 : 0);
