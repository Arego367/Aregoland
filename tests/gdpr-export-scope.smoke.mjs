// Deckblatt 1726 — Die Auskunft muss halten, was die Sicherung führt.
//
// WAS HIER GEPRÜFT WIRD: dass JEDER localStorage-Schlüssel aus
// `CATEGORY_SOURCES` (src/app/lib/cloud-backup-engine.ts) in der DSGVO-Auskunft
// entweder DRIN ist (`EXPORT_KEYS`, src/app/lib/gdpr-export.ts) oder mit Grund
// DRAUSSEN (`GDPR_EXPORT_OMISSIONS`, `scope: "key"`). Wer einen Schlüssel zur
// Sicherung hinzufügt und den Export vergisst, wird rot statt still (S12 —
// unmöglich machen statt verbieten).
//
// WARUM ES IHN BRAUCHT. Die App führte ZWEI Listen, die beide „die Daten dieses
// Menschen" meinen, und niemand hielt sie gegeneinander: gemessen standen 28
// Schlüssel in der Sicherung und nicht in der Auskunft — Tagebuch, Aufgaben,
// Momente, Taschengeld, Welt-Listen, sechs von sieben Kalender-Schlüsseln und
// der ganze Wolke-Index. Zwölf davon hat der Prüfer als echten Inhalt angelegt
// und im Archiv nicht wiedergefunden (1714m). Nichts davon war je rot geworden.
// Ein einmaliges Nachtragen hielte nicht — genau so sind die Listen ja
// auseinandergelaufen. Vorbild ist die Server-Hälfte, die diese Bauform seit
// 1550b hat (`signaling-server/account-export-scope-guard.mjs`).
//
// MENGE, damit die Zahl oben nachrechenbar bleibt: gezählt werden die
// verschiedenen localStorage-SCHLÜSSEL in den `keys`-Listen von
// CATEGORY_SOURCES (zur Laufzeit, nicht am Quelltext) — Präfixe zählen getrennt,
// die beiden Medien-Kategorien tragen gar keine Schlüssel. Gegen origin/main vor
// dieser Aufgabe: 53 Schlüssel + 1 Präfix in der Sicherung, 30 + derselbe Präfix
// in der Auskunft, 28 nur in der Sicherung. Das Deckblatt nennt 57/31/30; wie
// dort gezählt wurde, steht nicht dabei und ist hier nicht nachgestellt — die
// Zahlen oben gelten für die eben benannte Menge, nicht gegen jene.
//
// VORBEDINGUNG STATT LEER-GRÜN: eine Abwesenheits-Prüfung ist trivial wahr,
// wenn beide Listen leer sind — und ein kaputter Import lieferte genau das.
// Darum steht vor jedem Urteil ein Anker, der sagt, dass wirklich gemessen wurde.
//
// VERLÄSSLICHKEIT — gemessen gegen faf777a9, je 5 Läufe, jeder Mutant vor dem
// Ablesen als im Baum stehend belegt. Je Halt ein eigener Mutant, und jeder
// stirbt an einem ANDEREN — ein Mutant, der am ersten Halt stirbt, sagt über die
// Halte dahinter nichts:
//   heiler Baum (davor und danach gemessen)          -> je 0/5 rot.
//   `aregoland_diary_entries` aus EXPORT_KEYS        -> 5/5 rot, allein am
//     Kern-Halt, mit dem Namen im Klartext ("53 geprüft, 1 offen").
//   erfundener Schlüssel in CATEGORY_SOURCES         -> 5/5 rot, ebenda
//     ("54 geprüft, 1 offen") — die Gegenrichtung.
//   `scope: "key"`-Ausschluss auf einen Schlüssel, den die
//     Sicherung gar nicht führt                      -> 5/5 rot, ALLEIN am Halt
//     „kein Ausschluss ins Leere". Der Kern-Halt merkt davon nichts: ein
//     Phantom-Ausschluss weitet die erlaubte Lücke lautlos.
//   Grund eines Ausschlusses auf "zu kurz" gesetzt   -> 5/5 rot, allein am Halt
//     „Satz für Menschen".
//   Feld-Ausschluss ohne `keepFields` (auf einen Schlüssel
//     ohne Geheimnis, damit nur DIESER Halt greift)  -> 5/5 rot, allein am Halt
//     „nennt, was bleibt".
//   Entkernung in `sanitizeExport` ausgebaut         -> 5/5 rot, allein am Halt
//     „der lebende Cloud-Zugang steht nicht im Export".
//   Präfix `aregoland_msg_` aus EXPORT_KEYS          -> 5/5 rot, allein am
//     Präfix-Halt.
//   ALLE `keys`-Listen in CATEGORY_SOURCES geleert   -> 5/5 rot AN DER
//     VORBEDINGUNG, und der Kern-Halt daneben ist GRÜN ("0 geprüft, 0 offen").
//     Genau dafür steht sie da: ohne sie wäre dieser Stand still bestanden.
//
// Und einer, der GRÜN bleiben muss: die Kategorie `wolke` in `cloud` umbenannt
// (in EXPORT_KEYS und GDPR_KEY_MAP) -> 0/5 rot. Der Lauf hängt an den
// SCHLÜSSELN, nicht an Kategorie-Namen; ein Umbenennen darf ihn nie rot machen.
//
// Lauf:  npx tsx tests/gdpr-export-scope.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz (wie tests/gdpr-export.smoke.mjs) ────────────────────────
function makeLocalStorage() {
  return new Proxy({}, {
    get(t, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => { t[key] = String(v); };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      if (k === "length") return Object.keys(t).length;
      return t[k];
    },
  });
}
globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = { open: () => ({}) };
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
const loc = { protocol: "https:", host: "localhost", hostname: "localhost", origin: "https://localhost", href: "https://localhost/" };
globalThis.window = { location: loc, addEventListener: () => {}, removeEventListener: () => {}, navigator: globalThis.navigator };
globalThis.location = loc;

