/**
 * 4476ie (card 4 4.25): a person resets their account, and their contacts read
 * „Gelöschtes Konto". Run by `connection.account-gone`.
 *
 * Both halves stand on this device over made-up contacts, as in
 * `profile-withdrawn-check.ts`: the app's own farewell goes into a line that
 * only writes down, and what it said goes into the app's own receiver as if a
 * contact had sent it. Nothing leaves the device, the stores lie there as
 * before when it ends.
 */
import { CONTACTS_KEY, loadContacts } from '@/app/auth/contacts';
import type { UserIdentity } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { broadcastAccountDeletion } from '@/app/hooks/use-profile-broadcast';
import { resolvePeerLabel } from '@/app/lib/app-helpers';
import { openCallbacks } from '@/app/lib/callback-request';
import { CHATS_KEY, clearChatLocal, loadHistory, loadPersistedChats, saveHistory, savePersistedChat, type PersistedChat, type StoredMessage } from '@/app/lib/chats';
import { buildMenschenFrom, gatherMenschen } from '@/app/lib/menschen';
import type { P2PManager, ProfileShareMessage } from '@/app/lib/p2p-manager';
import { DELETED_ACCOUNTS_KEY, getSharedContactProfile, isDeletedAccountContact, SHARED_KEY } from '@/app/lib/shared-contact-profiles';
import i18n from '@/i18n/i18n';
import { made, newId, turn } from './profile-withdrawn-check';

const PICTURE = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

/** The leaving side: every contact with a line is told once, nobody else. Gives what was said. */
export function accountSaysGoodbye(me: UserIdentity): ProfileShareMessage {
  const [first, second, stranger] = [newId(), newId(), newId()];
  const sent: { roomId: string; msg: ProfileShareMessage }[] = [];
  const line = {
    getRoomIds: () => [deriveRoomId(me.deviceId, first), deriveRoomId(me.deviceId, second), deriveRoomId(me.deviceId, stranger), 'testlauf-gruppe'],
    sendProfileShare: (roomId: string, msg: ProfileShareMessage) => { sent.push({ roomId, msg }); return Promise.resolve(true); },
  } as unknown as P2PManager;
  return turn([[CONTACTS_KEY, JSON.stringify([made(first, 'Testlauf Eins', 'AL-T-EINS'), made(second, 'Testlauf Zwei', 'AL-T-ZWEI')])]], () => {
    // It says everything before its first wait, so the stores may go back when this turn ends.
    void broadcastAccountDeletion(line, me.deviceId);
    const rooms = sent.map((s) => s.roomId).sort().join(' ');
    if (rooms !== [deriveRoomId(me.deviceId, first), deriveRoomId(me.deviceId, second)].sort().join(' ')) throw new Error(`der Abschied ging an ${sent.length} Leitungen statt an die zwei Kontakte`);
    const { msg } = sent[0];
    if (!msg.deleted || msg.reason !== 'account_deleted' || msg.profile) throw new Error('der Abschied sagt nicht, dass das Konto gelöscht ist');
    return msg;
  });
}

/** The contact's side: the app's own receiver over two made-up contacts with a chat each. */
export function contactReadsGone(manager: P2PManager, me: UserIdentity, goodbye: ProfileShareMessage, nonce: string): void {
  const [gone, other] = [newId(), newId()];
  const room = deriveRoomId(me.deviceId, gone);
  const receive = (manager as unknown as { profileShareCb: ((roomId: string, msg: ProfileShareMessage) => void) | null }).profileShareCb;
  if (!receive) throw new Error('die App nimmt keine Profile an');
  const chat = (id: string): PersistedChat => ({ id, name: '', avatarUrl: '', isGroup: false, lastMessage: `Testlauf ${nonce}`, time: '10:00', sortKey: Date.now(), unreadCount: 0, roomId: deriveRoomId(me.deviceId, id) });
  try {
    turn([
      [CONTACTS_KEY, JSON.stringify([made(gone, '', 'AL-T-GONE'), made(other, '', 'AL-T-OTHER')])],
      [CHATS_KEY, JSON.stringify([chat(gone), chat(other)])], [SHARED_KEY, '{}'], [DELETED_ACCOUNTS_KEY, null],
    ], () => {
      const says = (id: string, msg: ProfileShareMessage) => receive(deriveRoomId(me.deviceId, id), { ...msg, senderDeviceId: id });
      const row = (id: string) => buildMenschenFrom(gatherMenschen(), { name: (x) => resolvePeerLabel(x), requestName: () => '', sharePreview: () => '', hidden: () => false }).find((e) => e.id === id);
      const before = new Date(Date.parse(goodbye.updatedAt) - 1000).toISOString();
      for (const [id, name] of [[gone, 'Testlauf Weg'], [other, 'Testlauf Bleibt']]) says(id, { _t: 'profile_share', senderDeviceId: id, profile: { displayName: name, avatarBase64: PICTURE }, updatedAt: before });
      if (row(gone)?.name !== 'Testlauf Weg' || row(gone)?.avatar !== PICTURE || row(gone)?.deletedAccount) throw new Error('vor der Löschung steht der Kontakt nicht mit Name und Bild in der Liste');

      // Somebody else cannot report a contact's account as deleted.
      receive(deriveRoomId(me.deviceId, other), { ...goodbye, senderDeviceId: gone });
      if (isDeletedAccountContact(gone)) throw new Error('ein anderer Kontakt konnte das Konto als gelöscht melden');

      // 4476it: it had asked for a call back — the request ends with the account.
      saveHistory(room, [
        { id: `${nonce}-1`, text: `Testlauf ${nonce}`, sender: 'them', timestamp: '10:00', at: Date.now() - 2000, status: 'delivered', type: 'text' },
        { id: `${nonce}-2`, text: 'Testlauf Bitte', sender: 'them', timestamp: '10:00', at: Date.now() - 1000, status: 'delivered', type: 'text', callbackRequest: true },
      ] as StoredMessage[], { mirror: false });
      savePersistedChat({ ...loadPersistedChats().find((c) => c.id === gone)!, lastMessage: 'Testlauf Bitte' });
      if (!openCallbacks(loadHistory(room), gone).theirs) throw new Error('die Bitte um Rückruf steht vor der Löschung nicht offen');

      says(gone, goodbye);
      if (openCallbacks(loadHistory(room), gone).theirs) throw new Error('das gelöschte Konto bittet noch um Rückruf');
      const word = i18n.t('menschen.deletedAccount');
      if (!isDeletedAccountContact(gone)) throw new Error('das gelöschte Konto ist nicht vermerkt');
      if (row(gone)?.name !== word || !row(gone)?.deletedAccount) throw new Error(`in Menschen steht „${row(gone)?.name ?? 'nichts'}“ statt „${word}“`);
      if (row(gone)?.avatar || getSharedContactProfile(gone)) throw new Error('vom gelöschten Konto liegt noch Bild oder Profil da');
      if (!loadContacts().some((c) => c.deviceId === gone)) throw new Error('der Kontakt ist weg, statt als gelöscht dazustehen');
      if (loadPersistedChats().find((c) => c.id === gone)?.lastMessage !== `Testlauf ${nonce}`) throw new Error('der Chat mit dem gelöschten Konto ist nicht geblieben');
      if (isDeletedAccountContact(other) || row(other)?.name !== 'Testlauf Bleibt') throw new Error('die Löschung trifft auch einen anderen Kontakt');
    });
  } finally {
    clearChatLocal(room);
  }
}
