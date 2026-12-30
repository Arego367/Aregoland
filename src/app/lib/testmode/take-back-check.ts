/**
 * 7218 (card 4 4.89), run by `chat.take-back`: a message nobody has yet is
 * deleted „für mich" and goes nowhere any more. A made-up contact and a made-up
 * group of two, whose devices do not exist, so nothing here can be delivered;
 * the sealed copy lies on the real relay, in this device's own mailbox.
 */
import { deriveRoomId } from '@/app/auth/share';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { signData } from '@/app/auth/crypto';
import { deleteChatMessages, clearChatHere } from '@/app/lib/chat-removals';
import { addEditPending, loadEditPending } from '@/app/lib/chat-signals';
import { clearChatLocal, loadHistory, loadPendingFiles, loadPendingMessages, saveHistory, savePendingFile, savePendingMessage, removePendingMessages, removePendingFiles, type StoredMessage } from '@/app/lib/chats';
import { targetOfRoom } from '@/app/lib/delivery-queue';
import { getOwnSealingKey } from '@/app/lib/device-seal-key';
import { nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { withdrawKeyOf } from '@/app/lib/nest/nest-mail-withdraw';
import { depositRelayMail, relayBoxOf, relayParcelIdOf, RELAY_MAILBOX_URL } from '@/app/lib/relay-mailbox';
import { copiesOf, settleWithdrawals } from '@/app/lib/send-withdraw';
import { chatSending, dropSendingRecords, noteSendingReached, readSending } from '@/app/lib/sending-ledger';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';
import { TEST_PNG_B64 } from '@/app/lib/testmode/test-text';

export interface TakeBackRun {
  one(): Promise<void>;
  received(): Promise<void>;
  chat(): Promise<void>;
  relay(): Promise<void>;
  end(): Promise<void>;
}

export async function takeBackRun(nonce: string): Promise<TakeBackRun> {
  const me = loadIdentity();
  if (!me) throw new Error('this device has no identity');
  const [mia, ben] = (await Promise.all([freshAccount(), freshAccount()])).map((a) => deriveRoomId(me.deviceId, a.id));
  const group = `group-testlauf-${crypto.randomUUID()}`;
  const made: string[] = [];
  const message = (name: string, where: string): string => {
    const id = `testlauf-${nonce}-${name}`;
    made.push(id);
    const m: StoredMessage = { id, text: `Testlauf ${name}`, sender: 'me', timestamp: '08:00', at: Date.now(), status: 'pending', type: 'text' };
    if (!saveHistory(where, [...loadHistory(where), m], { mirror: false }).holds(id)) throw new Error('the made-up message was not stored');
    return id;
  };
  const park = (room: string, id: string, groupId?: string) => {
    if (!savePendingMessage(room, id, 'Testlauf', groupId)) throw new Error('the made-up order was not stored');
  };
  const waits = async (room: string, id: string) => loadPendingMessages(room).some((m) => m.msgId === id)
    || (await loadPendingFiles(room)).some((f) => f.msgId === id) || loadEditPending(room).some((e) => e.msgId === id);
  const reach = (room: string, id: string) => {
    removePendingMessages(room, [id]);
    noteSendingReached(chatSending(id), targetOfRoom(room)!, id);
  };

  return {
    async one() {
      const text = message('text', mia);
      park(mia, text);
      addEditPending(mia, text, 'Testlauf neu');
      const picture = message('bild', mia);
      if (!await savePendingFile(mia, { msgId: picture, fileData: TEST_PNG_B64, fileName: 'testlauf.png', fileMime: 'image/png' })) throw new Error('the made-up picture was not stored');
      if (!await waits(mia, text) || !await waits(mia, picture)) throw new Error('the messages do not wait before they are deleted');
      if (!deleteChatMessages(mia, [text, picture])) throw new Error('the messages still stand in the chat');
      if (await waits(mia, text)) throw new Error('the deleted text still waits to be sent');
      if (await waits(mia, picture)) throw new Error('the deleted picture still waits to be sent');
      if (readSending(chatSending(text))) throw new Error('the deleted text still counts as a sending');
      if (savePendingMessage(ben, text, 'Testlauf')) throw new Error('a send still under way parked the deleted text again');
    },
    async received() {
      const nobody = message('gruppe-keiner', group);
      const somebody = message('gruppe-einer', group);
      for (const room of [mia, ben]) for (const id of [nobody, somebody]) park(room, id, group);
      reach(mia, somebody);
      deleteChatMessages(group, [nobody, somebody]);
      if (await waits(mia, nobody) || await waits(ben, nobody)) throw new Error('a group message nobody has still waits to be sent');
      if (!await waits(ben, somebody)) throw new Error('a group message one member has no longer reaches the other');
      removePendingMessages(ben, [somebody]);
    },
    async chat() {
      const open = message('leeren', group);
      park(mia, open, group);
      park(ben, open, group);
      clearChatHere(group);
      if (await waits(mia, open) || await waits(ben, open)) throw new Error('a message of the cleared chat still waits to be sent');
    },
    async relay() {
      const seal = await getOwnSealingKey(me);
      if (!seal?.x || !seal?.y) throw new Error('this device has no sealing key');
      const id = message('relay', mia);
      park(mia, id);
      const mailId = `testlauf-${nonce}-relay`;
      const inner = JSON.stringify({ tag: 'testlauf:relay-mailbox', payload: mailId });
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inner))), (b) => b.toString(16).padStart(2, '0')).join('');
      const { kty, crv, x, y } = me.publicKeyJwk;
      const laid = await depositRelayMail({
        peerId: me.deviceId, peerJwk: seal, mailId, receipts: [id], msgIds: [id], secret: await withdrawKeyOf(inner),
        item: { id: mailId, from: me.deviceId, jwk: { kty, crv, x, y }, inner, sig: await signData(getSigningKey(me), nestMailSignedData(me.deviceId, me.deviceId, mailId, sha)), to: me.deviceId, kind: 'testlauf:relay-mailbox', at: new Date().toISOString() },
      });
      if (laid.result !== 'stored') throw new Error(`the relay answered ${laid.result}, not stored (${laid.why})`);
      const url = `${RELAY_MAILBOX_URL}/box/${await relayBoxOf(seal)}/${await relayParcelIdOf(mailId)}`;
      const there = async () => (await fetch(url, { method: 'HEAD', cache: 'no-store' })).status === 200;
      if (!await there()) throw new Error('the copy does not lie on the relay');
      // Deleted without a network: the withdrawal waits here and goes by itself later.
      const real = window.fetch;
      let refused = 0;
      const broken: typeof window.fetch = (input, init) => {
        if (init?.method === 'DELETE' && String(input).startsWith(url)) { refused++; return Promise.reject(new TypeError('test: no network')); }
        return real.call(window, input, init);
      };
      window.fetch = broken;
      try {
        deleteChatMessages(mia, [id]);
        for (const stop = Date.now() + 5_000; !refused && Date.now() < stop;) await new Promise((r) => setTimeout(r, 50));
        if (!refused) throw new Error('nothing tried to take the copy back');
      } finally {
        if (window.fetch === broken) window.fetch = real;
      }
      if (!copiesOf(id).length) throw new Error('a withdrawal without a network was forgotten');
      for (const stop = Date.now() + 20_000; copiesOf(id).length && Date.now() < stop;) {
        await settleWithdrawals();
        await new Promise((r) => setTimeout(r, 250));
      }
      if (await there()) throw new Error('the copy of the deleted message still lies on the relay');
      if (copiesOf(id).length) throw new Error('the withdrawn copy is still noted here');
    },
    async end() {
      for (const room of [mia, ben]) { removePendingMessages(room, made); await removePendingFiles(room, made); }
      for (const where of [mia, ben, group]) clearChatLocal(where);
      dropSendingRecords(made.map(chatSending));
    },
  };
}
