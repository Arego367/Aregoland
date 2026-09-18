/**
 * Multi-Profile-Verwaltung (Aufgabe 1070, Sub c).
 *
 * Mehrere voneinander getrennte Identitäten unter demselben Menschen — nach außen
 * jede ein eigenständiger Kontakt, intern alle nur unter demselben EUDI-Hash mit
 * Flag is_separated=true.
 *
 * Strategie für localStorage: das aktive Profil nutzt die existierenden
 * `aregoland_*`-Keys direkt (keine Refactor-Welle nötig). Inaktive Profile
 * werden mit Prefix `__p_<profileId>__aregoland_*` schlafen gelegt. Beim Wechsel:
 *   1. aktive Daten unter aktuellem Prefix einfrieren
 *   2. Ziel-Prefix-Daten ins aktive Namespace zurückspielen
 *   3. Seite neu laden, Re-Init übernimmt
 *
 * Nicht geswappt werden:
 *   - Profile-Metadaten (`aregoland_profiles`, `aregoland_active_profile_id`)
 *   - Geräte-globale UI-Preferences (`aregoland_dark_mode`, `aregoland_language`)
 *   - Profile-Storage-Prefix-Keys (`__p_*`) selbst
 */

import { generateIdentityKeyPair, deriveDeviceId, exportKeyPairAsJWK } from "@/app/auth/crypto";
import { signIdentityUnlink, signIdentitySeparate, type UserIdentity, EUDI_HASH_KEY, IDENTITY_STORAGE_KEY } from "@/app/auth/identity";
import { writeLocal, localKey, localKeyFamily, movedLocalKey } from "@/app/lib/local-store";

const PROFILES_KEY = localKey("aregoland_profiles", {
  stays: "device",
  why: "Liste der Profile, die auf diesem Gerät liegen.",
});
const ACTIVE_PROFILE_KEY = localKey("aregoland_active_profile_id", {
  stays: "device",
  why: "Welches Profil gerade im Speicher DIESES Geräts liegt.",
});
const PROFILE_PREFIX = "__p_"; // gefolgt von <profileId>__<originalKey>
// Der weggelegte Stand eines Profils (1685). Er reist nicht: welches Profil
// gerade aktiv ist und was daneben liegt, beschreibt dieses Gerät.
const profileSnapshotKey = localKeyFamily(PROFILE_PREFIX, {
  stays: "device",
  why: "Weggelegter Stand eines gerade nicht aktiven Profils auf diesem Gerät.",
});

const NON_PROFILE_SCOPED_KEYS = new Set([
  PROFILES_KEY,
  ACTIVE_PROFILE_KEY,
  "aregoland_dark_mode",
  "aregoland_language",
]);

export interface ProfileMeta {
  id: string;          // Stabiler Identifier (= deviceId der Profil-Identität)
  name: string;        // Vom Nutzer gewählter Anzeige-Name (intern, nicht extern sichtbar)
  deviceId: string; // Aregoland-ID dieses Profils
  isSeparated: boolean;// false = Multi-Device-Profil (primär), true = abgespalten
  isHidden: boolean;   // Sub d (Geheim-Modus) — verstecktes Profil auf Nicht-Primary-Geräten
  createdAt: string;
}

// ── Meta-Zugriff ─────────────────────────────────────────────────────────────

export function listProfiles(): ProfileMeta[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    // Migration (Task 376 hat das Feld `aregolandId` → `deviceId` umbenannt):
    // Vor dem Update gespeicherte Profile tragen noch `aregolandId` und kein
    // `deviceId`. Ohne Backfill crasht jeder `deviceId`-Zugriff (z.B. .slice).
    const parsed = JSON.parse(raw) as Array<ProfileMeta & { aregolandId?: string }>;
    let migrated = false;
    const normalized = parsed.map(({ aregolandId, ...p }) => {
      if (!p.deviceId && aregolandId) {
        migrated = true;
        return { ...p, deviceId: aregolandId };
      }
      return p;
    });
    if (migrated) {
      writeLocal(PROFILES_KEY, JSON.stringify(normalized));
    }
    return normalized;
  } catch {
    return [];
  }
}

export function getActiveProfileId(): string | null {
  return localStorage.getItem(ACTIVE_PROFILE_KEY);
}

/**
 * AL-ID eines Profils — die öffentliche Kennung, die dem Nutzer als Identität
 * gezeigt wird (Aufgabe 425: NIE die Geräte-ID anzeigen). Das aktive Profil hält
 * sie unter `aregoland_al_id`, inaktive Profile unter ihrem Snapshot-Prefix.
 * null, solange der Server noch keine AL-ID vergeben hat.
 */
