/**
 * 6912 (card 0 0.48): what a full key store refuses waits on the shelf and
 * stays part of its list. The contact and calendar lists were written through
 * the shelf and read past it: the entry was missing at once, and the next
 * save, built on the older list, replaced the shelved one.
 *
 * Two entries per list are made while every write is refused, in one
 * synchronous moment, so no other part of the app meets it. Made-up people
 * and entries; nothing is sent, all of it is taken away again.
 */
import { addContactRequest, loadContactRequests, removeContactRequest } from '@/app/lib/contact-requests';
import { addContactShare, loadContactShares, removeContactShare } from '@/app/lib/contact-shares';
import { deleteContactNote, loadContactNotes, saveContactNote } from '@/app/lib/contact-notes';
import { loadInvitations, saveInvitations, type ReceivedInvitation } from '@/app/lib/calendar-invitations';
import { addInboxEntry, loadInbox, removeInboxEntry, type CalendarProposal } from '@/app/lib/calendar-proposals';
import { addTimetableEntry, deleteTimetableEntry, loadTimetableEntries } from '@/app/lib/timetable';
import { addGuardianAnchor, revokeUnusedGuardianAnchor } from '@/app/lib/guardian-anchors';
import { GUARDIAN_ANCHORS_KEY, isGuardianAnchored } from '@/app/lib/guardian-anchors-read';
import { dropLocal, localKey, writeLocal } from '@/app/lib/local-store';
import type { ShareableName } from '@/app/lib/shareable-name';

/** Runs `act` while the key store takes nothing, as a full one does. No await inside. */
function whileStoreRefuses(act: () => void): void {
  const proto = Storage.prototype;
  const before = proto.setItem;
  proto.setItem = function setItem(): void {
    throw new DOMException('test: the store is full', 'QuotaExceededError');
  };
  try { act(); } finally { proto.setItem = before; }
}

const ROOM_KEY = localKey('aregoland_testlauf_platz', {
  stays: 'marker',
  why: 'Ein Probe-Schreibvorgang des Testlaufs (6912), gleich wieder entfernt — nichts von einem Menschen.',
});

/** One write that goes through: the shelf then lays down what waits. */
function roomIsBack(): void {
  const ok = writeLocal(ROOM_KEY, '1');
  dropLocal(ROOM_KEY);
  if (!ok) throw new Error('der Speicher dieses Geräts ist wirklich voll');
}

interface List {
  name: string;
  /** Where the store keeps it. */
  key: string;
  add(id: string): void;
  has(id: string): boolean;
  remove(id: string): void;
}

/** Both entries stand while the store refuses, and lie in it once there is room. */
export function keepsBoth(list: List): void {
  const run = Date.now().toString(36);
  const ids = [`testlauf-a-${run}`, `testlauf-b-${run}`];
  const both = (has: (id: string) => boolean) => ids.map(has).join();
  try {
    whileStoreRefuses(() => ids.forEach(list.add));
    const seen = both(list.has);
    if (seen !== 'true,true') throw new Error(`${list.name}, voller Speicher: da (erster, zweiter): ${seen}`);
    roomIsBack();
    // Past the shelf on purpose: what the store really holds.
    const raw = localStorage.getItem(list.key) ?? '';
    const stored = both((id) => raw.includes(id));
    if (stored !== 'true,true') throw new Error(`${list.name}, wieder Platz: gespeichert (erster, zweiter): ${stored}`);
  } finally {
    ids.forEach(list.remove);
  }
}

const NAME = 'Testlauf' as ShareableName;

const requests: List = {
  name: 'Kontaktanfragen',
  key: 'aregoland_contact_requests',
  add: (id) => addContactRequest({ deviceId: id, displayName: NAME, receivedAt: Date.now() } as Parameters<typeof addContactRequest>[0]),
  has: (id) => loadContactRequests().some((r) => r.deviceId === id),
  remove: (id) => removeContactRequest(id),
};

const shares: List = {
  name: 'Empfehlungen',
  key: 'aregoland_contact_shares',
  add: (id) => addContactShare({ recommendedDeviceId: id, recommendedDisplayName: NAME, fromDeviceId: 'testlauf', fromDisplayName: NAME, receivedAt: Date.now() }),
  has: (id) => loadContactShares().some((s) => s.recommendedDeviceId === id),
  remove: (id) => removeContactShare(id),
};

const notes: List = {
  name: 'Notizen',
  key: 'aregoland_contact_notes',
  add: (id) => saveContactNote(id, { nickname: 'Testlauf' }),
  has: (id) => id in loadContactNotes(),
  remove: (id) => deleteContactNote(id),
};

/** Saved as a list, not through `addInvitation`: that one tells the own devices. */
const invitations: List = {
  name: 'Einladungen',
  key: 'aregoland_calendar_invitations',
  add: (id) => saveInvitations([...loadInvitations(), {
    eventId: id, title: 'Testlauf', date: '2020-01-01', startTime: '10:00', duration: '1h',
    organizerDeviceId: 'testlauf', organizerName: NAME, myStatus: 'pending', receivedAt: new Date().toISOString(),
  } as ReceivedInvitation]),
  has: (id) => loadInvitations().some((i) => i.eventId === id),
  remove: (id) => saveInvitations(loadInvitations().filter((i) => i.eventId !== id)),
};

const proposals: List = {
  name: 'Terminvorschläge',
  key: 'aregoland_calendar_proposals_inbox',
  add: (id) => { addInboxEntry({ proposalId: id, title: 'Testlauf' } as unknown as CalendarProposal); },
  has: (id) => JSON.stringify(loadInbox()).includes(id),
  remove: (id) => removeInboxEntry(id),
};

const lessons: List = {
  name: 'Stundenplan',
  key: 'aregoland_timetable_entries',
  add: (id) => { addTimetableEntry({ spaceId: id, subject: 'Testlauf', weekday: 0, startTime: '08:00', endTime: '08:45' } as Parameters<typeof addTimetableEntry>[0]); },
  has: (id) => loadTimetableEntries().some((e) => e.spaceId === id),
  remove: (id) => loadTimetableEntries().filter((e) => e.spaceId === id).forEach((e) => deleteTimetableEntry(e.id)),
};

/** For the rig: every list on its own. */
export const LISTS = [requests, shares, notes, invitations, proposals, lessons];

export const contactsKept = (): void => [requests, shares, notes].forEach(keepsBoth);
export const calendarKept = (): void => [invitations, proposals].forEach(keepsBoth);
export const timetableKept = (): void => keepsBoth(lessons);

/** A guardian's anchor is a permission: refused it counts for nothing, and taken back it does not come later. */
export function anchorStaysShut(): void {
  const id = `testlauf-anker-${Date.now().toString(36)}`;
  try {
    whileStoreRefuses(() => {
      if (addGuardianAnchor(id) || isGuardianAnchored(id)) throw new Error('ein nicht gespeicherter Verwalter gilt schon');
    });
    revokeUnusedGuardianAnchor(id, false);
    roomIsBack();
    if (isGuardianAnchored(id)) throw new Error(`ein zurückgenommener Verwalter gilt später doch (${GUARDIAN_ANCHORS_KEY})`);
  } finally {
    revokeUnusedGuardianAnchor(id, false);
  }
}
