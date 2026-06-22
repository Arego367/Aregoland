/**
 * Kontakt-Teilen: Payload-Encoding, Pairing-Code-API, Room-ID-Ableitung
 *
 * Pairing-Code:  zufälliger Code (Zeichenvorrat ohne verwechselbare Zeichen), auf
 *                dem Signaling-Server hinterlegt — gültig 5 Min, einmalig. Zwei
 *                Längen, EIN Mechanismus (554i):
 *                  - getippter Kurzcode: 6 Zeichen (per Telefon durchsagbar),
 *                  - QR-Code:            langer Code (winzig im QR, aber unknackbar).
 * Room-ID:       sort([deviceIdA, deviceIdB]).join(':')  — deterministisch für beide Seiten
 *
 * 554i — „Der Code IST der Schlüssel": Die GANZE Identität der Gegenseite
 * (Arego-ID + Public-Key + Signal-Bundle + Name) wird mit einem aus dem Code
 * abgeleiteten Schlüssel verschlossen (`sealed`-Blob, short-code-crypto.ts) auf
 * dem Server hinterlegt. Der Server sieht nur ein verriegeltes Paket, das er ohne
 * den Code weder öffnen NOCH fälschen kann — ein bösartiger/gehackter Server kann
 * also keinen fremden Schlüssel unterschieben (Mittelsmann ausgeschlossen). Beim
 * QR ist der Code lang → wasserdicht; beim getippten 6-Zeichen-Code kurz →
 * gehärtet (jeder Rate-Versuch kostet die volle PBKDF2-Arbeit, der Code ist
 * einmalig + läuft in 5 Min ab). Vorher reiste der Public-Key im Server-Klartext
 * mit — genau die Lücke, die das schließt.
 */

import { UserIdentity, loadAlId } from '@/app/auth/identity';
import { loadDiscoverableFields } from '@/app/lib/directory';
import { encryptStringWithCode, decryptStringWithCode } from '@/app/lib/short-code-crypto';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import type { LocalSignalBundle } from '@/app/lib/signal/key-manager';

// Zeichenvorrat der Pairing-Codes — identisch zum CHARSET des Servers
// (server.js: ohne verwechselbare Zeichen I/O/0/1). 366x: der Client erzeugt den
// Code SELBST, damit er die Identität vor dem Registrieren mit dem aus dem Code
// abgeleiteten Schlüssel verschlüsseln kann (der Server vergab den Code früher
// erst NACH dem Empfang des Klartext-Payloads — zu spät zum Verschlüsseln).
const CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Länge des getippten Kurzcodes („per Telefon durchsagen"). 6 Zeichen × 5 Bit
 *  = ~30 Bit — kurz genug zum Durchsagen, gehärtet durch PBKDF2 + 5-Min-Fenster. */
export const SHORT_CODE_LENGTH = 6;
/** Länge des QR-Codes (554i). 26 Zeichen × 5 Bit = ~130 Bit Entropie — im QR
 *  immer noch winzig (groß + zuverlässig scannbar), aber praktisch unknackbar:
 *  selbst mit dem `sealed`-Blob in der Hand ist der Coderaum nicht durchprobierbar.
 *  Das macht den QR wasserdicht ganz OHNE fremden Krypto-Baustein. */
export const QR_CODE_LENGTH = 26;

/** Erzeugt einen zufälligen Pairing-Code der gewünschten Länge aus dem CHARSET.
 *  Gleichverteilt per Rejection-Sampling (256 % 32 === 0, also kein Modulo-Bias,
 *  da 32 Teiler von 256 ist — der einfache `% length` ist hier exakt gleich-
 *  verteilt). */
function generateClientCode(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => CODE_CHARSET[b % CODE_CHARSET.length]).join('');
}

/**
 * 554/554i: Erkennt einen reinen Pairing-Code (getippter 6-Zeichen-Kurzcode ODER
 * langer QR-Code) — beide tragen seit 554 nur diesen Einmal-Code statt des vollen
 * Payloads. Form-Test gegen das Server-CHARSET (`[A-Z2-9]`, 6–64 Zeichen, ohne
 * verwechselbare Zeichen); kollidiert nicht mit Base64-Payloads (enthalten Klein-
 * buchstaben/`+`/`/`/`=`) oder Verwalter-Codes (Bindestrich).
 */
