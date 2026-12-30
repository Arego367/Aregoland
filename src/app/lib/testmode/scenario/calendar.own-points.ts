import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { circleAct, circleAsk, circleRead } from '@/app/lib/core/circle-core';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { POINTS_KEYS, type PointsDone, type PointsEarned, type PointsPage } from '@/app/lib/points';
import { rewardEarned, settleRewardLedger, type RewardConfig } from '@/app/lib/task-rewards';
import { toDateStr } from '@/app/lib/calendar-grid';
import type { Task } from '@/app/types';

/**
 * 6791e (card 5 5.64, card 11 11.77): the points somebody collects for
 * themselves. `earn` — a finished task gives what is set per task, a
 * sub-task and an open one nothing, a reached week its bonus; `kept` — a week
 * that is over keeps what its tasks were worth when the setting changes;
 * `redeem` — a reward costs its price, stands in the history and cannot be
 * had with too few points left; `expire` — set to monthly, what is left goes
 * after the last day of the month and not before; `apart` — nothing of it is
 * handed to anybody else. Made-up tasks; the core is asked directly, so
 * nothing goes to the other devices, and the stores are put back.
 */
export default scenarioOf({
  id: 'calendar.own-points',
  texts: {
    title: 'Eigene Punkte: sammeln und einlösen',
    steps: {
      earn: 'Erledigte Aufgaben geben die eingestellten Punkte',
      kept: 'Vergangene Wochen behalten ihre Punkte',
      redeem: 'Eine Belohnung einlösen',
      expire: 'Nicht eingelöste Punkte verfallen am Monatsende',
      apart: 'Niemand sonst bekommt davon etwas',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const kept = POINTS_KEYS.map((key) => [key, readLocal(key)] as const);
    const me = 'testlauf-punkte-ich';
    const today = toDateStr(new Date());
    const act = (a: Record<string, unknown>) => circleAct<PointsDone>('points', { scope: 'own', me, ...a });
    const page = (earned: PointsEarned[], day = today) =>
      circleAsk<PointsPage>('points', { q: 'page', scope: 'own', me, members: [me], earned, today: day });
    const config = (taskPoints: number): RewardConfig => ({ enabled: true, preset: 'custom', scheme: { weeklyBonus: 5, weeklyGoalDays: 3, taskPoints } });
    const sum = (list: PointsEarned[]) => list.reduce((n, l) => n + l.points, 0);
    try {
      for (const key of POINTS_KEYS) dropLocal(key);
      await ctx.step('earn', async () => {
        const at = (day: number) => new Date(2026, 2, day, 12).toISOString();
        const tasks = [
          { id: 'a', title: 'Testlauf A', status: 'done', completedAt: at(2) },
          { id: 'b', title: 'Testlauf B', status: 'done', completedAt: at(3) },
          { id: 'c', title: 'Testlauf C', status: 'done', completedAt: at(4) },
          { id: 'd', title: 'Testlauf D', status: 'done', completedAt: at(4), parentTaskId: 'c' },
          { id: 'e', title: 'Testlauf E', status: 'open' },
        ] as unknown as Task[];
        const got = rewardEarned(tasks, me, '2026-03-12', config(3));
        if (sum(got) !== 14 || got.filter((l) => l.kind === 'task').length !== 3) throw new Error(`${JSON.stringify(got)} statt drei Aufgaben zu 3 Punkten und 5 Punkten Wochen-Bonus`);
        if (!got.some((l) => l.kind === 'week' && l.points === 5)) throw new Error('das erreichte Wochenziel steht nicht dabei');
      });
      await ctx.step('kept', async () => {
        const days = { '2026-03-02': 1, '2026-03-03': 1, '2026-03-04': 1 };
        const ledger = settleRewardLedger(days, config(3).scheme, '2026-03-12', undefined);
        if (!ledger) throw new Error('die vergangene Woche wurde nicht festgeschrieben');
        const got = rewardEarned([], me, '2026-03-12', { ...config(10), ledger });
        if (sum(got) !== 14) throw new Error(`${sum(got)} Punkte statt 14: gelöschte Aufgaben oder eine neue Einstellung ändern eine vergangene Woche`);
        if (got.find((l) => l.kind === 'older')?.count !== 3) throw new Error(`der Rest der Woche steht nicht als 3 Aufgaben da: ${JSON.stringify(got)}`);
      });
      const earned: PointsEarned[] = [{ day: today, points: 9, kind: 'task', note: 'Testlauf' }];
      await ctx.step('redeem', async () => {
        const saved = act({ op: 'reward', name: 'Testlauf Kino', price: 5 });
        if (!saved.ok) throw new Error(`die Belohnung wurde nicht angelegt: ${saved.why}`);
        const before = page(earned);
        if (before.points !== 9 || before.rewards.length !== 1 || before.rewards[0].missing !== 0) throw new Error(`vor dem Einlösen: ${JSON.stringify(before)}`);
        const reward = before.rewards[0].id;
        const first = act({ op: 'redeem', reward, earned, today });
        if (!first.ok) throw new Error(`das Einlösen ging nicht: ${first.why}`);
        const after = page(earned);
        if (after.points !== 4 || after.setAside !== 0) throw new Error(`nach dem Einlösen ${after.points} Punkte statt 4, vorgemerkt ${after.setAside}`);
        if (!after.lines.some((l) => l.kind === 'redeemed' && l.points === -5 && l.note === 'Testlauf Kino')) throw new Error('das Eingelöste steht nicht im Verlauf');
        if (after.rewards[0].missing !== 1) throw new Error(`es fehlen ${after.rewards[0].missing} Punkte statt 1`);
        const second = act({ op: 'redeem', reward, earned, today });
        if (second.ok || second.why !== 'missing') throw new Error('mit zu wenig Punkten ließ sich noch einmal einlösen');
      });
      await ctx.step('expire', async () => {
        const set = act({ op: 'settings', today, settings: { ...page(earned).settings, expire: 'month' } });
        if (!set.ok) throw new Error(`der Verfall ließ sich nicht einstellen: ${set.why}`);
        const now = new Date();
        const last = toDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0));
        const next = toDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 1));
        const on = page(earned, last);
        if (on.points !== 4 || on.expiresOn !== last) throw new Error(`am letzten Tag ${on.points} Punkte, Verfall am ${on.expiresOn} statt 4 und ${last}`);
        const gone = page(earned, next);
        if (gone.points !== 0 || !gone.lines.some((l) => l.kind === 'expired' && l.points === -4 && l.day === last)) throw new Error(`am Tag danach: ${JSON.stringify(gone)}`);
      });
      await ctx.step('apart', async () => {
        const mine = circleRead<{ id: string }[]>('points', { q: 'list', kind: 'redemption', scope: 'own' });
        if (mine.length !== 1) throw new Error(`${mine.length} Einlösungen liegen hier statt einer`);
        for (const [kind, id] of [['system', 'own'], ['redemption', mine[0].id]]) {
          if (circleAsk<(object | null)[]>('points', { q: 'outgoing', kind, id, to: ['testlauf-punkte-du'] })[0] !== null) throw new Error(`${kind} ginge an jemand anderen`);
        }
      });
    } finally {
      for (const [key, text] of kept) {
        if (text === null) dropLocal(key);
        else writeLocal(key, text);
      }
    }
  },
});
