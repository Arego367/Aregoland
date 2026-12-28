/**
 * 7140 (card 4 4.89, 4.64), run by `chat.group-signals`: a message corrected or
 * deleted by its author in a group, on the receiving device — a made-up group
 * whose messages stand in this device's own history, the signals handed over as
 * a member's line does — and the message menu of the real chat screen. Nothing
 * is sent; everything made here is taken away again at the end.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { loadIdentity } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { chatMirrorPot, mirrorRoomOf } from '@/app/lib/chat-mirror-sync';
import { applyIncomingGroupDelete, applyIncomingGroupEdit } from '@/app/lib/chat-signals-receive';
import { addDeletePending, addEditPending, loadDeletePending, loadEditPending, removeDeletePending, removeEditPending } from '@/app/lib/chat-signals';
import { clearChatLocal, loadHistory, saveHistory, type StoredMessage } from '@/app/lib/chats';
import { clockStamp } from '@/app/lib/clock-format';
import { deleteGroupMembers, saveGroupMembers, type GroupMember } from '@/app/lib/menschen-group-members';
import { wireName } from '@/app/lib/shareable-name';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

export interface GroupSignalsRun {
  /** The author's correction and deletion change the message here. */
  author(): Promise<void>;
  /** Another member changes neither the author's message nor mine. */
  foreign(): Promise<void>;
  /** A deletion that is here before its message holds, for its author's message only. */
  early(): Promise<void>;
  /** What waits for a member keeps the group it belongs to. */
  queue(): Promise<void>;
  /** The menu: „Für alle löschen" on my message, only „Für mich löschen" on somebody else's. */
  menu(): Promise<void>;
  end(): void;
}

