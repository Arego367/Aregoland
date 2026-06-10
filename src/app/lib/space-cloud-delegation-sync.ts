/**
 * Aregoland — Delegations-Nachweis-Verteilung über die Haus-Sync
 * (Aufgabe 418w, Delegation Teil 2 / Schritt 2 von 4, Card 6.74 / 10.7).
 *
 * Spiegelt 1:1 die Ordner-Schlüssel-Verteilung (`space-cloud-folder-key-sync.ts`,
 * 418f). Baut auf Schritt 1 (`space-cloud-delegation.ts`): der Gründer stellt
 * pro berechtigtem Gerät einen signierten, selbst-tragenden `DelegationGrant`
 * aus — „Gerät G darf in Haus S verwalten, gültig bis T".
 *
 * Dieser Schritt verteilt diese Grants:
 *
 *  1. LIVE über die bestehende Haus-Sync — der Gründer schickt jedem Empfänger
 *     einzeln einen `CloudDelegationMessage` über `sendSpaceSync` (1:1-libsignal-
 *     Session, gleicher opaker `SpaceSyncEnvelope` wie der Voll-Sync). Der Server
 *     routet nur Ciphertext, sieht weder Grant-Inhalt noch wer-darf-was.
 *  2. PERSISTENT in der server-seitigen Blob-Ablage (`POST /space-cloud-delegation`,
 *     Schritt 1) — damit ein Mitglied nach Offline-Phase / Neuinstallation seinen
 *     Grant über `fetchDelegationsFromServer` nachholt (die Haus-Sync puffert
 *     offline nicht, Grundsatz 379a).
 *
 * „An eine Rolle" = der Aufrufer (UI, Schritt 4) löst die Rolle in die aktuellen
 * Mitglieder-DeviceIds auf und übergibt sie als `granteeDeviceIds`; PRO Empfänger
 * wird ein EIGENER Grant (`grantee_device_id` = der Empfänger) erstellt, signiert
 * und gewrappt. „An einen einzelnen Nutzer" = eine einelementige Liste.
 *
 * ENTZUG/ERNEUERUNG (Mechanik hier, Auslösung in Schritt 4):
 *  - „erneuern" = denselben Grant mit neuem `expires_at` neu ausstellen +
 *    verteilen (jüngeres `issued_at` ersetzt im Cache den alten).
 *  - „entziehen" = NICHT mehr ausstellen → der alte Grant läuft nach ≤TTL ab.
 *    Es gibt KEINEN aktiven Widerruf am Server (der bräuchte sonst eine Liste).
 *
 * Der Grant-JSON ist der Klartext, den ECIES (`encryptForRecipient`,
 * `cross-owner-crypto.ts`, PWCv1) für genau einen Empfänger verpackt — dieselbe
 * Technik wie das Ordner-Schlüssel-Wrapping. Der Empfänger entpackt mit seinem
 * Private-Key und cached den Grant lokal (`space-cloud-delegation-cache.ts`).
 */
import type { SigningKey } from '@/app/auth/crypto';
import {
  createDelegationGrant,
  CAP_MANAGE,
  type DelegationGrant,
} from '@/app/lib/space-cloud-delegation';
import { cacheDelegation } from '@/app/lib/space-cloud-delegation-cache';
import { storeDelegationBlob, fetchDelegationBlob } from '@/app/lib/space-cloud-api';
import { encryptForRecipient, decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';

/**
 * Nutzlast, die über den Haus-Sync-Envelope reist. `kind` unterscheidet sie vom
 * Voll-Sync (der kein `kind` trägt) und vom Ordner-Schlüssel; `space_id` ist die
 * Klartext-Routing-Hilfe, die der Envelope ohnehin braucht.
 */
export interface CloudDelegationMessage {
  kind: 'cloud-delegation';
  space_id: string;
  grantee_device_id: string;
  /** Genau für diesen Empfänger gewrappter Grant-JSON (Base64-PWCv1-Blob). */
  wrapped_blob: string;
  set_by: string;
  set_at: string;
}

/** True, wenn ein entschlüsselter Sync-Payload ein Delegations-Nachweis ist. */
export function isCloudDelegationMessage(payload: unknown): payload is CloudDelegationMessage {
  return !!payload && typeof payload === 'object' && (payload as { kind?: unknown }).kind === 'cloud-delegation';
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Verpackt einen Grant per ECIES für genau einen Empfänger (Base64-Blob). */
async function wrapGrantForRecipient(
  grant: DelegationGrant,
  recipientDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
): Promise<string> {
  const plaintext = textEncoder.encode(JSON.stringify(grant));
  const blob = await encryptForRecipient(recipientDeviceId, recipientPublicKeyJwk, plaintext.buffer as ArrayBuffer);
  const buf = new Uint8Array(await blob.arrayBuffer());
  return bytesToBase64(buf);
}

/** Entpackt einen gewrappten Grant mit dem eigenen Private-Key. */
async function unwrapGrant(
  wrappedBlobBase64: string,
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
): Promise<DelegationGrant> {
  const buf = base64ToBytes(wrappedBlobBase64);
  const plain = await decryptFromSender(myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]));
  return JSON.parse(textDecoder.decode(plain)) as DelegationGrant;
}

export interface DistributeDelegationResult {
  /** Empfänger, an die der Grant verteilt wurde (Blob abgelegt + live gepusht). */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — die
   *  Verteilung folgt automatisch, sobald sie einmal online waren. Die UI
   *  (Schritt 4) zeigt das an, statt einen Fehler zu werfen. */
  skippedNoKey: string[];
}

