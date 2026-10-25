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
 * WHERE IT RUNS (N2 step "P2P and calls"): packing, unpacking, the proof on
 * the whole and the outer frame run in the shared core (`core/src/wire.rs`,
 * WebAssembly, start module — the first P2P line stands before the cards
 * module). This file is the adapter: it hands the text in as UTF-16 units, so
 * the core sees exactly the string JavaScript holds (a lone surrogate too).
 * Native devices pack with the same code.
 *
 * WER IHN BEKOMMT: nur eine Gegenseite, die in ihrer Vorstellung
 * `compactWire: <Fassung>` angesagt hat (`p2p-manager.ts`). Ein älteres Gerät
 * sagt nichts an und bekommt weiter das alte Format — es liest einen Binär-Rahmen
 * nicht und würde ihn still verwerfen (**P16**). Ein neues Gerät liest beide.
 * Eine spätere Fassung sagt ihre Zahl an; gesendet wird nur, was die Gegenseite
 * angesagt hat.
 */
import { coreNow } from './core';

/**
 * Die Fassung dieses Umschlags — dieses Gerät schreibt genau sie. Angesagt wird
 * die höchste Fassung, die ein Gerät LIEST; wer eine spätere liest, liest die
 * früheren mit. (Equal to `COMPACT_WIRE_VERSION` in `core/src/wire.rs`.)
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
 * (Equal to `BASE64_RUN_MIN` in `core/src/wire.rs`, where the runs are found —
 * by a loop that visits each character once: a regular expression blew the
 * stack on millions of characters, a finding of the security review.)
 */
export const BASE64_RUN_MIN = 64;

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

/** The UTF-16 units of a string, as JavaScript holds it. */
function utf16Of(s: string): Uint16Array {
  const out = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** UTF-16 units → string, in pieces (one spread over everything blows the stack). */
function stringOf(units: Uint16Array): string {
  const STEP = 8192;
  let out = '';
  for (let i = 0; i < units.length; i += STEP) {
    out += String.fromCharCode.apply(null, units.subarray(i, i + STEP) as unknown as number[]);
  }
  return out;
}

/**
 * Den Klartext für Signal/Olm packen: App-Typ vorn, dann Text und Base64-Strecken
 * als Abschnitte. `unpackPlaintext` gibt genau `text` und `appType` zurück.
 */
export function packPlaintext(text: string, appType?: string): Uint8Array {
  return coreNow().wirePack(utf16Of(text), utf16Of(appType ?? ''));
}

/**
 * `packPlaintext` mit der Probe am Ganzen: nur wenn das Auspacken genau `text` und
 * `appType` ergibt, kommt der gepackte Klartext zurück — sonst `null`, und der
 * Aufrufer nimmt das alte Format.
 */
export function packPlaintextChecked(text: string, appType?: string): Uint8Array | null {
  return coreNow().wirePackChecked(utf16Of(text), utf16Of(appType ?? '')) ?? null;
}

/** Gegenstück zu `packPlaintext`. Wirft bei einem kaputten oder abgeschnittenen Klartext. */
export function unpackPlaintext(data: ArrayBuffer | ArrayBufferView): { text: string; appType: string | null } {
  const unpacked = coreNow().wireUnpack(toBytes(data));
  try {
    return { text: stringOf(unpacked.text), appType: unpacked.appType ?? null };
  } finally {
    unpacked.free();
  }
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
  return coreNow().wireOlmFrameType(olmType);
}

/** The Olm message type of a frame type, or `null` for a Signal frame. */
export function olmTypeOfFrame(frameType: number): number | null {
  return coreNow().wireOlmTypeOfFrame(frameType) ?? null;
}

/** Den äußeren Rahmen bauen: Fassung, Signal-Typ, Chiffretext. */
export function encodeFrame(signalType: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  return coreNow().wireEncodeFrame(signalType, body) as Uint8Array<ArrayBuffer>;
}

/** Den äußeren Rahmen lesen. Wirft bei unbekannter Fassung oder zu kurzem Rahmen. */
export function decodeFrame(data: ArrayBuffer | ArrayBufferView): { type: number; body: Uint8Array } {
  const parts = coreNow().wireDecodeFrame(toBytes(data));
  try {
    return { type: parts.frameType, body: parts.body };
  } finally {
    parts.free();
  }
}