export async function groupSignalsRun(signal: AbortSignal): Promise<GroupSignalsRun> {
  const me = loadIdentity();
  if (!me) throw new Error('dieses Gerät hat keine Identität');
  const { default: ChatScreen } = await import('@/app/components/ChatScreen');
  const [mia, ben] = (await Promise.all([freshAccount(), freshAccount()])).map((a) => a.id);
  const groupId = `group-testlauf-${crypto.randomUUID()}`;
  const lineOf = (deviceId: string) => deriveRoomId(me.deviceId, deviceId);
  const row = (deviceId: string, name: string, role: GroupMember['role'] = 'member'): GroupMember => ({ deviceId, displayName: wireName(name), role });
  const at = Date.now();
  const line = (name: string, from: string | null): StoredMessage => ({
    id: `${groupId}-${name}`, text: `Testlauf ${name}`, sender: from ? 'them' : 'me', ...(from ? { senderDeviceId: from, senderLabel: 'Testlauf' } : {}),
    timestamp: clockStamp(at), at, status: 'delivered', type: 'text',
  });
  const store = (...list: StoredMessage[]) => {
    if (!saveHistory(groupId, [...loadHistory(groupId), ...list], { mirror: false }).holds(list[list.length - 1].id)) throw new Error('der Verlauf der Test-Gruppe wurde nicht gespeichert');
  };
  const text = (m: StoredMessage) => loadHistory(groupId).find((x) => x.id === m.id)?.text ?? null;
  /** As an own device or the Nest hands it over. */
  const arrives = (m: StoredMessage) => Promise.resolve(chatMirrorPot.applyUpsert({ roomId: mirrorRoomOf(groupId), message: m }, { live: false }));
  let undraw: (() => void) | null = null;
  const until = async (ok: () => boolean) => {
    for (const stop = Date.now() + 10_000; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return ok();
  };

  const end = () => {
    undraw?.();
    for (const id of ['a', 'b']) { removeEditPending(lineOf(mia), id); removeDeletePending(lineOf(mia), id); }
    clearChatLocal(groupId);
    deleteGroupMembers(groupId);
  };
  saveGroupMembers(groupId, [row(me.deviceId, '', 'owner'), row(mia, 'Mia Testlauf'), row(ben, 'Ben Testlauf')]);

  return {
    end,
    async author() {
      const [one, two] = [line('eins', mia), line('zwei', mia)];
      store(one, two);
      const edit = applyIncomingGroupEdit(lineOf(mia), groupId, one.id, 'Testlauf neu');
      if (!edit.changed || edit.verdict.filed !== 'yes' || text(one) !== 'Testlauf neu') throw new Error('die Änderung der Verfasserin kam nicht in den Verlauf');
      if (!loadHistory(groupId).find((m) => m.id === one.id)?.isEdited) throw new Error('die geänderte Nachricht gilt nicht als bearbeitet');
      const gone = applyIncomingGroupDelete(lineOf(mia), groupId, two.id);
      if (!gone.changed || gone.verdict.filed !== 'yes' || text(two) !== null) throw new Error('die von der Verfasserin gelöschte Nachricht steht noch da');
      if (text(one) === null) throw new Error('eine andere Nachricht ging mit');
      await arrives(two);
      if (text(two) !== null) throw new Error('die gelöschte Nachricht kam von einem eigenen Gerät zurück');
    },
    async foreign() {
      const [hers, mine] = [line('ihre', mia), line('meine', null)];
      store(hers, mine);
      for (const m of [hers, mine]) {
        const edit = applyIncomingGroupEdit(lineOf(ben), groupId, m.id, 'Testlauf fremd');
        const gone = applyIncomingGroupDelete(lineOf(ben), groupId, m.id);
        if (edit.changed || gone.changed || text(m) !== m.text) throw new Error(`ein anderes Mitglied änderte „${m.text}"`);
        if (edit.verdict.filed !== 'never' || gone.verdict.filed !== 'never') throw new Error('die Änderung eines fremden Mitglieds käme immer wieder');
      }
    },
    async early() {
      const [hers, his] = [line('frueh', mia), line('spaet', ben)];
      if (applyIncomingGroupDelete(lineOf(mia), groupId, hers.id).verdict.filed !== 'yes') throw new Error('das Löschen einer noch fehlenden Nachricht wird nicht bestätigt');
      applyIncomingGroupDelete(lineOf(mia), groupId, his.id); // names somebody else's
      if (applyIncomingGroupEdit(lineOf(mia), groupId, hers.id, 'Testlauf neu').verdict.filed !== 'yes') throw new Error('die Änderung einer gelöschten Nachricht käme immer wieder');
      if (applyIncomingGroupEdit(lineOf(ben), groupId, his.id, 'Testlauf neu').verdict.filed !== 'not-yet') throw new Error('eine Änderung vor ihrer Nachricht käme nicht wieder');
      await arrives(hers);
      await arrives(his);
      if (text(hers) !== null) throw new Error('eine vor ihrer Ankunft gelöschte Nachricht steht da');
      if (text(his) === null) throw new Error('ein Mitglied löschte die Nachricht eines anderen, bevor sie kam');
    },
    async queue() {
      const room = lineOf(mia);
      if (!addEditPending(room, 'a', 'Testlauf neu', null, groupId) || !addDeletePending(room, 'b', null, groupId)) throw new Error('die Aufträge ließen sich nicht ablegen');
      if (loadEditPending(room).find((q) => q.msgId === 'a')?.groupId !== groupId) throw new Error('die wartende Änderung verlor ihre Gruppe');
      if (loadDeletePending(room).find((q) => q.msgId === 'b')?.groupId !== groupId) throw new Error('das wartende Löschen verlor seine Gruppe');
    },
    async menu() {
      const [hers, mine] = [line('menue-ihre', mia), line('menue-meine', null)];
      clearChatLocal(groupId);
      store(hers, mine);
      const { host, root, done } = probeRoot(signal, 'position:fixed;inset:0;z-index:1;background:var(--background)');
      undraw = () => { undraw = null; done(); };
      const noop = () => {};
      const no = async () => false as const;
      flushSync(() => root.render(createElement(ChatScreen, {
        chatId: groupId, chatName: 'Testlauf Gruppe', chatAvatar: '', isGroup: true, roomId: groupId, onBack: noop,
        p2pStatus: 'disconnected', p2pError: null,
        sendP2PMessage: no, sendP2PFile: no, sendP2PEdit: no, sendP2PDelete: no, sendP2PChatClear: no,
        registerMessageHandler: noop, unregisterMessageHandler: noop, registerStatusHandler: noop, unregisterStatusHandler: noop,
        registerEditHandler: noop, unregisterEditHandler: noop, registerDeleteHandler: noop, unregisterDeleteHandler: noop,
        registerClearHandler: noop, unregisterClearHandler: noop,
        sendCallSignal: no, connectCallRoom: noop, registerCallSignalHandler: noop, unregisterCallSignalHandler: noop, setActiveCallRooms: noop,
        onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
      })));
      const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((e) => e.textContent?.trim() ?? '');
      const words = { me: i18n.t('chat.actions.deleteForMe'), all: i18n.t('chat.actions.deleteForEveryone'), both: i18n.t('chat.actions.deleteForBoth') };
      for (const [m, all] of [[mine, true], [hers, false]] as const) {
        const find = () => host.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(m.id)}"] .group`);
        if (!await until(() => !!find())) throw new Error(`die Nachricht „${m.text}" steht nicht im Chat`);
        const at = find()!.getBoundingClientRect();
        find()!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: at.left + 5, clientY: at.top + 5 }));
        if (!await until(() => items().includes(words.me))) throw new Error(`das Menü von „${m.text}" ging nicht auf (${items().join(', ')})`);
        const seen = items();
        if (seen.includes(words.all) !== all || seen.includes(words.both)) throw new Error(`das Menü von „${m.text}" zeigt: ${seen.join(', ')}`);
        document.querySelector<HTMLElement>('[role="menuitem"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (!await until(() => items().length === 0)) throw new Error('das Menü ging nicht zu');
      }
    },
  };
}
