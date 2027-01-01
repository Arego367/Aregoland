import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { button, lookFor, SCREEN } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { trailAfterMove, trailBack, trailWithout, type TrailStop } from '@/app/lib/screen-trail';
import i18n from '@/i18n/i18n';

/**
 * 4477apj (cards 4.23, 0.91): a person removed or blocked out of their own
 * chat takes the chat along. The chat opens a contact page of its own, which
 * offered no removing and left the chat of a blocked person open; and back
 * from Menschen could open that chat again.
 *  - `page`: the page opened by the chat's head offers removing, blocking and
 *    reporting;
 *  - `remove`: removing there, asked twice, is handed to the app for exactly
 *    this person, and the page closes;
 *  - `trail`: with the chat off the way back, no back leads into it, wherever
 *    it was opened from.
 * A made-up person drawn by the real chat screen, off the page: nobody is
 * removed or blocked, nothing is stored or sent. Blocking itself is not
 * pressed here — it would write the real block list; that is P676's.
 */
export default scenarioOf({
  id: 'connection.contact-gone',
  texts: {
    title: 'Entfernter Kontakt nimmt seinen Chat mit',
    steps: {
      page: 'Kontaktseite aus dem Chat bietet Löschen, Blockieren und Melden',
      remove: 'Löschen dort fragt zweimal nach und meldet genau diese Person',
      trail: 'Zurück führt danach nicht wieder in den Chat',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    await whenCards();
    const { default: ChatScreen } = await import('@/app/components/ChatScreen');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    const until = lookFor(ctx.signal);
    const who = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const removed: string[] = [];
    const noop = () => {};
    const no = async () => false as const;
    await withoutCalls(ctx.signal, async () => {
      const { host, root, done } = probeRoot(ctx.signal, SCREEN);
      const page = () => host.querySelector<HTMLElement>('[data-contact-page]') ?? document.querySelector<HTMLElement>('[data-contact-page]');
      const tap = async (words: string) => {
        const b = await until(`kein Knopf „${words}“ auf der Kontaktseite`, () => { const p = page(); return p && button(p, words); });
        flushSync(() => b.click());
      };
      try {
        await ctx.step('page', async () => {
          flushSync(() => root.render(createElement(ChatScreen, {
            chatId: who, chatName: 'Testlauf Kontakt', chatAvatar: '', isGroup: false, roomId: `testlauf-${who}`, onBack: noop,
            onDeleteContact: (id: string) => { removed.push(id); }, onBlockContact: noop,
            p2pStatus: 'disconnected', p2pError: null,
            sendP2PMessage: no, sendP2PFile: no, sendP2PEdit: no, sendP2PDelete: no, sendP2PChatClear: no,
            registerMessageHandler: noop, unregisterMessageHandler: noop, registerStatusHandler: noop, unregisterStatusHandler: noop,
            registerEditHandler: noop, unregisterEditHandler: noop, registerDeleteHandler: noop, unregisterDeleteHandler: noop,
            registerClearHandler: noop, unregisterClearHandler: noop,
            sendCallSignal: no, connectCallRoom: noop, registerCallSignalHandler: noop, unregisterCallSignalHandler: noop, setActiveCallRooms: noop,
            onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
          })));
          const head = await until('der Kopf des Chats öffnet keine Kontaktseite', () => button(host, i18n.t('chat.openContactDetail')));
          flushSync(() => head.click());
          const at = await until('die Kontaktseite geht nicht auf', page);
          for (const words of [i18n.t('common.delete'), i18n.t('people.blockContact'), i18n.t('contactDetail.report')]) {
            if (!button(at, words)) throw new Error(`auf der Kontaktseite aus dem Chat fehlt „${words}“`);
          }
        });
        await ctx.step('remove', async () => {
          await tap(i18n.t('common.delete'));
          await tap(i18n.t('common.delete'));
          if (removed.length) throw new Error('der Kontakt ging schon nach der ersten Nachfrage weg');
          await tap(i18n.t('common.confirmYesDelete'));
          if (removed.length !== 1 || removed[0] !== who) throw new Error(`gemeldet wurden ${removed.length} Personen statt genau dieser`);
          await until('die Kontaktseite bleibt nach dem Löschen stehen', () => !page());
        });
      } finally {
        done();
      }
      await ctx.step('trail', async () => {
        type S = 'dashboard' | 'menschen' | 'kreis' | 'settings' | 'chatConversation';
        // Opened from Menschen, from the circle, by a notice, and with the chat walked twice.
        for (const way of [['menschen', 'chatConversation'], ['kreis', 'chatConversation'], ['chatConversation'], ['menschen', 'chatConversation', 'settings', 'chatConversation']] as S[][]) {
          let trail: TrailStop<S>[] = [];
          for (const screen of way) trail = trailAfterMove(trail, screen, 'dashboard');
          trail = trailAfterMove(trailWithout(trail, 'chatConversation'), 'menschen', 'dashboard');
          let at: S = 'menschen';
          for (let i = 0; at !== 'dashboard'; i++) {
            if (i > way.length) throw new Error(`von „${way.join(' › ')}“ kommt Zurück nicht bei der Startseite an`);
            const back: { stop: TrailStop<S>; trail: TrailStop<S>[] } = trailBack(trail, at, 'dashboard', () => true);
            at = back.stop.screen;
            if (at === 'chatConversation') throw new Error(`von „${way.join(' › ')}“ führt Zurück wieder in den Chat`);
            trail = trailAfterMove(back.trail, at, 'dashboard');
          }
        }
      });
    });
  },
});
