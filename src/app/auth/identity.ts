import {
  generateIdentityKeyPair,
  deriveAregolandId,
  exportKeyPairAsJWK,
  importKeyPairFromJWK,
} from "./crypto";
import { initSubscription, loadSubscription } from "./subscription";
import { initFsk, loadFsk, saveFsk, type FskStatus } from "./fsk";

export interface UserIdentity {
  aregolandId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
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

/**
 * Kodiert die Identität als Base64-String für den Recovery-QR-Code.
 * Enthält den privaten Schlüssel — NUR offline aufbewahren!
 */
export function encodeRecoveryPayload(identity: UserIdentity): string {
  const json = JSON.stringify({
    aregolandId: identity.aregolandId,
    displayName: identity.displayName,
    publicKeyJwk: identity.publicKeyJwk,
    privateKeyJwk: identity.privateKeyJwk,
    createdAt: identity.createdAt,
  });
  // btoa kann kein Unicode → erst UTF-8 kodieren
  return btoa(
    new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), '')
  );
}

/**
 * Importiert eine Identität aus einem Recovery-Payload (QR-Code oder Schlüssel-Text).
 * Gibt null zurück wenn das Payload ungültig oder korrumpiert ist.
 */
export async function importFromRecoveryPayload(
  encoded: string
): Promise<UserIdentity | null> {
  try {
    // atob → UTF-8 dekodieren (Unicode-safe)
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes)) as UserIdentity;
    // Schlüssel validieren
    await importKeyPairFromJWK(data.publicKeyJwk, data.privateKeyJwk);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    if (!loadSubscription()) initSubscription();
    if (!loadFsk()) initFsk();
    return data;
  } catch {
    return null;
  }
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

/**
 * Stellt ein Konto per EUDI-Hash wieder her.
 * Sucht server-seitig nach einem registrierten Hash und stellt
 * AregolandID, FSK-Level und Abo-Status wieder her.
 *
 * Wichtig: Der Server speichert keine privaten Schlüssel. Bei EUDI-Recovery
 * wird eine neue Identität mit dem gleichen Arego-ID generiert. Der Nutzer
 * behält seine Arego-ID, Kontakte und Spaces — aber braucht ein neues Schlüsselpaar.
 */
export async function recoverByEudiHash(hash: string): Promise<{
  found: boolean;
  identity?: UserIdentity;
  fskLevel?: number;
  conflict?: { deviceA: string; deviceB: string };
}> {
  const normalized = hash.trim();
  if (!normalized) return { found: false };

  try {
    const resp = await fetch('/eudi/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eudi_hash: normalized }),
    });
    const data = await resp.json();

    if (data.found && data.aregoland_id) {
      // Konflikt zuerst prüfen — bei Konflikt noch keine Wiederherstellung
      if (data.conflict) {
        return { found: true, fskLevel: data.fsk_level, conflict: data.conflict };
      }

      // Neues Schlüsselpaar generieren, alte Arego-ID beibehalten
      const keyPair = await generateIdentityKeyPair();
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(keyPair);

      const displayName = data.profile?.displayName || data.aregoland_id;
      const identity: UserIdentity = {
        aregolandId: data.aregoland_id,
        displayName,
        publicKeyJwk,
        privateKeyJwk,
        createdAt: new Date().toISOString(),
      };

      // Identität lokal speichern
      localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
      localStorage.setItem(EUDI_HASH_KEY, normalized);

      // Kind-Status wiederherstellen
      if (data.is_child && (data.guardian_1 || data.guardian_2)) {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
        stored.is_child = true;
        stored.guardians = [data.guardian_1, data.guardian_2].filter(Boolean);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
      }

      // FSK wiederherstellen
      const fskStatus: FskStatus = {
        level: data.fsk_level ?? 6,
        verified: true,
        verifiedAt: new Date().toISOString(),
        method: 'eudi',
        eudiHash: normalized,
      };
      saveFsk(fskStatus);

      // Abo wiederherstellen wenn vorhanden
      if (data.subscription) {
        const sub = {
          status: data.subscription.status === 'active' ? 'active' : data.subscription.status,
          gueltigBis: data.subscription.gueltig_bis,
          plan: 'basic',
        };
        localStorage.setItem('aregoland_subscription', JSON.stringify(sub));
      } else if (!loadSubscription()) {
        initSubscription();
      }

      return {
        found: true,
        identity,
        fskLevel: data.fsk_level,
      };
    }

    return { found: false };
  } catch {
    // Server nicht erreichbar → lokale Suche (Demo-Modus)
    const localHash = localStorage.getItem(EUDI_HASH_KEY);
    if (localHash === normalized) {
      const identity = loadIdentity();
      if (identity) {
        const fsk = loadFsk();
        return { found: true, identity, fskLevel: fsk?.level ?? 6 };
      }
    }
    return { found: false };
  }
}
