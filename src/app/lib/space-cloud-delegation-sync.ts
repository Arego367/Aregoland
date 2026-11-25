/**
 * Aregoland — Delegations-Nachweis-Verteilung über die Haus-Sync
 * (Aufgabe 418w, Delegation Teil 2 / Schritt 2 von 4, Card 6.74 / 10.7).
 *
 * Spiegelt 1:1 die Ordner-Schlüssel-Verteilung (`space-cloud-folder-key-sync.ts`,
 * 418f). Baut auf Schritt 1 (`space-cloud-delegation.ts`): der Gründer stellt
 * pro berechtigtem Gerät einen signierten, selbst-tragenden `DelegationGrant`
 * aus — „Gerät G darf in Haus S verwalten, gültig bis T".
 *
 * Dieser Schritt verteilt diese Grants — REIN P2P, der Server hält NICHTS
 * (eiserne Regel; die frühere server-seitige Blob-Ablage
 * `space_cloud_delegations` ist ausgebaut):
 *
 *  1. LIVE über die bestehende Haus-Sync — der Gründer schickt jedem Empfänger
 *     einzeln einen `CloudDelegationMessage` über `sendSpaceSync` (1:1-Olm-
 *     Session, gleicher opaker `SpaceSyncEnvelope` wie der Voll-Sync). Der Server
 *     routet nur Ciphertext, sieht weder Grant-Inhalt noch wer-darf-was.
 *  2. CATCH-UP per P2P-Anfrage (Muster wie die Ordner-Schlüssel und die
 *     Anbieter-Geheimnisse): ein Mitglied, das beim Verteilen offline war oder
 *     neu installiert hat, bittet beim Raum-Öffnen den GRÜNDER um seinen Grant
 *     (`requestSpaceCloudDelegation`). Der Gründer prüft gegen seinen lokalen
 *     Rechte-Merker (`space-cloud-delegation-policy.ts`) und stellt einen
 *     FRISCHEN Grant aus — das ist zugleich die Erneuerung. Ist der Gründer
 *     gerade offline, wartet der Catch-up aufs nächste Öffnen (gewollte
 *     Regel-Folge).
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
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import type { SigningKey } from '@/app/auth/crypto';
import { getSigningKey } from '@/app/auth/identity';
import {
  createDelegationGrant,
  verifyDelegationGrant,
  type DelegationGrant,
} from '@/app/lib/space-cloud-delegation';
import { cacheDelegation } from '@/app/lib/space-cloud-delegation-cache';
import { loadDelegationPolicy, saveDelegationPolicy, type DelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';
import { encryptForRecipient, decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadSpaces, memberRoleList, memberHasDevice } from '@/app/lib/spaces-domain';
import { isSpaceMemberDevice } from '@/app/lib/space-member-gate';
import { actsForFounder, isFounderSender } from "@/app/lib/founder-acting";
import { cardsReady, whenCards, queryCard, CoreCard } from '@/app/lib/core/app-core';

/** UI-Reaktivität: feuert, wenn ein empfangener Grant gecacht wurde — die
 *  offene Wolke-Ansicht prüft dann `loadUsableDelegation` neu (Knöpfe frei). */
export const DELEGATIONS_CHANGED_EVENT = 'aregoland-space-cloud-delegations-changed';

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

/**
 * Catch-up-Anfrage (Ersatz der früheren Server-Blob-Ablage): ein Mitglied bittet
 * den Gründer um seinen Verwalter-Nachweis. Trägt KEINEN Inhalt — der Gründer
 * gated die Antwort gegen seinen lokalen Rechte-Merker; die Antwort ist ohnehin
 * nur für den `requester_id`-Pubkey gewrappt, ein gefälschtes `requester_id`
 * liefert dem Fälscher also nichts Lesbares.
 */
export interface CloudDelegationRequestMessage {
  kind: 'cloud-delegation';
  op: 'request';
  space_id: string;
  requester_id: string;
  ts: string;
}

export type CloudDelegationSyncMessage = CloudDelegationMessage | CloudDelegationRequestMessage;

/** True, wenn ein entschlüsselter Sync-Payload ein Delegations-Nachweis (oder
 *  eine Nachweis-Anfrage) ist. */
