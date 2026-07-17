// Verwalter-Anker (Aufgabe 834) — der bezeugte Anker-Satz + die Entscheidungs-
// funktion isGuardianAnchored, an der das server-autoritative Verwalter-Nachziehen
// hängt (auth_ok/child_linked in use-inbox-listener/use-child-actions). Nur eine
// hier bezeugte Verwalter-ID (out-of-band beim QR-Scan/Code-Tippen gelernt) darf
// überhaupt lokal zum Verwalter werden — der Server ist Bote, nicht Autorität.
//
// Sichert ab:
//   • Leerer Anker → isGuardianAnchored false: eine reine Server-Behauptung
//     (bösartiger Server schiebt sich in den freien Zweit-Verwalter-Platz) scheitert.
//   • addGuardianAnchor → bezeugt (idempotent, kein Duplikat); zwei Verwalter möglich.
//   • getGuardianAnchorIds spiegelt den Satz.
//   • Wachstums-only: ein bezeugter Anker bleibt (kein server-getriebenes Entfernen).
//   • Persistenz über localStorage; Robustheit gegen kaputten Speicher / leere ID.
//
// (Der P2P-Sync des Anker-Satzes zu den eigenen Geräten wird — wie alle Sync-Stränge
//  — vom Tester über 2 Geräte geprüft; der Topf wird hier NICHT registriert,
//  syncUpsert/syncRemove laufen als No-Op. Aufgabe 834c registriert ihn.)
//
// Läuft als:  npx tsx tests/guardian-anchors.smoke.mjs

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

const { addGuardianAnchor, isGuardianAnchored, getGuardianAnchorIds } =
  await import("../src/app/lib/guardian-anchors.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

// 1. Leerer Anker: eine reine Server-Behauptung ist NICHT bezeugt → würde verworfen.
ok(!isGuardianAnchored("guardianA"), "leerer Anker: unbekannte Verwalter-ID nicht bezeugt (Server-Injektion scheitert)");
ok(getGuardianAnchorIds().length === 0, "leerer Anker: keine bezeugten IDs");
ok(!isGuardianAnchored(""), "leere ID nie bezeugt");

// 2. Verankern (QR-Scan / Code-Tippen der Kind→Verwalter-Kopplung).
addGuardianAnchor("guardianA");
ok(isGuardianAnchored("guardianA"), "nach addGuardianAnchor bezeugt");
ok(!isGuardianAnchored("guardianB"), "eine NIE gescannte ID bleibt unbezeugt (freier Zweit-Platz bleibt zu)");

// 3. Idempotent — mehrfaches Bezeugen legt kein Duplikat an.
addGuardianAnchor("guardianA");
ok(getGuardianAnchorIds().filter((x) => x === "guardianA").length === 1, "addGuardianAnchor idempotent");

// 4. Zwei Verwalter (das Konto erlaubt max. 2).
addGuardianAnchor("guardianB");
ok(isGuardianAnchored("guardianA") && isGuardianAnchored("guardianB"), "zweiter Verwalter zusätzlich bezeugt");
ok(getGuardianAnchorIds().length === 2, "beide Verwalter bezeugt");

// 5. Wachstums-only: ein einmal bezeugter Anker bleibt. Bewusst KEIN server-
//    getriebenes Entfernen — der Satz kann nur wachsen (add), damit eine
//    gefälschte/flackernde Server-Meldung ein Kind nicht per Anker-Löschen
//    dauerhaft ent-sperrt. Ein „Verlust" wirkt über die Verwalter-Liste, nicht
//    über den Anker (das prüft der Tester über 2 Geräte end-to-end).
ok(isGuardianAnchored("guardianA") && isGuardianAnchored("guardianB"), "beide Anker bleiben bezeugt (wachstums-only)");

// 6. Persistenz — der Satz liegt server-blind in localStorage.
ok(store.has("aregoland_guardian_anchors"), "Anker-Satz in localStorage persistiert");

// 7. Robustheit — kaputter Speicher fällt auf leer zurück (kein Wurf, fail-safe).
store.set("aregoland_guardian_anchors", "{kaputt");
ok(!isGuardianAnchored("guardianB"), "kaputter Speicher → nichts bezeugt (kein Wurf)");
ok(getGuardianAnchorIds().length === 0, "kaputter Speicher → leerer Satz");

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nAlle Verwalter-Anker-Prüfungen grün.");
