import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isContentLockedFor } from '@/app/lib/tasks';
import { loadIdentity } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { alltagTasksAtOnce, comingFilterOf, filterComing, groupTaskPlace, setGroupComingFilter, houseTaskStage, loadTaskPlaces, setAlltagTasksAtOnce, setGroupTaskPlace, setHouseTaskStage, TASK_PLACES_EVENT, TASK_PLACES_KEY } from '@/app/lib/task-places';

/**
 * 4698 (card 0.1.119): where a person sees group and house tasks. A group or
 * house task reaches Alltag only by the stage set for it („Keine" by default ·
 * „Nur meine" · „Alle"); a group's card shows „Sichtbare Aufgaben in der
 * Gruppe" (2–5, default 3) and open ones only (4871 — an old „Erledigte auf
 * der Karte zeigen" is dropped on read); a done task's trash deletes for the
 * whole group only for its creator; the Alltag card has its own number. With a made-up group and house; the stored value is put back as it
 * was at the end (its pot would carry a change to the own devices).
 */
export default scenarioOf({
  id: 'calendar.task-places',
  timeoutMs: 10_000,
  async run(ctx) {
    const before = readLocal(TASK_PLACES_KEY);
    const G = 'tm-places-gruppe';
    const H = 'tm-places-haus';
    try {
      await ctx.step('defaults', async () => {
        const g = groupTaskPlace(G);
        if (g.stage !== 'none' || g.atOnce !== 3) throw new Error(`a new group starts at ${JSON.stringify(g)}`);
        if (houseTaskStage(H) !== 'none') throw new Error('a new house starts in Alltag');
      });
      await ctx.step('group', async () => {
        setGroupTaskPlace(G, { stage: 'mine' });
        setGroupTaskPlace(G, { atOnce: 5 });
        const g = groupTaskPlace(G);
        if (g.stage !== 'mine' || g.atOnce !== 5) throw new Error(`stored ${JSON.stringify(g)}`);
        // 4871: a value written by an older app with „showDone" loses it on read.
        writeLocal(TASK_PLACES_KEY, JSON.stringify({ groups: { [G]: { stage: 'mine', atOnce: 5, showDone: true } }, houses: {} }));
        if ('showDone' in (loadTaskPlaces().groups[G] ?? {})) throw new Error('an old „Erledigte auf der Karte zeigen" was kept');
        setGroupTaskPlace(G, { atOnce: 9 });
        if (groupTaskPlace(G).atOnce !== 3) throw new Error('a number outside 2–5 was kept');
        // 5310: the filter of „Kommend" — defaults, kept per group, any number ≥ 1 or „Alle".
        const f0 = comingFilterOf(loadTaskPlaces().groups[G]);
        if (f0.range !== 'all' || f0.who !== 'all' || f0.atOnce !== 3) throw new Error(`„Kommend" starts at ${JSON.stringify(f0)}`);
        setGroupComingFilter(G, { range: 'w1' });
        setGroupComingFilter(G, { who: 'mine' });
        setGroupComingFilter(G, { atOnce: 12 });
        const f1 = comingFilterOf(loadTaskPlaces().groups[G]);
        if (f1.range !== 'w1' || f1.who !== 'mine' || f1.atOnce !== 12) throw new Error(`„Kommend" stored ${JSON.stringify(f1)}`);
        if (setGroupComingFilter(G, { atOnce: 0 }) || comingFilterOf(loadTaskPlaces().groups[G]).atOnce !== 12) throw new Error('„Sichtbare Aufgaben" 0 was kept');
        setGroupComingFilter(G, { atOnce: 'all' });
        if (comingFilterOf(loadTaskPlaces().groups[G]).atOnce !== 'all') throw new Error('„Alle" was not kept');
        if (groupTaskPlace(G).stage !== 'mine') throw new Error('the „Kommend" filter changed the stage');
        // Zeitraum counts from today; a waiting one always stays; „Nur meine" drops the others'.
        const today = '2026-01-10';
        const rows = [
          { id: 'a', day: '2026-01-11', waiting: false, mine: true },
          { id: 'b', day: '2026-01-17', waiting: false, mine: false },
          { id: 'c', day: '2026-01-18', waiting: false, mine: true },
          { id: 'd', day: '2026-02-20', waiting: false, mine: true },
          { id: 'e', waiting: true, mine: true },
        ];
        const ids = (range: 'all' | 'w1' | 'w2' | 'm1', who: 'all' | 'mine') => filterComing(rows, { range, who, atOnce: 3 }, today).map((r) => r.id).join('');
        if (ids('all', 'all') !== 'abcde') throw new Error(`„Alles" let through ${ids('all', 'all')}`);
        if (ids('w1', 'all') !== 'abe') throw new Error(`„1 Woche" let through ${ids('w1', 'all')}`);
        if (ids('w2', 'all') !== 'abce') throw new Error(`„2 Wochen" let through ${ids('w2', 'all')}`);
        if (ids('m1', 'mine') !== 'ace') throw new Error(`„1 Monat", „Nur meine" let through ${ids('m1', 'mine')}`);
      });
      // 4871: a done group task's trash — who made it decides the question
      // („bei allen in der Gruppe" / „nur bei dir") and whether the pencil shows.
      await ctx.step('delete-who', async () => {
        const me = loadIdentity()?.deviceId ?? '';
        if (isContentLockedFor({}, me)) throw new Error('a task I made counts as somebody else\'s');
        if (me && isContentLockedFor({ invitedBy: me }, me)) throw new Error('a task sent by me counts as somebody else\'s');
        if (!isContentLockedFor({ invitedBy: 'tm-places-fremd' }, me)) throw new Error('a task from somebody else counts as mine (would delete it for all)');
      });
      await ctx.step('house', async () => {
        setHouseTaskStage(H, 'all');
        if (houseTaskStage(H) !== 'all') throw new Error('the house stage was not kept');
        if (groupTaskPlace(G).stage !== 'mine') throw new Error('the house stage changed the group');
      });
      await ctx.step('alltag', async () => {
        setAlltagTasksAtOnce(4);
        if (alltagTasksAtOnce() !== 4) throw new Error('the Alltag number was not kept');
        for (const key of ['kreis.areaGroupTasks', 'kreis.tasksInAlltag', 'kreis.stageMine', 'kreis.tasksAtOnce', 'day.ownTasksHeading', 'kreis.tasksVisibleInGroup', 'kreis.tasksShowInAlltag', 'kreis.tasksNoneOpen', 'kreis.tasksNoneDone', 'kreis.tasksDeleteDone', 'kreis.taskDeleteAsksOthers', 'kreis.tasksDeleteDoneAsks', 'kreis.taskDeleteForMe', 'kreis.tasksPageComing', 'kreis.tasksNoneComing', 'kreis.tasksFilterAria', 'kreis.tasksFilterRange', 'kreis.tasksRangeAll', 'kreis.tasksRangeWeek', 'kreis.tasksRangeTwoWeeks', 'kreis.tasksRangeMonth', 'kreis.tasksFilterWho', 'kreis.tasksFilterShow', 'kreis.tasksVisibleCount', 'kreis.tasksShowAll']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
      });
    } finally {
      if (before === null) dropLocal(TASK_PLACES_KEY);
      else writeLocal(TASK_PLACES_KEY, before);
      window.dispatchEvent(new Event(TASK_PLACES_EVENT));
    }
  },
});
