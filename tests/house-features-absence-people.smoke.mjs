// 3382cg — two house decisions:
//   F  no dead feature switches: „Channels" and „Custom-Rollen" are no
//      switches any more (they always work). Their keys stay in the stored
//      record and on the wire (an older peer compares them), new houses send
//      them as on, and an old payload carrying them reads without fault.
//   A  the status board counts PEOPLE, not reports: one person reported twice,
//      or from two of their devices, is one absent.
//
// Runs as:  npx tsx tests/house-features-absence-people.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

const { code } = await import("./harness/source-reader.mjs");
const {
  FEATURE_GROUPS, TEMPLATES, LEGACY_FEATURE_KEYS, ALL_FEATURES_ON, normalizeFeatures, countAbsentPeople,
} = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

// F1 no switch for the legacy keys
const shown = FEATURE_GROUPS.flatMap((g) => g.keys);
ok(!shown.includes("channels") && !shown.includes("customRoles"), "F1 the features step lists neither Channels nor Custom-Rollen");
ok(shown.includes("rooms") && shown.includes("absence"), "F1b the other switches stay");

// F2 no „Noch nicht eingebaut" mark left
const screen = code("src/app/components/SpacesScreen.tsx");
ok(!/FEATURE_NOT_IMPLEMENTED|feature_notImplementedBadge/.test(screen), "F2 no not-built mark in the house screen");

// F3 every template sends the legacy keys as on (an old peer shows the truth)
ok(TEMPLATES.every((t) => LEGACY_FEATURE_KEYS.every((k) => t.defaultFeatures[k] === true)), "F3 every template carries channels/customRoles: true");

// F4 an old payload with the flags reads without fault and keeps them as sent
const oldOff = normalizeFeatures({ ...ALL_FEATURES_ON, channels: false, customRoles: false }, ALL_FEATURES_ON);
ok(oldOff.channels === false && oldOff.customRoles === false && oldOff.rooms === true, "F4 an old payload's flags pass through unchanged");
const noKeys = normalizeFeatures({ rooms: true }, ALL_FEATURES_ON);
ok(noKeys.channels === true && noKeys.customRoles === true, "F4b a payload without them fills them as on");

// A1 people, not reports
const members = [
  { deviceId: "anna-phone", memberDevices: { devices: [{ deviceId: "anna-phone" }, { deviceId: "anna-laptop" }] } },
  { deviceId: "ben" },
];
ok(countAbsentPeople([{ memberId: "ben" }, { memberId: "ben" }], members) === 1, "A1 one person reported twice counts once");
ok(countAbsentPeople([{ memberId: "anna-phone" }, { memberId: "anna-laptop" }], members) === 1, "A2 two devices of one person count once");
ok(countAbsentPeople([{ memberId: "anna-laptop" }, { memberId: "ben" }], members) === 2, "A3 two people count two");
ok(countAbsentPeople([{ memberId: "gone" }, { memberId: "ben" }], members) === 2, "A4 a report of someone no longer listed still counts as one person");
ok(countAbsentPeople([], members) === 0, "A5 nobody reported → 0");

// A6 both counting places use it
const tab = code("src/app/components/spaces/StatusTab.tsx");
ok(/countAbsentPeople\(activeAbsences, selectedSpace\.members\)/.test(tab) && !/count: activeAbsences\.length/.test(tab), "A6 the status board header counts people");
ok(/activeAbsenceCount = countAbsentPeople\(/.test(screen), "A7 the status tile counts people");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nhouse-features-absence-people: all checks green");
