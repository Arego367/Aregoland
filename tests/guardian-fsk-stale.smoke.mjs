// Aufgabe 694 — Verwalter-FSK-Modell (Aras-Grundsatz) + Welt-Hebel.
//
// Grundsatz (Aras): Die App schützt Kinder, sie ist KEIN Kontroll-Werkzeug für
// Eltern. Das (später EUDI-verbürgte) Alter des Kindes bestimmt die FSK; der
// Verwalter hält nur den kleinen Bereich 0↔6 und darf bei FSK-0/6-Kindern die
// Welt zusätzlich begrenzen oder abschalten. Ab FSK 12 kein Verwalter-Eingriff.
// Seit 2990 setzt er nur 0 oder 6 (GUARDIAN_FSK_LEVELS); 12+ schaltet das Kind
// selbst frei. Eine 12, die er vorher gesetzt hat, bleibt stehen.
//
// Hier abgesichert:
//   • isStaleGuardianFsk(): erkennt einen älteren Downgrade-Auftrag im 0↔6-Bereich;
//     ein Nicht-Downgrade oder ein Auftrag ohne Zeitstempel gilt nie als stale.
//   • isGuardianFskLocked(): ab FSK 12 ist jeder Verwalter-Auftrag gesperrt.
//   • applyGuardianSetting('fsk', …) end to end: a 0/6 order against a 12+ child
//     NEVER applies (old or fresh), but is acknowledged; a stale order inside
//     0<->6 (an older 0 against a 6 set later) leaves the state untouched —
//     since 2373 driven through `applyGuardianSetting`, not only through the
//     pure function; a fresh 0<->6 order applies; old bare "6" payloads
//     (in flight) still go through.
//   • 989: Ein nur QUITTIERTER (nicht übernommener) Auftrag trägt zusätzlich
//     `ignored: true`. Daran hängt der Sperr-Hinweis beim Kind: ein Auftrag, der
//     gar nicht gewirkt hat, darf nicht behaupten, das Kind dürfe etwas nicht.
//   • applyGuardianSetting('world', …) + loadChildWorldMode(): der Welt-Hebel wird
//     übernommen und verschwindet ab FSK 12.
//   • 1714gs — die Rück-Sperre (`relockAfterGuardianLoss`): was der Verwalter
//     HÄLT (0/6) fällt beim Lösen weiter, was er nicht mehr hält (ab 12) bleibt,
//     und die Grenze ist dieselbe wie in `isGuardianFskLocked` und im Server.
//
// Gegenproben zum Ruecksperre-Abschnitt, gemessen gegen den Stand von 1714gs
// (jeder Mutant einzeln gesetzt, danach byte-gleich zurueckgebaut, md5 verglichen):
//   M1  der neue Riegel raus                 → 6 rot, alle an den Verschont-Halten
//   M2  Riegel auf `true` (alles verschont)  → 4 rot, alle an den Faellt-Halten
//   M3  Grenze `> 12` statt `>= 12`          → 4 rot, darunter „FSK 12 → gesperrt"
//   M4  die EUDI-Ausnahme raus               → genau 1 rot (Tuer A)
//   M5  `applySelfChosenFsk` etikettiert "eudi" → genau 2 rot (das Etikett)
//   M6  NUR die Ruecksperre auf 16 geschoben, `isGuardianFskLocked` bei 12
//                                            → 4 rot, darunter der Beziehungs-Halt
//   M7  gleichwertig umformuliert (`(current.level ?? 0) >= 12` statt des Aufrufs)
//                                            → 0 rot, MUSSTE gruen bleiben (3 von 3)
// M3 und M6 zusammen sind der Punkt: eine BEIDSEITIG verschobene Grenze faengt der
// Beziehungs-Halt bewusst nicht (er misst ja das Verhaeltnis) — dafuer ist die
// „der Ausgang (12) faellt NICHT"-Zeile da. Eine EINSEITIG verschobene faengt er.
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

