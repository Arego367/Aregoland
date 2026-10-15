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

const IDENTITIES_KEY = localKey(IDENTITIES_KEY_NAME, {
  stays: 'device',
  why: 'Welche Identitäten dieses Menschen auf diesem Gerät liegen (wie die Profil-Liste daneben).',
});
const IDENTITY_BINDINGS_KEY = localKey(IDENTITY_BINDINGS_KEY_NAME, {
  stays: 'device',
  why: 'Wofür dieses Gerät welche eigene Identität benutzt — die Art bleibt auf dem Gerät.',
});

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
  }));
}

export function getIdentity(id: string): IdentityRecord | null {
  return listIdentities().find((r) => r.id === id) ?? null;
}

/** Add or replace the record with this id. `false` when the device did not take the write. */
export function putIdentity(record: IdentityRecord): boolean {
  const rest = listIdentities().filter((r) => r.id !== record.id);
  return writeLocalList(IDENTITIES_KEY, [...rest, record]);
}

/** Change fields of a known record; `false` when there is none or the write failed. */
export function updateIdentity(id: string, change: Partial<Omit<IdentityRecord, 'id'>>): boolean {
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
  const rest = listBindings().filter((b) => !(b.kind === kind && b.ref === ref));
  return writeLocalList(IDENTITY_BINDINGS_KEY, [...rest, { identityId, kind, ref }]);
}

/** The place goes back to the main identity. */
export function unbindIdentity(kind: string, ref: string): boolean {
  const bindings = listBindings();
  const rest = bindings.filter((b) => !(b.kind === kind && b.ref === ref));
  return rest.length === bindings.length || writeLocalList(IDENTITY_BINDINGS_KEY, rest);
}
