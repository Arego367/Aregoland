// Aufgabe 989 — Gesperrte Einstellungen beim Kind.
//
// Aras (959g): „Kind sieht sich diese Einstellung aber die für ihn ausgegraut
// ist, dann sollte er ein kleines Hinweis sehen … von seinem Verwalter (Name des
// Verwalters) gesperrt". Hier abgesichert ist die Entscheidungs-Seite dahinter —
// WANN gilt eine Kategorie als gesperrt und WER hat sie gesetzt:
//
//   • Merker: eine echte Übernahme (applyGuardianSetting) hält fest, welcher
//     Verwalter welche Kategorie gesetzt hat.
//   • Kein stiller Sonderfall: eine nie gesetzte Kategorie ist NICHT gesperrt.
//   • Nur QUITTIERTE (ignorierte) Aufträge — Selbstbestimmung ab FSK 12, stale
//     FSK-Auftrag — erzeugen KEINE Sperre. Sonst behauptete der Hinweis, das
//     Kind dürfe etwas nicht, obwohl gar nichts angewendet wurde.
//   • Wert-Spur: schon vor 989 gesetzte Werte (Ruhezeiten, Welt, Anrufe,
//     sichtbare Kalender) gelten auch ohne Merker als gesperrt — dann ohne Namen,
//     außer es gibt genau EINEN Verwalter.
//   • Struktur-Sperren (Links, Gefällt-mir) gelten für ein verwaltetes Kind auch
//     ohne Zustellung: dort gibt es kind-seitig gar keinen eigenen Bedien-Weg.
//   • Ab FSK 12 ist NICHTS gesperrt (987) — auch nicht mit Merker im Speicher.
//
// Läuft als:  npx tsx tests/guardian-locks.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;

const { applyGuardianSetting } = await import("../src/app/lib/guardian-settings.ts");
const { isGuardianLocked, guardianLockSetterId, clearGuardianLocks, recordGuardianLock, GUARDIAN_LOCKS_KEY } =
  await import("../src/app/lib/guardian-locks.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}
// 2220: compares only the fields named in `want`. A result that gains a field
// beside them (1979f added `unknown`) must not turn an assertion about the
// others red. An absent boolean flag reads as false, as the app reads it
// (`result.ignored`, `result.unknown`).
function fields(a, want, msg) {
  const got = Object.fromEntries(Object.keys(want).map((k) => [k, typeof want[k] === "boolean" ? (a?.[k] ?? false) : a?.[k]]));
  eq(got, want, msg);
}

const G1 = "guardian-eins";
const G2 = "guardian-zwei";

/** Kind-Konto mit Verwalter(n) und FSK-Stufe herstellen. */
function asChild(level, guardians = [G1]) {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "kind-1", is_child: true, guardians }));
  saveFsk({ level, verified: level === 6, verifiedAt: level === 6 ? "2026-01-01T00:00:00.000Z" : null, method: level === 6 ? "parent" : null });
}

// ── 1. Kein Kind-Konto → niemals gesperrt ───────────────────────────────────
console.log("\n── Erwachsenen-Konto ──");
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "erwachsen-1" }));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
  recordGuardianLock("world", G1); // selbst ein Merker im Speicher ändert nichts
  ok(!isGuardianLocked("world"), "Erwachsener: nichts gesperrt, auch nicht mit Merker");
  ok(!isGuardianLocked("allow_links"), "Erwachsener: Links nie verwalter-gesperrt");
}

// ── 2. Kein stiller Sonderfall: nie gesetzt = nicht gesperrt ────────────────
console.log("\n── Nie gesetzte Kategorien ──");
{
  asChild(6);
  ok(!isGuardianLocked("language"), "Sprache nie gesetzt → nicht gesperrt");
  ok(!isGuardianLocked("start_screen"), "Start-Bildschirm nie gesetzt → nicht gesperrt");
  ok(!isGuardianLocked("notifications"), "Benachrichtigungen nie gesetzt → nicht gesperrt");
  ok(!isGuardianLocked("world"), "Welt nie gesetzt → nicht gesperrt");
  ok(!isGuardianLocked("visible_spaces"), "Sichtbare Kalender nie gesetzt → nicht gesperrt");
  ok(isGuardianLocked("allow_links"), "Links: Struktur-Sperre gilt auch ohne Zustellung");
  ok(isGuardianLocked("room_likes"), "Gefällt-mir: Struktur-Sperre gilt auch ohne Zustellung");
  eq(guardianLockSetterId("language", [G1]), null, "kein Setzer für eine nicht gesperrte Kategorie");
}

