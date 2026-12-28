import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isMyChild, loadLinkedChildren } from '@/app/lib/guardian-children';
import { checkChildTasksCard, childTasksOf } from '@/app/lib/testmode/child-tasks-check';
import { childRoomTaskToCalendarEvent, parseRoomTaskChildEventId } from '@/app/lib/calendar-room-tasks-bridge';
import { memberHasDevice } from '@/app/lib/spaces-domain';
import { newNonce, partners } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 4477acb (card 6 6.34d): the parent's view of a child's house tasks, on the
 * standing Testhaus (card 6.73) with two of its real members, this device as
 * the parent. `listed` — the child's open tasks stand in its bundle, the
 * earlier due first; a done one, one of somebody else and one of a child
 * outside the house do not. `calendar` — the one with a due date is an all-day
 * entry that leads back to child, house and task. `card` — the section „Aufgaben
 * für …“ names both tasks with their state and offers one tap per task (into
 * the house) and no status button. `linked` — on elternteil the same with the
 * real family link to kind. The tasks lie in the house's list only while the
 * core reads it, in one go: nothing is sent, the list is put back.
 */
export default scenarioOf({
  id: 'house.child-tasks',
  texts: {
    title: 'Haus: Aufgaben des Kindes beim Elternteil',
    steps: {
      listed: 'Es stehen nur die offenen Aufgaben des Kindes aus dem gemeinsamen Haus',
      calendar: 'Die fällige Aufgabe steht ganztägig im Kalender und führt zu Kind und Haus',
      card: 'Die Karte zeigt die Aufgaben nur zum Lesen, ein Tippen führt ins Haus',
      linked: 'Mit der echten Verknüpfung sieht elternteil die Aufgaben von kind',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const steps = ['listed', 'calendar', 'card', 'linked'];
    const th = await testhausInput(outer, 'house.child-tasks', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const kindDevice = (await partners()).find((p) => p.role === 'kind')?.deviceId;
    const kind = (kindDevice && sp.members.find((m) => memberHasDevice(m, kindDevice))?.deviceId) || null;
    const childId = kind && kind !== th.me ? kind : th.member ?? th.founder;
    const child = { childId, displayName: 'Prüf-Kind' };
    const outside = { childId: `pruef-fremd-${newNonce()}`, displayName: 'Prüf-Fremd' };
    const bundle = await ctx.step('listed', async () => {
      const { ids, bundles } = childTasksOf(sp.id, th.me, childId, outside.childId, [child, outside]);
      if (bundles.some((b) => b.child.childId === outside.childId)) throw new Error('ein Kind, das nicht im Haus ist, bekommt eine Karte');
      const own = bundles.find((b) => b.child.childId === childId);
      const got = own?.items.filter((i) => i.task.id.startsWith(ids.run)).map((i) => i.task.title).join(', ') ?? 'nichts';
      if (got !== 'Prüf-Müll, Prüf-Rasen') throw new Error(`für das Kind stehen da: ${got} statt Prüf-Müll, Prüf-Rasen`);
      return { child, items: own!.items.filter((i) => i.task.id.startsWith(ids.run)) };
    });
    await ctx.step('calendar', async () => {
      const [due, undated] = bundle.items.map((i) => childRoomTaskToCalendarEvent({ ...i, child }));
      if (undated !== null) throw new Error('eine Aufgabe ohne Fälligkeit steht im Kalender');
      if (!due || due.duration !== 'allday' || due.date !== bundle.items[0].task.dueDate) throw new Error(`der Eintrag ist ${JSON.stringify(due)}`);
      const back = parseRoomTaskChildEventId(due.id);
      if (back?.childId !== childId || back.spaceId !== sp.id || back.taskId !== bundle.items[0].task.id) throw new Error(`der Eintrag führt zu ${JSON.stringify(back)}`);
    });
    await ctx.step('card', () => checkChildTasksCard(ctx.signal, bundle, sp.id));
    if (ctx.role !== 'elternteil') return ctx.skip('linked', 'only elternteil has a child in the Testhaus');
    if (!kind || !kindDevice || !isMyChild(kindDevice)) return ctx.skip('linked', 'kind is not linked in the Testhaus yet — house.child-care-times links it');
    await ctx.step('linked', async () => {
      const mine = loadLinkedChildren().find((c) => c.childId === kind);
      if (!mine) throw new Error('kind steht im Testhaus unter einem Gerät, das nicht in der Kinder-Liste dieses Geräts steht');
      const { ids, bundles } = childTasksOf(sp.id, th.me, kind, outside.childId);
      const got = bundles.find((b) => b.child.childId === kind)?.items.filter((i) => i.task.id.startsWith(ids.run)).length ?? 0;
      if (got !== 2) throw new Error(`mit der echten Verknüpfung stehen ${got} statt 2 Aufgaben für kind da`);
    });
  },
});
