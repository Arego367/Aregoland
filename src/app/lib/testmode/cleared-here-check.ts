/**
 * 7260 (card 4 4.49, 4.89), run by `chat.cleared-here`: a made-up contact's chat
 * is cleared with „Nur lokal löschen", then an own device or the Nest hands the
 * messages back (given to the mirror's pot by hand). Ids are made up, the
 * contact's device does not exist, so nothing here can be delivered.
 */
import { deriveRoomId } from '@/app/auth/share';
import { loadIdentity } from '@/app/auth/identity';
import { getAccountRoster } from '@/app/lib/account-devices';
import { chatMirrorPot, mirrorRoomOf } from '@/app/lib/chat-mirror-sync';
import { clearChatHere, forgetClearedHere, pruneRemovedMessages } from '@/app/lib/chat-removals';
import { clearChatLocal, loadHistory, loadPendingMessages, receiptFromDeletion, saveHistory, savePendingMessage, type StoredMessage } from '@/app/lib/chats';
import { enqueueDeviceSyncOutbox, loadDeviceSyncOutbox, removeDeviceSyncOutbox } from '@/app/lib/device-sync-outbox';
import { exportTombstones } from '@/app/lib/device-sync-tombstones';
import { chatSending, dropSendingRecords } from '@/app/lib/sending-ledger';
import { buildFullState } from '@/app/lib/sync-engine';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

const POT = 'chat_message';

export interface ClearedHereRun {
  returned(): Promise<void>;
  later(): Promise<void>;
  untold(): Promise<void>;
  undelivered(): Promise<void>;
  waiting(): Promise<void>;
  done(): void;
}

export async function clearedHereRun(nonce: string): Promise<ClearedHereRun> {
  const me = loadIdentity()?.deviceId;
  if (!me) throw new Error('this device has no identity');
  const room = mirrorRoomOf(deriveRoomId(me, (await freshAccount()).id));
  const base = Date.now() - 60_000;
  const made: string[] = [];
  const message = (name: string, more: Partial<StoredMessage> = {}): StoredMessage => {
    const id = more.id ?? `testlauf-${nonce}-${name}`;
    made.push(id);
    return { id, text: `Testlauf ${name}`, sender: 'them', timestamp: '08:00', at: base, status: 'delivered', type: 'text', ...more };
  };
  const store = (...list: StoredMessage[]) => {
    if (!saveHistory(room, [...loadHistory(room), ...list], { mirror: false }).holds(list[list.length - 1].id)) throw new Error('the made-up chat was not stored');
  };
  /** As an own device or the Nest hands it over. */
  const arrives = (m: StoredMessage, live: boolean) => Promise.resolve(chatMirrorPot.applyUpsert({ roomId: room, message: m }, { live }));
  const stands = (m: StoredMessage) => loadHistory(room).some((x) => x.id === m.id);
  const notes = () => Object.keys(exportTombstones([POT])[POT] ?? {});
  const waitsFor = (m: StoredMessage) => loadDeviceSyncOutbox().filter(({ event }) => event.type === 'sync_change' && event.pot === POT && event.id === m.id);

  const began = base - 30_000;
  const old = [
    message('text'),
    message('mine', { sender: 'me', at: base + 1000 }),
    message('file', { type: 'file', mediaId: `testlauf-${nonce}-medium`, at: base + 2000 }),
    message('voice', { type: 'audio', mediaId: `testlauf-${nonce}-stimme`, at: base + 3000 }),
    { ...message('call', { id: `call-${began}-${nonce}`, type: 'call', text: '', callMediaType: 'audio', callDirection: 'incoming', callDurationSeconds: 5 }), at: undefined } as StoredMessage,
  ];

  return {
    async returned() {
      store(...old);
      clearChatHere(room);
      if (loadHistory(room).length) throw new Error('the cleared chat still has messages');
      for (const live of [false, true]) for (const m of old) await arrives(m, live);
      await arrives({ ...old[0], text: 'Testlauf neu', isEdited: true, editedAt: Date.now() + 1000 }, true);
      const back = old.filter(stands).map((m) => m.type);
      if (back.length) throw new Error(`came back from an own device: ${back.join(', ')}`);
      // A second copy of a message that stood here (mailbox, resend) ends as filed.
      if (!receiptFromDeletion(room, old[0].id)) throw new Error('a late copy of a cleared message would stand in the chat again');
    },
    async later() {
      const next = message('next', { at: Date.now() });
      await arrives(next, true);
      if (!stands(next)) throw new Error('a message after the clearing was turned away');
      const onItsWay = message('on-its-way', { at: base });
      if (receiptFromDeletion(room, onItsWay.id)) throw new Error('a message that was never here counts as cleared');
      // What the person asks the contact for stands, and a full state does not sweep it.
      store(old[0]);
      pruneRemovedMessages();
      if (!stands(old[0])) throw new Error('a history asked for after the clearing went again');
    },
    async untold() {
      // `mine` has no order and no sending record, as every older message: it counts as delivered.
      const told = notes().filter((n) => old.some((m) => n === m.id) || (n.startsWith('clear|') && n.includes(room)));
      if (told.length) throw new Error('the other own devices are told to delete the chat too');
    },
    async undelivered() {
      const open = message('open', { sender: 'me', at: Date.now(), status: 'pending' });
      store(open);
      if (!savePendingMessage(room, open.id, open.text)) throw new Error('the made-up order was not stored');
      clearChatHere(room);
      if (loadPendingMessages(room).some((m) => m.msgId === open.id)) throw new Error('the message still waits to be sent');
      const state = buildFullState((pot) => pot === POT);
      if (!state.tombstones?.[POT]?.[open.id]) throw new Error('the other own devices are not told that it was taken back');
      await arrives(open, true);
      if (stands(open)) throw new Error('the message came back from an own device');
    },
    async waiting() {
      const text = message('waits', { at: Date.now() });
      store(text);
      // Laid in the outbox as the mirror does, without waking another own device for it.
      const now = new Date().toISOString();
      enqueueDeviceSyncOutbox({ type: 'sync_change', pot: POT, op: 'upsert', id: text.id, item: { roomId: room, message: text }, updatedAt: now, ts: now }, crypto.randomUUID(), Date.now());
      if (!waitsFor(text).length) throw new Error('the message does not wait for the other own devices');
      clearChatHere(room);
      // With another own device the message is still owed to it; without one nobody may get it from here.
      const others = getAccountRoster().some((d) => d.deviceId !== me);
      if (!others && waitsFor(text).length) throw new Error('the next device to be linked gets the cleared message from here');
      if (others && !waitsFor(text).length) throw new Error('a message still owed to another own device went with the chat');
    },
    done() {
      for (const m of made) for (const { id } of waitsFor({ id: m } as StoredMessage)) removeDeviceSyncOutbox(id);
      clearChatLocal(room);
      forgetClearedHere(room);
      dropSendingRecords(made.map(chatSending));
    },
  };
}
