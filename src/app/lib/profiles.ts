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
import { signIdentityUnlink, signIdentitySeparate, type UserIdentity } from "@/app/auth/identity";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { asTypeError } from "@/app/lib/identities/profile-merge-plan";
import { writeLocal, placeLocal, dropLocal, localKey, localKeyFamily, movedLocalKey, type LocalKey } from "@/app/lib/local-store";
import {
  IDENTITIES_KEY_NAME, IDENTITY_BINDINGS_KEY_NAME, forgetIdentity, getIdentity, putIdentity, updateIdentity,
  type IdentityRecord,
} from "@/app/lib/identities/registry";
import { IDENTITY_CONTACTS_KEY_NAME, forgetIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { IDENTITY_DEVICE_PREFIXES, dropIdentityKeys, readIdentityKeys, writeIdentityKeys } from "@/app/lib/identities/keys";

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

/**
 * 3301: names other modules own that stay with the device, not with a
 * profile's stand (card 2 holds the profile's own: the list, the marker, the
 * device-wide preferences, the reminder plan's owner, a pending join).
 */
const OWNED_DEVICE_KEYS = [
  // 3301 (H4c): the contacts of further identities belong to the device.
  IDENTITY_CONTACTS_KEY_NAME,
  // 3301: the identities of this person and their bindings are one list for the whole device.
  IDENTITIES_KEY_NAME,
  IDENTITY_BINDINGS_KEY_NAME,
];

/** One question of card 2's part `profiles`. */
function ask<T>(q: string, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Account, { profiles: { q, ...question } });
  } catch (err) {
    throw asTypeError(err);
  }
}

/** The list as {@link listProfiles} gives it, as text for the core. */
function listText(): string {
  return JSON.stringify(listProfiles());
}

/** Every key the store holds now, in its order. */
function storeKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k) keys.push(k);
  }
  return keys;
}

export interface ProfileMeta {
  id: string;          // Stabiler Identifier (= deviceId der Profil-Identität)
  name: string;        // Vom Nutzer gewählter Anzeige-Name (intern, nicht extern sichtbar)
  deviceId: string; // Aregoland-ID dieses Profils
  isSeparated: boolean;// false = Multi-Device-Profil (primär), true = abgespalten
  isHidden: boolean;   // Sub d (Geheim-Modus) — verstecktes Profil auf Nicht-Primary-Geräten
  createdAt: string;
}

// ── Meta-Zugriff ─────────────────────────────────────────────────────────────

/**
 * The profiles on this device. The old field `aregolandId` (renamed to
 * `deviceId` in task 376) fills a missing `deviceId`, and the list is then
 * written back — card 2 says how the stored text reads.
 */
export function listProfiles(): ProfileMeta[] {
  const out = ask<{ list: string; write: string | null }>('list', { raw: localStorage.getItem(PROFILES_KEY) });
  if (out.write !== null) writeLocal(PROFILES_KEY, out.write);
  return JSON.parse(out.list) as ProfileMeta[];
}

export function getActiveProfileId(): string | null {
  return localStorage.getItem(ACTIVE_PROFILE_KEY);
}

/** Where a value of a profile's namespace lies: the plain key when it is active, else its put-away stand. */
function profileValueKey(profileId: string, key: string): string {
  return ask<string>('at', { id: profileId, active: getActiveProfileId(), key });
}

/**
 * AL-ID eines Profils — die öffentliche Kennung, die dem Nutzer als Identität
 * gezeigt wird (Aufgabe 425: NIE die Geräte-ID anzeigen). Das aktive Profil hält
 * sie unter `aregoland_al_id`, inaktive Profile unter ihrem Snapshot-Prefix.
 * null, solange der Server noch keine AL-ID vergeben hat.
 */
export function getProfileAlId(profileId: string): string | null {
  return ask<string | null>('alId', { raw: localStorage.getItem(profileValueKey(profileId, "aregoland_al_id")) });
}

