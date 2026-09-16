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
//     `filterDropsEntry` — ein Auseinanderlaufen wäre still.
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
  filterDropsByAge,
  filterDropsEntry,
  filterDropsPot,
  getRestorePhase,
  groupForPot,
  isRestoreQuestionOpen,
  listRestoreOffers,
  noteRestoreOffer,
  noteRestoreRetrying,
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
// Ein Eintrag von gestern: innerhalb der 30 Tage, aber VOR der Wahl entstanden.
const BEFORE = NOW - 1 * DAY;
ok("Chats bleiben drin", !filterDropsEntry(filter, "chat_message", BEFORE));
ok("Kalender fällt raus", filterDropsEntry(filter, "cal_event", BEFORE));
ok("Tagebuch fällt raus", filterDropsEntry(filter, "diary_entry", BEFORE));
ok("Grundlagen bleiben IMMER drin", !filterDropsEntry(filter, "account_device", BEFORE));
ok("Verwalter-Anker bleibt drin", !filterDropsEntry(filter, "guardian_anchor", BEFORE));
ok("Kreise haben eine eigene Zeile und fallen mit ihr raus", groupForPot("group") === "circles" && filterDropsEntry(filter, "moment", BEFORE));
ok("Entsperr-Geheimnis und Geräte-Notizen gehören zu den Grundlagen", ["unlock_secret", "removed_device", "suspended_device"].every((p) => groupForPot(p) === "basics"));
ok(
  "ein dem Frischling unbekannter Topf fällt unter dieselbe Wahl wie das Auffangbecken",
  filterDropsEntry(filter, "was_ganz_neues", BEFORE) === true,
);
// 1708: Die Wahl spricht über das, was es beim Wählen gab — Neues kommt immer.
ok("die Wahl trägt ihren Zeitpunkt", filter.skipBeforeMs === NOW);
ok("ein Kalender-Eintrag, der NACH der Wahl geändert wurde, kommt an", !filterDropsEntry(filter, "cal_event", NOW + 1000));
ok("ein Eintrag ohne Zeitstempel in abgewählter Gruppe bleibt draußen", filterDropsEntry(filter, "cal_event", 0));
ok("mit Zeitpunkt entscheidet der Eintrag, nicht der ganze Topf", !filterDropsPot(filter, "cal_event"));
ok(
  "ohne Zeitpunkt (Anfrage eines Geräts auf altem Stand) fällt der ganze Topf",
  filterDropsPot({ skipGroups: filter.skipGroups }, "cal_event"),
);

// Zeit-Grenze
ok(
  "Chat von gestern kommt mit",
  !filterDropsByAge(filter, "chat_message", NOW - 1 * DAY),
);
ok(
  "Chat von vor 90 Tagen bleibt draußen",
  filterDropsByAge(filter, "chat_message", NOW - 90 * DAY),
);
ok(
  "Grundlagen kennen KEINE Zeit-Grenze (sonst stünde das Gerät ohne Identität da)",
  !filterDropsByAge(filter, "account_device", NOW - 900 * DAY),
);
ok(
  "Eintrag ohne brauchbaren Zeitstempel wird nicht weggeworfen",
  !filterDropsByAge(filter, "chat_message", 0),
);

// Verlaufs-Grenze für Haus-Kanäle (kommen nicht über den Geräte-Abgleich)
ok(
  "Verlaufs-Grenze steht auf dem gewählten Zeitpunkt",
  restoreHistoryFloor() === new Date(NOW - 30 * DAY).toISOString(),
);

// ── 6) Nach dem Durchgang: normaler Abgleich, kein Filter mehr ─────────────
completeRestore();
ok("Phase = done", getRestorePhase() === "done");
ok(
  "danach fragt der Transport wieder ohne Filter (die Einmal-Wahl darf den laufenden Abgleich nicht kastrieren)",
  requestRestoreFilter() === null,
);
// 1708: Die Wahl spricht über einen Zeitpunkt, nicht über die Geschwister, die
// beim Koppeln erreichbar waren. Ein später erstmals getroffenes Geschwister
// schickt seinen Voll-Stand — Abgewähltes von vor der Wahl bleibt draußen.
const afterDone = activeRestoreFilter();
ok("die Wahl gilt nach der Rückholung weiter", filterDropsEntry(afterDone, "cal_event", BEFORE));
ok("… Neues nach der Wahl kommt an", !filterDropsEntry(afterDone, "cal_event", NOW + 1000));
ok("… Gewähltes kommt an", !filterDropsEntry(afterDone, "chat_message", BEFORE));
ok("… und die Zeit-Grenze gilt weiter", filterDropsEntry(afterDone, "chat_message", NOW - 90 * DAY));
ok("die Verlaufs-Grenze bleibt aber bestehen", restoreHistoryFloor() !== null);

// ── 7) „Nichts zurückholen" ────────────────────────────────────────────────
beginRestoreChoice();
ok("neue Kopplung wirft alte Angebote weg", listRestoreOffers().length === 0);
saveRestoreChoice([], null, NOW);
const nothing = activeRestoreFilter();
ok("Chats fallen raus", filterDropsEntry(nothing, "chat_message", BEFORE));
ok("Kalender fällt raus", filterDropsEntry(nothing, "cal_event", BEFORE));
ok("Grundlagen kommen trotzdem", !filterDropsEntry(nothing, "own_profile", BEFORE));
ok("ohne Zeit-Wahl gibt es keine Alters-Grenze", nothing.minUpdatedAtMs === undefined);
ok(
  "ohne Chats wird auch kein Kanal-Verlauf nachgeholt (Grenze = jetzt)",
  restoreHistoryFloor() === new Date(NOW).toISOString(),
);

// ── 8) „Alles zurückholen" filtert nichts ──────────────────────────────────
beginRestoreChoice();
saveRestoreChoice(["people", "chats", "calendar", "tasks", "diary", "money", "cloud", "world", "circles", "other"], null, NOW);
const all = activeRestoreFilter();
ok("alles gewählt → nichts wird ausgelassen", !all.skipGroups || all.skipGroups.length === 0);
completeRestore();
ok("alles gewählt, Rückholung durch → nach der Rückholung gibt es gar keinen Filter", activeRestoreFilter() === null);
beginRestoreChoice();
saveRestoreChoice(["people", "chats", "calendar", "tasks", "diary", "money", "cloud", "world", "circles", "other"], null, NOW);
ok("… auch kein unbekannter Topf", !filterDropsEntry(all, "was_ganz_neues", BEFORE));
ok("… und keine Verlaufs-Grenze", restoreHistoryFloor() === null);

// ── 9) Eine Antwort ließ sich nicht ganz übernehmen (1708) ─────────────────
beginRestoreChoice();
saveRestoreChoice(["chats"], 30, NOW);
ok("erste Anfrage trägt die Abwahl zum Sender", requestRestoreFilter()?.skipGroups?.includes("calendar"));
noteRestoreRetrying();
ok("die Rückholung bleibt offen", getRestorePhase() === "chosen");
ok("die Wiederholung trägt die Abwahl NICHT mehr zum Sender", !requestRestoreFilter()?.skipGroups);
ok("… die Zeit-Grenze aber schon (sie hält nie Neues zurück)", requestRestoreFilter()?.minUpdatedAtMs === NOW - 30 * DAY);
ok("der Empfänger setzt die Wahl weiter durch", filterDropsEntry(activeRestoreFilter(), "cal_event", BEFORE));

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Fehler.`);
process.exit(failed === 0 ? 0 : 1);
