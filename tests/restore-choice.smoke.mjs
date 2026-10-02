// Aufgabe 869 — Neuverbinden-Abfrage: „was willst du zurückholen?"
//
// Drei Dinge stehen hier auf dem Spiel:
//
//  1) SOLANGE DIE FRAGE OFFEN IST, DARF NICHTS FLIESSEN. Genau das war der
//     Ausgangspunkt: der Erst-Abgleich lief stumm durch. Fällt die Sperre
//     (`isRestoreQuestionOpen`) weg, merkt es niemand — die App sieht danach
//     normal aus, sie hat nur ungefragt alles geholt.
//
//  2) DIE WAHL MUSS AUCH GEGEN EIN GESCHWISTER AUF ALTEM STAND GELTEN. Das
//     kennt das Filter-Feld nicht und schickt den vollen Bestand; darum filtert
//     der Empfänger mit DERSELBEN Regel noch einmal. Beide Seiten benutzen
//     `filterDropsEntry` — ein Auseinanderlaufen wäre still. Gefragt wird dabei
//     nie ein Feld des Topfs, sondern der Änderungs-Zeitpunkt, den der Abgleich
//     führt (1708z).
//
//  3) DIE GRUNDLAGEN MÜSSEN DURCH. Profil, Geräte-Liste, Verwalter-Anker,
//     Kinderschutz: fielen die unter die Zeit-Grenze, stünde das frische Gerät
//     ohne Identität da — ein Fehler, der sich als „ist halt leer" tarnt.
//
// Rein rechnende Funktionen; localStorage wird geschummelt (kein Browser).
//
// Lauf:  npx tsx tests/restore-choice.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };

const {
  activeRestoreFilter,
  beginRestoreChoice,
  completeRestore,
  answerEndsFetch,
  filterDropsEntry,
  heldBackGroupIds,
  heldBackRows,
  restorePeriodInForce,
  widenRestoreChoice,
  getRestorePhase,
  groupForPot,
  isRestoreQuestionOpen,
  listRestoreOffers,
  noteRestoreOffer,
  requestRestoreFilter,
  restoreHistoryFloor,
  saveRestoreChoice,
  summarizeOffers,
} = await import("../src/app/lib/restore-choice.ts");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-07-01T12:00:00.000Z");

// ── 1) Ein normales Gerät wird nie gefragt und nie gefiltert ────────────────
ok("frisches Konto ohne Kopplung → keine Frage", !isRestoreQuestionOpen());
ok("… und kein Filter", activeRestoreFilter() === null);
ok("… und keine Verlaufs-Grenze", restoreHistoryFloor() === null);

// ── 2) Töpfe finden ihre Gruppe (auch unbekannte) ──────────────────────────
ok("chat_message → chats", groupForPot("chat_message") === "chats");
ok("cal_event → calendar (Präfix)", groupForPot("cal_event") === "calendar");
ok("cloudidx_file → cloud (Präfix)", groupForPot("cloudidx_file") === "cloud");
ok("account_device → basics", groupForPot("account_device") === "basics");
ok("setting_weather_locations → basics (Präfix)", groupForPot("setting_weather_locations") === "basics");
ok("völlig unbekannter Topf → other", groupForPot("was_ganz_neues") === "other");

// ── 3) Kopplung: Frage offen, Abgleich hält an ─────────────────────────────
beginRestoreChoice();
ok("nach dem Koppeln steht die Frage", isRestoreQuestionOpen());
ok("Phase = pending", getRestorePhase() === "pending");
ok("solange die Frage offen ist, gibt es KEINEN Filter (es fließt gar nichts)", activeRestoreFilter() === null);

// ── 4) Angebote der Geschwister — Mengen, keine Inhalte ────────────────────
noteRestoreOffer({
  deviceId: "handy-1",
  deviceName: "Altes Handy",
  at: NOW,
  pots: {
    chat_message: { n: 1200, bytes: 400_000, oldest: "2024-01-01T00:00:00.000Z" },
    cal_event: { n: 40, bytes: 8_000 },
    account_device: { n: 2, bytes: 900 },
  },
});
noteRestoreOffer({
  deviceId: "laptop-1",
  deviceName: "Laptop",
  at: NOW,
  pots: { chat_message: { n: 800, bytes: 250_000 }, diary_entry: { n: 5, bytes: 500 } },
});
noteRestoreOffer({
  deviceId: "laptop-1",
  deviceName: "Laptop",
  at: NOW + 1000,
  pots: { chat_message: { n: 900, bytes: 260_000 }, diary_entry: { n: 5, bytes: 500 } },
});
ok("je Gerät zählt das jüngste Angebot (kein Stapeln)", listRestoreOffers().length === 2);

