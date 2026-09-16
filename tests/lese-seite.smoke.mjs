// Aufgabe 1409w — Der Riegel für die LESE-Seite.
//
// Die Schadensklasse, in einem Satz: **eine Datei registriert einen Topf am
// Daten-Verteiler UND liest einen ihrer eigenen `writeLocal`-Schlüssel roh am
// `localStorage`.** Dann laufen zwei Sichten auf denselben Schlüssel
// auseinander — `readState()` sieht das Nachhol-Brett, der Inhalts-Leser
// daneben nicht. Der Abgleich bietet einem Geschwistergerät einen Eintrag an,
// den der Mensch auf seinem eigenen Schirm nicht hat. Genau das trug beide
// nachgestellten Fälle aus 1409k.
//
// **Warum ein Prüflauf und keine ESLint-Regel.** Die Regel ist keine über eine
// Datei-Zeile entscheidbare: sie verknüpft ZWEI Stellen (der Topf hier, der
// rohe Leser dort) über den SCHLÜSSEL. Der Linter sieht jede Zeile für sich;
// hier braucht es die Datei als Ganzes. Der Schreib-Riegel (`eslint.config.js`,
// 1409i) ist dagegen zeilen-lokal und bleibt dort.
//
// **Der Riegel ist heute grün, und das ist der Punkt.** 1409n hat die Klasse
// leergeräumt; dieser Lauf hält sie leer. Kein Umbau an den ~265 übrigen
// Lese-Stellen ohne Topf — die haben die Schadensklasse gar nicht (1409u).
//
// Gemessen vor dem Eintragen ins Deploy-Gate (nicht geschätzt): siehe die
// Zahlen im Gate-Kommentar bei diesem Eintrag.
//
// Lauf:  npx tsx tests/lese-seite.smoke.mjs

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

/**
 * Dateien, die einen Topf haben UND bewusst roh lesen. Die Begründung steht
 * HIER, nicht als Unterdrückung an der Fundstelle — so steht die vollständige
 * Liste an einer Stelle, und wer eine neue aufmachen will, trägt sie sichtbar
 * ein.
 *
 * **Die Frage, nach der hier entschieden wird — und sie ist NICHT die, nach der
 * dieser Riegel sortiert (1409z):**
 *
 *   Beantwortet der Leser „darf jemand etwas?" (ERLAUBNIS)
 *     → roh lesen. Ein Satz, den der Speicher nicht angenommen hat, darf nichts
 *       freischalten (**P16**).
 *   Beantwortet er „was habe ich vor / was steht noch aus?" (WARTESCHLANGE,
 *   INHALT)
 *     → über `readLocal`. Was nicht abgelegt wurde, gilt als nicht geschehen und
 *       bleibt liegen, statt still zu verschwinden (**P16**, 1445).
 *
 * Der Riegel selbst kann das nicht entscheiden — er sortiert nach „hat einen
 * Topf am Verteiler", und das ist nur ein Anhaltspunkt. **In 1409n ist genau
 * daran etwas kaputtgegangen:** `guardian-anchors.ts` wurde auf `readLocal`
 * gezogen, WEIL es einen Topf hat — und damit galt ein Verwalter, den das Gerät
 * nie abgelegt hatte, für diese Sitzung als bezeugt (R1). `auth/fsk.ts` entkam
 * demselben Fehler nur, weil die Datei zufällig keinen Topf registriert. Wer
 * hier eine Datei einträgt, prüft also die Frage oben, nicht die Topf-Frage.
 */
