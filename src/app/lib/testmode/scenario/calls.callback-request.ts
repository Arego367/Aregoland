import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { type StoredMessage } from '@/app/lib/chats';
import { openCallbacks, unansweredLastCallId } from '@/app/lib/callback-request';

/**
 * 5335 (card 4 4.139): a 1:1 call to someone not in my contacts asks first
 * (`ChatScreen` `initiateCall`). `stranger`: a made-up device id is no call
 * contact. `contact`: each of my contacts is one (none = nothing to check).
 * `family`: my guardian and my linked children are, even when not in the
 * contacts. `words`: the dialog has its title and text. Nothing is sent or
 * stored; the judgment reads my own data only.
 */
/**
 * 5335g (card 4 4.128): „Um Rückruf bitten" on this device's core (`callsmall`
 * via `callback-request.ts`), over made-up histories — nothing is stored or
 * sent. `open`: my request and theirs stand open. `closed`: the asker is
 * closed by an incoming or missed call after it, the asked one by an outgoing
 * call after it; a call of the wrong direction or one before the request
 * closes nothing. `no-answer`: an unanswered latest call offers the request,
 * an answered one or an older one does not. `words`: the dialog button, both
 * pills, „Zurücknehmen“ and „Zurückrufen“ have their texts.
 */
export default scenarioOf({
  id: 'calls.callback-request',
  texts: {
    title: '„Um Rückruf bitten“ offen und geschlossen',
    steps: {
      open: 'Meine und seine Bitte stehen offen',
      closed: 'Ein Rückruf schließt die Bitte, sonst nichts',
      'no-answer': '„Keine Antwort“ bietet die Bitte an',
      words: 'Texte der Bitte',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const req = (id: string, sender: 'me' | 'them') =>
      ({ id, text: 'Bitte um Rückruf', sender, timestamp: '', status: 'sent', type: 'text', callbackRequest: true }) as unknown as StoredMessage;
    const call = (id: string, dir: 'outgoing' | 'incoming' | 'missed', dur: number | null = null) =>
      ({ id, text: '', sender: dir === 'outgoing' ? 'me' : 'them', timestamp: '', status: 'sent', type: 'call', callDirection: dir, callDurationSeconds: dur }) as unknown as StoredMessage;
    await ctx.step('open', async () => {
      if (openCallbacks([req('m', 'me')]).mine?.id !== 'm') throw new Error('meine Bitte steht nicht offen');
      if (openCallbacks([req('t', 'them')]).theirs?.id !== 't') throw new Error('seine Bitte steht nicht offen');
    });
    await ctx.step('closed', async () => {
      if (openCallbacks([req('m', 'me'), call('c', 'incoming', 30)]).mine !== null) throw new Error('zurückgerufen, aber meine Bitte blieb offen');
      if (openCallbacks([req('m', 'me'), call('c', 'missed')]).mine !== null) throw new Error('verpasster Rückruf schloss meine Bitte nicht');
      if (openCallbacks([req('m', 'me'), call('c', 'outgoing')]).mine?.id !== 'm') throw new Error('mein eigener Anruf schloss meine Bitte');
      if (openCallbacks([req('t', 'them'), call('c', 'outgoing')]).theirs !== null) throw new Error('ich rief zurück, aber seine Bitte blieb offen');
      if (openCallbacks([req('t', 'them'), call('c', 'incoming')]).theirs?.id !== 't') throw new Error('sein eigener Anruf schloss seine Bitte');
      if (openCallbacks([call('c', 'incoming'), req('m', 'me')]).mine?.id !== 'm') throw new Error('ein Anruf VOR der Bitte schloss sie');
    });
    await ctx.step('no-answer', async () => {
      if (unansweredLastCallId([call('c1', 'outgoing')]) !== 'c1') throw new Error('„Keine Antwort“ bietet die Bitte nicht an');
      if (unansweredLastCallId([call('c1', 'outgoing'), call('c2', 'incoming', 12)]) !== null) throw new Error('ein älterer Anruf bietet die Bitte an');
      if (unansweredLastCallId([call('c1', 'outgoing', 40)]) !== null) throw new Error('ein angenommener Anruf bietet die Bitte an');
    });
    await ctx.step('words', async () => {
      for (const key of ['absence.callAskBack', 'absence.callbackMine', 'absence.callbackTheirs', 'absence.callbackWithdraw', 'absence.callbackCallBack']) {
        const text = i18n.t(key, { name: 'X' });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});