export function getProfileAlId(profileId: string): string | null {
  const key = profileId === getActiveProfileId()
    ? "aregoland_al_id"
    : `${profileSnapshotPrefix(profileId)}aregoland_al_id`;
  const v = localStorage.getItem(key);
  return v && v.trim() ? v : null;
}

function setProfilesMeta(profiles: ProfileMeta[]): void {
  writeLocal(PROFILES_KEY, JSON.stringify(profiles));
}

function setActiveProfileId(id: string): void {
  writeLocal(ACTIVE_PROFILE_KEY, id);
}

/** Profile-Liste + aktive ID. Falls keine Meta da ist, gilt das aktuelle aregoland_*-Setup als Default-Profil. */
export function ensureProfilesInitialized(currentIdentityDeviceId: string | null): ProfileMeta[] {
  const profiles = listProfiles();
  if (profiles.length > 0) return profiles;
  if (!currentIdentityDeviceId) return [];
  // Legacy-Profil eintragen (= bisheriges Konto wird als „Persönlich" erfasst)
  const legacy: ProfileMeta = {
    id: currentIdentityDeviceId,
    name: "Persönlich",
    deviceId: currentIdentityDeviceId,
    isSeparated: false,
    isHidden: false,
    createdAt: new Date().toISOString(),
  };
  setProfilesMeta([legacy]);
  setActiveProfileId(legacy.id);
  return [legacy];
}

// ── Storage-Namespace-Swap ───────────────────────────────────────────────────

function isProfileScopedKey(key: string): boolean {
  if (!key.startsWith("aregoland_")) return false;
  if (NON_PROFILE_SCOPED_KEYS.has(key)) return false;
  return true;
}

function profileSnapshotPrefix(id: string): string {
  return `${PROFILE_PREFIX}${id}__`;
}

function snapshotActive(profileId: string): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isProfileScopedKey(k)) keys.push(k);
  }
  for (const k of keys) {
    const v = localStorage.getItem(k);
    if (v != null) writeLocal(profileSnapshotKey(profileSnapshotPrefix(profileId).slice(PROFILE_PREFIX.length) + k), v);
    localStorage.removeItem(k);
  }
}

function restoreFromSnapshot(profileId: string): void {
  const prefix = profileSnapshotPrefix(profileId);
  const restoreOps: Array<[string, string]> = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) {
      const original = k.slice(prefix.length);
      const v = localStorage.getItem(k);
      if (v != null) restoreOps.push([original, v]);
    }
  }
  for (const [orig, val] of restoreOps) {
    // Ein Umzug: der Schlüssel war vor dem Weglegen genau so da (1685).
    writeLocal(movedLocalKey(orig), val);
    localStorage.removeItem(prefix + orig);
  }
}

// ── Verwaiste Schnappschüsse (2098l) ─────────────────────────────────────────

/**
 * Alle Profil-Ids, zu denen auf diesem Gerät ein Schnappschuss liegt — egal, ob
 * die Liste sie noch kennt. Gelesen wird der Präfix, nicht die Liste.
 */
function snapshotIds(): string[] {
  const ids = new Set<string>();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(PROFILE_PREFIX)) continue;
    const rest = k.slice(PROFILE_PREFIX.length);
    // Der Rumpf ist `<id>__<originalKey>`; die Id ist Hex, der Originalschlüssel
    // beginnt mit `aregoland_` — das erste `__` trennt also sauber.
    const schnitt = rest.indexOf("__");
    if (schnitt > 0) ids.add(rest.slice(0, schnitt));
  }
  return [...ids];
}

/**
 * Der Eintrag, den ein weggelegtes Profil hätte — aus dem Schnappschuss selbst
 * gelesen. `null`, wenn dort keine Identität liegt: dann sind es Reste und kein
 * Profil, und etwas anzubieten, das keines ist, wäre schlimmer als nichts.
 */
function orphanMetaFor(id: string): ProfileMeta | null {
  const raw = localStorage.getItem(`${profileSnapshotPrefix(id)}aregoland_identity`);
  if (!raw) return null;
  let name = "";
  try { name = (JSON.parse(raw) as { displayName?: string }).displayName ?? ""; } catch { /* kaputter Schnappschuss */ }
  return {
    id,
    // Wie das Legacy-Profil weiter oben: deutscher Name direkt im Code, denn
    // diese Oberfläche (ProfilePickerModal) ist durchgehend so gebaut.
    name: name.trim() || "Gefundenes Profil",
    deviceId: id,
    isSeparated: false,
    isHidden: false,
    createdAt: new Date().toISOString(),
  };
}

