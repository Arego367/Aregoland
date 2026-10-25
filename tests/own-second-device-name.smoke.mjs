// 3749f (tester, check 11:P73): A's second device A2 pins a text in a group.
// On B and on A2 the entry stands under A's name — but on A itself its byline
// read „Unbekannt": the member-name resolver knew only THIS device as „me",
// and the stranger cascade knows none of my own devices.
//
// Checked: every device of my own account resolves to my own name (pinboard,
// „Wer bringt was" claims, poll voters, cost rows all go through
// `resolveMemberName`), a foreign device still goes through the cascade, and
// an unknown one stays „Unbekannt".
//
// Mutant: tests/mutants/tests/own-second-device-name.smoke.mjs.patch (the
// own-device test dropped from `resolveKnownMemberName`) → red.
//
// Runs as:  npx tsx tests/own-second-device-name.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const A = "aa11bb22cc33";        // this device
const A2 = "a2a2b3b3c4c4";       // my second device (account registry)
const B = "dd44ee55ff66";        // a contact
const STRANGER = "77dd88ee99ff"; // nobody known

localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: A, displayName: "Prüf-A", publicKeyJwk: {} }));
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify([A, A2]));
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: B, displayName: "Prüf-B", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
]));

const { resolveMemberName, resolveKnownMemberName } = await import("../src/app/lib/app-helpers.ts");
const { default: i18n } = await import("../src/i18n/i18n.ts");
await i18n.changeLanguage("de");
const UNKNOWN = i18n.t("menschen.unknownLabel");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

ok(resolveMemberName(A, A) === "Prüf-A", "this device is me");
ok(resolveMemberName(A2, A) === "Prüf-A", "my second device is me too — a pin from A2 reads „Prüf-A“ on A, not „Unbekannt“");
ok(resolveKnownMemberName(A2, A) === "Prüf-A", "the null-or-name form answers my name for A2 as well");
ok(resolveMemberName(B, A) === "Prüf-B", "a contact keeps the name from the cascade");
ok(resolveMemberName(STRANGER, A) === UNKNOWN, "an unknown device stays „Unbekannt“");
ok(resolveKnownMemberName(STRANGER, A) === null, "… and the null form says nothing");
ok(resolveMemberName("", A) === UNKNOWN, "no device id is never me");

console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) ROT.`);
process.exit(failed === 0 ? 0 : 1);
