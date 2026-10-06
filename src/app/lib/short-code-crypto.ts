/**
 * Aregoland — Kurzcode-Namens-Verschlüsselung (Aufgabe 366x, Teil b)
 *
 * Der 6-Zeichen-Kurzcode (share.ts) ist der Fall im Kontakt-Knüpf-Pfad, in dem
 * der Empfänger ANONYM ist ("wer den Code hat") — es gibt keinen Public-Key der
 * Gegenseite, gegen den wir per ECIES (cross-owner-crypto.ts, `enc:pw1:`)
 * verschlüsseln könnten. Der einzige gemeinsame Geheimwert zwischen dem
 * Code-Anzeiger und dem Code-Einlöser ist der Code selbst.
 *
 * Damit der Signaling-Server den Anzeige-Namen des Anzeigers NICHT im Klartext
 * sieht (er hält den Code 5 Min vor), leiten wir aus dem Code einen symmetrischen
 * AES-GCM-256-Schlüssel ab (PBKDF2-SHA-256) und sealen den Namen damit. Der
 * Einlöser tippt/scannt denselben Code, leitet denselben Schlüssel ab und
 * entschlüsselt.
 *
 * Gilt NUR für den Namen — der Public-Key reist daneben im Klartext (er ist nicht
 * geheim, Aras-Entscheidung 554; kein MITM-Anker im Pairing). Der Code hat nur
 * ~30 Bit Entropie (32^6); die hohe PBKDF2-Iterationszahl verteuert ein
 * Durchprobieren des Namens-Ciphertexts, und der Code lebt nur 5 Min und ist
 * einmalig. (Der separate „Mein Konto"-QR in QRCodeScreen läuft nicht hierüber —
 * er trägt die Karte direkt im Bild.)
 *
 * 2941i — WAS DAS SIEGEL NICHT LEISTET: Der Schlüssel kommt aus dem Code, und
 * den Code hält der Server selbst (er ist der Nachschlage-Schlüssel von
 * `/code`). Wer den Server betreibt, kann den Namen also öffnen, solange der
 * Code lebt. Das Siegel ist Datensparsamkeit — kein Klartext in Tabelle,
 * Protokoll oder Sicherung, nach Einlösen/Ablauf ist die Zeile weg —, keine
 * Ende-zu-Ende-Verschlüsselung gegenüber dem Betreiber. Dasselbe gilt für das
 * Kopplungs-Geheimnis (`pairing_key`, 1859) und den Info-Block des Nest-Codes.
 *
 * Format (selbst-beschreibend, damit der Lesepfad Alt-Klartext ohne Präfix
 * erkennt): `enc:sc1:` + base64( IV(12) || ciphertext+GCM-Tag ).
 *
 * ⚠️ 2943 — WAS DAS NICHT LEISTET (Audit 2943, H7): Vor dem SERVER verbirgt es
 * den Namen NICHT. Der Server bekommt den Code selbst im Klartext — beim
 * Hinterlegen in derselben Zeile wie den Blob (`POST /code {code, sealed}`) und
 * beim Einlösen in der Adresse (`GET /code/<code>`). Wer den Server hat, leitet
 * denselben Schlüssel ab; die 200 000 PBKDF2-Runden verteuern dann nichts. Was
 * bleibt: der Name liegt nicht als lesbarer Text in der Code-Tabelle, und wer
 * nur einen abgegriffenen Blob OHNE Code hat, muss den ~30-Bit-Raum
 * durchprobieren. „Server nur Ciphertext" (366x) ist für diesen Weg darum
 * NICHT erfüllt; das ehrlich zu schließen hiesse, dem Server nur einen Hash des
 * Codes als Such-Schlüssel zu geben — eine Protokoll-Entscheidung, keine
 * Reparatur an dieser Stelle.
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

function isEncryptedWithCode(stored: string): boolean {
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