function setProfilesText(text: string): boolean {
  return writeLocal(PROFILES_KEY, text);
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
 * 2941e: Die Kopie der Profil-Zeile dorthin schreiben, wo das Profil gerade
 * liegt — ins aktive Namespace oder in seinen Schnappschuss. Bemühen: geht sie
 * nicht hinein, bleibt die Liste die Wahrheit, und nur der Rückweg nach einem
 * Listen-Verlust kennt die Flags dann nicht.
 */
function mirrorMetaIntoSnapshot(meta: string): void {
  const at = ask<{ active: true } | { active: false; check: string; key: string }>('mirror', { meta, active: getActiveProfileId() });
  if (at.active) {
    writeLocal(PROFILE_SELF_META_KEY, meta);
    return;
  }
  if (localStorage.getItem(at.check) == null) return;
  writeLocal(profileSnapshotKey(at.key.slice(PROFILE_PREFIX.length)), meta);
}

/**
 * Profile-Liste + aktive ID. Falls keine Meta da ist, gilt das aktuelle
 * aregoland_*-Setup als Default-Profil („Persönlich") — 2941e: liegt die Kopie
 * der eigenen Zeile im Namespace, war hier schon eine Liste, und es zählt, was
 * das Profil über sich weiß.
 */
export function ensureProfilesInitialized(currentIdentityDeviceId: string | null): ProfileMeta[] {
  const profiles = listProfiles();
  const start = ask<{ do: 'list' } | { do: 'none' } | { do: 'legacy'; meta: string }>('ensure', {
    list: JSON.stringify(profiles), current: currentIdentityDeviceId,
    own: localStorage.getItem(PROFILE_SELF_META_KEY), now: new Date().toISOString(),
  });
  if (start.do === 'list') {
    syncIdentityRegistry();
    return profiles;
  }
  if (start.do === 'none') return [];
  const legacy = JSON.parse(start.meta) as ProfileMeta;
  setProfilesText(`[${start.meta}]`);
  setActiveProfileId(legacy.id);
  syncIdentityRegistry();
  return [legacy];
}

// ── 3301: separated profiles in the identity registry ───────────────────────

/** A value of a profile's namespace — the plain key when it is active, else its put-away stand. */
function readProfileValue(profileId: string, key: string): string | null {
  const name = profileValueKey(profileId, key);
  try { return localStorage.getItem(name); } catch { return null; }
}

/**
 * 3301 (F1): every separated profile lying on this device — listed or found as
 * a put-away stand — stands in the identity registry, and its record follows
 * what the profile knows about itself (its name, picture and AL-ID; a card set
 * by hand rules). Its keys go into the identity key store (F3), so this device
 * can sign another own device into the profile without switching; the account
 * secret and account key (H2b) are picked up once the profile has them. Run at
 * every start. Records are never dropped here: an identity goes only through
 * its own delete path. Card 2 builds the record and the keys.
 */
export function syncIdentityRegistry(): void {
  for (const meta of [...listProfiles(), ...listOrphanProfileSnapshots()]) {
    const before = getIdentity(meta.id);
    const keys = readIdentityKeys(meta.id);
    const out = ask<{ put: string | null; order: string[] | null; keys: string | null }>('adopt', {
      meta: JSON.stringify(meta), record: before ? JSON.stringify(before) : null, keys: keys ? JSON.stringify(keys) : null,
      alId: getProfileAlId(meta.id),
      identity: readProfileValue(meta.id, "aregoland_identity"),
      profile: readProfileValue(meta.id, "aregoland_profile"),
      eudi: readProfileValue(meta.id, "aregoland_eudi_hash"),
      secret: readProfileValue(meta.id, "aregoland_account_secret"),
      accountKey: readProfileValue(meta.id, "aregoland_account_key"),
    });
    if (out.put !== null && out.order !== null) {
      // The record's members in the order the core names them (a missing one as `undefined`).
      const rec = JSON.parse(out.put) as Record<string, unknown>;
      putIdentity(Object.fromEntries(out.order.map((k) => [k, rec[k]])) as unknown as IdentityRecord);
    }
    if (out.keys !== null) writeIdentityKeys(JSON.parse(out.keys) as Parameters<typeof writeIdentityKeys>[0]);
  }
}

// ── Storage-Namespace-Swap ───────────────────────────────────────────────────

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
 * snapshot back reads the key store itself, and a stand that only the shelf
 * holds would come back later as a second truth beside the one the profile has
 * moved on to. So a copy that did not land is discarded again, and the move
 * stops with its source untouched.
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
  const meta = ask<string | null>('self', { list: listText(), id: profileId });
  if (meta !== null) writeLocal(PROFILE_SELF_META_KEY, meta);
}

