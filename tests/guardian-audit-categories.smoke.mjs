// Jede Art, die im Verwalter-Änderungsverlauf landen kann, hat eine
// Beschriftung (Aufgabe 1180, Card 2.5.9).
//
// WARUM ES DIESEN TEST GIBT: `auditEntryLabelKey()` ordnet `kategorie` +
// `aktion` einen deutschen Satz zu und gibt sonst NICHTS zurück — die
// Oberfläche zeigt dann die rohe Kennung. Genau das lief über Monate: die
// Kategorien kamen nach und nach dazu (`space_join_approval`, `quiet_hours`,
// `space_search`, `calls`, `visible_spaces`, `konto`, `guardian_link` …), die
// Beschriftung nicht, und ein Verwalter las in seiner Oberfläche wörtlich
// „space_search". Aufgefallen ist es erst zufällig bei einer ganz anderen
// Aufgabe. Es ist die stille Bruchart, gegen die das Gate gebaut ist: nichts
// stürzt ab, nichts wird rot, es steht nur Unsinn auf dem Schirm eines Menschen.
//
// Der Test schreibt die Liste der Arten NICHT ab — das wäre derselbe Fehler
// noch einmal, nur eine Datei weiter. Er holt sie aus den beiden Stellen, die
// sie wirklich bestimmen:
//
//   1. `signaling-server/server.js` — jede Stelle, die in `guardian_audit_log`
//      schreibt, mit ihren Klartext-Werten für `aktion` und `kategorie`.
//   2. `GUARDIAN_SETTING_CATEGORIES` (App) — für die EINE Server-Stelle, die
//      ihre Kategorie aus dem Auftrag übernimmt (`/child-settings/update`).
//      Welche es dort gibt, entscheidet der Client, nicht der Server.
//
// ZUR HALTBARKEIT DES QUELLTEXT-LESENS: Ein Regex auf fremden Quelltext ist die
// Sorte Prüfung, die still verrottet — wird die Einfüge-Stelle in einen Helfer
// gezogen, findet das Muster nichts mehr und der Test ist GRÜN, ohne noch etwas
// zu prüfen. Genau davor warnt der Kopf von `core-flows-gate.sh`. Darum prüft
// dieser Lauf zuerst sich selbst: Zahl der gefundenen Stellen, Zahl der
// Stellen mit übernommener Kategorie, und ein paar Kennungen, die dastehen
// MÜSSEN. Bricht das Lesen, wird der Test ROT und sagt, dass er repariert
// gehört — nicht still grün.
//
// Läuft als:  npx tsx tests/guardian-audit-categories.smoke.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { auditEntryLabelKey } from "../src/app/lib/child-audit-labels.ts";
import { GUARDIAN_SETTING_CATEGORIES } from "../src/app/lib/guardian-settings.ts";

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");

let pass = 0, fail = 0;
const ok = (bedingung, name) => { bedingung ? pass++ : (fail++, console.error(`  FAIL: ${name}`)); };

// ── Was heute dasteht. Ändert sich das, ist eine Entscheidung zu treffen ─────
// (mehr Stellen = neue Art prüfen, weniger = Lesen kaputt oder Endpunkt weg).
const STELLEN_HEUTE = 7;
const UEBERNOMMENE_HEUTE = 1;   // /child-settings/update nimmt die Kategorie aus dem Auftrag
const MUSS_DABEI_SEIN = ["konto", "guardian_link", "export", "contact_approval"];

const MARKE = "INSERT INTO guardian_audit_log";
const quelle = readFileSync(join(WURZEL, "signaling-server", "server.js"), "utf8");

/** Das Klammer-Paar ab `von` — respektiert Verschachtelung, Text und Kommentare. */
function bisZu(text, von, auf, zu) {
  let tiefe = 0;
  for (let i = von; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === "`") {          // Text überspringen
      const ende = c;
      for (i++; i < text.length && text[i] !== ende; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c === auf) tiefe++;
    else if (c === zu) { tiefe--; if (tiefe === 0) return i; }
  }
  return -1;
}

