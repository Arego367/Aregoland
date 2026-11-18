// Wächter 1057m — Regel 1 des FSK-Katalogs, beim Bauen statt beim Stolpern.
//
// Der Katalog (former catalogue text, removed in 2608bz) sagt: wer die Stufe nicht hat, sieht
// die Funktion **gar nicht** — kein gesperrter Knopf, kein ausgegrautes Feld, kein
// Hinweistext. In drei Durchläufen ist dieselbe Bauform dreimal übrig geblieben
// („Mein Code", „Kontakt hinzufügen", abgespaltene Profile), jedes Mal erst beim
// Nachschauen gefunden. Ein vierter Durchlauf von Hand bringt nichts — was zählt,
// ist dass der NÄCHSTE beim Bauen anschlägt.
//
// Zwei Prüfungen, beide **Positiv-Liste statt Muster-Alarm**: jeder Treffer muss
// hier mit Grund eingetragen sein. Ein neuer Text oder ein neues `disabled` ist
// damit automatisch rot — nicht weil das Muster streng ist, sondern weil die
// Entscheidung bewusst getroffen werden muss. Das hält die Zahl der Fehlalarme
// bei null; ein Wächter, den man wegklickt, ist keiner.
//
//   A) SPRACHE  — kein Nutzer-Text begründet etwas mit dem Alter.
//   B) CODE     — kein Bedienelement ist wegen einer Altersstufe `disabled`.
//
// **Die Abgrenzung, ohne die der Wächter zu viel wegräumt** (Katalog, Regel 1):
// Ein Zustand, den der Mensch SELBST auflösen kann — Gerät noch nicht bestätigt,
// Gerät kann kein Bildschirmteilen, Feld noch nicht ausgefüllt — bleibt ein
// deaktivierter Knopf MIT Erklärung. Dort ist der Hinweis die Hilfe. An einer
// Altersgrenze kann der Mensch heute nichts ändern; dort weckt er nur
// Begehrlichkeiten.
//
// Geprüft wird nur `de`: neue UI-Strings entstehen ausschließlich dort
// (`Work/CC Contents.md`). Was in `de` nicht steht, kann in keiner anderen
// Sprache neu auftauchen.
//
// Lauf: `node tests/fsk-no-age-hints.smoke.mjs`

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

let fehler = 0;
function melde(zeile) { console.error(`  ✗ ${zeile}`); fehler++; }

// ── A) SPRACHE ─────────────────────────────────────────────────────────────
//
// Angesprochen wird nur, was BEIDES trägt: eine Alters-/Stufen-Angabe UND eine
// Sperr-Aussage im selben Text. „FSK 6 · ab 6 Jahren" (die Wahl des Verwalters)
// ist damit still, „Erstellen ist ab FSK 18 verfügbar" nicht.
const ALTER = new RegExp(
  String.raw`(?:ab|erst ab|unter|ab dem)\s*(?:FSK\s*)?(?:Altersfreigabe\s*)?\d{1,2}\s*(?:Jahren?|\+)?`
  + String.raw`|ab (?:einem )?bestimmten Alter|FSK\s?\d{1,2}|Altersfreigabe\s?\d{1,2}`,
  'i',
);
const SPERRE = /verfügbar|möglich|kannst du|können|darfst|gesperrt|braucht|erforderlich|nicht mehr|freigeschaltet/i;

/**
 * Erlaubte Alters-Aussagen — je Eintrag der Grund, warum sie KEINE verborgene
 * Funktion begründet. Wer hier etwas einträgt, trifft eine Entscheidung; wer
 * einen Text ohne Eintrag anlegt, wird rot.
 */