const AUSNAHMEN = {
  "src/app/lib/guardian-anchors.ts":
    // ERLAUBNIS. `isGuardianAnchored` ist das Gate dafür, wer lokal überhaupt
    // zum Verwalter werden darf (`share-consent.ts`, `use-inbox-listener.ts`,
    // `use-child-actions.ts`). Gemessen in 1409z: über das Brett gelesen meldete
    // `addGuardianAnchor` ehrlich `false`, während `isGuardianAnchored` für
    // dieselbe ID `true` sagte — die beiden widersprachen sich.
    "Anker-Satz: Erlaubnis, keine Warteschlange (1409z, R1)",
  "src/app/lib/account-devices.ts":
    // ERLAUBNIS. An der Geräte-Liste hängt „ist das eines MEINER Geräte" — wer
    // eine Stilllegung ausstellen darf, wessen Nachricht als eigene gilt.
    // Gemessen in 1409z: über das Brett gelesen lieferte `getAccountRoster()`
    // ein Gerät mit, das nachweislich nicht im Speicher stand.
    "Konto-Geräte-Liste: Erlaubnis, keine Warteschlange (1409z)",
  "src/app/lib/family-round.ts":
    // ERLAUBNIS, aber nur an EINER Stelle. `getFamilyRoundExact` beantwortet
    // „welche Verwalter hat das Kind selbst genannt?" — daran hängt, welche
    // Kennung ein Verwalter-Gerät dem Ersatz-Handy eines Kindes als bezeugt
    // mitgeben darf (`guardian-witness.ts`, 1752, R1). Eine Runde, die der
    // Speicher nicht angenommen hat, bezeugt nichts. Die Anzeige-Leser der Datei
    // (`getFamilyRound`, `readRounds`) bleiben auf `readLocal`.
    "Familien-Runde als Zeugnis: getFamilyRoundExact liest roh (1752, R1)",
  "src/app/lib/moments.ts":
    // 1381 hat für die Momente den umgekehrten Vertrag festgelegt: was nicht
    // abgelegt wurde, wird NICHT gezeigt und nicht behauptet — der Mensch sieht
    // die Absage, nicht einen Moment, den es nirgends gibt. Dazu passt das Brett
    // ohnehin nicht (ein Moment mit Video kommt gar nicht darauf; große Inhalte
    // kürzen stattdessen ihren eigenen Bestand). Festgenagelt in
    // `tests/moment-storage-full.smoke.mjs`, das einen Umstell-Versuch in 1409n
    // sofort rot gemeldet hat.
    "Momente: eigener Vertrag aus 1381, siehe moment-storage-full.smoke.mjs",
};

// `loadFsk()` in `src/app/auth/fsk.ts` liest aus demselben Grund roh — es steht
// nur nicht in der Liste oben, weil die Datei gar keinen Topf registriert und
// dieser Riegel sie darum nie sieht. Genau das ist der Hinweis darauf, dass die
// Topf-Frage nicht die entscheidende ist.

