// 2943: `acceptContactPayload` (src/app/lib/contact-accept.ts) — the ONE place
// that redeems a checked contact code for short code and scan. The forwarded
// link (ContactLinkDialog) keeps its own path: it carries no pairing secret, so
// its owner learns of it as a contact request (2955ca) — under the switch
// „Anfragen erlauben" like any request (Aras 2943cs).
//
// Checked (the property, not the wording):
//   1) first redeem: contact saved, status "mutual", nonce spent, `pairing`
//      is a promise
//   2) a second redeem of the same code (double tap) returns null and saves /
//      sends nothing again
//   3) a code-borne AL-ID that is not in AL-ID form is not stored
//   4) a pairing that fails resolves `false` (never rejects) — the dialogs show
//      their warning on it
//
// Runs as:  npx tsx tests/contact-accept.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// No network in this test: every delivery attempt fails.
globalThis.fetch = async () => { throw new Error("offline (test)"); };

const ME = "aa11bb22cc33";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Me" }));

const { acceptContactPayload } = await import("../src/app/lib/contact-accept.ts");
const { loadContacts, isNonceUsed } = await import("../src/app/auth/contacts.ts");
const { getContactStatus } = await import("../src/app/lib/chats.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r("timeout"), ms))]);

const PEER = "dd44ee55ff66";
const payload = (over = {}) => ({
  v: 1,
  deviceId: PEER,
  displayName: "Peer",
  publicKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" },
  exp: Date.now() + 60_000,
  n: "nonce-0001",
  ...over,
});

console.log("── 1) first redeem ──");
const p1 = payload({ al_id: "AL-Peer1" });
const first = await acceptContactPayload(null, p1);
ok("returns the accepted contact", !!first && first.contact.deviceId === PEER);
const saved = loadContacts().find((c) => c.deviceId === PEER);
ok("contact is stored", !!saved && saved.displayName === "Peer");
ok("status is mutual", getContactStatus(PEER) === "mutual");
ok("nonce is spent", isNonceUsed(p1.n));
ok("pairing is a promise", !!first && typeof first.pairing?.then === "function");

console.log("── 2) double tap ──");
const countBefore = loadContacts().length;
const second = await acceptContactPayload(null, p1);
ok("second redeem of the same code → null", second === null);
ok("…nothing saved twice", loadContacts().length === countBefore);
const [a, b] = await Promise.all([
  acceptContactPayload(null, payload({ n: "nonce-0002", deviceId: "112233445566" })),
  acceptContactPayload(null, payload({ n: "nonce-0002", deviceId: "112233445566" })),
]);
ok("two parallel redeems → exactly one wins", [a, b].filter(Boolean).length === 1);

console.log("── 3) AL-ID form ──");
const junk = await acceptContactPayload(null, payload({ n: "nonce-0003", deviceId: "99aa88bb77cc", al_id: "<script>" }));
ok("an AL-ID not in AL-ID form is not stored", !!junk && junk.contact.alId === undefined);

console.log("── 4) failed pairing resolves false ──");
const res = await withTimeout(first.pairing.then((v) => v, () => "rejected"), 10_000);
ok("pairing settles to a boolean, never rejects", res === false || res === true);
ok("…and without identity / network it is not reported as delivered", res === false);

for (const f of ["AddContactScreen", "QRCodeScreen"]) {
  const src = readFileSync(new URL(`../src/app/components/${f}.tsx`, import.meta.url), "utf8");
  ok(`${f} redeems through acceptContactPayload and reads the pairing result`,
    src.includes("acceptContactPayload(") && /accepted\.pairing\.then\(\(ok\) =>/.test(src) && src.includes("addContact.pairingDeliveryFailed"));
}

console.log(failed ? `\n${failed} rot.` : "\nAlles grün.");
process.exit(failed ? 1 : 0);