const SPRACHE_ERLAUBT = {
  // Verwalter-Werkzeuge: erklären dem ERWACHSENEN, was mit seinem Kind passiert.
  // Kein Kind sieht das, also weckt es bei keinem Kind Begehrlichkeiten.
  'settings.parentInboxSelfDetermined':
    'Verwalter-Ansicht: erklärt, warum die Anfrage nicht mehr durchgereicht wird.',
  'settings.childExportSelfDeterminedNotice':
    'Verwalter-Ansicht: erklärt, warum der Export beim Kind liegt.',
  // 1714gz: Hier standen bis dahin zwei weitere Einträge —
  // `qrScreen.childLinkFsk18Blocked` und `spaces.createSpaceFskHint`. Beide
  // Texte sind mit 1714gz neu geschrieben und lösen die Prüfung nicht mehr aus
  // (sie tragen eine Stufen-Angabe, aber keine Sperr-Aussage mehr). Ein Eintrag,
  // den es nicht mehr braucht, ist kein toter Ballast, sondern eine offene Tür:
  // die Prüfung übergeht den Schlüssel dann auch beim NÄCHSTEN Text, und
  // niemand merkt es. Der Wächter fängt das nicht von selbst — sein
  // Toter-Eintrag-Riegel unten fragt nur, ob es den Schlüssel noch GIBT, nicht
  // ob die Begründung noch gebraucht wird.
  //
  // Gegenprobe beim Ausbauen (1714gz): den alten Wortlaut von
  // `spaces.createSpaceFskHint` zurückgesetzt → dieser Lauf rot, mit genau
  // diesem Schlüssel. Die zwei Schlüssel sind also wirklich wieder bewacht.
  'spaces.fskApprovalRevoked':
    'Einstufung des eigenen Hauses nach dem Gründer-Wechsel, nur für den Gründer. '
    + 'Dieselbe Zahl steht zwei Zeilen darüber als Klartext-Stand, und der Antrag '
    + 'liegt direkt darunter — es ist verborgen nichts da, wonach zu fragen wäre.',
  // 5024: Der amtliche Datenschutz-Text (Spaces-Datenschutz, Satz S4P1d aus
  // 4999b) sagt dem Verwalter, wohin Post von Unbekannten an sein Kind geht.
  // Er erklärt einen Schutz und was dabei das Gerät verlässt — eine Pflicht-
  // Angabe, kein Hinweis auf eine verborgene Funktion.
  'spaces.officialPrivacyS4P1d':
    'Datenschutz-Erklärung für Verwalter: erklärt einen Schutz und welche Daten wohin gehen, keine verborgene Funktion.',
};

function* alleStrings(o, pre = '') {
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    for (const [k, v] of Object.entries(o)) yield* alleStrings(v, pre ? `${pre}.${k}` : k);
  } else if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) yield* alleStrings(o[i], `${pre}[${i}]`);
  } else if (typeof o === 'string') {
    yield [pre, o];
  }
}

console.log('A) Sprache — Alters-Begründungen in Nutzer-Texten');
const de = JSON.parse(readFileSync(join(ROOT, 'src/i18n/locales/de.json'), 'utf8'));
let geprueft = 0;
for (const [key, text] of alleStrings(de)) {
  geprueft++;
  if (!ALTER.test(text) || !SPERRE.test(text)) continue;
  if (Object.prototype.hasOwnProperty.call(SPRACHE_ERLAUBT, key)) continue;
  melde(`${key}\n     „${text.slice(0, 120)}"\n     → Alters-Begründung. Entweder umformulieren (neutral, ohne Alter) oder`
      + `\n       — wenn sie wirklich keine verborgene Funktion begründet — mit Grund in`
      + `\n       SPRACHE_ERLAUBT eintragen.`);
}
console.log(`   ${geprueft} Texte geprüft, ${Object.keys(SPRACHE_ERLAUBT).length} mit Grund erlaubt.`);

