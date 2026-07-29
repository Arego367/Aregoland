// Erinnerungen ohne Server (Aufgabe 907) — die Entscheidungen, an denen hängt,
// ob eine Erinnerung im Flugmodus kommt und ob beim Server etwas liegen bleibt.
//
// Drei reine Funktionen, drei Fragen:
//   • needsServerSchedule      — Muss dieses Gerät seine Zeitpunkte noch beim
//                                Server hinterlegen? (Spur beim Server)
//   • buildNativeReminderPayload — Was bekommt die eigene App-Hülle? Daraus
//                                stellt sie ihre Wecker; ein fehlender Eintrag
//                                heißt: keine Erinnerung.
//   • selectDueReminders       — Was ist im lokalen Läufer (PC-App) fällig?
//
// Läuft als:  npx tsx tests/reminder-local.smoke.mjs

import { needsServerSchedule, buildNativeReminderPayload } from "../src/app/lib/reminder-sync.ts";
import { selectDueReminders } from "../src/app/lib/reminder-runner.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

// ── 1. Wer braucht den Server noch? ─────────────────────────────────────────

ok(
  needsServerSchedule({ nativeLocal: true, androidShell: true, webPush: false }) === false,
  "Hülle weckt selbst → NICHTS beim Server hinterlegen",
);
ok(
  // Auch wenn der Browser-Push ginge: Wer selbst weckt, braucht ihn nicht.
  needsServerSchedule({ nativeLocal: true, androidShell: true, webPush: true }) === false,
  "Hülle weckt selbst → auch mit Push-Fähigkeit nichts beim Server",
);
ok(
  needsServerSchedule({ nativeLocal: false, androidShell: true, webPush: false }) === true,
  "alte Hülle ohne eigene Wecker → Server bleibt ihr Netz",
);
ok(
  needsServerSchedule({ nativeLocal: false, androidShell: false, webPush: true }) === true,
  "Browser/PWA → Server bleibt der einzige Weg zur geschlossenen Seite",
);
ok(
  needsServerSchedule({ nativeLocal: false, androidShell: false, webPush: false }) === false,
  "PC-App (kein Push-Empfang) → Server könnte hier niemanden wecken, also nichts hinterlegen",
);

// ── 2. Was bekommt die eigene Hülle? ────────────────────────────────────────

const PLAN = [
  { eventId: "ev-b", title: "Termin: Oma anrufen", body: "10:01 Uhr", fireAt: 2_000 },
  { eventId: "ev-a", title: "Termin: Zahnarzt", body: "10:00 Uhr", fireAt: 1_000 },
];

{
  const out = buildNativeReminderPayload(PLAN, true);
  eq(out.map((e) => e.id), ["ev-a", "ev-b"], "Plan geht nach Zeitpunkt sortiert an die Hülle");
  eq(out[0].title, "Termin: Zahnarzt", "Titel-Schalter an → die Erinnerung nennt den Termin");
  ok(out[0].target.includes("calendar"), "Sprung-Ziel wird lokal aufgelöst mitgegeben");
}

{
  // Der eigentliche Fallstrick: Früher kam bei ausgeschaltetem Titel-Schalter
  // eine LEERE Liste. Solange der Server weckte, ging das (die Hülle schlug nur
  // den Namen nach). Jetzt stellt die Hülle daraus ihre WECKER — eine leere
  // Liste hieße: gar keine Erinnerung mehr.
  const out = buildNativeReminderPayload(PLAN, false);
  eq(out.length, 2, "Titel-Schalter aus → Plan wird TROTZDEM gespiegelt (sonst klingelt nichts)");
  eq(out.map((e) => e.title), ["", ""], "Titel-Schalter aus → kein Termin-Name auf dem Sperrbildschirm");
  eq(out.map((e) => e.body), ["", ""], "Titel-Schalter aus → auch kein Text");
  ok(out[0].target.length > 0, "Sprung-Ziel bleibt — es steht auf keinem Sperrbildschirm");
}

// ── 3. Was ist im lokalen Läufer fällig? ────────────────────────────────────

const T = 1_000_000_000_000;
const DAY = 24 * 60 * 60_000;

{
  const { show, drop } = selectDueReminders(
    [
      { eventId: "jetzt", title: "A", body: "", fireAt: T - 1 },
      { eventId: "gleich", title: "B", body: "", fireAt: T + 60_000 },
    ],
    T,
  );
  eq(show.map((r) => r.eventId), ["jetzt"], "nur Erreichtes wird gezeigt");
  eq(drop.map((r) => r.eventId), ["jetzt"], "und genau das wird abgehakt");
}

{
  // Der PC war eine Woche aus: die Termine der ganzen Woche auf einmal wären
  // Lärm. Sie verschwinden trotzdem aus dem Plan, sonst kämen sie jede Runde
  // wieder hoch.
  const { show, drop } = selectDueReminders(
    [
      { eventId: "uralt", title: "A", body: "", fireAt: T - 7 * DAY },
      { eventId: "gestern-abend", title: "B", body: "", fireAt: T - DAY + 60_000 },
    ],
    T,
  );
  eq(show.map((r) => r.eventId), ["gestern-abend"], "älter als ein Tag wird nicht mehr nachgeholt");
  eq(drop.map((r) => r.eventId), ["uralt", "gestern-abend"], "aber alles Vergangene wird geräumt");
}

{
  const { show } = selectDueReminders(
    [
      { eventId: "b", title: "B", body: "", fireAt: T - 10 },
      { eventId: "a", title: "A", body: "", fireAt: T - 1000 },
      { eventId: "", title: "kaputt", body: "", fireAt: T - 5 },
      { eventId: "ohne-zeit", title: "C", body: "", fireAt: undefined },
    ],
    T,
  );
  eq(show.map((r) => r.eventId), ["a", "b"], "Reihenfolge nach Zeitpunkt, kaputte Einträge fliegen raus");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
