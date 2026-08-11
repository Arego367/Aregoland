// Findet Schlüssel in de.json, die im App-Code nirgends aufgerufen werden.
//
// Der Maßstab ist der Code-Verweis, nicht die Sichtbarkeit: ein Text hinter
// einem ausgeschalteten Schalter (`PAY_ENFORCEMENT_ENABLED`) ist NICHT tot,
// sein Aufruf steht ja im Code. Tot ist nur, was der Code gar nicht kennt.
//
// Erkannt werden vier Sorten Verweis — durchweg eher zu weit als zu eng: ein
// fälschlich lebender Schlüssel kostet nur Platz, ein fälschlich toter reißt
// einen Text aus der Oberfläche.
//   1. wörtlich  — die Zeichenkette steht irgendwo im Quelltext, egal wo.
//      Fängt auch `const K = 'settings.foo'; t(K)` und Schlüssel-Tabellen.
//   2. gebaut    — Template mit Platzhalter ALS ARGUMENT eines `t(…)`:
//      t(`spaces.role_${r}`) hält alles unter `spaces.role_` am Leben. Ein
//      Template irgendwo sonst zählt nur, wenn sein fester Anfang mit einer
//      bekannten Sektion beginnt (`calendar.unit…`) — sonst ginge `${i + 1}. `
//      als Muster durch und hielte jede zweiteilige Gruppe am Leben.
//   3. Zahlform  — `foo_one` lebt, wenn `foo` lebt (i18next schlägt selbst um).
//   4. Präfix    — steht die Zeichenkette „welcome." nirgends im Quelltext,
//      kann sie auch kein gebauter Schlüssel treffen. Auf dieser Prüfung ruht
//      das Löschen ganzer Gruppen; 1–3 sortieren nur vor.
//
//   node scripts/i18n/deadkeys.mjs            Bericht (nach Präfix gruppiert)
//   node scripts/i18n/deadkeys.mjs --keys     nur die toten Schlüssel, einer je Zeile
//   node scripts/i18n/deadkeys.mjs --json     voller Bericht als JSON
import fs from 'fs';
import path from 'path';
import { ROOT, deFlatOrdered } from './lib.mjs';

// Wo Code steht, der Schlüssel aufrufen kann. NICHT dabei: die Sprachdateien
// selbst (sonst belegt jeder Schlüssel sich selbst) und `scripts/` — das sind
// Wartungswerkzeuge, die nichts anzeigen; dieses Skript würde sich sonst an
// seinen eigenen Beispielen aus diesem Kommentar festhalten.
const SCAN_DIRS = ['src', 'public', 'tests', 'src-tauri', 'index.html'];
const SCAN_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.html', '.json', '.rs']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'target', '.git', 'locales']);

const PLURAL_SUFFIX = /^(.+)_(?:zero|one|two|few|many|other)$/;
// Zeichen, die ein Platzhalter im Schlüssel ersetzen darf. Der Punkt ist
// absichtlich NICHT dabei: sonst griffe `${x}` über die Sektionsgrenze hinweg.
const KEY_CHARS = '[A-Za-z0-9_-]';

// Platzhalter, die eine GANZE Sektion offenhalten würden. Nachgesehen: jeder
// setzt einen Schlüsselteil aus einer festen Literal-Liste ein, keiner rechnet
// ihn aus. Statt `settings.*` pauschal am Leben zu lassen (1377 Schlüssel),
// gilt hier die genaue Regel: der Schlüssel lebt, wenn sein Rest hinter dem
// festen Anfang irgendwo als Zeichenkette im Quelltext steht.
// Kommt so ein Aufruf neu dazu, gehört er hierher ODER er bleibt Platzhalter —
// beides ist richtig, nur stillschweigend weglassen nicht.
const RESOLVED = new Map([
  ['settings.${k}', 'CloudOffloadViews.tsx — feste Vierer-Liste cloudSyncField*'],
  ['settings.${tile.labelKey}', 'cloud-backup-scope.ts CLOUD_BACKUP_TILES — labelKey je Literal'],
  ['settings.${tile.descKey}', 'cloud-backup-scope.ts CLOUD_BACKUP_TILES — descKey je Literal'],
  ['settings.${tile.sizeHintKey}', 'cloud-backup-scope.ts CLOUD_BACKUP_TILES — sizeHintKey je Literal'],
  ['settings.${key}', 'FskTab.tsx fskLevels — key je Literal'],
  ['settings.${descKey}', 'FskTab.tsx fskLevels — descKey je Literal'],
]);

