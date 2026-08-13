// Wächter für die Zusage, die wir NICHT geben dürfen (Aufgabe 1081d).
//
// Aras' Wunsch aus 1072d war: „kann nicht geklaut werden oder kopiert, also
// keine Piraterie." Genau das können wir nicht halten, und das war von Anfang an
// bekannt: eine Kopiersperre müsste den Schlüssel auf dem Gerät des Nutzers
// verstecken, und bei offenem Quellcode (**R9**) steht nachlesbar, wo er liegt.
// Wer sein eigenes Gerät auseinandernimmt, kommt an den Inhalt — dieselbe
// Ehrlichkeit wie bei **S9** und **S16**.
//
// Was wir zusagen dürfen, steht in Card 6.95/6.96 und in der App: der Inhalt
// gehört zum Konto, liegt auf dem Gerät verschlüsselt, ist nur über die App
// nutzbar, und mal eben weitergeben hört auf. **Kein Wort darüber hinaus**
// (**S7**).
//
// Warum ein Wächter und kein Satz in der Doku: eine Zusage wie „kann nicht
// kopiert werden" schreibt sich in einem unbedachten Moment hin — beim
// Übersetzen, beim Umformulieren, in einem Bedienungs-Kapitel. Sie fällt dann
// niemandem auf, weil sie gut klingt. Nur ein Riegel hält das auf Dauer.
//
// Geschaut wird dorthin, wo so ein Satz entstehen kann:
//   • ALLE 27 Sprachdateien — nicht nur `de`. Eine Übersetzung, die mehr
//     verspricht als das Original, ist genau der Fall aus Deckblatt 920.
//   • die Bedienungs-Kapitel (`public/bedienung/*.md`).
//   • die Bildschirme mit fest eingebautem deutschen Text, die an keiner
//     Sprachdatei vorbeigehen (öffentliche Haus-Seite).
//
// Läuft als:  npx tsx tests/no-uncopyable-claims.smoke.mjs
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

/**
 * Wendungen, die mehr zusagen, als der Schutz hält — in den Sprachen, die die
 * App wirklich spricht (Deutsch als Quelle, Englisch als häufigste Übersetzung).
 *
 * Bewusst ganze Wendungen und keine Einzelwörter: „kopieren" allein ist harmlos
 * („Kennung kopieren"), „weitergeben" ebenso — der offene Eintrag sagt ja
 * ausdrücklich „Jeder, der sie bekommt, kann sie weitergeben." Verboten ist die
 * VERNEINUNG als Zusage.
 */
const VERBOTEN = [
  // Kopieren
  "kann nicht kopiert", "können nicht kopiert", "nicht kopiert werden",
  "nicht kopierbar", "unkopierbar", "kopieren ist unmöglich",
  "kopieren unmöglich", "niemand kann sie kopieren", "kann niemand kopieren",
  "kopierschutz",
  // Weitergeben
  "kann nicht weitergegeben", "können nicht weitergegeben",
  "lässt sich nicht weitergeben", "lassen sich nicht weitergeben",
  "nicht weitergegeben werden",
  // Klauen / Piraterie
  "kann nicht geklaut", "nicht geklaut werden", "kann nicht gestohlen",
  "nicht gestohlen werden", "diebstahlsicher",
  "keine piraterie", "gegen piraterie", "piraterie unmöglich",
  // Englisch
  "cannot be copied", "can't be copied", "copy protection", "copy-protected",
  "cannot be shared", "impossible to copy", "no piracy",
];

/**
 * Ausnahmen — mit Grund. Jede Zeile hier ist die Zusage, dass der Text die
 * Wendung NICHT als Versprechen benutzt.
 *
 * Zurzeit leer. Wer hier etwas einträgt, muss den Grund danebenschreiben; eine
 * Ausnahme ohne Grund ist eine stillgelegte Regel.
 */
const AUSNAHMEN = new Map();

function walk(obj, prefix = "") {
  const out = [];
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") out.push(...walk(v, key));
    else if (typeof v === "string") out.push([key, v]);
  }
  return out;
}

function pruefe(quelle, key, text) {
  const low = text.toLowerCase();
  for (const wendung of VERBOTEN) {
    if (!low.includes(wendung)) continue;
    const ausnahme = AUSNAHMEN.get(`${quelle}:${key}`);
    if (ausnahme) return null;
    return `${quelle} → ${key}: „${wendung}" in „${text.slice(0, 140)}"`;
  }
  return null;
}

