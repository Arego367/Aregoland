import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTaskList, loadTaskLists, loadTasks, makeTask, removeTask, removeTaskList, saveTaskList, updateTaskList } from '@/app/lib/tasks';
import { whenCards } from '@/app/lib/core/app-core';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 4477ra (card 5 5.39, 5.46): the page „Neue Liste" / „Liste bearbeiten" and
 * „+ Eintrag" — what they write, on the web and in the native app. Makes its
 * own lists and entries and removes them.
 */
export default scenarioOf({
  id: 'calendar.list-page',
  texts: {
    title: 'Liste anlegen, umbenennen und löschen',
    steps: {
      make: 'Eine neue Liste steht mit ihrem Namen und ohne Einträge da',
      entry: 'Ein neuer Eintrag liegt offen in seiner Liste',
      change: 'Umbenennen ändert den Namen und lässt die Einträge stehen',
      locked: 'Eine fremde Liste wird nicht umbenannt',
      remove: 'Die gelöschte Liste ist weg, ihr Eintrag bleibt als eigene Aufgabe',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const ME = 'tm-list-me';
    const made: string[] = [];
    const lists: string[] = [];
    const list = (id: string) => loadTaskLists().find((l) => l.id === id);
    const page = (id: string | null, title: string) => saveTaskList(id, { title, members: [] }, { deviceId: ME, name: NO_NAME, own: [ME] });
    try {
      await ctx.step('make', async () => {
        lists.push(page(null, 'Testlauf: Liste').list?.id ?? '');
        if (list(lists[0])?.title !== 'Testlauf: Liste' || list(lists[0])?.items.length) throw new Error(`made as ${JSON.stringify(list(lists[0]))}`);
      });
      await ctx.step('entry', async () => {
        made.push(makeTask({ title: 'Testlauf: Eintrag', listId: lists[0] }).id);
        const items = list(lists[0])?.items ?? [];
        if (items.map((t) => t.id).join() !== made[0] || items[0].status !== 'open') throw new Error(`the list holds ${JSON.stringify(items.map((t) => t.title))}`);
      });
      await ctx.step('change', async () => {
        const before = list(lists[0])?.updatedAt ?? '';
        const next = page(lists[0], 'Testlauf: umbenannt').list;
        if (next?.title !== 'Testlauf: umbenannt' || list(lists[0])?.title !== next.title) throw new Error('the new name was not written');
        if (list(lists[0])?.items.length !== 1 || (list(lists[0])?.updatedAt ?? '') < before) throw new Error('renaming lost the entry or the newer time');
        if (page('tm-no-list', 'x').state !== 'gone') throw new Error('a list that is gone was written');
      });
      await ctx.step('locked', async () => {
        const theirs = addTaskList({ title: 'Testlauf: fremde Liste' }).id;
        lists.push(theirs);
        updateTaskList(theirs, { invitedBy: 'tm-list-other' } as Parameters<typeof updateTaskList>[1]);
        const answer = page(theirs, 'Testlauf: umgeschrieben').state;
        const title = list(theirs)?.title;
        updateTaskList(theirs, { invitedBy: undefined } as Parameters<typeof updateTaskList>[1]);
        if (answer !== 'locked' || title !== 'Testlauf: fremde Liste') throw new Error("somebody else's list was renamed");
      });
      await ctx.step('remove', async () => {
        removeTaskList(lists[0]);
        const entry = loadTasks().find((t) => t.id === made[0]);
        if (list(lists[0])) throw new Error('the list still stands');
        if (!entry || entry.listId) throw new Error('its entry did not stay as a task of its own');
      });
    } finally {
      for (const id of made) removeTask(id);
      for (const id of lists) if (list(id)) removeTaskList(id);
    }
  },
});
