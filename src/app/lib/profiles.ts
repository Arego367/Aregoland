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

import { generateIdentityKeyPair, deriveDeviceId, exportKeyPairAsJWK, signData } from "@/app/auth/crypto";
import { signIdentityUnlink, signIdentitySeparate, type UserIdentity, EUDI_HASH_KEY, IDENTITY_STORAGE_KEY } from "@/app/auth/identity";
import { writeLocal, placeLocal, dropLocal, localKey, localKeyFamily, movedLocalKey, type LocalKey } from "@/app/lib/local-store";
import {
  IDENTITIES_KEY_NAME, IDENTITY_BINDINGS_KEY_NAME, forgetIdentity, getIdentity, putIdentity, updateIdentity,
  type IdentityRecord,
} from "@/app/lib/identities/registry";
import { IDENTITY_CONTACTS_KEY_NAME, forgetIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { IDENTITY_DEVICE_PREFIXES, type IdentityAccountKey, dropIdentityKeys, readIdentityKeys, writeIdentityKeys } from "@/app/lib/identities/keys";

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

/**
 * 2941e: Die eigene Listen-Zeile eines Profils, als Kopie IN seinem Namespace.
 * Sie zieht beim Weglegen mit (sie ist profil-gebunden wie jeder `aregoland_*`-
 * Schlüssel) und bringt zurück, was nur in der Liste stand: abgespalten,
 * versteckt, interner Name. Ohne sie kam ein weggelegtes Profil nach verlorener
 * Liste als „nicht abgespalten, nicht versteckt" zurück (2098l) — ein
 * verstecktes Profil stand dann offen in der Profil-Wahl.
 */
const PROFILE_SELF_META_KEY = localKey("aregoland_profile_self_meta", {
  stays: "device",
  why: "Kopie der eigenen Profil-Zeile (abgespalten, versteckt, Name) im Namespace des Profils auf diesem Gerät.",
});

const NON_PROFILE_SCOPED_KEYS = new Set([
  // 3301 (H4c): the contacts of further identities belong to the device.
  IDENTITY_CONTACTS_KEY_NAME,
  PROFILES_KEY,
  ACTIVE_PROFILE_KEY,
  "aregoland_dark_mode",
  "aregoland_language",
  // 2944d #5: names whose plan lies in this device's reminder IndexedDB (one
  // per device). It must NOT travel with a profile — after switching A→B it
  // has to still say A, so the next start sees a foreign plan and clears it
  // (claimReminderPlan in reminder-store.ts).
  "aregoland_reminder_plan_owner",
  // 3301: the identities of this person and their bindings are one list for
  // the whole device, not a profile's stand — a switch must not take them away.
  IDENTITIES_KEY_NAME,
  IDENTITY_BINDINGS_KEY_NAME,
  // 3301 (F3): a key pair waiting to be signed into an identity's cluster.
  "aregoland_identity_join_pending",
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

function setProfilesMeta(profiles: ProfileMeta[]): boolean {
  return writeLocal(PROFILES_KEY, JSON.stringify(profiles));
}

function setActiveProfileId(id: string): boolean {
  return writeLocal(ACTIVE_PROFILE_KEY, id);
}

/**
 * Thrown when a switch or a new profile cannot be completed because the device
 * storage did not take a write (2117). By then everything has been put back:
 * the previous profile is active and whole. The caller shows the reason at the
 * place where it happened (P14).
 */
export const PROFILE_STORAGE_FULL = "profile_storage_full";

/**
 * 2941e: Die Kopie der eigenen Profil-Zeile lesen — nur, wenn sie zu genau
 * dieser Profil-Id gehört. Alles andere gilt als „keine Kopie".
 */
function readSelfMeta(raw: string | null, id: string): Partial<ProfileMeta> | null {
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as Partial<ProfileMeta> | null;
    if (!m || typeof m !== "object" || m.id !== id) return null;
    return {
      ...(typeof m.name === "string" && m.name.trim() ? { name: m.name } : {}),
      isSeparated: m.isSeparated === true,
      isHidden: m.isHidden === true,
      ...(typeof m.createdAt === "string" ? { createdAt: m.createdAt } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * 2941e: Die Kopie der Profil-Zeile dorthin schreiben, wo das Profil gerade
 * liegt — ins aktive Namespace oder in seinen Schnappschuss. Bemühen: geht sie
 * nicht hinein, bleibt die Liste die Wahrheit, und nur der Rückweg nach einem
 * Listen-Verlust kennt die Flags dann nicht.
 */
function mirrorMetaIntoSnapshot(meta: ProfileMeta): void {
  const value = JSON.stringify(meta);
  if (meta.id === getActiveProfileId()) {
    writeLocal(PROFILE_SELF_META_KEY, value);
    return;
  }
  const prefix = profileSnapshotPrefix(meta.id);
  if (localStorage.getItem(`${prefix}aregoland_identity`) == null) return;
  writeLocal(profileSnapshotKey(`${meta.id}__${PROFILE_SELF_META_KEY}`), value);
}

/** Profile-Liste + aktive ID. Falls keine Meta da ist, gilt das aktuelle aregoland_*-Setup als Default-Profil. */
export function ensureProfilesInitialized(currentIdentityDeviceId: string | null): ProfileMeta[] {
  const profiles = listProfiles();
  if (profiles.length > 0) {
    syncIdentityRegistry();
    return profiles;
  }
  if (!currentIdentityDeviceId) return [];
  // Legacy-Profil eintragen (= bisheriges Konto wird als „Persönlich" erfasst).
  // 2941e: Liegt die Kopie der eigenen Zeile im Namespace, war hier schon eine
  // Liste — sie ging verloren. Dann zählt, was das Profil über sich weiß.
  const own = readSelfMeta(localStorage.getItem(PROFILE_SELF_META_KEY), currentIdentityDeviceId);
  const legacy: ProfileMeta = {
    id: currentIdentityDeviceId,
    name: own?.name ?? "Persönlich",
    deviceId: currentIdentityDeviceId,
    isSeparated: own?.isSeparated ?? false,
    isHidden: own?.isHidden ?? false,
    createdAt: own?.createdAt ?? new Date().toISOString(),
  };
  setProfilesMeta([legacy]);
  setActiveProfileId(legacy.id);
  syncIdentityRegistry();
  return [legacy];
}

// ── 3301: separated profiles in the identity registry ───────────────────────

/** A value of a profile's namespace — the plain key when it is active, else its put-away stand. */
function readProfileValue(profileId: string, key: string): string | null {
  const name = profileId === getActiveProfileId() ? key : `${profileSnapshotPrefix(profileId)}${key}`;
  try { return localStorage.getItem(name); } catch { return null; }
}

/**
 * The identity record of a separated profile, from what lies in its namespace:
 * its outward name (`aregoland_identity.displayName`), its picture
 * (`aregoland_profile.avatarBase64`) and its AL-ID. `null` for a profile that
 * runs under the main identity — that is no record (`registry.ts`).
 */
function identityRecordOf(meta: ProfileMeta, before: IdentityRecord | null): IdentityRecord | null {
  if (!meta.isSeparated) return null;
  let nickname = before?.nickname ?? "";
  let avatar = before?.avatar ?? null;
  try {
    const own = JSON.parse(readProfileValue(meta.id, "aregoland_identity") ?? "null") as { displayName?: unknown } | null;
    const name = typeof own?.displayName === "string" ? own.displayName.trim() : "";
    if (name && name !== meta.deviceId) nickname = name;
  } catch { /* unreadable — the record keeps what it had */ }
  try {
    const profile = JSON.parse(readProfileValue(meta.id, "aregoland_profile") ?? "null") as { avatarBase64?: unknown } | null;
    if (profile && typeof profile === "object") avatar = typeof profile.avatarBase64 === "string" && profile.avatarBase64 ? profile.avatarBase64 : null;
  } catch { /* unreadable — the record keeps what it had */ }
  const deviceIds = before?.deviceIds.includes(meta.deviceId)
    ? before.deviceIds
    : [...(before?.deviceIds ?? []), meta.deviceId];
  return {
    id: meta.id,
    deviceIds,
    alId: getProfileAlId(meta.id) ?? before?.alId ?? null,
    nickname,
    avatar,
    createdAt: before?.createdAt || meta.createdAt,
    hidden: meta.isHidden,
    updatedAt: before?.updatedAt ?? "",
    // 3301 (H5e): carried as it is — without it the record never equalled the
    // stored one and was stamped anew at every start (and travelled again).
    leftAt: before?.leftAt ?? null,
  };
}

/**
 * 3301 (F3): the keys of a separated profile in the identity key store
 * (`identities/keys.ts`), taken from its namespace — so this device can sign
 * another own device into the profile without switching. A profile made here
 * is its own cluster root (its id is its first device's id, F2); one that came
 * from another device brought its keys already (`identity-join.ts`). The
 * account secret is picked up once the profile has one.
 */
function adoptIdentityKeys(meta: ProfileMeta): void {
  if (!meta.isSeparated) return;
  const before = readIdentityKeys(meta.id);
  let own: { deviceId?: unknown; publicKeyJwk?: JsonWebKey; privateKeyJwk?: JsonWebKey } | null = null;
  try { own = JSON.parse(readProfileValue(meta.id, "aregoland_identity") ?? "null"); } catch { own = null; }
  const eudiHash = readProfileValue(meta.id, "aregoland_eudi_hash");
  const secret = readProfileValue(meta.id, "aregoland_account_secret");
  // 3301 (H2b): the account key the profile already has in its stand becomes
  // the identity's — the one its contacts and Häuser know (oldest wins anyway).
  const accountKey = profileAccountKeyOf(meta.id);
  if (before) {
    const change = {
      ...(!before.accountSecret && secret ? { accountSecret: secret } : {}),
      ...(!before.accountKey && accountKey ? { accountKey, accountKeyCert: null } : {}),
    };
    if (Object.keys(change).length) writeIdentityKeys({ ...before, ...change });
    return;
  }
  if (!own || typeof own.deviceId !== "string" || !own.publicKeyJwk || !own.privateKeyJwk || !eudiHash) return;
  writeIdentityKeys({
    identityId: meta.id,
    deviceId: own.deviceId,
    publicKeyJwk: own.publicKeyJwk,
    privateKeyJwk: own.privateKeyJwk,
    eudiHash,
    profileRoot: meta.id,
    accountSecret: secret || null,
    ...(accountKey ? { accountKey } : {}),
  });
}

/** 3301 (H2b): the account key in a profile's put-away stand, if it has one. */
function profileAccountKeyOf(profileId: string): IdentityAccountKey | null {
  try {
    const rec = JSON.parse(readProfileValue(profileId, "aregoland_account_key") ?? "null") as Partial<IdentityAccountKey> | null;
    if (rec && rec.publicKeyJwk && rec.privateKeyJwk && typeof rec.privateKeyJwk.d === "string" && typeof rec.createdAt === "string") {
      return { publicKeyJwk: rec.publicKeyJwk, privateKeyJwk: rec.privateKeyJwk, createdAt: rec.createdAt };
    }
  } catch { /* no usable key in the stand */ }
  return null;
}

/**
 * 3301 (F1): every separated profile lying on this device — listed or found as
 * a put-away stand — stands in the identity registry, and its record follows
 * what the profile knows about itself. Run at every start. Records are never
 * dropped here: an identity goes only through its own delete path.
 */
export function syncIdentityRegistry(): void {
  for (const meta of [...listProfiles(), ...listOrphanProfileSnapshots()]) {
    const before = getIdentity(meta.id);
    const record = identityRecordOf(meta, before);
    if (record && JSON.stringify(record) !== JSON.stringify(before)) putIdentity(record);
    adoptIdentityKeys(meta);
  }
}

// ── Storage-Namespace-Swap ───────────────────────────────────────────────────

function isProfileScopedKey(key: string): boolean {
  if (!key.startsWith("aregoland_")) return false;
  if (NON_PROFILE_SCOPED_KEYS.has(key)) return false;
  // 3301 (F3/H2): the identity stores belong to the device, not to a profile's stand.
  if (IDENTITY_DEVICE_PREFIXES.some((prefix) => key.startsWith(prefix))) return false;
  return true;
}

export function profileSnapshotPrefix(id: string): string {
  return `${PROFILE_PREFIX}${id}__`;
}

/** A key moves from `from` to `to`. */
type Move = readonly [from: string, to: LocalKey];

/** What {@link moveAll} got through, and whether it got through ALL of it. */
interface MoveResult { done: Move[]; ok: boolean }

/**
 * Move keys one by one — and take the source away only once the copy REALLY
 * lies in the key store (2117).
 *
 * Until 2117 the copy was written, its answer ignored, and the source removed
 * anyway. Measured on a full device: a value above the shelf's ceiling
 * (`LOCAL_SHELF_MAX_CHARS`) was then nowhere — the chat history or the spaces
 * of the profile being left, or of the one being entered. Nothing told the
 * person.
 *
 * `stored` and nothing less: the shelf is no place for a move. Whoever reads a
 * snapshot back ({@link restoreMoves}, {@link listOrphanProfileSnapshots})
 * reads the key store itself, and a stand that only the shelf holds would come
 * back later as a second truth beside the one the profile has moved on to. So
 * a copy that did not land is discarded again, and the move stops with its
 * source untouched.
 *
 * One key at a time rather than all copies first: the source of each key frees
 * the room the next one needs, so a nearly full device can still switch — it
 * only needs room for the largest single value, not for a second profile.
 */
function moveAll(moves: Move[]): MoveResult {
  const done: Move[] = [];
  for (const [from, to] of moves) {
    const v = localStorage.getItem(from);
    if (v == null) continue;
    if (placeLocal(to, v) !== "stored") {
      dropLocal(to);
      return { done, ok: false };
    }
    localStorage.removeItem(from);
    done.push([from, to]);
  }
  return { done, ok: true };
}

/**
 * Undo what {@link moveAll} got through, last first. The way back frees exactly
 * the room it needs (the value leaves under a longer name than it comes back
 * under), so it goes through. Should it not, the value stays where it was moved
 * to — lying under the other name, but not gone.
 */
function moveBack(done: Move[]): void {
  for (const [from, to] of [...done].reverse()) {
    const v = localStorage.getItem(to);
    if (v == null) continue;
    if (placeLocal(movedLocalKey(from), v) === "stored") localStorage.removeItem(to);
    else dropLocal(from);
  }
}

/**
 * 2941e: Right before the active namespace is put away, its own list row goes
 * in with it ({@link PROFILE_SELF_META_KEY}). Best effort — a refused write only
 * means the flags are not known after a lost list.
 */
function stampSelfMeta(profileId: string): void {
  const meta = listProfiles().find((p) => p.id === profileId);
  if (meta) writeLocal(PROFILE_SELF_META_KEY, JSON.stringify(meta));
}

/** Put the active namespace away under the profile's prefix. */
function snapshotMoves(profileId: string): Move[] {
  const moves: Move[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isProfileScopedKey(k)) {
      moves.push([k, profileSnapshotKey(profileSnapshotPrefix(profileId).slice(PROFILE_PREFIX.length) + k)]);
    }
  }
  return moves;
}

/** Bring a profile's snapshot back into the active namespace. */
function restoreMoves(profileId: string): Move[] {
  const prefix = profileSnapshotPrefix(profileId);
  const moves: Move[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    // A move: the key was there exactly like this before it was put away (1685).
    if (k && k.startsWith(prefix)) moves.push([k, movedLocalKey(k.slice(prefix.length))]);
  }
  return moves;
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

/** 3301 (H5e): the ids of every put-away stand on this device (listed or not). */
export function listProfileStandIds(): string[] {
  return snapshotIds();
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
  // 2941e: Die Flags kommen aus der Kopie der eigenen Zeile, die beim Weglegen
  // mitzog. Fehlt sie (weggelegt vor 2941e), bleibt es beim alten Rückfall.
  const own = readSelfMeta(localStorage.getItem(`${profileSnapshotPrefix(id)}${PROFILE_SELF_META_KEY}`), id);
  return {
    id,
    // Wie das Legacy-Profil weiter oben: deutscher Name direkt im Code, denn
    // diese Oberfläche (ProfilePickerModal) ist durchgehend so gebaut.
    name: own?.name ?? (name.trim() || "Gefundenes Profil"),
    deviceId: id,
    isSeparated: own?.isSeparated ?? false,
    isHidden: own?.isHidden ?? false,
    createdAt: own?.createdAt ?? new Date().toISOString(),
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
    // 2117: nothing has moved yet, so a refusal here needs no way back.
    if (!setProfilesMeta(profiles)) throw new Error(PROFILE_STORAGE_FULL);
  }
  // 2117: Every step has to land, or everything goes back — the previous
  // profile stays active and whole (P16), and the caller says why (P14).
  if (activeId && activeId !== targetId) {
    stampSelfMeta(activeId);
    const out = moveAll(snapshotMoves(activeId));
    if (!out.ok) {
      moveBack(out.done);
      throw new Error(PROFILE_STORAGE_FULL);
    }
    const into = moveAll(restoreMoves(targetId));
    // The marker too: a namespace holding B while the marker still says A would
    // be put away under A's name on the next switch — over A's snapshot.
    if (!into.ok || !setActiveProfileId(targetId)) {
      moveBack(into.done);
      moveBack(out.done);
      throw new Error(PROFILE_STORAGE_FULL);
    }
    return;
  }
  if (!setActiveProfileId(targetId)) throw new Error(PROFILE_STORAGE_FULL);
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
  // 2912v: the new key proves the new id too — otherwise any known device id
  // could be put under someone else's anchor.
  const newSignature = await signData(
    { keyType: "jwk", privateKeyJwk },
    newDeviceId + "identity_separate_new" + eudiHash + callerIdentity.deviceId + timestamp,
  );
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
      new_public_key_jwk: publicKeyJwk,
      new_signature: newSignature,
    }),
  });
  if (!resp.ok) throw new Error("server_separate_failed");
  // 2941e: Ab hier steht die Server-Zeile. Scheitert danach das Lokale, nimmt
  // dieser Weg sie wieder weg — sonst bliebe eine Zeile zurück, deren privater
  // Schlüssel mit dem Abbruch verworfen ist: niemand sieht sie (abgespaltene
  // Profile stehen in keiner Geräte-Liste), niemand kann sie je beweisen.
  // Bemühen: geht das Entlinken nicht durch, bleibt der Fehler derselbe.
  const dropServerRow = () => unlinkProfileRow(eudiHash, callerIdentity, newDeviceId);

  // Aktives Profil einfrieren — ganz oder gar nicht (2117).
  const activeId = getActiveProfileId();
  if (activeId) stampSelfMeta(activeId);
  const out = activeId ? moveAll(snapshotMoves(activeId)) : { done: [], ok: true };
  // Everything this function put down is taken away again, and the previous
  // profile comes back whole. `dropLocal` also clears the shelf: a new identity
  // that only the shelf took would otherwise land later in the old namespace.
  const undo = () => {
    dropLocal(IDENTITY_STORAGE_KEY);
    dropLocal(EUDI_HASH_KEY);
    moveBack(out.done);
  };
  if (!out.ok) {
    moveBack(out.done);
    await dropServerRow();
    throw new Error(PROFILE_STORAGE_FULL);
  }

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
    undo();
    await dropServerRow();
    throw new Error(PROFILE_STORAGE_FULL);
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
  const previous = listProfiles();
  if (!setProfilesMeta([...previous, meta])) {
    undo();
    await dropServerRow();
    throw new Error(PROFILE_STORAGE_FULL);
  }
  // 2117: the marker has to say whose data lies in the namespace — otherwise the
  // next switch puts the new profile away under the old one's name.
  if (!setActiveProfileId(newDeviceId)) {
    setProfilesMeta(previous);
    undo();
    await dropServerRow();
    throw new Error(PROFILE_STORAGE_FULL);
  }
  // 2941e: Die eigene Zeile gleich mit ins neue Namespace (Bemühen).
  writeLocal(PROFILE_SELF_META_KEY, JSON.stringify(meta));
  // 3301: the new profile is an identity of its own. Best effort: the next
  // start puts it in from the profile list (`syncIdentityRegistry`).
  const record = identityRecordOf(meta, null);
  if (record) putIdentity(record);
  writeIdentityKeys({
    identityId: newDeviceId, deviceId: newDeviceId, publicKeyJwk, privateKeyJwk,
    eudiHash, profileRoot: newDeviceId, accountSecret: null,
  });

  return meta;
}

/**
 * 3301 (F3): a separated profile that already lives on another own device
 * arrives here (`identity-join.ts`): this device made its own key for it and
 * was signed into the profile's cluster. The profile is laid down as a put-away
 * stand — identity, anchor, the profile's account secret, its own row copy and
 * the „first full sync still due" marker — and listed, so switching to it works
 * as for a profile made here; its data come over the profile's own sync. The
 * profile's id stays its id on every device (Signal store, registry); only the
 * device id is this device's own.
 */
export function placeJoinedProfile(p: {
  identityId: string;
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  eudiHash: string;
  accountSecret: string;
  nickname: string;
  createdAt: string;
  /** 3301 (F4): a hidden identity restored from the vault comes back hidden. */
  hidden?: boolean;
}): boolean {
  const profiles = listProfiles();
  if (profiles.some((x) => x.id === p.identityId) || p.identityId === getActiveProfileId()) return false;
  const meta: ProfileMeta = {
    id: p.identityId,
    name: p.nickname || "Profil",
    deviceId: p.deviceId,
    isSeparated: true,
    isHidden: p.hidden === true,
    createdAt: p.createdAt || new Date().toISOString(),
  };
  const identity = {
    deviceId: p.deviceId,
    displayName: p.nickname || p.deviceId,
    publicKeyJwk: p.publicKeyJwk,
    privateKeyJwk: p.privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: "software" as const,
    keyType: "jwk" as const,
  };
  const at = (key: string) => profileSnapshotKey(`${p.identityId}__${key}`);
  const writes: [LocalKey, string][] = [
    [at(IDENTITY_STORAGE_KEY), JSON.stringify(identity)],
    [at(EUDI_HASH_KEY), p.eudiHash],
    [at("aregoland_account_secret"), p.accountSecret],
    [at(PROFILE_SELF_META_KEY), JSON.stringify(meta)],
    [at("aregoland_device_sync_needs_initial"), "1"],
  ];
  const done: LocalKey[] = [];
  for (const [key, value] of writes) {
    if (!writeLocal(key, value)) {
      for (const k of done) dropLocal(k);
      return false;
    }
    done.push(key);
  }
  if (!setProfilesMeta([...profiles, meta])) {
    for (const k of done) dropLocal(k);
    return false;
  }
  return true;
}

/**
 * 3301 (F5): the main identity while a separated profile is active — it lies
 * put away under the main profile's stand. `null` when the main profile is the
 * active one (its identity is the plain `aregoland_identity`) or not here.
 */
export function putAwayMainIdentity(): UserIdentity | null {
  const main = listProfiles().find((p) => !p.isSeparated);
  if (!main || main.id === getActiveProfileId()) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(`${profileSnapshotPrefix(main.id)}aregoland_identity`) ?? "null") as UserIdentity | null;
    return parsed && typeof parsed.deviceId === "string" && parsed.publicKeyJwk ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 3301 (F3): the account secret of a separated profile — the one in its stand,
 * or, when it has none yet (it never started its sync), a new one laid into its
 * stand now, so the profile and every device it comes onto share it. Only for a
 * profile that is NOT active here (the active one makes its own lazily).
 * `null` when the profile is not here or the write failed.
 */
export function ensureProfileAccountSecret(profileId: string, generate: () => string): string | null {
  if (!profileId || profileId === getActiveProfileId()) return null;
  if (localStorage.getItem(`${profileSnapshotPrefix(profileId)}aregoland_identity`) == null) return null;
  const have = localStorage.getItem(`${profileSnapshotPrefix(profileId)}aregoland_account_secret`);
  if (have) return have;
  const secret = generate();
  return writeLocal(profileSnapshotKey(`${profileId}__aregoland_account_secret`), secret) ? secret : null;
}

/** Profil umbenennen (nur Meta-Eintrag, lokaler Anzeige-Name). */
/**
 * 2958iw: this device was given a new identity (a link to an existing account,
 * `addThisDeviceToEudi`). The ACTIVE profile entry still named the identity it
 * stood under on the door screen; a later delete of this profile (from another
 * profile) would have unlinked that dead id and left the real one linked. The
 * profile's own id stays — it is only the key of its snapshot namespace.
 */
export function followActiveProfileDevice(previousDeviceId: string, nextDeviceId: string): boolean {
  if (!previousDeviceId || !nextDeviceId || previousDeviceId === nextDeviceId) return false;
  const activeId = getActiveProfileId();
  const profiles = listProfiles();
  const own = profiles.find((p) => p.id === activeId && p.deviceId === previousDeviceId);
  if (!own) return false;
  const next = { ...own, deviceId: nextDeviceId };
  if (!setProfilesMeta(profiles.map((p) => (p === own ? next : p)))) return false;
  mirrorMetaIntoSnapshot(next);
  // 3301: the identity now stands under the new id, not the dead one.
  const record = getIdentity(own.id);
  if (record) {
    updateIdentity(own.id, { deviceIds: [...record.deviceIds.filter((d) => d !== previousDeviceId && d !== nextDeviceId), nextDeviceId] });
  }
  return true;
}

export function renameProfile(profileId: string, newName: string): void {
  const profiles = listProfiles();
  const idx = profiles.findIndex(p => p.id === profileId);
  if (idx < 0) return;
  profiles[idx].name = newName.trim().slice(0, 80) || profiles[idx].name;
  setProfilesMeta(profiles);
  mirrorMetaIntoSnapshot(profiles[idx]);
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
  //
  // 2941e: ERST wenn der Server-Eintrag nachweislich weg ist, geht der lokale
  // Schnappschuss. Bis hierher wurde die Antwort nicht angesehen und der
  // Schnappschuss — samt dem privaten Schlüssel des Profils — auch bei einer
  // Ablehnung oder ohne Netz gelöscht. „Später über die Geräte-Liste
  // nachholen" ging nicht: ein abgespaltenes Profil steht dort nicht (der
  // Server schneidet es aus dem Haupt-Cluster heraus, 1171). Übrig blieb eine
  // Server-Zeile, die niemand mehr sieht und niemand mehr beweisen kann.
  if (!await unlinkProfileRow(eudiHash, callerIdentity, target.deviceId)) {
    throw new Error("server_unlink_failed");
  }

  forgetProfileHere(profileId, target.isSeparated);
  // 3301 (F7): the person's other own devices drop it too (the identity list
  // carries the removal; a device that misses it learns it at its next line).
  if (target.isSeparated) {
    void import("./identities/identity-list-sync")
      .then((m) => m.announceIdentityRemoved(profileId))
      .catch(() => undefined);
  }
}

/**
 * Everything of one profile on THIS device goes: its put-away stand, its list
 * entry, its identity record and bindings, its keys, its session token, a
 * pending join and — for a separated profile — its Signal store. Never the
 * active profile (that one leaves through {@link leaveDeletedProfile}).
 * 3301 (F7): the one local half of „a profile ends", for the delete here and
 * for a deletion learned from another own device or from the server.
 */
export function forgetProfileHere(profileId: string, separated = true): void {
  if (!profileId || profileId === getActiveProfileId()) return;
  // Lokalen Snapshot löschen
  dropProfileSnapshot(profileId);
  // 3301: its identity and every binding to it go — before the Signal store,
  // which the sweep keeps while the registry still names it.
  forgetIdentity(profileId);
  dropIdentityKeys(profileId);
  dropLocal(`aregoland_identity_session_token_${profileId}`);
  // 3301 (H4c): its contacts and conversations under it go too.
  forgetIdentityContacts(profileId);
  void import("./chats").then((m) => m.forgetIdentityChats(profileId)).catch(() => undefined);
  // A pending join for it is dropped by the join itself (only listed
  // identities stay pending, `askForMissingIdentities`).
  // 3277: a separated profile's own Signal store goes too (private identity
  // key, sessions). Best effort: what stays is swept at the next start.
  // 3284: a non-separated profile has no store of its own — it runs under the
  // main identity's unsuffixed one, which the profiles that remain still use.
  if (separated) {
    void import("./signal/identity-sweep")
      .then((m) => m.dropSignalIdentity(profileId))
      .catch(() => undefined);
  }
  // Meta-Eintrag entfernen
  setProfilesMeta(listProfiles().filter(p => p.id !== profileId));
}

/** The put-away stand of a profile, gone for good. */
function dropProfileSnapshot(profileId: string): void {
  const prefix = profileSnapshotPrefix(profileId);
  const toDelete: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) toDelete.push(k);
  }
  for (const k of toDelete) localStorage.removeItem(k);
}

