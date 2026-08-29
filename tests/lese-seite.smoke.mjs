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
 */
const AUSNAHMEN = {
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

// `loadFsk()` in `src/app/auth/fsk.ts` liest ebenfalls bewusst roh (eine
// Erlaubnis, die nirgends liegt, darf nichts freischalten). Es steht NICHT in
// der Liste oben, weil die Datei gar keinen Topf registriert — sie fällt nicht
// unter diese Schadensklasse. Der Grund steht an der Funktion selbst.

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
  console.log("\nAusweg: den Leser auf `readLocal`/`readLocalList` umstellen. Soll er");
  console.log("bewusst am Nachhol-Brett vorbeisehen, gehoert die Datei mit Grund in");
  console.log("die Liste AUSNAHMEN oben in dieser Datei — nicht in eine Unterdrueckung");
  console.log("an der Fundstelle.");
}
ok("keine Datei liest einen eigenen Topf-Schluessel roh", funde.length === 0);

console.log(failed === 0 ? "\nAlles gruen." : `\n${failed} Pruefung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
