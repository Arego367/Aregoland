/**
 * 7137 (card 4 4.49), run by `chat.deleted-stays`: the chat mirror's receiving side
 * and its deletion notes on this device, over three made-up conversations with nonce
 * ids. What an own device or the Nest hands over is given to the pot by hand. The
 * notes it makes travel like any other and name made-up ids only; the
 * conversations are cleared at the end.
 */
import { deriveRoomId } from '@/app/auth/share';
import { loadIdentity } from '@/app/auth/identity';
import { chatMirrorPot, mirrorRoomOf } from '@/app/lib/chat-mirror-sync';
import { clearChatEverywhere, correctChatMessage, deleteChatMessages, pruneRemovedMessages } from '@/app/lib/chat-removals';
import { applyIncomingChatClear, applyIncomingDelete, applyIncomingEdit } from '@/app/lib/chat-signals-receive';
import { clearHistory, loadHistory, saveHistory, type StoredMessage } from '@/app/lib/chats';
import { exportTombstones } from '@/app/lib/device-sync-tombstones';
import { buildFullState } from '@/app/lib/sync-engine';

const POT = 'chat_message';

export interface DeletedStaysRun {
  corrected(): Promise<void>;
  deleted(): Promise<void>;
  early(): Promise<void>;
  cleared(): Promise<void>;
  foreign(): Promise<void>;
  done(): void;
}

