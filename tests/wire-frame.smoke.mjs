// The slim envelope on the data channel (cover sheet 1835, Card 0.70).
//
// What a photo costs on the line is measured by `tests/wire-envelope.spec.ts`
// between two real devices. Here stands what would only be a sample there: that
// the format itself is LOSSLESS — for every string, not only for a photo.
//
// WHAT THIS RUN CHECKS:
//
//  1) ROUND TRIP, CHARACTER FOR CHARACTER. `unpackPlaintext(packPlaintext(t, type))`
//     gives back exactly `t` and `type` — over many generated inputs (JSON with
//     base64 fields of every length, data URLs, umlauts, emoji, control
//     characters) and the edge cases where a run search can cut wrongly:
//     lengths around the threshold, `=`/`==`, base64 that would come back
//     DIFFERENTLY (non-canonical fill bits), a JSON escape right before a run
//     (`\n` + base64 — the `n` belongs to the alphabet), and a lone half of a
//     UTF-16 pair, which UTF-8 cannot carry.
//  2) IT REALLY SAVES. A file chunk (14 000 base64 characters in JSON) becomes
//     its 10 500 bytes plus header, not 14 000.
//  3) SHORT STAYS TEXT. Below the threshold nothing is repacked.
//  3b) The threshold is pinned as a number (2373c): runs of 64 characters and
//      more travel as bytes, shorter ones stay text — measured on the packing,
//      not read from the module's own constant.
//  4) BROKEN INPUT IS REJECTED, not silently interpreted: truncated plaintext,
//     unknown section kind, unknown frame version, too short a frame.
//
// Run as:  npx tsx tests/wire-frame.smoke.mjs
import assert from 'node:assert/strict';
import {
  BASE64_RUN_MIN,
  COMPACT_WIRE_VERSION,
  bytesToBase64,
  decodeFrame,
  encodeFrame,
  packPlaintext,
  packPlaintextChecked,
  unpackPlaintext,
} from '../src/app/lib/wire-frame.ts';

let failed = 0;
let passed = 0;
function ok(cond, msg) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}
function wirft(fn, msg) {
  let geworfen = false;
  try { fn(); } catch { geworfen = true; }
  ok(geworfen, msg);
}

// Fester Zufall — ein roter Lauf ist wiederholbar.
let seed = 0x1835;
function rnd(n) {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
}
function zufallsBytes(n) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = rnd(256);
  return b;
}
const b64 = (n) => bytesToBase64(zufallsBytes(n));

function rundlauf(text, appType, msg) {
  let t, a;
  try {
    ({ text: t, appType: a } = unpackPlaintext(packPlaintext(text, appType)));
  } catch (err) {
    ok(false, `${msg}: Rundlauf wirft (${err.message})`);
    return;
  }
  ok(t === text, `${msg}: Text kommt Zeichen fuer Zeichen zurueck`);
  ok(a === (appType ? appType : null), `${msg}: App-Typ kommt zurueck`);
  // Die Probe am Ganzen darf keinen echten Klartext abweisen — sonst ginge
  // still wieder alles im alten, dreimal so grossen Format hinaus.
  ok(packPlaintextChecked(text, appType) !== null, `${msg}: die Probe am Ganzen nimmt ihn an`);
}

// ── 1. Rundlauf ─────────────────────────────────────────────────────────────
console.log('── 1. Rundlauf ──');

rundlauf('', undefined, 'leer, ohne Typ');
rundlauf('', 'file', 'leer, mit Typ');
rundlauf('Hallo Ben, wie geht es dir?', undefined, 'kurzer Text');
rundlauf('Grüße aus Köln — 👋🏽 ẞ \u0000\u0001\u001f "Zitat" \\ Ende', 'msg_edit', 'Umlaute, Emoji, Steuerzeichen');

