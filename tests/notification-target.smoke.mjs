// Unit-Tests für das Benachrichtigungs-Ziel (notification-target.ts).
//
// Das Ziel sagt, wohin der Tap auf eine Meldung springt. Zwei Teile sind hier
// abgesichert, weil sie leicht unbemerkt falsch laufen:
//
//   • targetFromReminderId — die Reminder-IDs tragen den Typ als Präfix und je
//     nach Schema ein Datum. Mehrere Schemata enden auf `:r<i>` (Termin-Serie
//     UND Geburtstag), darum ist die Reihenfolge der Prüfungen entscheidend.
//   • decodeNotificationTarget — nimmt Fremd-Daten (Intent-Extra, SW-Payload)
//     entgegen und darf sich auf kein Feld verlassen.
//
// Läuft als:  npx tsx tests/notification-target.smoke.mjs

import {
  targetForWakeupKind,
  targetForChat,
  targetFromReminderId,
  decodeNotificationTarget,
  encodeNotificationTarget,
  targetForSpace,
} from "../src/app/lib/notification-target.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) {
    console.log(`✓ ${msg}`);
  } else {
    failed++;
    console.error(`✗ ${msg}`);
  }
}
/** Vergleicht Werte ohne Rücksicht auf die Feld-Reihenfolge (die sagt nichts). */
function norm(v) {
  if (!v || typeof v !== "object") return JSON.stringify(v);
  const sorted = Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
  return JSON.stringify(sorted);
}
function eq(a, b, msg) {
  ok(norm(a) === norm(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

// ── 1. Weck-Typ → grobes Ziel ───────────────────────────────────────────────
console.log("\n— Weck-Typ → grobes Ziel —");

eq(targetForWakeupKind("message"), { screen: "messages" }, "message → Nachrichten-Liste");
eq(targetForWakeupKind("file"), { screen: "messages" }, "file → Nachrichten-Liste");
eq(targetForWakeupKind("contact"), { screen: "contacts" }, "contact → Kontakt-Anfragen");
eq(targetForWakeupKind("calendar"), { screen: "calendar" }, "calendar → Alltag");
eq(targetForWakeupKind("task"), { screen: "calendar" }, "task → Alltag");
eq(targetForWakeupKind("list"), { screen: "calendar" }, "list → Alltag");
eq(targetForWakeupKind("reminder"), { screen: "calendar" }, "reminder → Alltag");
eq(targetForWakeupKind("guardian"), { screen: "family" }, "guardian → Familie");
eq(targetForWakeupKind("family"), { screen: "family" }, "family → Familie");
eq(targetForWakeupKind("moment"), { screen: "kreis" }, "moment → Kreis");
eq(targetForWakeupKind("space"), { screen: "spaces" }, "space → Haus");
// Selbst-Test: kein echter Weck-Typ, aber sein Ziel gehört in dieselbe Tabelle —
// sonst tippt der Nutzer die Test-Meldung an und landet auf der Startseite.
eq(targetForWakeupKind("test"), { screen: "notifications" }, "test → Benachrichtigungs-Einstellungen");
// `sync` ist der stille Geräte-Abgleich — dafür steht gar keine Meldung, also
// darf es auch kein Ziel geben.
eq(targetForWakeupKind("sync"), null, "sync → kein Ziel");
eq(targetForWakeupKind(undefined), null, "kein Typ → kein Ziel");
eq(targetForWakeupKind("quatsch"), null, "unbekannter Typ → kein Ziel");

// ── 2. Chat-Ziel ────────────────────────────────────────────────────────────
console.log("\n— Chat-Ziel —");

eq(targetForChat("abc123"), { screen: "chat", chatId: "abc123" }, "Chat-Kennung → genauer Chat");
eq(targetForChat(""), { screen: "messages" }, "leere Kennung → Liste statt Sackgasse");

// ── 3. Reminder-ID → Ziel ───────────────────────────────────────────────────
// Die Schemata stammen aus reminder-scheduler.ts.
console.log("\n— Reminder-ID → Ziel —");

// Termin, einmalig, genau eine Erinnerung: die blanke Termin-Kennung.
eq(targetFromReminderId("ev-42"), { screen: "calendar", eventId: "ev-42" }, "Einmal-Termin → Termin-Detail");

// Termin, einmalig, mehrere Erinnerungen: `<evId>:r<i>`.
eq(targetFromReminderId("ev-42:r0"), { screen: "calendar", eventId: "ev-42" }, "Mehrfach-Erinnerung → Termin-Detail");
eq(targetFromReminderId("ev-42:r11"), { screen: "calendar", eventId: "ev-42" }, "Erinnerung mit zweistelligem Index");

// Termin, Serie: `<evId>:<YYYY-MM-DD>:r<i>` — hier kennen wir auch den Tag.
eq(
  targetFromReminderId("ev-42:2026-07-14:r0"),
  { screen: "calendar", eventId: "ev-42", date: "2026-07-14" },
  "Serien-Termin → Termin-Detail am Vorkommens-Tag",
);

// Präfix-Typen: kein Termin-Detail, aber der Tag, wenn die ID ihn trägt.
eq(targetFromReminderId("birthday:bd-7:2026:r0"), { screen: "calendar" }, "Geburtstag → Alltag (Jahr ist kein Tag)");
eq(targetFromReminderId("block:bl-1:2026-07-14:r0"), { screen: "calendar", date: "2026-07-14" }, "Zeitblock → Alltag am Tag");
eq(targetFromReminderId("task:t-9:2026-07-14"), { screen: "calendar", date: "2026-07-14" }, "Aufgaben-Anstupser → Alltag am Tag");
eq(targetFromReminderId("task-rem:t-9:2026-07-14"), { screen: "calendar", date: "2026-07-14" }, "Aufgaben-Erinnerung → Alltag am Tag");
eq(targetFromReminderId("slot:s-3"), { screen: "calendar" }, "Buchungs-Slot → Alltag");
eq(targetFromReminderId("cancel:e-5"), { screen: "calendar" }, "Stundenplan-Ausfall → Alltag");

// Der Kern-Fallstrick: `birthday:` endet ebenfalls auf `:r<i>`. Würde die
// Termin-Regel zuerst greifen, wäre die „Termin-Kennung" `birthday:bd-7:2026`
// — ein Termin, den es nie gab. Darum Präfixe zuerst.
ok(
  targetFromReminderId("birthday:bd-7:2026:r0").eventId === undefined,
  "Geburtstag wird NICHT als Termin-Kennung missdeutet",
);

// Nichts darf ins Leere führen.
eq(targetFromReminderId(""), { screen: "calendar" }, "leere ID → Alltag");
eq(targetFromReminderId(undefined), { screen: "calendar" }, "fehlende ID → Alltag");

// ── 4. Fremd-Daten prüfen (decode) ──────────────────────────────────────────
console.log("\n— Fremd-Daten prüfen —");

eq(decodeNotificationTarget({ screen: "messages" }), { screen: "messages" }, "Objekt wird angenommen");
eq(decodeNotificationTarget('{"screen":"messages"}'), { screen: "messages" }, "JSON-String (Intent-Extra) wird angenommen");
eq(
  decodeNotificationTarget({ screen: "chat", chatId: "abc" }),
  { screen: "chat", chatId: "abc" },
  "Chat-Ziel wird angenommen",
);
// Ein `chat` ohne Kennung ist wertlos → Liste statt Sackgasse.
eq(decodeNotificationTarget({ screen: "chat" }), { screen: "messages" }, "Chat ohne Kennung → Liste");
eq(decodeNotificationTarget({ screen: "chat", chatId: 42 }), { screen: "messages" }, "Chat mit Nicht-String-Kennung → Liste");

// Müll wird verworfen, nicht durchgereicht.
eq(decodeNotificationTarget(null), null, "null → verworfen");
eq(decodeNotificationTarget(undefined), null, "undefined → verworfen");
eq(decodeNotificationTarget("kein json"), null, "kaputter String → verworfen");
eq(decodeNotificationTarget({ screen: "raketenstart" }), null, "unbekannter Screen → verworfen");
eq(decodeNotificationTarget({}), null, "leeres Objekt → verworfen");
eq(decodeNotificationTarget(7), null, "Zahl → verworfen");

// Ein unplausibles Datum darf nicht durchrutschen (der Kalender würde es parsen).
eq(
  decodeNotificationTarget({ screen: "calendar", date: "morgen" }),
  { screen: "calendar" },
  "unplausibles Datum wird fallen gelassen",
);
eq(
  decodeNotificationTarget({ screen: "calendar", date: "2026-07-14", eventId: "ev-1" }),
  { screen: "calendar", date: "2026-07-14", eventId: "ev-1" },
  "gültiges Kalender-Ziel bleibt vollständig",
);

// ── 4b. Haus-Ziel ───────────────────────────────────────────────────────────
// Ein Kanal ohne sein Haus ist nicht ansteuerbar — er darf nicht durchrutschen,
// sonst landete der Tap im Nichts statt auf der Haus-Übersicht.
console.log("\n— Haus-Ziel —");

eq(targetForSpace(), { screen: "spaces" }, "ohne Haus → Haus-Übersicht");
eq(targetForSpace("sp-1"), { screen: "spaces", spaceId: "sp-1" }, "mit Haus → dieses Haus");
eq(
  targetForSpace("sp-1", "ch-9"),
  { screen: "spaces", spaceId: "sp-1", channelId: "ch-9" },
  "mit Haus + Kanal → dieser Kanal",
);
eq(targetForSpace(undefined, "ch-9"), { screen: "spaces" }, "Kanal ohne Haus → nur Übersicht");
eq(
  decodeNotificationTarget({ screen: "spaces", channelId: "ch-9" }),
  { screen: "spaces" },
  "empfangener Kanal ohne Haus wird fallen gelassen",
);
eq(decodeNotificationTarget({ screen: "kreis" }), { screen: "kreis" }, "Kreis-Ziel bleibt");

// ── 5. Hin und zurück ───────────────────────────────────────────────────────
// Der Android-Weg trägt das Ziel als String durch ein Intent-Extra — was rein
// geht, muss unverändert wieder rauskommen.
console.log("\n— Hin und zurück (Intent-Extra) —");

for (const target of [
  { screen: "messages" },
  { screen: "chat", chatId: "abc123" },
  { screen: "contacts" },
  { screen: "calendar" },
  { screen: "calendar", date: "2026-07-14" },
  { screen: "calendar", date: "2026-07-14", eventId: "ev-42" },
  { screen: "family" },
  { screen: "spaces" },
  { screen: "spaces", spaceId: "sp-1" },
  { screen: "spaces", spaceId: "sp-1", channelId: "ch-9" },
  { screen: "kreis" },
  { screen: "notifications" },
]) {
  eq(decodeNotificationTarget(encodeNotificationTarget(target)), target, `${JSON.stringify(target)} übersteht den Transport`);
}

// Und das Ganze am echten Fall: Erinnerung → ID → Ziel → String → Ziel.
const roundTrip = decodeNotificationTarget(encodeNotificationTarget(targetFromReminderId("ev-42:2026-07-14:r0")));
eq(
  roundTrip,
  { screen: "calendar", eventId: "ev-42", date: "2026-07-14" },
  "Serien-Erinnerung übersteht den ganzen Weg bis in die App",
);

// ── Ergebnis ────────────────────────────────────────────────────────────────
console.log("");
if (failed === 0) {
  console.log("— Alle Benachrichtigungs-Ziel-Tests OK —");
} else {
  console.error(`— ${failed} Test(s) fehlgeschlagen —`);
  process.exit(1);
}
