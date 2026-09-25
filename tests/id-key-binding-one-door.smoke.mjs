// Cover sheet 1949 step D — "does this key belong to this id?" has ONE
// answer, and nobody rolls it by hand any more.
//
// THE FINDING (1707ai -> 1949a/c): the guardian showed 17 identical lines
// `[483h] guardian_delivery_ack: Schlüssel passt nicht zum Kind — verworfen`.
// The child's ack arrived and was discarded at the ownership check. The cause
// was no foreign key but a SPELLING: the check compared
// `deriveDeviceIdFromJwk(jwk) !== childId` character by character, while a
// legacy id carries the same 12 hash bytes in `AC-` groups and upper case. The
// app's canonical answer (`isKeySelfCertifying`) and the server's
// (`deviceIdSelfCertifies`) normalise both sides and say yes.
//
// WHY A GUARD AND NOT A THIRD BOLT (**A20**): that was the third round on the
// same mechanics. The design changes in that the canonical answer is not only
// RIGHT but the only way to ask the question. Making it fully impossible
// (**S12**) is not honest here: `deriveDeviceIdFromJwk` must stay exported,
// because it also COMPUTES what nobody claimed (account anchor, founder anchor,
// fingerprint memo) — a type bolt against the comparison would either fail (a
// branded string stays comparable with `string`) or force every one of those
// computing callers into a wrapper. What remains is this run: it fires at BUILD
// time, not on inspection.
//
// CHECKED (pure arithmetic, no browser, no network):
//   1. The counter-direction first: the canonical answer exists and is used.
//      A run in which everything is allowed would be trivially green.
//   2. No raw comparison: a value that comes from `deriveDeviceIdFromJwk` /
//      `deriveDeviceId` is nowhere in `src/` held with `===`/`!==` against
//      something else — neither via an intermediate variable nor directly in
//      the expression.
//   3. The arithmetic stands once: the length/normalisation rule
//      (`length === 24` beside `deviceIdHex`) stands exactly in
//      `learned-identity-keys.ts` and nowhere else in `src/`.
//   4. The canonical answer itself is RUN (2373c): the scan in 2 exempts its
//      home, so a raw compare moved INTO `deviceIdSelfCertifies` /
//      `isKeySelfCertifying` would pass 1-3. Here the real functions get a
//      real key and its id in the legacy `AC-` upper-case spelling (the 1949
//      case) and must say yes; a foreign key, a 48-bit id and a
//      one-character-off id must say no.
//
// Run:  npx tsx tests/id-key-binding-one-door.smoke.mjs

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
    warnPoint(false, `${HEIMAT}: \`isKeySelfCertifying\` ist nicht (mehr) hier exportiert.`
        + `\n       Dieser Wächter misst gegen genau diese eine Stelle — zieht sie um,`
        + `\n       zieht HEIMAT mit um, sonst misst er ab sofort nichts.`);
  }
  if (!/export function deviceIdSelfCertifies\(/.test(heimat)) {
    warnPoint(false, `${HEIMAT}: \`deviceIdSelfCertifies\` ist nicht (mehr) hier exportiert.`
        + `\n       Die Arithmetik gehört neben die jwk-Tür, sonst hat die Frage zwei Antworten.`);
  }
  const nutzer = alle.filter((f) => {
    const rel = relative(ROOT, f).replace(/\\/g, '/');
    if (rel === HEIMAT) return false;
    return /isKeySelfCertifying|deviceIdSelfCertifies/.test(nurCode(readFileSync(f, 'utf8')));
  });
  if (nutzer.length < 5) {
    warnPoint(false, `nur ${nutzer.length} Datei(en) in src/ stellen die Frage über die kanonische Antwort.`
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
      warnPoint(false, `${rel}:${zeile}\n       ${m[0].trim().slice(0, 100)}`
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
        warnPoint(false, `${rel}:${j + 1}\n       ${zeilen[j].trim().slice(0, 100)}`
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
    warnPoint(false, `${HEIMAT}: die 24-Hex-Regel steht nicht (mehr) hier.`
        + `\n       Ohne sie misst dieser Punkt nichts.`);
  }
  for (const t of fremd) {
    warnPoint(false, `${t}\n       → Die 24-Hex-Regel der Arego-Kennung steht ein zweites Mal.`
        + `\n         Eine Kopie stimmt bis zur ersten Änderung (**A22**) — ruf`
        + `\n         \`deviceIdSelfCertifies\` / \`isKeySelfCertifying\` auf.`);
  }
  console.log(`   ${traeger.length} Trägerzeile(n), davon ${fremd.length} außerhalb der Heimat.`);
}

// ── 4) The canonical answer itself, run on a real key ───────────────────────
// Sections 1-3 read source and exempt HEIMAT; this one drives it. A raw
// `derived === claimed` inside the home keeps every line above green and
// discards exactly the acks 1949 lost — the legacy spelling below is that ack.
console.log('4) The canonical answer, run: same bytes in another spelling count');
{
  const { isKeySelfCertifying, deviceIdSelfCertifies } = await import('../src/app/lib/learned-identity-keys.ts');
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
  const own = (await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk;
  const foreign = (await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk;
  const id = await deriveDeviceIdFromJwk(own);
  const legacy = 'AC-' + id.toUpperCase().match(/.{1,4}/g).join('-');
  const offByOne = id.slice(0, -1) + (id.endsWith('0') ? '1' : '0');
  const expect = (got, want, what) => { if (got !== want) melde(`${HEIMAT}: ${what} — got ${got}, expected ${want}`); };
  expect(/^[0-9a-f]{24}$/.test(id), true, 'counter-probe: the derived id is 24 lower-case hex (the stage is real)');
  expect(await isKeySelfCertifying(id, own), true, 'isKeySelfCertifying(own id, own key)');
  expect(await isKeySelfCertifying(legacy, own), true, `isKeySelfCertifying("${legacy}", own key) — same bytes, legacy spelling (1949)`);
  expect(deviceIdSelfCertifies(id, legacy), true, 'deviceIdSelfCertifies(derived, legacy spelling)');
  expect(deviceIdSelfCertifies(legacy, id), true, 'deviceIdSelfCertifies(legacy spelling, canonical)');
  expect(await isKeySelfCertifying(id, foreign), false, 'isKeySelfCertifying(own id, FOREIGN key)');
  expect(await isKeySelfCertifying(offByOne, own), false, 'isKeySelfCertifying(id one character off, own key)');
  expect(await isKeySelfCertifying(id.slice(0, 12), own), false, 'isKeySelfCertifying(48-bit id, own key) — switched off (374)');
  expect(deviceIdSelfCertifies(id, id.slice(0, 12)), false, 'deviceIdSelfCertifies(derived, 48-bit claim)');
  console.log(`   id ${id} / ${legacy} checked.`);
}

if (fehler > 0) {
  console.error(`\nROT: ${fehler} Stelle(n) umgehen die kanonische Antwort.`);
  process.exit(1);
}
console.log('\nOK: „gehört dieser Schlüssel zu dieser Kennung?" hat genau eine Antwort.');
