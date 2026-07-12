// Smoke-Test für die Familien-Runde (src/app/lib/family-round.ts).
//
// Abgesichert (bidirektional, ohne Safe-Space-Spiegel):
//   • computeFamilyRoundFor VERWALTER-Seite: guardianIds = nur ich (den
//     Mit-Verwalter liefert das Kind selbst), siblingIds = übrige verknüpfte
//     Kinder.
//   • computeFamilyRoundFor KIND-Seite: guardianIds = meine Verwalter direkt
//     (getVerwalter), siblingIds = leer (die liefert ein Verwalter).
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

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

const ME = "AC-PAPA";
const CO = "AC-MAMA";
const EMMA = "AC-EMMA";
const MIA = "AC-MIA";

// ── VERWALTER-Seite: zwei verknüpfte Kinder, kein Kind-Konto ────────────────
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Papa" }));
localStorage.setItem("aregoland_linked_children", JSON.stringify([
  { childId: EMMA, displayName: "Emma" },
  { childId: MIA, displayName: "Mia" },
]));

// 1) Verwalter-Runde: nur ich als Verwalter (Mit-Verwalter liefert das Kind), Geschwister = Emma.
const round = computeFamilyRoundFor(MIA, ME);
check("Verwalter: guardianIds = nur ich", JSON.stringify(round.guardianIds) === JSON.stringify([ME]));
check("Verwalter: Geschwister = die übrigen verknüpften Kinder", JSON.stringify(round.siblingIds) === JSON.stringify([EMMA]));
check("Runde trägt Kind + Stempel", round.childId === MIA && typeof round.updatedAt === "string");

// 1b) KIND-Seite: guardianIds = meine Verwalter direkt, siblingIds leer.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: MIA, displayName: "Mia", is_child: true, guardians: [ME, CO] }));
const childRound = computeFamilyRoundFor(MIA, MIA);
check("Kind: guardianIds = meine Verwalter (getVerwalter)", childRound.guardianIds.includes(ME) && childRound.guardianIds.includes(CO) && !childRound.guardianIds.includes(MIA));
check("Kind: siblingIds leer (die liefert ein Verwalter)", childRound.siblingIds.length === 0);
// Zurück auf Verwalter-Konto für die Empfangs-/Pending-Checks.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Papa" }));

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
