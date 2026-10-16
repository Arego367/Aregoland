/**
 * 3301 (H4c): the contacts of a further own identity.
 *
 * A profile in a Haus can become someone's contact under its own identity —
 * „Einfügen" in that Haus, or a member who adds the profile (3301 H4d). That
 * relationship is the PROFILE's: the peer knows the profile's id, its
 * nickname, its key, and never the page's. So it does not stand in the page's
 * contact list (`auth/contacts.ts`, which every page path reads and which
 * derives its rooms from the page's id) but here, one entry per (identity,
 * peer). The same person may be a contact of the page AND of a profile — two
 * relationships, two conversations (`chats.ts` `identityChatId`).
 *
 * 3301 (H5g): they travel to the person's other devices in a pot of their own
 * (`identity_contact`, one entry per identity and peer), like the page's
 * contacts do in theirs; a hidden identity's stay home (the engine's
 * `homeMatcher` — every entry names its identity).
 */

import { localKey, readLocalList, writeLocalList } from '@/app/lib/local-store';
import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from '@/app/lib/sync-engine';

export interface IdentityContact {
  /** The own identity this is a contact of (its identity id, not a device id). */
  identityId: string;
  /** The peer's device id. */
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
  alId?: string;
  accountKeyJwk?: JsonWebKey;
  accountKeyCert?: string;
  /** 3301 (H5): the contact's categories, as the profile had sorted it. */
  categories?: string[];
  /** 3301 (H5g): last change — the pot's LWW anchor. */
  updatedAt?: string;
  /** 3347h: the stamp of the last profile card this contact sent this identity (its own freshness). */
  cardAt?: string;
}

/** Name of the key — `profiles.ts` keeps it out of a profile's put-away stand. */
export const IDENTITY_CONTACTS_KEY_NAME = 'aregoland_identity_contacts';

const KEY = localKey(IDENTITY_CONTACTS_KEY_NAME, { travels: 'pot', pot: 'identity_contact' });

const POT_IDENTITY_CONTACT = definePot<IdentityContact>('identity_contact');
const idOf = (c: IdentityContact): string => `${c.identityId}|${c.deviceId}`;

let wired = false;
/** 3301 (H5g): the pot at the device sync — in the start chain (`BackgroundPiece`). */
export function initIdentityContactsSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<IdentityContact>({
    pot: POT_IDENTITY_CONTACT,
    storageKey: KEY,
    idOf,
    updatedAtOf: (c) => String(c.updatedAt ?? c.addedAt ?? ''),
    changeEvents: [IDENTITY_CONTACTS_CHANGED_EVENT],
    accept: (c) => isEntry(c),
  });
}

export const IDENTITY_CONTACTS_CHANGED_EVENT = 'aregoland-identity-contacts-changed';

function changed(): void {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(IDENTITY_CONTACTS_CHANGED_EVENT)); } catch { /* no window */ }
}

function isEntry(v: unknown): v is IdentityContact {
  const c = v as Partial<IdentityContact> | null;
  return !!c && typeof c === 'object' && typeof c.identityId === 'string' && c.identityId !== ''
    && typeof c.deviceId === 'string' && c.deviceId !== '' && !!c.publicKeyJwk && typeof c.publicKeyJwk === 'object';
}

/** Every identity contact here, or those of one identity. */
export function listIdentityContacts(identityId?: string): IdentityContact[] {
  const all = readLocalList<unknown>(KEY).filter(isEntry);
  return identityId ? all.filter((c) => c.identityId === identityId) : all;
}

export function findIdentityContact(identityId: string, deviceId: string): IdentityContact | null {
  return listIdentityContacts(identityId).find((c) => c.deviceId === deviceId) ?? null;
}

/**
 * Add or update the contact of one identity. Never one of the person's own
 * identities. `false` when the device did not take the write.
 */
export function saveIdentityContact(contact: IdentityContact, ownDeviceIds: readonly string[] = []): boolean {
  if (!isEntry(contact) || ownDeviceIds.includes(contact.deviceId)) return false;
  const all = listIdentityContacts();
  const idx = all.findIndex((c) => c.identityId === contact.identityId && c.deviceId === contact.deviceId);
  const updatedAt = new Date().toISOString();
  const entry = idx >= 0
    ? { ...all[idx], ...contact, addedAt: all[idx].addedAt || contact.addedAt, updatedAt }
    : { ...contact, updatedAt };
  const next = idx >= 0 ? all.map((c, i) => (i === idx ? entry : c)) : [...all, entry];
  const ok = writeLocalList(KEY, next);
  if (ok) { changed(); syncUpsert(POT_IDENTITY_CONTACT, entry); }
  return ok;
}

export function removeIdentityContact(identityId: string, deviceId: string): boolean {
  const all = listIdentityContacts();
  const next = all.filter((c) => !(c.identityId === identityId && c.deviceId === deviceId));
  if (next.length === all.length) return true;
  const ok = writeLocalList(KEY, next);
  if (ok) { changed(); syncRemove(POT_IDENTITY_CONTACT, `${identityId}|${deviceId}`); }
  return ok;
}

/** The identity ended here (`forgetProfileHere`): its contacts go with it. */
export function forgetIdentityContacts(identityId: string): boolean {
  const all = listIdentityContacts();
  const next = all.filter((c) => c.identityId !== identityId);
  if (next.length === all.length) return true;
  const ok = writeLocalList(KEY, next);
  // The identity ended here — on the other devices it ends through its own
  // removal (the identity list, F7), not through one deletion note per contact.
  if (ok) changed();
  return ok;
}