const { isStaleGuardianFsk, isGuardianFskLocked, applyGuardianFsk, applyAccountFsk, applySelfChosenFsk, relockAfterGuardianLoss, saveFsk, loadFsk, initFsk } =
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
// 2220: compares only the fields named in `want`. A result that gains a field
// beside them (1979f added `unknown`) must not turn an assertion about the
// others red. An absent boolean flag reads as false, as the app reads it
// (`result.ignored`, `result.unknown`).
function fields(a, want, msg) {
  const got = Object.fromEntries(Object.keys(want).map((k) => [k, typeof want[k] === "boolean" ? (a?.[k] ?? false) : a?.[k]]));
  eq(got, want, msg);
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
  fields(stale, { applied: true, changed: false, ignored: true }, "stale 6-Auftrag: applied (quittiert), nicht übernommen (ignored)");
  eq(loadFsk().level, 12, "EUDI-12 bleibt unangetastet — kein Herunterstufen auf 6");
  eq(loadFsk().method, "eudi", "Methode bleibt eudi");

  // 3b. Frischer Auftrag gegen EUDI-12: greift NICHT mehr (Aras-Grundsatz — ab
  //     FSK 12 kein Verwalter-Eingriff). Quittiert, aber Zustand bleibt EUDI-12.
  store.clear();
  saveFsk(eudiAt(12, T1));
  const fresh = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T2 }));
  fields(fresh, { applied: true, changed: false, ignored: true }, "frischer 6-Auftrag gegen 12+: quittiert, nicht übernommen (ignored)");
  eq(loadFsk().level, 12, "EUDI-12 bleibt — kein Herunterstufen durch frischen Auftrag");
  eq(loadFsk().method, "eudi", "Methode bleibt eudi");

  // 3c. Erst-Auftrag ohne Vorzustand: normale Hochstufung 0→6, gemeldet.
  store.clear();
  initFsk();
  const first = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T1 }));
  fields(first, { applied: true, changed: true, ignored: false }, "Erst-Auftrag 0→6: applied + changed");
  eq(loadFsk().level, 6, "Kind steht auf 6");

  // 3d. Re-Zustellung des GLEICHEN Werts: applied, aber changed=false (Forgejo #51).
  const again = applyGuardianSetting("fsk", JSON.stringify({ level: 6, ts: T2 }));
  fields(again, { applied: true, changed: false, ignored: false }, "gleiche 6 erneut: applied, kein Toast");

  // 3e. Alte blanke Payload "6" (in-flight, ohne ts) läuft weiter durch.
  store.clear();
  initFsk();
  const legacy = applyGuardianSetting("fsk", "6");
  fields(legacy, { applied: true, changed: true, ignored: false }, "blanke \"6\"-Payload: applied + changed");
  eq(loadFsk().level, 6, "blanke Payload stuft auf 6");

  // 3f. Was der Verwalter vergeben DARF, und was nicht.
  //
  // 2990: Die 12, die seit 1714 als „Ausgang" erlaubt war, ist wieder draußen —
  // 12+ schaltet das Kind selbst frei. Ein Auftrag auf 12 stammt also aus der
  // Zeit davor: der Server hat ihn damals schon eingetragen, der Konto-Abgleich
  // bringt die Stufe her. Beim Kind wird er quittiert, nicht angewendet — und
  // NICHT als „nicht verstanden" geführt, denn „aktualisiere deine App" wäre
  // der falsche Grund.
  store.clear();
  initFsk();
  const altZwoelf = applyGuardianSetting("fsk", JSON.stringify({ level: 12, ts: T1 }));
  fields(altZwoelf, { applied: true, changed: false, ignored: true }, "alter 12-Auftrag → quittiert, nicht angewendet");
  eq(loadFsk().level, 0, "die 12 kommt über den Verwalter-Weg nicht mehr an");

  for (const zuHoch of [16, 18]) {
    store.clear();
    initFsk();
    const bad = applyGuardianSetting("fsk", JSON.stringify({ level: zuHoch, ts: T1 }));
    // 1979f: see the note at the world lever — `unknown: true` is part of the claim.
    fields(bad, { applied: false, changed: false, unknown: true }, `unerlaubte Stufe ${zuHoch} über Verwalter-Weg → nicht angewendet, als „nicht verstanden“ erkannt`);
    eq(loadFsk().level, 0, `Stufe ${zuHoch} lässt das Kind auf 0`);
  }

  // 3g. The stale guard end to end, INSIDE the 0<->6 range (2373). 3a hits the
  //     12+ lock first, so until 2373 no end-to-end case reached the stale
  //     check at all — switching it off in `applyGuardianSetting` stayed green.
  //     Here the child stands on 6, set at T2; an OLDER 0-order (T1) must not
  //     tip it back. Counter-probe with the same state and a NEWER 0-order:
  //     that one applies — so the refusal is the timestamp's doing, not a
  //     general "0 is refused".
  store.clear();
  saveFsk(parentAt(6, T2));
  const staleDown = applyGuardianSetting("fsk", JSON.stringify({ level: 0, ts: T1 }));
  fields(staleDown, { applied: true, changed: false, ignored: true },
    "older 0-order against a 6 set later: acknowledged, not applied (ignored)");
  eq(loadFsk().level, 6, "the child stays on 6 — a stale 0-order does not tip it back");
  store.clear();
  saveFsk(parentAt(6, T1));
  const freshDown = applyGuardianSetting("fsk", JSON.stringify({ level: 0, ts: T2 }));
  fields(freshDown, { applied: true, ignored: false },
    "counter-probe: a NEWER 0-order against the same 6 is applied");
  eq(loadFsk().level, 0, "counter-probe: … and the child is on 0");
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
  fields(blockedLegacy, { applied: true, changed: false, ignored: true }, "blanke \"0\" gegen EUDI-16: quittiert, nicht übernommen (ignored)");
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
  fields(off, { applied: true, changed: true, ignored: false }, "Welt aus: applied + changed");
  eq(loadChildWorldMode(), "off", "Welt jetzt aus");

  const limited = applyGuardianSetting("world", "limited");
  fields(limited, { applied: true, changed: true, ignored: false }, "Welt begrenzt: applied + changed");
  eq(loadChildWorldMode(), "limited", "Welt jetzt begrenzt");

  const sameAgain = applyGuardianSetting("world", "limited");
  fields(sameAgain, { applied: true, changed: false, ignored: false }, "gleicher Welt-Modus erneut: applied, kein Toast");

  const badMode = applyGuardianSetting("world", "wild");
  // 1979f: `unknown: true` belongs in the expectation — it says "not applied
  // BECAUSE this version does not understand it", unlike a plain failure (full
  // storage, foreign envelope). A package with that mark is kept on the child's
  // device and applied after an update; one without is not.
  fields(badMode, { applied: false, changed: false, unknown: true }, "ungültiger Welt-Modus → nicht angewendet, als „nicht verstanden“ erkannt");

  // Ab FSK 12 verschwindet der Hebel: gespeicherter "off"/"limited" wird ignoriert.
  saveFsk(eudiAt(12, T2));
  eq(loadChildWorldMode(), "on", "ab FSK 12: Welt-Hebel verschwindet → on");

  // Kein Kind-Konto → Hebel nie aktiv.
  store.clear();
  localStorage.setItem("aregoland_child_world_mode", "off");
  eq(loadChildWorldMode(), "on", "Nicht-Kind-Konto: Welt immer an");
}