/**
 * The moves out of the active namespace into a profile's stand (`out`), or
 * back out of its stand (`in`, 1685: the key was there exactly like this
 * before it was put away). The identity stores and the device's own keys stay.
 */
function namespaceMoves(dir: 'out' | 'in', profileId: string): Move[] {
  const pairs = ask<Array<[string, string]>>('moves', {
    dir, id: profileId, keys: storeKeys(), owned: OWNED_DEVICE_KEYS, prefixes: IDENTITY_DEVICE_PREFIXES,
  });
  return pairs.map(([from, to]) => [from, dir === 'out' ? profileSnapshotKey(to.slice(PROFILE_PREFIX.length)) : movedLocalKey(to)] as const);
}

// ── Verwaiste Schnappschüsse (2098l) ─────────────────────────────────────────

/**
 * 3301 (H5e): the ids of every put-away stand on this device (listed or not) —
 * read from the prefix, not the list.
 */
export function listProfileStandIds(): string[] {
  return ask<string[]>('standIds', { keys: storeKeys() });
}

/** What lies in each stand for its entry: its identity and its own row copy. */
function standFacts(ids: readonly string[]): Array<{ id: string; identity: string | null; own: string | null }> {
  return ids.map((id) => ({
    id,
    identity: localStorage.getItem(`${profileSnapshotPrefix(id)}aregoland_identity`),
    own: localStorage.getItem(`${profileSnapshotPrefix(id)}${PROFILE_SELF_META_KEY}`),
  }));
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
 * Geräte-Sperre (**S16**). Der Eintrag kommt aus dem Schnappschuss selbst (die
 * Kopie der eigenen Zeile, sonst der Name seiner Identität); wo dort keine
 * Identität liegt, sind es Reste und kein Profil.
 */
export function listOrphanProfileSnapshots(): ProfileMeta[] {
  const list = listText();
  return JSON.parse(ask<string>('orphans', { list, stands: standFacts(listProfileStandIds()), now: new Date().toISOString() })) as ProfileMeta[];
}

// ── Operationen ──────────────────────────────────────────────────────────────

/** Wechselt zum Ziel-Profil — friert das aktive Namespace ein und stellt das Ziel her. Reload danach im Caller. */
export function switchProfile(targetId: string): void {
  const activeId = getActiveProfileId();
  const [stand] = standFacts([targetId]);
  // 2098l: a target with a stand on this device is a put-away profile — it is listed, not refused.
  const plan = ask<{ unknown: true } | { unknown: false; list: string | null; move: boolean }>('switch', {
    list: listText(), active: activeId, target: targetId, identity: stand.identity, own: stand.own, now: new Date().toISOString(),
  });
  if (plan.unknown) throw new Error("unknown_profile");
  // 2117: nothing has moved yet, so a refusal here needs no way back.
  if (plan.list !== null && !setProfilesText(plan.list)) throw new Error(PROFILE_STORAGE_FULL);
  // 2117: Every step has to land, or everything goes back — the previous
  // profile stays active and whole (P16), and the caller says why (P14).
  if (plan.move && activeId) {
    stampSelfMeta(activeId);
    const out = moveAll(namespaceMoves('out', activeId));
    if (!out.ok) {
      moveBack(out.done);
      throw new Error(PROFILE_STORAGE_FULL);
    }
    const into = moveAll(namespaceMoves('in', targetId));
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
 *  - neues Schlüsselpaar + Aregoland-ID generieren
 *  - Server: POST /identity/separate action=create
 *  - Schlüssel, Registry-Eintrag und Profil-Meta auf diesem Gerät (3301 H5f: an Ort und Stelle)
 *
 * Wichtig: ohne EUDI-Hash kann kein abgespaltenes Profil erstellt werden — Constraint
 * stammt aus der Server-API (Mapping läuft über eudi_identity_link). Caller muss vorab prüfen.
 */
export async function createSeparatedProfile(
  internalName: string,
  eudiHash: string,
  callerIdentity: UserIdentity,
): Promise<ProfileMeta> {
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
      // 3409: no name — the profile's name stays on the device (4.86).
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
  let body: string | null = null;
  try { body = JSON.stringify(await resp.json()); } catch { /* no body — the AL-ID comes with the identity's line */ }

  // 3301 (H5f): IN PLACE — a further identity beside the page. No namespace
  // moves, nothing of the page is touched: the one view runs every identity at
  // once (`identities/`). Its keys, its record and its list entry; nothing
  // else of it exists until it is used (a Haus, a contact).
  const made = ask<{ meta: string; record: string }>('created', { name: internalName, id: newDeviceId, body, now: new Date().toISOString() });
  // FSK + Abo stellt der Server her (`alignSeparatedProfileRow`). 662: BEWUSST
  // kein Konto-Geheimnis — die Identität erzeugt ihr eigenes beim ersten Bedarf.
  const keysOk = writeIdentityKeys({
    identityId: newDeviceId, deviceId: newDeviceId, publicKeyJwk, privateKeyJwk,
    eudiHash, profileRoot: newDeviceId, accountSecret: null,
  });
  const recordOk = keysOk && putIdentity(JSON.parse(made.record) as IdentityRecord);
  const previous = listText();
  if (!recordOk || !setProfilesText(ask<string>('append', { list: previous, meta: made.meta }))) {
    // Nothing half: what was laid down goes again, and so does the server row.
    forgetIdentity(newDeviceId);
    dropIdentityKeys(newDeviceId);
    await dropServerRow();
    throw new Error(PROFILE_STORAGE_FULL);
  }
  return JSON.parse(made.meta) as ProfileMeta;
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
  const plan = ask<{ meta: string; writes: Array<[string, string]>; list: string } | null>('join', {
    list: listText(), active: getActiveProfileId(), p: JSON.stringify(p), now: new Date().toISOString(),
  });
  if (plan === null) return false;
  const done: LocalKey[] = [];
  for (const [name, value] of plan.writes) {
    const key = profileSnapshotKey(`${p.identityId}__${name}`);
    if (!writeLocal(key, value)) {
      for (const k of done) dropLocal(k);
      return false;
    }
    done.push(key);
  }
  if (!setProfilesText(plan.list)) {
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
  const key = ask<string | null>('main', { list: listText(), active: getActiveProfileId() });
  if (key === null) return null;
  const text = ask<string | null>('mainIdentity', { raw: localStorage.getItem(key) });
  return text === null ? null : JSON.parse(text) as UserIdentity;
}

/**
 * 3301 (F3): the account secret of a separated profile — the one in its stand,
 * or, when it has none yet (it never started its sync), a new one laid into its
 * stand now, so the profile and every device it comes onto share it. Only for a
 * profile that is NOT active here (the active one makes its own lazily).
 * `null` when the profile is not here or the write failed.
 */
export function ensureProfileAccountSecret(profileId: string, generate: () => string): string | null {
  const way = ask<{ give: string } | { make: true } | null>('secret', {
    id: profileId, active: getActiveProfileId(),
    identity: localStorage.getItem(`${profileSnapshotPrefix(profileId)}aregoland_identity`),
    have: localStorage.getItem(`${profileSnapshotPrefix(profileId)}aregoland_account_secret`),
  });
  if (way === null) return null;
  if ('give' in way) return way.give;
  const secret = generate();
  return writeLocal(profileSnapshotKey(`${profileId}__aregoland_account_secret`), secret) ? secret : null;
}

/**
 * 2958iw: this device was given a new identity (a link to an existing account,
 * `addThisDeviceToEudi`). The ACTIVE profile entry still named the identity it
 * stood under on the door screen; a later delete of this profile (from another
 * profile) would have unlinked that dead id and left the real one linked. The
 * profile's own id stays — it is only the key of its snapshot namespace.
 */
export function followActiveProfileDevice(previousDeviceId: string, nextDeviceId: string): boolean {
  // Nothing to follow — and the list is not even read (card 2 says the same).
  if (!previousDeviceId || !nextDeviceId || previousDeviceId === nextDeviceId) return false;
  const activeId = getActiveProfileId();
  const list = listText();
  const record = activeId ? getIdentity(activeId) : null;
  const plan = ask<{ list: string; meta: string; deviceIds: string | null } | null>('follow', {
    list, active: activeId, previous: previousDeviceId, next: nextDeviceId, record: record ? JSON.stringify(record) : null,
  });
  if (plan === null) return false;
  if (!setProfilesText(plan.list)) return false;
  mirrorMetaIntoSnapshot(plan.meta);
  // 3301: the identity now stands under the new id, not the dead one.
  if (plan.deviceIds !== null && activeId) updateIdentity(activeId, { deviceIds: JSON.parse(plan.deviceIds) as string[] });
  return true;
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
  const way = ask<{ do: 'none' } | { do: 'active' } | { do: 'go'; deviceId: string; separated: boolean }>('delete', {
    list: listText(), active: getActiveProfileId(), id: profileId,
  });
  if (way.do === 'none') return;
  if (way.do === 'active') throw new Error("cannot_delete_active_profile");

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
  if (!await unlinkProfileRow(eudiHash, callerIdentity, way.deviceId)) {
    throw new Error("server_unlink_failed");
  }

  forgetProfileHere(profileId, way.separated);
  // 3301 (F7): the person's other own devices drop it too (the identity list
  // carries the removal; a device that misses it learns it at its next line).
  if (way.separated) {
    void import("./identities/identity-list-sync")
      .then((m) => m.announceIdentityRemoved(profileId))
      .catch(() => undefined);
  }
}

/**
 * Everything of one profile on THIS device goes: its put-away stand, its list
 * entry, its identity record and bindings, its keys, its session token, a
 * pending join and — for a separated profile — its Signal store. Never the
 * active profile (since the one view, 3301 H5e, that is always the main one).
 * 3301 (F7): the one local half of „a profile ends", for the delete here and
 * for a deletion learned from another own device or from the server.
 */
export function forgetProfileHere(profileId: string, separated = true): void {
  const stand = ask<string[] | null>('forget', { keys: storeKeys(), id: profileId, active: getActiveProfileId() });
  if (stand === null) return;
  // Lokalen Snapshot löschen
  for (const k of stand) localStorage.removeItem(k);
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
  setProfilesText(ask<string>('without', { list: listText(), id: profileId }));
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
  const next = ask<{ list: string | null; meta: string | null }>('hidden', { list: listText(), id: profileId, hidden });
  if (next.list !== null && next.meta !== null) {
    setProfilesText(next.list);
    // 2941e: Die Kopie im Schnappschuss mitführen — sonst käme ein verstecktes
    // Profil nach verlorener Liste als sichtbares zurück (siehe `orphans`).
    mirrorMetaIntoSnapshot(next.meta);
  }
  // 3301: hidden mode is a property of the identity (it does not travel) —
  // the cards (U1) list the registry, so an identity without a list entry
  // here (placed by the person's other device) hides the same way.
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
