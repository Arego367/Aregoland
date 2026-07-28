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
//     `filterDropsPot`/`filterDropsByAge` — ein Auseinanderlaufen wäre still.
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
  filterDropsPot,
  getRestorePhase,
  groupForPot,
  isRestoreQuestionOpen,
  listRestoreOffers,
  noteRestoreOffer,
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
ok("Chats bleiben drin", !filterDropsPot(filter, "chat_message"));
ok("Kalender fällt raus", filterDropsPot(filter, "cal_event"));
ok("Tagebuch fällt raus", filterDropsPot(filter, "diary_entry"));
ok("Grundlagen bleiben IMMER drin", !filterDropsPot(filter, "account_device"));
ok("Verwalter-Anker bleibt drin", !filterDropsPot(filter, "guardian_anchor"));
ok(
  "ein dem Frischling unbekannter Topf fällt unter dieselbe Wahl wie „Sonstiges“",
  filterDropsPot(filter, "was_ganz_neues") === true,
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
  "danach fließt wieder alles (die Einmal-Wahl darf den laufenden Abgleich nicht kastrieren)",
  activeRestoreFilter() === null,
);
ok("die Verlaufs-Grenze bleibt aber bestehen", restoreHistoryFloor() !== null);

// ── 7) „Nichts zurückholen" ────────────────────────────────────────────────
beginRestoreChoice();
ok("neue Kopplung wirft alte Angebote weg", listRestoreOffers().length === 0);
saveRestoreChoice([], null, NOW);
const nothing = activeRestoreFilter();
ok("Chats fallen raus", filterDropsPot(nothing, "chat_message"));
ok("Kalender fällt raus", filterDropsPot(nothing, "cal_event"));
ok("Grundlagen kommen trotzdem", !filterDropsPot(nothing, "own_profile"));
ok("ohne Zeit-Wahl gibt es keine Alters-Grenze", nothing.minUpdatedAtMs === undefined);
ok(
  "ohne Chats wird auch kein Kanal-Verlauf nachgeholt (Grenze = jetzt)",
  restoreHistoryFloor() === new Date(NOW).toISOString(),
);

// ── 8) „Alles zurückholen" filtert nichts ──────────────────────────────────
beginRestoreChoice();
saveRestoreChoice(["people", "chats", "calendar", "tasks", "diary", "money", "cloud", "world", "other"], null, NOW);
const all = activeRestoreFilter();
ok("alles gewählt → nichts wird ausgelassen", !all.skipGroups || all.skipGroups.length === 0);
ok("… auch kein unbekannter Topf", !filterDropsPot(all, "was_ganz_neues"));
ok("… und keine Verlaufs-Grenze", restoreHistoryFloor() === null);

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Fehler.`);
process.exit(failed === 0 ? 0 : 1);
