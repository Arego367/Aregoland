// Deckblatt 1726 — Die Auskunft muss halten, was die Sicherung führt.
//
// WAS HIER GEPRÜFT WIRD: dass JEDER localStorage-Schlüssel, den dieses Gerät
// sichert, in der DSGVO-Auskunft entweder DRIN ist (`EXPORT_KEYS`,
// src/app/lib/gdpr-export.ts) oder mit Grund DRAUSSEN
// (`GDPR_EXPORT_OMISSIONS`, `scope: "key"`). Wer einen Schlüssel zur Sicherung
// hinzufügt und den Export vergisst, wird rot statt still (S12 — unmöglich
// machen statt verbieten).
//
// 1726n: Der EUDI-Anker steht seither auf der ANDEREN Seite dieser Wahl — mit
// Grund in GDPR_EXPORT_OMISSIONS statt in EXPORT_KEYS (Aras, 1142: „Das mit EUDI
// hat da nichts verloren."). Für diesen Lauf ändert das nichts an der Frage,
// sondern nur an der Antwort, und genau darauf ist er gebaut: er verlangt eine
// Einordnung, er schreibt keine vor. Er wird trotzdem rot, wenn der Ausschluss
// verschwindet — das ist der Mutant unten, und ohne ihn wäre der zweite Zweig
// eine Tür, die man aufmachen kann, ohne dass es jemand merkt.
//
// „WAS DIESES GERÄT SICHERT" IST EINE VEREINIGUNG, und das ist die Lehre aus
// 1726f. Der Lauf fragte zuerst nur `CATEGORY_SOURCES`. Die Sicherung legt aber
// zusätzlich `ACCOUNT_KEYS` ab, mit `always: true`, also bei JEDEM Lauf — drei
// Konto-Anker, von denen zwei (`aregoland_eudi_hash`, `aregoland_al_id`) weder
// im Export noch als Ausschluss standen. Also genau der stille Zustand, gegen
// den dieser Lauf gebaut ist, eine Tür weiter; gefunden hat es der Prüfer, weil
// er nicht die Zeilen las, sondern den Mutanten setzte: frischer Schlüssel in
// `CATEGORY_SOURCES` 5/5 rot, derselbe in `ACCOUNT_KEYS` 3/3 grün.
// Gefragt wird darum `backedUpStorageKeys()` — EINE Ableitung, aus der auch die
// Erlaubnis-Liste des Rückspiels gebaut ist. Eine dritte Quelle wäre damit von
// selbst mitgeprüft, statt in einer der beiden Verwendungen vergessen zu werden.
//
// WARUM ES DEN LAUF BRAUCHT. Die App führte zwei Listen, die beide „die Daten
// dieses Menschen" meinen, und niemand hielt sie gegeneinander: gemessen standen
// 28 Schlüssel in der Sicherung und nicht in der Auskunft — Tagebuch, Aufgaben,
// Momente, Taschengeld, Welt-Listen, sechs von sieben Kalender-Schlüsseln und
// der ganze Wolke-Index. Zwölf davon hat der Prüfer als echten Inhalt angelegt
// und im Archiv nicht wiedergefunden (1714m). Nichts davon war je rot geworden.
// Ein einmaliges Nachtragen hielte nicht — genau so sind die Listen ja
// auseinandergelaufen. Vorbild ist die Server-Hälfte, die diese Bauform seit
// 1550b hat (`signaling-server/account-export-scope-guard.mjs`).
//
// MENGE, damit die Zahlen nachrechenbar bleiben: gezählt werden die
// verschiedenen localStorage-SCHLÜSSEL, zur Laufzeit erhoben, nicht am
// Quelltext — Präfixe zählen getrennt, die beiden Medien-Kategorien tragen gar
// keine Schlüssel. Gegen origin/main vor dieser Aufgabe: 53 in
// `CATEGORY_SOURCES`, dazu 3 Konto-Anker = 56 gesichert, 1 Präfix; in der
// Auskunft 30 + derselbe Präfix; 28 nur in der Sicherung, plus die 2
// unklassifizierten Anker aus 1726f. Das Deckblatt nennt 57/31/30 — die 57 ist
// dieselbe Vereinigung samt Präfix (53+3+1) und war damit von Anfang an richtig;
// der Unterschied zu den 53 war kein Zählfehler, sondern genau diese Naht.
//
// VORBEDINGUNG STATT LEER-GRÜN: eine Abwesenheits-Prüfung ist trivial wahr,
// wenn beide Listen leer sind — und ein kaputter Import lieferte genau das.
// Darum steht vor jedem Urteil ein Anker, der sagt, dass wirklich gemessen wurde.
//
// VERLÄSSLICHKEIT — gemessen gegen 7fb15b56, je 5 Läufe, jeder Mutant vor dem
// Ablesen als im Baum stehend belegt. Je Halt ein eigener Mutant, und jeder
// stirbt an einem ANDEREN — ein Mutant, der am ersten Halt stirbt, sagt über die
// Halte dahinter nichts:
//   heiler Baum (davor und danach gemessen)          -> je 0/5 rot.
//   frischer Schlüssel in `ACCOUNT_KEYS`             -> 5/5 rot am Kern-Halt
//     („57 geprüft, 1 offen"). GENAU DIESER MUTANT WAR VOR 1726f 3/3 GRÜN — er
//     ist der Beleg, dass die Vereinigung wirklich gefragt wird und nicht nur
//     im Kommentar steht.
//   frischer Schlüssel in `CATEGORY_SOURCES`         -> 5/5 rot, ebenda.
//   der `scope: "key"`-Ausschluss des EUDI-Ankers aus
//     GDPR_EXPORT_OMISSIONS entfernt                  -> 5/5 rot am Kern-Halt
//     („56 geprüft, 1 offen", `aregoland_eudi_hash` im Klartext genannt).
//     GEGEN 1726n GEMESSEN, und er ist dort der tragende: seit dem steht der
//     Anker NICHT mehr in EXPORT_KEYS, sondern mit Grund draußen — der Halt darf
//     den Ausschluss-Zweig also anerkennen, ohne dass daraus ein Schlupfloch
//     wird. Bis 1726n lautete derselbe Mutant „`aregoland_eudi_hash` aus
//     EXPORT_KEYS" und war ebenfalls 5/5 rot; die Einordnung der Anker ist in
//     beiden Fassungen kein Zierrat, nur die Antwort hat gewechselt.
//   `aregoland_diary_entries` aus EXPORT_KEYS        -> 5/5 rot, ebenda.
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
//     VORBEDINGUNG, und der Kern-Halt daneben ist GRÜN („3 geprüft, 0 offen" —
//     die drei Konto-Anker bleiben ja). Genau dafür steht sie da: ohne sie wäre
//     dieser Stand still bestanden.
//
// Und einer, der GRÜN bleiben muss: die Kategorie `wolke` in `cloud` umbenannt
// (in EXPORT_KEYS und GDPR_KEY_MAP) -> 0/5 rot. Der Lauf hängt an den
// SCHLÜSSELN, nicht an Kategorie-Namen; ein Umbenennen darf ihn nie rot machen.
//
// Die letzten fünf Mutanten sind aus dem Stand vor 1726f übernommen und dort
// gegen faf777a9 gemessen. Nach 1726n gegen 9fc44ab0 neu gefahren: der
// EUDI-Mutant in seiner neuen Fassung, die beiden frischen Schlüssel, der heile
// Baum und der grüne — je 5 Läufe, Ergebnisse wie oben. Die drei übrigen
// stammen aus 7fb15b56 und sind vom Umbau nicht berührt (sie hängen an den
// Feld-Ausschlüssen und am Präfix, nicht an den Konto-Ankern).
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
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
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
const { backedUpStorageKeys } = await import("../src/app/lib/cloud-backup-engine.ts");

// 1726f: die VEREINIGUNG, nicht `CATEGORY_SOURCES` allein — `ACCOUNT_KEYS` legt
// `backupItems()` mit `always: true` bei jeder Sicherung dazu. Bis dahin fragte
// diese Zeile nur die eine Hälfte, und die drei Konto-Anker fielen durch.
const gesichertRoh = backedUpStorageKeys();
const gesichert = new Set(gesichertRoh.keys);
const gesichertePraefixe = new Set(gesichertRoh.prefixes);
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
  console.log(`  ${offen.length} Schlüssel sichert dieses Gerät (backedUpStorageKeys(),`);
  console.log("  cloud-backup-engine.ts — CATEGORY_SOURCES ODER ACCOUNT_KEYS),");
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
