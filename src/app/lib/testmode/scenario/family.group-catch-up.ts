import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { pickCatchUp } from '@/app/lib/group-catch-up';
import { groupEventKey } from '@/app/lib/group-event-pending';
import { addTaskList, loadTaskLists, removeTaskList, updateTaskList } from '@/app/lib/tasks';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 5192 (card 11, 11.69): a member who joins later gets what the group already
 * holds. The newcomer asks once (`catch_up`, one per group and line in the
 * timeline queue); each member answers with the items IT made for the whole
 * group — no audience, not deleted. Pure: made-up items and ids, nothing is
 * stored or sent.
 */
export default scenarioOf({
  id: 'family.group-catch-up',
  texts: {
    title: 'Neue Mitglieder bekommen, was in der Gruppe schon steht',
    steps: {
      whole: 'Was ich für die ganze Gruppe angelegt habe, geht an das neue Mitglied',
      assigned: 'Ein nur einigen zugewiesener Eintrag geht nicht mit',
      gone: 'Ein gelöschter Eintrag geht nicht mit',
      others: 'Einträge anderer Mitglieder schicken diese selbst',
      key: 'Die Frage des neuen Mitglieds hat ihren Platz in der Warteschlange',
      list: 'Eine Gruppen-Liste für alle nimmt ein neues Mitglied als Sehenden auf und ist danach wieder weg',
    },
  },
  timeoutMs: 5_000,
  async run(ctx) {
    const me = 'tm-cu-ich';
    const mine = (a: string) => a === me || a === 'tm-cu-ich-2';
    const items = [
      { id: 'all', author: me },
      { id: 'second', author: 'tm-cu-ich-2' },
      { id: 'chosen', author: me, audience: [me, 'tm-cu-bene'] },
      { id: 'gone', author: me, deleted: true },
      { id: 'theirs', author: 'tm-cu-bene' },
      { id: 'nobody', author: undefined as string | undefined },
    ];
    const picked = () => pickCatchUp(items, (i) => i.author, mine).map((i) => i.id);
    await ctx.step('whole', async () => {
      const got = picked();
      if (!got.includes('all') || !got.includes('second')) throw new Error(`ein Eintrag für die ganze Gruppe fehlt (${got.join(', ')})`);
    });
    await ctx.step('assigned', async () => {
      if (picked().includes('chosen')) throw new Error('ein zugewiesener Eintrag ginge an das neue Mitglied');
      if (!pickCatchUp([{ audience: [] as string[], a: me }], (i) => i.a, mine).length) throw new Error('eine leere Zielgruppe zählt nicht als ganze Gruppe');
    });
    await ctx.step('gone', async () => {
      if (picked().includes('gone')) throw new Error('ein gelöschter Eintrag ginge mit');
    });
    await ctx.step('others', async () => {
      const got = picked();
      if (got.includes('theirs') || got.includes('nobody')) throw new Error('ein Eintrag eines anderen Mitglieds ginge von hier aus');
    });
    await ctx.step('key', async () => {
      await whenCards();
      const key = groupEventKey({ _t: 'group_event', groupId: 'tm-cu-group', action: 'catch_up', senderDeviceId: me, ts: new Date(0).toISOString() } as never);
      if (key !== 'catch_up:tm-cu-group') throw new Error(`die Frage hat keinen eigenen Platz in der Warteschlange (${String(key)})`);
    });
    // 11.7 (5192e): a list of the group for everybody takes a later member as
    // viewer and stays the group's; a made-up group, only stored here, taken
    // out again at the end.
    await ctx.step('list', async () => {
      await whenCards();
      const group = `tm-cu-group-${newNonce()}`;
      // Made the way the app makes it (CalendarScreen `handleCreateList`):
      // the list with its title, then group and viewers as a change.
      const list = addTaskList({ title: 'Testlauf-Liste' });
      try {
        updateTaskList(list.id, { groupId: group, viewers: ['tm-cu-bene'] });
        updateTaskList(list.id, { viewers: ['tm-cu-bene', 'tm-cu-neu'] });
        const got = loadTaskLists().find((l) => l.id === list.id);
        if (!got) throw new Error('die Gruppen-Liste liegt nicht');
        if (got.groupId !== group) throw new Error('die Liste hat ihre Gruppe verloren');
        if (!(got.viewers ?? []).includes('tm-cu-neu')) throw new Error('das neue Mitglied steht nicht bei den Sehenden der Liste');
        const picked = pickCatchUp([{ author: me, audience: null as string[] | null }], (i) => i.author, mine);
        if (picked.length !== 1) throw new Error('eine Liste für alle ginge nicht an das neue Mitglied');
      } finally {
        // 5744: the made-up viewers go first. Deleting a list with viewers
        // sends them a real list revoke, and a made-up device never answers —
        // every round left two orders trying for eight days (~45 a day on
        // every test device).
        updateTaskList(list.id, { viewers: [] });
        removeTaskList(list.id);
      }
      if (loadTaskLists().some((l) => l.id === list.id)) throw new Error('die Testliste ist danach nicht weg');
    });
  },
});
