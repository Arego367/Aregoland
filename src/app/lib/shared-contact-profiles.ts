/**
 * Vom-Kontakt-geteilte Profildaten (Aufgabe 63a).
 *
 * GETRENNTER Speicher: Was ein Kontakt über den `profile_share`-P2P-Kanal an
 * uns teilt — sein aktueller Name/Bild/Status — landet hier, pro Kontakt-Arego-ID
 * und NICHT im lokalen Notiz-Speicher (`aregoland_profile` bzw. die manuell
 * gepflegten Contact-Notizfelder). So bleibt „was der Kontakt von sich teilt"
 * sauber getrennt von „was ich mir zu dem Kontakt notiere".
 *
 * LWW (Last-Write-Wins) über `updatedAt`: ein älteres Profil überschreibt nie
 * ein neueres (z.B. beim Catch-up nach Offline-Phasen).
 */

const SHARED_KEY = 'aregoland_shared_contact_profiles';
const MY_UPDATED_AT_KEY = 'aregoland_profile_updated_at';
const MY_DELETED_AT_KEY = 'aregoland_profile_deleted_at';
const PROFILE_KEY = 'aregoland_profile';
const IDENTITY_KEY = 'aregoland_identity';

/** Bild nur über den Kanal teilen, wenn es in eine einzelne DataChannel-Nachricht passt. */
const AVATAR_SHARE_MAX = 200_000;

export interface SharedProfileData {
  displayName?: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  status?: string;
  avatarBase64?: string | null;
}

export interface StoredSharedProfile extends SharedProfileData {
  updatedAt: string; // ISO — LWW gegen ältere Empfänge
}

type SharedProfileMap = Record<string, StoredSharedProfile>;

export function loadSharedContactProfiles(): SharedProfileMap {
  try { return JSON.parse(localStorage.getItem(SHARED_KEY) ?? '{}'); } catch { return {}; }
}

export function getSharedContactProfile(aregolandId: string): StoredSharedProfile | null {
  return loadSharedContactProfiles()[aregolandId] ?? null;
}

/**
 * Schreibt ein eingehendes geteiltes Profil per LWW. Gibt `true` zurück, wenn
 * tatsächlich gespeichert wurde (neuer als der vorhandene Stand). Die Kerndaten
 * werden zuerst OHNE Avatar geschrieben — ein zu großes Avatar-Base64 darf bei
 * Quota-Knappheit nicht Name/Status mitreißen (gleiche Härtung wie child_profile_sync).
 */
export function saveSharedContactProfile(
  aregolandId: string,
  profile: SharedProfileData,
  updatedAt: string,
): boolean {
  if (!aregolandId || !updatedAt) return false;
  const all = loadSharedContactProfiles();
  const existing = all[aregolandId];
  if (existing && Date.parse(existing.updatedAt) >= Date.parse(updatedAt)) return false;

  const { avatarBase64, ...core } = profile;
  all[aregolandId] = { ...core, updatedAt };
  try { localStorage.setItem(SHARED_KEY, JSON.stringify(all)); } catch { return false; }

  if (avatarBase64 !== undefined) {
    all[aregolandId] = { ...all[aregolandId], avatarBase64 };
    try { localStorage.setItem(SHARED_KEY, JSON.stringify(all)); } catch { /* Avatar zu groß — Kerndaten bleiben erhalten */ }
  }
  return true;
}

/** Löscht alle geteilten Profildaten — wird beim vollständigen Kontakt-/Account-Reset mitgerufen. */
export function deleteSharedContactProfiles(): void {
  localStorage.removeItem(SHARED_KEY);
}

/**
 * Entfernt den geteilten Profil-Eintrag EINES Kontakts vollständig (Name, Bild,
 * Status). Aufgerufen, wenn ein Kontakt über den `profile_share`-Kanal das
 * Löschen seines Profils meldet (Aufgabe 69a). Gibt `true` zurück, wenn ein
 * Eintrag entfernt wurde.
 */