const sum = Object.fromEntries(summarizeOffers(listRestoreOffers()).map((s) => [s.id, s]));
ok(
  "Chats: die realistische Obergrenze, nicht die Summe zweier Spiegel",
  sum.chats.items === 1200,
);
ok("Chats: beide Geräte werden genannt", sum.chats.devices.length === 2);
ok("Kalender kommt vom alten Handy", sum.calendar.items === 40 && sum.calendar.devices[0] === "Altes Handy");
ok("Tagebuch kommt vom Laptop", sum.diary.items === 5);
ok("ältester Chat-Eintrag wird durchgereicht", sum.chats.oldest === "2024-01-01T00:00:00.000Z");
ok("Geld ohne Angebot bleibt bei 0", sum.money.items === 0);

// ── 5) Die Wahl: nur Chats, nur 30 Tage ────────────────────────────────────
saveRestoreChoice(["chats"], 30, NOW);
ok("Phase = chosen", getRestorePhase() === "chosen");
ok("Frage ist beantwortet", !isRestoreQuestionOpen());

const filter = activeRestoreFilter();
ok("jetzt gibt es einen Filter", !!filter);
// Ein Eintrag, zuletzt geändert gestern: innerhalb der 30 Tage, aber VOR der Wahl.
const BEFORE = NOW - 1 * DAY;
const drops = (f, pot, at, kind = "full") => filterDropsEntry(f, pot, at, kind);
ok("Chats bleiben drin", !drops(filter, "chat_message", BEFORE));
ok("Kalender fällt raus", drops(filter, "cal_event", BEFORE));
ok("Tagebuch fällt raus", drops(filter, "diary_entry", BEFORE));
ok("Grundlagen bleiben IMMER drin", !drops(filter, "account_device", BEFORE));
ok("Verwalter-Anker bleibt drin", !drops(filter, "guardian_anchor", BEFORE));
ok("Kreise haben eine eigene Zeile und fallen mit ihr raus", groupForPot("group") === "circles" && drops(filter, "moment", BEFORE));
ok("Entsperr-Geheimnis und Geräte-Notizen gehören zu den Grundlagen", ["unlock_secret", "removed_device", "suspended_device"].every((p) => groupForPot(p) === "basics"));
ok("die Verwalter-Liste eines Kindes (family_round) gehört zu den Grundlagen, nicht zu „Menschen“", groupForPot("family_round") === "basics");
ok("… und kommt darum auch mit „Menschen“ abgewählt", !drops(filter, "family_round", BEFORE));
ok(
  "ein dem Frischling unbekannter Topf fällt unter dieselbe Wahl wie das Auffangbecken",
  drops(filter, "was_ganz_neues", BEFORE) === true,
);
// Die Wahl spricht über das, was es beim Wählen gab — Neues kommt immer.
ok("die Wahl trägt ihren Zeitpunkt", filter.untickedBeforeMs === NOW);
ok("… unter Feld-Namen, die ein Gerät auf altem Stand nicht kennt", !("skipGroups" in filter) && !("minUpdatedAtMs" in filter));
ok("ein Kalender-Eintrag, der NACH der Wahl geändert wurde, kommt an", !drops(filter, "cal_event", NOW + 1000));
// 1708w: ohne Zeitpunkt nichts wegwerfen — auf keinem der drei Wege.
for (const kind of ["full", "delta", "change"]) {
  ok(`ohne Änderungs-Zeitpunkt wird nichts ausgelassen (${kind})`, !drops(filter, "cal_event", undefined, kind) && !drops(filter, "chat_message", undefined, kind));
}
ok("die Abwahl gilt auch für ein Delta", drops(filter, "cal_event", BEFORE, "delta"));
ok("… und für eine Einzel-Änderung", drops(filter, "cal_event", BEFORE, "change"));

// Zeitraum: begrenzt, was geholt wird — nicht, was durchkommt (1708z).
ok("Chat, zuletzt gestern geändert, kommt im Voll-Stand mit", !drops(filter, "chat_message", NOW - 1 * DAY));
ok("Chat, zuletzt vor 90 Tagen geändert, bleibt aus dem Voll-Stand draußen", drops(filter, "chat_message", NOW - 90 * DAY));
ok("… aber nicht aus einem Delta", !drops(filter, "chat_message", NOW - 90 * DAY, "delta"));
ok("… und nicht aus einer Einzel-Änderung", !drops(filter, "chat_message", NOW - 90 * DAY, "change"));
ok(
  "Grundlagen kennen KEINE Zeit-Grenze (sonst stünde das Gerät ohne Identität da)",
  !drops(filter, "account_device", NOW - 900 * DAY),
);