// Die Grenzfaelle der Strecken-Suche.
for (let n = Math.max(1, BASE64_RUN_MIN - 6); n <= BASE64_RUN_MIN + 10; n++) {
  const s = 'A'.repeat(n);
  rundlauf(`{"x":"${s}"}`, 'file', `Strecke aus ${n} Zeichen ohne Fuellung`);
  rundlauf(`${s}`, undefined, `Strecke aus ${n} Zeichen am Rand`);
  rundlauf(`${s}=`, undefined, `Strecke aus ${n} Zeichen + "="`);
  rundlauf(`${s}==`, undefined, `Strecke aus ${n} Zeichen + "=="`);
  rundlauf(`${s}===`, undefined, `Strecke aus ${n} Zeichen + "==="`);
}
// Nicht-kanonische Fuellbits: "QR==" ist gueltiges Base64, zurueck kaeme "QQ==".
rundlauf(`{"d":"${'Q'.repeat(BASE64_RUN_MIN)}QR=="}`, 'file', 'nicht-kanonische Fuellbits');
rundlauf(`${'Q'.repeat(BASE64_RUN_MIN + 1)}R=`, undefined, 'nicht-kanonisch mit einem "="');
// Ein JSON-Escape direkt vor einer Strecke: das `n` aus `\n` gehoert zum Alphabet.
rundlauf(JSON.stringify({ t: `Zeile\n${b64(3000)}` }), undefined, 'Escape direkt vor der Strecke');
rundlauf(JSON.stringify({ t: 'x' }).replace('x', `\\u00e4${b64(3000)}`), undefined, 'JSON-Escape \\u00e4 direkt vor der Strecke');
// Eine einzelne Haelfte eines UTF-16-Zeichenpaars: UTF-8 kann sie nicht tragen,
// sie muss trotzdem genau so ankommen — auch direkt neben einer Strecke.
rundlauf('a\ud800b', 'msg_edit', 'einzelne hohe Haelfte');
rundlauf('\udc00 am Anfang', undefined, 'einzelne tiefe Haelfte am Anfang');
rundlauf(`\ud83d${b64(3000)}\ude00 ${'ä'.repeat(9000)}\ud800`, 'file', 'Haelften rund um eine Strecke, langes Stueck');
rundlauf('ok 👋 \ud800', undefined, 'gueltiges Paar neben einer einzelnen Haelfte');
// U+FEFF am Anfang eines Abschnitts: `TextDecoder` verschluckt es, wenn man ihn laesst.
rundlauf('\ufeffam Anfang', undefined, 'U+FEFF ganz vorn');
rundlauf(JSON.stringify({ _t: 'msg', id: 'x', text: `${'A'.repeat(64)}\ufeffhallo` }), undefined, 'U+FEFF direkt hinter einer Strecke');
rundlauf(`${b64(900)}\ufeff\ufeff${b64(900)}\ufeff`, 'file', 'U+FEFF zwischen und hinter Strecken');
// Mehrere Strecken, Daten-URL, Schraegstrich und Plus im Alphabet.
rundlauf(JSON.stringify({ _t: 'file', fileData: `data:image/png;base64,${b64(5000)}`, other: b64(900), k: '+/+/' }), undefined, 'Daten-URL und zweite Strecke');

// Erzeugte Datei-Stuecke und Nachrichten, wie der Absender sie baut.
for (let i = 0; i < 300; i++) {
  const n = rnd(20000);
  const data = b64(n);
  const felder = [
    JSON.stringify({ _t: 'file_chunk', chunkId: `f-${i}`, idx: i, data }),
    JSON.stringify({ _t: 'group_file_chunk', chunkId: `g-${i}`, idx: i, data, extra: 'Grüße 👋' }),
    JSON.stringify({ _t: 'msg', id: `m-${i}`, text: `Text ${i} ${'ä'.repeat(rnd(40))} ${data.slice(0, rnd(200))}` }),
    data,
  ];
  const typ = ['file', 'attachment_chunk', undefined, 'history_restore_chunk'][i % 4];
  for (const f of felder) rundlauf(f, typ, `erzeugt #${i} (${n} Byte)`);
}

// ── 2. Es wird wirklich gespart ─────────────────────────────────────────────
console.log('── 2. Ersparnis ──');
{
  const data = b64(10500);
  ok(data.length === 14000, 'Anker: das Stueck hat 14 000 Base64-Zeichen');
  const plain = JSON.stringify({ _t: 'file_chunk', chunkId: 'f-1835', idx: 42, data });
  const packed = packPlaintext(plain, 'file');
  const utf8 = new TextEncoder().encode(plain).length;
  console.log(`  Datei-Stueck: Klartext ${utf8} Byte als Text, ${packed.length} Byte gepackt`);
  ok(packed.length > 10500, 'Anker: die 10 500 Bytes sind noch da');
  ok(packed.length <= 10500 + 100, 'das Stueck kostet hoechstens 100 Byte ueber seinen Bytes');
}

