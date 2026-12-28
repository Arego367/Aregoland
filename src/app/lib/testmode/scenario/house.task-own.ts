import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { localKeyReach } from '@/app/lib/local-store';
import { houseTaskFields, houseTaskOwn } from '@/app/components/house-task-split';
import type { TaskEditorPatch } from '@/app/components/TaskEditorModal';
import { loadRoomTaskOwn, setRoomTaskOwn } from '@/app/lib/room-tasks';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 4894u (card 0.1.119, P160): a house task's Liste, Zeitblock and „Wartet auf
 * …" are the viewer's own. Saving the editor splits them off: the house task
 * (what goes to the house and its members) gets none of them, they lie in
 * this device's map only (reach „stays: device"), and another member's device
 * — which reads its own map — shows none of mine.
 * 6525: in the standing Testhaus (card 6.73) — the own choices of one
 * „Prüf-…" task lie in the Testhaus' own map on this device and only that
 * entry is taken out at the end; nothing goes to the house. The other
 * device's map stays a made-up key: this device holds no map but its own.
 */
export default scenarioOf({
  id: 'house.task-own',
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.task-own', ['fields', 'own', 'other']);
    if (!th) return;
    const { ctx } = th;
    const nonce = newNonce();
    const H = th.sp.id;
    const other = `testlauf-${nonce}-anderes`;
    const T = `pruef-aufgabe-${nonce}`;
    const patch = {
      title: 'Prüf-Aufgabe: Müll rausbringen', listId: 'tm-liste', timeBlockId: 'tm-block',
      dependsOn: [{ sourceTaskId: 'tm-eigene' }], priority: 7, color: 'teal', visibleToAll: true,
    } as unknown as TaskEditorPatch;
    try {
      await ctx.step('fields', async () => {
        const fields = houseTaskFields(patch) as Record<string, unknown>;
        for (const k of ['listId', 'timeBlockId', 'dependsOn']) {
          if (k in fields) throw new Error(`the house task carries ${k}`);
        }
        if (fields.priority !== 7 || fields.color !== 'teal') throw new Error(`the house task lost its own fields: ${JSON.stringify(fields)}`);
      });
      await ctx.step('own', async () => {
        setRoomTaskOwn(H, T, houseTaskOwn(patch));
        const own = loadRoomTaskOwn(H)[T];
        if (own?.listId !== 'tm-liste' || own?.timeBlockId !== 'tm-block' || own?.dependsOn?.[0]?.sourceTaskId !== 'tm-eigene') throw new Error(`kept here: ${JSON.stringify(own)}`);
        const reach = localKeyReach(`aregoland_room_task_own_${H}`);
        if (!reach || !('stays' in reach) || reach.stays !== 'device') throw new Error(`the own choices would travel: ${JSON.stringify(reach)}`);
      });
      await ctx.step('other', async () => {
        if (loadRoomTaskOwn(other)[T]) throw new Error('another device shows my choices');
        setRoomTaskOwn(H, T, houseTaskOwn({ ...patch, listId: undefined, timeBlockId: undefined, dependsOn: null }));
        if (loadRoomTaskOwn(H)[T]) throw new Error('„Keine Liste" and no block kept the choices');
      });
    } finally {
      setRoomTaskOwn(H, T, {});
    }
  },
});