export function isCloudDelegationMessage(payload: unknown): payload is CloudDelegationSyncMessage {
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
  /** Empfänger, bei denen die Zustellung bestätigt ist (Haus-Sync `ok`). */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — die
   *  Verteilung folgt automatisch, sobald sie einmal online waren. Die UI
   *  (Schritt 4) zeigt das an, statt einen Fehler zu werfen. */
  skippedNoKey: string[];
  /** Key learned, but the grant could not be built or sent (offline, no
   *  session, rejected). The member's catch-up request fetches it. */
  failed: string[];
}

/** The envelope a delegation message arrived in: its house and the
 *  Olm-authenticated sender. */
export interface CloudDelegationEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

/** Answered requests — each answer signs and wraps a fresh grant (5201f: how often is the core's). */
const lastAnswered = new Map<string, number>();

// 3835cr: these rules are the core's (`core/src/cards/cloud/house_keys.rs`,
// part `houseKeys`, card 10 10.54); membership is card 6's, asked here.
const askKeys = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseKeys: q });

/** The capabilities a grant carries: the given ones, else `manage`. */
function grantCapabilities(caps: readonly string[] | undefined): string[] {
  return askKeys({ q: 'capabilities', caps: caps === undefined ? null : [...caps] });
}

/** Who receives a grant: each id once, none empty, never the founder's own device. */
function grantRecipients(ids: readonly string[], founder: string): string[] {
  return askKeys({ q: 'keyRecipients', ids: [...ids], distributor: founder });
}

/** A requester whose roles the founder's choice names gets a grant (none named: nobody). */
function policyAllows(policy: Pick<DelegationPolicy, 'roles'>, requesterRoles: readonly string[]): boolean {
  return askKeys({ q: 'policyAllows', roles: [...policy.roles], requesterRoles: [...requesterRoles] });
}

/** An unwrapped grant counts only for the house and grantee its message names. */
function grantFitsMessage(grant: DelegationGrant, message: CloudDelegationMessage, me: string): boolean {
  return askKeys({ q: 'grantFits', grant: JSON.stringify(grant), message: JSON.stringify(message), me });
}

type DelegationVerdict = { action: 'drop' } | { action: 'request'; requester: string } | { action: 'take' };

/** What an arriving delegation message is: dropped, a request (answered to whom), or a grant to open. */
function delegationMessageVerdict(a: {
  message: CloudDelegationSyncMessage;
  envelope?: CloudDelegationEnvelope;
  me: string;
  senderIsMember: () => boolean;
}): DelegationVerdict {
  return askKeys({
    q: 'delegationVerdict', message: JSON.stringify(a.message ?? null), envelope: JSON.stringify(a.envelope ?? null), me: a.me,
    senderIsMember: !!a.envelope && a.senderIsMember(),
  });
}

