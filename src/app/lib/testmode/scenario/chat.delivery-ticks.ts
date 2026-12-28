import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { deliveryAsk } from '@/app/lib/core/delivery-core';
import { whenCards } from '@/app/lib/core/app-core';
import { sendingSignOf, deliveredCountOf } from '@/app/components/SendingSign';
import type { ChatSign } from '@/app/lib/sending-read';

/**
 * 6290 (card 0.1.68, 4.132, 0.89 „The chat sign"): the ticks behind the time of an own chat message,
 * over the core's fold with made-up devices and records — nothing is stored
 * or sent. `here`: parked, accepted nowhere → only the time. `sent`: a Nest
 * of the recipient holds it → one tick. `delivered`: the recipient's device
 * has it → two ticks; two devices of one person count once. `group`: 2 of 3
 * persons → two ticks with the count, all 3 → without, none but one held →
 * one tick. `undeliverable`: a day after sending accepted nowhere (in a group
 * for any member) → the clock and the word; held → not. `words`: the texts.
 */
export default scenarioOf({
  id: 'chat.delivery-ticks',
  texts: {
    title: 'Haken hinter der Uhrzeit',
    steps: {
      here: 'Nur auf diesem Gerät: nur die Uhrzeit',
      sent: 'Vom Nest angenommen: ein Haken',
      delivered: 'Auf einem Gerät angekommen: zwei Haken',
      group: 'Gruppe: zwei Haken mit „2 von 3“',
      undeliverable: 'Nach einem Tag nirgends angenommen: „Zurzeit nicht zustellbar“',
      words: 'Die Texte sind da',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const dev = (c: string) => c.repeat(64);
    const [A, A2, B, C] = [dev('a'), dev('b'), dev('c'), dev('d')];
    const now = Date.now();
    // A record parked for `parked`, reached by `reached`; the others' orders still wait in the text queue.
    const rec = (m: string, parked: string[], reached: string[] = []) => ({
      record: JSON.stringify({
        id: `chat:${m}`,
        parked: Object.fromEntries(parked.map((d) => [d, m])),
        reached: Object.fromEntries(reached.map((d) => [d, m])),
        updatedAt: new Date(now).toISOString(),
      }),
      text: parked.filter((d) => !reached.includes(d)).map((d) => ({ target: d, receipt: m })),
    });
    const ask = (m: string, sending: { record: string; text: Array<{ target: string; receipt: string }> }, opts: { held?: string[]; at?: number; same?: string[][] } = {}): ChatSign | null => {
      const r = deliveryAsk<{ signs: Array<[string, ChatSign]> }>({
        q: 'srState', kind: 'chat', msgs: [m], records: { [m]: sending.record }, text: sending.text, files: [],
        held: (opts.held ?? []).map((d) => [m, d]), sent: typeof opts.at === 'number' ? [[m, opts.at]] : [],
        same: opts.same ?? [], now,
      });
      return (r.signs ?? []).find(([id]) => id === m)?.[1] ?? null;
    };
    const want = (what: string, got: ChatSign | null, kind: string | null, count: string | null = null) => {
      const c = deliveredCountOf(got);
      const have = c ? `${c.n}/${c.total}` : null;
      if ((got?.kind ?? null) !== kind || have !== count) {
        throw new Error(`${what}: Zeichen ${got?.kind ?? 'keins'}${have ? ` ${have}` : ''}, erwartet ${kind ?? 'keins'}${count ? ` ${count}` : ''}`);
      }
    };
    await ctx.step('here', async () => {
      want('nur auf diesem Gerät', ask('t1', rec('t1', [A]), { at: now }), null);
      if (sendingSignOf('in-delivery', false, null) !== null) throw new Error('ohne Annahme steht ein Zeichen hinter der Uhrzeit');
      if (sendingSignOf('in-delivery', true, null) !== 'offline') throw new Error('ohne Netz fehlt das Zeichen „kein Netz"');
    });
    await ctx.step('sent', async () => {
      want('das Nest hält sie', ask('t2', rec('t2', [A]), { held: [A], at: now }), 'sent');
    });
    await ctx.step('delivered', async () => {
      want('das Gerät hat sie', ask('t3', rec('t3', [A], [A]), { held: [A] }), 'delivered');
      const same = [[A, A2], [A2, A]];
      want('ein Mensch mit zwei Geräten', ask('t4', rec('t4', [A, A2], [A2]), { same }), 'delivered');
      if (sendingSignOf('not-delivered', false, { kind: 'delivered', n: 1, total: 1 }) !== 'not-delivered') throw new Error('„nicht zugestellt" wird vom Haken verdeckt');
    });
    await ctx.step('group', async () => {
      want('2 von 3', ask('g1', rec('g1', [A, B, C], [A, B]), { at: now }), 'delivered', '2/3');
      want('3 von 3', ask('g2', rec('g2', [A, B, C], [A, B, C])), 'delivered');
      want('keiner hat sie, eins hält sie', ask('g3', rec('g3', [A, B, C]), { held: [B], at: now }), 'sent');
    });
    await ctx.step('undeliverable', async () => {
      const old = now - 25 * 60 * 60_000;
      want('nach einem Tag nirgends angenommen', ask('u1', rec('u1', [A]), { at: old }), 'undeliverable');
      want('nach einem Tag vom Nest gehalten', ask('u2', rec('u2', [A]), { held: [A], at: old }), 'sent');
      want('Gruppe, ein Mitglied nirgends', ask('u3', rec('u3', [A, B, C], [A, B]), { held: [], at: old }), 'undeliverable');
      want('noch kein Tag', ask('u4', rec('u4', [A]), { at: now - 23 * 60 * 60_000 }), null);
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.delivery.sent', 'chat.delivery.delivered', 'chat.delivery.undeliverable']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      for (const key of ['chat.delivery.deliveredCount', 'chat.delivery.countShort']) {
        const text = i18n.t(key, { n: 2, total: 3 });
        if (!text || text === key || !text.includes('2') || !text.includes('3')) throw new Error(`no text with the count for ${key}`);
      }
    });
  },
});