// ── 3. Kurzes bleibt Text ───────────────────────────────────────────────────
console.log('── 3. Kurzes bleibt Text ──');
{
  // Ein Abschnitt kostet: 1 Byte Art + die Laenge als LEB128 + seine Bytes.
  const abschnitt = (n) => 1 + (n < 128 ? 1 : n < 16384 ? 2 : 3) + n;
  const kurz = 'A'.repeat(BASE64_RUN_MIN - 4);
  const plain = JSON.stringify({ id: kurz });
  const packed = packPlaintext(plain, 'x');
  // 1 Byte Typ-Laenge + 1 Byte Typ + ein Text-Abschnitt.
  ok(packed.length === 1 + 1 + abschnitt(plain.length), 'unter der Schwelle: ein einziger Text-Abschnitt');
  const lang = 'A'.repeat(BASE64_RUN_MIN);
  const packedLang = packPlaintext(lang);
  ok(packedLang.length === 1 + abschnitt((BASE64_RUN_MIN / 4) * 3), 'an der Schwelle: ein einziger Base64-Abschnitt');
  // Drei Zeichen zu viel: die ersten reisen als Bytes, der Rest als Text.
  const mitRest = packPlaintext('A'.repeat(BASE64_RUN_MIN + 3));
  ok(mitRest.length === 1 + abschnitt((BASE64_RUN_MIN / 4) * 3) + abschnitt(3), 'eine Strecke mit Rest: gekuerzt, der Rest bleibt Text');
}

// ── 3b. The threshold itself, in absolute numbers (2373c) ──────────────────
// Every check above reads `BASE64_RUN_MIN` from the module, so they move WITH
// it: raised to 128, runs of 64-127 characters silently travel as text again
// and 0/3 of this run went red. The contract is the number the module's own
// comment argues for — a run of 64 characters saves 16 bytes, shorter ids and
// keys stay text — so it is pinned here as a value, measured on the packing.
console.log('── 3b. The threshold, pinned ──');
{
  const section = (n) => 1 + (n < 128 ? 1 : n < 16384 ? 2 : 3) + n;
  const PINNED = 64;
  let asBytes = 0;
  let asText = 0;
  for (let n = PINNED; n < 2 * PINNED; n++) {
    const rest = n % 4;
    const want = 1 + section((n - rest) / 4 * 3) + (rest ? section(rest) : 0);
    if (packPlaintext('A'.repeat(n)).length === want) asBytes++;
  }
  ok(asBytes === PINNED, `runs of ${PINNED}-${2 * PINNED - 1} characters travel as bytes (${asBytes}/${PINNED})`);
  for (let n = 16; n < PINNED; n++) {
    if (packPlaintext('A'.repeat(n)).length === 1 + section(n)) asText++;
  }
  ok(asText === PINNED - 16, `runs of 16-${PINNED - 1} characters stay text (${asText}/${PINNED - 16})`);
}

// ── 4. Kaputtes wird abgewiesen ─────────────────────────────────────────────
console.log('── 4. Kaputtes wird abgewiesen ──');
{
  const packed = packPlaintext(JSON.stringify({ data: b64(3000) }), 'file');
  for (const cut of [0, 1, 3, 6, packed.length - 1]) {
    wirft(() => unpackPlaintext(packed.subarray(0, cut)), `abgeschnitten nach ${cut} Byte`);
  }
  const falscheArt = packed.slice();
  falscheArt[1 + 4] = 7; // die Art des ersten Abschnitts (hinter "file")
  wirft(() => unpackPlaintext(falscheArt), 'unbekannte Abschnitt-Art');
  wirft(() => packPlaintext('x', 'y'.repeat(256)), 'App-Typ ueber 255 Byte');

  const body = zufallsBytes(200);
  const frame = encodeFrame(3, body);
  ok(frame[0] === COMPACT_WIRE_VERSION && frame[1] === 3 && frame.length === 202, 'Rahmen: Fassung, Typ, Chiffretext');
  const back = decodeFrame(frame.buffer);
  ok(back.type === 3 && bytesToBase64(back.body) === bytesToBase64(body), 'Rahmen: zurueck gelesen aus einem ArrayBuffer');
  const fremd = frame.slice();
  fremd[0] = COMPACT_WIRE_VERSION + 1;
  wirft(() => decodeFrame(fremd), 'Rahmen: unbekannte Fassung');
  wirft(() => decodeFrame(new Uint8Array([COMPACT_WIRE_VERSION, 1])), 'Rahmen: ohne Chiffretext');
  wirft(() => encodeFrame(256, body), 'Rahmen: Signal-Typ passt nicht in ein Byte');
}

console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
assert.equal(failed, 0, `${failed} Pruefungen fehlgeschlagen`);
assert.ok(passed >= 2000, `Anker: es wurde wirklich geprueft (${passed})`);