/** 3274: is the profile in the active namespace a separated one? */
export function isActiveProfileSeparated(): boolean {
  const activeId = getActiveProfileId();
  return !!activeId && listProfiles().some((p) => p.id === activeId && p.isSeparated);
}

/**
 * 3274: the server has deleted the ACTIVE profile — `/account/delete` from a
 * separated profile deletes only that profile, the account and the other
 * profiles stay. So this device must not wipe itself as for a whole account:
 * it switches to another profile lying here (the main one first) through the
 * one switch path, then the deleted profile's stand and list entry go.
 *
 * `"alone"`: no other profile lies on this device — the caller wipes as for a
 * whole account, there is nothing else here to keep. Throws
 * {@link PROFILE_STORAGE_FULL} when the switch does not land; then everything
 * stays as it was and the deleted profile ends like any deleted account
 * (2.4.27a) — nothing of the others is lost.
 */
export function leaveDeletedProfile(): "switched" | "alone" {
  const activeId = getActiveProfileId();
  if (!activeId) return "alone";
  const hasSnapshot = (id: string) => localStorage.getItem(`${profileSnapshotPrefix(id)}aregoland_identity`) != null;
  const candidates = [...listProfiles(), ...listOrphanProfileSnapshots()]
    .filter((p) => p.id !== activeId && hasSnapshot(p.id));
  const target = candidates.find((p) => !p.isSeparated) ?? candidates[0];
  if (!target) return "alone";
  switchProfile(target.id);
  dropProfileSnapshot(activeId);
  forgetIdentity(activeId);
  dropIdentityKeys(activeId);
  setProfilesMeta(listProfiles().filter((p) => p.id !== activeId));
  return "switched";
}

