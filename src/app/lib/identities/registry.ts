/**
 * 3301 (F1): the identities of this person on this device, and what each is used for.
 *
 * Aras (3217co): separation only OUTWARD — one app, one inbox, no switching;
 * each Haus (later other uses) knows the person under its own identity: own
 * key, own AL-ID, own nickname. An identity carries no purpose. What it is used
 * for is a separate binding list `{identityId, kind, ref}`, where `kind` is a
 * free string that never leaves the device ("haus" with the space id today; a
 * later use registers its own kind, no migration).
 *
 * The main identity is not a record here: it is `null`, the same as in
 * `signal/identity-scope.ts`, and keeps everything it always had. Records are
 * the other identities; today these are the separated profiles (2.7.3), read
 * in by `profiles.ts` (`syncIdentityRegistry`).
 *
 * Which identity is used in a place is decided only by `identityFor`
 * (`./resolver.ts`) — nothing else reads the bindings to choose.
 *
 * Kept light (only the key store) like identity-scope.ts: the Signal and MLS
 * start read it through the resolver.
 */

import { localKey, readLocalList, writeLocalList } from '@/app/lib/local-store';
import { asText, registryAsk } from '@/app/lib/core/identity-registry-core';

export interface IdentityRecord {
  /** Stable id; for a separated profile its profile id (= the id of its Signal store). */
  id: string;
  /** The device ids this identity stands under (one per own device that carries it). */
  deviceIds: string[];
  /** The identity's own AL-ID; `null` while the server has not given one. */
  alId: string | null;
  /** The name others see under this identity. */
  nickname: string;
  /** The picture others see under this identity (data URL / base64), if any. */
  avatar: string | null;
  createdAt: string;
  /** Hidden mode (2.7.4): never travels to the person's other devices by itself. */
  hidden: boolean;
  /** 3301 (F3): when the record or its bindings last changed — the list travels LWW. */
  updatedAt: string;
  /**
   * 3301 (F7): when the identity lost its last place (left or removed from its
   * Haus) — the profile stays until the person deletes it; „Brauchst du dieses
   * Profil noch?" asks 6 months after this (3301t). null while it is in use.
   */
  leftAt?: string | null;
  /**
   * 3301 (U5): the name of the Haus it left — the card says „Haus verlassen ·
   * <Haus>" after the Haus itself is gone from this device. null while in use.
   */
  leftPlace?: string | null;
  /**
   * 3301 (U5, CEO 3301t): when the person answered „Behalten" to „Brauchst du
   * dieses Profil noch?" — asked once, this ends it for good.
   */
  keptAt?: string | null;
  /**
   * 3301 (U1c): when its outward card (nickname, picture) was last changed —
   * the stamp its contacts and Häuser take it by. Absent = as it was made.
   */
  cardAt?: string | null;
  /**
   * 3301 (U2): what the person took over from the main profile when making it
   * („Vom Hauptprofil übernehmen", Aras 3301da: only what reaches someone) —
   * it goes to the profile's contacts in its card, like the main profile's.
   */
  fields?: IdentityFields;
}

/** A profile's own name and status (3301 U2). */
export interface IdentityFields {
  firstName?: string;
  lastName?: string;
  status?: string;
}

/**
 * The fields as they may stand: strings, trimmed, bounded (first and last
 * name 100, status 500 UTF-16 units); `undefined` when none is left.
 */
export function cleanIdentityFields(raw: unknown): IdentityFields | undefined {
  const t = registryAsk<string | null>('fields', raw === undefined ? {} : { raw: asText(raw) });
  return t === null ? undefined : (JSON.parse(t) as IdentityFields);
}

export interface IdentityBinding {
  identityId: string;
  /** Free string, device only — e.g. "haus". */
  kind: string;
  /** What the kind points at — e.g. the space id. */
  ref: string;
}

/** Name of the registry key — `profiles.ts` keeps it out of a profile's put-away stand. */
export const IDENTITIES_KEY_NAME = 'aregoland_identities';
/** Name of the binding key — `profiles.ts` keeps it out of a profile's put-away stand. */
export const IDENTITY_BINDINGS_KEY_NAME = 'aregoland_identity_bindings';

// 3301 (F3): both travel among the person's own devices in the pot
// `own_identities` (identities/identity-list-sync.ts) — hidden identities and
// their bindings excepted (2.7.4). The kind of a binding never goes to the server.
export const IDENTITIES_KEY = localKey(IDENTITIES_KEY_NAME, { travels: 'pot', pot: 'own_identities' });
export const IDENTITY_BINDINGS_KEY = localKey(IDENTITY_BINDINGS_KEY_NAME, { travels: 'pot', pot: 'own_identities' });

/** Fired on every change of the list or the bindings (the pot sends from it). */
export const IDENTITIES_CHANGED_EVENT = 'aregoland-identities-changed';

function changed(): void {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(IDENTITIES_CHANGED_EVENT)); } catch { /* no window */ }
}

// 5457: the list's and the bindings' rules are card 2's part
// `identityRegistry` (`core/src/cards/account/identity_registry.rs`): the
// stored lists cross as `readLocalList` reads them and come back as the list
// to write; this file keeps the stores and the change event.

/** A stored list as it crosses. */
const stored = (key: typeof IDENTITIES_KEY): string => JSON.stringify(readLocalList<unknown>(key));
const now = (): string => new Date().toISOString();

/** Write the identity list the core made; the change event when the device took it. */
function writeIdentities(next: string): boolean {
  const ok = writeLocalList(IDENTITIES_KEY, JSON.parse(next) as IdentityRecord[]);
  if (ok) changed();
  return ok;
}