// ── 3. Echte Übernahme setzt den Merker samt Verwalter ──────────────────────
console.log("\n── Merker bei echter Übernahme ──");
{
  asChild(6);
  fields(applyGuardianSetting("world", "limited", G1), { applied: true, changed: true, ignored: false }, "Welt-Auftrag greift");
  ok(isGuardianLocked("world"), "Welt jetzt gesperrt");
  eq(guardianLockSetterId("world", [G1, G2]), G1, "Setzer ist der zustellende Verwalter — auch bei zwei Verwaltern");

  eq(applyGuardianSetting("language", "en", G2).applied, true, "Sprach-Auftrag greift");
  ok(isGuardianLocked("language"), "Sprache jetzt gesperrt");
  eq(guardianLockSetterId("language", [G1, G2]), G2, "je Kategorie ein eigener Setzer");

  // 4703: „calls" (der Schalter „Anrufe") ist ausgebaut — ein Auftrag eines
  // älteren Verwalter-Geräts wird quittiert und verworfen, er sperrt nichts.
  fields(applyGuardianSetting("calls", "false", G1), { applied: true, changed: false, ignored: true }, "Anruf-Auftrag quittiert, nicht angewendet");
  ok(!isGuardianLocked("calls"), "Anrufe: keine Sperre mehr");
  applyGuardianSetting("notifications", JSON.stringify({ push: false, messages: true, calls: true, sounds: false }), G1);
  ok(isGuardianLocked("notifications"), "Benachrichtigungen gesperrt");
  applyGuardianSetting("start_screen", "calendar", G1);
  ok(isGuardianLocked("start_screen"), "Start-Bildschirm gesperrt");
  // 1774: gesperrt heißt „ein Haus fehlt wirklich" — ein gemeinsames Haus mit
  // dem Verwalter, das nicht freigegeben ist. Ohne ein solches Haus ist die
  // Liste keine Einschränkung.
  applyGuardianSetting("visible_spaces", JSON.stringify(["haus-1"]), G1);
  ok(!isGuardianLocked("visible_spaces"), "Sichtbare Kalender: Liste ohne gemeinsames Haus → nichts ausgeblendet, kein Hinweis");
  localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: "haus-2", name: "Familie", members: [{ deviceId: "kind-1" }, { deviceId: G1 }] }]));
  ok(isGuardianLocked("visible_spaces"), "Sichtbare Kalender gesperrt, sobald ein gemeinsames Haus fehlt");
  applyGuardianSetting("quiet_hours", JSON.stringify({ enabled: true, windows: [{ id: "w1", label: "Schule", start: "08:00", end: "13:00", days: [1] }] }), G1);
  ok(isGuardianLocked("quiet_hours"), "Ruhezeiten gesperrt");
}

// ── 3b. Leere Ruhezeiten-Vorgabe schränkt nichts ein ────────────────────────
console.log("\n── Leere Ruhezeiten-Vorgabe ──");
{
  asChild(6);
  // Der Verwalter stellt eine ABGESCHALTETE/leere Vorgabe zu — sie wird
  // übernommen und quittiert, behauptet aber nichts.
  eq(applyGuardianSetting("quiet_hours", JSON.stringify({ enabled: false, windows: [] }), G1).applied, true, "leere Vorgabe wird übernommen");
  ok(!isGuardianLocked("quiet_hours"), "…sperrt aber nichts (sonst stünde der Hinweis ohne Ruhezeit da)");
  // Sobald wirklich ein Fenster kommt, greift die Sperre.
  applyGuardianSetting("quiet_hours", JSON.stringify({ enabled: true, windows: [{ id: "w1", label: "Schule", start: "08:00", end: "13:00", days: [1] }] }), G1);
  ok(isGuardianLocked("quiet_hours"), "echtes Fenster → gesperrt");
  eq(guardianLockSetterId("quiet_hours", [G1, G2]), G1, "und der Merker nennt den Setzer");
}

// ── 4. Ungültiger Auftrag → keine Sperre ────────────────────────────────────
console.log("\n── Ungültiger Auftrag ──");
{
  asChild(6);
  // 1979f: `unknown: true` says "not applied BECAUSE this version does not
  // understand it", which sets the case apart from a plain failure (storage
  // full, envelope not ours). `fields` checks the three fields this card is
  // about, so the next field added to the result does not turn it red.
  fields(applyGuardianSetting("world", "quatsch", G1), { applied: false, changed: false, unknown: true }, "ungültiger Welt-Modus wird nicht übernommen — und als „nicht verstanden“ erkannt");
  ok(!isGuardianLocked("world"), "…und erzeugt keine Sperre");
  fields(applyGuardianSetting("language", "xx", G1), { applied: false, changed: false, unknown: true }, "unbekannte Sprache wird nicht übernommen — und als „nicht verstanden“ erkannt");
  ok(!isGuardianLocked("language"), "…und erzeugt keine Sperre");
}

