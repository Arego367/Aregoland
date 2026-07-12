// Smoke-Test für die Familien-Runde (src/app/lib/family-round.ts).
//
// Abgesichert:
//   • computeFamilyRoundFor: Verwalter = ich + Nicht-Kind-Mitglieder des
//     Safe-Space-Spiegels (Mit-Verwalter), Geschwister = übrige verknüpfte
//     Kinder — deterministisch aus dem lokalen Stand.
//   • applyIncomingFamilyRound: LWW über den Stempel, kaputte Formen verworfen.
//   • Pending-Outbox: je Kind nur die neueste Runde.
//
// Läuft als:  npx tsx tests/family-round.smoke.mjs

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
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const {
  computeFamilyRoundFor, applyIncomingFamilyRound, getFamilyRound,
  addFamilyRoundPending, loadFamilyRoundPending, removeFamilyRoundPending,
} = await import("../src/app/lib/family-round.ts");
const { deriveSafeSpaceGroupId } = await import("../src/app/lib/safe-space.ts");

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

const ME = "AC-PAPA";
const CO = "AC-MAMA";
const EMMA = "AC-EMMA";
const MIA = "AC-MIA";

// Verwalter-Stand: zwei Kinder + Safe-Space-Spiegel von Mia (mit Mit-Verwalterin Mama).
localStorage.setItem("aregoland_linked_children", JSON.stringify([
  { childId: EMMA, displayName: "Emma" },
  { childId: MIA, displayName: "Mia" },
]));
const gidMia = await deriveSafeSpaceGroupId(MIA);
localStorage.setItem("aregoland_group_meta", JSON.stringify({
  [gidMia]: { id: gidMia, name: "Safe", createdAt: "x", system: { kind: "safe-space", childId: MIA } },
}));
localStorage.setItem("aregoland_group_members", JSON.stringify({
  [gidMia]: [
    { deviceId: MIA, displayName: "Mia", role: "owner" },
    { deviceId: ME, displayName: "Papa", role: "member" },
    { deviceId: CO, displayName: "Mama", role: "member" },
  ],
}));

// 1) Deterministische Runde
const round = computeFamilyRoundFor(MIA, ME);
check("Verwalter: ich + Mit-Verwalterin aus dem Spiegel", round.guardianIds.includes(ME) && round.guardianIds.includes(CO) && !round.guardianIds.includes(MIA));
check("Geschwister: die übrigen verknüpften Kinder", JSON.stringify(round.siblingIds) === JSON.stringify([EMMA]));
check("Runde trägt Kind + Stempel", round.childId === MIA && typeof round.updatedAt === "string");

// 2) Empfang: LWW + Validierung
check("Runde wird übernommen", applyIncomingFamilyRound(round) === true && getFamilyRound(MIA) !== null);
check("ältere Runde wird verworfen (LWW)", applyIncomingFamilyRound({ ...round, updatedAt: "2020-01-01T00:00:00Z" }) === false);
const newer = { ...round, siblingIds: [], updatedAt: new Date(Date.now() + 60_000).toISOString() };
check("neuere Runde gewinnt (LWW)", applyIncomingFamilyRound(newer) === true && getFamilyRound(MIA).siblingIds.length === 0);
check("kaputte Runde wird verworfen", applyIncomingFamilyRound({ ...round, guardianIds: "nope" }) === false);
check("aufgeblähte Runde wird verworfen", applyIncomingFamilyRound({ ...newer, updatedAt: new Date(Date.now() + 120_000).toISOString(), siblingIds: Array.from({ length: 40 }, (_, i) => `x${i}`) }) === false);

// 3) Pending: je Kind nur die neueste
addFamilyRoundPending("room-1", round);
addFamilyRoundPending("room-1", newer);
let pend = loadFamilyRoundPending("room-1");
check("Outbox hält je Kind nur die neueste Runde", pend.length === 1 && pend[0].siblingIds.length === 0);
removeFamilyRoundPending("room-1", newer);
check("remove räumt den Slot", loadFamilyRoundPending("room-1").length === 0);

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
