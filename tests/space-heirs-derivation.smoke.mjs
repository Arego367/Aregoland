// Eine Erben-Ableitung für alle Wege (Card 6.26/6.72/6.83).
//
// Wer im Haus übernehmen darf, wurde an DREI Stellen gerechnet: im Nachfolge-
// Takt (`SpacesScreen`), in der Empfänger-Prüfung beim Sync
// (`isLegitimateSuccessionA`) und in der Erben-Übergabe (`buildEffectiveHeirOrder`).
// Die ersten beiden kannten nur „Liste ∩ Verwalter", die dritte zusätzlich den
// Verwalter-Fallback. Jetzt rechnet alles über `space-heirs.ts`.
//
// Warum das zählt: liefen Takt und Empfänger-Prüfung auseinander, übernähme ein
// Erbe lokal, und die anderen Geräte verwürfen den Wechsel (fail-closed) — das
// Haus zerfiele in zwei Stände. Der Kreuzvergleich unten ist genau dieser Test.
//
// Läuft als:  npx tsx tests/space-heirs-derivation.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { buildEffectiveHeirOrder, getCurrentHeirAtIndex, heirStaggerIndex, isHeirDueAt,
        normalizeFounderGoneAction, normalizeHeirMode } =
  await import("../src/app/lib/space-heirs.ts");
const { isLegitimateSuccessionA } = await import("../src/app/lib/space-role-signature.ts");
const { DEFAULT_INACTIVITY_SUCCESSION_DAYS, SUCCESSION_HEIR_STAGGER_DAYS } =
  await import("../src/app/lib/spaces-domain.ts");