// ── 6. 1714: die ZWEI Client-Schreiber der Stufe — und ihre Richtungen ───────
//
// Auf dem Gerät schreiben zwei Funktionen denselben Satz, und sie dürfen NICHT
// zusammengelegt werden. Der Unterschied ist die Bedeutung der Zahl:
//
//   `applyAccountFsk`     spiegelt eine VERBÜRGTE Stufe und hebt nur an. Der
//                         `>=`-Riegel dort ist der Schutz gegen das Antwort-
//                         Rennen aus 1079 — eine überholte `/whoami`-Antwort
//                         darf eine frisch freigeschaltete Stufe nicht
//                         zurücknehmen.
//   `applySelfChosenFsk`  spiegelt eine SELBSTAUSKUNFT und darf beides. Ohne das
//                         käme eine Herabstufung auf den anderen Geräten des
//                         Kontos nie an — sie blieben auf der alten, höheren
//                         Stufe stehen, und zwar still.
//
// Wer die beiden zu einer macht, verliert je nach Richtung das eine oder das
// andere. Darum stehen hier BEIDE Richtungen für BEIDE Funktionen.
console.log("\n── die zwei Schreiber (1714) ──");
{
  store.clear();
  initFsk();
  ok(applySelfChosenFsk(18) === true, "Selbstwahl hebt an: 0 → 18");
  eq(loadFsk().level, 18, "die Stufe steht auf 18");
  eq(loadFsk().method, "self", "und sie sagt, worauf sie ruht (method 'self')");
  ok(loadFsk().verified === true, "eine selbst gewählte Stufe über 0 gilt als bestätigt");

  // 5022: a person chooses 0 or one of the five ages (FSK_LEVELS); 6 is the
  // guardian's level only, so the lowering step goes 18 → 12.
  ok(applySelfChosenFsk(12) === true, "Selbstwahl SENKT: 18 → 12 (die neue Richtung)");
  eq(loadFsk().level, 12, "die Stufe steht auf 12");

  ok(applySelfChosenFsk(0) === true, "Selbstwahl bis ganz herunter: 12 → 0");
  eq(loadFsk().level, 0, "die Stufe steht auf 0");
  eq(loadFsk().verified, false, "und auf 0 ist niemand bestätigt");
  eq(loadFsk().method, null, "auf 0 steht auch keine Herkunft mehr");

  ok(applySelfChosenFsk(7) === false, "eine Stufe, die es nicht gibt, wird abgelehnt");
  ok(applySelfChosenFsk(6) === false, "die 6 waehlt nur der Verwalter, nicht man selbst (5022)");
  eq(loadFsk().level, 0, "und ändert nichts");

  // Die Gegenrichtung: der VERBÜRGTE Weg senkt weiterhin nicht. Das ist 1079 und
  // muss stehen bleiben, sonst nimmt eine überholte Antwort eine frisch
  // freigeschaltete Stufe wieder weg.
  store.clear();
  initFsk();
  applySelfChosenFsk(18);
  ok(applyAccountFsk(6) === false, "der verbürgte Weg senkt NICHT (1079 bleibt)");
  eq(loadFsk().level, 18, "die Stufe bleibt auf 18");
  ok(applyAccountFsk(18) === false, "und er hebt auch nicht auf denselben Wert");
}

