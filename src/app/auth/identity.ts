import {
  generateIdentityKeyPair,
  deriveAregolandId,
  exportKeyPairAsJWK,
} from "./crypto";
import { initSubscription, loadSubscription } from "./subscription";
import { initFsk, loadFsk, saveFsk, type FskStatus } from "./fsk";

/**
 * Schlüsselmaterial-Backend einer Identität (Sub e Phase 1).
 *  - 'software':         lokal in localStorage (aktueller Default)
 *  - 'hardware-android': Android-Keystore-Backed (Phase 2)
 *  - 'hardware-webauthn':WebAuthn-Authenticator (Phase 2)
 */
export type KeyMaterial = 'software' | 'hardware-android' | 'hardware-webauthn';

export interface UserIdentity {
  aregolandId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
  keyMaterial?: KeyMaterial;
}

/** Server-seitige Kind-Daten (von GET /whoami) */
export interface LinkedChild {
  child_id: string;
  fsk_stufe: number;
  nickname_self_edit?: boolean;
  calls_enabled?: boolean;
  max_call_participants?: number;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  displayName?: string;
}

const STORAGE_KEY = "aregoland_identity";

/** Erstellt eine neue Identität, speichert sie lokal und gibt sie zurück. */
export async function createIdentity(displayName: string): Promise<UserIdentity> {
  const keyPair = await generateIdentityKeyPair();
  const aregolandId = await deriveAregolandId(keyPair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(keyPair);

  const identity: UserIdentity = {
    aregolandId,
    displayName: displayName.trim() || aregolandId,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: 'software',
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  initSubscription();
  initFsk();
  return identity;
}

/** Lädt die lokal gespeicherte Identität, oder null wenn keine vorhanden. */
export function loadIdentity(): UserIdentity | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserIdentity;
  } catch {
    return null;
  }
}

/** Löscht die lokale Identität (Abmelden / Konto entfernen). */
export function deleteIdentity(): void {
  localStorage.removeItem(STORAGE_KEY);
}

// ── Kind-Konten ──────────────────────────────────────────────────────────────

/** Prüft ob das aktuelle Konto ein Kind-Konto ist */
export function isChildAccount(): boolean {
  try {
    const id = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return id.is_child === true;
  } catch { return false; }
}

/** Gibt die Verwalter-IDs des Kind-Kontos zurück */
export function getVerwalter(): string[] {
  try {
    const id = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return Array.isArray(id.guardians) ? id.guardians : [];
  } catch { return []; }
}

/** Setzt das Konto als Kind-Konto mit Verwalter (max 2) */
export function setKindStatus(parentId: string): void {
  try {
    const id = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    id.is_child = true;
    const guardians: string[] = Array.isArray(id.guardians) ? id.guardians : [];
    if (!guardians.includes(parentId) && guardians.length < 2) {
      guardians.push(parentId);
    }
    id.guardians = guardians;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(id));
  } catch {}
}

/** Erstellt QR-Payload fuer Kind-Verknuepfung — enthaelt NUR die Eltern-Arego-ID */
export function createChildLinkPayload(parentIdentity: UserIdentity): string {
  return parentIdentity.aregolandId;
}

/** Dekodiert QR-Payload — gibt Eltern-Arego-ID zurueck oder null */
export function decodeChildLinkPayload(scanned: string): string | null {
  const id = scanned.trim();
  // Arego-ID Format: AC-XXXX-XXXXXXXX
  if (id.startsWith('AC-') && id.length >= 7) return id;
  return null;
}