export function isPairingCode(raw: string): boolean {
  return /^[A-Z2-9]{6,64}$/.test(raw.trim().toUpperCase());
}

/** Rückwärtskompatibler Alias — erkennt speziell den getippten 6-Zeichen-Code. */
export function isShortCode(raw: string): boolean {
  return /^[A-Z2-9]{6}$/.test(raw.trim().toUpperCase());
}

export interface ContactSharePayload {
  v: 1;
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  exp: number;  // Unix ms — Ablaufzeitpunkt
  n: string;    // Nonce — für einmalige Nutzungskontrolle
  /**
   * Aufgabe 359: öffentliche AL-ID des Teilenden (Format „AL-…"). Zusätzlich
   * zur kryptografischen deviceId, damit der neue Kontakt die hübsche,
   * anzeigbare Kennung gespeichert bekommt. Optional — fehlt bei Konten ohne
   * Server-Kontakt; der Empfänger fällt dann auf den Fingerabdruck zurück.
   */
  al_id?: string;
  /**
   * 454k: das eigene signierte Signal-Bundle (`LocalSignalBundle`, 379e). Es
   * reist beim Kontakt-Herstellen (QR / Kurzcode / Sym-Pairing / Kontakt-Anfrage)
   * mit, damit die Gegenseite die geprüfte Signal-Linie SOFORT lernen kann —
   * `verifyPeerBundle` bindet es self-zertifizierend an die Arego-ID, eine rein
   * lokale Rechnung (Gegenseite muss nicht online sein). Danach läuft jeder
   * spätere Chat UND Anruf ab Sekunde 1 über die geprüfte Linie, der schwache
   * ECDH-Pfad wird nie gebraucht. Reines öffentliches Schlüssel-Material — der
   * Server (der den Payload nur durchreicht) kann es nicht fälschen. Optional:
   * fehlt es (Alt-Client / Konto konnte gerade nicht signieren), bleibt die
   * Linie die sichtbare Ausnahme (454g), kein stiller Rückfall.
   */
  signalBundle?: LocalSignalBundle;
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Erstellt ein frisches Share-Payload für den eigenen Kontakt */
export function createSharePayload(
  identity: UserIdentity,
  ttlMs = 10 * 60 * 1000
): ContactSharePayload {
  const alId = loadAlId();
  // 454k: eigenes signiertes Signal-Bundle beilegen (synchroner localStorage-
  // Spiegel des Key-Managers), damit die geprüfte Linie schon beim Pairing steht.
  const signalBundle = loadLocalSignalBundle();
  return {
    v: 1,
    deviceId: identity.deviceId,
    displayName: identity.displayName,
    publicKeyJwk: identity.publicKeyJwk,
    exp: Date.now() + ttlMs,
    n: randomHex(8),
    ...(alId ? { al_id: alId } : {}),
    ...(signalBundle ? { signalBundle } : {}),
  };
}

export function encodePayload(p: ContactSharePayload): string {
  const json = JSON.stringify(p);
  // btoa kann kein Unicode → erst UTF-8 kodieren
  return btoa(
    new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), '')
  );
}

export function decodePayload(encoded: string): ContactSharePayload | null {
  try {
    // atob → UTF-8 dekodieren (Unicode-safe)
    const binary = atob(encoded.trim());
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes)) as ContactSharePayload;
    if (
      p.v !== 1 ||
      typeof p.deviceId !== 'string' ||
      typeof p.displayName !== 'string' ||
      !p.publicKeyJwk ||
      typeof p.exp !== 'number' ||
      typeof p.n !== 'string'
    )
      return null;
    // Aufgabe 359: optionale AL-ID nur übernehmen, wenn sie ein nicht-leerer
    // String ist — sonst verwerfen (alte Payloads ohne Feld bleiben gültig).
    if (typeof p.al_id !== 'string' || !p.al_id.trim()) delete p.al_id;
    // 454k: optionales Signal-Bundle nur durchlassen, wenn es grob die richtige
    // Form hat (Objekt, v===1). Die echte kryptografische Prüfung macht
    // verifyPeerBundle beim Lernen; hier nur Form-Hygiene, damit kein Müll im
    // Payload hängenbleibt. Alte Payloads ohne Feld bleiben gültig.
    if (
      !p.signalBundle ||
      typeof p.signalBundle !== 'object' ||
      (p.signalBundle as { v?: unknown }).v !== 1
    )
      delete p.signalBundle;
    return p;
  } catch {
    return null;
  }
}

