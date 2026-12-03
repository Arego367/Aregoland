// Passwort-Tresor (597am) — the vault device's material, frames and pairing code.
//
// Guards:
//   • the vault key is HKDF(account secret) under its OWN label: stable, one
//     per secret, and not the device-sync key of the same secret — holding it
//     opens the vault snapshots and nothing else;
//   • the channel is derived from the anchor and is not the anchor;
//   • a snapshot opens with the right key only; the note never travels;
//   • a vault device may only say `want` — every other frame is refused;
//   • an extension's code (`AG1v`) round-trips, a tampered id is refused, and
//     the full-device parser NEVER reads it as a device (that would hand it the
//     whole account).
//
// Runs as:  npx tsx tests/passwords-vault-device.smoke.mjs

globalThis.window = globalThis;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

const m = await import("../src/app/lib/passwords/vault-material.ts");
// 4460ab: the vault device's reading is the extension's own; the full device's gate is card 13's `feed` in the core.
const x = await import("../extension/src/vault-frames.ts");
const core = await import("../src/app/lib/core/app-core.ts");
await core.whenCards();
const accept = (raw) => core.queryCard(core.CoreCard.Passwords, { feed: { q: "accept", frame: raw } });
const { buildVaultDeviceQr, parseVaultDeviceQr, vaultDeviceBrowser } = await import("../src/app/lib/passwords/vault-pairing.ts");
const { parseDeviceAddQrPayload } = await import("../src/app/lib/device-pairing.ts");
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

let failed = 0;
const ok = (c, msg) => { if (c) console.log(`  ✓ ${msg}`); else { failed++; console.log(`  ✗ ${msg}`); } };
const hex = (b) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");

// key + channel
const k1 = await m.deriveVaultKeyBytes("secret-one");
ok(k1.length === 32 && hex(k1) === hex(await m.deriveVaultKeyBytes("secret-one")), "vault key: 32 bytes, stable");
ok(hex(k1) !== hex(await m.deriveVaultKeyBytes("secret-two")), "another secret, another key (follows rotation)");
const enc = new TextEncoder();
const base = await crypto.subtle.importKey("raw", enc.encode("secret-one"), "HKDF", false, ["deriveBits"]);
const syncKey = new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode("aregoland-device-sync-key"), info: enc.encode("v1") }, base, 256));
ok(hex(syncKey) !== hex(k1), "not the device-sync key of the same secret");
const ch = await m.deriveVaultChannelId("eudi-anchor-xyz");
ok(ch.length === 32 && !ch.includes("eudi") && ch === (await m.deriveVaultChannelId("eudi-anchor-xyz")), "channel: derived, stable, not the anchor");

// snapshot
const entries = [{ id: "a", name: "GitHub", password: "pw", note: "SECRET NOTE", tone: "violet", createdAt: "x", updatedAt: "x" }];
// The note never travels: the core's snapshot (vault-feed F2, vault-feed.json) — here an item as it comes.
const items = entries.map(({ note: _n, ...rest }) => rest);
const frame = await m.sealSnapshot(k1, { v: 1, at: 5, items });
ok(!JSON.stringify(frame).includes("GitHub") && !JSON.stringify(frame).includes("pw\""), "sealed: nothing readable on the wire");
const opened = await x.openSnapshot(k1, frame);
ok(opened?.items?.[0]?.name === "GitHub" && opened.at === 5, "opens with the right key");
ok((await x.openSnapshot(await m.deriveVaultKeyBytes("secret-two"), frame)) === null, "not with another key");
ok(x.keyFromText(m.keyToText(k1)) && hex(x.keyFromText(m.keyToText(k1))) === hex(k1), "key text round trip");
ok(x.keyFromText(m.keyToText(k1.slice(0, 31))) === null && x.keyFromText("not base64!") === null, "a key of another length or no key is none");

// frames
ok(accept(JSON.stringify({ v: 1, t: "want" })), "a vault device may say want");
ok(!accept(JSON.stringify(frame)), "it may not send a snapshot");
ok(!accept(JSON.stringify({ v: 1, t: "key", env: "x" })), "nor a key");
ok(!accept(JSON.stringify({ type: "sync_change", pot: "password_entry" })), "nor a device-sync change");
ok(!accept(JSON.stringify({ v: 2, t: "want" })) && !accept("garbage"), "nor another version or garbage");
// What the vault device reads (extension/src/vault-frames.ts).
ok(x.parseVaultFrame(JSON.stringify(frame))?.t === "snap" && x.parseVaultFrame(JSON.stringify({ v: 1, t: "key", env: "e" }))?.env === "e", "the vault device reads a snapshot and a key frame");
ok(x.parseVaultFrame(JSON.stringify({ v: 2, t: "snap", iv: "a", ct: "b" })) === null && x.parseVaultFrame(JSON.stringify({ v: 1, t: "key", env: 5 })) === null && x.parseVaultFrame("garbage") === null, "the vault device drops another version, a broken frame and garbage");

// pairing code
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
const id = await deriveDeviceIdFromJwk(jwk);
const code = buildVaultDeviceQr(id, raw, "Chrome auf Windows");
ok(code.startsWith("AG1v:"), "the extension's code carries its own stamp");
const parsed = await parseVaultDeviceQr(code);
ok(parsed?.deviceId === id && parsed.label === "Chrome auf Windows" && parsed.publicKeyJwk.x === jwk.x, "round trip");
ok((await parseVaultDeviceQr(code.replace(id, id.slice(0, -2) + (id.endsWith("00") ? "11" : "00")))) === null, "a tampered id is refused");
ok((await parseDeviceAddQrPayload(code)) === null, "NEVER read as a full device");
ok(vaultDeviceBrowser("Firefox auf Linux") === "Firefox" && vaultDeviceBrowser("Chrome auf Windows") === "Chrome" && vaultDeviceBrowser("x") === null, "browser from the label");

if (failed) { console.log(`\n✗ ${failed} failed`); process.exit(1); }
console.log("\n✓ passwords-vault-device smoke green");
