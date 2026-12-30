import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay, askDay } from '@/app/lib/day-core';
import { REWARD_CONFIG_KEY } from '@/app/lib/task-rewards';
import { loadTaskPlaces, TASK_PLACES_KEY, type TaskPlaces } from '@/app/lib/task-places';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';

type AtOnce = { value: number; choices: number[] };
type Reward = { enabled: boolean; task: number; tasks: number[]; goal: number; bonus: number; goals: number[]; bonuses: number[] };

const CLOCK = { walls: {}, days: {}, parses: {}, provens: {} };

/**
 * 4477ahg (card 5 5.71, 5.60; card 0 0.1.119): the group „Aufgaben" of
 * Einstellungen › Alltag › Tagesansicht, the same core questions for the web
 * page and the Android page. `atOnce` — every choice is kept, another number
 * falls to 3, the groups' places stay; `enabled` — the switch leaves goal and
 * bonus as they are; `values` — points per task, goal and bonus each change alone; `stored` —
 * a value outside the choices stands among them in order. The core is asked
 * directly, so nothing goes to the other devices; both settings are put back.
 */
export default scenarioOf({
  id: 'calendar.day-tasks-settings',
  texts: {
    title: 'Einstellungen der Aufgaben in Alltag',
    steps: {
      atOnce: 'Aufgaben auf einmal ändern',
      enabled: 'Punkte sammeln aus und an',
      values: 'Punkte je Aufgabe, Wochenziel und Wochen-Bonus ändern',
      stored: 'Ein fremder Wert bleibt sichtbar',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const kept = [TASK_PLACES_KEY, REWARD_CONFIG_KEY].map((key) => [key, readLocal(key)] as const);
    const reward = () => askDay<{ ret: Reward }>('tasks', 'rwSettings', { clock: CLOCK }).ret;
    const set = (change: Partial<Pick<Reward, 'enabled' | 'task' | 'goal' | 'bonus'>>) => { actDay('tasks', 'rwSet', { set: change, clock: CLOCK }); return reward(); };
    try {
      await ctx.step('atOnce', async () => {
        const groups = JSON.stringify(loadTaskPlaces().groups);
        const { choices } = askDay<AtOnce>('layout', 'atOnce', {});
        if (choices.join() !== '2,3,4,5') throw new Error(`zur Wahl stehen ${choices.join(', ')}`);
        for (const [n, want] of [...choices.map((c) => [c, c]), [9, 3]]) {
          const stored = actDay<TaskPlaces | null>('layout', 'atOnce', { n });
          const { value } = askDay<AtOnce>('layout', 'atOnce', {});
          if (value !== want || stored?.alltagAtOnce !== want) throw new Error(`${n} gewählt, gelesen ${value} statt ${want}`);
        }
        if (JSON.stringify(loadTaskPlaces().groups) !== groups) throw new Error('die Plätze der Gruppen haben sich geändert');
      });
      await ctx.step('enabled', async () => {
        const before = reward();
        for (const on of [!before.enabled, before.enabled]) {
          const r = set({ enabled: on });
          if (r.enabled !== on) throw new Error(`Schalter auf ${on} gestellt, gelesen ${r.enabled}`);
          if (r.goal !== before.goal || r.bonus !== before.bonus) throw new Error(`der Schalter änderte ${before.goal}/${before.bonus} auf ${r.goal}/${r.bonus}`);
        }
      });
      await ctx.step('values', async () => {
        set({ goal: 6, bonus: 5 });
        const goal = set({ goal: 4 });
        if (goal.goal !== 4 || goal.bonus !== 5) throw new Error(`Wochenziel 4 gewählt, gelesen ${goal.goal}/${goal.bonus}`);
        const bonus = set({ bonus: 40 });
        if (bonus.goal !== 4 || bonus.bonus !== 40) throw new Error(`Wochen-Bonus 40 gewählt, gelesen ${bonus.goal}/${bonus.bonus}`);
        const task = set({ task: 3 });
        if (task.task !== 3 || task.goal !== 4 || task.bonus !== 40) throw new Error(`3 Punkte je Aufgabe gewählt, gelesen ${task.task}, ${task.goal}/${task.bonus}`);
        if (task.tasks.join() !== '1,2,3,5,10') throw new Error(`je Aufgabe stehen zur Wahl ${task.tasks.join()}`);
        if (bonus.goals.join() !== '4,5,6,7' || bonus.bonuses.join() !== '0,5,10,20,40') throw new Error(`zur Wahl stehen ${bonus.goals.join()} und ${bonus.bonuses.join()}`);
      });
      await ctx.step('stored', async () => {
        const r = set({ goal: 2, bonus: 15 });
        if (r.goals.join() !== '2,4,5,6,7' || r.bonuses.join() !== '0,5,10,15,20,40') throw new Error(`zur Wahl stehen ${r.goals.join()} und ${r.bonuses.join()}`);
      });
    } finally {
      for (const [key, text] of kept) {
        if (text === null) dropLocal(key);
        else writeLocal(key, text);
      }
    }
  },
});
