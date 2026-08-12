// Smoke-Test für Grundsatz P8: Aregoland sagt nichts darüber, was es kostet
// oder kosten wird — weder „ist kostenlos" noch „wird kosten" noch „bleibt
// kostenlos, solange…". Nicht in der App, nirgendwo.
//
// Der Test schaut dorthin, wo eine Kosten-Aussage entstehen kann:
//
//   • src/i18n/locales/de.json — die Quell-Sprache. Alle anderen Sprachen sind
//     Übersetzungen davon; was hier nicht steht, kann dort nicht auftauchen.
//   • die zwei Bildschirme mit fest eingebautem deutschen Text (öffentliche
//     Haus-Seite `aregoland.eu/<kürzel>`, Geld-Bereich) — die gehen an keiner
//     Sprachdatei vorbei.
//
// Ausgenommen sind nur Texte, die NICHT gerendert werden (tote Schlüssel, und
// die stillgelegte Raum-Abo-Oberfläche hinter PAY_ENFORCEMENT_ENABLED). Damit
// diese Ausnahme nicht still verfällt, prüft der Test das Flag selbst mit: wird
// das Raum-Abo wieder eingeschaltet, werden seine Preis-Texte sichtbar — dann
// schlägt der Test an und die Texte müssen vorher überarbeitet werden.
//
// Läuft als:  npx tsx tests/no-price-claims.smoke.mjs
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// Wendungen, mit denen eine Kosten-Aussage daherkommt. Einzelne Wörter wie
// „Kosten" sind bewusst NICHT dabei: „Serverkosten" ist unsere Ausgabe, keine
// Preis-Zusage an den Nutzer, und „Kosten teilen" ist ein Alltag-Feature.
const PREIS_WENDUNGEN = [
  "kostenlos", "gratis", "umsonst",
  "kostet dich", "kostet euch", "kostet nichts",
  "kein abo", "keine abos", "kommt ein abo",
  "pro monat", "eur/monat", "€/monat",
  "premium",
];

// Ausnahmen — mit Grund. Jede Zeile hier ist eine Zusage, dass der Text den
// Nutzer nicht erreicht (oder gar nicht von Aregoland handelt).
//
// Hier standen vier Schlüssel mit dem Grund „tot, kein Code-Verweis". Die sind
// gelöscht statt ausgenommen (`settings.storageInactive`, `extraStorageFree`,
// `extraStoragePerMonth`, `deviceBackupTargetDeviceDesc`). Ein toter Text
// braucht keine Ausnahme — er braucht das Löschen. Wer hier wieder einen
// Schlüssel mit diesem Grund einträgt, verwaltet Ballast: `node
// scripts/i18n/deadkeys.mjs` nennt ihn, und dann gehört er raus.
const AUSNAHMEN = new Map([
  ["crisisHelp.body", "Hilfe-Telefone sind kostenlos — Aussage über fremde Angebote, nicht über Aregoland (R3)"],
]);

// Ganze Zweige, die hinter PAY_ENFORCEMENT_ENABLED liegen und darum nicht
// gerendert werden. Gilt nur, solange das Flag aus ist — siehe Prüfung unten.
const AUSNAHME_PRAEFIXE = [
  "spaces.createSpacePremiumHint",
  "spaces.roomSub",
  "spaces.settingsGroupRoomSub",
];

// ── 1) Sprachdatei ──────────────────────────────────────────────────────────
const de = JSON.parse(read("src/i18n/locales/de.json"));

const funde = [];
const gehe = (wert, pfad) => {
  if (Array.isArray(wert)) return wert.forEach((v, i) => gehe(v, `${pfad}[${i}]`));
  if (wert && typeof wert === "object") return Object.entries(wert).forEach(([k, v]) => gehe(v, pfad ? `${pfad}.${k}` : k));
  if (typeof wert !== "string") return;
  // Ausnahmen stehen als Schlüssel ohne Listen-Position da (`a.b`, nicht
  // `a.b[3].c`) — beides gegen die Liste halten.
  if (AUSNAHMEN.has(pfad) || AUSNAHMEN.has(pfad.replace(/\[\d+\].*$/, ""))) return;
  if (AUSNAHME_PRAEFIXE.some((p) => pfad.startsWith(p))) return;
  const klein = wert.toLowerCase();
  for (const w of PREIS_WENDUNGEN) if (klein.includes(w)) funde.push(`${pfad}: „${w}"`);
};
gehe(de, "");

ok(funde.length === 0, `de.json ohne Kosten-Aussage (P8) — gefunden: ${funde.join(" | ") || "nichts"}`);

// ── 2) Fest eingebauter deutscher Text ──────────────────────────────────────
for (const datei of [
  "src/app/components/PublicSpace.tsx",
  "src/app/components/MoneyScreen.tsx",
]) {
  // Nur den sichtbaren Text prüfen, keine Kommentare: die dürfen erklären,
  // warum hier nichts über Preise steht.
  const quelle = read(datei)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .toLowerCase();
  const treffer = PREIS_WENDUNGEN.filter((w) => quelle.includes(w));
  ok(treffer.length === 0, `${datei} ohne Kosten-Aussage (P8) — gefunden: ${treffer.join(", ")}`);
}

// ── 3) Die Ausnahme muss ihre Bedingung behalten ────────────────────────────
// Ist das Raum-Abo wieder an, sind seine Preis-Texte sichtbar — dann trägt
// AUSNAHME_PRAEFIXE nicht mehr und die Texte gehören überarbeitet.
const payStatus = read("src/app/lib/pay-status.ts");
ok(
  /export const PAY_ENFORCEMENT_ENABLED\s*=\s*false/.test(payStatus),
  "PAY_ENFORCEMENT_ENABLED ist aus — sonst werden die ausgenommenen Raum-Abo-Preistexte sichtbar (P8)",
);

// ── 4) Der Geld-Bereich sagt, woran er ist ──────────────────────────────────
ok(
  typeof de.money?.devPausedNotice === "string" && de.money.devPausedNotice.includes("nicht weiterentwickelt"),
  "Geld-Bereich trägt den Hinweis, dass hier zurzeit nicht weitergebaut wird",
);
ok(
  read("src/app/components/MoneyScreen.tsx").includes("money.devPausedNotice"),
  "Geld-Bildschirm zeigt money.devPausedNotice",
);

console.log(`\n${fail === 0 ? "OK" : "FEHLER"}: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