/** Erstellt ein Kind-Konto und speichert es lokal (auf dem Kind-Gerät) */
export async function createChildIdentity(
  displayName: string,
  parentId: string,
  fsk: 6 | 12 | 16 | 18 = 6
): Promise<UserIdentity & { accountType: 'child'; parentId: string; fsk: number }> {
  const keyPair = await generateIdentityKeyPair();
  const aregolandId = await deriveAregolandId(keyPair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(keyPair);

  const identity = {
    aregolandId,
    displayName: displayName.trim() || aregolandId,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: 'software' as KeyMaterial,
    accountType: 'child' as const,
    parentId,
    fsk,
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  return identity;
}

// ── EUDI Hash ──────────────────────────────────────────────────────────────

const EUDI_HASH_KEY = "aregoland_eudi_hash";

/** Registriert einen EUDI-Hash fuer das aktuelle Konto und synchronisiert mit Server. */
export async function registerEudiHash(hash: string): Promise<void> {
  const normalized = hash.trim();
  if (!normalized) return;
  localStorage.setItem(EUDI_HASH_KEY, normalized);
  // Hash auch im FSK-Status speichern
  const fsk = loadFsk();
  if (fsk) {
    fsk.eudiHash = normalized;
    saveFsk(fsk);
  }
  // Hash auf Server speichern (ARE-305)
  const identity = loadIdentity();
  if (identity) {
    try {
      await fetch('/eudi/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aregoland_id: identity.aregolandId, eudi_hash: normalized }),
      });
    } catch {
      // Server nicht erreichbar — Hash ist lokal gespeichert, wird beim nächsten Heartbeat synchronisiert
    }
  }
}

/** Gibt den gespeicherten EUDI-Hash zurueck, oder null. */
export function getEudiHash(): string | null {
  return localStorage.getItem(EUDI_HASH_KEY);
}

// ── Multi-Device-Mapping (Aufgabe 1070, Sub b) ──────────────────────────────

export interface LinkedDevice {
  aregolandId: string;
  isPrimary: boolean;
  isSeparated: boolean;
  deviceName: string | null;
  createdAt: string;
  lastSeenAt: string;
  online: boolean;
  hasAttestation: boolean;
}

interface ServerLinkedRow {
  aregoland_id: string;
  is_primary: boolean;
  is_separated: boolean;
  device_name: string | null;
  created_at: string;
  last_seen_at: string;
  online?: boolean;
  has_attestation?: boolean;
}

function mapLinked(rows: ServerLinkedRow[] | undefined): LinkedDevice[] {
  if (!Array.isArray(rows)) return [];
  return rows.map(r => ({
    aregolandId: r.aregoland_id,
    isPrimary: !!r.is_primary,
    isSeparated: !!r.is_separated,
    deviceName: r.device_name ?? null,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    online: !!r.online,
    hasAttestation: !!r.has_attestation,
  }));
}

export interface RecoverFoundResult {
  aregolandId: string;
  fskLevel: number;
  subscription: { status: string; gueltig_bis?: string | null } | null;
  profile: { displayName?: string; firstName?: string; lastName?: string; nickname?: string; publicKeyJwk?: JsonWebKey } | null;
  isChild: boolean;
  guardianIds: string[];
  callsEnabled: boolean;
  maxCallParticipants: number;
  linkedIdentities: LinkedDevice[];
}

export type RecoverResult = { found: false } | { found: true; existing: RecoverFoundResult };

/**
 * Fragt den Server, ob ein EUDI-Hash bereits existiert.
 * Anders als früher wird hier **keine** Identität mehr lokal gespeichert —
 * der Caller muss explizit `addThisDeviceToEudi` oder `replaceDeviceOnEudi`
 * aufrufen, sobald der Nutzer sich entschieden hat.
 */
export async function recoverByEudiHash(hash: string): Promise<RecoverResult> {
  const normalized = hash.trim();
  if (!normalized) return { found: false };
  try {
    const resp = await fetch('/eudi/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eudi_hash: normalized }),
    });
    const data = await resp.json();
    if (!data.found || !data.aregoland_id) return { found: false };
    return {
      found: true,
      existing: {
        aregolandId: data.aregoland_id,
        fskLevel: data.fsk_level ?? 6,
        subscription: data.subscription ?? null,
        profile: data.profile ?? null,
        isChild: !!data.is_child,
        guardianIds: [data.guardian_1, data.guardian_2].filter(Boolean),
        callsEnabled: !!data.calls_enabled,
        maxCallParticipants: data.max_call_participants ?? 2,
        linkedIdentities: mapLinked(data.linked_identities),
      },
    };
  } catch {
    // Server nicht erreichbar → lokale Suche (Demo-Modus, Single-Device-Annahme)
    const localHash = localStorage.getItem(EUDI_HASH_KEY);
    const identity = loadIdentity();
    if (localHash === normalized && identity) {
      const fsk = loadFsk();
      return {
        found: true,
        existing: {
          aregolandId: identity.aregolandId,
          fskLevel: fsk?.level ?? 6,
          subscription: null,
          profile: { displayName: identity.displayName },
          isChild: false,
          guardianIds: [],
          callsEnabled: true,
          maxCallParticipants: 2,
          linkedIdentities: [{
            aregolandId: identity.aregolandId,
            isPrimary: true,
            isSeparated: false,
            deviceName: null,
            createdAt: identity.createdAt,
            lastSeenAt: identity.createdAt,
            online: true,
            hasAttestation: false,
          }],
        },
      };
    }
    return { found: false };
  }
}

/** Default-Gerätename aus User-Agent / Plattform — vom Nutzer in DevicesTab überschreibbar. */
export function defaultDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Unbekanntes Gerät';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android-Gerät';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS-Gerät';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows-PC';
  if (/Linux/i.test(ua)) return 'Linux-PC';
  return 'Gerät';
}

