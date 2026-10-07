// 2943bn (audit D4 + D5) / 3006a — an unconfirmed guardian decides nothing.
//
// D4 (child side, src/app/lib/guardian-setting-admission.ts): a guardian
// setting from a guardian the server has NOT confirmed (`guardian_confirmed`,
// 1346) is refused — signed or not — the same bolt as at the group approvals.
// Only an explicit `true` counts; a missing field is a no (S10).
//
// D5 (guardian side, src/app/lib/guardian-settings-send.ts): the server's
// `guardian_not_confirmed` and `device_not_verified` are FINAL refusals — they
// do not heal by sending the same package again, so the device is reported as
// refused (with the code) and NOT held / marked for re-delivery. A healable
// failure (503) is still held, as before.
//
// Checks:
//   1) counter-check: confirmed guardian, valid signature → admitted
//   2) `guardian_confirmed` missing → refused „guardian-not-confirmed"
//   3) `guardian_confirmed:false` → refused „guardian-not-confirmed", even with
//      a valid signature
//   4) the confirmation check never lets a stranger past „not-a-guardian"
//   5) send: `guardian_not_confirmed` → refused, code named, not held
//   6) send: `device_not_verified` → refused, code named, not held
//   7) send: 503 → held (undelivered + resend marker), not refused
//   8) every key FamilyTab's refusalText() names stands in de.json — the two
//      D5 sentences were missing, so the guardian saw a raw key (3006a)
//
// Run:  npx tsx tests/guardian-not-confirmed-bolt.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
class FakeWebSocket {
  constructor() { this.readyState = 0; }
  send() {}
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

let answer = null; // null = 200; else { status, body }
globalThis.fetch = async () => {
  if (answer) return { ok: false, status: answer.status, json: async () => answer.body };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const { guardianSettingSignedData, guardianSettingFskField } = await import("../src/app/lib/guardian-grant-signing.ts");
const { admitGuardianSetting } = await import("../src/app/lib/guardian-setting-admission.ts");
const { sendGuardianSettingToChildDevices } = await import("../src/app/lib/guardian-settings-send.ts");

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

async function makeIdentity(name) {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

const guardian = await makeIdentity("Parent");
const child = await makeIdentity("Kid");
const resolver = async (id) => (id === guardian.deviceId ? guardian.publicKeyJwk : null);

let tick = Date.UTC(2026, 9, 7, 10, 0, 0);
async function signedInput(kategorie = "quiet_hours") {
  const timestamp = new Date(tick += 1000).toISOString();
  const payloadEncrypted = "cipher-" + tick;
  const signature = await signData(
    getSigningKey(guardian),
    guardianSettingSignedData(child.deviceId, kategorie, timestamp, guardianSettingFskField(undefined), payloadEncrypted),
  );
  return {
    childDeviceId: child.deviceId, kategorie, guardianId: guardian.deviceId, signature, timestamp,
    payloadEncrypted, fskLevel: undefined, guardianKeyFallback: null,
  };
}
const asChild = (extra) => store.set("aregoland_identity", JSON.stringify({ ...child, is_child: true, guardians: [guardian.deviceId], ...extra }));

console.log("── D4: child side admission ──");
asChild({ guardian_confirmed: true });
let r = await admitGuardianSetting(await signedInput(), resolver);
ok("confirmed guardian + valid signature → admitted", r.ok === true && r.reason === "ok");

asChild({});
r = await admitGuardianSetting(await signedInput(), resolver);
ok("guardian_confirmed missing → guardian-not-confirmed", r.ok === false && r.reason === "guardian-not-confirmed");

asChild({ guardian_confirmed: false });
r = await admitGuardianSetting(await signedInput(), resolver);
ok("guardian_confirmed:false → guardian-not-confirmed despite valid signature", r.ok === false && r.reason === "guardian-not-confirmed");

asChild({ guardian_confirmed: "true" });
r = await admitGuardianSetting(await signedInput(), resolver);
ok("guardian_confirmed as string \"true\" is not a yes", r.ok === false && r.reason === "guardian-not-confirmed");

asChild({ guardian_confirmed: true, guardians: ["000000000001"] });
r = await admitGuardianSetting(await signedInput(), resolver);
ok("stranger with a confirmed account → still not-a-guardian", r.ok === false && r.reason === "not-a-guardian");

console.log("── D5: guardian side final refusals ──");
store.clear();
store.set("aregoland_identity", JSON.stringify(guardian));
store.set("aregoland_linked_children", JSON.stringify([{ childId: child.deviceId, displayName: "Kid", groupId: child.deviceId, fsk_stufe: 0 }]));
store.set("aregoland_contacts", JSON.stringify([{ deviceId: child.deviceId, name: "Kid", publicKeyJwk: child.publicKeyJwk }]));
const markers = () => {
  try { return JSON.parse(localStorage.getItem("aregoland_child_resend_pending") ?? "[]") ?? []; } catch { return []; }
};
const isMarked = () => JSON.stringify(markers()).includes(child.deviceId);

for (const code of ["guardian_not_confirmed", "device_not_verified"]) {
  localStorage.removeItem("aregoland_child_resend_pending");
  answer = { status: 403, body: { error: code } };
  const res = await sendGuardianSettingToChildDevices(guardian, [child.deviceId], "quiet_hours", "update", JSON.stringify({ enabled: true, windows: [] }));
  ok(`${code}: device refused, code named, nothing delivered`,
    res.delivered === 0 && res.refusedDevices.includes(child.deviceId) && res.refusalCode === code);
  ok(`${code}: NOT held for re-delivery`, !res.undeliveredDevices.includes(child.deviceId) && !isMarked());
}

localStorage.removeItem("aregoland_child_resend_pending");
answer = { status: 503, body: { error: "unavailable" } };
const res503 = await sendGuardianSettingToChildDevices(guardian, [child.deviceId], "quiet_hours", "update", JSON.stringify({ enabled: true, windows: [] }));
ok("503: held (undelivered + marker), not refused",
  res503.undeliveredDevices.includes(child.deviceId) && res503.refusedDevices.length === 0 && isMarked());

console.log("── refusal texts exist ──");
{
  const { readFileSync } = await import("node:fs");
  const tab = readFileSync(new URL("../src/app/components/settings/FamilyTab.tsx", import.meta.url), "utf8");
  const body = tab.slice(tab.indexOf("function refusalText("), tab.indexOf("function refusalText(") + 1500);
  const keys = [...body.slice(0, body.indexOf("\n}\n")).matchAll(/"(settings\.[A-Za-z]+)"/g)].map((m) => m[1]);
  const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
  const has = (k) => k.split(".").reduce((o, p) => (o && typeof o === "object" ? o[p] : undefined), de);
  const missing = keys.filter((k) => typeof has(k) !== "string");
  ok(`refusalText keys all in de.json (${keys.length} read; missing: ${missing.join(", ") || "none"})`,
    keys.length >= 6 && missing.length === 0);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
