import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { decideNotif } from '@/app/lib/notif-gate';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5561 (card 10 10.60, card 2 2.4.9): the notice „Dein Nest braucht deine
 * Aufmerksamkeit" as this device decides it — read only, nothing posted.
 * `decision`: a new un-hidden reason posts; the same again does not; a hidden
 * one closes; all gone closes and the announced set empties, so a returning
 * reason posts anew; a further new reason posts (replacing under the tag).
 * `tag`: one tag per Nest. `target`: the tap target names the Nest, reads back
 * the same through the target decoder, and lands on the Wolke; without a Nest
 * it is the Wolke. `switch`: the kind `nest` stands in this device's switches
 * (default on) and the gate answers for it. `words`: the title and the row stand.
 * 5562 (card 4 4.68, part 3): `target` also holds the wake kind `nest`'s coarse
 * target (the Wolke), `switch` the self-test's kind `nest` on its own switch,
 * `words` the closed-app line = the page's title, word for word.
 */
export default scenarioOf({
  id: 'connection.nest-notice',
  texts: {
    title: 'Meldung „Dein Nest braucht deine Aufmerksamkeit“',
    steps: {
      decision: 'Melden nur bei neuem, nicht ausgeblendetem Grund',
      tag: 'Eine Meldung je Nest',
      target: 'Antippen führt zur Nest-Seite',
      switch: 'Schalter „Nest“ steht und ist an',
      words: 'Texte der Meldung',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { nestNoticeDecision, nestNoticeTag } = await import('@/app/components/cloud/nest-notice');
    const { targetForNest, decodeNotificationTarget } = await import('@/app/lib/notification-tap');
    const { screenForTarget } = await import('@/app/lib/notification-start');
    const { loadNotifSettings, NOTIF_SETTINGS_DEFAULTS } = await import('@/app/lib/notif-settings');
    await ctx.step('decision', async () => {
      const first = nestNoticeDecision(['never:1.5'], [], []);
      if (!first.post || first.close || first.announced.join() !== 'never:1.5') throw new Error(`a new reason: ${JSON.stringify(first)}`);
      const again = nestNoticeDecision(['never:1.5'], [], first.announced);
      if (again.post || again.close) throw new Error(`the same reason again: ${JSON.stringify(again)}`);
      const hidden = nestNoticeDecision(['never:1.5'], ['never:1.5'], first.announced);
      if (hidden.post || !hidden.close) throw new Error(`a hidden reason: ${JSON.stringify(hidden)}`);
      const gone = nestNoticeDecision([], [], first.announced);
      if (gone.post || !gone.close || gone.announced.length) throw new Error(`reasons gone: ${JSON.stringify(gone)}`);
      const back = nestNoticeDecision(['never:1.5'], [], gone.announced);
      if (!back.post) throw new Error('a returning reason does not post anew');
      const more = nestNoticeDecision(['never:1.5', 'reboot'], [], first.announced);
      if (!more.post || more.announced.join() !== 'never:1.5,reboot') throw new Error(`a further reason: ${JSON.stringify(more)}`);
      const hiddenNew = nestNoticeDecision(['never:1.5', 'reboot'], ['never:1.5'], first.announced);
      if (!hiddenNew.post || hiddenNew.close) throw new Error('a new reason beside a hidden one does not post');
    });
    await ctx.step('tag', async () => {
      if (nestNoticeTag('n1') !== 'nest-attention-n1') throw new Error(`the tag is ${nestNoticeTag('n1')}`);
      if (nestNoticeTag('n1') === nestNoticeTag('n2')) throw new Error('two Nests share one tag');
    });
    await ctx.step('target', async () => {
      const t = targetForNest('dev-abc');
      if (JSON.stringify(t) !== '{"screen":"nest","nestId":"dev-abc"}') throw new Error(`the target is ${JSON.stringify(t)}`);
      const back = decodeNotificationTarget(JSON.stringify(t));
      if (JSON.stringify(back) !== JSON.stringify(t)) throw new Error(`read back as ${JSON.stringify(back)}`);
      const bare = decodeNotificationTarget({ screen: 'nest' });
      if (JSON.stringify(bare) !== '{"screen":"nest"}') throw new Error(`without a Nest: ${JSON.stringify(bare)}`);
      if (screenForTarget(t) !== 'cloud') throw new Error(`it lands on ${screenForTarget(t)}`);
      // 5562: the Nest's wake (kind `nest`) — the shell's coarse notice knows no Nest: the Wolke.
      const { targetForWakeupKind } = await import('@/app/lib/notification-target');
      const coarse = targetForWakeupKind('nest');
      if (JSON.stringify(coarse) !== '{"screen":"nest"}') throw new Error(`the wake kind nest leads to ${JSON.stringify(coarse)}`);
      if (screenForTarget(coarse!) !== 'cloud') throw new Error(`the wake kind nest lands on ${screenForTarget(coarse!)}`);
    });
    await ctx.step('switch', async () => {
      if (NOTIF_SETTINGS_DEFAULTS.nest !== true) throw new Error('the kind Nest is not on by default');
      if (typeof loadNotifSettings().nest !== 'boolean') throw new Error('the kind Nest is missing from this device\'s switches');
      const d = decideNotif('nest');
      if (typeof d.enabled !== 'boolean' || typeof d.show !== 'boolean') throw new Error('the gate does not answer for Nest');
      // 5562: the self-test can draw the kind `nest` on its own switch.
      const { TEST_NOTIFICATION_KINDS } = await import('@/app/lib/test-notification-kinds');
      const testKind = TEST_NOTIFICATION_KINDS.find((k) => k.kind === 'nest');
      if (!testKind || testKind.setting !== 'nest') throw new Error('the self-test does not know the kind nest');
    });
    await ctx.step('words', async () => {
      for (const key of ['cloud.nestPage.noticeTitle', 'settings.notifTypeNest']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      // 5562: the closed-app line of the wake kind `nest` is the page's own title, word for word.
      const { NOTIF_TEXT_TABLE } = await import('@/app/lib/notif-text-table');
      const line = NOTIF_TEXT_TABLE.wakeup_text_nest;
      if (line.i18n !== 'cloud.nestPage.noticeTitle') throw new Error(`the wake line reads ${line.i18n}`);
      if (i18n.t(line.i18n, { lng: 'de' }) !== line.de) throw new Error('the wake line\'s German differs from the page\'s');
    });
  },
});
