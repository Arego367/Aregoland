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

const FIELD_MAX: Record<keyof IdentityFields, number> = { firstName: 100, lastName: 100, status: 500 };

/** The fields as they may stand: strings, trimmed, bounded; `undefined` when none is left. */
export function cleanIdentityFields(raw: unknown): IdentityFields | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: IdentityFields = {};
  for (const k of Object.keys(FIELD_MAX) as (keyof IdentityFields)[]) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, FIELD_MAX[k]);
  }
  return Object.keys(out).length ? out : undefined;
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
const IDENTITIES_KEY = localKey(IDENTITIES_KEY_NAME, { travels: 'pot', pot: 'own_identities' });
const IDENTITY_BINDINGS_KEY = localKey(IDENTITY_BINDINGS_KEY_NAME, { travels: 'pot', pot: 'own_identities' });

/** Fired on every change of the list or the bindings (the pot sends from it). */
export const IDENTITIES_CHANGED_EVENT = 'aregoland-identities-changed';

function changed(): void {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(IDENTITIES_CHANGED_EVENT)); } catch { /* no window */ }
}

function isRecord(v: unknown): v is IdentityRecord {
  const r = v as Partial<IdentityRecord> | null;
  return !!r && typeof r === 'object' && typeof r.id === 'string' && r.id !== ''
    && Array.isArray(r.deviceIds) && typeof r.nickname === 'string';
}

function isBinding(v: unknown): v is IdentityBinding {
  const b = v as Partial<IdentityBinding> | null;
  return !!b && typeof b === 'object' && typeof b.identityId === 'string' && b.identityId !== ''
    && typeof b.kind === 'string' && b.kind !== '' && typeof b.ref === 'string' && b.ref !== '';
}

export function listIdentities(): IdentityRecord[] {
  return readLocalList<unknown>(IDENTITIES_KEY).filter(isRecord).map((r) => ({
    id: r.id,
    deviceIds: r.deviceIds.filter((d): d is string => typeof d === 'string' && d !== ''),
    alId: typeof r.alId === 'string' && r.alId.trim() ? r.alId : null,
    nickname: r.nickname,
    avatar: typeof r.avatar === 'string' && r.avatar ? r.avatar : null,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    hidden: r.hidden === true,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
    leftAt: typeof r.leftAt === 'string' && r.leftAt ? r.leftAt : null,
    ...(typeof r.leftPlace === 'string' && r.leftPlace ? { leftPlace: r.leftPlace.slice(0, 200) } : {}),
    ...(typeof r.keptAt === 'string' && r.keptAt ? { keptAt: r.keptAt } : {}),
    ...(typeof r.cardAt === 'string' && r.cardAt ? { cardAt: r.cardAt } : {}),
    ...(cleanIdentityFields(r.fields) ? { fields: cleanIdentityFields(r.fields) } : {}),
  }));
}

export function getIdentity(id: string): IdentityRecord | null {
  return listIdentities().find((r) => r.id === id) ?? null;
}

/**
 * Add or replace the record with this id. A local change is stamped now; a
 * record taken over from another own device keeps its stamp (`keepStamp`).
 * `false` when the device did not take the write.
 */
export function putIdentity(
  record: Omit<IdentityRecord, 'updatedAt'> & { updatedAt?: string },
  { keepStamp = false }: { keepStamp?: boolean } = {},
): boolean {
  const stamped: IdentityRecord = {
    ...record,
    updatedAt: keepStamp && record.updatedAt ? record.updatedAt : new Date().toISOString(),
  };
  const rest = listIdentities().filter((r) => r.id !== record.id);
  const ok = writeLocalList(IDENTITIES_KEY, [...rest, stamped]);
  if (ok) changed();
  return ok;
}

/** Change fields of a known record; `false` when there is none or the write failed. */
export function updateIdentity(id: string, change: Partial<Omit<IdentityRecord, 'id' | 'updatedAt'>>): boolean {
  const own = getIdentity(id);
  if (!own) return false;
  return putIdentity({ ...own, ...change, id });
}

