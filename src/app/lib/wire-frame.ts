/**
 * Der schlanke Umschlag am Datenkanal (Card 0.70 in `0 App Module.md`).
 *
 * WARUM ES IHN GIBT: Bis hierhin ging jede Signal-Nachricht als Text über die
 * Leitung — `JSON.stringify({ t: 'sig', type, body })`, und `body` ist der
 * Chiffretext als Binär-Zeichenkette (ein Zeichen je Byte, so liefert ihn die
 * Signal-Bibliothek). JSON macht aus so einer Zeichenkette im Mittel 2,05 Byte
 * je Byte: die Hälfte der Werte wird in UTF-8 zu zwei Byte, die Steuerzeichen zu
 * `\u00xx`. Dateien lagen darunter noch einmal als Base64 im Klartext (4/3).
 * Zusammen hat ein 1-MiB-Foto 2 910 370 Byte gekostet, Faktor 2,776 — gemessen am
 * Datenkanal (mit einer Spec, die der Schnitt 2870a69d gelöscht hat).
 *
 * WAS SICH ÄNDERT — nur die Verpackung, nicht der Schutz (**S1**):
 *
 *  1. AUSSEN ein Binär-Rahmen statt Text:
 *
 *       [ Fassung (1 Byte) ][ Signal-Typ (1 Byte) ][ Chiffretext … ]
 *
 *  2. INNEN (das, was Signal verschlüsselt) ein Klartext, der Base64-Strecken
 *     als Bytes trägt:
 *
 *       [ Länge App-Typ (1 Byte) ][ App-Typ, UTF-8 ]
 *       dann Abschnitte:  [ Art (1 Byte) ][ Länge (LEB128) ][ Bytes ]
 *         Art 0 = Text (UTF-8)
 *         Art 1 = Base64-Strecke, als die Bytes, die sie bedeutet
 *         Art 2 = Text, der kein gültiges UTF-16 ist (eine einzelne Hälfte
 *                 eines Zeichenpaars) — als UTF-16-Codeeinheiten, weil UTF-8
 *                 so eine Hälfte nicht tragen kann
 *
 *     Der Empfänger setzt daraus GENAU die Zeichenkette zusammen, die der Absender
 *     hineingegeben hat — jede Base64-Strecke wird wieder zu ihrem Base64. Darum
 *     muss keiner der Empfangs-Zweige etwas davon wissen: ein Datei-Stück kommt
 *     dort als dasselbe JSON mit demselben `data` an wie vorher.
 *
 * VERLUSTFREI IST ES DURCH EINE PROBE AM GANZEN, NICHT DURCH HOFFNUNG: der
 * Absender packt (`packPlaintextChecked`), packt sofort wieder aus und vergleicht
 * mit dem, was er hineingab. Weicht auch nur ein Zeichen ab, geht der Rahmen im
 * alten Text-Format hinaus. Die Probe steht am Ganzen und nicht an den Teilen,
 * weil ein Teil-Beweis schon zweimal zu kurz war: eine Probe je Base64-Strecke
 * sah nicht, dass `TextDecoder` ein U+FEFF am Anfang eines Text-Abschnitts
 * verschluckt, und UTF-8 kann eine einzelne Hälfte eines UTF-16-Zeichenpaars
 * nicht tragen (beides Befunde der Prüfung, beides behoben). Die nächste
 * Eigenheit, die niemand kennt, fängt die Probe am Ganzen.
 *
 * WER IHN BEKOMMT: nur eine Gegenseite, die in ihrer Vorstellung
 * `compactWire: <Fassung>` angesagt hat (`p2p-manager.ts`). Ein älteres Gerät
 * sagt nichts an und bekommt weiter das alte Format — es liest einen Binär-Rahmen
 * nicht und würde ihn still verwerfen (**P16**). Ein neues Gerät liest beide.
 * Eine spätere Fassung sagt ihre Zahl an; gesendet wird nur, was die Gegenseite
 * angesagt hat.
 */

/**
 * Die Fassung dieses Umschlags — dieses Gerät schreibt genau sie. Angesagt wird
 * die höchste Fassung, die ein Gerät LIEST; wer eine spätere liest, liest die
 * früheren mit.
 */
export const COMPACT_WIRE_VERSION = 1;

/** Was `encryptForConn` liefert und `RTCDataChannel.send` nimmt: Text oder Binär-Rahmen. */
export type WireFrame = string | Uint8Array<ArrayBuffer>;

declare global {
  interface RTCDataChannel {
    /**
     * `send` nimmt zur Laufzeit Text wie Bytes; die DOM-Typen führen beides nur
     * als getrennte Überladungen, und eine Vereinigung passt auf keine davon.
     * Diese Überladung sagt dasselbe für `WireFrame`.
     */
    send(data: WireFrame): void;
  }
}

/**
 * Ab dieser Länge wird eine Base64-Strecke als Bytes getragen. Darunter lohnt es
 * nicht: ein Abschnitt kostet zwei bis vier Byte Kopf, eine Strecke von 64
 * Zeichen spart 16. Kurze Kennungen und Schlüssel bleiben damit Text.
 */
