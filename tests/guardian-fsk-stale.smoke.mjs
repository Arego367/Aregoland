// Aufgabe 694 — Verwalter-FSK-Modell (Aras-Grundsatz) + Welt-Hebel.
//
// Grundsatz (Aras): Die App schützt Kinder, sie ist KEIN Kontroll-Werkzeug für
// Eltern. Das (später EUDI-verbürgte) Alter des Kindes bestimmt die FSK; der
// Verwalter justiert nur im kleinen Bereich 0↔6 und darf bei FSK-0/6-Kindern die
// Welt zusätzlich begrenzen oder abschalten. Ab FSK 12 kein Verwalter-Eingriff.
//
// Hier abgesichert:
//   • isStaleGuardianFsk(): erkennt einen älteren Downgrade-Auftrag im 0↔6-Bereich;
//     ein Nicht-Downgrade oder ein Auftrag ohne Zeitstempel gilt nie als stale.
//   • isGuardianFskLocked(): ab FSK 12 ist jeder Verwalter-Auftrag gesperrt.
//   • applyGuardianSetting('fsk', …) end-to-end: ein 0/6-Auftrag gegen ein 12+-Kind
//     greift NIE (weder alt noch frisch), wird aber quittiert; ein stale Auftrag
//     lässt den Zustand unangetastet; ein frischer 0↔6-Auftrag greift; alte blanke
//     "6"-Payloads (in-flight) laufen weiter durch.
//   • 989: Ein nur QUITTIERTER (nicht übernommener) Auftrag trägt zusätzlich
//     `ignored: true`. Daran hängt der Sperr-Hinweis beim Kind: ein Auftrag, der
//     gar nicht gewirkt hat, darf nicht behaupten, das Kind dürfe etwas nicht.
//   • applyGuardianSetting('world', …) + loadChildWorldMode(): der Welt-Hebel wird
//     übernommen und verschwindet ab FSK 12.
//
// Läuft als:  npx tsx tests/guardian-fsk-stale.smoke.mjs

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

const { isStaleGuardianFsk, isGuardianFskLocked, applyGuardianFsk, applyAccountFsk, saveFsk, loadFsk, initFsk } =
  await import("../src/app/auth/fsk.ts");
