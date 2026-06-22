/**
 * Aregoland — Pairing-Code-Verschlüsselung (Aufgabe 366x; erweitert in 554i)
 *
 * Der Pairing-Code (share.ts) ist der Fall im Kontakt-Knüpf-Pfad, in dem der
 * Empfänger ANONYM ist ("wer den Code hat") — es gibt keinen Public-Key der
 * Gegenseite, gegen den wir per ECIES (cross-owner-crypto.ts, `enc:pw1:`)
 * verschlüsseln könnten. Der einzige gemeinsame Geheimwert zwischen Code-Anzeiger
 * und Code-Einlöser ist der Code selbst.
 *
 * Wir leiten aus dem Code einen symmetrischen AES-GCM-256-Schlüssel ab
 * (PBKDF2-SHA-256) und sealen damit. Der Einlöser tippt/scannt denselben Code,
 * leitet denselben Schlüssel ab und entschlüsselt.
 *
 * 366x sealte damit nur den Anzeige-Namen. **554i** sealt damit die GANZE Identität
 * (Arego-ID + Public-Key + Signal-Bundle + Name): „der Code IST der Schlüssel".
 * Damit reist der Public-Key NICHT mehr im Server-Klartext — ein gehackter Server
 * kann ihn weder lesen noch gegen einen fremden Schlüssel tauschen (Mittelsmann
 * ausgeschlossen). Das gilt seit 554i für QR UND getippten Code: beide laufen jetzt
 * über den Server-Token, nur die Code-LÄNGE unterscheidet sich.
 *
 * Code-Stärke (siehe share.ts): QR = langer Code (~130 Bit) → der Schlüsselraum ist
 * selbst mit dem Ciphertext in der Hand nicht durchprobierbar, wasserdicht. Getippter
 * Code = 6 Zeichen (~30 Bit) → gehärtet: die hohe PBKDF2-Iterationszahl verteuert
 * jeden Rate-Versuch, der Code ist einmalig + läuft in 5 Min ab. (Der separate
 * „Mein Konto"-QR in QRCodeScreen läuft nicht hierüber — er trägt die Karte direkt
 * im Bild.)
 *
 * Format (selbst-beschreibend, damit der Lesepfad Alt-Klartext ohne Präfix
 * erkennt): `enc:sc1:` + base64( IV(12) || ciphertext+GCM-Tag ).
 */

const PREFIX_SC1 = 'enc:sc1:';
const IV_BYTES = 12;
// Fester Domänen-Salt: der Code selbst ist die pro-Instanz-Variation, beide
// Seiten kennen nur ihn. Ein übertragener Zufalls-Salt brächte nichts, weil der
// Angreifer ihn ebenso sähe.
const SALT = new TextEncoder().encode('aregoland/short-code/sc1');
// Hoch genug, um das Durchprobieren des ~30-Bit-Coderaums spürbar zu verteuern,
// niedrig genug für einen einmaligen Knüpf-Vorgang auch auf dem Handy.
const PBKDF2_ITERATIONS = 200_000;

function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/\s/g, '');
}

function b64Encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKeyFromCode(code: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(normalizeCode(code)), { name: 'PBKDF2' }, false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: SALT, iterations: PBKDF2_ITERATIONS },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function isEncryptedWithCode(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(PREFIX_SC1);
}

export async function encryptStringWithCode(code: string, text: string): Promise<string> {
  if (!crypto?.subtle) throw new Error('short_code_crypto_subtle_unavailable');
  const key = await deriveKeyFromCode(code);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(text),
  );
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return PREFIX_SC1 + b64Encode(out);
}

export async function decryptStringWithCode(code: string, stored: string): Promise<string> {
  if (!isEncryptedWithCode(stored)) return stored; // Alt-Klartext ohne Präfix
  if (!crypto?.subtle) throw new Error('short_code_crypto_subtle_unavailable');
  const buf = b64Decode(stored.slice(PREFIX_SC1.length));
  if (buf.length < IV_BYTES + 16) throw new Error('short_code_crypto_blob_too_small');
  const iv = buf.slice(0, IV_BYTES);
  const ct = buf.slice(IV_BYTES);
  const key = await deriveKeyFromCode(code);
  const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(ptBuf);
}
