// Smoke-Test für die Familien-Belohnung (src/app/lib/family-rewards.ts).
//
// Abgesichert:
//   • sanitizeFamilyAward: nur wohlgeformte Awards passieren (id/childDeviceId/
//     awardedBy/day-Format/points>0), defekte werden verworfen.
//   • upsertFamilyAward: Union-Insert per id, LWW bei gleicher id, idempotent.
//   • deriveRewardStreak: lückenlose Tageskette bis heute/gestern (Karenz),
//     Lücke bricht, Zukunftstage ignoriert.
//   • familyRewardBalance: Punkte-Summe, Anzahl, Serie, Filter je Kind, neueste zuerst.
//   • mintFamilyRewardOnConfirm: prägt nur für ein VERKNÜPFTES Kind, idempotent
//     über die Aufgaben-id (Reopen→Neu-Bestätigen gibt keinen zweiten Punkt),
//     null für ein Nicht-Kind.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/family-rewards.smoke.mjs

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
  sanitizeFamilyAward, upsertFamilyAward, loadFamilyAwards,
  deriveRewardStreak, familyRewardBalance, mintFamilyRewardOnConfirm,
} = await import("../src/app/lib/family-rewards.ts");
const { queryCard: coreQuery, CoreCard: CoreCards } = await import("../src/app/lib/core/app-core.ts");
// 4456bs: the points of one confirmed task are the core's value.
const FAMILY_REWARD_POINTS = coreQuery(CoreCards.Circle, { rewards: { q: "points" } });

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

// 2943 D10: eine Award-id endet immer auf `:<childDeviceId>` (so prägt sie
// mintFamilyRewardOnConfirm) — A() hängt das Kind an die Kurz-id an.
const A = (over = {}) => {
  const a = { id: "t1", childDeviceId: "AC-KID", points: 1, day: "2026-06-15", awardedBy: "AC-DAD", updatedAt: "2026-06-15T10:00:00Z", ...over };
  if (a.id) a.id = `${a.id}:${a.childDeviceId}`;
  return a;
};

// ── 1) sanitize ──────────────────────────────────────────────────────────────
console.log("sanitizeFamilyAward");
{
  check("gültiger Award passiert", sanitizeFamilyAward(A()) !== null);
  check("fehlende id → null", sanitizeFamilyAward(A({ id: "" })) === null);
  check("fehlendes childDeviceId → null", sanitizeFamilyAward(A({ childDeviceId: "" })) === null);
  check("fehlendes awardedBy → null", sanitizeFamilyAward(A({ awardedBy: "" })) === null);
  check("kaputtes Datum → null", sanitizeFamilyAward(A({ day: "15.06.2026" })) === null);
  check("points 0 → null", sanitizeFamilyAward(A({ points: 0 })) === null);
  check("points negativ → null", sanitizeFamilyAward(A({ points: -5 })) === null);
  check("points vom Draht wird auf 1 geklemmt (Härtung L1)", sanitizeFamilyAward(A({ points: 100000 }))?.points === 1);
  check("kein Objekt → null", sanitizeFamilyAward("x") === null && sanitizeFamilyAward(null) === null);
  // 2943 D10: id nicht an das gutgeschriebene Kind gebunden → fremder Award.
  check("id ohne :childDeviceId → null", sanitizeFamilyAward({ ...A(), id: "t1" }) === null);
  check("id eines anderen Kindes → null", sanitizeFamilyAward({ ...A(), id: "t1:AC-OTHER" }) === null);
}

// ── 2) upsert (Union / LWW / idempotent) ─────────────────────────────────────
console.log("upsertFamilyAward");
{
  store.clear();
  check("neuer Award wird eingefügt", upsertFamilyAward(A({ id: "t1" })) === true && loadFamilyAwards().length === 1);
  check("zweiter (andere id) → Union", upsertFamilyAward(A({ id: "t2" })) === true && loadFamilyAwards().length === 2);
  check("gleiche id, älter → verworfen", upsertFamilyAward(A({ id: "t1", updatedAt: "2026-06-15T09:00:00Z", day: "2026-06-10" })) === false);
  check("gleiche id, kein Doppel-Eintrag", loadFamilyAwards().filter((a) => a.id === "t1:AC-KID").length === 1);
  check("gleiche id, neuer → LWW ersetzt", upsertFamilyAward(A({ id: "t1", updatedAt: "2026-06-15T11:00:00Z", day: "2026-06-16" })) === true && loadFamilyAwards().find((a) => a.id === "t1:AC-KID").day === "2026-06-16");
  check("defekter Award → nicht aufgenommen", upsertFamilyAward({ id: "", childDeviceId: "x" }) === false && loadFamilyAwards().length === 2);
  // 2943 D10: der erste Schreiber behält awardedBy — ein Mit-Verwalter
  // überschreibt den Award eines anderen nicht, auch nicht mit neuerem Stempel.
  check("gleiche id, anderer awardedBy → verworfen (first write wins)",
    upsertFamilyAward(A({ id: "t1", awardedBy: "AC-MOM", updatedAt: "2026-06-15T12:00:00Z", day: "2026-06-17" })) === false
      && loadFamilyAwards().find((a) => a.id === "t1:AC-KID").awardedBy === "AC-DAD"
      && loadFamilyAwards().find((a) => a.id === "t1:AC-KID").day === "2026-06-16");
  // 2943 D10: ein Zukunfts-Stempel wird auf „jetzt" geklemmt — er gewinnt
  // nicht jedes spätere Update desselben Awards.
  const before = Date.now();
  check("Zukunfts-Stempel → eingefügt", upsertFamilyAward(A({ id: "t3", updatedAt: "2099-01-01T00:00:00Z" })) === true);
  const stored = loadFamilyAwards().find((a) => a.id === "t3:AC-KID");
  check("Zukunfts-Stempel auf jetzt geklemmt", !!stored && Date.parse(stored.updatedAt) >= before && Date.parse(stored.updatedAt) <= Date.now() + 1000);
  check("späteres echtes Update gewinnt gegen den geklemmten Stempel",
    upsertFamilyAward(A({ id: "t3", updatedAt: new Date(Date.now() + 60_000).toISOString(), day: "2026-06-18" })) === true
      && loadFamilyAwards().find((a) => a.id === "t3:AC-KID").day === "2026-06-18");
}