const {
  gdprExportedKeys, gdprExportedPrefixes, GDPR_EXPORT_OMISSIONS, collectGdprExport,
} = await import("../src/app/lib/gdpr-export.ts");
const { CATEGORY_SOURCES } = await import("../src/app/lib/cloud-backup-engine.ts");

const gesichert = new Set(Object.values(CATEGORY_SOURCES).flatMap((c) => c.keys ?? []));
const gesichertePraefixe = new Set(Object.values(CATEGORY_SOURCES).flatMap((c) => c.prefixes ?? []));
const inAuskunft = new Set(gdprExportedKeys());
const auskunftsPraefixe = gdprExportedPrefixes();
const ganzDraussen = new Map(
  GDPR_EXPORT_OMISSIONS.filter((o) => o.scope === "key").map((o) => [o.key, o]),
);

// ── Vorbedingung: es wurde überhaupt gemessen ───────────────────────────────
// Ohne die drei Zeilen sind alle Halte darunter trivial wahr, sobald ein Import
// scheitert oder eine Liste leerläuft — und still grün ist der teuerste Ausgang.
ok(`Vorbedingung: die Sicherung führt Schlüssel (${gesichert.size})`, gesichert.size >= 40);
ok(`Vorbedingung: die Auskunft führt Schlüssel (${inAuskunft.size})`, inAuskunft.size >= 40);
ok(`Vorbedingung: die Sicherung führt Präfixe (${gesichertePraefixe.size})`, gesichertePraefixe.size >= 1);

// ── Der Kern-Halt ───────────────────────────────────────────────────────────
const offen = [...gesichert].filter((k) => !inAuskunft.has(k) && !ganzDraussen.has(k)).sort();
ok(`Jeder gesicherte Schlüssel ist eingeordnet (${gesichert.size} geprüft, ${offen.length} offen)`,
  offen.length === 0);
if (offen.length) {
  console.log("");
  console.log(`  ${offen.length} Schlüssel stehen in CATEGORY_SOURCES (cloud-backup-engine.ts),`);
  console.log("  aber weder in EXPORT_KEYS noch in GDPR_EXPORT_OMISSIONS (gdpr-export.ts):");
  for (const k of offen) console.log(`    ${k}`);
  console.log("");
  console.log("  Zwei Eintragsformen, beide in gdpr-export.ts:");
  console.log("");
  console.log("    a) Er gehört in die Auskunft — in die passende EXPORT_KEYS-Kategorie:");
  console.log(`       { category: '<kategorie>', keys: [..., '${offen[0]}'] },`);
  console.log("       Dann in GDPR_KEY_MAP entscheiden, ob er auch zurückkommt");
  console.log("       (sonst wird tests/gdpr-export.smoke.mjs rot).");
  console.log("");
  console.log("    b) Er bleibt draußen — dann mit Grund in GDPR_EXPORT_OMISSIONS:");
  console.log(`       { key: '${offen[0]}', scope: 'key',`);
  console.log("         reason: '<ein Satz für Menschen: was fehlt und warum>' },");
  console.log("");
}