/**
 * Felder, die unter dem Code verschlüsselt (`sealed`-Blob) auf dem Server liegen.
 * 554i: das ist die GANZE Identität der Gegenseite — nicht mehr nur der Name. Der
 * Public-Key (und das Signal-Bundle) reisen damit NICHT mehr im Server-Klartext;
 * ein bösartiger Server kann sie weder lesen noch gegen einen fremden Schlüssel
 * austauschen, weil er den Code nicht kennt.
 */
interface SealedIdentity {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  exp: number;
  n: string;
  signalBundle?: LocalSignalBundle;
  al_id?: string;
}

/**
 * Registriert einen Pairing-Code auf dem Signaling-Server (TTL 5 Min, 554i).
 *
 * 554i („Der Code IST der Schlüssel"): Die GANZE Identität (Arego-ID, Public-Key,
 * Signal-Bundle, Name) wird mit einem aus dem Code abgeleiteten Schlüssel
 * verschlossen (`sealed`-Blob, short-code-crypto.ts) und so beim Server abgelegt.
 * Der server-sichtbare `payload` ist nur noch ein leerer Platzhalter (KEIN
 * Schlüssel-Material) — der Server reicht das verriegelte Paket beim Einlösen opak
 * zurück und kann es ohne den Code weder öffnen noch fälschen. Damit ist der
 * Schlüsseltausch gegen einen Mittelsmann/gehackten Server abgesichert, ohne dass
 * der Nutzer etwas vergleichen muss.
 *
 * `codeLength` steuert die Stärke: `QR_CODE_LENGTH` (lang) → wasserdicht für den
 * QR; `SHORT_CODE_LENGTH` (6) → gehärtet für den getippten Code. EIN Mechanismus,
 * nur die Code-Länge unterscheidet sich.
 *
 * Feld-Freigabe (367b/367e): die kurze AL-ID wandert nur dann in den Blob, wenn
 * der Nutzer sie in der Auffindbarkeit freigegeben hat — wie beim Verzeichnis.
 *
 * Code-Kollision: der Client wählt den Code zufällig; der Server weist eine
 * seltene Kollision mit 409 ab, dann probieren wir einen neuen Code.
 */
export async function registerPairingCode(
  payload: ContactSharePayload,
  codeLength: number = SHORT_CODE_LENGTH,
): Promise<string> {
  const fields = loadDiscoverableFields();
  const sealedContent: SealedIdentity = {
    deviceId: payload.deviceId,
    displayName: payload.displayName,
    publicKeyJwk: payload.publicKeyJwk,
    exp: payload.exp,
    n: payload.n,
    ...(payload.signalBundle ? { signalBundle: payload.signalBundle } : {}),
    ...(fields.alId && payload.al_id ? { al_id: payload.al_id } : {}),
  };
  // Server-sichtbarer Payload: leerer Platzhalter OHNE Schlüssel-Material. Alles
  // Sensible steckt im `sealed`-Blob. `exp`/`n` bleiben nur zur groben Hygiene
  // sichtbar; der Einlöser nimmt im Neu-Format ohnehin ALLE Werte aus dem Blob.
  const stub: ContactSharePayload = {
    v: 1,
    deviceId: '',
    displayName: '',
    publicKeyJwk: {},
    exp: payload.exp,
    n: payload.n,
  };
  const encodedStub = encodePayload(stub);

  // Bis zu 5 Versuche bei (sehr seltener) Code-Kollision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateClientCode(codeLength);
    const sealed = await encryptStringWithCode(code, JSON.stringify(sealedContent));
    const res = await fetch('/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, payload: encodedStub, sealed }),
    });
    if (res.status === 409) continue; // Kollision → neuer Code
    if (!res.ok) throw new Error('Signaling-Server nicht erreichbar');
    const { code: returned } = await res.json();
    return (returned as string) ?? code;
  }
  throw new Error('Pairing-Code konnte nicht vergeben werden');
}

