// Smoke-Test: jeder `t('…')`-Aufruf mit FESTEM Text muss einen Schlüssel in
// `de.json` treffen.
//
// Warum das ein eigener Prüfpunkt ist: i18next hat für einen unbekannten
// Schlüssel keinen Rückfall. Es zeigt den Schlüsselnamen selbst — der Nutzer
// liest dann „common.undo" auf einem Knopf, und die Sprachausgabe liest einer
// blinden Nutzerin „spaces.chatSend" vor (R5). Nichts stürzt ab, nichts wird
// rot, kein Test schlägt an: der Fehler fällt erst auf, wenn ein Mensch genau
// diesen Bildschirm anschaut. Aufgabe 1048 hat sechs solcher Stellen gefunden,
// die längst ausgeliefert waren — drei davon, weil beim Schreiben die Sektion
// vertippt war (`cloud.*` statt `spaceCloud.*`).
//
// Das Gegenstück misst `scripts/i18n/deadkeys.mjs`: Schlüssel, die kein Code
// aufruft. Zusammen decken die zwei beide Richtungen ab.
//
// GEPRÜFT WIRD NUR DER FESTE TEXT — der einzelne (`t('spaces.chatSend')`) und
// die Auswahl zwischen festen (`t(offen ? 'a.b' : 'a.c')`, 17 Stellen): das
// sind zwei feste Schlüssel, kein gerechneter, und sie tragen denselben Fehler.
//
// GERECHNETE Schlüssel bleiben absichtlich außen vor — t(`spaces.role_${r}`),
// t(meta.nameKey), t(nameKeyVon(x)): was dahinter steckt, weiß nur die
// Laufzeit; ein Prüfpunkt, der raten muss, wird unscharf und irgendwann
// abgeschaltet. Das ist die bekannte Lücke dieses Tests, nicht ein Versehen.
// deadkeys.mjs löst gebaute Muster dagegen auf, weil es dort um die andere
// Richtung geht (ein zu weit gefasstes Muster kostet dort nur Platz, hier
// würde es falschen Alarm auslösen und den Deploy anhalten).
//
// Ausgenommen sind Aufrufe mit `defaultValue` — die tragen ihren Text selbst
// (e.g. IncomingCallBanner, FskTab), da kann nichts Rohes durchschlagen.
//
// Läuft als:  npx tsx tests/i18n-missing-keys.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// Nur der App-Code. Die Sprachdateien selbst bleiben draußen (sie rufen
// nichts auf), `tests/` und `scripts/` ebenfalls: was dort steht, sieht kein
// Nutzer — ein Test darf einen erfundenen Schlüssel erwähnen.
const SCAN_DIRS = ["src"];
const SCAN_EXT = new Set([".ts", ".tsx", ".js", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "locales"]);

// Zahlformen: der Code ruft `kreis.memberCount`, in `de.json` stehen nur
// `kreis.memberCount_one` und `_other`. i18next sucht die passende Form selbst
// — der Aufruf ist also gedeckt.
const PLURAL_SUFFIXE = ["zero", "one", "two", "few", "many", "other"];

// Dateien, in denen `t` NICHT die Übersetzungs-Funktion ist (eine eigene
// Hilfsfunktion, die zufällig so heißt). Heute keine — die Liste steht hier,
// damit so ein Fall einen dokumentierten Weg hat statt eines abgeschalteten
// Prüfpunkts. Jeder Eintrag braucht einen Grund; „der Test war rot" ist keiner.
const FREMDES_T = new Map([]);

function sammleDateien(rel, out = []) {
  const abs = path.join(root, rel);
  if (statSync(abs).isFile()) {
    if (SCAN_EXT.has(path.extname(abs))) out.push(abs);
    return out;
  }
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) sammleDateien(path.join(rel, e.name), out);
    } else if (SCAN_EXT.has(path.extname(e.name))) {
      out.push(path.join(abs, e.name));
    }
  }
  return out;
}

// Blätter der Sprachdatei. Listen (`…Items`) bleiben ganz — i18next gibt sie
// als Ganzes zurück, sie sind ein Blatt und kein Zweig.
function blaetter(obj, prefix = "", out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) blaetter(v, key, out);
    else out.add(key);
  }
  return out;
}

const schluessel = blaetter(JSON.parse(readFileSync(path.join(root, "src/i18n/locales/de.json"), "utf8")));

// Zweite Quelle: der Erst-Start-Wortschatz (Card 0.30). Diese paar `boot.*`-Texte
// liegen NICHT in einer Sprachdatei, sondern fest im Bündel — vor der ersten
// Sprachwahl ist keine Sprachdatei geladen, und ohne sie wäre die Sprachwahl
// unbeschriftet. Sie treffen also genauso wie ein Schlüssel aus `de.json`.
// Seit 1056aa liegt der Wortschatz in allen 27 Sprachen, `BOOT_STRINGS` ist
// also nach Sprachcode geordnet. Direkt durchgeblättert ergäbe das `ar.retry`
// statt `boot.retry` — die Schlüssel, um die es hier geht, wären gar nicht
// dabei. Darum über `bootTree`, das den Baum unter `boot.` aufspannt. Welche
// Sprache, ist egal: geprüft werden Schlüsselnamen, und die sind in allen 27
// dieselben (das sichert i18n-lazy-locales.smoke.mjs ab).
const { bootTree } = await import("../src/i18n/boot-strings.ts");
blaetter(bootTree("de"), "", schluessel);