function collectFiles(rel, out = []) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return out;
  if (fs.statSync(abs).isFile()) {
    if (SCAN_EXT.has(path.extname(abs))) out.push(abs);
    return out;
  }
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectFiles(path.join(rel, entry.name), out);
    } else if (SCAN_EXT.has(path.extname(entry.name))) {
      out.push(path.join(abs, entry.name));
    }
  }
  return out;
}

// Schlüsselförmige Zeichenketten: irgendein Anführungszeichen, dahinter nur
// Schlüssel-Zeichen, dahinter wieder ein Anführungszeichen.
//
// Bewusst OHNE mitzuzählen, welche Zeichenkette gerade offen ist: ein Apostroph
// in einem deutschen Kommentar („des Kind's Gerät") würde einen mitzählenden
// Leser aus dem Takt bringen und ihm die nächsten echten Zeichenketten
// verschlucken — genau so entsteht ein fälschlich toter Schlüssel. Hier kann
// höchstens etwas zu viel gefunden werden, und das ist die harmlose Richtung.
// Deckt zugleich Aufrufe MITTEN in einem Template ab: t(`${t('a.b')} (…)`).
function keyLiterals(src) {
  const out = [];
  const re = /['"`]([A-Za-z0-9_.-]{2,})['"`]/g;
  let m;
  while ((m = re.exec(src)) !== null) out.push(m[1]);
  return out;
}

// Templates (für die gebauten Muster) — die brauchen ihren Rahmen ganz.
function templateLiterals(src) {
  const out = [];
  const re = /`((?:[^`\\]|\\.)*)`/g;
  let m;
  while ((m = re.exec(src)) !== null) out.push(m[1]);
  return out;
}

// Letztes Netz: punkt-getrennte Bezeichner, roh aus dem Text, ohne jede
// Rücksicht auf Anführungszeichen, Kommentare oder Syntax. Was hier auftaucht,
// gilt als lebend — lieber ein Schlüssel zu viel als ein Text weniger.
function dottedTokens(src) {
  return src.match(/[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)+/g) || [];
}

// Templates, die direkt als erstes Argument eines t(…)-Aufrufs stehen.
// Deckt t(`…`), i18n.t(`…`), i18next.t(`…`) und jedes .t(`…`) ab.
const T_TEMPLATE = /(?:^|[^A-Za-z0-9_$.])(?:[A-Za-z0-9_$]+\.)?t\(\s*`([^`]*)`/g;
// Zusammengesetzt statt Template: t('settings.' + key)
const T_CONCAT = /(?:^|[^A-Za-z0-9_$.])(?:[A-Za-z0-9_$]+\.)?t\(\s*['"]([A-Za-z0-9_.-]+)['"]\s*\+/g;

const { keys: deKeys } = deFlatOrdered();
const sections = new Set(deKeys.map((k) => k.split('.')[0]));
const files = SCAN_DIRS.flatMap((d) => collectFiles(d));

const literals = new Map();          // Zeichenkette -> Fundstelle (App-Code schlägt Test)
// Die Fundstelle entscheidet unten mit, ob ein Schlüssel „nur ein Test kennt".
// Darum verdrängt ein Fund im App-Code einen früheren Fund im Test.
function noteLiteral(lit, file) {
  const old = literals.get(lit);
  if (old === undefined) { literals.set(lit, file); return; }
  const oldIsTest = path.relative(ROOT, old).startsWith('tests' + path.sep);
  if (oldIsTest && !path.relative(ROOT, file).startsWith('tests' + path.sep)) literals.set(lit, file);
}
const patterns = [];                 // { re, src, file }  bzw. { prefix, suffix, … } bei RESOLVED
const seenPattern = new Set();

function addPattern(tpl, file, forced) {
  if (!tpl.includes('${')) return;
  const skeleton = tpl.replace(/\$\{[^}]*\}/g, ' ');
  // Schlüssel haben keine Leerzeichen und keine Satzzeichen außer . _ -
  if (!/^[A-Za-z0-9_. -]*$/.test(skeleton)) return;
  // Außerhalb eines t(…) nur, wenn der feste Anfang eine bekannte Sektion nennt.
  if (!forced) {
    const head = skeleton.split(' ')[0];
    const dot = head.indexOf('.');
    if (dot < 1 || !sections.has(head.slice(0, dot))) return;
  }
  if (seenPattern.has(tpl)) return;
  seenPattern.add(tpl);
  if (RESOLVED.has(tpl)) {
    const at = tpl.indexOf('${');
    patterns.push({ prefix: tpl.slice(0, at), suffix: tpl.slice(tpl.indexOf('}', at) + 1), src: tpl, file, resolved: true });
    return;
  }
  // Steht der Platzhalter ganz vorn, vertritt er einen ganzen Schlüssel-Anfang
  // und darf Punkte enthalten: in ProbeSection ist `base` selbst schon
  // `settings.diagnostics.${id}`, und t(`${base}.intro`) meint dann
  // `settings.diagnostics.chat.intro`. Ein Platzhalter MITTENDRIN bleibt auf
  // sein Segment beschränkt — sonst hielte er halbe Sektionen offen.
  const parts = skeleton.split(' ').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  let body = parts[0];
  for (let i = 1; i < parts.length; i++) {
    body += (i === 1 && parts[0] === '' ? '[A-Za-z0-9_.-]*' : `${KEY_CHARS}*`) + parts[i];
  }
  patterns.push({ re: new RegExp(`^${body}$`), src: tpl, file });
}

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  for (const lit of keyLiterals(src)) noteLiteral(lit, file);
  for (const tok of dottedTokens(src)) noteLiteral(tok, file);
  for (const tpl of templateLiterals(src)) addPattern(tpl, file, false);
  let m;
  T_TEMPLATE.lastIndex = 0;
  while ((m = T_TEMPLATE.exec(src)) !== null) addPattern(m[1], file, true);
  T_CONCAT.lastIndex = 0;
  while ((m = T_CONCAT.exec(src)) !== null) {
    const prefix = m[1];
    if (seenPattern.has(prefix + '+')) continue;
    seenPattern.add(prefix + '+');
    patterns.push({ re: new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*$`), src: prefix + ' + …', file });
  }
}

function matches(p, key) {
  if (!p.resolved) return p.re.test(key);
  if (!key.startsWith(p.prefix) || !key.endsWith(p.suffix)) return false;
  const rest = key.slice(p.prefix.length, key.length - p.suffix.length);
  return rest.length > 0 && literals.has(rest);
}

function referencedBy(key) {
  const lit = literals.get(key);
  if (lit) return { how: 'wörtlich', where: lit };
  for (const p of patterns) if (matches(p, key)) return { how: `gebaut: ${p.src}`, where: p.file };
  const plural = PLURAL_SUFFIX.exec(key);
  if (plural) {
    const base = plural[1];
    if (literals.has(base)) return { how: 'Zahlform', where: literals.get(base) };
    for (const p of patterns) if (matches(p, base)) return { how: `Zahlform gebaut: ${p.src}`, where: p.file };
  }
  return null;
}

const dead = [];
const refs = new Map();
for (const key of deKeys) {
  const r = referencedBy(key);
  if (r) refs.set(key, r);
  else dead.push(key);
}

// Schlüssel, die NUR ein Test kennt — die trägt die Oberfläche nicht, also
// gehören sie einzeln angesehen (ein Test kann einen Schlüssel auch nur
// erwähnen, um festzuhalten, dass er tot ist).
const onlyTests = [...refs.entries()]
  .filter(([, r]) => r.where && path.relative(ROOT, r.where).startsWith('tests/'))
  .map(([k, r]) => ({ key: k, where: path.relative(ROOT, r.where), how: r.how }));

// Nach Präfix gruppieren: eine Gruppe ist „ganz tot", wenn KEIN Schlüssel
// darunter einen Verweis hat.
const prefixTotal = new Map();
const prefixDead = new Map();
function bumpPrefixes(key, map) {
  const parts = key.split('.');
  for (let i = 1; i < parts.length; i++) {
    const p = parts.slice(0, i).join('.');
    map.set(p, (map.get(p) || 0) + 1);
  }
}
for (const key of deKeys) bumpPrefixes(key, prefixTotal);
for (const key of dead) bumpPrefixes(key, prefixDead);

// Kommt das Präfix als Pfad-Anfang irgendwo im Quelltext vor? Absichtlich roh
// gesucht (nicht nur in Zeichenketten) — auch ein Kommentar oder eine halbe
// Zusammensetzung soll die Gruppe am Leben halten. Der Blick zurück schließt
// aus, dass `dashboard.welcome` als Beleg für die Sektion `welcome` zählt.
const allSrc = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

const groups = [];
for (const [prefix, deadCount] of prefixDead) {
  if (deadCount !== prefixTotal.get(prefix)) continue;
  const parent = prefix.includes('.') ? prefix.slice(0, prefix.lastIndexOf('.')) : null;
  if (parent && prefixDead.get(parent) === prefixTotal.get(parent)) continue;  // Elter schon ganz tot
  const re = new RegExp(`(?<![A-Za-z0-9_.$-])${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`);
  groups.push({ prefix, keys: deadCount, prefixAppears: re.test(allSrc) });
}
groups.sort((a, b) => b.keys - a.keys || a.prefix.localeCompare(b.prefix));

const inGroup = new Set();
for (const g of groups) for (const k of dead) if (k === g.prefix || k.startsWith(g.prefix + '.')) inGroup.add(k);
const singles = dead.filter((k) => !inGroup.has(k));

if (process.argv.includes('--keys')) {
  console.log(dead.join('\n'));
} else if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total: deKeys.length, dead, groups, singles, onlyTests }, null, 2));
} else {
  console.log(`Schlüssel in de.json: ${deKeys.length}`);
  console.log(`ohne Code-Verweis:    ${dead.length}`);
  console.log(`durchsuchte Dateien:  ${files.length}`);
  console.log(`gebaute Muster:       ${patterns.length} (davon ${patterns.filter((p) => p.resolved).length} aufgelöst)\n`);
  console.log('— ganz tote Gruppen (Präfix + alles darunter) —');
  for (const g of groups) {
    console.log(`${g.prefixAppears ? '?' : ' '} ${g.prefix.padEnd(46)} ${String(g.keys).padStart(4)} Schlüssel`);
  }
  console.log('\n„?" = Präfix taucht im Quelltext doch auf — von Hand ansehen, nicht blind löschen.');
  console.log(`\n— nur von einem Test erwähnt (${onlyTests.length}) — von Hand ansehen —`);
  for (const o of onlyTests) console.log(`  ${o.key.padEnd(48)} ${o.where}`);
  console.log(`\n— Einzelne in lebenden Gruppen (${singles.length}) —`);
  for (const k of singles) console.log(`  ${k}`);
}