/**
 * **Weggelegte Profile, auf die kein Eintrag mehr zeigt** (2098l, **S15**).
 *
 * Ein Profil-Wechsel legt das aktive Namespace unter `__p_<id>__` weg und holt
 * das Ziel hervor. Verschwindet danach die Profil-Liste aus dem Speicher — und
 * dass ein Schlüssel das tut, ist in genau diesem Deckblatt gemessen worden
 * (Aras' `aregoland_onboarding_done`, Support #133) —, dann trägt
 * `ensureProfilesInitialized` einen frischen Eintrag für die AKTUELLE Identität
 * nach, und der Schnappschuss ist über die Oberfläche nicht mehr erreichbar:
 * `switchProfile` warf `unknown_profile`. Gemessen: 40 Schlüssel lagen
 * vollständig da, der Weg dorthin war zu.
 *
 * Das ist **S15** von vorn — was einmal auf einem Gerät liegt, bleibt lesbar.
 * Kein neues Tor davor: die Daten sind nicht geheimer als die eines gelisteten
 * Profils (gleiches Gerät, gleicher Speicher), und das Tor ist die
 * Geräte-Sperre (**S16**). Es wird auch nichts entschlüsselt, was hier nicht
 * ohnehin offen läge — es gibt also gar nichts, wogegen ein Nachweis prüfen
 * könnte.
 */
export function listOrphanProfileSnapshots(): ProfileMeta[] {
  const bekannt = new Set(listProfiles().map((p) => p.id));
  return snapshotIds()
    .filter((id) => !bekannt.has(id))
    .map(orphanMetaFor)
    .filter((m): m is ProfileMeta => m !== null);
}

// ── Operationen ──────────────────────────────────────────────────────────────

/** Wechselt zum Ziel-Profil — friert das aktive Namespace ein und stellt das Ziel her. Reload danach im Caller. */
export function switchProfile(targetId: string): void {
  const activeId = getActiveProfileId();
  let profiles = listProfiles();
  if (!profiles.some(p => p.id === targetId)) {
    // 2098l: Liegt zu dem Ziel ein Schnappschuss auf diesem Gerät, ist es kein
    // unbekanntes Profil, sondern ein weggelegtes — Eintrag nachtragen statt
    // abweisen. Das Tor bleibt GENAU dasselbe, das hier immer stand: ein Ziel,
    // zu dem auf diesem Gerät nichts liegt, fliegt weiter raus.
    const verwaist = orphanMetaFor(targetId);
    if (!verwaist) throw new Error("unknown_profile");
    profiles = [...profiles, verwaist];
    setProfilesMeta(profiles);
  }
  if (activeId && activeId !== targetId) {
    snapshotActive(activeId);
    restoreFromSnapshot(targetId);
  }
  setActiveProfileId(targetId);
}

/**
 * Erstellt ein neues abgespaltenes Profil:
 *  - aktuelles Profil einfrieren
 *  - neues Schlüsselpaar + Aregoland-ID generieren
 *  - Server: POST /identity/separate action=create
 *  - aregoland_identity + aregoland_eudi_hash im jetzt-leeren Namespace setzen
 *  - Profil-Meta um neuen Eintrag ergänzen
 *  - aktiv setzen, Caller löst Reload aus
 *
 * Wichtig: ohne EUDI-Hash kann kein abgespaltenes Profil erstellt werden — Constraint
 * stammt aus der Server-API (Mapping läuft über eudi_identity_link). Caller muss vorab prüfen.
 */
