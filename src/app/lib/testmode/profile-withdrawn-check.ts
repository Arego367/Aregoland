/**
 * 7096 (card 2 2.4.8, card 4 4.24): „Profildaten löschen" takes the profile
 * from this device and withdraws it at every contact; whoever gets the
 * withdrawal keeps nothing of it. Run by `connection.profile-withdrawn`.
 *
 * Both halves stand on this device, over a made-up profile, contact and chat.
 * The deletion is the app's own local half (`clearOwnProfileLocally`), told to
 * the app's own fan-out over a line that only writes down; what it sent goes
 * into the app's own receiver as if a contact had sent it. Each half runs in
 * one turn, its events stay inside, and the stores lie there as before when it
 * ends: nothing leaves the device.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { CONTACTS_KEY, loadContacts, type StoredContact } from '@/app/auth/contacts';
import { IDENTITY_STORAGE_KEY, loadIdentity, type UserIdentity } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { useProfileBroadcast } from '@/app/hooks/use-profile-broadcast';
import { resolvePeerLabel } from '@/app/lib/app-helpers';
import { CHATS_CHANGED_EVENT, CHATS_KEY, loadPersistedChats, type PersistedChat } from '@/app/lib/chats';
import { dropLocal, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';
import { clearOwnProfileLocally, PROFILE_KEY } from '@/app/lib/own-profile-sync';
import type { P2PManager, ProfileShareMessage } from '@/app/lib/p2p-manager';
import { PRIVACY_VISIBILITY_KEY } from '@/app/lib/privacy-visibility';
import { wireName } from '@/app/lib/shareable-name';
import { getSharedContactProfile, isMyProfileDeleted, MY_DELETED_AT_KEY, MY_UPDATED_AT_KEY, SHARED_KEY, type SharedProfileData } from '@/app/lib/shared-contact-profiles';
import { probeRoot } from './probe-root';

const CHANGED = 'aregoland-profile-updated';
const EVENTS = [CHANGED, CHATS_CHANGED_EVENT, 'aregoland-contacts-changed', 'aregoland-shared-profile-updated'];
const PICTURE = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

/** Runs `fn` over made-up stores in one turn; `heard` counts the app's events, which reach nobody else. */
export function turn<T>(values: [LocalKey, string | null][], fn: (heard: string[]) => T): T {
  const before = values.map(([k]) => readLocal(k));
  const heard: string[] = [];
  const caught = (e: Event) => { e.stopImmediatePropagation(); heard.push(e.type); };
  for (const type of EVENTS) window.addEventListener(type, caught, true);
  try {
    for (const [k, v] of values) { if (v === null) dropLocal(k); else writeLocal(k, v); }
    return fn(heard);
  } finally {
    values.forEach(([k], i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
    for (const type of EVENTS) window.removeEventListener(type, caught, true);
  }
}

export const made = (id: string, displayName: string, alId: string): StoredContact => ({
  deviceId: id, displayName: wireName(displayName), alId, publicKeyJwk: {}, addedAt: new Date().toISOString(),
} as StoredContact);

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

/** The person's own side: what stays here, and what each contact is told. Gives the withdrawal that went out. */
export function ownProfileWithdrawn(signal: AbortSignal, me: UserIdentity, nonce: string): ProfileShareMessage {
  const [peer, stranger] = [newId(), newId()];
  const room = deriveRoomId(me.deviceId, peer);
  const name = `Testlauf ${nonce}`;
  const profile = JSON.stringify({ firstName: 'Testlauf', lastName: nonce, nickname: `Spitz${nonce}`, avatarBase64: PICTURE, contactEntries: [{ type: 'mobile', label: 'Test', value: '0170 1' }] });
  const identity = JSON.stringify({ ...(JSON.parse(readLocal(IDENTITY_STORAGE_KEY) ?? '{}') as object), displayName: name });
  const sent: { roomId: string; msg: ProfileShareMessage }[] = [];
  const line = {
    getRoomIds: () => [room, deriveRoomId(me.deviceId, stranger)],
    sendProfileShare: (roomId: string, msg: ProfileShareMessage) => { sent.push({ roomId, msg }); },
    sendAvatarChunks: () => {},
  } as unknown as P2PManager;
  const tell: EventListener[] = [];
  const listen = window.addEventListener;
  const { root, done } = probeRoot(signal, 'display:none');
  try {
    return turn([
      [PROFILE_KEY, profile], [IDENTITY_STORAGE_KEY, identity], [MY_DELETED_AT_KEY, null], [MY_UPDATED_AT_KEY, readLocal(MY_UPDATED_AT_KEY)],
      [CONTACTS_KEY, JSON.stringify([made(peer, 'Testlauf Kontakt', 'AL-T-TESTLAUF')])], [PRIVACY_VISIBILITY_KEY, JSON.stringify({ personal: 'all', address: 'all', contact: 'all', social: 'all' })],
    ], (heard) => {
      window.addEventListener = function (this: Window, type: string, l: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) {
        if (type === CHANGED && typeof l === 'function') tell.push(l);
        Reflect.apply(listen, window, [type, l, o]);
      } as typeof window.addEventListener;
      try {
        const FanOut = () => { useProfileBroadcast(line, me.deviceId); return null; };
        flushSync(() => root.render(createElement(FanOut)));
      } finally { window.addEventListener = listen; }
      if (tell.length !== 1) throw new Error(`die Verteilung hört ${tell.length}× auf Profil-Änderungen statt einmal`);
      const out = (): ProfileShareMessage => {
        sent.length = 0;
        tell[0](new Event(CHANGED));
        if (sent.some((s) => s.roomId !== room)) throw new Error('das Profil ging auch an jemanden, der kein Kontakt ist');
        if (sent.length !== 1) throw new Error(`der Kontakt bekam ${sent.length} Nachrichten statt einer`);
        return sent[0].msg;
      };
      const first = out();
      if (first.deleted || first.profile?.displayName !== name) throw new Error('vor dem Löschen bekam der Kontakt das Profil nicht');

      heard.length = 0;
      clearOwnProfileLocally();
      if (heard.filter((h) => h === CHANGED).length !== 1) throw new Error('das Löschen sagt der App nicht genau einmal Bescheid');
      if (readLocal(PROFILE_KEY) !== null) throw new Error('das Profil liegt nach dem Löschen noch auf dem Gerät');
      if (loadIdentity()?.displayName === name) throw new Error('der Name steht nach dem Löschen noch in der Identität');
      if (!isMyProfileDeleted()) throw new Error('das Gerät weiß nicht, dass das Profil gelöscht ist');
      const gone = out();
      if (!gone.deleted || gone.profile || JSON.stringify(gone).includes(nonce)) throw new Error('statt des Rückzugs ging noch etwas vom Profil hinaus');

      // The deletion coming in again (another own device) moves nothing and says nothing.
      heard.length = 0;
      clearOwnProfileLocally();
      if (heard.length) throw new Error('eine wiederholte Löschung wird noch einmal gemeldet');
      if (out().updatedAt !== gone.updatedAt) throw new Error('eine wiederholte Löschung verschiebt den Zeitpunkt des Rückzugs');

      writeLocal(PROFILE_KEY, profile);
      if (out().deleted || isMyProfileDeleted()) throw new Error('ein neu angelegtes Profil gilt weiter als gelöscht');
      return gone;
    });
  } finally { done(); }
}

/** The contact's side: the app's own receiver over a made-up contact with a chat. */
export function contactForgetsProfile(manager: P2PManager, me: UserIdentity, gone: ProfileShareMessage, nonce: string): void {
  const [peer, other] = [newId(), newId()];
  const alId = `AL-T-${nonce.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(-8)}`;
  const name = `Testlauf ${nonce}`;
  const receive = (manager as unknown as { profileShareCb: ((roomId: string, msg: ProfileShareMessage) => void) | null }).profileShareCb;
  if (!receive) throw new Error('die App nimmt keine Profile an');
  const at = (ms: number) => new Date(Date.parse(gone.updatedAt) + ms).toISOString();
  const chat: PersistedChat = { id: peer, name: '', avatarUrl: '', isGroup: false, lastMessage: 'Testlauf', time: '10:00', sortKey: Date.now(), unreadCount: 0, roomId: deriveRoomId(me.deviceId, peer) };
  turn([[CONTACTS_KEY, JSON.stringify([made(peer, '', alId), made(other, 'Testlauf Anderer', 'AL-T-ANDERER')])], [CHATS_KEY, JSON.stringify([chat])], [SHARED_KEY, '{}']], () => {
    const row = () => loadPersistedChats().find((c) => c.id === peer);
    const contact = () => loadContacts().find((c) => c.deviceId === peer);
    const profile: SharedProfileData = { displayName: name, firstName: 'Testlauf', lastName: nonce, avatarBase64: PICTURE, phone: '0170 1' };
    const share = (ms: number) => receive(deriveRoomId(me.deviceId, peer), { _t: 'profile_share', senderDeviceId: peer, profile, updatedAt: at(ms) });
    const shows = (when: string) => {
      if (resolvePeerLabel(peer) !== name || getSharedContactProfile(peer)?.phone !== '0170 1' || row()?.avatarUrl !== PICTURE) throw new Error(`${when} steht das Profil des Kontakts nicht da`);
    };
    share(-1000);
    shows('nach dem Teilen');

    // Somebody else cannot take a contact's profile away.
    receive(deriveRoomId(me.deviceId, other), { ...gone, senderDeviceId: peer });
    shows('nach dem Rückzug durch einen Fremden');

    for (const when of ['nach dem Rückzug', 'nach dem wiederholten Rückzug']) {
      receive(deriveRoomId(me.deviceId, peer), { ...gone, senderDeviceId: peer });
      if (getSharedContactProfile(peer)) throw new Error(`${when} liegt das geteilte Profil noch da`);
      if (contact()?.displayName) throw new Error(`${when} trägt der Kontakt noch den Namen`);
      if (!contact()) throw new Error(`${when} ist der Kontakt weg`);
      if (row()?.name || row()?.avatarUrl) throw new Error(`${when} trägt die Chat-Zeile noch Namen oder Bild`);
      if (row()?.lastMessage !== 'Testlauf') throw new Error(`${when} fehlt die Chat-Zeile oder ihre letzte Nachricht`);
      if (resolvePeerLabel(peer) !== alId) throw new Error(`${when} heißt der Kontakt „${resolvePeerLabel(peer)}“ statt ${alId}`);
    }

    share(1000);
    shows('nach einem neuen Profil');
  });
}