/**
 * The records as they may stand: a non-empty text id, a device id list and a
 * text nickname; device ids that are non-empty texts, an AL-ID only when it
 * is more than blank, the left Haus's name cut to 200 units, the own fields
 * cleaned (`cleanIdentityFields`).
 */
export function listIdentities(): IdentityRecord[] {
  return JSON.parse(registryAsk<string>('list', { list: stored(IDENTITIES_KEY) })) as IdentityRecord[];
}

export function getIdentity(id: string): IdentityRecord | null {
  const t = registryAsk<string | null>('get', { list: stored(IDENTITIES_KEY), id });
  return t === null ? null : (JSON.parse(t) as IdentityRecord);
}

/**
 * Add or replace the record with this id (it goes last). A local change is
 * stamped now; a record taken over from another own device keeps its stamp
 * (`keepStamp`). `false` when the device did not take the write.
 */
export function putIdentity(
  record: Omit<IdentityRecord, 'updatedAt'> & { updatedAt?: string },
  { keepStamp = false }: { keepStamp?: boolean } = {},
): boolean {
  return writeIdentities(registryAsk<string>('put', {
    list: stored(IDENTITIES_KEY), record: asText(record), order: Object.keys(record), keep: !!keepStamp, now: now(),
  }));
}

/** Change fields of a known record; `false` when there is none or the write failed. */
export function updateIdentity(id: string, change: Partial<Omit<IdentityRecord, 'id' | 'updatedAt'>>): boolean {
  const next = registryAsk<string | null>('update', {
    list: stored(IDENTITIES_KEY), id, change: asText(change), order: Object.keys(change), now: now(),
  });
  return next !== null && writeIdentities(next);
}

/** The identity and every binding to it go. */
export function forgetIdentity(id: string): boolean {
  const plan = registryAsk<{ bindings: string | null; records: string | null }>('forget', {
    identities: stored(IDENTITIES_KEY), bindings: stored(IDENTITY_BINDINGS_KEY), id,
  });
  const bindingsOk = plan.bindings === null || writeLocalList(IDENTITY_BINDINGS_KEY, JSON.parse(plan.bindings) as IdentityBinding[]);
  const recordsOk = plan.records === null || writeLocalList(IDENTITIES_KEY, JSON.parse(plan.records) as IdentityRecord[]);
  changed();
  return bindingsOk && recordsOk;
}

/** The bindings as they may stand: three non-empty texts. */
export function listBindings(): IdentityBinding[] {
  return JSON.parse(registryAsk<string>('bindings', { list: stored(IDENTITY_BINDINGS_KEY) })) as IdentityBinding[];
}

/** The binding of one place (`kind` + `ref`), if any. */
export function bindingFor(kind: string, ref: string): IdentityBinding | null {
  const t = registryAsk<string | null>('bindingFor', { list: stored(IDENTITY_BINDINGS_KEY), kind, ref });
  return t === null ? null : (JSON.parse(t) as IdentityBinding);
}

/**
 * Bind a place to an identity. One place has one identity: an earlier binding
 * of the same `kind` + `ref` is replaced. Only a known identity can be bound.
 */
export function bindIdentity(identityId: string, kind: string, ref: string): boolean {
  const plan = registryAsk<{ bindings: string; touch: string | null } | null>('bind', {
    identities: stored(IDENTITIES_KEY), bindings: stored(IDENTITY_BINDINGS_KEY), identity: identityId, kind, ref,
  });
  if (!plan || !writeLocalList(IDENTITY_BINDINGS_KEY, JSON.parse(plan.bindings) as IdentityBinding[])) return false;
  // The bindings travel inside their identity's entry — both entries changed.
  // 3301 (F7/U5): an identity in use again is no longer „left", nor the Haus it left.
  updateIdentity(identityId, { leftAt: null, leftPlace: null });
  if (plan.touch !== null) updateIdentity(JSON.parse(plan.touch) as string, {});
  return true;
}

/**
 * 3301 (F3): replace the bindings of ONE identity with those another own device
 * sent. A place bound elsewhere stays with its newer owner: only places this
 * identity held, or no identity held, are taken. No stamp — it is a take-over.
 */
export function replaceBindingsOf(identityId: string, incoming: { kind: string; ref: string }[]): boolean {
  const next = registryAsk<string | null>('replace', { list: stored(IDENTITY_BINDINGS_KEY), identity: identityId, incoming: asText(incoming) });
  if (next === null) return true;
  const ok = writeLocalList(IDENTITY_BINDINGS_KEY, JSON.parse(next) as IdentityBinding[]);
  if (ok) changed();
  return ok;
}

/**
 * 3301 (F7): the person left the place, or was removed from it — the binding
 * goes, and an identity left without any place notes the day (`leftAt`) and
 * the place's name (U5). The identity itself stays until the person deletes
 * it; nothing is deleted here.
 */
export function leaveBinding(kind: string, ref: string, placeName?: string | null): boolean {
  const before = bindingFor(kind, ref);
  if (!unbindIdentity(kind, ref)) return false;
  if (!before) return true;
  const next = registryAsk<string | null>('left', {
    identities: stored(IDENTITIES_KEY), bindings: stored(IDENTITY_BINDINGS_KEY), id: before.identityId, name: placeName ?? null, now: now(),
  });
  return next === null || writeIdentities(next);
}

/** The place goes back to the main identity (the identity that held it is stamped). */
export function unbindIdentity(kind: string, ref: string): boolean {
  const plan = registryAsk<{ bindings: string; touch: string | null } | null>('unbind', { list: stored(IDENTITY_BINDINGS_KEY), kind, ref });
  if (!plan) return true;
  if (!writeLocalList(IDENTITY_BINDINGS_KEY, JSON.parse(plan.bindings) as IdentityBinding[])) return false;
  if (plan.touch !== null) updateIdentity(JSON.parse(plan.touch) as string, {});
  return true;
}