export function deletedStaysRun(nonce: string): DeletedStaysRun {
  const me = loadIdentity()?.deviceId;
  if (!me) throw new Error('this device has no identity');
  const room = mirrorRoomOf(deriveRoomId(me, `testlauf-${nonce}-b`));
  const other = mirrorRoomOf(deriveRoomId(me, `testlauf-${nonce}-c`));
  const third = mirrorRoomOf(deriveRoomId(me, `testlauf-${nonce}-d`));
  const base = Date.now() - 60_000;
  const message = (name: string, sender: 'me' | 'them' = 'them', at = base): StoredMessage => ({
    id: `testlauf-${nonce}-${name}`, text: `Testlauf ${name}`, sender, timestamp: '08:00', at, status: 'delivered', type: 'text',
  });
  const store = (where: string, ...list: StoredMessage[]) => {
    if (!saveHistory(where, [...loadHistory(where), ...list], { mirror: false }).holds(list[list.length - 1].id)) throw new Error('the made-up conversation was not stored');
  };
  /** As an own device or the Nest hands it over. */
  const arrives = (m: StoredMessage, where = room) => Promise.resolve(chatMirrorPot.applyUpsert({ roomId: where, message: m }, { live: false }));
  const text = (m: StoredMessage, where = room) => loadHistory(where).find((x) => x.id === m.id)?.text ?? null;
  const notes = () => Object.keys(exportTombstones([POT])[POT] ?? {});
  /** What a new own device gets: the entry as it stands, or its deletion note. */
  const handed = (m: StoredMessage) => {
    const state = buildFullState((pot) => pot === POT);
    const item = (state.pots[POT] as { message: StoredMessage }[] | undefined)?.find((x) => x.message.id === m.id);
    return { text: item?.message.text ?? null, note: !!state.tombstones?.[POT]?.[m.id] };
  };

  return {
    async corrected() {
      const mine = message('corrected');
      store(room, mine);
      if (!applyIncomingEdit(room, mine.id, 'Testlauf neu').changed) throw new Error('the correction was not stored');
      if (handed(mine).text !== 'Testlauf neu') throw new Error(`a new own device gets ${JSON.stringify(handed(mine))}`);
      await arrives(mine);
      if (text(mine) !== 'Testlauf neu') throw new Error('the old text of an own device came back');
      const at = loadHistory(room).find((m) => m.id === mine.id)?.editedAt ?? 0;
      await arrives({ ...mine, text: 'Testlauf neuer', isEdited: true, editedAt: at + 1000 });
      if (text(mine) !== 'Testlauf neuer') throw new Error('a newer correction of an own device was not taken');
      await arrives({ ...mine, text: 'Testlauf alt', isEdited: true, editedAt: at });
      if (text(mine) !== 'Testlauf neuer') throw new Error('an older correction overwrote the newer one');
      clearHistory(room);
      // A new own device gets the corrected message last; it stands at its own moment.
      const newer = message('newer', 'them', base + 1000);
      await arrives(newer);
      await arrives({ ...mine, text: 'Testlauf neu', isEdited: true, editedAt: at });
      if (loadHistory(room).map((m) => m.id).join() !== `${mine.id},${newer.id}`) throw new Error('the corrected message stands below a newer one');
      clearHistory(room);
    },
    async deleted() {
      // The only message of its chat: the history goes with it.
      const only = message('deleted', 'me');
      store(room, only);
      if (!deleteChatMessages(room, [only.id]) || loadHistory(room).length) throw new Error('the only message of a chat still stands');
      if (handed(only).text !== null || !handed(only).note) throw new Error(`a new own device gets ${JSON.stringify(handed(only))}`);
      await arrives(only);
      await arrives({ ...only, text: 'Testlauf neu', isEdited: true, editedAt: Date.now() + 1000 });
      if (text(only) !== null) throw new Error('the deleted message came back from an own device');
      // And the other way round: an own device deleted it.
      const theirs = message('removed');
      store(room, theirs, message('stays'));
      if (!chatMirrorPot.applyRemove(theirs.id)) throw new Error('the deletion of an own device took nothing out');
      if (text(theirs) !== null || text(message('stays')) === null) throw new Error('the deletion of an own device took out the wrong message');
      clearHistory(room);
    },
    async early() {
      // The contact's deletion is here before the message; it names mine too.
      const late = message('late');
      const mine = message('mine', 'me');
      for (const m of [late, mine]) if (applyIncomingDelete(room, m.id).verdict.filed !== 'yes') throw new Error('a deletion of a missing message is not filed');
      await arrives(late);
      await arrives(mine);
      if (text(late) !== null) throw new Error('a message deleted before it came stands there');
      if (text(mine) === null) throw new Error('the contact deleted a message of mine by its id');
      clearHistory(room);
    },
    async cleared() {
      const seen = message('seen');
      const lost = message('lost', 'them', base - 1000);
      const next = message('next', 'them', base + 1000);
      store(room, seen);
      clearChatEverywhere(room);
      if (loadHistory(room).length) throw new Error('the deleted chat still has messages');
      for (const m of [seen, lost, next]) await arrives(m);
      if (text(seen) !== null || text(lost) !== null) throw new Error('a message of the deleted chat came back');
      if (text(next) === null) throw new Error('a message after the deletion was turned away');
      clearHistory(room);
      // The contact's deletion is taken late: the message after it is here already. A chat of
      // its own: the deletion above was made just now and covers earlier calls.
      const old = message('old', 'me', base + 2000);
      const after = message('after', 'them', base + 3000);
      store(third, old, after);
      // Two calls before it (each side has its own line, so by time) and one that ended after it.
      const deletedAt = base + 10_000;
      const call = (name: string, began: number, seconds: number | null): StoredMessage => ({
        id: `call-${began}-${name}`, text: '', sender: 'them', timestamp: '08:00', status: 'sent', type: 'call',
        callMediaType: 'audio', callDirection: seconds === null ? 'missed' : 'incoming', callDurationSeconds: seconds,
      });
      const missed = call('missed', base + 1000, null);
      const ended = call('ended', base + 4000, 2);
      const running = call('running', base + 5000, 20);
      store(third, missed, ended, running);
      const out = applyIncomingChatClear(third, { upTo: base + 2000, last: old.id, at: deletedAt });
      if (text(missed, third) !== null || text(ended, third) !== null) throw new Error('a call before the deletion still stands');
      if (text(running, third) === null) throw new Error('a call after the deletion went with it');
      if (!notes().some((n) => n.startsWith('clear|') && n.endsWith(`|${base + 2000}|${deletedAt}`))) throw new Error('the own devices are not told of the deletion');
      // The next full state sweeps by the notes again: the newer lines stay.
      pruneRemovedMessages();
      if (text(running, third) === null || text(after, third) === null) throw new Error('a later sweep took what came after the deletion');
      if (out.verdict.filed !== 'yes' || text(old, third) !== null) throw new Error('the contact deleted the chat and the message still stands');
      if (text(after, third) === null || notes().includes(after.id)) throw new Error('a message after the deletion went with it');
      await arrives(old, third);
      if (text(old, third) !== null) throw new Error('a message the contact deleted came back');
      // A moment in the future deletes nothing that is still to come.
      applyIncomingChatClear(third, { upTo: Date.now() + 86_400_000, at: Date.now() + 86_400_000 });
      const later = message('later', 'them', Date.now() + 1000);
      await arrives(later, third);
      if (text(later, third) === null) throw new Error('the contact deleted a message ahead of time');
      clearHistory(third);
    },
    async foreign() {
      // One id in two conversations: deleting it in one leaves the other, here and on the own devices.
      const twin = message('twin');
      store(room, twin);
      store(other, twin);
      if (!deleteChatMessages(room, [twin.id]) || text(twin) !== null) throw new Error('the message was not deleted');
      if (text(twin, other) === null) throw new Error('the same id in another chat went too');
      if (notes().includes(twin.id)) throw new Error('the own devices are told to delete it in the other chat');
      if (correctChatMessage(other, twin.id, 'Testlauf neu')?.text !== 'Testlauf neu') throw new Error('the other chat takes no correction');
    },
    done() {
      clearHistory(room);
      clearHistory(other);
      clearHistory(third);
    },
  };
}