/** Persistiert FSK + Abo + Kind-Status aus dem Recover-Result lokal. */
function applyRecoverState(hash: string, existing: RecoverFoundResult, identity: UserIdentity): void {
  localStorage.setItem(EUDI_HASH_KEY, hash);
  if (existing.isChild && existing.guardianIds.length) {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    stored.is_child = true;
    stored.guardians = existing.guardianIds;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  }
  const fskStatus: FskStatus = {
    level: existing.fskLevel,
    verified: true,
    verifiedAt: new Date().toISOString(),
    method: 'eudi',
    eudiHash: hash,
  };
  saveFsk(fskStatus);
  if (existing.subscription) {
    const sub = {
      status: existing.subscription.status === 'active' ? 'active' : existing.subscription.status,
      gueltigBis: existing.subscription.gueltig_bis,
      plan: 'basic',
    };
    localStorage.setItem('aregoland_subscription', JSON.stringify(sub));
  } else if (!loadSubscription()) {
    initSubscription();
  }
  // Display name vom Server-Profil übernehmen wenn lokal noch leer
  if (existing.profile?.displayName && (!identity.displayName || identity.displayName === identity.aregolandId)) {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    stored.displayName = existing.profile.displayName;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  }
}

/**
 * „Dieses Gerät hinzufügen" — generiert eigenes Schlüsselpaar mit eigener Aregoland-ID,
 * verknüpft sie unter dem EUDI-Hash via POST /identity/link, speichert lokal.
 * Server wählt automatisch: Erstgerät = primary, alle weiteren = sekundär.
 */
export async function addThisDeviceToEudi(
  hash: string,
  existing: RecoverFoundResult,
  deviceName?: string,
): Promise<UserIdentity> {
  const normalized = hash.trim();
  const keyPair = await generateIdentityKeyPair();
  const aregolandId = await deriveAregolandId(keyPair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(keyPair);
  const displayName = existing.profile?.displayName?.trim() || aregolandId;
  const identity: UserIdentity = {
    aregolandId,
    displayName,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: 'software',
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));

  const resp = await fetch('/identity/link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: normalized,
      aregoland_id: aregolandId,
      device_name: deviceName ?? defaultDeviceName(),
    }),
  });
  if (!resp.ok) {
    // Lokal wieder entfernen, damit Welcome-Flow nicht hängen bleibt
    localStorage.removeItem(STORAGE_KEY);
    throw new Error('identity_link_failed');
  }
  applyRecoverState(normalized, existing, identity);
  return identity;
}

/**
 * „Bestehendes Gerät ablösen" — fügt dieses Gerät hinzu (link) und entfernt
 * danach das vom Nutzer gewählte alte Gerät via /identity/unlink.
 */
export async function replaceDeviceOnEudi(
  hash: string,
  existing: RecoverFoundResult,
  targetAregolandIdToUnlink: string,
  deviceName?: string,
): Promise<UserIdentity> {
  const identity = await addThisDeviceToEudi(hash, existing, deviceName);
  try {
    await fetch('/identity/unlink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eudi_hash: hash.trim(),
        aregoland_id: identity.aregolandId,
        target_aregoland_id: targetAregolandIdToUnlink,
      }),
    });
  } catch {
    // Schon hinzugefügt — Unlink kann nachträglich vom DevicesTab erledigt werden
  }
  return identity;
}

/** Liste aller verknüpften Geräte unter dem aktuellen EUDI-Hash. */
export async function listLinkedDevices(): Promise<LinkedDevice[]> {
  const eudi = getEudiHash();
  if (!eudi) return [];
  try {
    const resp = await fetch('/identity/list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eudi_hash: eudi }),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return mapLinked(data.linked_identities);
  } catch {
    return [];
  }
}

export async function setPrimaryDevice(targetAregolandId: string): Promise<LinkedDevice[]> {
  const eudi = getEudiHash();
  const identity = loadIdentity();
  if (!eudi || !identity) return [];
  const resp = await fetch('/identity/set-primary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: eudi,
      aregoland_id: identity.aregolandId,
      target_aregoland_id: targetAregolandId,
    }),
  });
  if (!resp.ok) throw new Error('set_primary_failed');
  const data = await resp.json();
  return mapLinked(data.linked_identities);
}

export async function unlinkDevice(targetAregolandId: string): Promise<LinkedDevice[]> {
  const eudi = getEudiHash();
  const identity = loadIdentity();
  if (!eudi || !identity) return [];
  const resp = await fetch('/identity/unlink', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: eudi,
      aregoland_id: identity.aregolandId,
      target_aregoland_id: targetAregolandId,
    }),
  });
  if (!resp.ok) throw new Error('unlink_failed');
  const data = await resp.json();
  return mapLinked(data.linked_identities);
}

/** Setzt einen vom Nutzer gewählten Anzeige-Namen für ein verknüpftes Gerät. */
export async function setLinkedDeviceName(targetAregolandId: string, name: string): Promise<void> {
  const eudi = getEudiHash();
  if (!eudi) return;
  // /identity/link ist idempotent: wenn die Zeile schon existiert, wird nur device_name + last_seen aktualisiert.
  await fetch('/identity/link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eudi_hash: eudi, aregoland_id: targetAregolandId, device_name: name }),
  });
}