export const BASE64_RUN_MIN = 64;

const SEGMENT_TEXT = 0;
const SEGMENT_BASE64 = 1;
const SEGMENT_UTF16 = 2;
const MAX_APP_TYPE_BYTES = 255;

const encoder = new TextEncoder();
// `ignoreBOM: true` — sonst verschluckt `decode` ein U+FEFF am Anfang JEDES
// Abschnitts, also auch hinter jeder Base64-Strecke (Befund der Prüfung).
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function toBytes(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

/** Bytes → Base64, stückweise (ein `fromCharCode` über alles sprengt den Stapel). */
export function bytesToBase64(bytes: Uint8Array): string {
  const STEP = 8192;
  let bin = '';
  for (let i = 0; i < bytes.length; i += STEP) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP) as unknown as number[]);
  }
  return btoa(bin);
}

/** Binär-Zeichenkette (ein Zeichen je Byte) → Bytes; wirft bei einem Zeichen über 0xFF. */
export function binaryStringToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code > 0xff) throw new RangeError(`binary string: char code ${code}`);
    out[i] = code;
  }
  return out;
}

/**
 * Base64 → Bytes, aber nur, wenn der Rückweg Zeichen für Zeichen dieselbe
 * Strecke ergibt. Sonst `null` — die Strecke bleibt dann Text.
 */
function decodeBase64Exact(run: string): Uint8Array | null {
  let bin: string;
  try { bin = atob(run); } catch { return null; }
  const bytes = binaryStringToBytes(bin);
  return bytesToBase64(bytes) === run ? bytes : null;
}

type Run = { start: number; end: number; bytes: Uint8Array };

function isBase64Char(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2f;
}

/**
 * Die Base64-Strecken einer Zeichenkette: mindestens `BASE64_RUN_MIN` Zeichen aus
 * dem Alphabet, danach bis zu zwei `=`. Eine Strecke ohne `=` wird auf ein
 * Vielfaches von vier gekürzt (der Rest bleibt Text); eine mit `=` nimmt die
 * Rundlauf-Probe an oder nicht. Base64url (`-`/`_`) wird nicht gesucht — es
 * kommt bei uns nur in kurzen Schlüsseln vor.
 *
 * Eine Schleife statt eines regulären Ausdrucks: sie läuft jedes Zeichen genau
 * einmal ab. Das Muster `[…]{64,}` sprengte bei einer Strecke von einigen
 * Millionen Zeichen den Stapel und brauchte bei vielen Strecken knapp unter der
 * Schwelle rund 0,45 s je MB (Befund der Sicherheits-Prüfung).
 */
function base64Runs(text: string): Run[] {
  const runs: Run[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (!isBase64Char(text.charCodeAt(i))) { i++; continue; }
    const start = i;
    while (i < n && isBase64Char(text.charCodeAt(i))) i++;
    const alphabetEnd = i;
    while (i < n && i - alphabetEnd < 2 && text.charCodeAt(i) === 0x3d) i++;
    if (alphabetEnd - start < BASE64_RUN_MIN) continue;
    const end = i > alphabetEnd ? i : alphabetEnd - ((alphabetEnd - start) % 4);
    const bytes = decodeBase64Exact(text.slice(start, end));
    if (!bytes) continue;
    runs.push({ start, end, bytes });
  }
  return runs;
}

/** Ist jede Hälfte eines UTF-16-Zeichenpaars in einem Paar? Nur dann trägt UTF-8 den Text. */
function isWellFormed(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { i++; continue; }
      return false;
    }
    if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}

function utf16Units(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 * i] = c & 0xff;
    out[2 * i + 1] = c >> 8;
  }
  return out;
}

function fromUtf16Units(bytes: Uint8Array): string {
  if (bytes.length % 2 !== 0) throw new Error('compact plaintext: odd UTF-16 segment');
  const STEP = 8192;
  let out = '';
  for (let i = 0; i < bytes.length; i += 2 * STEP) {
    const units: number[] = [];
    for (let j = i; j < Math.min(bytes.length, i + 2 * STEP); j += 2) units.push(bytes[j] | (bytes[j + 1] << 8));
    out += String.fromCharCode(...units);
  }
  return out;
}

function varint(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return Uint8Array.from(out);
}

function readVarint(bytes: Uint8Array, pos: number): [number, number] {
  let value = 0;
  let factor = 1;
  for (let i = 0; i < 5; i++) {
    if (pos >= bytes.length) throw new Error('compact plaintext: truncated length');
    const b = bytes[pos++];
    value += (b & 0x7f) * factor;
    if ((b & 0x80) === 0) return [value, pos];
    factor *= 128;
  }
  throw new Error('compact plaintext: length too long');
}

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

/**
 * Den Klartext für Signal packen: App-Typ vorn, dann Text und Base64-Strecken
 * als Abschnitte. `unpackPlaintext` gibt genau `text` und `appType` zurück.
 */