// ── 5. Nur quittierte (ignorierte) Aufträge sperren nicht ───────────────────
console.log("\n── Quittiert, aber nicht übernommen ──");
{
  // 5a. Selbstbestimmung ab FSK 12 (987): jeder Auftrag wird quittiert, nichts wirkt.
  asChild(12);
  fields(applyGuardianSetting("language", "en", G1), { applied: true, changed: false, ignored: true }, "ab FSK 12: quittiert, ignoriert");
  ok(!isGuardianLocked("language"), "ignorierter Auftrag erzeugt KEINE Sperre");
  eq(localStorage.getItem(GUARDIAN_LOCKS_KEY), null, "kein Merker geschrieben");

  // 5b. Veralteter FSK-Auftrag gegen einen neueren Zustand (694).
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "kind-1", is_child: true, guardians: [G1] }));
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-07-01T00:00:00.000Z", method: "parent" });
  const stale = applyGuardianSetting("fsk", JSON.stringify({ level: 0, ts: "2026-01-01T00:00:00.000Z" }), G1);
  fields(stale, { applied: true, changed: false, ignored: true }, "stale FSK-Auftrag: quittiert, ignoriert");
  eq(JSON.parse(localStorage.getItem(GUARDIAN_LOCKS_KEY) ?? "{}").fsk, undefined, "stale FSK-Auftrag hinterlässt keinen Merker");
}

// ── 6. Ab FSK 12 ist gar nichts gesperrt (987) ──────────────────────────────
console.log("\n── Selbstbestimmt ab FSK 12 ──");
{
  asChild(6);
  applyGuardianSetting("world", "off", G1);
  applyGuardianSetting("start_screen", "calendar", G1);
  ok(isGuardianLocked("world") && isGuardianLocked("start_screen"), "unter 12: gesperrt");
  // Kind weist sich per EUDI auf 12 aus — Merker und Werte bleiben liegen.
  saveFsk({ level: 12, verified: true, verifiedAt: "2026-08-01T00:00:00.000Z", method: "eudi" });
  ok(!isGuardianLocked("world"), "ab 12: Welt nicht mehr gesperrt");
  ok(!isGuardianLocked("start_screen"), "ab 12: Start-Bildschirm nicht mehr gesperrt");
  ok(!isGuardianLocked("allow_links"), "ab 12: auch die Struktur-Sperren fallen");
  ok(!isGuardianLocked("room_likes"), "ab 12: Gefällt-mir frei");
}

// ── 7. Wert-Spur ohne Merker (Geräte von vor 989) ───────────────────────────
console.log("\n── Alt-Gerät ohne Merker ──");
{
  asChild(6);
  // Wert liegt im Speicher, aber niemand hat je einen Merker geschrieben.
  localStorage.setItem("aregoland_child_world_mode", "off");
  localStorage.setItem("aregoland_child_settings", JSON.stringify({ calls_enabled: false, visibleSpaceIds: ["haus-1"] }));
  ok(isGuardianLocked("world"), "gespeicherter Welt-Wert zählt als gesetzt");
  ok(!isGuardianLocked("calls"), "ein altes calls_enabled zählt nicht mehr (4703)");
  localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: "haus-2", name: "Familie", members: [{ deviceId: "kind-1" }, { deviceId: G1 }] }]));
  ok(isGuardianLocked("visible_spaces"), "gespeicherte Kalender-Auswahl, die ein gemeinsames Haus ausblendet, zählt als gesetzt");
  eq(guardianLockSetterId("world", [G1]), G1, "genau ein Verwalter → er war es");
  eq(guardianLockSetterId("world", [G1, G2]), null, "zwei Verwalter ohne Merker → wir raten nicht");
  eq(guardianLockSetterId("world", []), null, "kein Verwalter bekannt → kein Name");
}

// ── 8. Verwalter-Verknüpfung gelöst → Merker weg ────────────────────────────
console.log("\n── Merker aufräumen ──");
{
  asChild(6);
  applyGuardianSetting("world", "off", G1);
  ok(isGuardianLocked("world"), "vorher gesperrt");
  clearGuardianLocks();
  eq(localStorage.getItem(GUARDIAN_LOCKS_KEY), null, "Merker-Topf ist leer");
  // Der gespeicherte Welt-Wert bleibt liegen (greift wieder, falls neu verknüpft) —
  // die Wert-Spur meldet darum weiter „gesetzt", aber ohne Namen.
  eq(guardianLockSetterId("world", [G1, G2]), null, "ohne Merker kein Name mehr");
}

// ── 9. Unbekannte Kategorie ─────────────────────────────────────────────────
console.log("\n── Unbekannte Kategorie ──");
{
  asChild(6);
  ok(!isGuardianLocked("diagnostics"), "Kategorie außerhalb der Liste → nie gesperrt");
  recordGuardianLock("diagnostics", G1);
  eq(localStorage.getItem(GUARDIAN_LOCKS_KEY), null, "und bekommt auch keinen Merker");
}

console.log(failed === 0 ? "\n✅ alle Tests grün" : `\n❌ ${failed} Test(s) rot`);
process.exit(failed === 0 ? 0 : 1);
