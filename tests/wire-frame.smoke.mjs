// Der schlanke Umschlag am Datenkanal (Deckblatt 1835, Card 0.70).
//
// Was ein Foto auf der Leitung kostet, misst `tests/wire-envelope.spec.ts` an
// zwei echten Geräten. Hier steht, was dort nur eine Stichprobe waere: dass das
// Format selbst VERLUSTFREI ist — fuer jede Zeichenkette, nicht nur fuer ein Foto.
//
// WAS DIESER LAUF PRUEFT:
//
//  1) RUNDLAUF, ZEICHEN FUER ZEICHEN. `unpackPlaintext(packPlaintext(t, typ))`
//     gibt genau `t` und `typ` zurueck — ueber viele erzeugte Eingaben (JSON mit
//     Base64-Feldern jeder Laenge, Daten-URLs, Umlaute, Emoji, Steuerzeichen)
//     und die Grenzfaelle, an denen eine Strecken-Suche falsch schneiden kann:
//     Laengen um die Schwelle, `=`/`==`, Base64, das beim Rueckweg ANDERS
//     herauskaeme (nicht-kanonische Fuellbits), ein JSON-Escape direkt vor einer
//     Strecke (`\n` + Base64 — das `n` gehoert zum Alphabet), und eine einzelne
//     Haelfte eines UTF-16-Zeichenpaars, die UTF-8 nicht tragen kann.
//  2) ES WIRD WIRKLICH GESPART. Ein Datei-Stueck (14 000 Base64-Zeichen im JSON)
//     wird zu seinen 10 500 Bytes plus Kopf, nicht zu 14 000.
//  3) KURZES BLEIBT TEXT. Unter der Schwelle wird nichts umgepackt.
//  4) KAPUTTES WIRD ABGEWIESEN, nicht still gedeutet: abgeschnittener Klartext,
//     unbekannte Abschnitt-Art, unbekannte Rahmen-Fassung, zu kurzer Rahmen.
//
// Laeuft als:  npx tsx tests/wire-frame.smoke.mjs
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
