// Aufgabe 835 — Replay-Schutz für Verwalter-Freigaben/-Widerrufe (Kinderschutz).
//
// Der Server kann eine ECHT signierte, aber längst widerrufene Verwalter-Freigabe
// später erneut durch den offenen Inbox-Relay ans Kind einspielen. Die Signatur
// allein erkennt das nicht. Der Riegel (835b): Das Kind merkt sich pro Kontakt den
// zuletzt verarbeiteten Verwalter-Stand (Zeitstempel) und verwirft strikt Älteres —
// „neuester Stand gewinnt". Freigabe UND Widerruf schreiben denselben Merker fort;
// der Merker liegt in EIGENEM Speicher und überlebt das Entfernen des Kontakts.
//
// Dieser Test treibt das ECHTE Modul (src/app/lib/guardian-grant-ledger.ts) über
// einen localStorage-Shim und prüft die Sicherheits-Eigenschaft am Kernszenario.
//
// Lauf:  npx tsx tests/guardian-grant-replay.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  erwartet: ${expected}\n  bekommen: ${actual}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const {
  admitGuardianGrant,
  contactGrantSubject,
  GUARDIAN_GRANT_LEDGER_KEY,
} = await import("../src/app/lib/guardian-grant-ledger.ts");

// Verwalter-Wanduhr-Zeitstempel (ISO), aufsteigend wie im echten Ablauf.
const T_APPROVE = "2026-05-30T12:00:00.000Z"; // Freigabe
const T_REVOKE = "2026-05-30T12:05:00.000Z";  // Widerruf (5 min später)
const T_REVOKE_REDELIVERY = "2026-05-30T12:06:00.000Z"; // Widerruf-Wiederholung (frischer ts)
const T_REAPPROVE = "2026-05-30T12:10:00.000Z"; // spätere Neu-Freigabe

const CONTACT = contactGrantSubject("contact-aregoland-id");

// 1) Erste Freigabe: nie verarbeitet → angenommen.
expect("Erste Freigabe wird angenommen", admitGuardianGrant(CONTACT, T_APPROVE), true);

// 2) Idempotente Wiederholung derselben Freigabe (gleicher fester ts) → angenommen
//    (muss durchlaufen, sonst quittiert das Kind nie und der Verwalter stellt endlos nach).
expect("Wiederholung derselben Freigabe (gleicher ts) wird angenommen", admitGuardianGrant(CONTACT, T_APPROVE), true);

// 3) Widerruf mit späterem ts → angenommen, Merker steigt.
expect("Widerruf (späterer ts) wird angenommen", admitGuardianGrant(CONTACT, T_REVOKE), true);

// 4) KERN: Der Server spielt die ALTE Freigabe direkt nach dem Widerruf erneut ein.
//    Echt signiert, aber strikt älter als der verarbeitete Widerruf → verworfen.
expect("Wieder-eingespielte alte Freigabe nach Widerruf wird VERWORFEN", admitGuardianGrant(CONTACT, T_APPROVE), false);

// 5) Widerruf-Wiederholung mit frischem (höherem) ts → angenommen, Merker steigt weiter.
expect("Widerruf-Wiederholung (frischer ts) wird angenommen", admitGuardianGrant(CONTACT, T_REVOKE_REDELIVERY), true);

// 6) Alte Freigabe erneut → weiterhin verworfen.
expect("Alte Freigabe bleibt nach höherem Widerruf verworfen", admitGuardianGrant(CONTACT, T_APPROVE), false);

// 7) Echte spätere Neu-Freigabe (Verwalter gibt bewusst wieder frei) → angenommen.
expect("Spätere echte Neu-Freigabe wird angenommen", admitGuardianGrant(CONTACT, T_REAPPROVE), true);

// 8) Server spielt den ALTEN Widerruf zurück, um den re-freigegebenen Kontakt wieder
//    zu entfernen → strikt älter als die Neu-Freigabe → verworfen.
expect("Zurückgespielter alter Widerruf nach Neu-Freigabe wird VERWORFEN", admitGuardianGrant(CONTACT, T_REVOKE), false);

// 9) Unparsbarer Zeitstempel → fail-closed (nicht angenommen).
expect("Unparsbarer Zeitstempel wird verworfen (fail-closed)", admitGuardianGrant(CONTACT, "kein-datum"), false);

// 10) Merker liegt in EIGENEM Speicher und überlebt das Entfernen des Kontakts.
//     (removeContact räumt aregoland_contacts, nicht den Ledger.)
store.set("aregoland_contacts", "[]");
store.delete("aregoland_contacts");
expect("Alte Freigabe bleibt auch nach Kontakt-Entfernen verworfen", admitGuardianGrant(CONTACT, T_APPROVE), false);
expect("Ledger-Schlüssel existiert weiter nach Kontakt-Entfernen", store.has(GUARDIAN_GRANT_LEDGER_KEY), true);

// 11) Verschiedene Subjekte sind unabhängig: ein zweiter Kontakt startet frisch.
const CONTACT_B = contactGrantSubject("other-contact-id");
expect("Zweiter Kontakt startet mit eigenem, frischem Stand", admitGuardianGrant(CONTACT_B, T_APPROVE), true);

// (Der Merker ist subjekt-generisch; der Kalender-Pfad wird in 835c gegated + getestet.)

if (failed) process.exitCode = 1;
console.log(process.exitCode ? "\n— Smoke-Test fehlgeschlagen —" : "\n— Alle Smoke-Tests OK —");
