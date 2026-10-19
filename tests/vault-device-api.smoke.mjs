// 3372d — the server calls about vault devices (vault-device-api.ts, 597am).
//
//   A1 no account anchor → no list call at all (null)
//   A2 the list is read defensively: entries without a string device_id go,
//      missing fields get their defaults, a missing array is an empty list,
//      a refused or broken call is null (the feed then keeps what stands)
//   A3 link and unlink are SIGNED by this full device over
//      deviceId + action + anchor + target + timestamp — the server checks
//      exactly that string; link carries the extension's key and name
//   A4 a refusal surfaces the server's own reason, else http_<status>
//   A5 without an account the call throws no_account and sends nothing
//
// Runs as:  npx tsx tests/vault-device-api.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

const calls = [];
let answer = () => new Response("{}", { status: 200 });
globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return answer(String(url), init); };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const api = await import("../src/app/lib/passwords/vault-device-api.ts");
const { verifyData } = await import("../src/app/auth/crypto.ts");

// A1
ok((await api.listVaultDevices()) === null && calls.length === 0, "A1 no anchor → null, no call");

const ANCHOR = "eudi-anchor-vault-api";
store.set("aregoland_eudi_hash", ANCHOR);

// A6 (3435b): before the line's auth_ok nothing goes out — the list waits for
// the session token and asks with it, never without (the start's 401).
const { setSessionToken, getSessionToken } = await import("../src/app/auth/session-token.ts");
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { listeners.set(t, [...(listeners.get(t) ?? []), fn]); };
globalThis.removeEventListener = (t, fn) => { listeners.set(t, (listeners.get(t) ?? []).filter((f) => f !== fn)); };
globalThis.dispatchEvent = (e) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
calls.length = 0;
answer = () => json({ vault_devices: [] });
const early = api.listVaultDevices();
await new Promise((r) => setTimeout(r, 20));
ok(calls.length === 0, "A6 no token yet → nothing sent");
setSessionToken("tok-1");
ok(JSON.stringify(await early) === "[]" && calls.length === 1 && calls[0].init.headers["x-session-token"] === "tok-1", "A6 the token arrives → asked once, with it");
answer = () => json({ error: "auth_required" }, 401);
ok((await api.listVaultDevices()) === null && getSessionToken() === null, "A6 a 401 drops the refused token");
setSessionToken("tok-2");

// A2
answer = () => json({ vault_devices: [
  { device_id: "VX-1", device_name: "Chrome", public_key_jwk: { kty: "EC" }, created_at: "2026-10-01T00:00:00Z", last_seen_at: "2026-10-02T00:00:00Z" },
  { device_id: "VX-2" },
  { device_id: 7, device_name: "bad id" },
  null,
  "junk",
] });
let list = await api.listVaultDevices();
ok(calls.at(-1).url === "/identity/list" && JSON.parse(calls.at(-1).init.body).eudi_hash === ANCHOR, "A2 the list is asked for this account's anchor");
ok(list?.length === 2 && list[0].deviceId === "VX-1" && list[0].publicKeyJwk?.kty === "EC" && list[0].lastSeenAt === "2026-10-02T00:00:00Z", "A2 a full entry is read as it stands");
ok(list?.[1] && list[1].deviceName === "" && list[1].publicKeyJwk === null && list[1].createdAt === "" && list[1].lastSeenAt === null, "A2 missing fields get their defaults");
answer = () => json({});
ok(JSON.stringify(await api.listVaultDevices()) === "[]", "A2 no vault_devices array → empty list");
answer = () => json({ error: "nope" }, 403);
ok((await api.listVaultDevices()) === null, "A2 a refused call → null");
answer = () => { throw new TypeError("Failed to fetch"); };
ok((await api.listVaultDevices()) === null, "A2 a failed call → null");

// A5 (before the identity exists)
calls.length = 0;
let err = null;
try { await api.unlinkVaultDevice("VX-1"); } catch (e) { err = e; }
ok(err instanceof api.VaultDeviceCallError && err.message === "no_account" && calls.length === 0, "A5 no identity → no_account, nothing sent");

// A3
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
store.set("aregoland_identity", JSON.stringify({
  deviceId: "AC-FU-LL-00-02", keyType: "jwk", displayName: "Mia",
  privateKeyJwk: await crypto.subtle.exportKey("jwk", pair.privateKey), publicKeyJwk,
}));
answer = () => json({ ok: true });
const extJwk = { kty: "EC", crv: "P-256", x: "x", y: "y" };
await api.linkVaultDevice({ deviceId: "VX-9", publicKeyJwk: extJwk, deviceName: "Chrome am Laptop" });
let call = calls.at(-1);
let body = JSON.parse(call.init.body);
ok(call.url === "/identity/link-vault", "A3 link goes to /identity/link-vault");
ok(body.eudi_hash === ANCHOR && body.device_id === "AC-FU-LL-00-02" && body.target_device_id === "VX-9", "A3 link names anchor, this device and the target");
ok(JSON.stringify(body.target_public_key_jwk) === JSON.stringify(extJwk) && body.device_name === "Chrome am Laptop", "A3 link carries the extension's key and name");
ok(await verifyData(publicKeyJwk, body.signature, "AC-FU-LL-00-02" + "identity_link_vault" + ANCHOR + "VX-9" + body.timestamp), "A3 link is signed over device+action+anchor+target+timestamp");

await api.unlinkVaultDevice("VX-9");
call = calls.at(-1);
body = JSON.parse(call.init.body);
ok(call.url === "/identity/unlink-vault" && !("target_public_key_jwk" in body) && !("device_name" in body), "A3 unlink goes to /identity/unlink-vault with the target only");
ok(await verifyData(publicKeyJwk, body.signature, "AC-FU-LL-00-02" + "identity_unlink_vault" + ANCHOR + "VX-9" + body.timestamp), "A3 unlink is signed with its own action word");
ok(!(await verifyData(publicKeyJwk, body.signature, "AC-FU-LL-00-02" + "identity_link_vault" + ANCHOR + "VX-9" + body.timestamp)), "A3 an unlink signature does not pass as a link");

// A4
answer = () => json({ error: "device_not_verified" }, 403);
err = null;
try { await api.unlinkVaultDevice("VX-9"); } catch (e) { err = e; }
ok(err instanceof api.VaultDeviceCallError && err.message === "device_not_verified", "A4 the server's reason comes through");
answer = () => new Response("<html>", { status: 502 });
err = null;
try { await api.linkVaultDevice({ deviceId: "VX-9", publicKeyJwk: extJwk, deviceName: "x" }); } catch (e) { err = e; }
ok(err?.message === "http_502", "A4 without a reason: http_<status>");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nvault-device-api: all checks green");