/**
 * Löst einen Pairing-Code ein — gibt die Identität zurück und löscht den Code
 * serverseitig (single-use).
 *
 * 554i: Die Identität kommt aus dem `sealed`-Blob, der mit dem Code entschlüsselt
 * wird. Der server-sichtbare Klartext-Payload wird NICHT als Schlüssel-Quelle
 * vertraut — sonst könnte ein gehackter Server einen kaputten `sealed`-Blob +
 * einen Klartext mit FREMDEM Schlüssel senden und uns über den Rückfall einen
 * Mittelsmann unterschieben (Downgrade-Angriff). Darum: ist ein `sealed`-Blob da,
 * MUSS er sich mit dem Code öffnen lassen, sonst gilt der Code als ungültig.
 *
 * Übergangsfall: Codes aus der 366x-Zeit tragen einen `sealed`-Blob mit NUR dem
 * Namen (kein `publicKeyJwk`). Lässt er sich öffnen und enthält keinen Schlüssel,
 * nehmen wir den Schlüssel aus dem Klartext-Payload + den Namen aus dem Blob — wie
 * bisher. Diese Codes leben höchstens bis zu ihrem Ablauf (Minuten) nach dem
 * Deploy. Ein Code ganz OHNE `sealed` (prä-366x) existiert nicht mehr und wird
 * abgewiesen.
 */
export async function redeemShortCode(code: string): Promise<ContactSharePayload | null> {
  const normalized = code.toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z2-9]{6,64}$/.test(normalized)) return null;

  const res = await fetch(`/code/${normalized}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Server-Fehler');

  const { payload, sealed } = await res.json();
  // 554i: Ohne `sealed`-Blob ist der Code ungültig (kein Klartext-Schlüssel mehr
  // — Downgrade-Schutz). Mit Blob: er MUSS sich mit dem Code öffnen lassen.
  if (typeof sealed !== 'string' || !sealed) return null;
  let parsed: Partial<SealedIdentity>;
  try {
    parsed = JSON.parse(await decryptStringWithCode(normalized, sealed)) as Partial<SealedIdentity>;
  } catch {
    // Blob unlesbar → falscher Code ODER manipuliert. In keinem Fall dem Klartext
    // vertrauen (Mittelsmann-Schutz) → Code gilt als ungültig.
    return null;
  }

  // Neu-Format (554i): die ganze Identität steckt im Blob — der Klartext-Payload
  // wird komplett ignoriert.
  if (parsed.publicKeyJwk && typeof parsed.publicKeyJwk === 'object' &&
      typeof parsed.deviceId === 'string' && parsed.deviceId) {
    return {
      v: 1,
      deviceId: parsed.deviceId,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
      publicKeyJwk: parsed.publicKeyJwk,
      exp: typeof parsed.exp === 'number' ? parsed.exp : Date.now() + 5 * 60 * 1000,
      n: typeof parsed.n === 'string' ? parsed.n : randomHex(8),
      ...(typeof parsed.al_id === 'string' && parsed.al_id ? { al_id: parsed.al_id } : {}),
      ...(parsed.signalBundle &&
        typeof parsed.signalBundle === 'object' &&
        (parsed.signalBundle as { v?: unknown }).v === 1
        ? { signalBundle: parsed.signalBundle }
        : {}),
    };
  }

  // Übergangs-Format (366x): Blob trägt nur den Namen → Schlüssel aus dem
  // Klartext-Payload, Name aus dem geöffneten Blob. (Nur erreichbar, weil der Blob
  // sich öffnen ließ — ein gefälschter Klartext allein triggert das nicht.)
  const p = decodePayload(payload);
  if (!p) return null;
  if (typeof parsed.displayName === 'string' && parsed.displayName) p.displayName = parsed.displayName;
  if (typeof parsed.al_id === 'string' && parsed.al_id) p.al_id = parsed.al_id;
  return p;
}

/**
 * Leitet eine deterministische P2P Room-ID aus zwei Arego-IDs ab.
 * Beide Seiten berechnen dieselbe ID unabhängig voneinander.
 */
export function deriveRoomId(deviceIdA: string, deviceIdB: string): string {
  return [deviceIdA, deviceIdB].sort().join(':');
}
