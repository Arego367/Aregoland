/**
 * Haus-Wolke-Anbieter-Geheimnisse — client-seitiger kanonischer Speicher (524bi).
 *
 * Schwester von `cloud-folder-secret-sync.ts` (Nutzer-Wolke, 524ax), aber für die
 * HAUS-Wolke und mit einem anderen Verteil-Modell:
 *
 *  - NUTZER-Wolke: die Secrets gehören dem Nutzer und gleichen sich P2P zwischen
 *    seinen EIGENEN Geräten ab (device-sync, EUDI-Kanal).
 *  - HAUS-Wolke: die Speicher-Geheimnisse (S3 `secretKey`, WebDAV/SFTP
 *    `password`/`privateKey`/`passphrase`) dürfen NICHT an alle Mitglieder — das
 *    wäre ein Sicherheitsloch (jedes Mitglied könnte den Haus-Speicher an den
 *    App-Regeln vorbei lesen/löschen, CEO 524bk). Stattdessen das BRÜCKEN-Modell
 *    (Weg B, Aras 524bs / CEO 524bt): nur die speicher-besitzenden Geräte —
 *    Gründer + ausdrücklich delegierte Verwalter (CAP_MANAGE) — halten das
 *    Geheimnis und sind der Transfer-Punkt. Mitglieder schieben ihre Bytes P2P
 *    über die Brücke (Wiring-Schritt), bekommen das Geheimnis aber NIE.
 *
 * Transport deshalb NICHT device-sync, sondern die bestehende HAUS-Sync
 * (`sendSpaceSync` / `space_sync_enc`, libsignal 1:1) — derselbe Kanal wie die
 * Ordner-Schlüssel- und Delegations-Verteilung (`space-cloud-folder-key-sync.ts`,
 * `space-cloud-delegation-sync.ts`). Jede Zustellung wird zusätzlich per ECIES für
 * genau den Brücken-Empfänger verpackt (`encryptForRecipient`), damit selbst
 * innerhalb des Hauses nur das beabsichtigte Brücken-Gerät das Geheimnis öffnet.
 *
 * EISERNE REGEL (CEO 524bc/524aw, härter als bei Ordner-Schlüsseln): Die
 * Speicher-Geheimnisse laufen NIE über den Server — auch nicht als verschlüsselter
 * Catch-up-Blob. Ein Speicher-Zugang erlaubt VOLLEN Lese-/Schreib-/Lösch-Zugriff
 * auf den gesamten Eimer, außerhalb der App-Regeln — er ist gefährlicher als ein
 * Inhalts-Schlüssel und gehört damit bewusst in die STRENGERE Kategorie. Anders
 * als `space_cloud_folder_keys`/`space_cloud_delegation` (gewrappte Blob-Ablage
 * für Offline-Catch-up, bewusst behalten) gibt es hier KEINE Server-Ablage: rein
 * live-P2P. Ein Brücken-Gerät, das beim Setzen offline war, bekommt das Geheimnis
 * erst, wenn es einmal mit dem Gründer zusammen online ist (Catch-up = eigener
 * Folge-Schritt mit Empfänger-Gating). Das parallele bestehende Server-Posting
 * (`setSpaceFolderProviderChain` an den Server, damit der Byte-Proxy bis A6b/524ak
 * weitersigniert) bleibt im Übergangsfenster — kein NEUER Server-Kontakt.
 *
 * Speicherung lokal: unverschlüsselt in `localStorage`, konsistent mit
 * `cloud-folder-secret-sync.ts`. Konfliktauflösung: Last-Write-Wins via `updatedAt`
 * + Lösch-Notizen (Tombstones, Aufgabe 370).
 */