console.log("\n── die Rück-Sperre nimmt nur mit, was der Verwalter hielt ──");
{
  // 1714gs. Verliert ein Konto seinen letzten Verwalter, faellt es zurueck in den
  // stummen Zustand (441l) — sonst behielte ein geloestes Kind den sozialen
  // Zugang, den sein Verwalter ihm gegeben hat. Was der Verwalter NICHT haelt,
  // darf dabei nicht mitfallen.
  //
  // Bis 1714 fielen zwei Kriterien zusammen und niemand konnte sie
  // auseinanderhalten: der Verwalter durfte nur 0/6 setzen, eine 12+ konnte also
  // nur aus EUDI stammen. Von 1714w bis 2990 setzte er die 12 selbst (als Ausgang), und
  // seit 1714v gibt es selbst gewaehlte Stufen — seitdem liefen Client und
  // Server auseinander. Gemessen vom Pruefer an zwei echten Konten (1714gs):
  // Server 12, Client 0.
  //
  // Die Grenze hier ist DIESELBE wie ueberall sonst (`isGuardianFskLocked`) und
  // dieselbe wie im Server (`/child-unlink`: `AND fsk_stufe < 12`). Darum steht
  // sie unten auch nicht als Zahl in einer Zusicherung, sondern als Beziehung:
  // wer die Schwelle verschiebt, verschiebt beide Seiten mit.
  const stumm = () => (loadFsk()?.level ?? 0) === 0 && loadFsk()?.verified !== true;

  // (1) Was der Verwalter HAELT, faellt — das Schlupfloch aus 441l, unveraendert.
  for (const gehalten of [0, 6]) {
    store.clear(); initFsk();
    applyGuardianFsk(gehalten);
    const griff = relockAfterGuardianLoss();
    ok(gehalten === 0 ? stumm() : (griff === true && stumm()),
      `verwalter-gesetzte Stufe ${gehalten} faellt beim Loesen`);
  }

  // (2) Der AUSGANG bleibt. Er ist die Entlassung aus der Aufsicht, kein Zugang,
  // den der Verwalter gewaehrt — ihn beim Loesen zurueckzunehmen drehte die Sache
  // um. Und der Server behaelt ihn ohnehin. (2990: setzen kann der Verwalter die
  // 12 nicht mehr; eine von vorher bleibt aber stehen — nichts wird gesenkt.)
  store.clear(); initFsk();
  applyGuardianFsk(12);
  ok(relockAfterGuardianLoss() === false, "der Ausgang (12) faellt NICHT");
  eq(loadFsk()?.level, 12, "…die Stufe steht unveraendert da");
  ok(loadFsk()?.verified === true, "…und das Konto bleibt bestaetigt (keine harte Mauer)");

  // (3) Eine SELBST gewaehlte Stufe hat dem Verwalter nie gehoert. Fiel sie hier,
  // holte der naechste `auth_ok` sie ueber `applyAccountFsk` zurueck — und weil
  // `method` dort aus dem aktuellen Satz geerbt wird und der nach der Ruecksperre
  // `null` ist, kaeme sie als "eudi" wieder: eine Selbstauskunft saehe danach aus
  // wie ein geprueftes Alter (**S7**).
  store.clear(); initFsk();
  applySelfChosenFsk(18);
  ok(relockAfterGuardianLoss() === false, "eine selbst gewaehlte 18 faellt NICHT");
  eq(loadFsk()?.method, "self", "…und traegt weiter, worauf sie ruht");

  // (4) GEGENPROBE zu (3): nicht das Etikett entscheidet, sondern die Grenze.
  // Ohne diesen Halt waere (3) auch mit der Regel „method self bleibt immer"
  // gruen — und dann bliebe eine selbst gewaehlte 6 stehen, die der Verwalter
  // sehr wohl haelt.
  // Since 5022 a 6 can no longer be chosen anew; a self-chosen 6 from before
  // still lies on devices, so it is written as the record it is.
  store.clear(); initFsk();
  saveFsk({ level: 6, verified: true, verifiedAt: T1, method: "self", eudiHash: null });
  eq(loadFsk()?.method, "self", "(Vorlauf: eine alte selbst gewaehlte 6 liegt da)");
  ok(relockAfterGuardianLoss() === true && stumm(), "eine selbst gewaehlte 6 faellt trotzdem");

  // (5) Ausnahme 1 (Tuer A) unveraendert: EUDI MIT Anker bleibt auch unter 12.
  store.clear(); initFsk();
  saveFsk({ level: 6, verified: true, verifiedAt: T1, method: "eudi", eudiHash: "hash-x" });
  ok(relockAfterGuardianLoss() === false, "eigenstaendige EUDI-Bestaetigung bleibt (auch unter 12)");

  // (6) …und ihre Gegenprobe: ein blosses "eudi" OHNE Anker ist keine eigene
  // Bestaetigung (aus einem Geraete-Sync uebernommen) und faellt weiter.
  store.clear(); initFsk();
  saveFsk({ level: 6, verified: true, verifiedAt: T1, method: "eudi", eudiHash: null });
  ok(relockAfterGuardianLoss() === true && stumm(), "method eudi ohne Anker unter 12 faellt weiter");

  // (7) Die Grenze selbst, als Beziehung statt als Zahl: die erste Stufe, die
  // bleibt, ist genau die, ab der `isGuardianFskLocked` greift. Wer die Schwelle
  // verschiebt, verschiebt beide Seiten — und wer nur eine verschiebt, wird hier
  // rot.
  // Die 0 steht in beiden Listen nicht: dort greift der fruehere Ausgang „schon
  // stumm", die Ruecksperre laesst sie also stehen, ohne sie zu VERSCHONEN.
  // Zaehlte sie mit, verglichen sich hier zwei verschiedene Sachen.
  const bleibt = [6, 12, 16, 18].filter((lvl) => {
    store.clear(); initFsk();
    saveFsk({ level: lvl, verified: lvl > 0, verifiedAt: T1, method: "parent", eudiHash: null });
    return relockAfterGuardianLoss() === false && (loadFsk()?.level ?? 0) === lvl;
  });
  const gesperrt = [6, 12, 16, 18].filter((lvl) =>
    isGuardianFskLocked({ level: lvl, verified: true, verifiedAt: T1, method: "parent", eudiHash: null }));
  eq(bleibt, gesperrt, "die Ruecksperre laesst genau stehen, was der Verwalter nicht mehr haelt");
}

console.log(failed === 0 ? "\n✅ alle Tests grün" : `\n❌ ${failed} Test(s) rot`);
process.exit(failed === 0 ? 0 : 1);