// Verlaufs-Grenze für Haus-Kanäle (kommen nicht über den Geräte-Abgleich)
ok(
  "Verlaufs-Grenze steht auf dem gewählten Zeitpunkt",
  restoreHistoryFloor() === new Date(NOW - 30 * DAY).toISOString(),
);
ok("die Anfrage trägt die Wahl zum Sender, solange die Rückholung läuft", requestRestoreFilter()?.unticked?.includes("calendar"));

// ── 6) Nach dem Durchgang: normaler Abgleich, kein Filter mehr ─────────────
completeRestore();
ok("Phase = done", getRestorePhase() === "done");
ok(
  "danach fragt der Transport wieder ohne Filter (die Einmal-Wahl darf den laufenden Abgleich nicht kastrieren)",
  requestRestoreFilter() === null,
);
// Die Wahl spricht über einen Zeitpunkt, nicht über die Geschwister, die beim
// Koppeln erreichbar waren. Ein später erstmals getroffenes Geschwister schickt
// seinen Voll-Stand — Abgewähltes von vor der Wahl bleibt draußen.
const afterDone = activeRestoreFilter();
ok("die Wahl gilt nach der Rückholung weiter", drops(afterDone, "cal_event", BEFORE));
ok("… Neues nach der Wahl kommt an", !drops(afterDone, "cal_event", NOW + 1000));
ok("… Gewähltes kommt an", !drops(afterDone, "chat_message", BEFORE));
ok("… und der Zeitraum gilt für jeden Voll-Stand weiter", drops(afterDone, "chat_message", NOW - 90 * DAY));
ok("die Verlaufs-Grenze bleibt aber bestehen", restoreHistoryFloor() !== null);

// ── 7) „Nichts zurückholen" ────────────────────────────────────────────────
beginRestoreChoice();
ok("neue Kopplung wirft alte Angebote weg", listRestoreOffers().length === 0);
saveRestoreChoice([], null, NOW);
const nothing = activeRestoreFilter();
ok("Chats fallen raus", drops(nothing, "chat_message", BEFORE));
ok("Kalender fällt raus", drops(nothing, "cal_event", BEFORE));
ok("Grundlagen kommen trotzdem", !drops(nothing, "own_profile", BEFORE));
ok("ohne Zeit-Wahl gibt es keine Alters-Grenze", nothing.minChangedAtMs === undefined);
ok(
  "ohne Chats wird auch kein Kanal-Verlauf nachgeholt (Grenze = jetzt)",
  restoreHistoryFloor() === new Date(NOW).toISOString(),
);

// ── 8) „Alles zurückholen" filtert nichts ──────────────────────────────────
beginRestoreChoice();
saveRestoreChoice(["people", "chats", "calendar", "tasks", "diary", "money", "cloud", "world", "circles", "other"], null, NOW);
ok("alles gewählt → es gibt gar keinen Filter", activeRestoreFilter() === null);
ok("… auch kein unbekannter Topf fällt raus", !drops(activeRestoreFilter(), "was_ganz_neues", BEFORE));
ok("… und keine Verlaufs-Grenze", restoreHistoryFloor() === null);

// ── 9) Der Weg zurück (2757, 0.1.72) ──────────────────────────────────────
// Die Wahl hat einen Ort, solange sie etwas festhält; von dort führt dieselbe
// Frage ein zweites Mal zum Holen. Auf dem Spiel: dass der Ort genau das sagt,
// was der Empfänger festhält — und dass der Rückweg nie etwas ENGER macht.
beginRestoreChoice();
ok("offene Frage → kein Ort", heldBackRows().length === 0);
saveRestoreChoice(["people", "chats", "calendar", "tasks", "money", "cloud", "world", "other"], 30, NOW);
const place = heldBackRows();
const rowOf = (id) => place.find((r) => r.id === id);
ok("abgewählte Zeile steht ganz", rowOf("diary")?.state === "whole" && rowOf("circles")?.state === "whole");
ok("gewählte Zeile mit Zeitraum steht ab einem Alter", rowOf("calendar")?.state === "older" && rowOf("calendar")?.days === 30);
ok("die Grundlagen stehen nie da", !rowOf("basics"));
ok("der geltende Zeitraum ist 30", restorePeriodInForce() === 30);