/**
 * Gründer-Pfad. Stellt pro Empfänger einen EIGENEN Grant aus, wrappt ihn per
 * ECIES, legt den Blob persistent ab (`POST /space-cloud-delegation`) und pusht
 * ihn live über die Haus-Sync. Der Gründer cached für SICH selbst nichts — er
 * ist Founder und darf per `getSpaceFounderId` am Server immer.
 */
export async function distributeDelegation(args: {
  spaceId: string;
  granteeDeviceIds: string[];
  capabilities?: string[];
  ttlDays?: number;
  signingKey: SigningKey;
  founderDeviceId: string;
  founderPublicKeyJwk: JsonWebKey;
}): Promise<DistributeDelegationResult> {
  const { spaceId, signingKey, founderDeviceId, founderPublicKeyJwk } = args;
  const capabilities = args.capabilities && args.capabilities.length > 0 ? args.capabilities : [CAP_MANAGE];
  const setAt = new Date().toISOString();

  // Empfänger-Liste dedupliziert + ohne den Gründer selbst (er braucht keinen Grant).
  const recipients = Array.from(new Set(args.granteeDeviceIds)).filter(
    (id) => id && id !== founderDeviceId,
  );

  const delivered: string[] = [];
  const skippedNoKey: string[] = [];

  for (const recipient of recipients) {
    let recipientPublicKeyJwk: JsonWebKey;
    try {
      const info = await lookupRecipientPublicKey(recipient);
      recipientPublicKeyJwk = info.public_key_jwk;
    } catch {
      // Schlüssel des Mitglieds noch nicht gelernt (nie zusammen online) — Grant
      // zurückhalten, kein harter Fehler (gleiche Semantik wie der Ordner-Schlüssel).
      skippedNoKey.push(recipient);
      continue;
    }

    const grant = await createDelegationGrant({
      spaceId,
      granteeDeviceId: recipient,
      capabilities,
      ttlDays: args.ttlDays,
      signingKey,
      founderDeviceId,
      founderPublicKeyJwk,
    });
    const wrapped = await wrapGrantForRecipient(grant, recipient, recipientPublicKeyJwk);

    // Persistente Ablage (idempotent, INSERT OR REPLACE). Schlägt sie fehl, läuft
    // der Live-Push trotzdem — der Catch-up holt später nach (fire-and-forget).
    try {
      await storeDelegationBlob(signingKey, founderDeviceId, spaceId, recipient, wrapped);
    } catch (err) {
      console.warn('[delegation] persistente Ablage fehlgeschlagen', err);
    }

    // Live-Push über die Haus-Sync (fire-and-forget; offline wird über
    // fetchDelegationsFromServer nachgeholt).
    const message: CloudDelegationMessage = {
      kind: 'cloud-delegation',
      space_id: spaceId,
      grantee_device_id: recipient,
      wrapped_blob: wrapped,
      set_by: founderDeviceId,
      set_at: setAt,
    };
    sendSpaceSync(recipient, message).catch(() => {});
    delivered.push(recipient);
  }

  return { delivered, skippedNoKey };
}

/**
 * Empfänger-Pfad (Live). Entpackt einen über die Haus-Sync zugestellten Grant
 * und cached ihn lokal. `myPrivateKeyJwk` ist der eigene P-256-Identitäts-
 * Schlüssel (`identity.privateKeyJwk`). Der Grant wird nur abgelegt, wenn er
 * tatsächlich für das eigene Gerät und den Raum der Nachricht ausgestellt ist
 * (Defense-in-Depth — die echte Durchsetzung ist die Server-Signaturprüfung in
 * Schritt 3).
 */
export async function applyIncomingCloudDelegation(
  message: CloudDelegationMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
): Promise<boolean> {
  if (!message || message.grantee_device_id !== myDeviceId) return false;
  if (!message.space_id || !message.wrapped_blob) return false;
  try {
    const grant = await unwrapGrant(message.wrapped_blob, myPrivateKeyJwk, myDeviceId);
    if (grant.space_id !== message.space_id || grant.grantee_device_id !== myDeviceId) return false;
    await cacheDelegation(grant);
    return true;
  } catch (err) {
    console.warn('[delegation] Entpacken/Cachen fehlgeschlagen', err);
    return false;
  }
}

/**
 * Empfänger-Pfad (Catch-up). Holt den gewrappten Grant aus der persistenten
 * Server-Ablage (für den Fall, dass der Live-Push während einer Offline-Phase
 * verpasst wurde), entpackt ihn und cached ihn lokal. Liefert `true`, wenn ein
 * Grant geholt + gecacht wurde. Wird in Schritt 3/4 beim Raum-Öffnen aufgerufen.
 */
export async function fetchDelegationsFromServer(args: {
  spaceId: string;
  myDeviceId: string;
  myPrivateKeyJwk: JsonWebKey;
  signingKey: SigningKey;
}): Promise<boolean> {
  const { spaceId, myDeviceId, myPrivateKeyJwk, signingKey } = args;
  let blob;
  try {
    blob = await fetchDelegationBlob(signingKey, myDeviceId, spaceId);
  } catch (err) {
    console.warn('[delegation] Catch-up-Abruf fehlgeschlagen', err);
    return false;
  }
  if (!blob) return false;
  try {
    const grant = await unwrapGrant(blob.wrapped_blob, myPrivateKeyJwk, myDeviceId);
    if (grant.space_id !== spaceId || grant.grantee_device_id !== myDeviceId) return false;
    await cacheDelegation(grant);
    return true;
  } catch (err) {
    console.warn('[delegation] Catch-up-Entpacken fehlgeschlagen', err);
    return false;
  }
}