import { extractProviderSecrets, FOLDER_PROVIDER_SECRET_FIELDS } from '@/app/lib/cloud-folder-secret-sync';
import { encryptForRecipient, decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { loadDelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';
import {
  markTombstone,
  clearTombstone,
  isResurrection,
} from '@/app/lib/device-sync-tombstones';

const STORE_KEY = 'aregoland_space_cloud_folder_secrets';
const POT = 'space_folder_secret'; // Lösch-Notiz-Topf (370)
const NOTIFY = 'aregoland-space-cloud-folder-secrets-changed'; // UI-Reaktivität

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Ein lokal gehaltenes Haus-Anbieter-Geheimnis (nur auf Brücken-Geräten). */
export interface SpaceFolderProviderSecretRecord {
  /** `${spaceId}:${folderId}:${position}`. */
  id: string;
  spaceId: string;
  folderId: string;
  position: number;
  provider: string;
  /** Nur die geheimen Felder (Spiegel von `CRED_SECRET_FIELDS`). */
  secrets: Record<string, unknown>;
  /**
   * 524bv: NON-SECRET Provider-Config (S3 `endpoint`/`region`/`bucket`/`accessKey`
   * bzw. WebDAV `url`/`username`). Reist im selben ECIES-Blob NUR an die Brücken —
   * damit ein Brücken-Gerät den Direkt-Adapter ohne Server-Round-Trip bauen kann
   * (anders als die Nutzer-Wolke gibt es für die Haus-Wolke keinen
   * providerAccountRef-Index; nach A6b ist die maskierte Server-Config ohnehin weg).
   */
  config?: Record<string, unknown>;
  updatedAt: string;
}

/**
 * Nutzlast über den Haus-Sync-Envelope. `kind` unterscheidet sie vom Voll-Sync,
 * von Ordner-Schlüsseln und Delegationen. Der eigentliche Geheimnis-Inhalt steckt
 * im ECIES-`wrapped_blob` (bei `upsert`); auf der Wire stehen nur die Routing-/
 * Debug-Felder (space/folder/position), die nicht geheim sind.
 */
export interface SpaceFolderProviderSecretMessage {
  kind: 'space-folder-secret';
  op: 'upsert' | 'remove';
  space_id: string;
  folder_id: string;
  position: number;
  recipient_device_id: string;
  /** ECIES-verpackter JSON-Record (nur bei `op:'upsert'`). */
  wrapped_blob?: string;
  set_by: string;
  set_at: string;
}

/** True, wenn ein entschlüsselter Haus-Sync-Payload ein Anbieter-Geheimnis ist. */
export function isSpaceFolderProviderSecretMessage(
  payload: unknown,
): payload is SpaceFolderProviderSecretMessage {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { kind?: unknown }).kind === 'space-folder-secret'
  );
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

/** Fehlender Zeitstempel → epoch (= verliert immer). */
function ts(updatedAt?: string): number { return updatedAt ? Date.parse(updatedAt) || 0 : 0; }

function safeRead(): SpaceFolderProviderSecretRecord[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as SpaceFolderProviderSecretRecord[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(list: SpaceFolderProviderSecretRecord[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  } catch {
    /* Speicher voll/verweigert — Silent-Fail (wie tombstones). */
  }
}

function dispatch(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOTIFY));
}

/** Stabiler Schlüssel — Haus-skopiert (anders als die Nutzer-Wolke). */
export function spaceFolderProviderSecretId(spaceId: string, folderId: string, position: number): string {
  return `${spaceId}:${folderId}:${position}`;
}

/**
 * 524bv: Komplement zu `extractProviderSecrets` — alle Config-Felder OHNE die
 * geheimen. Diese non-secret Felder darf ein Brücken-Gerät behalten, um den
 * Direkt-Adapter zu bauen; sie sind kein Geheimnis, reisen aber trotzdem nur an
 * Brücken (selber ECIES-Blob), weil nur Brücken überhaupt einen Adapter brauchen.
 */
function extractNonSecretConfig(
  provider: string,
  config: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const secretFields = new Set<string>(FOLDER_PROVIDER_SECRET_FIELDS[provider] ?? []);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (secretFields.has(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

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

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

function internalSave(record: SpaceFolderProviderSecretRecord): boolean {
  if (isResurrection(POT, record.id, ts(record.updatedAt))) return false;
  const all = safeRead();
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(POT, record.id);
  safeWrite(all);
  dispatch();
  return true;
}

function internalRemove(id: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT, id, deletedAtMs);
  const all = safeRead();
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(filtered);
  dispatch();
  return true;
}

// ── Brücken-Identität ─────────────────────────────────────────────────────────

/**
 * Die Brücken-Geräte eines Hauses (Weg B): der Gründer plus die Geräte, denen der
 * Gründer ausdrücklich CAP_MANAGE delegiert hat. Quelle der Wahrheit ist die lokale
 * Notiz des Gründers (`space-cloud-delegation-policy.ts` → `issuedDeviceIds`); der
 * Server führt KEINE Rechte-Liste (Aras-Linie 418). Auf einem Nicht-Gründer-Gerät
 * ist die Liste evtl. unvollständig — das Geheimnis verteilt aber ohnehin der
 * Gründer (Founder-Pfad), für den die Liste vollständig ist.
 */
export function listBridgeDeviceIds(spaceId: string): string[] {
  const ids = new Set<string>();
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (space?.founderId) ids.add(space.founderId);
  const policy = loadDelegationPolicy(spaceId);
  for (const d of policy?.issuedDeviceIds ?? []) if (d) ids.add(d);
  ids.delete('aregoland');
  return Array.from(ids);
}

// ── Lese-Seite (für das Wiring) ───────────────────────────────────────────────

/** Die geheimen Felder eines Haus-Ordner-Provider-Slots, oder `null`. */
export function getSpaceFolderProviderSecret(
  spaceId: string,
  folderId: string,
  position: number,
): Record<string, unknown> | null {
  const id = spaceFolderProviderSecretId(spaceId, folderId, position);
  const rec = safeRead().find((r) => r.id === id);
  return rec ? rec.secrets : null;
}

/**
 * 524bv: Die VOLLE Provider-Config (non-secret + secret) eines Haus-Ordner-Slots,
 * fertig für `resolveStorageAdapter`. `null`, wenn dieses Gerät keine Brücke ist
 * (kein Geheimnis lokal) — dann gibt es keinen Direkt-Adapter und der Aufrufer
 * fällt auf den Server-Proxy / das Brücken-Relay zurück.
 */
export function getSpaceFolderProviderFullConfig(
  spaceId: string,
  folderId: string,
  position: number,
): Record<string, unknown> | null {
  const id = spaceFolderProviderSecretId(spaceId, folderId, position);
  const rec = safeRead().find((r) => r.id === id);
  if (!rec) return null;
  return { ...(rec.config ?? {}), ...rec.secrets };
}

/** Alle gespeicherten Haus-Anbieter-Geheimnisse (Export/Debug). */
export function readSpaceFolderProviderSecrets(): SpaceFolderProviderSecretRecord[] {
  return safeRead();
}

// ── Verteilung an die Brücken-Geräte (Gründer-Pfad, live-P2P) ─────────────────

export interface DistributeSpaceSecretResult {
  /** Brücken-Empfänger, an die das Geheimnis live gepusht wurde. */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — folgt
   *  automatisch, sobald sie einmal online waren. */
  skippedNoKey: string[];
}

/**
 * Wrappt einen Geheimnis-Record per ECIES für genau einen Brücken-Empfänger und
 * pusht ihn live über die Haus-Sync. KEINE Server-Ablage (eiserne Regel).
 */
async function pushSecretToBridge(
  record: SpaceFolderProviderSecretRecord,
  recipientDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
  setBy: string,
): Promise<void> {
  const plaintext = textEncoder.encode(JSON.stringify(record));
  const blob = await encryptForRecipient(
    recipientDeviceId,
    recipientPublicKeyJwk,
    plaintext.buffer as ArrayBuffer,
  );
  const wrapped = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  const message: SpaceFolderProviderSecretMessage = {
    kind: 'space-folder-secret',
    op: 'upsert',
    space_id: record.spaceId,
    folder_id: record.folderId,
    position: record.position,
    recipient_device_id: recipientDeviceId,
    wrapped_blob: wrapped,
    set_by: setBy,
    set_at: record.updatedAt,
  };
  await sendSpaceSync(recipientDeviceId, message);
}

/**
 * Teilt einem Brücken-Gerät mit, dass ein Slot entfernt wurde (Kette gekürzt/
 * umsortiert). Die Routing-Felder (space/folder/position) sind nicht geheim, also
 * kein `wrapped_blob` nötig — der Empfänger setzt nur seine lokale Lösch-Notiz.
 */
async function pushRemovalToBridge(
  spaceId: string,
  folderId: string,
  position: number,
  recipientDeviceId: string,
  setBy: string,
): Promise<void> {
  const message: SpaceFolderProviderSecretMessage = {
    kind: 'space-folder-secret',
    op: 'remove',
    space_id: spaceId,
    folder_id: folderId,
    position,
    recipient_device_id: recipientDeviceId,
    set_by: setBy,
    set_at: nowIso(),
  };
  await sendSpaceSync(recipientDeviceId, message);
}

/**
 * Verteilt einen lokal vorhandenen Geheimnis-Record an die übrigen Brücken-Geräte.
 * Wird vom Gründer/Verwalter-Gerät aufgerufen, das das Geheimnis selbst gesetzt hat.
 */
export async function distributeSpaceFolderProviderSecret(args: {
  record: SpaceFolderProviderSecretRecord;
  bridgeDeviceIds: string[];
  setByDeviceId: string;
}): Promise<DistributeSpaceSecretResult> {
  const { record, setByDeviceId } = args;
  const recipients = Array.from(new Set(args.bridgeDeviceIds)).filter(
    (id) => id && id !== setByDeviceId && id !== 'aregoland',
  );
  const delivered: string[] = [];
  const skippedNoKey: string[] = [];
  for (const recipient of recipients) {
    try {
      const info = await lookupRecipientPublicKey(recipient);
      await pushSecretToBridge(record, recipient, info.public_key_jwk, setByDeviceId);
      delivered.push(recipient);
    } catch {
      // P-256-Schlüssel noch nicht gelernt o. ä. — kein harter Fehler; folgt, sobald
      // beide einmal online waren (gleiche Semantik wie Ordner-Schlüssel-Verteilung).
      skippedNoKey.push(recipient);
    }
  }
  return { delivered, skippedNoKey };
}

// ── Capture (vom Setzen der Provider-Kette aufgerufen) ────────────────────────

/**
 * Trägt das Geheimnis eines Haus-Ordner-Provider-Slots LOKAL ein (Brücken-Gerät)
 * und gibt den Record zurück (oder `null`, wenn der Provider keine Secrets kennt
 * bzw. kein Secret-Feld befüllt ist — leeres Editor-Feld = bestehendes behalten).
 * Verteilt NICHT von selbst — der Aufrufer entscheidet über die Brücken-Fan-out.
 */
export function setSpaceFolderProviderSecret(
  spaceId: string,
  folderId: string,
  position: number,
  provider: string,
  config: Record<string, unknown> | null | undefined,
): SpaceFolderProviderSecretRecord | null {
  const secrets = extractProviderSecrets(provider, config);
  if (!secrets) return null;
  const record: SpaceFolderProviderSecretRecord = {
    id: spaceFolderProviderSecretId(spaceId, folderId, position),
    spaceId,
    folderId,
    position,
    provider,
    secrets,
    // 524bv: non-secret Config mitführen, damit die Brücke ohne Server den
    // Direkt-Adapter bauen kann.
    config: extractNonSecretConfig(provider, config),
    updatedAt: nowIso(),
  };
  internalSave(record);
  return record;
}

/** Entfernt das Geheimnis eines Slots lokal (kein Broadcast — siehe prune). */
export function removeSpaceFolderProviderSecret(spaceId: string, folderId: string, position: number): void {
  internalRemove(spaceFolderProviderSecretId(spaceId, folderId, position));
}

/**
 * Entfernt alle Geheimnisse eines Haus-Ordners, deren id NICHT in `keepIds` ist —
 * für den Fall, dass die Provider-Kette gekürzt/umsortiert wurde.
 */
export function pruneSpaceFolderProviderSecrets(spaceId: string, folderId: string, keepIds: Set<string>): void {
  const prefix = `${spaceId}:${folderId}:`;
  for (const rec of safeRead()) {
    if (rec.id.startsWith(prefix) && !keepIds.has(rec.id)) {
      internalRemove(rec.id);
    }
  }
}

/** Ergebnis der synchronen lokalen Capture — Eingabe für die Brücken-Verteilung. */
export interface SpaceProviderChainCaptureResult {
  /** Frisch gesetzte Geheimnis-Records (an die Brücken zu verteilen). */
  stored: SpaceFolderProviderSecretRecord[];
  /** Slots, die mit der Ketten-Änderung weggefallen sind (Lösch-Push an die Brücken). */
  removed: Array<{ folderId: string; position: number }>;
}

/**
 * SYNCHRON, KEIN Netz: trägt die Geheimnisse der gesetzten Kette lokal ein und
 * prunet weggefallene Slots. Der lokale Store ist damit GESCHRIEBEN, BEVOR
 * `setSpaceFolderProviderChain` zurückkehrt — das Wiring (A6b) liest danach kein
 * stale/leeres Geheimnis (Befund Review 524bi). Gibt zurück, was an die Brücken zu
 * verteilen ist (frische Records + weggefallene Slots).
 */
export function captureSpaceProviderChainSecretsLocal(args: {
  spaceId: string;
  folderId: string;
  /** Eingabe-Kette (Klartext-Config mit Secrets, vor dem Server-Posting). */
  inputProviders: Array<{ provider: string; config?: Record<string, unknown> }>;
  /** Server-bestätigte Positionen (zur id-Bildung). */
  resultProviders: Array<{ position: number; provider: string }>;
}): SpaceProviderChainCaptureResult {
  const { spaceId, folderId, inputProviders, resultProviders } = args;
  const keep = new Set<string>();
  const stored: SpaceFolderProviderSecretRecord[] = [];
  for (const p of resultProviders) {
    // Position bleibt erhalten — auch wenn diesmal kein neues Secret eingegeben wurde
    // (leeres Editor-Feld = bestehendes Geheimnis behalten).
    keep.add(spaceFolderProviderSecretId(spaceId, folderId, p.position));
    const input = inputProviders[p.position];
    if (!input) continue;
    const rec = setSpaceFolderProviderSecret(spaceId, folderId, p.position, p.provider, input.config);
    if (rec) stored.push(rec);
  }
  // Weggefallene Positionen dieses Ordners entfernen (lokal) + zum Verteilen merken.
  const prefix = `${spaceId}:${folderId}:`;
  const removed: Array<{ folderId: string; position: number }> = [];
  for (const rec of readSpaceFolderProviderSecrets()) {
    if (rec.id.startsWith(prefix) && !keep.has(rec.id)) {
      removed.push({ folderId: rec.folderId, position: rec.position });
      removeSpaceFolderProviderSecret(rec.spaceId, rec.folderId, rec.position);
    }
  }
  return { stored, removed };
}

/**
 * ASYNC, best-effort: verteilt das Ergebnis der lokalen Capture an die übrigen
 * Brücken-Geräte (Gründer + CAP_MANAGE-Verwalter) — frische Geheimnisse als
 * `upsert`, weggefallene Slots als `remove`, damit kein Brücken-Gerät ein stale
 * Geheimnis behält (Befund Review 524bi). Nie brechend; lokal liegt alles bereits.
 */
export async function distributeSpaceProviderChainSecrets(
  capture: SpaceProviderChainCaptureResult,
  spaceId: string,
  setByDeviceId: string,
): Promise<void> {
  const bridges = listBridgeDeviceIds(spaceId).filter(
    (d) => d && d !== setByDeviceId && d !== 'aregoland',
  );
  if (bridges.length === 0) return;
  for (const recipient of bridges) {
    let publicKeyJwk: JsonWebKey | null = null;
    try {
      publicKeyJwk = (await lookupRecipientPublicKey(recipient)).public_key_jwk;
    } catch {
      // P-256-Schlüssel noch nicht gelernt — diesen Empfänger überspringen; die
      // Verteilung folgt automatisch, sobald beide einmal online waren.
      continue;
    }
    for (const rec of capture.stored) {
      try { await pushSecretToBridge(rec, recipient, publicKeyJwk, setByDeviceId); } catch { /* best-effort */ }
    }
    for (const rm of capture.removed) {
      try { await pushRemovalToBridge(spaceId, rm.folderId, rm.position, recipient, setByDeviceId); } catch { /* best-effort */ }
    }
  }
}

// ── Empfänger-Pfad (Live, über den Inbox-Listener) ────────────────────────────

/**
 * Verarbeitet eine über die Haus-Sync zugestellte Geheimnis-Nachricht. `upsert`
 * entpackt den ECIES-Blob mit dem eigenen Private-Key und legt ihn lokal ab;
 * `remove` löscht den Slot. Nur ein beabsichtigtes Brücken-Gerät kann den Blob
 * öffnen (für seinen Pubkey gewrappt) — der Gründer sendet ohnehin nur an Brücken.
 */
export async function applyIncomingSpaceFolderProviderSecret(
  message: SpaceFolderProviderSecretMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
): Promise<boolean> {
  if (!message || message.recipient_device_id !== myDeviceId) return false;
  if (!message.space_id || !message.folder_id) return false;
  if (message.op === 'remove') {
    internalRemove(
      spaceFolderProviderSecretId(message.space_id, message.folder_id, message.position),
      Date.parse(message.set_at) || Date.now(),
    );
    return true;
  }
  if (!message.wrapped_blob) return false;
  try {
    const buf = base64ToBytes(message.wrapped_blob);
    const plain = await decryptFromSender(myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]));
    const record = JSON.parse(textDecoder.decode(plain)) as SpaceFolderProviderSecretRecord;
    // Defensive: id konsistent zu den Routing-Feldern halten.
    record.id = spaceFolderProviderSecretId(message.space_id, message.folder_id, message.position);
    record.spaceId = message.space_id;
    record.folderId = message.folder_id;
    record.position = message.position;
    internalSave(record);
    return true;
  } catch (err) {
    console.warn('[space-folder-secret] Entpacken/Ablegen fehlgeschlagen', err);
    return false;
  }
}
