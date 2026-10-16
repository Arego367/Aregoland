// 3301 (U5, CEO 3301t) — „Haus verlassen am …" and „Brauchst du dieses Profil noch?".
//
//   1. Leaving the last Haus notes the day AND the Haus's name; using the
//      profile again (join, swap) ends both.
//   2. The question is due 6 months after leaving, and for a profile never
//      in a Haus 6 months after its last use (made, card changed); not before,
//      never for a profile in a Haus, never for a hidden one.
//   3. Asked once: „Behalten" (`keptAt`) ends it for good — and that answer
//      travels to the own devices.
//
// Runs as:  npx tsx tests/unused-profile.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const { dueUnusedProfile } = await import("../src/app/lib/identities/unused-profile.ts");
const { bindJoinProfile } = await import("../src/app/lib/identities/join-profile.ts");
const { toOwnIdentityItem } = await import("../src/app/lib/identities/identity-list-sync.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };
const NOW = Date.parse("2026-10-16T12:00:00.000Z");
const monthsAgo = (n) => { const d = new Date(NOW); d.setMonth(d.getMonth() - n); return d.toISOString(); };
const rec = (id, nickname, extra = {}) => ({ id, deviceIds: [`AC-${id}`], alId: null, nickname, avatar: null, createdAt: monthsAgo(24), hidden: false, ...extra });

// 1.
registry.putIdentity(rec("garten", "Lena"));
registry.bindIdentity("garten", "haus", "space-g");
haus.leaveHausBinding("space-g", "Gartenverein Nord");
const g = registry.getIdentity("garten");
ok(!!g.leftAt && g.leftPlace === "Gartenverein Nord", "1: leaving the last Haus notes the day and the Haus's name");
const back = await bindJoinProfile("space-h", { useMain: false, pick: "garten", nick: "" }, false);
ok(back.status === "bound" && !registry.getIdentity("garten").leftAt && !registry.getIdentity("garten").leftPlace, "1: used again (join), both end");
back.undo();

// 2.
ls.clear();
registry.putIdentity(rec("left5", "Fünf", { leftAt: monthsAgo(5), leftPlace: "A" }));
ok(dueUnusedProfile(NOW) === null, "2: 5 months after leaving: not yet");
registry.putIdentity(rec("left7", "Sieben", { leftAt: monthsAgo(7), leftPlace: "Gartenverein Nord" }));
const q = dueUnusedProfile(NOW);
ok(q?.identityId === "left7" && q.place === "Gartenverein Nord" && q.months === 7, "2: 7 months after leaving: asked, with the Haus and the months");
ls.clear();
registry.putIdentity(rec("inhaus", "Im Haus", { createdAt: monthsAgo(30) }));
registry.bindIdentity("inhaus", "haus", "space-x");
ok(dueUnusedProfile(NOW) === null, "2: a profile in a Haus is never asked");
registry.putIdentity(rec("ready", "Bereit", { createdAt: monthsAgo(8), cardAt: monthsAgo(2) }));
ok(dueUnusedProfile(NOW) === null, "2: a ready profile whose card changed 2 months ago: not yet");
registry.putIdentity(rec("ready", "Bereit", { createdAt: monthsAgo(8) }));
const r = dueUnusedProfile(NOW);
ok(r?.identityId === "ready" && r.place === null && r.months === 8, "2: a ready profile made 8 months ago: asked, without a Haus");
registry.updateIdentity("ready", { hidden: true });
ok(dueUnusedProfile(NOW) === null, "2: a hidden profile is not asked");
registry.updateIdentity("ready", { hidden: false });

// 3.
registry.updateIdentity("ready", { keptAt: new Date(NOW).toISOString() });
ok(dueUnusedProfile(NOW) === null && dueUnusedProfile(NOW + 365 * 864e5) === null, "3: after „Behalten“ never again");
ok(toOwnIdentityItem(registry.getIdentity("ready")).keptAt, "3: the answer travels to the own devices");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
