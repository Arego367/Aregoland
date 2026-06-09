/**
 * Sicherheitsnummern (Aufgabe 382) — eine aus beiden Identitäts-Schlüsseln
 * abgeleitete, stabile Zahlenkette zur manuellen Bestätigung gegen einen
 * Mann-in-der-Mitte beim Erstkontakt (analog Signal).
 *
 * Verhältnis zum Identitäts-Anker (283): Der Anker schlägt automatisch (passiv)
 * Alarm, falls für eine Geräte-ID später ein anderer Schlüssel auftaucht. Die
 * Sicherheitsnummer ist die *manuelle* Bestätigung fürs erste Kontakt-Fenster —
 * der Server vermittelt die Direktverbindung weiterhin (Signaling, 379e/374),
 * also bleibt dieses Fenster server-abhängig. Beide zusammen = Signal-Niveau.
 *
 * Konstruktion (an libsignal NumericFingerprintGenerator angelehnt):
 *  - Pro Seite ein 30-Byte-Fingerabdruck = `ITERATIONS`-fach iteriertes SHA-512
 *    über den rohen P-256-Public-Key. Die Iteration verteuert das Suchen eines
 *    zweiten Schlüssels, der dieselbe angezeigte Zahlenkette erzeugt.
 *  - Je 5 Bytes des Fingerabdrucks → eine 5-stellige Dezimalgruppe (mod 100000),
 *    6 Gruppen = 30 Ziffern pro Seite.
 *  - Beide 30-Ziffern-Hälften werden sortiert aneinandergehängt → 60 Ziffern.
 *    Das Sortieren macht das Ergebnis symmetrisch: beide Geräte berechnen
 *    dieselbe Nummer, egal wer wen ansieht. Sitzt ein Dritter dazwischen, sehen
 *    beide Seiten je den Schlüssel des Angreifers statt den der Gegenseite — die
 *    Zahlenketten weichen dann ab und die Bestätigung schlägt fehl.
 */

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" } as const;
const ITERATIONS = 5200;
const VERSION = 0;
const FINGERPRINT_BYTES = 30;

/** QR-Präfix für gescannte Sicherheitsnummern — grenzt sie von Kontakt-/Haus-QRs ab. */
const QR_PREFIX = "AREGO-SN1:";

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

async function sha512(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-512", data as BufferSource));
}

async function rawPublicKey(jwk: JsonWebKey): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("jwk", jwk, KEY_ALGO, true, ["verify"]);
  return new Uint8Array(await crypto.subtle.exportKey("raw", key));
}

/** 30-Byte-Fingerabdruck einer Seite (iteriertes SHA-512 über den rohen Schlüssel). */
async function partyFingerprint(rawKey: Uint8Array): Promise<Uint8Array> {
  const version = new Uint8Array([(VERSION >> 8) & 0xff, VERSION & 0xff]);
  let hash = await sha512(concat(concat(version, rawKey), rawKey));
  for (let i = 1; i < ITERATIONS; i++) {
    hash = await sha512(concat(hash, rawKey));
  }
  return hash.slice(0, FINGERPRINT_BYTES);
}

/** 6 Gruppen × 5 Ziffern = 30 Ziffern aus 30 Bytes (je 5 Bytes → eine Gruppe). */
function encodeDigits(fp: Uint8Array): string {
  let out = "";
  for (let g = 0; g < 6; g++) {
    let v = 0;
    for (let b = 0; b < 5; b++) {
      v = v * 256 + fp[g * 5 + b];
    }
    out += (v % 100000).toString().padStart(5, "0");
  }
  return out;
}

/**
 * Berechnet die gemeinsame 60-stellige Sicherheitsnummer aus dem eigenen und dem
 * Schlüssel der Gegenseite. Symmetrisch: beide Seiten erhalten denselben Wert.
 */
export async function computeSafetyNumber(
  myPublicKeyJwk: JsonWebKey,
  theirPublicKeyJwk: JsonWebKey,
): Promise<string> {
  const [mine, theirs] = await Promise.all([
    rawPublicKey(myPublicKeyJwk),
    rawPublicKey(theirPublicKeyJwk),
  ]);
  const [fpMine, fpTheirs] = await Promise.all([
    partyFingerprint(mine),
    partyFingerprint(theirs),
  ]);
  const a = encodeDigits(fpMine);
  const b = encodeDigits(fpTheirs);
  return a < b ? a + b : b + a;
}

/** Formatiert die 60 Ziffern als 12 Fünfergruppen für die Anzeige. */
export function formatSafetyNumber(sn: string): string {
  return (sn.match(/.{1,5}/g) ?? []).join(" ");
}

/** Kodiert eine Sicherheitsnummer für den QR-Code. */
export function encodeSafetyNumberQr(sn: string): string {
  return QR_PREFIX + sn;
}

/** Liest eine gescannte Sicherheitsnummer aus einem QR-Text; null wenn kein SN-QR. */
export function parseSafetyNumberQr(raw: string): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed.startsWith(QR_PREFIX)) return null;
  const sn = trimmed.slice(QR_PREFIX.length).replace(/\s/g, "");
  return /^[0-9]{60}$/.test(sn) ? sn : null;
}