const TOPF = /registerSyncPot\s*[(<]|registerJsonArrayPot\s*[(<]|registerSyncedValue\s*\(/;
const ARG = String.raw`([A-Za-z_$][\w$.]*|"[^"]+"|'[^']+'|\`[^\`]+\`)`;

/** Die eine Prüfung — als Funktion, damit die Gegenprobe sie füttern kann. */
function zweiSichten(quelle) {
  if (!TOPF.test(quelle)) return [];
  const schreibt = new Set(
    [...quelle.matchAll(new RegExp(String.raw`writeLocal(?:List)?\(\s*` + ARG, "g"))].map((m) => m[1]),
  );
  const liestRoh = new Set(
    [...quelle.matchAll(new RegExp(String.raw`localStorage\.getItem\(\s*` + ARG, "g"))].map((m) => m[1]),
  );
  return [...schreibt].filter((k) => liestRoh.has(k)).sort();
}

// ── Gegenprobe zuerst: findet die Prüfung überhaupt etwas? ──────────────────
//
// Ohne diesen Block hieße „0 Funde" zweierlei — es ist nichts da, ODER das
// Muster trifft nicht mehr (etwa weil jemand `registerSyncPot` umbenennt). Der
// zweite Fall sähe genauso grün aus wie der erste. Also erst belegen, dass der
// Riegel beißt.
const KAPUTT = `
  import { registerSyncPot } from "@/app/lib/sync-engine";
  import { writeLocal } from "@/app/lib/local-store";
  const KEY = "aregoland_beispiel";
  function speichern(x) { return writeLocal(KEY, JSON.stringify(x)); }
  function lesen() { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); }
  registerSyncPot({ pot: "beispiel", readState: lesen });
`;
ok("(Gegenprobe) der Riegel findet die Schadensklasse wirklich",
   zweiSichten(KAPUTT).length === 1 && zweiSichten(KAPUTT)[0] === "KEY");

const GEHEILT = KAPUTT.replace('localStorage.getItem(KEY)', 'readLocal(KEY)');
ok("(Gegenprobe) und meldet den geheilten Stand NICHT", zweiSichten(GEHEILT).length === 0);

// Dieselbe Datei OHNE Topf: zwei Sichten allein sind kein Fund — die
// Schadensklasse braucht den Verteiler. (Ausgeschrieben statt aus KAPUTT
// weggeschnitten: ein Schnitt, der danebengeht, laesst den Topf stehen und die
// Gegenprobe prueft dann etwas anderes, als sie behauptet.)
const OHNE_TOPF = `
  import { writeLocal } from "@/app/lib/local-store";
  const KEY = "aregoland_beispiel";
  function speichern(x) { return writeLocal(KEY, JSON.stringify(x)); }
  function lesen() { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); }
`;
ok("(Aufbau) die Gegenprobe ohne Topf enthaelt wirklich keinen", !TOPF.test(OHNE_TOPF));
ok("(Gegenprobe) ohne Topf am Verteiler ist es kein Fund", zweiSichten(OHNE_TOPF).length === 0);

// ── Und jetzt der echte Baum ────────────────────────────────────────────────
function* dateien(wurzel) {
  for (const name of readdirSync(wurzel)) {
    const p = path.join(wurzel, name);
    if (statSync(p).isDirectory()) yield* dateien(p);
    else if (/\.tsx?$/.test(name)) yield p;
  }
}

let geprueft = 0;
const funde = [];
for (const p of dateien("src")) {
  if (p.endsWith("local-store.ts")) continue; // der ehrliche Weg selbst
  let quelle;
  try { quelle = readFileSync(p, "utf-8"); } catch { continue; }
  if (!TOPF.test(quelle)) continue;
  geprueft++;
  const treffer = zweiSichten(quelle);
  if (treffer.length === 0) continue;
  const rel = p.replace(/\\/g, "/");
  if (AUSNAHMEN[rel]) continue;
  funde.push(`${rel} — ${treffer.join(", ")}`);
}

// Auch hier gilt: eine Zahl, die niemand gegenprüft, ist keine Messung. Findet
// der Lauf gar keine Datei mit Topf, stimmt etwas am Muster nicht — dann darf
// er nicht grün melden.
ok(`(Aufbau) es wurden wirklich Dateien mit einem Topf geprueft (${geprueft})`, geprueft >= 20);

if (funde.length) {
  console.log("\nDiese Dateien haben einen Topf am Verteiler UND lesen einen eigenen");
  console.log("`writeLocal`-Schluessel roh am `localStorage`:");
  for (const f of funde) console.log("   " + f);
  console.log("\nErst die Frage beantworten, dann handeln:");
  console.log("  Sagt der Leser, ob jemand etwas DARF (Erlaubnis)? -> roh lesen ist");
  console.log("  richtig; die Datei gehoert mit Grund in die Liste AUSNAHMEN oben in");
  console.log("  dieser Datei — nicht in eine Unterdrueckung an der Fundstelle.");
  console.log("  Sagt er, was noch AUSSTEHT oder was der Mensch eingegeben hat");
  console.log("  (Warteschlange, Inhalt)? -> auf `readLocal`/`readLocalList` umstellen.");
}
ok("keine Datei liest einen eigenen Topf-Schluessel roh", funde.length === 0);

console.log(failed === 0 ? "\nAlles gruen." : `\n${failed} Pruefung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