/**
 * 2941e: Die Server-Zeile eines abgespaltenen Profils entfernen, signiert vom
 * aufrufenden (Haupt-)Gerät. `true` nur, wenn sie danach nachweislich nicht mehr
 * da ist — angenommen, oder sie war schon weg (`target_not_linked`). Netz weg,
 * Signatur abgebrochen, Ablehnung → `false`.
 */
async function unlinkProfileRow(eudiHash: string, callerIdentity: UserIdentity, deviceId: string): Promise<boolean> {
  try {
    const { signature, timestamp } = await signIdentityUnlink(callerIdentity, eudiHash, deviceId);
    const resp = await fetch("/identity/unlink", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eudi_hash: eudiHash,
        device_id: callerIdentity.deviceId,
        target_device_id: deviceId,
        signature,
        timestamp,
        public_key_jwk: callerIdentity.publicKeyJwk,
      }),
    });
    if (resp.ok) return true;
    if (resp.status !== 404) return false;
    const err = await resp.json().catch(() => null) as { error?: unknown } | null;
    return err?.error === "target_not_linked";
  } catch {
    return false;
  }
}

/** Setzt isHidden-Flag eines Profils (Sub d Geheim-Modus). */
export function setProfileHidden(profileId: string, hidden: boolean): void {
  const profiles = listProfiles();
  const idx = profiles.findIndex(p => p.id === profileId);
  if (idx < 0) return;
  profiles[idx].isHidden = hidden;
  setProfilesMeta(profiles);
  // 2941e: Die Kopie im Schnappschuss mitführen — sonst käme ein verstecktes
  // Profil nach verlorener Liste als sichtbares zurück (siehe `orphanMetaFor`).
  mirrorMetaIntoSnapshot(profiles[idx]);
  // 3301: hidden mode is a property of the identity (it does not travel).
  const wasHidden = getIdentity(profileId)?.hidden === true;
  updateIdentity(profileId, { hidden });
  // 3301 (H5b): shown again — what it kept home travels from now on. Its old
  // changes lie behind every device's pointer, so they are announced afresh.
  const record = getIdentity(profileId);
  if (wasHidden && !hidden && record) {
    void Promise.all([import('./sync-engine'), import('./identities/hidden-identities')])
      .then(([engine, h]) => {
        const match = h.identityMatcher([record]);
        if (match) engine.announcePotItemsWhere(match);
      })
      .catch(() => undefined);
  }
}
