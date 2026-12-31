import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { dropLocal } from '@/app/lib/local-store';
import { createTemplate, deleteTemplate, instantiateTemplate, loadTemplatesForSpace, replaceTemplates, updateTemplate } from '@/app/lib/room-task-templates';
import { createAllowed, loadRoomTasks } from '@/app/lib/room-tasks';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import type { RoomTaskTemplate } from '@/app/types';

/**
 * 6791cx (card 6 6.34g): the task templates of a house. `keep` — a template is
 * kept with clean tasks, and only founder and admin make tasks from one;
 * `apply` — one task per entry, the day counted from the chosen one over the
 * end of a month, for the members of its role or those picked by hand, with
 * its points as they are; `change` — a changed template keeps the tasks made
 * from it, a deleted one is gone; `receive` — the list of another device
 * replaces the own one, a broken entry does no harm. A made-up house; nothing
 * leaves the device.
 */
const HOUSE = 'testlauf-haus-vorlagen';
const STORES = [`aregoland_room_tasks_${HOUSE}`, `aregoland_room_task_templates_${HOUSE}`];

export default scenarioOf({
  id: 'house.task-templates',
  texts: {
    title: 'Aufgaben-Vorlagen im Haus',
    steps: {
      keep: 'Eine Vorlage wird mit ihren Aufgaben gespeichert',
      apply: 'Anwenden macht aus jeder Zeile eine Aufgabe mit Tag, Personen und Punkten',
      change: 'Ändern und Löschen lässt die gemachten Aufgaben stehen',
      receive: 'Die Vorlagen eines anderen Geräts ersetzen die eigenen',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const [me, founder, helper, other] = ['ich', 'g', 'h', 'm'].map((x) => `${HOUSE}-${x}`);
    const clear = () => { STORES.forEach(dropLocal); dropMadeUpHouse(HOUSE); };
    /** In the made-up house, in one go: it is gone before anything else runs. */
    const inHouse = <T>(role: string, f: () => T): T => {
      clear();
      try {
        layMadeUpHouse({ id: HOUSE, me, role, founder, others: [{ deviceId: helper, role: 'helfer' }, other] });
        return f();
      } finally {
        clear();
      }
    };
    const make = () => createTemplate(HOUSE, {
      name: 'Testlauf Frühjahrsputz',
      createdBy: me,
      items: [
        { title: 'Fenster', description: '   ', relativeDueDays: 3, defaultAssigneeRole: 'helfer', defaultRewardPoints: 4 },
        { title: 'Keller', relativeDueDays: 0, defaultRewardPoints: 0 },
        { title: 'Garten', defaultRewardPoints: -2 },
      ],
    });
    const expect = (what: string, got: unknown, want: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} statt ${JSON.stringify(want)}`);
    };

    await ctx.step('keep', async () => inHouse('admin', () => {
      make();
      const [kept, ...more] = loadTemplatesForSpace(HOUSE);
      if (!kept || more.length > 0) throw new Error(`${more.length + (kept ? 1 : 0)} Vorlagen statt einer`);
      expect('die gespeicherten Aufgaben', kept.items, [
        { title: 'Fenster', relativeDueDays: 3, defaultAssigneeRole: 'helfer', defaultRewardPoints: 4 },
        { title: 'Keller', relativeDueDays: 0, defaultRewardPoints: 0 },
        { title: 'Garten' },
      ]);
      expect('Aufgaben machen dürfen Gründer und Mitglied', [founder, other].map((d) => createAllowed(HOUSE, d)), [true, false]);
    }));
    await ctx.step('apply', async () => inHouse('admin', () => {
      const { tasks, count } = instantiateTemplate(HOUSE, make().id, { anchorDate: '2027-02-26', assigneeOverrides: { 1: [other, other] }, createdBy: me });
      expect('Anzahl der Aufgaben', [count, loadRoomTasks(HOUSE).length], [3, 3]);
      expect('Titel, Tag, Personen, Punkte', tasks.map((t) => [t.title, t.dueDate ?? '-', t.assignedTo, t.rewardPoints ?? '-']), [
        ['Fenster', '2027-03-01', [helper], 4],
        ['Keller', '2027-02-26', [other], 0],
        ['Garten', '-', [], '-'],
      ]);
    }));
    await ctx.step('change', async () => inHouse('admin', () => {
      const { id } = make();
      instantiateTemplate(HOUSE, id, { anchorDate: '2027-02-26', createdBy: me });
      updateTemplate(HOUSE, id, { name: 'Testlauf Herbstputz', items: [{ title: 'Laub' }] });
      expect('die geänderte Vorlage', loadTemplatesForSpace(HOUSE).map((t) => [t.name, t.items.length]), [['Testlauf Herbstputz', 1]]);
      deleteTemplate(HOUSE, id);
      expect('Vorlagen nach dem Löschen', loadTemplatesForSpace(HOUSE).length, 0);
      expect('Aufgaben nach dem Löschen', loadRoomTasks(HOUSE).map((t) => t.title), ['Fenster', 'Keller', 'Garten']);
    }));
    await ctx.step('receive', async () => inHouse('member', () => {
      const { id } = make();
      const sent = { id: 'testlauf-fremd', spaceId: HOUSE, name: 'Testlauf Umzug', items: 'kaputt', createdAt: '2027-01-01T00:00:00.000Z', createdBy: founder };
      replaceTemplates(HOUSE, [sent as unknown as RoomTaskTemplate]);
      expect('die Vorlagen danach', loadTemplatesForSpace(HOUSE).map((t) => [t.id === id, t.name, t.items]), [[false, 'Testlauf Umzug', []]]);
    }));
  },
});
