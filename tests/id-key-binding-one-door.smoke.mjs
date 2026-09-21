// Deckblatt 1949 Schritt D — „gehört dieser Schlüssel zu dieser Kennung?" hat
// EINE Antwort, und niemand rollt sie mehr von Hand.
//
// DER BEFUND (1707ai → 1949a/c): Beim Verwalter standen 17 wortgleiche Zeilen
// `[483h] guardian_delivery_ack: Schlüssel passt nicht zum Kind — verworfen`.
// Die Quittung des Kindes kam an und wurde beim Eigentums-Nachweis verworfen.
// Die Ursache war kein fremder Schlüssel, sondern eine SCHREIBWEISE: die Prüfung
// verglich `deriveDeviceIdFromJwk(jwk) !== childId` Zeichen für Zeichen, während
// eine Bestands-Kennung dieselben 12 Hash-Bytes in `AC-`-Gruppen und Großschrift
// trägt. Die kanonische Antwort der App (`isKeySelfCertifying`) und die des
// Servers (`deviceIdSelfCertifies`) normalisieren beide Seiten und sagen ja.
//
// WARUM EIN WÄCHTER UND KEIN DRITTER BOLZEN (**A20**): das war die dritte Runde
// an derselben Räum-Mechanik. Die Bauform ändert sich damit, dass die kanonische
// Antwort nicht nur RICHTIG, sondern der einzige Weg ist, die Frage zu stellen.
// Ganz unmöglich machen (**S12**) geht hier nicht ehrlich: `deriveDeviceIdFromJwk`
// muss exportiert bleiben, weil es auch AUSRECHNET, was niemand behauptet hat
// (Konto-Anker, Gründer-Anker, Fingerabdruck-Memo) — ein Typ-Riegel gegen den
// Vergleich fiele entweder durch (eine Marken-Zeichenkette bleibt mit `string`
// vergleichbar) oder er zwänge jeden dieser Rechen-Aufrufer in eine Hülle. Was
// bleibt, ist dieser Lauf: er schlägt beim BAUEN an, nicht beim Nachschauen.
//
// GEPRÜFT WIRD (rein rechnerisch, kein Browser, kein Netz):
//   1. Die Gegenrichtung zuerst: die kanonische Antwort ist überhaupt da und
//      wird benutzt. Ein Lauf, in dem alles erlaubt ist, wäre trivial grün.
//   2. Kein roher Vergleich: ein Wert, der aus `deriveDeviceIdFromJwk` /
//      `deriveDeviceId` kommt, wird nirgends in `src/` mit `===`/`!==` gegen
//      etwas anderes gehalten — weder über eine Zwischen-Variable noch direkt
//      im Ausdruck.
//   3. Die Arithmetik steht einmal: die Längen-/Normalisierungs-Regel
//      (`length === 24` neben `deviceIdHex`) steht genau in
//      `learned-identity-keys.ts` und sonst nirgends in `src/`.
//
// Lauf:  npx tsx tests/id-key-binding-one-door.smoke.mjs

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

/** Die eine Datei, in der die Antwort WOHNT — sie darf rechnen. */
const HEIMAT = 'src/app/lib/learned-identity-keys.ts';

/** Die Ableitungen, deren Ergebnis eine Kennung IST (nicht eine behauptete). */
const ABLEITUNG = /deriveDeviceIdFromJwk|deriveDeviceId\b/;

let fehler = 0;
function melde(text) {
  fehler++;
  console.error(`  ROT: ${text}`);
}