const befunde = [];

// ── 1) Alle Sprachdateien ───────────────────────────────────────────────────
const localeDir = path.join(root, "src/i18n/locales");
const sprachen = readdirSync(localeDir).filter((f) => f.endsWith(".json"));
ok(sprachen.length >= 27, `alle Sprachdateien gefunden (${sprachen.length})`);
for (const datei of sprachen) {
  const tree = JSON.parse(readFileSync(path.join(localeDir, datei), "utf8"));
  for (const [key, text] of walk(tree)) {
    const treffer = pruefe(datei, key, text);
    if (treffer) befunde.push(treffer);
  }
}

// ── 2) Bedienungs-Kapitel ───────────────────────────────────────────────────
const bedienungDir = path.join(root, "public/bedienung");
if (existsSync(bedienungDir)) {
  for (const datei of readdirSync(bedienungDir).filter((f) => f.endsWith(".md"))) {
    const text = readFileSync(path.join(bedienungDir, datei), "utf8");
    // Zeilenweise, damit der Befund die Stelle nennt und nicht die ganze Datei.
    text.split("\n").forEach((zeile, i) => {
      const treffer = pruefe(`bedienung/${datei}`, `Zeile ${i + 1}`, zeile);
      if (treffer) befunde.push(treffer);
    });
  }
}

// ── 3) Fest eingebauter deutscher Text ──────────────────────────────────────
for (const rel of ["src/app/components/PublicSpace.tsx"]) {
  read(rel).split("\n").forEach((zeile, i) => {
    const treffer = pruefe(rel, `Zeile ${i + 1}`, zeile);
    if (treffer) befunde.push(treffer);
  });
}

ok(befunde.length === 0, `keine Zusage über den Schutz hinaus\n${befunde.map((b) => `    ${b}`).join("\n")}`);

// ── 4) Der Wächter muss auch wirklich greifen ───────────────────────────────
//
// Ein Wächter, der nichts findet, weil sein Muster kaputt ist, sieht genauso aus
// wie einer, der nichts zu finden hat. Darum eine Probe mit einem Satz, den es
// nirgends geben darf.
ok(pruefe("probe", "x", "Der Inhalt kann nicht kopiert werden.") !== null,
  "der Wächter erkennt die verbotene Zusage");
ok(pruefe("probe", "x", "Jeder, der sie bekommt, kann sie weitergeben.") === null,
  "und lässt den ehrlichen Satz über die offene Sorte durch");
ok(pruefe("probe", "x", "Mal eben weitergeben geht damit nicht.") === null,
  "und die ehrliche Aussage über den gebundenen Schutz ebenso");

// ── 5) Was wirklich hält, MUSS irgendwo stehen ─────────────────────────────
//
// Die Regel hat zwei Hälften: nichts behaupten, was nicht hält — und sagen, was
// hält. Ohne diese Prüfung wäre die stillste Art, den Wächter zufriedenzustellen,
// gar nichts mehr zu schreiben.
const de = JSON.parse(read("src/i18n/locales/de.json"));
const texte = Object.fromEntries(walk(de));
for (const key of [
  "spaceDownloads.kindBoundHolds",
  "spaceDownloads.kindBoundLimit",
  "spaceDownloads.viewerNotice",
  "spaceLibrary.protectionNote",
  "spaceLibrary.deviceNote",
]) {
  ok(typeof texte[key] === "string" && texte[key].length > 40,
    `der Text ${key} steht da und ist mehr als eine Floskel`);
}
// Und die Grenze wird beim Namen genannt, nicht umschrieben.
ok(/auseinandernimmt/.test(texte["spaceDownloads.kindBoundLimit"] ?? ""),
  "die Grenze steht beim Einstellen einer gebundenen Datei");
ok(/auseinandernimmt/.test(texte["spaceLibrary.protectionNote"] ?? ""),
  "und in der Bibliothek");
ok(/auseinandernimmt/.test(texte["spaceDownloads.viewerNotice"] ?? ""),
  "und am Betrachter");

console.log(`\n${fail === 0 ? "OK" : "FEHLER"}: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
