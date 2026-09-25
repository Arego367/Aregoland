// Jede Art, die im Verwalter-Änderungsverlauf landen kann, muss zwei Dinge
// haben: eine Beschriftung in Menschensprache — und einen Weg zum KIND.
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
// 1375j: DER VERLAUF LIEGT NICHT MEHR AUF DEM SERVER. `guardian_audit_log` ist
// weg (Aras 1375g: „Wir sollten keine Listen auf dem Server halten"), beide
// Seiten führen ihren eigenen Verlauf auf dem Gerät. Damit ändert sich, WORAUS
// dieser Lauf seine Liste holt — und er bekommt eine zweite, wichtigere Frage:
//
//   **Kommt jede Verwalter-Handlung beim Kind an?**
//
// Solange der Server mitschrieb, war das eine Anzeige-Frage. Jetzt ist es der
// Kern: Was nicht beim Kind ankommt, erfährt es NIE — es gibt keine Zeile mehr,
// die man nachträglich lesen könnte. Eine vergessene Zustellung ist damit kein
// Schönheitsfehler, sondern ein Loch im Kinderschutz, und zwar ein unsichtbares.
//
// Die Liste wird NICHT abgeschrieben — das wäre derselbe Fehler noch einmal, nur
// eine Datei weiter. Sie kommt aus den drei Stellen, die sie wirklich bestimmen:
//
//   1. `guardian-audit-notify.ts`-Aufrufe im App-Code (`noteGuardianAction`) —
//      jede Handlung, die ein Verwalter-Gerät in seinen Verlauf schreibt.
//   2. Die Empfangsseite des Kindes: `recordVerifiedGuardianAction` (hinter der
//      Signaturprüfung eines ohnehin ankommenden Pakets), `recordOwnAuditEntry`
//      (das Kind handelt selbst) und die Arten-Liste in `noteSignedData`
//      (`child-guardian-audit.ts` — die Handlungen mit eigener Notiz).
//   3. `GUARDIAN_SETTING_CATEGORIES` (App) — für die EINE Stelle, die ihre
//      Kategorie aus dem Auftrag übernimmt (`/child-settings/update`).
//
// ZUR HALTBARKEIT DES QUELLTEXT-LESENS: Ein Regex auf fremden Quelltext ist die
// Sorte Prüfung, die still verrottet — wird eine Aufruf-Stelle umbenannt, findet
// das Muster nichts mehr und der Test ist GRÜN, ohne noch etwas zu prüfen. Genau
// davor warnt der Kopf von `core-flows-gate.sh`. Darum prüft dieser Lauf zuerst
// sich selbst: Zahl der gefundenen Stellen je Marke und ein paar Kennungen, die
// dastehen MÜSSEN. Bricht das Lesen, wird der Test ROT und sagt, dass er
// repariert gehört — nicht still grün.
//
// Läuft als:  npx tsx tests/guardian-audit-categories.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { auditEntryLabelKey } from "../src/app/lib/child-audit-labels.ts";
import { GUARDIAN_SETTING_CATEGORIES } from "../src/app/lib/guardian-settings.ts";
import { cut, drive, importsFor, stripText } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");

let pass = 0, fail = 0;
const ok = (bedingung, name) => { bedingung ? pass++ : (fail++, console.error(`  FAIL: ${name}`)); };

// ── Was heute dasteht. Ändert sich das, ist eine Entscheidung zu treffen ─────
// (mehr Stellen = neue Art prüfen, weniger = Lesen kaputt oder Weg weg).
const ERWARTET = {
  noteGuardianAction: 7,          // 6 mit fester Art + /child-settings/update
  recordVerifiedGuardianAction: 4, // 3 Freigaben + die Einstellungen
  recordOwnAuditEntry: 1,          // das Kind entfernt seinen Verwalter selbst
};
const MUSS_DABEI_SEIN = ["konto", "guardian_link", "export", "contact_approval"];

// ── Quelltext einlesen ──────────────────────────────────────────────────────

