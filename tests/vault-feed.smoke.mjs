// 3372d — the vault feed (vault-feed.ts, 597am; card 13.8): how a FULL device
// keeps a browser extension's vault copy current and gives it nothing else.
//
// Driven: the REAL VaultFeed over the REAL DeviceSyncMesh class, with only the
// mesh's transport (start/stop/setPeers/sendTo) replaced by a recorder, and the
// server's /identity/list answered by a stand-in fetch.
//
//   F1 start → the mesh gets exactly the account's vault devices as peers
//   F2 a device becomes reachable → `key` then `snap`; the snapshot opens with
//      the key of the CURRENT account secret and carries no note
//   F3 a device without a public key gets nothing
//   F4 a frame from a device not on the list → nothing
//   F5 a frame other than `want` from a listed device → nothing (read-only)
//   F6 `want` → key + snapshot again, and the ready event fires
//   F7 a vault change → after the debounce one fresh `snap` per reachable device
//   F8 the server does not answer → the list stands (no teardown)
//   F9 a removed device drops out: no longer a peer, no more snapshots
//
// Runs as:  npx tsx tests/vault-feed.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const fired = [];
const listeners = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (e) => { fired.push(e); for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

// Account on this device.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
store.set("aregoland_identity", JSON.stringify({
  deviceId: "AC-FU-LL-00-01", keyType: "jwk", displayName: "Mia",
  privateKeyJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
}));
store.set("aregoland_eudi_hash", "eudi-anchor-vault-feed");

// The extension's key (what it would show in its pairing code).
const ext = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const extJwk = await crypto.subtle.exportKey("jwk", ext.publicKey);

let listAnswer = { ok: true, body: { vault_devices: [
  { device_id: "VX-ONE", device_name: "Chrome", public_key_jwk: extJwk, created_at: "2026-10-01T00:00:00Z", last_seen_at: null },
  { device_id: "VX-NOKEY", device_name: "Firefox", created_at: "2026-10-01T00:00:00Z" },
] } };
globalThis.fetch = async (url) => {
  if (String(url) !== "/identity/list") throw new Error("unexpected fetch " + url);
  if (!listAnswer.ok) throw new TypeError("Failed to fetch");
  return new Response(JSON.stringify(listAnswer.body), { status: 200, headers: { "Content-Type": "application/json" } });
};

// The mesh: real class, transport recorded.
const { DeviceSyncMesh } = await import("../src/app/lib/device-sync-mesh.ts");
const sent = [];
const peerSets = [];
let mesh = null;
DeviceSyncMesh.prototype.start = function (channelId, own) { mesh = this; this.__channel = channelId; this.__own = own; };
DeviceSyncMesh.prototype.stop = function () {};
DeviceSyncMesh.prototype.setPeers = async function (ids) { peerSets.push([...ids]); };
DeviceSyncMesh.prototype.sendTo = function (peer, raw) { sent.push({ peer, frame: JSON.parse(raw) }); return true; };

const { addPasswordEntry } = await import("../src/app/lib/passwords/entries.ts");
// 3642z: the entries run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
addPasswordEntry({ name: "Sparkasse", username: "mia", password: "geheim-1", url: "sparkasse.de", note: "PIN 1234" });

const { ensureAccountSecret } = await import("../src/app/auth/account-secret.ts");
const { deriveVaultKeyBytes, VAULT_ROOM_PREFIX } = await import("../src/app/lib/passwords/vault-material.ts");
// 4460ab: the snapshot is opened as the vault device opens it.
const { openSnapshot } = await import("../extension/src/vault-frames.ts");
const { getVaultFeed, VAULT_DEVICE_READY_EVENT, VAULT_DEVICES_CHANGED_EVENT } = await import("../src/app/lib/passwords/vault-feed.ts");
// 3435b: the list asks only with this run's session token (the line's auth_ok).
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
(await import("../src/app/auth/session-token.ts")).setSessionToken("tok-vault-feed");
const { PASSWORDS_CHANGED_EVENT } = await import("../src/app/lib/passwords/entries.ts");

const feed = getVaultFeed();
await feed.start();
ok(mesh && mesh.roomPrefix === VAULT_ROOM_PREFIX, "F1 the feed runs its own mesh under the vault room prefix");
ok(mesh.__channel && mesh.__channel !== "eudi-anchor-vault-feed", "F1 the channel is derived, not the anchor");
ok(JSON.stringify(peerSets.at(-1)) === '["VX-ONE","VX-NOKEY"]', "F1 the peers are exactly the account's vault devices");
ok(fired.some((e) => e.type === VAULT_DEVICES_CHANGED_EVENT), "F1 the device page hears the list was read");

const cb = mesh.cb;
const framesTo = (peer) => sent.filter((s) => s.peer === peer).map((s) => s.frame);

// F2
cb.onPeerReachable("VX-ONE");
await wait(50);
let f = framesTo("VX-ONE");
ok(f.length === 2 && f[0].t === "key" && typeof f[0].env === "string" && f[1].t === "snap", "F2 reachable → key, then snapshot");
const key = await deriveVaultKeyBytes(ensureAccountSecret());
const snap = await openSnapshot(key, f[1]);
ok(snap && snap.items?.length === 1 && snap.items[0].name === "Sparkasse" && snap.items[0].password === "geheim-1", "F2 the snapshot opens with the current account secret's key");
ok(snap && !JSON.stringify(snap).includes("PIN 1234"), "F2 the note never travels");

// F3
cb.onPeerReachable("VX-NOKEY");
await wait(50);
ok(framesTo("VX-NOKEY").filter((x) => x.t === "key").length === 0, "F3 a device without a public key gets no key");

// F4 / F5
sent.length = 0;
cb.onFrame(JSON.stringify({ v: 1, t: "want" }), "VX-STRANGER");
cb.onFrame(JSON.stringify({ v: 1, t: "snap", iv: "x", ct: "y" }), "VX-ONE");
cb.onFrame(JSON.stringify({ v: 1, t: "put", item: { name: "evil" } }), "VX-ONE");
cb.onFrame("not json", "VX-ONE");
await wait(50);
ok(sent.length === 0, "F4/F5 strangers and anything but `want` get no answer");
ok(!fired.some((e) => e.type === VAULT_DEVICE_READY_EVENT && e.detail?.deviceId === "VX-STRANGER"), "F4 a stranger's `want` never reports a pairing as through");

// F6
const readyBefore = fired.filter((e) => e.type === VAULT_DEVICE_READY_EVENT).length;
cb.onFrame(JSON.stringify({ v: 1, t: "want" }), "VX-ONE");
await wait(50);
f = framesTo("VX-ONE");
ok(f.length === 2 && f[0].t === "key" && f[1].t === "snap", "F6 `want` → key and snapshot again");
const ready = fired.filter((e) => e.type === VAULT_DEVICE_READY_EVENT);
ok(ready.length === readyBefore + 1 && ready.at(-1).detail?.deviceId === "VX-ONE", "F6 the ready event names the device");

// F7
sent.length = 0;
dispatchEvent(new Event(PASSWORDS_CHANGED_EVENT));
dispatchEvent(new Event(PASSWORDS_CHANGED_EVENT));
await wait(300);
ok(sent.length === 0, "F7 nothing before the debounce");
await wait(800);
ok(framesTo("VX-ONE").length === 1 && framesTo("VX-ONE")[0].t === "snap", "F7 one fresh snapshot per reachable device after a change");

// F8
const setsBefore = peerSets.length;
listAnswer = { ok: false };
await feed.reseed();
ok(peerSets.length === setsBefore, "F8 no answer from the server → the peers stand");

// F9
listAnswer = { ok: true, body: { vault_devices: [{ device_id: "VX-NOKEY", device_name: "Firefox" }] } };
await feed.reseed();
ok(JSON.stringify(peerSets.at(-1)) === '["VX-NOKEY"]', "F9 a removed device is no longer a peer");
sent.length = 0;
dispatchEvent(new Event(PASSWORDS_CHANGED_EVENT));
await wait(1000);
ok(framesTo("VX-ONE").length === 0, "F9 a removed device gets no more snapshots");
cb.onFrame(JSON.stringify({ v: 1, t: "want" }), "VX-ONE");
await wait(50);
ok(framesTo("VX-ONE").length === 0, "F9 and its `want` is not answered");

feed.stop();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nvault-feed: all checks green");
process.exit(0);
