// Smoke-Test: jede eingecheckte, beim Bauen ERZEUGTE Datei steht im Verzeichnis.
//
// WOFÜR. `scripts/erzeugte-dateien.json` ist die Liste, aus der von außen
// gerechnet wird: AL bessert nach einem Rebase genau die Erzeugnisse nach,
// deren Eingaben von der anderen Seite hereingekommen sind (Deckblatt 1737).
// Eine Liste, die jemand von Hand pflegt, ist beim dritten Mal unvollständig —
// und die Lücke ist still: das nicht eingetragene Erzeugnis wird einfach nie
// nachgebessert, und der Fall sieht aus wie „ist eben nicht passiert".
//
// Hier ist der Riegel dagegen, und er sitzt DORT, WO DIE DATEIEN ENTSTEHEN.
// AL kann diese Frage nicht stellen — es sieht die Datei erst, wenn sie schon
// falsch auf main liegt. Wer eine dritte erzeugte Datei einbaut, kommt an
// diesem Lauf nicht vorbei (S12 — unmöglich machen, nicht verbieten).
//
// WAS ER NICHT PRÜFT: ob ein Erzeugnis gerade AKTUELL ist. Das ist die Sache
// der jeweiligen Wache (`wache` je Eintrag), und die steht schon im Gate. Hier
// geht es nur um die Vollständigkeit des Verzeichnisses — sonst hinge dieser
// Lauf an Ständen, für die er nichts kann.
//
// Läuft als:  npx tsx tests/erzeugte-dateien-registriert.smoke.mjs
import { readFileSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const MANIFEST = "scripts/erzeugte-dateien.json";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const manifest = JSON.parse(readFileSync(path.join(root, MANIFEST), "utf8"));
const eintraege = Array.isArray(manifest.eintraege) ? manifest.eintraege : [];
ok(eintraege.length > 0, `${MANIFEST} hat überhaupt Einträge (${eintraege.length})`);

// Was git wirklich führt — nicht, was jemand aufgezählt hat. `git ls-files`
// muss ANTWORTEN: eine leere Liste hieße sonst „nichts unregistriert", und
// genau so besteht eine Abwesenheits-Prüfung, die gar nichts gemessen hat.
let getrackt = [];
try {
  getrackt = execFileSync("git", ["ls-files", "--", "*.generated.*"], { cwd: root, encoding: "utf8" })
    .split("\n").map(s => s.trim()).filter(Boolean);
} catch (e) {
  console.error(`  FAIL: git ls-files hat nicht geantwortet (${e.message})`);
  fail++;
}
ok(getrackt.length > 0, `git führt überhaupt erzeugte Dateien (${getrackt.length})`);

const registriert = new Set(eintraege.map(e => e.erzeugnis));
const fehlend = getrackt.filter(f => !registriert.has(f));
ok(fehlend.length === 0,
  `jede eingecheckte *.generated.* steht in ${MANIFEST} — nicht eingetragen: ${fehlend.join(", ") || "–"}`);

const verwaist = [...registriert].filter(f => !getrackt.includes(f));
ok(verwaist.length === 0,
  `jeder Eintrag zeigt auf eine wirklich getrackte Datei — verwaist: ${verwaist.join(", ") || "–"}`);

// The gate's run list is asked ONCE and queried per entry below: a guard that
// is not in the gate turns a stale version red nowhere. Not the gate TEXT is
// asked (2373c) — a guard commented out of the list keeps its wording there —
// but the list itself: the `SMOKE_TESTS=( … )` definition is handed to bash,
// and bash says which paths the array holds. Phase 1 of the gate runs exactly
// these (`for t in "${SMOKE_TESTS[@]}"; do … npx tsx "$t"`).
function gateSmokes() {
  const gate = readFileSync(path.join(root, "tests/core-flows-gate.sh"), "utf8");
  const from = gate.search(/^SMOKE_TESTS=\($/m);
  const to = from < 0 ? -1 : gate.indexOf("\n)\n", from);
  if (from < 0 || to < 0) return [];
  const def = gate.slice(from, to + 3);
  try {
    return execFileSync("bash", ["-s"], { cwd: root, encoding: "utf8", input: `${def}\nprintf '%s\\n' "\${SMOKE_TESTS[@]}"\n` })
      .split("\n").filter(Boolean);
  } catch (e) {
    console.error(`  FAIL: bash could not read the SMOKE_TESTS list (${e.message})`);
    return [];
  }
}
const gateList = gateSmokes();
ok(gateList.length > 100 && gateList.includes("tests/erzeugte-dateien-registriert.smoke.mjs"),
  `the gate's SMOKE_TESTS list was really read, and this run is in it (anchor, ${gateList.length} entries)`);

for (const e of eintraege) {
  const name = e.erzeugnis ?? "(ohne erzeugnis)";
  for (const [feld, wert] of [["erzeugnis", e.erzeugnis], ["rechnung", e.rechnung], ["wache", e.wache]]) {
    ok(typeof wert === "string" && wert.length > 0 && existsSync(path.join(root, wert)),
      `${name}: ${feld} „${wert}" gibt es`);
  }
  ok(Array.isArray(e.eingaben) && e.eingaben.length > 0 &&
     e.eingaben.every(p => p.endsWith("/") && existsSync(path.join(root, p)) && statSync(path.join(root, p)).isDirectory()),
    `${name}: eingaben sind vorhandene Ordner mit Schrägstrich am Ende (${JSON.stringify(e.eingaben)})`);
  // Kein Ausbruch aus dem Repo: AL fährt die Rechnung, und was sie fährt, steht
  // in dieser Datei. Ein `../` darin wäre ein Pfad nach draußen.
  ok(typeof e.rechnung === "string" && e.rechnung.startsWith("scripts/") && !e.rechnung.includes(".."),
    `${name}: rechnung liegt unter scripts/ und zeigt nicht nach draußen`);
  // Die Konvention, auf der die Nachbesserung von außen steht: schreiben ohne
  // Schalter, prüfen mit `--check`. Ohne den Schalter könnte AL nach dem
  // Schreiben nicht mehr nachsehen, ob es wirklich gepasst hat.
  const quelle = typeof e.rechnung === "string" && existsSync(path.join(root, e.rechnung))
    ? readFileSync(path.join(root, e.rechnung), "utf8") : "";
  ok(quelle.includes("--check"), `${name}: die Rechnung kennt --check`);
  ok(typeof e.wache === "string" && gateList.includes(e.wache), `${name}: the guard ${e.wache} is in the deploy gate's SMOKE_TESTS list`);
}

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${eintraege.length} Einträge, ${getrackt.length} getrackte Erzeugnisse`);
process.exit(fail === 0 ? 0 : 1);
