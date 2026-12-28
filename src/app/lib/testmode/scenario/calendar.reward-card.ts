import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { unmarkTaskDone } from '@/app/lib/tasks';
import { computeReward, REWARD_PRESETS, rewardActivityByDay, rewardSaid, settleRewardLedger } from '@/app/lib/task-rewards';
import type { Task } from '@/app/types';
import { CoreCard, onCardChange, whenCards } from '@/app/lib/core/app-core';

/**
 * 4477wy (card 5 5.64): the reward card of today, on web and native by the
 * same rules. `points` — only what I did myself counts, on the local day: a
 * sub-task and what others did on a shared task do not; `week` — the bonus of
 * a week whose goal is reached and the weeks in a row, which the running week
 * does not break; `settled` — a week that is over keeps its points and its
 * rule when a task goes or the setting changes; `said` — what stands under
 * the points in each case; `quiet` — an action on the tasks that writes
 * nothing tells no change, or a screen that settles while reading would read
 * for ever (4477yp). Made-up tasks only, nothing read or written.
 */
export default scenarioOf({
  id: 'calendar.reward-card',
  texts: {
    title: 'Belohnung: die Karte von heute',
    steps: {
      points: 'Nur was ich selbst erledigt habe, gibt Punkte',
      week: 'Wochen-Bonus und Wochen in Folge',
      settled: 'Vergangene Wochen behalten ihre Punkte',
      said: 'Unter den Punkten steht das Richtige',
      quiet: 'Ohne Änderung wird keine gemeldet',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const me = 'testlauf-punkte-ich';
    const today = '2026-03-12'; // a Thursday
    const scheme = { weeklyBonus: 5, weeklyGoalDays: 3 };
    const days = (...list: string[]) => Object.fromEntries(list.map((d) => [d, 1]));
    const met = days('2026-02-23', '2026-02-24', '2026-02-25', '2026-03-02', '2026-03-03', '2026-03-04');
    const running = { ...met, ...days('2026-03-09', '2026-03-10') };
    await ctx.step('points', async () => {
      const at = (day: number) => new Date(2026, 2, day, 23, 30).toISOString();
      const mine = (status: string) => [{ deviceId: 'testlauf-punkte-du', name: 'Testlauf', status: 'done' }, { deviceId: me, name: 'Testlauf', status }];
      const tasks = [
        { id: 'a', title: 'a', status: 'done', completedAt: at(9) },
        { id: 'b', title: 'b', status: 'done', completedAt: at(9), parentTaskId: 'a' },
        { id: 'c', title: 'c', status: 'open', completedAt: at(10), invitedMembers: mine('done') },
        { id: 'd', title: 'd', status: 'done', completedAt: at(10), invitedMembers: mine('open') },
        { id: 'e', title: 'e', status: 'open', recurrence: 'daily', completedDates: { '2026-03-10': 2 } },
        { id: 'f', title: 'f', status: 'open', recurrence: 'daily', completedDates: { '2026-03-11': 4 }, invitedMembers: mine('open') },
        { id: 'g', title: 'g', status: 'open' },
      ] as unknown as Task[];
      const got = rewardActivityByDay(tasks, me, new Set([me]));
      if (got['2026-03-09'] !== 1 || got['2026-03-10'] !== 3 || Object.keys(got).length !== 2) throw new Error(`erledigt je Tag: ${JSON.stringify(got)} statt 1 am 9. und 3 am 10.`);
    });
    await ctx.step('week', async () => {
      const s = computeReward(running, scheme, today);
      if (s.totalPoints !== 18 || s.weeksMet !== 2) throw new Error(`${s.totalPoints} Punkte, ${s.weeksMet} Wochen statt 18 (8 Aufgaben, 2 × 5 Bonus)`);
      if (s.weekStreak !== 2 || s.thisWeekActiveDays !== 2 || s.thisWeekMet) throw new Error(`die laufende Woche: ${JSON.stringify(s)}`);
      const done = computeReward({ ...running, [today]: 1 }, scheme, today);
      if (done.totalPoints !== 24 || done.weekStreak !== 3 || done.todayCount !== 1) throw new Error(`mit dem dritten Tag: ${JSON.stringify(done)} statt 24 Punkte und 3 Wochen in Folge`);
    });
    await ctx.step('settled', async () => {
      const ledger = settleRewardLedger(running, scheme, today, undefined);
      if (ledger?.weeks.length !== 2) throw new Error(`${ledger?.weeks.length ?? 0} Wochen festgeschrieben statt der zwei vergangenen`);
      if (settleRewardLedger(running, scheme, today, ledger) !== null) throw new Error('ein zweites Mal schreibt noch einmal');
      const later = computeReward(days('2026-03-09'), REWARD_PRESETS.push, today, ledger);
      if (later.totalPoints !== 17) throw new Error(`${later.totalPoints} Punkte statt 17: gelöschte Aufgaben oder eine neue Regel ändern vergangene Wochen`);
    });
    await ctx.step('said', async () => {
      const is = (what: string, activity: Record<string, number>, s: typeof scheme, want: string) => {
        const got = rewardSaid(computeReward(activity, s, today), s).map((x) => [x.say, ...('count' in x ? [x.count] : 'goal' in x ? [x.active, x.goal] : [])].join(' ')).join(', ');
        if (got !== want) throw new Error(`${what}: „${got}“ statt „${want}“`);
      };
      const none = { weeklyBonus: 0, weeklyGoalDays: 3 };
      is('noch nichts erledigt', {}, scheme, 'emptyHint');
      is('erste Woche', days('2026-03-09'), scheme, 'weekProgress 1 3');
      is('mit Wochen in Folge', running, scheme, 'weekProgress 2 3, streak 2');
      is('ohne Wochen-Bonus', { ...running, [today]: 2 }, none, 'todayCount 2');
      is('ohne Wochen-Bonus, heute nichts', running, none, '');
    });
    await ctx.step('quiet', async () => {
      // A real change may fall into one try, not into every one.
      let told = 0;
      for (let i = 0; i < 5; i++) {
        let heard = false;
        const stop = onCardChange(CoreCard.Day, () => { heard = true; });
        try {
          if (unmarkTaskDone('testlauf-punkte-keine')) throw new Error('eine Aufgabe, die es nicht gibt, wurde wieder geöffnet');
          await new Promise((r) => setTimeout(r, 0));
        } finally {
          stop();
        }
        if (heard) told += 1;
      }
      if (told === 5) throw new Error('eine Aktion ohne Änderung meldet jedes Mal eine Änderung: Alltag läse ohne Ende neu');
    });
  },
});