const LATER = NOW + 5 * DAY;
ok("Holen ohne Speicher-Fehler geht durch", widenRestoreChoice(["diary"], 90, LATER));
ok("… Phase zurück auf chosen (der nächste Stand kommt gefiltert)", getRestorePhase() === "chosen");
const widened = activeRestoreFilter();
ok("… das Tagebuch kommt jetzt", !drops(widened, "diary_entry", LATER - 60 * DAY));
ok("… aber nicht weiter zurück als gewählt", drops(widened, "diary_entry", LATER - 100 * DAY));
ok("… die Kreise bleiben draußen", drops(widened, "moment", BEFORE));
ok("… der Kalender behält seine 30 Tage", drops(widened, "cal_event", NOW - 40 * DAY));
ok("… die Zeile sagt „wird geholt“", heldBackRows().find((r) => r.id === "diary")?.state === "fetching");
const wire = requestRestoreFilter();
ok(
  "ein Sender auf altem Stand bekommt die weiteste Grenze, nie eine engere",
  wire.minChangedAtMs === LATER - 90 * DAY && !drops({ ...wire, minChangedAtByGroup: undefined }, "diary_entry", LATER - 60 * DAY),
);
ok("die Anfrage trägt den Stempel des Holens (2780)", typeof wire.ask === "string" && !activeRestoreFilter().ask);
ok("… nur die gefragte Antwort beendet das Holen", answerEndsFetch(wire.ask, false) && !answerEndsFetch(null, true) && !answerEndsFetch("anderes", true));
ok("… ein Sender auf altem Stand: nur mit einem Voll-Stand", answerEndsFetch(undefined, true) && !answerEndsFetch(undefined, false));
completeRestore();
ok("… danach ohne Holen endet jede Antwort", answerEndsFetch(null, false));
ok("angekommen → die Zeile steht mit ihrem neuen Alter", heldBackRows().find((r) => r.id === "diary")?.state === "older");

ok("nie enger: 7 Tage ändern am Kalender nichts", widenRestoreChoice(["calendar"], 7, LATER));
ok("… der Kalender holt weiter 30 Tage", !drops(activeRestoreFilter(), "cal_event", NOW - 20 * DAY));
completeRestore();

widenRestoreChoice(["circles", "diary", "calendar", "people", "chats", "tasks", "money", "cloud", "world", "other"], null, LATER);
ok("alles geholt → die Zeilen sind unterwegs", heldBackRows().every((r) => r.state === "fetching"));
ok("… und der Rückweg hat keine Zeile mehr", heldBackGroupIds().length === 0);
ok("… die Kanal-Grenze fällt mit den Chats", restoreHistoryFloor() === null);
ok("… nichts mehr festgehalten, die Anfrage trägt trotzdem den Stempel", (() => {
  const w = requestRestoreFilter();
  return typeof w?.ask === "string" && activeRestoreFilter() === null;
})());
completeRestore();
ok("angekommen → der Ort ist weg", heldBackRows().length === 0);
ok("… und der Empfänger hält nichts mehr fest", activeRestoreFilter() === null);

beginRestoreChoice();
saveRestoreChoice(["people"], null, NOW);
ok("„Alles“ in Kraft → keine Stufe außer Alles", restorePeriodInForce() === null);
ok("eine Kopplung von vorn wirft das Holen weg", (() => { widenRestoreChoice(["chats"], null, LATER); beginRestoreChoice(); return heldBackRows().length === 0; })());

// 2786f: no floor is the widest — widening the chats must not create one.
beginRestoreChoice();
saveRestoreChoice(["people", "calendar"], 30, NOW);
ok("(2786f) stage: chats unticked set a floor", restoreHistoryFloor() !== null);
localStorage.removeItem("aregoland_restore_floor");
ok("(2786f) stage: the floor is gone", restoreHistoryFloor() === null);
widenRestoreChoice(["chats"], 30, LATER);
ok("(2786f) widening the chats with 30 days keeps „no floor“ — it does not narrow to 30 days", restoreHistoryFloor() === null);
completeRestore();
beginRestoreChoice();
saveRestoreChoice(["people", "calendar"], 30, NOW);
widenRestoreChoice(["chats"], 30, LATER);
ok("(2786f) counter-check: from „ab jetzt“ the floor widens to 30 days back",
   restoreHistoryFloor() === new Date(LATER - 30 * DAY).toISOString());
completeRestore();

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Fehler.`);
process.exit(failed === 0 ? 0 : 1);