function dateien(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...dateien(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Kommentare und Zeichenketten weg — sonst zählt die Prosa mit (CC Contents,
 *  Falle „ein Bezeichner-Zähler über Quelltext zählt die Prosa mit"). */
function nurCode(txt) {
  let out = '';
  let i = 0;
  const n = txt.length;
  while (i < n) {
    const c = txt[i];
    const c2 = txt[i + 1];
    if (c === '/' && c2 === '/') {
      while (i < n && txt[i] !== '\n') { i++; }
      continue;
    }
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(txt[i] === '*' && txt[i + 1] === '/')) { out += txt[i] === '\n' ? '\n' : ' '; i++; }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < n && txt[i] !== quote) {
        if (txt[i] === '\\') i++;
        else if (txt[i] === '\n') out += '\n';
        i++;
      }
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const alle = dateien(SRC);

// ── 1) Die Gegenrichtung: die kanonische Antwort steht und wird benutzt ──────
console.log('1) Die kanonische Antwort steht und wird benutzt');
{
  const heimat = readFileSync(join(ROOT, HEIMAT), 'utf8');
  if (!/export async function isKeySelfCertifying\(/.test(heimat)) {
    melde(`${HEIMAT}: \`isKeySelfCertifying\` ist nicht (mehr) hier exportiert.`
        + `\n       Dieser Wächter misst gegen genau diese eine Stelle — zieht sie um,`
        + `\n       zieht HEIMAT mit um, sonst misst er ab sofort nichts.`);
  }
  if (!/export function deviceIdSelfCertifies\(/.test(heimat)) {
    melde(`${HEIMAT}: \`deviceIdSelfCertifies\` ist nicht (mehr) hier exportiert.`
        + `\n       Die Arithmetik gehört neben die jwk-Tür, sonst hat die Frage zwei Antworten.`);
  }
  const nutzer = alle.filter((f) => {
    const rel = relative(ROOT, f).replace(/\\/g, '/');
    if (rel === HEIMAT) return false;
    return /isKeySelfCertifying|deviceIdSelfCertifies/.test(nurCode(readFileSync(f, 'utf8')));
  });
  if (nutzer.length < 5) {
    melde(`nur ${nutzer.length} Datei(en) in src/ stellen die Frage über die kanonische Antwort.`
        + `\n       Das ist zu wenig, um einen grünen Punkt 2 zu glauben — ein Baum, in dem`
        + `\n       niemand mehr fragt, hat auch keinen rohen Vergleich.`);
  }
  console.log(`   ${nutzer.length} Datei(en) fragen über die kanonische Antwort.`);
}

// ── 2) Kein roher Vergleich gegen einen abgeleiteten Wert ───────────────────
console.log('2) Kein roher Vergleich gegen einen abgeleiteten Wert');
{
  let geprueft = 0;
  for (const datei of alle) {
    const rel = relative(ROOT, datei).replace(/\\/g, '/');
    if (rel === HEIMAT) continue;
    const roh = readFileSync(datei, 'utf8');
    if (!ABLEITUNG.test(roh)) continue;
    geprueft++;
    const code = nurCode(roh);

    // a) Direkt im Ausdruck: `... === await deriveDeviceIdFromJwk(x)` und umgekehrt.
    const direkt = /(?:===|!==)\s*(?:await\s+)?derive(?:DeviceIdFromJwk|DeviceId)\s*\(|derive(?:DeviceIdFromJwk|DeviceId)\s*\([^;]*?\)\s*(?:===|!==)/g;
    for (const m of code.matchAll(direkt)) {
      const zeile = code.slice(0, m.index).split('\n').length;
      melde(`${rel}:${zeile}\n       ${m[0].trim().slice(0, 100)}`
          + `\n       → Roher Vergleich gegen eine abgeleitete Kennung. Nimm`
          + `\n         \`isKeySelfCertifying(kennung, jwk)\` (jwk in der Hand) oder`
          + `\n         \`deviceIdSelfCertifies(abgeleitet, behauptet)\` (schon abgeleitet).`);
    }

    // b) Über eine Zwischen-Variable: erst zugewiesen, dann verglichen.
    //    Die Reichweite ist der BLOCK, in dem die Variable steht — gezählt über
    //    die Klammer-Tiefe, vom Bindungs-Punkt bis dorthin, wo der Block zugeht.
    //    Ohne diese Grenze meldete der Lauf jeden gleichnamigen Vergleich
    //    irgendwo sonst in derselben Datei (gemessen: 8 Fehlalarme, u.a.
    //    `d.deviceId === self` in `identity.ts`, wo `deviceId` eine EIGENSCHAFT
    //    eines fremden Eintrags ist und mit der Ableitung nichts zu tun hat).
    //    Ein Eigenschafts-Zugriff (`x.name`) zählt darum auch nie mit.
    const zeilen = code.split('\n');
    const tiefen = [];
    let tiefe = 0;
    for (const z of zeilen) {
      tiefen.push(tiefe);
      for (const ch of z) { if (ch === '{') tiefe++; else if (ch === '}') tiefe--; }
    }
    const BINDUNG = /(?:(?:const|let|var)\s+|^\s*)([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*(?:await\s+)?derive(?:DeviceIdFromJwk|DeviceId)\s*\(/;
    for (let i = 0; i < zeilen.length; i++) {
      const b = zeilen[i].match(BINDUNG);
      if (!b) continue;
      const name = b[1];
      const heimtiefe = tiefen[i];
      const vergleich = new RegExp(`(?:(?<![.\\w$])${name}\\s*(?:===|!==)|(?:===|!==)\\s*(?<![.\\w$])${name}(?![\\w$]))`);
      for (let j = i; j < zeilen.length && tiefen[j] >= heimtiefe; j++) {
        if (j > i && BINDUNG.test(zeilen[j])) break; // neu belegt → andere Frage
        if (!vergleich.test(zeilen[j])) continue;
        melde(`${rel}:${j + 1}\n       ${zeilen[j].trim().slice(0, 100)}`
            + `\n       → \`${name}\` kommt aus einer Ableitung und wird roh verglichen.`
            + `\n         Dasselbe Missverhältnis, das 1949 die Quittungen verworfen hat.`);
      }
    }
  }
  console.log(`   ${geprueft} Datei(en) mit einer Ableitung geprüft.`);
}

// ── 3) Die Arithmetik steht genau einmal ────────────────────────────────────
console.log('3) Die Längen-/Normalisierungs-Regel steht genau einmal');
{
  const traeger = [];
  for (const datei of alle) {
    const zeilen = nurCode(readFileSync(datei, 'utf8')).split('\n');
    for (let i = 0; i < zeilen.length; i++) {
      if (/\.length\s*(?:===|!==)\s*24|24\s*(?:===|!==)\s*[\w.$]*\.length/.test(zeilen[i])) {
        traeger.push(`${relative(ROOT, datei).replace(/\\/g, '/')}:${i + 1}`);
      }
    }
  }
  const fremd = traeger.filter((t) => !t.startsWith(HEIMAT + ':'));
  if (!traeger.some((t) => t.startsWith(HEIMAT + ':'))) {
    melde(`${HEIMAT}: die 24-Hex-Regel steht nicht (mehr) hier.`
        + `\n       Ohne sie misst dieser Punkt nichts.`);
  }
  for (const t of fremd) {
    melde(`${t}\n       → Die 24-Hex-Regel der Arego-Kennung steht ein zweites Mal.`
        + `\n         Eine Kopie stimmt bis zur ersten Änderung (**A22**) — ruf`
        + `\n         \`deviceIdSelfCertifies\` / \`isKeySelfCertifying\` auf.`);
  }
  console.log(`   ${traeger.length} Trägerzeile(n), davon ${fremd.length} außerhalb der Heimat.`);
}

if (fehler > 0) {
  console.error(`\nROT: ${fehler} Stelle(n) umgehen die kanonische Antwort.`);
  process.exit(1);
}
console.log('\nOK: „gehört dieser Schlüssel zu dieser Kennung?" hat genau eine Antwort.');
