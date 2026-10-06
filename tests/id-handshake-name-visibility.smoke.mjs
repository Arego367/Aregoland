// 2943 (profile visibility, Aras: enforce per recipient) — the P2P identity
// handshake (`sendIdHandshake`) carries my display name only to a recipient
// that may see „Persönliche Daten" (`profileFieldsVisibleTo`, the same rule as
// the profile share). A blocked peer never gets it; a withheld name is
// announced (`nameWithheld`) and the receiver drops its cached one
// (`storeLearnedIdentityKey(..., { dropName: true })`).
//
// Driven on the real P2PManager.sendIdHandshake with a fake open channel.
//
// Runs as:  npx tsx tests/id-handshake-name-visibility.smoke.mjs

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

const ME = "aa11bb22cc33";
const FAMILY = "dd44ee55ff66";
const WORK = "112233445566";
const OWN = "77aa77bb77cc";

store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras" }));
store.set("aregoland_contact_categories", JSON.stringify({ [FAMILY]: ["family"], [WORK]: ["work"] }));

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { savePrivacyVisibility, loadPrivacyVisibility } = await import("../src/app/lib/privacy-visibility.ts");
const { storeLearnedIdentityKey, getLearnedIdentityName } = await import("../src/app/lib/learned-identity-keys.ts").then((m) => ({
  storeLearnedIdentityKey: m.storeLearnedIdentityKey,
  getLearnedIdentityName: (id) => {
    for (const k of store.keys()) {
      try { const map = JSON.parse(store.get(k)); if (map && map[id]?.jwk) return map[id].name; } catch { /* not json */ }
    }
    return undefined;
  },
}));

let failed = 0;
const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };
const setPersonal = (level, cats) => savePrivacyVisibility({ ...loadPrivacyVisibility(), personal: level, personalCats: cats });
const pair = (a, b) => [a, b].sort().join(":");

const m = new P2PManager();
m.encryptForRelay = async (_c, text) => text; // the payload is the measurement
async function handshakeTo(roomId) {
  const sent = [];
  const c = {
    roomId,
    channel: { readyState: "open", send: (x) => sent.push(x) },
    sessionKey: {},
    identityPayload: JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC" } }),
  };
  await m.sendIdHandshake(c);
  return sent.length ? JSON.parse(sent[0]) : null;
}

// 1) allowed → name travels
setPersonal("custom", ["family"]);
let p = await handshakeTo(pair(ME, FAMILY));
ok("1 the family contact (allowed) gets my name", p?.displayName === "Aras" && !p?.nameWithheld);

// 2) not allowed → no name, announced as withheld
p = await handshakeTo(pair(ME, WORK));
ok("2 the work contact (not allowed) gets no name", !!p && p.displayName === undefined);
ok("2 …and is told the name is withheld", p?.nameWithheld === true);
ok("2 …the rest of the handshake still goes (key, capabilities)", !!p?.publicKeyJwk && p?.deliveryCapable === true);

// 3) none → nobody (but own devices)
setPersonal("none", []);
p = await handshakeTo(pair(ME, FAMILY));
ok("3 \"none\": even the family contact gets no name", p?.displayName === undefined && p?.nameWithheld === true);
store.set("aregoland_account_devices", JSON.stringify({ [OWN]: { deviceId: OWN } }));
const ownSees = (await handshakeTo(pair(ME, OWN)))?.displayName === "Aras";
ok("3 my own account device still gets my name" + (ownSees ? "" : " (roster key differs — see account-devices ROSTER_KEY)"), ownSees);

// 4) blocked → never, even with "all"
setPersonal("all", []);
store.set("aregoland_blocked", JSON.stringify([FAMILY]));
p = await handshakeTo(pair(ME, FAMILY));
ok("4 a blocked contact gets no name even with \"all\"", p?.displayName === undefined && p?.nameWithheld === true);
p = await handshakeTo(pair(ME, WORK));
ok("4 …an unblocked one does (\"all\")", p?.displayName === "Aras");
store.delete("aregoland_blocked");

// 5) receiver: a withheld name drops the cached one
storeLearnedIdentityKey(WORK, { kty: "EC", x: "1" }, "Alter Name");
ok("5 precondition: the receiver cached a name", getLearnedIdentityName(WORK) === "Alter Name");
storeLearnedIdentityKey(WORK, { kty: "EC", x: "1" }, undefined);
ok("5 a frame without a name keeps the cache (presence key learning)", getLearnedIdentityName(WORK) === "Alter Name");
storeLearnedIdentityKey(WORK, { kty: "EC", x: "1" }, undefined, { dropName: true });
ok("5 a withheld name drops the cached one", getLearnedIdentityName(WORK) === undefined);

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
