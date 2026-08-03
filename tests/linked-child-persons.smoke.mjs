// Ein Kind mit zwei Geräten ist EIN Kind (Aufgabe 941, Befund F).
//
// Aras' Befund: „Emmas zweites Gerät wird mir als drittes Kind angezeigt … die
// gleiche AL-ID teilen sogar." Ursache: `loadLinkedChildren()` liefert eine
// Zeile pro GERÄT. Wer daraus direkt eine Kinder-Liste zeichnet, macht aus einem
// Kind mit zwei Geräten zwei Kinder — beide mit derselben AL-ID, weil die AL-ID
// der Person gehört und der zweiten Zeile meist der Name fehlt.
//
// Geprüft wird `loadLinkedChildPersons()`, die Quelle jeder KINDER-Liste:
//   • Zwei Geräte desselben Kindes → EIN Eintrag, mit beiden Geräte-IDs.
//   • Der Name wird über die ganze Gruppe gesucht — trägt nur das ältere Gerät
//     einen echten Namen, gilt er trotzdem fürs Kind (statt der AL-ID).
//   • Keine zwei Einträge mit derselben AL-ID.
//   • FSK ist kontoweit: die höchste Stufe der Gruppe zählt.
//   • Geräte ohne `groupId` (Alt-Cache) bleiben eigenständig — kein Zusammen-
//     werfen fremder Kinder.
//
// Läuft als:  npx tsx tests/linked-child-persons.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { loadLinkedChildPersons } = await import("../src/app/lib/guardian-children.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const EMMA_1 = "emma1111emma1111emma1111"; // ältestes Gerät = Gruppen-Kennung
const EMMA_2 = "emma2222emma2222emma2222"; // Zweitgerät, frisch gekoppelt
const LEON = "leon0000leon0000leon0000";

// Genau der gemeldete Stand: Emmas Zweitgerät hat noch keinen Namen, nur die
// AL-ID der Person — dieselbe wie beim Erstgerät.
store.set("aregoland_linked_children", JSON.stringify([
  { childId: EMMA_1, displayName: "Emma Wilkat", firstName: "Emma", lastName: "Wilkat", alId: "AL-64", fsk_stufe: 6, groupId: EMMA_1 },
  { childId: EMMA_2, displayName: "AL-64", alId: "AL-64", fsk_stufe: 12, groupId: EMMA_1 },
  { childId: LEON, displayName: "Leon", firstName: "Leon", alId: "AL-77", fsk_stufe: 6, groupId: LEON },
]));

const persons = loadLinkedChildPersons();

ok(persons.length === 2, `zwei Kinder, nicht drei (bekommen: ${persons.length})`);

const alIds = persons.map((p) => p.alId);
ok(new Set(alIds).size === alIds.length, "keine zwei Einträge mit derselben AL-ID");

const emma = persons.find((p) => p.groupId === EMMA_1);
ok(!!emma, "Emma ist als ein Kind da");
ok(emma.displayName === "Emma Wilkat",
   `der Name des Erstgeräts gilt fürs Kind, nicht die AL-ID des Zweitgeräts (bekommen: ${emma.displayName})`);
ok(emma.childId === EMMA_1, "Repräsentant ist das älteste Gerät (die Gruppen-Kennung)");
ok(emma.deviceIds.length === 2 && emma.deviceIds.includes(EMMA_2),
   "beide Geräte hängen am Eintrag — die Geräte-Karte findet sie weiterhin");
ok(emma.deviceIds[0] === EMMA_1, "das Repräsentanten-Gerät steht vorn");
ok(emma.fsk_stufe === 12, "FSK ist kontoweit — die höchste Stufe der Gruppe zählt");

const leon = persons.find((p) => p.groupId === LEON);
ok(!!leon && leon.deviceIds.length === 1, "ein Kind mit einem Gerät bleibt unverändert");

// Reihenfolge im Speicher darf nichts ändern: steht das namenlose Zweitgerät
// zuerst, muss der Name trotzdem gefunden werden.
store.set("aregoland_linked_children", JSON.stringify([
  { childId: EMMA_2, displayName: "AL-64", alId: "AL-64", fsk_stufe: 6, groupId: EMMA_1 },
  { childId: EMMA_1, displayName: "Emma Wilkat", firstName: "Emma", lastName: "Wilkat", alId: "AL-64", fsk_stufe: 6, groupId: EMMA_1 },
]));
const flipped = loadLinkedChildPersons();
ok(flipped.length === 1, "auch andersherum sortiert: ein Kind");
ok(flipped[0].displayName === "Emma Wilkat", "der echte Name gewinnt, egal in welcher Reihenfolge die Geräte stehen");
ok(flipped[0].firstName === "Emma", "Vorname wird aus der Gruppe mitgenommen");

// Alt-Cache ohne groupId: jedes Gerät ist seine eigene Gruppe. Zwei FREMDE
// Kinder dürfen dabei niemals zusammenfallen.
store.set("aregoland_linked_children", JSON.stringify([
  { childId: EMMA_1, displayName: "Emma", alId: "AL-64" },
  { childId: LEON, displayName: "Leon", alId: "AL-77" },
]));
const legacy = loadLinkedChildPersons();
ok(legacy.length === 2, "ohne Gruppen-Kennung bleibt jedes Gerät eigenständig — nichts wird zusammengeworfen");

// Gar kein Name, nur AL-ID → die AL-ID ist der Anzeige-Name (die Person hat eine,
// das Gerät nicht). Die rohe Geräte-ID darf NICHT erscheinen.
store.set("aregoland_linked_children", JSON.stringify([
  { childId: EMMA_1, displayName: EMMA_1, alId: "AL-64", groupId: EMMA_1 },
  { childId: EMMA_2, displayName: EMMA_2, alId: "AL-64", groupId: EMMA_1 },
]));
const nameless = loadLinkedChildPersons();
ok(nameless.length === 1, "namenlos, aber immer noch ein Kind");
ok(nameless[0].displayName === "AL-64", "ohne Namen zeigt der Eintrag die AL-ID, nicht die Geräte-ID");

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nAlle Prüfungen „ein Kind, mehrere Geräte“ grün.");
