import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { canSelfUnlockReachability } from '@/app/lib/child-lock';
import { loadUnknownCallPolicy, loadUnknownPolicy, readUnknownCallPolicySetting, readUnknownPolicySetting, shouldDropFromUnknown, shouldDropIncomingFrom, strangerCallsAllowed } from '@/app/lib/menschen-unknown';
import { loadPersistedChats, loadHistory } from '@/app/lib/chats';
import { deriveRoomId } from '@/app/auth/share';
import { getNestMailSink } from '@/app/lib/nest/nest-mail-sink';
import { dropLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { recordIssuedAcks, wasTurnedAway } from '@/app/lib/contact-delivery';

/**
 * 4936o (card 4.12): messages and calls from strangers are two rules. On this
 * device's own stored state: a calls rule never set carries the messages
 * value; a stranger's packet falls under the messages rule, a stranger's call
 * under the calls rule (and the self-unlock) — each gate follows its own rule
 * and not the other. No rule is set here: that would travel to the sister
 * devices. Nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.stranger-rules',
  texts: {
    title: 'Menschen: Nachrichten und Anrufe von Unbekannten',
    steps: {
      carry: 'Anruf-Regel übernimmt die alte Wahl',
      messages: 'Nachricht eines Fremden folgt der Nachrichten-Regel',
      calls: 'Anruf eines Fremden folgt der Anruf-Regel',
      again: 'Verworfene Nachricht kommt nicht später doch',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    // An id that is nobody's: 32 random bytes, no contact, no device of one.
    const stranger = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
    const messages = loadUnknownPolicy();
    const calls = loadUnknownCallPolicy();
    await ctx.step('carry', async () => {
      if (readUnknownCallPolicySetting() === null && readUnknownPolicySetting() !== null && calls !== messages) {
        throw new Error(`calls rule never set, but it reads ${calls} while the stored messages rule is ${messages}`);
      }
    });
    await ctx.step('messages', async () => {
      const dropped = shouldDropFromUnknown(stranger);
      if (dropped !== (messages === 'block')) throw new Error(`messages rule ${messages}, a stranger's packet ${dropped ? 'dropped' : 'let through'}`);
    });
    await ctx.step('calls', async () => {
      const want = canSelfUnlockReachability() && calls === 'allow';
      const allowed = strangerCallsAllowed();
      if (allowed !== want) throw new Error(`calls rule ${calls} (self-unlock ${canSelfUnlockReachability() ? 'on' : 'off'}), stranger calls ${allowed ? 'allowed' : 'refused'}; messages rule ${messages}`);
      const dropped = shouldDropIncomingFrom(stranger);
      if (dropped !== !want) throw new Error(`a stranger's call ${dropped ? 'dropped' : 'let through'} while stranger calls are ${want ? 'allowed' : 'refused'}`);
    });
    // 7097: the way a sealed copy from the relay mailbox takes. Strangers off: the
    // running app turns the message away and remembers it. Strangers allowed: the
    // memory of an earlier turning away is laid by hand, and the copy still stays out.
    await ctx.step('again', async () => {
      const me = loadIdentity()?.deviceId;
      const sink = getNestMailSink();
      if (!me || !sink) throw new Error('no identity or no running line on this device');
      const room = deriveRoomId(me, stranger);
      const id = `testlauf-${newNonce()}`;
      const copy = () => sink(room, 'untagged:message', JSON.stringify({ _t: 'msg', id, text: 'test: turned away', at: Date.now() }));
      const filed = () => loadHistory(room).length > 0 || loadPersistedChats().some((c) => c.id === stranger);
      try {
        if (messages === 'allow') recordIssuedAcks(room, [id], true);
        else if (!(await copy())) throw new Error('a message turned away was not taken off the mailbox');
        const until = Date.now() + 3_000;
        while (!wasTurnedAway(room, [id])) {
          if (Date.now() > until) throw new Error('the device does not remember the message it turned away');
          await new Promise((r) => setTimeout(r, 50));
        }
        if (wasTurnedAway(room, [`${id}-other`])) throw new Error('another message counts as turned away');
        if (!(await copy())) throw new Error('the second copy was not taken off the mailbox');
        if (filed()) throw new Error('a message turned away was filed when its second copy came');
      } finally {
        dropLocal(`aregoland_contact_acked_${room}`);
      }
    });
  },
});
