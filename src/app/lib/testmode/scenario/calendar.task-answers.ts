import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, addTaskList, answerTask, askInTaskSession, loadTasks, removeTask, removeTaskList, updateTask, updateTaskList, waitingReports } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { NO_NAME } from '@/app/lib/shareable-name';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4477uq (card 5 5.37, 5.41, 5.49, 5.60): a person's own tap on a shared task,
 * on the web and in the native app one rule of the core — what it stores and
 * who has to hear of it. Made-up people; the packets are read, not sent, and
 * at the end nothing is left.
 */
export default scenarioOf({
  id: 'calendar.task-answers',
  texts: {
    title: 'Geteilte Aufgaben: meine Antwort',
    steps: {
      tick: 'Mein Haken gilt nur für mich und geht an die anderen',
      day: 'Bei einer Serie gilt der Haken nur für den Tag',
      putOff: 'Verschoben ist mein Teil, „Muss bis“ verschiebt der Ersteller für alle',
      callOff: 'Abgesagt und zurückgeholt gilt für alle',
      entry: 'Der Haken in einer geteilten Liste geht auch an ihre Mitglieder',
      refused: 'Wer nur zusieht oder bestätigen lässt, hakt nichts direkt ab',
      report: 'Was der Ersteller bestätigt, wird gemeldet und lässt sich zurückziehen',
      decide: 'Der Ersteller bestätigt oder lehnt ab, einmal und nur er',
      turn: 'Bei „Abwechselnd“ zählt der Haken des Erstellers für den, der dran ist',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const ME = 'tm-answer-me';
    const P = 'tm-answer-partner';
    const Q = 'tm-answer-third';
    const DAY = '2026-11-04';
    const T0 = '2026-11-01T08:00:00.000Z';
    const made: string[] = [];
    let listId = '';
    const people = (...ids: string[]) => ids.map((deviceId) => ({ deviceId, name: NO_NAME, status: 'open' as const, updatedAt: T0 }));
    const make = (title: string, more: Partial<Task>): string => {
      const id = addTask({ title: `Testlauf: ${title}`, ...more } as Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>).id;
      made.push(id);
      return id;
    };
    const stored = (id: string) => loadTasks().find((x) => x.id === id);
    const member = (id: string, dev: string) => stored(id)?.invitedMembers?.find((m) => m.deviceId === dev);
    const answer = (what: Parameters<typeof answerTask>[0], id: string, until?: string) => answerTask(what, id, { deviceId: ME, name: NO_NAME, own: [ME] }, until);
    const goes = (said: ReturnType<typeof answerTask>) => said.send.map((p) => `${p.way}:${[...p.to].sort().join('+')}`).join();
    try {
      await ctx.step('tick', async () => {
        const id = make('geteilt', { invitedBy: P, invitedMembers: people(P, ME, Q) });
        const said = answer('tick', id);
        const packet = said.send[0];
        if (said.state !== 'done' || member(id, ME)?.status !== 'done' || member(id, P)?.status !== 'open') throw new Error(`my tick leaves ${JSON.stringify(stored(id)?.invitedMembers)}`);
        if (goes(said) !== `status:${[P, Q].sort().join('+')}`) throw new Error(`it goes to ${goes(said)}`);
        if (packet.way !== 'status' || packet.msg.status !== 'done' || packet.msg.updatedAt !== member(id, ME)?.updatedAt) throw new Error(`the packet says ${JSON.stringify(packet)}`);
        if (answer('reopen', id).state !== 'open' || member(id, ME)?.status !== 'open') throw new Error('it does not open again');
      });
      await ctx.step('day', async () => {
        const id = make('Serie', { dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', invitedBy: P, invitedMembers: people(P, ME) });
        const packet = answer('tick', `${id}@${DAY}`).send[0];
        if (packet?.way !== 'status' || packet.msg.date !== DAY || packet.msg.taskId !== id) throw new Error(`the packet of a day says ${JSON.stringify(packet)}`);
        if (member(id, ME)?.occurrences?.[DAY]?.status !== 'done' || member(id, ME)?.status !== 'open') throw new Error('the tick of one day is not the day\'s alone');
      });
      await ctx.step('putOff', async () => {
        const id = make('später', { dueDate: DAY, invitedBy: P, invitedMembers: people(P, ME) });
        const packet = answer('putOff', id, '2026-11-07').send[0];
        if (packet?.way !== 'status' || packet.msg.status !== 'snoozed' || packet.msg.snoozedUntil !== '2026-11-07' || member(id, ME)?.status !== 'snoozed') throw new Error(`put off as ${JSON.stringify(packet)}`);
        const must = make('Muss bis', { dueDate: DAY, dueTime: '17:00', invitedBy: ME, invitedMembers: people(ME, P) });
        const said = answer('putOff', must, '2026-11-07');
        if (said.state !== 'moved' || stored(must)?.dueDate !== '2026-11-07' || goes(said) !== `invite:${P}`) throw new Error(`its creator moves „Muss bis" as ${said.state}, ${goes(said)}`);
      });
      await ctx.step('callOff', async () => {
        const id = make('Absage', { invitedBy: P, invitedMembers: people(P, ME) });
        const off = answer('callOff', id).send[0];
        if (off?.way !== 'status' || off.msg.cancel !== 'set' || off.msg.status !== 'open' || !stored(id)?.cancelledAt) throw new Error(`the call-off says ${JSON.stringify(off)}`);
        // The lift has to be the later one.
        await new Promise((r) => setTimeout(r, 5));
        const back = answer('reopen', id).send[0];
        if (back?.way !== 'status' || back.msg.cancel !== 'lift' || stored(id)?.cancelledAt) throw new Error(`the way back says ${JSON.stringify(back)}`);
      });
      await ctx.step('entry', async () => {
        // A list gets its members after it is made, never with it.
        listId = addTaskList({ title: 'Testlauf: geteilte Liste' }).id;
        updateTaskList(listId, { invitedBy: P, invitedMembers: people(P, ME, Q) } as unknown as Parameters<typeof updateTaskList>[1]);
        const id = make('Eintrag', { listId, invitedBy: P, invitedMembers: people(P, ME) });
        const said = answer('tick', id);
        if (goes(said) !== `status:${P},itemStatus:${[P, Q].sort().join('+')}`) throw new Error(`an entry's tick goes to ${goes(said)}`);
      });
      await ctx.step('refused', async () => {
        const watched = make('nur ansehen', { viewer: true, invitedBy: P, invitedMembers: people(P) });
        const set = make('nur gestellt', { invitedBy: ME, invitedMembers: people(P) });
        const report = make('bestätigen', { requiresApproval: true, invitedBy: P, invitedMembers: people(P, ME) });
        const said = [answer('tick', watched), answer('callOff', watched), answer('tick', set), answer('tick', report), answer('tick', 'tm-nobody')];
        const states = said.map((s) => s.state).join();
        if (states !== 'viewer,viewer,nothing,report,gone' || said.some((s) => s.send.length)) throw new Error(`they answer ${states}`);
        if (member(set, ME) || member(report, ME)?.status !== 'open' || stored(watched)?.cancelledAt) throw new Error('a refused tap wrote something');
      });
      // 4477rc (5.60): what the creator confirms is reported, with a photo or without, and can be taken back.
      await ctx.step('report', async () => {
        const PROOF = { attachmentId: `att-${newNonce()}`, mime: 'image/jpeg' };
        const loose = () => askInTaskSession<string[]>('tasks', 'loosePhotos', { ids: [PROOF.attachmentId] }).length;
        const report = (id: string, photo?: typeof PROOF) => answerTask('report', id, { deviceId: ME, name: NO_NAME, own: [ME] }, undefined, photo);
        const id = make('melden', { requiresApproval: true, invitedBy: P, invitedMembers: people(P, ME, Q) });
        const said = report(id, PROOF);
        const packet = said.send[0];
        if (said.state !== 'reported' || goes(said) !== `report:${[P, Q].sort().join('+')}`) throw new Error(`the report is ${said.state} and goes to ${goes(said)}`);
        if (packet.way !== 'report' || packet.msg.taskId !== id || packet.msg.attachmentId !== PROOF.attachmentId || packet.msg.updatedAt !== packet.msg.reportedAt || packet.msg.date) throw new Error(`the report says ${JSON.stringify(packet)}`);
        if (member(id, ME)?.status !== 'open' || member(id, ME)?.pendingApproval?.attachmentId !== PROOF.attachmentId) throw new Error(`it waits as ${JSON.stringify(member(id, ME))}`);
        if (loose() !== 0) throw new Error('the photo of a waiting report would be deleted');
        // The way back has to be the later one.
        await new Promise((r) => setTimeout(r, 5));
        const back = answer('tick', id);
        if (back.state !== 'open' || member(id, ME)?.pendingApproval || !goes(back).startsWith('status:')) throw new Error(`taken back it is ${back.state}, ${JSON.stringify(member(id, ME))}`);
        if (loose() !== 1) throw new Error('the photo of a report taken back stays');
        const series = make('melden, Serie', { dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', requiresApproval: true, invitedBy: P, invitedMembers: people(P, ME) });
        const day = report(`${series}@${DAY}`).send[0];
        if (day?.way !== 'report' || day.msg.date !== DAY || day.msg.attachmentId || Object.keys(member(series, ME)?.pendingApprovals ?? {}).join() !== DAY) throw new Error(`the report of a day says ${JSON.stringify(day)}`);
        const watched = make('nur ansehen, melden', { requiresApproval: true, viewer: true, invitedBy: P, invitedMembers: people(P) });
        const plain = make('ohne Bestätigung', { invitedBy: P, invitedMembers: people(P, ME) });
        const no = [report(watched), report(plain)];
        if (no.map((r) => r.state).join() !== 'viewer,nothing' || no.some((r) => r.send.length)) throw new Error(`nothing to report, yet ${no.map((r) => r.state).join()}`);
      });
      // 4477wx (5.60): its creator checks what was reported — once, of a series the one day, and nobody else does.
      await ctx.step('decide', async () => {
        const me = { deviceId: ME, own: [ME] };
        const decide = (what: 'approve' | 'reject', id: string, who: string) => answerTask(what, id, { deviceId: ME, name: NO_NAME, own: [ME] }, undefined, undefined, who);
        const waits = (id: string, day = DAY) => waitingReports(stored(id) as Task, day, me).map((r) => `${r.id}/${r.at}/${r.attachmentId ?? ''}`).join();
        const pendingApproval = { reportedAt: T0, attachmentId: 'att-tm-proof' };
        const reported = (...ids: string[]) => people(...ids).map((m) => (m.deviceId === ME ? m : { ...m, pendingApproval }));
        const id = make('prüfen', { requiresApproval: true, invitedBy: ME, invitedMembers: reported(ME, P, Q) });
        if (waits(id) !== `${P}/${T0}/att-tm-proof,${Q}/${T0}/att-tm-proof`) throw new Error(`to check: ${waits(id)}`);
        const yes = decide('approve', id, P);
        const packet = yes.send[0];
        if (yes.state !== 'approved' || goes(yes) !== `decision:${[P, Q].sort().join('+')}`) throw new Error(`confirmed it is ${yes.state} and goes to ${goes(yes)}`);
        if (packet.way !== 'decision' || packet.msg.memberDeviceId !== P || packet.msg.decision !== 'approved' || packet.msg.date || packet.msg.updatedAt !== member(id, P)?.updatedAt) throw new Error(`the decision says ${JSON.stringify(packet)}`);
        if (member(id, P)?.status !== 'done' || member(id, P)?.pendingApproval || member(id, ME)?.status !== 'open') throw new Error(`confirmed leaves ${JSON.stringify(stored(id)?.invitedMembers)}`);
        const no = decide('reject', id, Q);
        if (no.state !== 'rejected' || member(id, Q)?.status !== 'open' || member(id, Q)?.pendingApproval || waits(id) !== '') throw new Error(`declined it is ${no.state}, ${JSON.stringify(member(id, Q))}`);
        const series = make('prüfen, Serie', {
          dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', requiresApproval: true, invitedBy: ME,
          invitedMembers: people(ME, P).map((m) => (m.deviceId === ME ? m : { ...m, pendingApprovals: { [DAY]: pendingApproval } })),
        });
        if (waits(series) !== `${P}/${T0}/att-tm-proof` || waits(series, '2026-11-05') !== '') throw new Error(`of a series to check: ${waits(series)}`);
        const day = decide('approve', `${series}@${DAY}`, P).send[0];
        if (day?.way !== 'decision' || day.msg.date !== DAY || !member(series, P)?.approvedDates?.[DAY] || member(series, P)?.pendingApprovals) throw new Error(`a day confirmed says ${JSON.stringify(day)}`);
        const foreign = make('fremd, prüfen', { requiresApproval: true, invitedBy: P, invitedMembers: reported(P, ME, Q) });
        const refused = [decide('approve', id, P), decide('reject', `${series}@${DAY}`, P), decide('approve', foreign, Q)];
        if (refused.map((r) => r.state).join() !== 'nothing,nothing,nothing' || refused.some((r) => r.send.length) || waits(foreign) !== '') throw new Error(`nothing to decide, yet ${refused.map((r) => r.state).join()}`);
      });
      await ctx.step('turn', async () => {
        const id = make('abwechselnd', { dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', turns: { order: [P, ME] }, invitedBy: ME, invitedMembers: people(P, ME) });
        const said = answer('tick', `${id}@${DAY}`);
        const packet = said.send[0];
        if (said.state !== 'approved' || packet?.way !== 'decision' || packet.msg.memberDeviceId !== P || goes(said) !== `decision:${P}`) throw new Error(`the creator's tick for the one up is ${said.state}, ${JSON.stringify(packet)}`);
      });
    } finally {
      // Nobody of these people exists: the tasks go without a word to them.
      for (const id of made) {
        updateTask(id, { invitedMembers: undefined, invitedBy: undefined });
        removeTask(id);
      }
      if (listId) {
        updateTaskList(listId, { invitedMembers: undefined, invitedBy: undefined } as unknown as Parameters<typeof updateTaskList>[1]);
        removeTaskList(listId);
      }
    }
  },
});