function trifft(key) {
  if (schluessel.has(key)) return true;
  for (const s of PLURAL_SUFFIXE) if (schluessel.has(`${key}_${s}`)) return true;
  return false;
}

// `t(`, `i18n.t(`, `i18next.t(` — davor darf kein Wortzeichen stehen, sonst
// würden `split(`, `sort(`, `format(`, `import(` mitgezählt.
const T_AUFRUF = /(?:^|[^A-Za-z0-9_$.])(?:[A-Za-z0-9_$]+\.)?t\(/g;

// Der Aufruf-Text bis zur schließenden Klammer. Zeichenketten werden dabei
// übersprungen: eine Klammer IN einem Text („Auflegen :-)") darf den Aufruf
// nicht vorzeitig schließen — sonst übersähen wir ein `defaultValue` dahinter
// und meldeten falschen Alarm. Liefert zugleich das erste Argument (bis zum
// Komma auf oberster Ebene), denn dort steht der Schlüssel.
function zerlegeAufruf(src, klammerAuf) {
  let tiefe = 0;
  let quote = null;
  let ersterKomma = -1;
  for (let i = klammerAuf; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") { quote = c; continue; }
    if (c === "(" || c === "[" || c === "{") tiefe++;
    else if (c === ")" || c === "]" || c === "}") {
      tiefe--;
      if (tiefe === 0) {
        const ende = i;
        return {
          ganz: src.slice(klammerAuf, ende + 1),
          erstesArgument: src.slice(klammerAuf + 1, ersterKomma === -1 ? ende : ersterKomma),
        };
      }
    } else if (c === "," && tiefe === 1 && ersterKomma === -1) ersterKomma = i;
  }
  return { ganz: src.slice(klammerAuf), erstesArgument: "" };
}

// Die Schlüssel aus dem ersten Argument — aber nur, wenn dort NICHTS gerechnet
// wird. Erlaubt sind genau zwei Formen:
//
//   t('spaces.chatSend')
//   t(offen ? 'settings.childCallsOn' : 'settings.childCallsOff')
//
// Die zweite ist kein gebauter Schlüssel, sondern zwei feste — sie kann denselben
// Fehler tragen und wird darum mitgeprüft (17 Stellen, 34 Schlüssel).
//
// Rausgeworfen wird alles mit Backtick (t(`spaces.role_${r}`) — was dahinter
// steckt, weiß nur die Laufzeit) und alles mit einer Klammer im Argument
// (t(nameKeyVon(x))) — dort gehört die Zeichenkette einem anderen Aufruf, nicht
// i18next. Ein Argument ganz ohne Zeichenkette (t(meta.nameKey)) fällt von
// selbst weg. Das ist die bewusste Lücke dieses Prüfpunkts: gerechnete
// Schlüssel deckt er nicht ab, dafür ohne einen einzigen Fehlalarm.
//
// In der Bedingung stehen oft AUCH Zeichenketten, und die sind keine Schlüssel:
//   t(k === 'photos' ? 'cloud.offload.kindPhotos' : 'cloud.offload.kindDocs')
// „photos" ist ein Vergleichswert. Ein Schlüssel ist darum nur, was direkt
// hinter einem `?` oder `:` steht — oder das Argument ganz allein ausmacht.
function schluesselAusArgument(arg) {
  if (/[`([{]/.test(arg)) return [];
  const nur = arg.trim();
  if (/^(['"])[^'"\n]+\1$/.test(nur)) return [nur.slice(1, -1)];
  const out = [];
  const re = /([?:])\s*(['"])([^'"\n]+)\2/g;
  let m;
  while ((m = re.exec(arg)) !== null) out.push(m[3]);
  return out;
}

// Zeilennummer aus einer Zeichen-Position — die Zeilenanfänge werden je Datei
// EINMAL gesammelt. Über `slice(0, i).split("\n")` je Treffer wäre der Test auf
// den großen Bildschirm-Dateien quadratisch langsam.
function zeilenAnfaenge(src) {
  const out = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") out.push(i + 1);
  return out;
}
function zeileVon(anfaenge, pos) {
  let lo = 0, hi = anfaenge.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; anfaenge[mid] <= pos ? (lo = mid) : (hi = mid - 1); }
  return lo + 1;
}

const dateien = SCAN_DIRS.flatMap((d) => sammleDateien(d));
const fehlend = [];
let geprueft = 0;

for (const datei of dateien) {
  const rel = path.relative(root, datei);
  if (FREMDES_T.has(rel)) continue;
  const src = readFileSync(datei, "utf8");
  const anfaenge = zeilenAnfaenge(src);
  let m;
  T_AUFRUF.lastIndex = 0;
  while ((m = T_AUFRUF.exec(src)) !== null) {
    const klammerAuf = m.index + m[0].length - 1;
    const { ganz, erstesArgument } = zerlegeAufruf(src, klammerAuf);
    const keys = schluesselAusArgument(erstesArgument);
    if (keys.length === 0) continue;
    geprueft += keys.length;
    const offen = keys.filter((k) => !trifft(k));
    if (offen.length === 0) continue;
    if (/\bdefaultValue\b/.test(ganz)) continue;
    for (const k of offen) fehlend.push(`${k} — ${rel}:${zeileVon(anfaenge, klammerAuf)}`);
  }
}

// ── 1) Kein Aufruf ohne Schlüssel ───────────────────────────────────────────
if (fehlend.length > 0) {
  console.error("\n  Diese Aufrufe treffen keinen Schlüssel in de.json — der Nutzer");
  console.error("  liest den rohen Schlüsselnamen auf dem Bildschirm:\n");
  for (const f of fehlend) console.error(`    ${f}`);
  console.error("\n  Zu tun: den Text in src/i18n/locales/de.json anlegen (nur `de`,");
  console.error("  die anderen Sprachen zieht der Wartungs-Loop nach) — oder, wenn der");
  console.error("  Schlüssel nur vertippt ist, den Aufruf auf den vorhandenen drehen.");
  console.error("  Heißt `t` an dieser Stelle NICHT i18next, gehört die Datei mit Grund");
  console.error("  in FREMDES_T oben.\n");
}
ok(fehlend.length === 0, `alle t('…')-Aufrufe treffen einen Schlüssel — ohne Treffer: ${fehlend.length}`);

// ── 2) Der Prüfpunkt darf nicht still leerlaufen ────────────────────────────
// Bricht die Suche (Regex verstellt, Ordner umbenannt), findet sie NICHTS und
// wäre damit für immer grün, ohne je wieder etwas zu prüfen. Die Untergrenze
// liegt weit unter dem Bestand (Stand 1048b: ~6350 Aufrufe in ~200 Dateien) —
// sie schlägt nur an, wenn die Messung selbst kaputt ist.
ok(dateien.length > 100, `App-Dateien durchsucht: ${dateien.length}`);
ok(geprueft > 3000, `feste t('…')-Aufrufe gefunden: ${geprueft}`);

// ── 3) Die Auflösung selbst ─────────────────────────────────────────────────
// Ein Prüfpunkt, der alles durchwinkt, ist keiner. Darum drei Proben: ein
// vorhandener Schlüssel, eine Zahlform (steht in de.json NUR als `_one`/`_other`,
// der Code ruft die Grundform) und ein erfundener.
//
// Die zwei echten Schlüssel kommen aus der Datei selbst statt fest im Test zu
// stehen: sonst reißt das Löschen genau dieses einen Textes die Probe mit um,
// und der Test meldete einen Fehler, den es nicht gibt.
const [ersterSchluessel] = schluessel;
const zahlformBasis = [...schluessel]
  .map((k) => /^(.+)_one$/.exec(k)?.[1])
  .find((b) => b && !schluessel.has(b));

ok(trifft(ersterSchluessel), `vorhandener Schlüssel wird erkannt (${ersterSchluessel})`);
ok(zahlformBasis !== undefined && trifft(zahlformBasis), `Zahlform wird erkannt (${zahlformBasis} über _one)`);
ok(!trifft("common.diesenSchluesselGibtEsNicht"), "erfundener Schlüssel wird NICHT erkannt");

// ── 4) Platzhalter mit doppelter Klammer ────────────────────────────────────
// i18next setzt nur `{{name}}` ein. Ein `{name}` bleibt roh stehen — der Nutzer
// liest „der Pfad {prefix}" statt „der Pfad /minio" (2996, rot in 2952fn).
const einfacheKlammer = [];
(function werte(obj, prefix = "") {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") werte(v, key);
    else if (typeof v === "string" && /(?<!\{)\{[A-Za-z_][A-Za-z0-9_]*\}(?!\})/.test(v)) einfacheKlammer.push(key);
  }
})(JSON.parse(readFileSync(path.join(root, "src/i18n/locales/de.json"), "utf8")));
for (const k of einfacheKlammer) console.error(`    {x} statt {{x}}: ${k}`);
ok(einfacheKlammer.length === 0, `kein Platzhalter mit einfacher Klammer in de.json — gefunden: ${einfacheKlammer.length}`);

console.log(`\n${fail === 0 ? "OK" : "FEHLER"}: ${pass} bestanden, ${fail} fehlgeschlagen · ${geprueft} Aufrufe in ${dateien.length} Dateien geprüft`);
process.exit(fail === 0 ? 0 : 1);