export async function createSeparatedProfile(
  internalName: string,
  eudiHash: string,
  callerIdentity: UserIdentity,
  deviceName?: string,
): Promise<ProfileMeta> {
  const trimmed = internalName.trim() || "Neues Profil";
  const keyPair = await generateIdentityKeyPair();
  const newDeviceId = await deriveDeviceId(keyPair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(keyPair);

  // Server-Eintrag anlegen — vor lokalen Änderungen, falls Server das ablehnt.
  // Aufgabe 593a: Abspalten ist signatur-pflichtig (Eigentümer-Nachweis des
  // Callers, mitsigniert: neue Geräte-ID als Ziel) und nur für ein EUDI-bestätigtes
  // Gerät erlaubt — der Server weist sonst ab (device_not_verified).
  const { signature, timestamp } = await signIdentitySeparate(callerIdentity, eudiHash, newDeviceId);
  const resp = await fetch("/identity/separate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eudi_hash: eudiHash,
      device_id: callerIdentity.deviceId,
      action: "create",
      new_device_id: newDeviceId,
      device_name: deviceName ?? trimmed,
      signature,
      timestamp,
      public_key_jwk: callerIdentity.publicKeyJwk,
    }),
  });
  if (!resp.ok) throw new Error("server_separate_failed");

  // Aktives Profil einfrieren
  const activeId = getActiveProfileId();
  if (activeId) snapshotActive(activeId);

  // Neuen Namespace bestücken
  const identity = {
    deviceId: newDeviceId,
    displayName: trimmed,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: 'software' as const,
    keyType: 'jwk' as const,
  };
  // 1445: Ein abgespaltenes Profil ohne abgelegte Identität ist kein Profil —
  // die Oberfläche lädt direkt hinein neu. Also abbrechen statt weiterlaufen;
  // `ProfilesTab` fängt den Fehler und zeigt „konnte nicht angelegt werden".
  if (!writeLocal(IDENTITY_STORAGE_KEY, JSON.stringify(identity))
      || !writeLocal(EUDI_HASH_KEY, eudiHash)) {
    throw new Error("profile_storage_full");
  }
  // FSK + Subscription bleiben fürs erste leer; werden vom App-Init beim
  // Re-Init via /whoami / EUDI-Verifikation neu hergestellt.
  // 662: BEWUSST kein Konto-Geheimnis (`aregoland_account_secret`) übernehmen —
  // ein abgespaltenes Profil ist ein eigener Sync-Cluster und erzeugt beim
  // ersten Sync-/Cloud-Start lazy sein EIGENES Geheimnis (account-secret.ts).
  // So kann das Haupt-Profil die E2E-Daten des abgespaltenen nicht lesen
  // (und umgekehrt), obwohl beide denselben Server-Anker (eudi_hash) teilen.

  const meta: ProfileMeta = {
    id: newDeviceId,
    name: trimmed,
    deviceId: newDeviceId,
    isSeparated: true,
    isHidden: false,
    createdAt: new Date().toISOString(),
  };
  const profiles = listProfiles();
  profiles.push(meta);
  setProfilesMeta(profiles);
  setActiveProfileId(newDeviceId);

  return meta;
}

/** Profil umbenennen (nur Meta-Eintrag, lokaler Anzeige-Name). */
export function renameProfile(profileId: string, newName: string): void {
  const profiles = listProfiles();
  const idx = profiles.findIndex(p => p.id === profileId);
  if (idx < 0) return;
  profiles[idx].name = newName.trim().slice(0, 80) || profiles[idx].name;
  setProfilesMeta(profiles);
}

/**
 * Profil entfernen — Server-Eintrag löschen + lokalen Snapshot löschen.
 * Aktives Profil kann nicht entfernt werden (UX: erst wechseln). Falls Caller
 * trotzdem das aktive entfernt, throw.
 */
export async function deleteProfile(
  profileId: string,
  eudiHash: string,
  callerIdentity: UserIdentity,
): Promise<void> {
  const profiles = listProfiles();
  const target = profiles.find(p => p.id === profileId);
  if (!target) return;
  if (getActiveProfileId() === profileId) {
    throw new Error("cannot_delete_active_profile");
  }

  // Server-Eintrag entfernen — Aufgabe 583h: das Entlinken ist signatur-pflichtig
  // (Eigentümer-Nachweis des Callers), sonst könnte jeder mit dem EUDI-Hash ein
  // fremdes Gerät entfernen.
  try {
    const { signature, timestamp } = await signIdentityUnlink(callerIdentity, eudiHash, target.deviceId);
    await fetch("/identity/unlink", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eudi_hash: eudiHash,
        device_id: callerIdentity.deviceId,
        target_device_id: target.deviceId,
        signature,
        timestamp,
        public_key_jwk: callerIdentity.publicKeyJwk,
      }),
    });
  } catch {
    // Server-Unlink schlug fehl — lokaler Snapshot wird trotzdem entfernt
    // (kann später über die Geräte-Liste nachgeholt werden).
  }

  // Lokalen Snapshot löschen
  const prefix = profileSnapshotPrefix(profileId);
  const toDelete: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) toDelete.push(k);
  }
  for (const k of toDelete) localStorage.removeItem(k);

  // Meta-Eintrag entfernen
  setProfilesMeta(profiles.filter(p => p.id !== profileId));
}

/** Setzt isHidden-Flag eines Profils (Sub d Geheim-Modus). */
export function setProfileHidden(profileId: string, hidden: boolean): void {
  const profiles = listProfiles();
  const idx = profiles.findIndex(p => p.id === profileId);
  if (idx < 0) return;
  profiles[idx].isHidden = hidden;
  setProfilesMeta(profiles);
}