// ── 3) deriveRewardStreak ────────────────────────────────────────────────────
console.log("deriveRewardStreak");
{
  check("drei Tage bis heute = 3", deriveRewardStreak(["2026-06-13", "2026-06-14", "2026-06-15"], "2026-06-15") === 3);
  check("bis gestern (heute leer) = Karenz, zählt weiter", deriveRewardStreak(["2026-06-13", "2026-06-14"], "2026-06-15") === 2);
  check("zwei Tage Lücke → 0", deriveRewardStreak(["2026-06-12", "2026-06-13"], "2026-06-15") === 0);
  check("Lücke in der Kette bricht ab", deriveRewardStreak(["2026-06-11", "2026-06-14", "2026-06-15"], "2026-06-15") === 2);
  check("Zukunftstag zählt nicht", deriveRewardStreak(["2026-06-15", "2026-07-20"], "2026-06-15") === 1);
  check("leer = 0", deriveRewardStreak([], "2026-06-15") === 0);
  check("Monatswechsel", deriveRewardStreak(["2026-05-31", "2026-06-01"], "2026-06-01") === 2);
}

// ── 4) familyRewardBalance ───────────────────────────────────────────────────
console.log("familyRewardBalance");
{
  store.clear();
  upsertFamilyAward(A({ id: "a", childDeviceId: "AC-KID", day: "2026-06-14", points: 1 }));
  upsertFamilyAward(A({ id: "b", childDeviceId: "AC-KID", day: "2026-06-15", points: 1 }));
  upsertFamilyAward(A({ id: "c", childDeviceId: "AC-OTHER", day: "2026-06-15", points: 1 }));
  const bal = familyRewardBalance("AC-KID", "2026-06-15");
  check("Punkte-Summe nur des Kindes", bal.points === 2 && bal.count === 2);
  check("Serie über die zwei Tage", bal.streak === 2);
  check("neueste zuerst", bal.awards[0].day === "2026-06-15" && bal.lastDay === "2026-06-15");
  check("fremdes Kind fließt nicht ein", familyRewardBalance("AC-OTHER", "2026-06-15").points === 1);
}

// ── 5) mintFamilyRewardOnConfirm (Gate + Idempotenz) ─────────────────────────
console.log("mintFamilyRewardOnConfirm");
{
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "AC-DAD" }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: "AC-KID", displayName: "Kai" }]));
  const task = { id: "task-99", title: "Zimmer aufräumen", status: "open" };
  const first = mintFamilyRewardOnConfirm("AC-KID", task, "2026-06-16");
  check("prägt für verknüpftes Kind", first !== null && first.points === FAMILY_REWARD_POINTS && first.awardedBy === "AC-DAD" && first.childDeviceId === "AC-KID");
  check("Award im Ledger", loadFamilyAwards().length === 1);
  const again = mintFamilyRewardOnConfirm("AC-KID", task, "2026-06-16");
  check("idempotent: kein zweiter Punkt (Reopen→Neu-Bestätigen)", again !== null && loadFamilyAwards().length === 1);
  const notChild = mintFamilyRewardOnConfirm("AC-STRANGER", { id: "task-x", title: "X" }, "2026-06-16");
  check("Nicht-Kind → null, kein Award", notChild === null && loadFamilyAwards().length === 1);
  // Wiederkehrend (11.24): JEDES Vorkommen gibt einen eigenen Punkt (occDate im Schlüssel).
  const occMon = mintFamilyRewardOnConfirm("AC-KID", { id: "chore-1", title: "Bett" }, "2026-06-16", "2026-06-16");
  const occTue = mintFamilyRewardOnConfirm("AC-KID", { id: "chore-1", title: "Bett" }, "2026-06-17", "2026-06-17");
  check("wiederkehrend: je Vorkommen ein eigener Punkt", !!occMon && !!occTue && occMon.id !== occTue.id);
  check("wiederkehrend: Serien-Tag = Vorkommens-Tag", occMon.day === "2026-06-16" && occTue.day === "2026-06-17");
  const occMonAgain = mintFamilyRewardOnConfirm("AC-KID", { id: "chore-1", title: "Bett" }, "2026-06-16", "2026-06-16");
  check("wiederkehrend: dasselbe Vorkommen bleibt idempotent", occMonAgain.id === occMon.id && loadFamilyAwards().filter((a) => a.id === occMon.id).length === 1);
}

console.log(failures === 0 ? "\nAlle Familien-Belohnungs-Checks bestanden." : `\n${failures} Check(s) fehlgeschlagen.`);
process.exit(failures === 0 ? 0 : 1);