/**
 * Gründer-Pfad. Stellt pro Empfänger einen EIGENEN Grant aus, wrappt ihn per
 * ECIES und pusht ihn live über die Haus-Sync — KEINE Server-Ablage (eiserne
 * Regel); wer offline ist, holt per `requestSpaceCloudDelegation` nach. Der
 * Gründer cached für SICH selbst nichts — er ist Founder und darf immer.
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
  if (!cardsReady()) await whenCards();
  const { spaceId, signingKey, founderDeviceId, founderPublicKeyJwk } = args;
  const capabilities = grantCapabilities(args.capabilities);
  const setAt = new Date().toISOString();

  // Empfänger-Liste dedupliziert + ohne den Gründer selbst (er braucht keinen Grant).
  const recipients = grantRecipients(args.granteeDeviceIds, founderDeviceId);

  const delivered: string[] = [];
  const skippedNoKey: string[] = [];
  const failed: string[] = [];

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

    let wrapped: string;
    try {
      const grant = await createDelegationGrant({
        spaceId,
        granteeDeviceId: recipient,
        capabilities,
        ttlDays: args.ttlDays,
        signingKey,
        founderDeviceId,
        founderPublicKeyJwk,
      });
      wrapped = await wrapGrantForRecipient(grant, recipient, recipientPublicKeyJwk);
    } catch (err) {
      console.warn('[delegation] Nachweis bauen/wrappen fehlgeschlagen', err);
      failed.push(recipient);
      continue;
    }

    // Live-Push über die Haus-Sync. Als zugestellt zählt nur, was der Haus-Sync
    // bestätigt — sonst stand ein nie gesendeter Nachweis im Merker als
    // ausgestellt und die Auto-Erneuerung hielt den Empfänger für bedient. Wer
    // offline ist, holt beim nächsten Raum-Öffnen über requestSpaceCloudDelegation nach.
    const message: CloudDelegationMessage = {
      kind: 'cloud-delegation',
      space_id: spaceId,
      grantee_device_id: recipient,
      wrapped_blob: wrapped,
      set_by: founderDeviceId,
      set_at: setAt,
    };
    const res = await sendSpaceSync(recipient, message).catch(() => null);
    if (res?.ok) delivered.push(recipient);
    else failed.push(recipient);
  }

  return { delivered, skippedNoKey, failed };
}

/**
 * Empfänger-Pfad (Live + Anfrage). Entpackt einen über die Haus-Sync
 * zugestellten Grant und cached ihn lokal; eine Catch-up-Anfrage
 * (`op:'request'`) wird stattdessen beantwortet (`respondToDelegationRequest`).
 * `myPrivateKeyJwk` is the own opening key (`getOpeningKey(identity)`: the
 * identity key, or the seal key on a keystore/passkey device). Der Grant wird nur abgelegt, wenn er für das
 * eigene Gerät und den Raum der Nachricht ausgestellt ist UND vom lokal bekannten
 * Gründer des Hauses stammt (`verifyDelegationGrant`, S17) — wer die Nachricht
 * geschickt hat, zählt nicht, nur wessen Signatur sie trägt. Ohne diese Prüfung
 * könnte jeder, der einen Haus-Sync-Umschlag zustellt, einen erfundenen Grant
 * ablegen (und mit höherem `issued_at` einen echten verdrängen, 1320a).
 */
export async function applyIncomingCloudDelegation(
  message: CloudDelegationSyncMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
  envelope?: CloudDelegationEnvelope,
): Promise<boolean> {
  if (!cardsReady()) await whenCards();
  // With the envelope (the dispatcher passes it): the house is the envelope's
  // and the sender a current member — the request is answered to the
  // AUTHENTICATED sender, never to `requester_id` from the body.
  const verdict = delegationMessageVerdict({
    message, envelope, me: myDeviceId,
    senderIsMember: () => !!envelope && isSpaceMemberDevice(envelope.spaceId, (envelope.senderDeviceId ?? '').trim()),
  });
  if (verdict.action === 'drop') return false;
  if (verdict.action === 'request') {
    await respondToDelegationRequest(message.space_id, verdict.requester, myDeviceId);
    return true;
  }
  message = message as CloudDelegationMessage;
  try {
    const grant = await unwrapGrant(message.wrapped_blob, myPrivateKeyJwk, myDeviceId);
    if (!grantFitsMessage(grant, message, myDeviceId)) return false;
    const grantSpace = loadSpaces().find((s) => s.id === message.space_id);
    // 3510ab: issued by any device of the founder.
    if (!(await verifyDelegationGrant(grant, grantSpace ? (id) => isFounderSender(grantSpace, id) : null))) return false;
    await cacheDelegation(grant);
    try { window.dispatchEvent(new Event(DELEGATIONS_CHANGED_EVENT)); } catch { /* SSR */ }
    return true;
  } catch (err) {
    console.warn('[delegation] Entpacken/Cachen fehlgeschlagen', err);
    return false;
  }
}

/**
 * Requester-Seite (Catch-up, Ersatz der früheren Server-Blob-Ablage): bittet den
 * GRÜNDER um den eigenen Verwalter-Nachweis. Beim Öffnen der Haus-Wolke aufrufen
 * (analog `requestSpaceCloudFolderKeys`). Fire-and-forget: ist der Gründer
 * gerade offline, folgt der Catch-up beim nächsten Öffnen.
 */
export async function requestSpaceCloudDelegation(spaceId: string): Promise<void> {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  const founderId = space?.founderId;
  // Der Gründer braucht keinen Nachweis — er darf immer (3510ab: auf jedem seiner Geräte).
  // 5201f: whom the catch-up asks is the core's.
  if (!cardsReady()) await whenCards();
  if (askKeys<string | null>({ q: 'delegationTarget', space: space ? JSON.stringify(space) : null, me }) === null || !founderId) return;
  const message: CloudDelegationRequestMessage = {
    kind: 'cloud-delegation',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: new Date().toISOString(),
  };
  try {
    await sendSpaceSync(founderId, message);
  } catch {
    // Gründer gerade offline — der Catch-up folgt beim nächsten Öffnen.
  }
}

