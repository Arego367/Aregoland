/**
 * 6785 — who may write into a group (card 4.80), run by
 * `connection.group-guard`: a made-up group of this device, its messages
 * handed to the app's own receive handler as they come off a line. Nothing is
 * sent, nothing goes to the own devices, no notice is shown: the one message
 * that may stand is a resend of a line already there. Everything made here is
 * taken away again at the end.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { clearChatLocal, loadHistory, loadPersistedChats, removePersistedChat, saveHistory } from '@/app/lib/chats';
import { clockStamp } from '@/app/lib/clock-format';
import {
  GROUP_SENDER_NOT_BROUGHT_WHY, GROUP_SENDER_NOT_LINE_WHY, GROUP_SENDER_NOT_MEMBER_WHY, GROUP_WAITS_FOR_GUARDIAN_WHY,
} from '@/app/lib/group-message-guard';
import { deleteGroupMembers, deleteGroupMetaLocalOnly, loadGroupMembers, saveGroupMembers, type GroupMember } from '@/app/lib/menschen-group-members';
import type { P2PIncomingGroupMessage, P2PManager } from '@/app/lib/p2p-manager';
import type { ReceiptVerdict } from '@/app/lib/receipt-verdict';
import { wireName } from '@/app/lib/shareable-name';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

export interface GroupGuardRun {
  /** A member's message is confirmed and stands once. */
  member(): Promise<void>;
  /** Who was taken out of the group writes nothing more into it, text or file. */
  removed(): Promise<void>;
  /** A sender naming somebody else than the device on its line is refused. */
  posing(): Promise<void>;
  /** An unknown group does not come into being through somebody outside its own list. */
  unknown(): Promise<void>;
  end(): void;
}

export async function groupGuardRun(me: UserIdentity, manager: P2PManager): Promise<GroupGuardRun> {
  const [mia, ben] = (await Promise.all([freshAccount(), freshAccount()])).map((a) => a.id);
  const groupId = `group-testlauf-${crypto.randomUUID()}`;
  const newGroup = `group-testlauf-${crypto.randomUUID()}`;
  const row = (deviceId: string, name: string, role: GroupMember['role'] = 'member'): GroupMember => ({ deviceId, displayName: wireName(name), role });
  const everybody = [row(me.deviceId, '', 'owner'), row(mia, 'Mia Testlauf'), row(ben, 'Ben Testlauf')];
  const firstId = `${groupId}-first`;

  const receive = (manager as unknown as { groupMessageCb: ((roomId: string, msg: P2PIncomingGroupMessage) => Promise<ReceiptVerdict>) | null }).groupMessageCb;
  if (!receive) throw new Error('die App nimmt gerade keine Gruppen-Nachrichten an (kein Empfänger angemeldet)');
  /** One message as it comes off the line of `line`; `sender` is what the packet claims. */
  const arrives = (line: string, sender: string, rest: Partial<P2PIncomingGroupMessage> = {}) => receive.call(manager, deriveRoomId(me.deviceId, line), {
    text: 'Testlauf', timestamp: clockStamp(), sentAt: Date.now(), type: 'text', senderMsgId: `${groupId}-${crypto.randomUUID()}`,
    groupId, senderDeviceId: sender, senderName: wireName('Testlauf'), ...rest,
  });
  const refused = (got: ReceiptVerdict, why: readonly string[], what: string) => {
    if (got.filed !== 'not-yet') throw new Error(`${what}: angenommen statt abgewiesen (${got.filed})`);
    if (!why.includes(got.why)) throw new Error(`${what}: aus einem anderen Grund abgewiesen: ${got.why}`);
  };
  const untouched = (what: string) => {
    const ids = loadHistory(groupId).map((m) => m.id);
    if (ids.length !== 1 || ids[0] !== firstId) throw new Error(`${what}: im Verlauf stehen ${ids.length} Nachrichten statt einer`);
  };

  const end = () => {
    for (const id of [groupId, newGroup]) {
      clearChatLocal(id);
      removePersistedChat(id);
      deleteGroupMembers(id);
      deleteGroupMetaLocalOnly(id);
    }
  };

  try {
    saveGroupMembers(groupId, everybody);
    const at = Date.now();
    const wrote = saveHistory(groupId, [{
      id: firstId, text: 'Testlauf', sender: 'them', timestamp: clockStamp(at), at, status: 'delivered', type: 'text', senderDeviceId: mia, senderLabel: 'Mia Testlauf',
    }], { mirror: false });
    if (wrote.outcome !== 'written') throw new Error(`der Verlauf der Test-Gruppe wurde nicht gespeichert (${wrote.outcome})`);
  } catch (err) {
    end();
    throw err;
  }

  return {
    end,
    async member() {
      saveGroupMembers(groupId, everybody);
      const got = await arrives(mia, mia, { senderMsgId: firstId });
      if (got.filed !== 'yes') throw new Error(`die Nachricht eines Mitglieds wird abgewiesen: ${got.why}`);
      untouched('ein Mitglied schickt dieselbe Nachricht noch einmal');
    },
    async removed() {
      saveGroupMembers(groupId, everybody.filter((m) => m.deviceId !== mia));
      refused(await arrives(mia, mia), [GROUP_SENDER_NOT_MEMBER_WHY], 'der Text eines entfernten Mitglieds');
      refused(await arrives(mia, mia, { type: 'file', fileName: 'testlauf.txt', fileMime: 'text/plain', fileData: 'data:text/plain;base64,VGVzdA==' }), [GROUP_SENDER_NOT_MEMBER_WHY], 'die Datei eines entfernten Mitglieds');
      // The list a packet brings along counts for nothing in a group that is known here.
      refused(await arrives(mia, mia, { members: everybody }), [GROUP_SENDER_NOT_MEMBER_WHY], 'ein entferntes Mitglied, das sich selbst in die Liste schreibt');
      if (loadGroupMembers(groupId).some((m) => m.deviceId === mia)) throw new Error('das entfernte Mitglied steht wieder in der Gruppe');
      untouched('nach den Nachrichten des entfernten Mitglieds');
    },
    async posing() {
      saveGroupMembers(groupId, everybody.filter((m) => m.deviceId !== mia));
      refused(await arrives(mia, ben), [GROUP_SENDER_NOT_LINE_WHY], 'ein Gerät, das sich als anderes Mitglied ausgibt');
      refused(await arrives(mia, me.deviceId), [GROUP_SENDER_NOT_LINE_WHY], 'ein Gerät, das sich als dieses Konto ausgibt');
      refused(await arrives(mia, ''), [GROUP_SENDER_NOT_LINE_WHY], 'eine Nachricht ohne Absender');
      untouched('nach den Nachrichten unter falschem Absender');
    },
    async unknown() {
      const why = [GROUP_SENDER_NOT_BROUGHT_WHY, GROUP_WAITS_FOR_GUARDIAN_WHY];
      const meta = { name: 'Testlauf' } as P2PIncomingGroupMessage['groupMeta'];
      refused(await arrives(mia, mia, { groupId: newGroup, groupMeta: meta, members: everybody.filter((m) => m.deviceId !== mia) }), why, 'eine unbekannte Gruppe, in deren Liste der Absender fehlt');
      refused(await arrives(mia, mia, { groupId: newGroup, groupMeta: meta }), why, 'eine unbekannte Gruppe ohne Liste');
      if (loadGroupMembers(newGroup).length || loadHistory(newGroup).length || loadPersistedChats().some((c) => c.id === newGroup)) {
        throw new Error('aus der abgewiesenen Nachricht ist trotzdem eine Gruppe entstanden');
      }
    },
  };
}