// Tote Einträge in der Positiv-Liste fallen auch auf: sonst wächst sie und
// niemand merkt, dass die Begründung längst nicht mehr gebraucht wird.
const alleKeys = new Set([...alleStrings(de)].map(([k]) => k));
for (const key of Object.keys(SPRACHE_ERLAUBT)) {
  if (!alleKeys.has(key)) melde(`SPRACHE_ERLAUBT nennt „${key}" — den Text gibt es nicht mehr. Eintrag entfernen.`);
}

// ── B) CODE ────────────────────────────────────────────────────────────────
//
// Ein `disabled`/`aria-disabled`, dessen Bedingung an einer Altersstufe hängt.
// Genau das ist der ausgegraute Knopf, den Regel 1 ausschließt — er gehört
// ausgeblendet, nicht gesperrt.
const FSK_ID = /\b(?:[a-zA-Z]*[Ff]sk[a-zA-Z]*|canScreenShare|canCreateSpace|canCreateProfile|eudiEscalationAllowed|hasFskFor)\b/;
const DISABLED = /(?:aria-)?disabled=\{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g;

/**
 * Bezeichner, die zwar „fsk" heißen, aber KEINE Stufe prüfen. Als Muster
 * eingetragen, nicht als Zeilennummer — eine Zeilennummer verrutscht beim
 * nächsten Edit und der Wächter wird stumm oder falsch rot.
 */
const CODE_ERLAUBT = [
  {
    muster: /^fskAntrag/,
    grund: 'Feld-Prüfung des FSK-Antrags-Formulars (sind die Pflichtfelder gefüllt) — keine Stufen-Prüfung.',
  },
  {
    // 1714: Der Gründer stellt die Altersfreigabe seines Hauses ein. Der Knopf
    // ist zu, solange er noch nicht BEIDE Enden gewählt hat — das ist die
    // Abgrenzung aus dem Kopf dieses Wächters: ein Zustand, den der Mensch
    // selbst auflöst, bleibt ein deaktivierter Knopf. Er hängt an der eigenen
    // EINGABE, nicht an der Stufe des Lesers; hier ist nichts verborgen, was
    // eine Begehrlichkeit wecken könnte. Was er nicht wählen DARF (eine Lücke),
    // erscheint gar nicht erst.
    muster: /^spaceFsk(From|To|Saving)$/,
    grund: 'Der Übernehmen-Knopf der Haus-Altersfreigabe: beide Enden gewählt? Läuft gerade ein Versuch? — keine Stufen-Prüfung des Lesers.',
  },
];

function tsxDateien(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxDateien(p));
    else if (name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

console.log('B) Code — Bedienelemente, die wegen einer Altersstufe gesperrt sind');
let dateien = 0;
for (const datei of tsxDateien(join(ROOT, 'src/app'))) {
  dateien++;
  const txt = readFileSync(datei, 'utf8');
  for (const m of txt.matchAll(DISABLED)) {
    const ausdruck = m.group ? m.group(1) : m[1];
    if (!FSK_ID.test(ausdruck)) continue;
    const bezeichner = ausdruck.match(FSK_ID)?.[0] ?? '';
    if (CODE_ERLAUBT.some((e) => e.muster.test(bezeichner))) continue;
    const zeile = txt.slice(0, m.index).split('\n').length;
    melde(`${relative(ROOT, datei)}:${zeile}\n     disabled={${ausdruck.trim().slice(0, 90)}}`
        + `\n     → Ein Bedienelement hängt an einer Altersstufe. Regel 1: ausblenden,`
        + `\n       nicht sperren. Ist der Bezeichner keine Stufen-Prüfung, mit Grund in`
        + `\n       CODE_ERLAUBT eintragen.`);
  }
}
console.log(`   ${dateien} Dateien geprüft, ${CODE_ERLAUBT.length} Bezeichner mit Grund erlaubt.`);

if (fehler > 0) {
  console.error(`\nROT: ${fehler} Verstoß/Verstöße gegen Katalog-Regel 1.`);
  process.exit(1);
}
console.log('\nOK: keine Alters-Begründung und kein alters-gesperrtes Bedienelement.');