let ok = 0;
let failed = 0;
function check(name, fn) {
  try { fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { failed++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FOUNDER = "AC-FOUNDER";
// Absicht: `zora` steht in der Liste, `alina` nicht — beim Fallback muss `alina`
// hinten anhängen, und die Fallback-Sortierung nach Kennung ist die einzige, auf
// die sich alle Geräte ohne Absprache einigen können.
const members = [
  { deviceId: FOUNDER, role: "founder" },
  { deviceId: "AC-ZORA", role: "admin" },
  { deviceId: "AC-BEN", role: "admin" },
  { deviceId: "AC-ALINA", role: "admin" },
  { deviceId: "AC-GAST", role: "guest" },
];
const heirOrder = ["AC-ZORA", "AC-BEN"];

// ── Die zwei Modi ────────────────────────────────────────────────────────────

check("nur die benannte Erbfolge: Liste ∩ Verwalter, sonst niemand", () => {
  assertEq(buildEffectiveHeirOrder(members, heirOrder, FOUNDER, "listOnly"), ["AC-ZORA", "AC-BEN"], "Liste");
});

check("Erbfolge, dann alle Verwalter: übrige Verwalter hängen sortiert an", () => {
  assertEq(buildEffectiveHeirOrder(members, heirOrder, FOUNDER, "listThenAdmins"),
    ["AC-ZORA", "AC-BEN", "AC-ALINA"], "Liste + Fallback");
});

check("Standard bleibt der Fallback-Modus (heutiges Verhalten der Erben-Übergabe)", () => {
  assertEq(buildEffectiveHeirOrder(members, heirOrder, FOUNDER),
    buildEffectiveHeirOrder(members, heirOrder, FOUNDER, "listThenAdmins"), "Standard");
});

check("leere Liste: ohne Fallback niemand, mit Fallback alle Verwalter", () => {
  assertEq(buildEffectiveHeirOrder(members, [], FOUNDER, "listOnly"), [], "listOnly");
  assertEq(buildEffectiveHeirOrder(members, [], FOUNDER, "listThenAdmins"),
    ["AC-ALINA", "AC-BEN", "AC-ZORA"], "listThenAdmins");
});

check("wer nicht mehr Verwalter ist, fällt raus — auch aus der Liste", () => {
  const demoted = members.map(m => (m.deviceId === "AC-ZORA" ? { ...m, role: "guest" } : m));
  assertEq(buildEffectiveHeirOrder(demoted, heirOrder, FOUNDER, "listOnly"), ["AC-BEN"], "Liste");
});

check("der alte Gründer erbt nie von sich selbst", () => {
  const list = buildEffectiveHeirOrder(members, [FOUNDER, ...heirOrder], FOUNDER, "listThenAdmins");
  assertEq(list.includes(FOUNDER), false, "Gründer nicht in der Erbfolge");
});

// ── Staffel ──────────────────────────────────────────────────────────────────

check("Staffel: Position 0 sofort, Position 1 erst eine Staffel später", () => {
  const days = DEFAULT_INACTIVITY_SUCCESSION_DAYS;
  const idxZora = heirStaggerIndex({ members, heirOrder, founderId: FOUNDER, candidateId: "AC-ZORA" });
  const idxBen = heirStaggerIndex({ members, heirOrder, founderId: FOUNDER, candidateId: "AC-BEN" });
  assertEq([idxZora, idxBen], [0, 1], "Positionen");
  const at = (d) => ({ founderSilentMs: d * DAY_MS, inactivityDays: days, staggerDays: SUCCESSION_HEIR_STAGGER_DAYS });
  assertEq(isHeirDueAt({ staggerIndex: idxZora, ...at(days) }), true, "Position 0 zur Frist");
  assertEq(isHeirDueAt({ staggerIndex: idxBen, ...at(days) }), false, "Position 1 zur Frist noch nicht");
  assertEq(isHeirDueAt({ staggerIndex: idxBen, ...at(days + SUCCESSION_HEIR_STAGGER_DAYS) }), true, "Position 1 nach der Staffel");
});

check("wer nicht in Frage kommt, ist nie dran", () => {
  const idx = heirStaggerIndex({ members, heirOrder, founderId: FOUNDER, candidateId: "AC-GAST" });
  assertEq(idx, -1, "kein Platz in der Erbfolge");
  assertEq(isHeirDueAt({ staggerIndex: idx, founderSilentMs: 9999 * DAY_MS, inactivityDays: 90, staggerDays: 7 }), false, "nie dran");
});

// ── Der eigentliche Punkt: Takt und Empfänger-Prüfung stimmen überein ────────

check("Nachfolge-Takt und Empfänger-Prüfung urteilen über die ganze Matrix gleich", () => {
  const now = Date.now();
  const days = DEFAULT_INACTIVITY_SUCCESSION_DAYS;
  const kandidaten = ["AC-ZORA", "AC-BEN", "AC-ALINA", "AC-GAST", FOUNDER];
  const tage = [0, days - 1, days, days + 1, days + SUCCESSION_HEIR_STAGGER_DAYS, days + 3 * SUCCESSION_HEIR_STAGGER_DAYS];
  for (const candidateId of kandidaten) {
    for (const d of tage) {
      const ageMs = d * DAY_MS;
      // So rechnet der Takt in SpacesScreen (darf ich jetzt übernehmen?).
      const taktSagt = ageMs >= days * DAY_MS && isHeirDueAt({
        staggerIndex: heirStaggerIndex({ members, heirOrder, founderId: FOUNDER, candidateId }),
        founderSilentMs: ageMs, inactivityDays: days, staggerDays: SUCCESSION_HEIR_STAGGER_DAYS,
      });
      // So prüft der Empfänger beim Sync (durfte der, der es getan hat?).
      const empfaengerSagt = isLegitimateSuccessionA({
        localMembers: members, heirOrder, localFounderId: FOUNDER,
        founderLastSeen: new Date(now - ageMs).toISOString(),
        inactivityDays: days, newFounderId: candidateId, now,
      });
      assertEq(empfaengerSagt, taktSagt, `${candidateId} nach ${d} Tagen`);
    }
  }
});

check("ohne Zeitanker verwirft der Empfänger (fail-closed)", () => {
  assertEq(isLegitimateSuccessionA({
    localMembers: members, heirOrder, localFounderId: FOUNDER,
    founderLastSeen: undefined, inactivityDays: 90, newFounderId: "AC-ZORA", now: Date.now(),
  }), false, "ohne founderLastSeen keine Nachfolge");
});

// ── Die zwei Einstellungen steuern beide Wege ────────────────────────────────

check("„auflösen“: keine Nachfolge auf den Geräten (sonst wäre die Wahl wirkungslos)", () => {
  const gemeinsam = {
    localMembers: members, heirOrder, localFounderId: FOUNDER,
    founderLastSeen: new Date(Date.now() - 999 * DAY_MS).toISOString(),
    inactivityDays: DEFAULT_INACTIVITY_SUCCESSION_DAYS, newFounderId: "AC-ZORA", now: Date.now(),
  };
  assertEq(isLegitimateSuccessionA({ ...gemeinsam, founderGoneAction: "transfer" }), true, "weitergeben");
  assertEq(isLegitimateSuccessionA({ ...gemeinsam, founderGoneAction: "dissolve" }), false, "auflösen");
  assertEq(isLegitimateSuccessionA(gemeinsam), true, "ohne Angabe gilt der Standard (weitergeben)");
});

check("„wer darf übernehmen“ wirkt auf die Nachfolge auf den Geräten", () => {
  // `alina` steht nicht in der Liste — nur mit Verwalter-Fallback ist sie Erbin.
  const gemeinsam = {
    localMembers: members, heirOrder, localFounderId: FOUNDER,
    founderLastSeen: new Date(Date.now() - 999 * DAY_MS).toISOString(),
    inactivityDays: DEFAULT_INACTIVITY_SUCCESSION_DAYS, newFounderId: "AC-ALINA", now: Date.now(),
  };
  assertEq(isLegitimateSuccessionA({ ...gemeinsam, heirEligibility: "listOnly" }), false, "nur die Erbfolge");
  assertEq(isLegitimateSuccessionA({ ...gemeinsam, heirEligibility: "listThenAdmins" }), true, "dann alle Verwalter");
});

check("unbekannte Werte fallen auf den Standard (kein Absturz, kein Zufall)", () => {
  assertEq(normalizeFounderGoneAction("__proto__"), "transfer", "Aktion");
  assertEq(normalizeFounderGoneAction(undefined), "transfer", "Aktion fehlt");
  assertEq(normalizeHeirMode("constructor"), "listThenAdmins", "Modus");
  assertEq(normalizeHeirMode(null), "listThenAdmins", "Modus fehlt");
});

// ── Die Erben-Übergabe greift auf dieselbe Liste ─────────────────────────────

check("Erben-Übergabe zählt Positionen auf derselben Ableitung", () => {
  assertEq(getCurrentHeirAtIndex(members, heirOrder, FOUNDER, 0), "AC-ZORA", "Index 0");
  assertEq(getCurrentHeirAtIndex(members, heirOrder, FOUNDER, 2), "AC-ALINA", "Index 2 (Fallback)");
  assertEq(getCurrentHeirAtIndex(members, heirOrder, FOUNDER, 2, "listOnly"), null, "Index 2 ohne Fallback");
  assertEq(getCurrentHeirAtIndex(members, heirOrder, FOUNDER, 99), null, "hinter dem Ende");
});

console.log(`\n${ok} Prüfungen grün, ${failed} rot.`);
process.exit(failed === 0 ? 0 : 1);