// ── Der Präfix-Halt ─────────────────────────────────────────────────────────
// Ein Präfix sammelt eine ganze Familie ein (`aregoland_msg_<raum>`). Fiele er
// aus der Auskunft, fehlten ALLE Verläufe auf einmal — und kein Schlüssel-Name
// oben würde das melden, weil keiner davon fest in einer Liste steht.
const praefixOffen = [...gesichertePraefixe].filter((p) => !auskunftsPraefixe.includes(p)).sort();
ok(`Jedes gesicherte Präfix ist in der Auskunft (${gesichertePraefixe.size} geprüft)`,
  praefixOffen.length === 0);
if (praefixOffen.length) console.log(`    fehlt: ${praefixOffen.join(", ")}`);

// ── Die Ausschlüsse selbst ──────────────────────────────────────────────────
// Ein Ausschluss ins Leere weitet die erlaubte Lücke, ohne dass der Kern-Halt
// darüber etwas merkt: er zählt einen Schlüssel als beantwortet, den niemand
// führt — und deckt damit beim nächsten Umbenennen einen echten mit ab.
const phantome = [...ganzDraussen.keys()].filter((k) => !gesichert.has(k)).sort();
ok("Kein Ausschluss ins Leere (jeder benennt einen wirklich gesicherten Schlüssel)",
  phantome.length === 0);
if (phantome.length) console.log(`    kennt die Sicherung nicht: ${phantome.join(", ")}`);

ok("Jeder Ausschluss trägt einen Satz für Menschen",
  GDPR_EXPORT_OMISSIONS.every((o) => typeof o.reason === "string" && o.reason.length > 60));

// Ein Feld-Ausschluss behauptet „der Schlüssel ist drin, nur entkernt". Beides
// muss stimmen, sonst steht im Archiv ein Satz über etwas, das gar nicht drin ist.
const feldAusschluesse = GDPR_EXPORT_OMISSIONS.filter((o) => o.scope === "field");
ok("Ein Feld-Ausschluss nennt einen Schlüssel, der wirklich exportiert wird",
  feldAusschluesse.every((o) => inAuskunft.has(o.key)));
ok("Ein Feld-Ausschluss nennt, was bleibt (keepFields)",
  feldAusschluesse.length > 0 && feldAusschluesse.every((o) => Array.isArray(o.keepFields) && o.keepFields.length > 0));

// ── Die Entkernung beißt wirklich ───────────────────────────────────────────
// Ohne diesen Halt wäre die Liste oben nur eine Behauptung: sie stünde da,
// läse sich gut, und der lebende OAuth-Zugang läge trotzdem im Archiv.
localStorage.setItem("aregoland_cloud_index_providers", JSON.stringify([{
  id: "pkce-1", provider: "google-drive", label: "Meine Ablage", updatedAt: "2026-09-06T00:00:00.000Z",
  config: { refresh_token: "GEHEIM-REFRESH-1", access_token: "GEHEIM-ACCESS-1", expires_at: 1 },
}]));
const daten = collectGdprExport();
const roh = JSON.stringify(daten);
ok("Der lebende Cloud-Zugang steht nicht im Export",
  !roh.includes("GEHEIM-REFRESH-1") && !roh.includes("GEHEIM-ACCESS-1"));
// Gegenrichtung: die Entkernung darf nicht zu breit sein, sonst erfährt der
// Mensch gar nicht mehr, WELCHE Cloud-Konten er angebunden hat.
ok("Das Anbieter-Konto selbst steht sehr wohl drin",
  roh.includes("Meine Ablage") && roh.includes("google-drive"));

// ── Der Ausschluss steht im Archiv, nicht nur im Quelltext ──────────────────
ok("Die Auslassung wird benannt, sobald sie zutrifft",
  (daten.omissions ?? []).some((o) => o.key === "aregoland_cloud_index_providers"));
// Und nur dann: wer nie ein Cloud-Konto angebunden hat, soll nicht lesen, dass
// dessen Zugangsdaten fehlen.
localStorage.removeItem("aregoland_cloud_index_providers");
const ohne = collectGdprExport();
ok("Ohne Cloud-Konto wird sie nicht benannt",
  !(ohne.omissions ?? []).some((o) => o.key === "aregoland_cloud_index_providers"));

console.log(failed === 0 ? "\nOK" : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