/**
 * Responder-Seite: NUR der Gründer beantwortet eine Nachweis-Anfrage — er hält
 * die kanonische Rechte-Notiz (`space-cloud-delegation-policy.ts`, Aras-Linie
 * 418: keine Server-Liste). Der Anfrager bekommt einen FRISCHEN Grant (das ist
 * zugleich die Erneuerung), NUR wenn seine AKTUELLE Rolle in `policy.roles`
 * steht — dieselbe Bedingung wie die Auto-Erneuerung (418y). Bewusst NICHT
 * `issuedDeviceIds`: wer die Rolle verloren hat, bekäme sonst über die Anfrage
 * endlos frische Nachweise und der Entzug-per-Ablauf wäre ausgehebelt.
 * Sonst keine Antwort (fail-closed). Best-effort.
 */
async function respondToDelegationRequest(
  spaceId: string,
  requesterId: string,
  myDeviceId: string,
): Promise<void> {
  if (!cardsReady()) await whenCards();
  // 5201f: never nobody, this device or the server (the core's).
  if (!askKeys<boolean>({ q: 'answerable', requester: requesterId ?? '', me: myDeviceId ?? '' })) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  // 3510ab: the founder device that acts right now answers — one of them, not each.
  if (!space || !space.founderId || !actsForFounder(space, hausIdentity(spaceId))) return;
  const requester = (space.members ?? []).find(m => memberHasDevice(m, requesterId));
  if (!requester) return; // kein aktuelles Mitglied — kein Nachweis
  const policy = loadDelegationPolicy(spaceId);
  if (!policy) return;
  const requesterRoles = memberRoleList(requester);
  if (!policyAllows(policy, requesterRoles)) return;
  // 5201f: once in 30 s per member, the memory wiped past 500 (the core's).
  const throttleKey = `${spaceId}|${requesterId}`;
  const now = Date.now();
  const gate = askKeys<{ answer: boolean; clear: boolean }>({ q: 'throttle', last: lastAnswered.get(throttleKey), now, size: lastAnswered.size });
  if (!gate.answer) return;
  if (gate.clear) lastAnswered.clear();
  lastAnswered.set(throttleKey, now);

  const identity = hausIdentity(spaceId);
  if (!identity?.publicKeyJwk) return;
  let signingKey: SigningKey;
  try {
    signingKey = getSigningKey(identity);
  } catch {
    return;
  }
  const result = await distributeDelegation({
    spaceId,
    granteeDeviceIds: [requesterId],
    signingKey,
    founderDeviceId: myDeviceId,
    founderPublicKeyJwk: identity.publicKeyJwk,
  });
  // Frisch bediente Geräte im Merker nachführen, damit die Auto-Erneuerung
  // (418y) sie künftig mitnimmt. Ablauf-Zeit nicht anfassen — sie gehört zur
  // letzten Sammel-Ausgabe.
  if (result.delivered.includes(requesterId) && !policy.issuedDeviceIds.includes(requesterId)) {
    saveDelegationPolicy(spaceId, {
      ...policy,
      issuedDeviceIds: [...policy.issuedDeviceIds, requesterId],
    });
  }
}

// ── 3835cr: the rules, one call each ─────────────────────────────────────────
// The vectors (`scripts/native-shared/vectors/house-keys.ts`) drive these.
export const delegationSyncRules = {
  capabilities: (caps: readonly string[] | undefined): string[] => grantCapabilities(caps),
  recipients: (ids: readonly string[], founder: string): string[] => grantRecipients(ids, founder),
  policyAllows: (policy: Pick<DelegationPolicy, 'roles'>, roles: readonly string[]): boolean => policyAllows(policy, roles),
  grantFits: (grant: DelegationGrant, message: CloudDelegationMessage, me: string): boolean => grantFitsMessage(grant, message, me),
  messageVerdict: (a: Parameters<typeof delegationMessageVerdict>[0]): DelegationVerdict => delegationMessageVerdict(a),
};