const { applyGuardianSetting } = await import("../src/app/lib/guardian-settings.ts");
const { loadChildWorldMode } = await import("../src/app/lib/child-lock.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

const T0 = "2026-01-01T00:00:00.000Z"; // alt
const T1 = "2026-06-01T00:00:00.000Z"; // Mitte
const T2 = "2026-07-01T00:00:00.000Z"; // neu

const eudiAt = (level, verifiedAt) => ({ level, verified: true, verifiedAt, method: "eudi", eudiHash: "hash-x" });
const parentAt = (level, verifiedAt) => ({ level, verified: level === 6, verifiedAt, method: level === 6 ? "parent" : null, eudiHash: null });

// ── 1. isStaleGuardianFsk: die reine Konflikt-Logik ──────────────────────────
console.log("\n── isStaleGuardianFsk ──");
{
  // Downgrade eines EUDI-12 durch einen ÄLTEREN Auftrag → stale.
  ok(isStaleGuardianFsk(eudiAt(12, T2), 6, T1) === true, "älterer 6-Auftrag gegen EUDI-12 → stale");
  ok(isStaleGuardianFsk(eudiAt(12, T2), 0, T1) === true, "älterer 0-Auftrag gegen EUDI-12 → stale");
  // FRISCHER Auftrag (nach dem EUDI-Zustand) → NICHT stale (Produktfrage, nicht hier).
  ok(isStaleGuardianFsk(eudiAt(12, T1), 6, T2) === false, "frischer 6-Auftrag gegen EUDI-12 → nicht stale");
  // Kein Downgrade (Auftrag ≥ aktueller Stufe) → nie stale.
  ok(isStaleGuardianFsk(parentAt(0, T2), 6, T1) === false, "6-Auftrag gegen Stufe 0 → kein Downgrade, nicht stale");
  ok(isStaleGuardianFsk(eudiAt(6, T2), 6, T1) === false, "6-Auftrag gegen Stufe 6 → gleich, nicht stale");
  // Kein Zeitstempel am Auftrag (alt/in-flight) → nie stale (Rückfall auf altes Verhalten).
  ok(isStaleGuardianFsk(eudiAt(12, T2), 6, undefined) === false, "Auftrag ohne ts → nicht stale");
  ok(isStaleGuardianFsk(eudiAt(12, T2), 6, null) === false, "Auftrag ts=null → nicht stale");
  // Kein Zeitanker am aktuellen Zustand (verifiedAt null, z.B. Stufe 0) → nicht stale.
  ok(isStaleGuardianFsk({ level: 6, verified: true, verifiedAt: null, method: "parent" }, 0, T1) === false, "Zustand ohne verifiedAt → nicht stale");
  // Kein aktueller Zustand → nicht stale.
  ok(isStaleGuardianFsk(null, 6, T1) === false, "kein aktueller Zustand → nicht stale");
  // Kaputte Zeitstempel → nicht stale (fail-open auf altes Verhalten).
  ok(isStaleGuardianFsk(eudiAt(12, "quatsch"), 6, T1) === false, "unparsbarer Zustands-ts → nicht stale");
}

// ── 2. applyAccountFsk: verifiedAt markiert die echte Hochstufung (694) ───────
console.log("\n── applyAccountFsk verifiedAt ──");
{
  store.clear();
  // Kind hatte früher Verwalter-6 (verifiedAt = T0), steigt per Geräte-Sync auf EUDI-12.
  saveFsk(parentAt(6, T0));
  const changed = applyAccountFsk(12);
  ok(changed === true, "Hochstufung 6→12 übernommen");
  const now = loadFsk();
  eq(now.level, 12, "Stufe 12 gesetzt");
  ok(now.verifiedAt !== T0, "verifiedAt NICHT die alte 6er-Zeit — sondern der Zeitpunkt der Hochstufung");
  ok(Number.isFinite(Date.parse(now.verifiedAt)), "verifiedAt ist ein gültiger Zeitstempel");
}

// ── 3. applyGuardianSetting('fsk') end-to-end ────────────────────────────────
console.log("\n── applyGuardianSetting('fsk') ──");
{
  // 3a. Stale-Auftrag gegen EUDI-12: greift NICHT, wird aber quittiert.
  store.clear();
  saveFsk(eudiAt(12, T2));
  const stale = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T1 }));
  eq(stale, { applied: true, changed: false, ignored: true }, "stale 6-Auftrag: applied (quittiert), nicht übernommen (ignored)");
  eq(loadFsk().level, 12, "EUDI-12 bleibt unangetastet — kein Herunterstufen auf 6");
  eq(loadFsk().method, "eudi", "Methode bleibt eudi");

  // 3b. Frischer Auftrag gegen EUDI-12: greift NICHT mehr (Aras-Grundsatz — ab
  //     FSK 12 kein Verwalter-Eingriff). Quittiert, aber Zustand bleibt EUDI-12.
  store.clear();
  saveFsk(eudiAt(12, T1));
  const fresh = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T2 }));
  eq(fresh, { applied: true, changed: false, ignored: true }, "frischer 6-Auftrag gegen 12+: quittiert, nicht übernommen (ignored)");
  eq(loadFsk().level, 12, "EUDI-12 bleibt — kein Herunterstufen durch frischen Auftrag");
  eq(loadFsk().method, "eudi", "Methode bleibt eudi");

  // 3c. Erst-Auftrag ohne Vorzustand: normale Hochstufung 0→6, gemeldet.
  store.clear();
  initFsk();
  const first = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T1 }));
  eq(first, { applied: true, changed: true }, "Erst-Auftrag 0→6: applied + changed");
  eq(loadFsk().level, 6, "Kind steht auf 6");

  // 3d. Re-Zustellung des GLEICHEN Werts: applied, aber changed=false (Forgejo #51).
  const again = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T2 }));
  eq(again, { applied: true, changed: false }, "gleiche 6 erneut: applied, kein Toast");

  // 3e. Alte blanke Payload "6" (in-flight, ohne ts) läuft weiter durch.
  store.clear();
  initFsk();
  const legacy = applyGuardianSetting("fsk", "6");
  eq(legacy, { applied: true, changed: true }, "blanke \"6\"-Payload: applied + changed");
  eq(loadFsk().level, 6, "blanke Payload stuft auf 6");

  // 3f. Ungültige Payload → nicht angewendet.
  const bad = applyGuardianSetting("fsk", JSON.stringify({ level: 12, ts: T1 }));
  eq(bad, { applied: false, changed: false }, "unerlaubte Stufe 12 über Verwalter-Weg → nicht angewendet");
}

