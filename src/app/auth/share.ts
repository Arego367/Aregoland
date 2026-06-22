/**
 * Kontakt-Teilen: Payload-Encoding, Kurzcode-API, Room-ID-Ableitung
 *
 * QR-Code:   base64(JSON(ContactSharePayload))  — gültig 10 Min
 * Kurzcode:  6 Zeichen, auf Signaling-Server hinterlegt — gültig 1 Stunde, einmalig
 * Room-ID:   sort([deviceIdA, deviceIdB]).join(':')  — deterministisch für beide Seiten
 */

import { UserIdentity, loadAlId } from '@/app/auth/identity';
import { loadDiscoverableFields } from '@/app/lib/directory';
import { encryptStringWithCode, decryptStringWithCode } from '@/app/lib/short-code-crypto';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import type { LocalSignalBundle } from '@/app/lib/signal/key-manager';

// Zeichenvorrat des 6-Zeichen-Kurzcodes — identisch zum CHARSET des Servers
// (server.js: ohne verwechselbare Zeichen I/O/0/1). 366x: der Client erzeugt den
// Code jetzt SELBST, damit er den Anzeige-Namen vor dem Registrieren mit dem aus
// dem Code abgeleiteten Schlüssel verschlüsseln kann (der Server vergab den Code
// früher erst NACH dem Empfang des Klartext-Namens — zu spät zum Verschlüsseln).
const CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateClientCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_CHARSET[b % CODE_CHARSET.length]).join('');
}

/**
 * 554: Erkennt einen reinen 6-Zeichen-Kurzcode (z.B. aus einem gescannten
 * QR-Code). Der QR trägt seit 554 nur noch diesen kurzen Einmal-Code statt des
 * vollen Payloads (Name + Pubkey) — winzige Datenmenge, dadurch groß und
 * zuverlässig scannbar. Form-Test gegen das Server-CHARSET (`[A-Z2-9]{6}`, ohne
 * verwechselbare Zeichen); kollidiert nicht mit Base64-Payloads (länger, andere
 * Zeichen) oder Verwalter-Codes (Bindestrich).
 */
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
 * Registriert einen Kurzcode auf dem Signaling-Server (TTL 1h).
 *
 * 366x (Grundsatz „Server nur Ciphertext"): Früher lag der ganze Payload —
 * inkl. Anzeige-Name und AL-ID des Anzeigers — bis zu 1 h im Klartext auf dem
 * Server. Jetzt erzeugt der Client den Code selbst, leitet daraus einen
 * symmetrischen Schlüssel ab und sealed die sensiblen Namensfelder
 * (`enc:sc1:`-Blob, short-code-crypto.ts). Der server-sichtbare `payload` trägt
 * nur noch Arego-ID + Public-Key (für die Signatur-/Eigentümer-Prüfung beim
 * späteren Sym-Pairing), KEINEN Namen mehr.
 *
 * Feld-Freigabe (367b/367e): die kurze AL-ID wandert nur dann in den Blob, wenn
 * der Nutzer sie in der Auffindbarkeit freigegeben hat — wie beim Verzeichnis.
 * Der Anzeige-Name reist immer mit (er ist das, als was der Kontakt erscheint),
 * aber eben nur noch verschlüsselt für den Einlöser.
 *
 * Code-Kollision: der Client wählt den Code zufällig (32^6 Raum); der Server
 * weist eine seltene Kollision mit 409 ab, dann probieren wir einen neuen Code.
 */
export async function registerShortCode(payload: ContactSharePayload): Promise<string> {
  const fields = loadDiscoverableFields();
  const sealedContent = {
    displayName: payload.displayName,
    ...(fields.alId && payload.al_id ? { al_id: payload.al_id } : {}),
  };
  // Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey.
  const publicPayload: ContactSharePayload = { ...payload, displayName: '' };
  delete publicPayload.al_id;
  const encodedPublic = encodePayload(publicPayload);

  // Bis zu 5 Versuche bei (sehr seltener) Code-Kollision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateClientCode();
    const sealed = await encryptStringWithCode(code, JSON.stringify(sealedContent));
    const res = await fetch('/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, payload: encodedPublic, sealed }),
    });
    if (res.status === 409) continue; // Kollision → neuer Code
    if (!res.ok) throw new Error('Signaling-Server nicht erreichbar');
    const { code: returned } = await res.json();
    return (returned as string) ?? code;
  }
  throw new Error('Kurzcode konnte nicht vergeben werden');
}

/** Löst einen Kurzcode ein — gibt Payload zurück und löscht Code serverseitig (single-use) */
export async function redeemShortCode(code: string): Promise<ContactSharePayload | null> {
  const normalized = code.toUpperCase().replace(/\s/g, '');
  if (normalized.length !== 6) return null;

  const res = await fetch(`/code/${normalized}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Server-Fehler');

  const { payload, sealed } = await res.json();
  const p = decodePayload(payload);
  if (!p) return null;
  // 366x: Namensfelder aus dem mit dem Code abgeleiteten Schlüssel entsiegeln.
  // Alt-Codes ohne `sealed` tragen den Namen weiter im Payload-Klartext.
  if (typeof sealed === 'string' && sealed) {
    try {
      const json = await decryptStringWithCode(normalized, sealed);
      const parsed = JSON.parse(json) as { displayName?: unknown; al_id?: unknown };
      if (typeof parsed.displayName === 'string' && parsed.displayName) p.displayName = parsed.displayName;
      if (typeof parsed.al_id === 'string' && parsed.al_id) p.al_id = parsed.al_id;
    } catch {
      /* Blob unlesbar (falscher/abweichender Code) → Payload-Werte behalten. */
    }
  }
  return p;
}

/**
 * Leitet eine deterministische P2P Room-ID aus zwei Arego-IDs ab.
 * Beide Seiten berechnen dieselbe ID unabhängig voneinander.
 */
export function deriveRoomId(deviceIdA: string, deviceIdB: string): string {
  return [deviceIdA, deviceIdB].sort().join(':');
}