export function removeSharedContactProfile(aregolandId: string): boolean {
  if (!aregolandId) return false;
  const all = loadSharedContactProfiles();
  if (!(aregolandId in all)) return false;
  delete all[aregolandId];
  try { localStorage.setItem(SHARED_KEY, JSON.stringify(all)); } catch { return false; }
  return true;
}

/**
 * Baut die eigenen, an Kontakte teilbaren Profildaten aus dem lokalen Profil +
 * Identität. Der Name kommt aus der Identität (`displayName`), sonst aus Vor-/
 * Nachname. Das Bild wird nur mitgegeben, wenn es klein genug für eine einzelne
 * verschlüsselte DataChannel-Nachricht ist (sonst nur Name/Status).
 */
export function buildMyProfileShare(): SharedProfileData {
  let p: Record<string, unknown> = {};
  try { p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}'); } catch { p = {}; }

  let displayName = '';
  try {
    const id = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? '{}');
    if (typeof id.displayName === 'string') displayName = id.displayName;
  } catch { /* ignore */ }
  if (!displayName) {
    displayName = [p.firstName, p.lastName].filter((x): x is string => typeof x === 'string' && !!x).join(' ');
  }

  const out: SharedProfileData = {};
  if (displayName) out.displayName = displayName;
  if (typeof p.firstName === 'string') out.firstName = p.firstName;
  if (typeof p.lastName === 'string') out.lastName = p.lastName;
  if (typeof p.nickname === 'string') out.nickname = p.nickname;
  if (typeof p.status === 'string') out.status = p.status;
  if (typeof p.avatarBase64 === 'string' && p.avatarBase64.length <= AVATAR_SHARE_MAX) {
    out.avatarBase64 = p.avatarBase64;
  }
  return out;
}

/**
 * Zeitstempel der letzten eigenen Profil-Änderung — Grundlage für die LWW-
 * Auflösung beim Empfänger. Fehlt er (Bestandsnutzer), wird er einmalig auf
 * „jetzt" gesetzt, damit der erste Versand greift.
 */
export function getMyProfileUpdatedAt(): string {
  let ts = localStorage.getItem(MY_UPDATED_AT_KEY);
  if (!ts) { ts = new Date().toISOString(); localStorage.setItem(MY_UPDATED_AT_KEY, ts); }
  return ts;
}

/** Setzt den eigenen Profil-Zeitstempel auf „jetzt" (bei jeder Profil-Änderung). */
export function bumpMyProfileUpdatedAt(): string {
  const ts = new Date().toISOString();
  localStorage.setItem(MY_UPDATED_AT_KEY, ts);
  // Eine echte Profil-Änderung hebt einen früheren Lösch-Tombstone auf.
  localStorage.removeItem(MY_DELETED_AT_KEY);
  return ts;
}

/**
 * Markiert das eigene Profil als gelöscht (Aufgabe 69a). Setzt einen Tombstone
 * und bringt den Profil-Zeitstempel auf „jetzt", damit die Lösch-Meldung beim
 * Empfänger per LWW gegen ältere geteilte Profile gewinnt. Der eigentliche
 * Versand läuft über den `profile_share`-Kanal (useProfileBroadcast /
 * flushProfileShare). Der Aufrufer entfernt zusätzlich `aregoland_profile`.
 */
export function markMyProfileDeleted(): string {
  const ts = new Date().toISOString();
  localStorage.setItem(MY_DELETED_AT_KEY, ts);
  localStorage.setItem(MY_UPDATED_AT_KEY, ts);
  return ts;
}

/**
 * True, wenn das eigene Profil gelöscht wurde und (noch) nicht wieder angelegt
 * ist. Sobald wieder ein `aregoland_profile` existiert, gilt es als nicht
 * gelöscht — ein veralteter Tombstone wird ignoriert.
 */
export function isMyProfileDeleted(): boolean {
  if (localStorage.getItem(PROFILE_KEY)) return false;
  return localStorage.getItem(MY_DELETED_AT_KEY) != null;
}