/** Die Werte-Liste eines Aufrufs in ihre obersten Glieder zerlegen. */
function glieder(text) {
  const out = [];
  let tiefe = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === "`") {
      const ende = c;
      for (i++; i < text.length && text[i] !== ende; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") tiefe++;
    else if (c === ")" || c === "]" || c === "}") tiefe--;
    else if (c === "," && tiefe === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  out.push(text.slice(start));
  return out.map(s => s.trim());
}

/** Alle einfachen Zeichenketten in einem Ausdruck (ein `a ? 'x' : 'y'` gibt zwei). */
const texte = (ausdruck) => [...ausdruck.matchAll(/'([^'\\]*)'|"([^"\\]*)"/g)].map(m => m[1] ?? m[2]);
/** Genau EINE Zeichenkette und sonst nichts Bedeutendes → fester Wert. */
function festerWert(ausdruck) {
  const t = texte(ausdruck);
  return t.length === 1 && /^\s*(['"]).*\1\s*$/.test(ausdruck) ? t[0] : null;
}

// ── 1. Die Einfüge-Stellen aus dem Server lesen ─────────────────────────────
const stellen = [];
for (let i = quelle.indexOf(MARKE); i !== -1; i = quelle.indexOf(MARKE, i + 1)) {
  const auf = quelle.indexOf("[", i);
  const zu = auf === -1 ? -1 : bisZu(quelle, auf, "[", "]");
  if (auf === -1 || zu === -1) continue;
  const werte = glieder(quelle.slice(auf + 1, zu));
  if (werte.length < 5) continue;   // Spalten: guardian_id, child_id, aktion, kategorie, zeitstempel
  stellen.push({
    zeile: quelle.slice(0, i).split("\n").length,
    aktionen: texte(werte[2]),
    kategorie: festerWert(werte[3]),
  });
}

// ── 2. Erst prüft der Lauf sich selbst ──────────────────────────────────────
ok(stellen.length >= STELLEN_HEUTE,
  `Nur ${stellen.length} Einfüge-Stellen gefunden (erwartet mindestens ${STELLEN_HEUTE}). ` +
  `Entweder ist eine weggefallen — dann diese Zahl anpassen — oder das Lesen des ` +
  `Quelltexts greift nicht mehr (Einfügen in einen Helfer gezogen?). Im zweiten Fall ` +
  `prüft dieser Test NICHTS mehr und gehört repariert, nicht gelöscht.`);

const uebernommene = stellen.filter(s => s.kategorie === null);
ok(uebernommene.length === UEBERNOMMENE_HEUTE,
  `${uebernommene.length} Stellen nehmen ihre Kategorie aus dem Auftrag statt fest im ` +
  `Quelltext (erwartet ${UEBERNOMMENE_HEUTE}: /child-settings/update, Zeilen ` +
  `${uebernommene.map(s => s.zeile).join(", ") || "—"}). Bei einer neuen solchen Stelle ` +
  `weiß dieser Test nicht mehr, welche Arten dort ankommen können — dann muss ihre ` +
  `Liste hier ebenso angebunden werden wie GUARDIAN_SETTING_CATEGORIES.`);

const festeArten = stellen.map(s => s.kategorie).filter(Boolean);
for (const muss of MUSS_DABEI_SEIN) {
  ok(festeArten.includes(muss),
    `„${muss}" nicht im Server gefunden — das Lesen des Quelltexts stimmt nicht mehr ` +
    `(gefunden: ${festeArten.join(", ") || "nichts"}).`);
}

// ── 3. Jede Art, die geschrieben werden kann, braucht eine Beschriftung ─────
const de = JSON.parse(readFileSync(join(WURZEL, "src", "i18n", "locales", "de.json"), "utf8"));
const kennt = (schluessel) => schluessel.split(".").reduce((o, teil) => (o == null ? o : o[teil]), de) !== undefined;

/** @param {string} kategorie @param {string} aktion @param {string} woher */
function pruefe(kategorie, aktion, woher) {
  const schluessel = auditEntryLabelKey(kategorie, aktion);
  ok(schluessel !== null,
    `„${kategorie}" (Aktion „${aktion}", ${woher}) hat KEINE Beschriftung — ein Mensch ` +
    `liest diese Kennung wörtlich in seiner Oberfläche. Fall in ` +
    `src/app/lib/child-audit-labels.ts ergänzen, Text nach de.json.`);
  if (schluessel !== null) {
    ok(kennt(schluessel),
      `„${kategorie}"/„${aktion}" zeigt auf „${schluessel}", und den Schlüssel gibt es in ` +
      `de.json nicht — auf dem Schirm stünde der Schlüsselname.`);
  }
}

for (const s of stellen) {
  if (s.kategorie === null) continue;
  ok(s.aktionen.length > 0,
    `Zeile ${s.zeile}: Kategorie „${s.kategorie}" fest, Aktion aber nicht lesbar — ` +
    `dann kann dieser Test die aktions-abhängigen Beschriftungen dort nicht prüfen.`);
  for (const aktion of s.aktionen) pruefe(s.kategorie, aktion, `server.js:${s.zeile}`);
}

// Die übernommene Stelle: welche Arten dort ankommen, sagt die App-Liste.
// `update` ist die Aktion, die jeder Client-Weg dorthin mitschickt.
ok(GUARDIAN_SETTING_CATEGORIES.length > 0, "GUARDIAN_SETTING_CATEGORIES ist leer — Liste kaputt geladen?");
for (const kategorie of GUARDIAN_SETTING_CATEGORIES) {
  pruefe(kategorie, "update", "GUARDIAN_SETTING_CATEGORIES");
}

console.log(
  `\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ` +
  `${stellen.length} Einfüge-Stellen, ${new Set([...festeArten, ...GUARDIAN_SETTING_CATEGORIES]).size} Arten`,
);
process.exit(fail === 0 ? 0 : 1);