export function packPlaintext(text: string, appType?: string): Uint8Array {
  const typeBytes = encoder.encode(appType ?? '');
  if (typeBytes.length > MAX_APP_TYPE_BYTES) throw new Error('compact plaintext: app type too long');
  const parts: Uint8Array[] = [Uint8Array.of(typeBytes.length), typeBytes];
  const pushSegment = (kind: number, bytes: Uint8Array) => {
    parts.push(Uint8Array.of(kind), varint(bytes.length), bytes);
  };
  const pushText = (piece: string) => {
    if (isWellFormed(piece)) pushSegment(SEGMENT_TEXT, encoder.encode(piece));
    else pushSegment(SEGMENT_UTF16, utf16Units(piece));
  };
  // Eine Strecke besteht nur aus ASCII-Zeichen — ihre Grenzen liegen darum nie
  // mitten in einem Zeichen aus zwei UTF-16-Hälften.
  let pos = 0;
  for (const run of base64Runs(text)) {
    if (run.start > pos) pushText(text.slice(pos, run.start));
    pushSegment(SEGMENT_BASE64, run.bytes);
    pos = run.end;
  }
  if (pos < text.length) pushText(text.slice(pos));
  return concat(parts);
}

/**
 * `packPlaintext` mit der Probe am Ganzen: nur wenn das Auspacken genau `text` und
 * `appType` ergibt, kommt der gepackte Klartext zurück — sonst `null`, und der
 * Aufrufer nimmt das alte Format.
 */
export function packPlaintextChecked(text: string, appType?: string): Uint8Array | null {
  let packed: Uint8Array;
  try { packed = packPlaintext(text, appType); } catch { return null; }
  try {
    const back = unpackPlaintext(packed);
    return back.text === text && back.appType === (appType ? appType : null) ? packed : null;
  } catch {
    return null;
  }
}

/** Gegenstück zu `packPlaintext`. Wirft bei einem kaputten oder abgeschnittenen Klartext. */
export function unpackPlaintext(data: ArrayBuffer | ArrayBufferView): { text: string; appType: string | null } {
  const bytes = toBytes(data);
  if (bytes.length < 1) throw new Error('compact plaintext: empty');
  const typeLength = bytes[0];
  if (1 + typeLength > bytes.length) throw new Error('compact plaintext: truncated app type');
  const appType = typeLength ? decoder.decode(bytes.subarray(1, 1 + typeLength)) : null;
  const pieces: string[] = [];
  let pos = 1 + typeLength;
  while (pos < bytes.length) {
    const kind = bytes[pos++];
    const [length, next] = readVarint(bytes, pos);
    pos = next;
    if (pos + length > bytes.length) throw new Error('compact plaintext: truncated segment');
    const segment = bytes.subarray(pos, pos + length);
    pos += length;
    if (kind === SEGMENT_TEXT) pieces.push(decoder.decode(segment));
    else if (kind === SEGMENT_BASE64) pieces.push(bytesToBase64(segment));
    else if (kind === SEGMENT_UTF16) pieces.push(fromUtf16Units(segment));
    else throw new Error(`compact plaintext: unknown segment kind ${kind}`);
  }
  return { text: pieces.join(''), appType };
}

/**
 * 3534d: an Olm message in the same frame. Signal's types are 1 (normal) and
 * 3 (pre-key), Olm's 0 and 1 — the frame carries Olm as 0x10 + its type, so
 * the two never meet in one byte. Only a peer whose bundle carries Olm keys
 * gets one (3534e); an older device never sees these types.
 */
export const OLM_FRAME_TYPE_PRE_KEY = 0x10;
export const OLM_FRAME_TYPE_NORMAL = 0x11;

/** The frame type for an Olm message type (0 pre-key, 1 normal). */
export function olmFrameType(olmType: number): number {
  if (olmType !== 0 && olmType !== 1) throw new Error(`compact frame: olm type ${olmType}`);
  return OLM_FRAME_TYPE_PRE_KEY + olmType;
}

/** The Olm message type of a frame type, or `null` for a Signal frame. */
export function olmTypeOfFrame(frameType: number): number | null {
  return frameType === OLM_FRAME_TYPE_PRE_KEY || frameType === OLM_FRAME_TYPE_NORMAL ? frameType - OLM_FRAME_TYPE_PRE_KEY : null;
}

/** Den äußeren Rahmen bauen: Fassung, Signal-Typ, Chiffretext. */
export function encodeFrame(signalType: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(signalType) || signalType < 0 || signalType > 0xff) {
    throw new Error(`compact frame: signal type ${signalType}`);
  }
  const out = new Uint8Array(2 + body.length);
  out[0] = COMPACT_WIRE_VERSION;
  out[1] = signalType;
  out.set(body, 2);
  return out;
}

/** Den äußeren Rahmen lesen. Wirft bei unbekannter Fassung oder zu kurzem Rahmen. */
export function decodeFrame(data: ArrayBuffer | ArrayBufferView): { type: number; body: Uint8Array } {
  const bytes = toBytes(data);
  if (bytes.length < 3) throw new Error('compact frame: too short');
  if (bytes[0] !== COMPACT_WIRE_VERSION) throw new Error(`compact frame: unknown version ${bytes[0]}`);
  return { type: bytes[1], body: bytes.subarray(2) };
}
