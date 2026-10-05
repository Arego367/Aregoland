// 2945t/2945ai — a house above this device's FSK is not even loaded, unless
// the device is in it (Aras 2943s, 2943af). Measures the rule module
// `space-fsk-load.ts` and the repair of a poisoned house version counter
// (2945, from 2943c).
//
//   1) member below the house's level stays (a guardian brought the child in)
//   2) adult member in a children's house stays (441j)
//   3) founder below the own house's level stays (own device or sibling)
//   4) non-member public house: the whole set counts
//   5) unknown own level → nothing is dropped
//   6) purgeSpacesAboveOwnFsk removes exactly the failing non-member houses
//   6b) a child's second device not yet in the roster's device list keeps the
//       house (membership by account, 2945at); a private house is never purged
//   7) a stored version 1e9 is repaired on load; a sane one stays
//
// Runs as:  npx tsx tests/space-fsk-load.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const ME = "kid000000001";
const MY_PC = "kid000000002";
const FOUNDER = "adult0000001";

const { storedSpaceFailsOwnFsk, purgeSpacesAboveOwnFsk } =
  await import("../src/app/lib/space-fsk-load.ts");
const { SpaceVersionStore, MAX_PLAUSIBLE_STORED_VERSION } = await import("../src/app/lib/gossip.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const grant = (levels) => ({ v: 1, space_id: "x", levels, issued_at: 1, founder_id: FOUNDER, sig: "s" });
const house = (id, { levels, founderId = FOUNDER, members = [FOUNDER, ME], visibility = "private" } = {}) => ({
  id, name: id, founderId, visibility,
  fsk: levels ? levels[0] : 18, ...(levels ? { fskLevels: levels, fskGrant: grant(levels) } : {}),
  members: members.map((d) => ({ deviceId: d, displayName: d, role: d === founderId ? "founder" : "guest" })),
  posts: [], channels: [], rooms: [], reports: [], customRoles: [],
});

// 1) member below the house's level (2945ai: stays)
ok("12 in an 18 house: stays", storedSpaceFailsOwnFsk(house("a", { levels: [18] }), ME, 12) === false);
ok("12 in a house without own setting: stays", storedSpaceFailsOwnFsk(house("g"), ME, 6) === false);

// 2) adult in a children's house
ok("18 in a {6,12} house: stays", storedSpaceFailsOwnFsk(house("d", { levels: [6, 12] }), ME, 18) === false);

// 3) founder below the own house's level
ok("founder 16 in own {18} house: stays",
  storedSpaceFailsOwnFsk(house("e", { levels: [18], founderId: ME }), ME, 16) === false);
{
  const h = house("f", { levels: [18], founderId: ME, members: [ME] });
  h.members[0].memberDevices = { devices: [{ deviceId: MY_PC }] };
  ok("founder's sibling device: stays", storedSpaceFailsOwnFsk(h, MY_PC, 16) === false);
}

// 4) non-member public house
ok("non-member, own level not in set: fails",
  storedSpaceFailsOwnFsk(house("h", { levels: [16, 18], members: [FOUNDER], visibility: "public" }), ME, 12) === true);
ok("non-member, own level in set: stays",
  storedSpaceFailsOwnFsk(house("i", { levels: [12], members: [FOUNDER], visibility: "public" }), ME, 12) === false);

// 4b) second device of a member account, not yet in memberDevices (2945at)
{
  const pub = house("k", { levels: [18], visibility: "public" });
  store.clear();
  ok("second device without account roster: public house fails", storedSpaceFailsOwnFsk(pub, MY_PC, 12) === true);
  localStorage.setItem("aregoland_account_devices", JSON.stringify({
    [ME]: { deviceId: ME, publicKeyJwk: {}, isMain: true, updatedAt: "" },
    [MY_PC]: { deviceId: MY_PC, publicKeyJwk: {}, isMain: false, updatedAt: "" },
  }));
  ok("second device, own account is a member: stays", storedSpaceFailsOwnFsk(pub, MY_PC, 12) === false);
  store.clear();
  ok("private house without recognisable membership: never dropped",
    storedSpaceFailsOwnFsk(house("l", { levels: [18], members: [FOUNDER] }), MY_PC, 12) === false);
}

// 5) unknown own level
ok("unknown own level: nothing dropped", storedSpaceFailsOwnFsk(house("j", { levels: [18] }), ME, null) === false);

// 6) purge
{
  store.clear();
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 12, verified: true, verifiedAt: null, method: "account" }));
  localStorage.setItem("aregoland_spaces", JSON.stringify([
    house("p18", { levels: [18] }),
    house("p12", { levels: [12, 16, 18] }),
    house("pnogrant"),
    house("pown", { levels: [18], founderId: ME }),
    house("ppub", { levels: [16, 18], members: [FOUNDER], visibility: "public" }),
  ]));
  const removed = await purgeSpacesAboveOwnFsk(ME);
  const left = JSON.parse(localStorage.getItem("aregoland_spaces")).map((s) => s.id).sort();
  ok(`removed only the foreign public one (got ${removed.sort().join(",")})`,
    removed.join(",") === "ppub");
  ok(`kept every house I am in (got ${left.join(",")})`, left.join(",") === "p12,p18,pnogrant,pown");
  const deleted = JSON.parse(localStorage.getItem("aregoland_deleted_spaces") ?? "[]");
  ok("no re-creation guard is left behind", !deleted.includes("ppub"));

  store.delete("aregoland_fsk");
  localStorage.setItem("aregoland_spaces", JSON.stringify([house("q18", { levels: [18] })]));
  ok("without an own level the purge does nothing", (await purgeSpacesAboveOwnFsk(ME)).length === 0);
}

// 7) version repair
{
  store.clear();
  localStorage.setItem("aregoland_space_versions", JSON.stringify({
    poisoned: { version: 1e9, lastChangedBy: "x", lastChangedRole: "founder", lastChangedAt: "" },
    sane: { version: 42, lastChangedBy: "y", lastChangedRole: "member", lastChangedAt: "" },
  }));
  ok("a poisoned counter reads as 0", SpaceVersionStore.get("poisoned").version === 0);
  ok("a sane counter stays", SpaceVersionStore.get("sane").version === 42);
  const stored = JSON.parse(localStorage.getItem("aregoland_space_versions"));
  ok("the repair is written back", !("poisoned" in stored) && stored.sane.version === 42);
  ok("the bound is far above any real house", MAX_PLAUSIBLE_STORED_VERSION >= 100_000);
}

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