function alleDateien(ordner) {
  const out = [];
  for (const name of readdirSync(ordner)) {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) out.push(...alleDateien(pfad));
    else if (/\.(ts|tsx)$/.test(name)) out.push(pfad);
  }
  return out;
}
// Comments stripped (2373b): a call standing only in a comment is no way in.
const quellen = alleDateien(join(WURZEL, "src"))
  .map((p) => ({ pfad: p, roh: readFileSync(p, "utf8") }))
  .map(({ pfad, roh }) => ({ pfad, text: /noteGuardianAction\(|recordVerifiedGuardianAction\(|recordOwnAuditEntry\(/.test(roh) ? stripText(roh, { name: pfad }) : roh }));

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

/** Eine Argument-Liste in ihre obersten Glieder zerlegen. */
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
  return out.map((s) => s.trim());
}

/** Alle einfachen Zeichenketten in einem Ausdruck (ein `a ? 'x' : 'y'` gibt zwei). */
const texte = (ausdruck) => [...ausdruck.matchAll(/'([^'\\]*)'|"([^"\\]*)"/g)].map((m) => m[1] ?? m[2]);
/** Genau EINE Zeichenkette und sonst nichts Bedeutendes → fester Wert. */
function festerWert(ausdruck) {
  const t = texte(ausdruck);
  return t.length === 1 && /^\s*(['"]).*\1\s*$/.test(ausdruck) ? t[0] : null;
}

/**
 * Alle Aufrufe einer Funktion im App-Code, zerlegt. `kat`/`akt` sind die
 * Argument-Nummern (0-basiert), an denen Kategorie und Art stehen.
 */
function aufrufe(marke, kat, akt) {
  const out = [];
  for (const { pfad, text } of quellen) {
    if (pfad.endsWith("guardian-audit-notify.ts") || pfad.endsWith("child-guardian-audit.ts")) continue; // Definition, kein Aufruf
    for (let i = text.indexOf(marke + "("); i !== -1; i = text.indexOf(marke + "(", i + 1)) {
      const auf = i + marke.length;
      const zu = bisZu(text, auf, "(", ")");
      if (zu === -1) continue;
      const args = glieder(text.slice(auf + 1, zu));
      if (args.length <= Math.max(kat, akt)) continue;
      out.push({
        wo: `${pfad.slice(WURZEL.length + 1)}:${text.slice(0, i).split("\n").length}`,
        kategorie: festerWert(args[kat]),
        aktionen: texte(args[akt]),
      });
    }
  }
  return out;
}

const verwalterSeite = aufrufe("noteGuardianAction", 2, 3);
const kindGeprueft = aufrufe("recordVerifiedGuardianAction", 1, 2);
const kindSelbst = aufrufe("recordOwnAuditEntry", 0, 1);

// ── 1. Erst prüft der Lauf sich selbst ──────────────────────────────────────
for (const [marke, gefunden] of [
  ["noteGuardianAction", verwalterSeite],
  ["recordVerifiedGuardianAction", kindGeprueft],
  ["recordOwnAuditEntry", kindSelbst],
]) {
  warnPoint(gefunden.length >= ERWARTET[marke],
    `Nur ${gefunden.length} Aufrufe von \`${marke}\` gefunden (erwartet mindestens ` +
    `${ERWARTET[marke]}). Entweder ist einer weggefallen — dann diese Zahl anpassen — ` +
    `oder das Lesen des Quelltexts greift nicht mehr (umbenannt? in einen Helfer ` +
    `gezogen?). Im zweiten Fall prüft dieser Test NICHTS mehr und gehört repariert, ` +
    `nicht gelöscht.`);
}

const festeArten = verwalterSeite.map((s) => s.kategorie).filter(Boolean);
for (const muss of MUSS_DABEI_SEIN) {
  warnPoint(festeArten.includes(muss),
    `„${muss}" in keinem \`noteGuardianAction\`-Aufruf gefunden — das Lesen des ` +
    `Quelltexts stimmt nicht mehr (gefunden: ${festeArten.join(", ") || "nichts"}).`);
}

const uebernommene = verwalterSeite.filter((s) => s.kategorie === null);
warnPoint(uebernommene.length === 1,
  `${uebernommene.length} Aufrufe nehmen ihre Kategorie aus einer Variablen statt fest ` +
  `im Quelltext (erwartet 1: /child-settings/update, ` +
  `${uebernommene.map((s) => s.wo).join(", ") || "—"}). Bei einer neuen solchen Stelle ` +
  `weiß dieser Test nicht mehr, welche Arten dort ankommen können — dann muss ihre ` +
  `Liste hier ebenso angebunden werden wie GUARDIAN_SETTING_CATEGORIES.`);

// ── 2. Jede Art, die geschrieben werden kann, braucht eine Beschriftung ─────
const de = JSON.parse(readFileSync(join(WURZEL, "src", "i18n", "locales", "de.json"), "utf8"));
const kennt = (schluessel) => schluessel.split(".").reduce((o, teil) => (o == null ? o : o[teil]), de) !== undefined;

function pruefe(kategorie, aktion, woher) {
  const schluessel = auditEntryLabelKey(kategorie, aktion);
  ok(schluessel !== null,
    `„${kategorie}" (Aktion „${aktion}", ${woher}) hat KEINE Beschriftung — ein Mensch ` +
    `liest diese Kennung wörtlich in seiner Oberfläche. Fall in ` +
    `src/app/lib/child-audit-labels.ts ergänzen, Text nach de.json.`);
  if (schluessel !== null) {
    warnPoint(kennt(schluessel),
      `„${kategorie}"/„${aktion}" zeigt auf „${schluessel}", und den Schlüssel gibt es in ` +
      `de.json nicht — auf dem Schirm stünde der Schlüsselname.`);
  }
}

for (const s of [...verwalterSeite, ...kindGeprueft, ...kindSelbst]) {
  if (s.kategorie === null) continue;
  warnPoint(s.aktionen.length > 0,
    `${s.wo}: Kategorie „${s.kategorie}" fest, Aktion aber nicht lesbar — dann kann ` +
    `dieser Test die aktions-abhängigen Beschriftungen dort nicht prüfen.`);
  for (const aktion of s.aktionen) pruefe(s.kategorie, aktion, s.wo);
}

// Die übernommene Stelle: welche Arten dort ankommen, sagt die App-Liste.
// `update` ist die Aktion, die jeder Client-Weg dorthin mitschickt.
ok(GUARDIAN_SETTING_CATEGORIES.length > 0, "GUARDIAN_SETTING_CATEGORIES ist leer — Liste kaputt geladen?");
for (const kategorie of GUARDIAN_SETTING_CATEGORIES) {
  pruefe(kategorie, "update", "GUARDIAN_SETTING_CATEGORIES");
}

// ── 3. 1375j: Kommt jede Verwalter-Handlung beim Kind an? ───────────────────
//
// Der Kern seit dem Server-Ausbau. Eine Handlung, die der Verwalter in SEINEN
// Verlauf schreibt, ohne dass sie beim Kind ankommt, erfährt das Kind nie —
// es gibt keine Server-Zeile mehr, die man nachträglich lesen könnte.
//
// Beim Kind gibt es genau drei Wege hinein, und alle drei werden hier gelesen:
//   * `recordVerifiedGuardianAction` — hinter der Signaturprüfung eines Pakets,
//     das das Kind ohnehin bekommt (die drei Freigaben, die Einstellungen).
//   * `recordOwnAuditEntry` — das Kind hat selbst gehandelt.
//   * `noteSignedData` in `child-guardian-audit.ts` — die Arten mit eigener
//     Notiz (Anker holen, Verknüpfung lösen, Daten herunterladen).
// 2373b: the note kinds are no longer read as the strings standing in
// `noteSignedData` — a `return null;` in front of the `switch`, or a case
// commented out, left every string standing. The function is cut out of
// child-guardian-audit.ts and DRIVEN with the signing helpers the file really
// imports (strict: a name not handed in throws instead of becoming a truthy
// stand-in). An action counts as arriving by note only if the real function
// hands back the string to be verified for it.
const KIND_DATEI = "src/app/lib/child-guardian-audit.ts";
const notizSchnitt = cut(KIND_DATEI, "noteSignedData");
ok(!!notizSchnitt.node,
  "`noteSignedData` not found in child-guardian-audit.ts — the note kinds are unread, " +
  "and check 3 would be silently void.");
const notiz = notizSchnitt.node
  ? drive(notizSchnitt.text, await importsFor(KIND_DATEI,
      ["childUnlinkSignedData", "childAccountAnchorSignedData", "childExportSignedData"]), { strict: true, name: KIND_DATEI }).value
  : () => null;
const NOTIZ_ZEIT = "2026-09-25T12:00:00.000Z";
const notizDaten = (aktion) => { try { return notiz("AC-KIND-01", aktion, NOTIZ_ZEIT); } catch (e) { return `THREW ${e.message}`; } };
ok(notizDaten("irgendeine_art_2373") === null,
  "counter-probe: `noteSignedData` refuses a kind it does not know (null) — otherwise " +
  "every action below would count as arriving by note");
const notizArten = [...new Set(verwalterSeite.flatMap((s) => s.aktionen))].filter((aktion) => {
  const d = notizDaten(aktion);
  return typeof d === "string" && d.length > 0 && !d.startsWith("THREW") && d.includes(NOTIZ_ZEIT);
});
ok(notizArten.length >= 4,
  `Only ${notizArten.length} guardian actions get their signed note data from the driven ` +
  `\`noteSignedData\` (expected at least 4: unlink, anchor create, anchor read, export: ` +
  `${notizArten.join(", ") || "none"}).`);

const beimKind = new Set([
  ...kindGeprueft.flatMap((s) => s.aktionen),
  ...kindSelbst.flatMap((s) => s.aktionen),
  ...notizArten,
  "update", // die Einstellungen, siehe `recordVerifiedGuardianAction(guardianId, kategorie, 'update', …)`
]);
for (const s of verwalterSeite) {
  for (const aktion of s.aktionen) {
    warnPoint(beimKind.has(aktion),
      `Die Verwalter-Handlung „${aktion}" (${s.wo}) landet im Verlauf des VERWALTERS, ` +
      `kommt aber auf keinem der drei Wege beim KIND an. Seit 1375j gibt es keine ` +
      `Server-Zeile mehr, die das Kind nachträglich lesen könnte — es erfährt davon ` +
      `also NIE. Entweder eine Notiz mitschicken (Unterschrift + Zeitpunkt an ` +
      `\`noteGuardianAction\`, Art in \`noteSignedData\` eintragen) oder den Eintrag ` +
      `auf der Empfangsseite des vorhandenen Pakets schreiben.`);
  }
}

console.log(
  `\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ` +
  `${verwalterSeite.length} Verwalter-Stellen, ${kindGeprueft.length + kindSelbst.length} Kind-Stellen, ` +
  `${new Set([...festeArten, ...GUARDIAN_SETTING_CATEGORIES]).size} Arten`,
);
process.exit(fail === 0 ? 0 : 1);