/** The identity and every binding to it go. */
export function forgetIdentity(id: string): boolean {
  const records = listIdentities();
  const bindings = listBindings();
  const keptBindings = bindings.filter((b) => b.identityId !== id);
  const bindingsOk = keptBindings.length === bindings.length || writeLocalList(IDENTITY_BINDINGS_KEY, keptBindings);
  const recordsOk = !records.some((r) => r.id === id)
    || writeLocalList(IDENTITIES_KEY, records.filter((r) => r.id !== id));
  changed();
  return bindingsOk && recordsOk;
}

export function listBindings(): IdentityBinding[] {
  return readLocalList<unknown>(IDENTITY_BINDINGS_KEY).filter(isBinding)
    .map((b) => ({ identityId: b.identityId, kind: b.kind, ref: b.ref }));
}

/** The binding of one place (`kind` + `ref`), if any. */
export function bindingFor(kind: string, ref: string): IdentityBinding | null {
  return listBindings().find((b) => b.kind === kind && b.ref === ref) ?? null;
}

/**
 * Bind a place to an identity. One place has one identity: an earlier binding
 * of the same `kind` + `ref` is replaced. Only a known identity can be bound.
 */
export function bindIdentity(identityId: string, kind: string, ref: string): boolean {
  if (!kind || !ref || !getIdentity(identityId)) return false;
  const before = bindingFor(kind, ref);
  const rest = listBindings().filter((b) => !(b.kind === kind && b.ref === ref));
  if (!writeLocalList(IDENTITY_BINDINGS_KEY, [...rest, { identityId, kind, ref }])) return false;
  // The bindings travel inside their identity's entry — both entries changed.
  // 3301 (F7): an identity in use again is no longer „left".
  const self = getIdentity(identityId);
  // In use again: „Haus verlassen" ends, with the left Haus's name (3301 U5).
  if (self) putIdentity({ ...self, leftAt: null, leftPlace: null });
  if (before && before.identityId !== identityId) touchIdentity(before.identityId);
  return true;
}

/** Stamp an identity as changed (its bindings moved). */
function touchIdentity(id: string): void {
  const own = getIdentity(id);
  if (own) putIdentity(own);
}

/**
 * 3301 (F3): replace the bindings of ONE identity with those another own device
 * sent. A place bound elsewhere stays with its newer owner: only places this
 * identity held, or no identity held, are taken. No stamp — it is a take-over.
 */
export function replaceBindingsOf(identityId: string, incoming: { kind: string; ref: string }[]): boolean {
  const all = listBindings();
  const kept = all.filter((b) => b.identityId !== identityId);
  const taken = incoming
    .filter((b) => b && typeof b.kind === 'string' && b.kind && typeof b.ref === 'string' && b.ref)
    .filter((b) => !kept.some((k) => k.kind === b.kind && k.ref === b.ref))
    .map((b) => ({ identityId, kind: b.kind, ref: b.ref }));
  const next = [...kept, ...taken];
  if (JSON.stringify(next) === JSON.stringify(all)) return true;
  const ok = writeLocalList(IDENTITY_BINDINGS_KEY, next);
  if (ok) changed();
  return ok;
}

/**
 * 3301 (F7): the person left the place, or was removed from it — the binding
 * goes, and an identity left without any place notes the day (`leftAt`). The
 * identity itself stays until the person deletes it; nothing is deleted here.
 */
export function leaveBinding(kind: string, ref: string, placeName?: string | null): boolean {
  const before = bindingFor(kind, ref);
  if (!unbindIdentity(kind, ref)) return false;
  if (!before) return true;
  const own = getIdentity(before.identityId);
  if (own && !listBindings().some((b) => b.identityId === own.id)) {
    // 3301 (U5): the place's name stays with it — the card names the Haus it left.
    return putIdentity({ ...own, leftAt: new Date().toISOString(), leftPlace: placeName?.trim() ? placeName.trim().slice(0, 200) : null });
  }
  return true;
}

/** The place goes back to the main identity. */
export function unbindIdentity(kind: string, ref: string): boolean {
  const bindings = listBindings();
  const before = bindingFor(kind, ref);
  const rest = bindings.filter((b) => !(b.kind === kind && b.ref === ref));
  if (rest.length === bindings.length) return true;
  if (!writeLocalList(IDENTITY_BINDINGS_KEY, rest)) return false;
  if (before) touchIdentity(before.identityId);
  return true;
}