// ── 4. isGuardianFskLocked: ab FSK 12 kein Verwalter-Eingriff ─────────────────
console.log("\n── isGuardianFskLocked ──");
{
  ok(isGuardianFskLocked(eudiAt(12, T1)) === true, "FSK 12 → gesperrt");
  ok(isGuardianFskLocked(eudiAt(16, T1)) === true, "FSK 16 → gesperrt");
  ok(isGuardianFskLocked(eudiAt(18, T1)) === true, "FSK 18 → gesperrt");
  ok(isGuardianFskLocked(parentAt(6, T1)) === false, "FSK 6 → nicht gesperrt (0↔6 erlaubt)");
  ok(isGuardianFskLocked(parentAt(0, T1)) === false, "FSK 0 → nicht gesperrt");
  ok(isGuardianFskLocked(null) === false, "kein Zustand → nicht gesperrt");
  // Alter blanker "0"-Auftrag (ohne ts) gegen EUDI-16 → 12+-Sperre greift trotzdem.
  store.clear();
  saveFsk(eudiAt(16, T2));
  const blockedLegacy = applyGuardianSetting("fsk", "0");
  eq(blockedLegacy, { applied: true, changed: false, ignored: true }, "blanke \"0\" gegen EUDI-16: quittiert, nicht übernommen (ignored)");
  eq(loadFsk().level, 16, "EUDI-16 bleibt");
}

// ── 5. Welt-Hebel: applyGuardianSetting('world') + loadChildWorldMode ─────────
console.log("\n── Welt-Hebel (694) ──");
{
  store.clear();
  // Kind-Konto + FSK 6 → Hebel aktiv.
  localStorage.setItem("aregoland_identity", JSON.stringify({ is_child: true }));
  saveFsk(parentAt(6, T1));
  eq(loadChildWorldMode(), "on", "Default: Welt an");

  const off = applyGuardianSetting("world", "off");
  eq(off, { applied: true, changed: true }, "Welt aus: applied + changed");
  eq(loadChildWorldMode(), "off", "Welt jetzt aus");

  const limited = applyGuardianSetting("world", "limited");
  eq(limited, { applied: true, changed: true }, "Welt begrenzt: applied + changed");
  eq(loadChildWorldMode(), "limited", "Welt jetzt begrenzt");

  const sameAgain = applyGuardianSetting("world", "limited");
  eq(sameAgain, { applied: true, changed: false }, "gleicher Welt-Modus erneut: applied, kein Toast");

  const badMode = applyGuardianSetting("world", "wild");
  eq(badMode, { applied: false, changed: false }, "ungültiger Welt-Modus → nicht angewendet");

  // Ab FSK 12 verschwindet der Hebel: gespeicherter "off"/"limited" wird ignoriert.
  saveFsk(eudiAt(12, T2));
  eq(loadChildWorldMode(), "on", "ab FSK 12: Welt-Hebel verschwindet → on");

  // Kein Kind-Konto → Hebel nie aktiv.
  store.clear();
  localStorage.setItem("aregoland_child_world_mode", "off");
  eq(loadChildWorldMode(), "on", "Nicht-Kind-Konto: Welt immer an");
}

console.log(failed === 0 ? "\n✅ alle Tests grün" : `\n❌ ${failed} Test(s) rot`);
process.exit(failed === 0 ? 0 : 1);
