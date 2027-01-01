import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { toDateStr } from '@/app/lib/calendar-grid';
import { whenCards } from '@/app/lib/core/app-core';
import { circleAsk } from '@/app/lib/core/circle-core';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { maySetUpHousePoints, myHousePointsId } from '@/app/lib/house-points';
import { dropLocal } from '@/app/lib/local-store';
import type { PointsStanding } from '@/app/lib/points';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { pointsPeople } from '@/app/lib/testmode/points-people';

/**
 * 6791g (card 6 6.142, 6.34f): points of a house between its founder, who
 * manages them, a member (this device), another member and one who joins later.
 * `setUp` — only who may switch the house's areas sets points up, a guest
 * takes no part; `tasks` — a finished house task gives its own points, without
 * them the setting's, with 0 none, and the other member reads the same sum but
 * not what for; `series` — of a repeating task each finished day counts once,
 * and whoever finishes it knows whom to tell; `redeem` — the request reaches
 * the manager alone, the ranking stays; `give` — only the manager gives and
 * takes; `join` — a new member gets everything from the manager alone, without
 * a redemption; `again` — points that were deleted and set up anew by another
 * member stay the new ones when a late copy of the old ones arrives (6791bd).
 * A made-up house and made-up people; nothing leaves the device.
 */
const HOUSE = 'testlauf-haus-punkte';
const TASKS = `aregoland_room_tasks_${HOUSE}` as const;

export default scenarioOf({
  id: 'house.points',
  texts: {
    title: 'Punkte im Haus: sammeln und einlösen',
    steps: {
      setUp: 'Einrichten kann nur, wer die Bereiche des Hauses schaltet',
      tasks: 'Eine erledigte Haus-Aufgabe gibt ihre Punkte',
      series: 'Bei einer wiederkehrenden Aufgabe zählt jeder erledigte Tag einmal',
      redeem: 'Einlösen erfährt nur der Verwalter, die Rangliste bleibt gleich',
      give: 'Nur der Verwalter gibt und nimmt Punkte',
      join: 'Ein neues Mitglied bekommt alles vom Verwalter',
      again: 'Gelöschte Punkte kommen nicht zurück, wenn neue eingerichtet sind',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId;
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const [founder, cem, nur] = ['g', 'c', 'n'].map((x) => `testlauf-haus-punkte-${x}`);
    const today = toDateStr(new Date());
    const now = new Date().toISOString();
    const { page, formFor, act, refused, join, take, pointsOf, holdsRedemption } = pointsPeople(`house:${HOUSE}`, [founder, me, cem, nur], today);
    /** In the made-up house, in one go: it is gone before anything else runs. */
    const inHouse = <R>(role: string, tasks: object[], f: () => R): R => {
      dropMadeUpHouse(HOUSE);
      layMadeUpHouse({ id: HOUSE, me, role, founder, others: [cem, nur] });
      try {
        localStorage.setItem(TASKS, JSON.stringify(tasks));
        return f();
      } finally {
        dropLocal(TASKS);
        dropMadeUpHouse(HOUSE);
      }
    };
    const task = (id: string, over: object) => ({
      id, spaceId: HOUSE, title: `Testlauf ${id}`, assignedTo: [me, cem], createdBy: founder, createdAt: now, status: 'done', updatedAt: now, rewardedAt: now, ...over,
    });
    type Row = Omit<PointsStanding['finished'][number], 'day'>;
    const settings = { task: 5, goal: 7, bonus: 0, expire: 'never' };

    await ctx.step('setUp', async () => {
      const may = (role: string) => inHouse(role, [], () => [!!myHousePointsId(HOUSE), maySetUpHousePoints(HOUSE, me)].join());
      const got = ['guest', 'member', 'admin'].map(may).join(' ');
      if (got !== 'false,false true,false true,true') throw new Error(`nimmt teil und darf einrichten, als Gast, Mitglied, Admin: ${got}`);
      act(founder, { op: 'create', settings, today }, [me, cem]);
      act(founder, { op: 'reward', name: 'Testlauf Kino', price: 3 }, [me, cem]);
      if (!page(founder).manages || page(me).manages || page(me).rewards.length !== 1) throw new Error('Verwalter oder Belohnung stimmen nicht');
      refused(me, { op: 'settings', settings, today }, 'manager', 'ein Mitglied stellt die Punkte ein');
    });
    await ctx.step('tasks', async () => {
      const tasks = [task('eigene', { rewardPoints: 8 }), task('ohne', {}), task('null', { rewardPoints: 0 }), task('fremde', { assignedTo: [cem] }), task('offen', { status: 'open', rewardedAt: undefined })];
      const found = inHouse('member', tasks, () => houseRoles<{ finished: Row[]; standing: PointsStanding['standing'] }>('housePointsFinished', { spaceId: T(HOUSE), me: T(me) }));
      const settle = () => act(me, { op: 'settle', today, finished: found.finished.map((f) => ({ ...f, day: today })), standing: found.standing }, [founder, cem]);
      const { items } = settle();
      if (pointsOf(cem, me) !== 13) throw new Error(`${pointsOf(cem, me)} Punkte statt 8 und 5 in der Rangliste`);
      if (settle().items.length !== 0) throw new Error('dieselbe Aufgabe gibt zweimal Punkte');
      const id = (items[0].item as { id: string }).id;
      const note = (to: string) => (formFor(me, 'entry', id, to) as { note?: string } | null)?.note;
      if (!note(founder) || note(cem) !== undefined) throw new Error(`wofür: beim Verwalter „${note(founder)}“, beim Mitglied „${note(cem)}“`);
    });
    await ctx.step('series', async () => {
      const daily = task('taeglich', { status: 'open', rewardedAt: undefined, recurrence: 'FREQ=DAILY', dueDate: '2099-01-02' });
      const told = (sender?: string) => inHouse('member', [daily], () =>
        houseRoles<{ row: Row | null; others: string[] } | null>('housePointsOccurrence', { spaceId: T(HOUSE), taskId: T('taeglich'), day: T('2099-01-01'), me: T(me), sender: sender === undefined ? undefined : T(sender) }));
      const found = told();
      if (found?.others.join() !== cem) throw new Error(`Bescheid geht an „${found?.others.join()}“`);
      if (!told(cem)?.row || told(nur)) throw new Error('wer den Tag erledigen darf, stimmt nicht');
      for (let k = 0; k < 2; k++) act(me, { op: 'settle', today, finished: [{ ...found.row, day: today }], standing: [] }, [founder, cem]);
      if (pointsOf(cem, me) !== 18) throw new Error(`${pointsOf(cem, me)} Punkte statt 18 nach dem erledigten Tag`);
    });
    await ctx.step('redeem', async () => {
      const asked = act(me, { op: 'redeem', reward: page(me).rewards[0].id, earned: [], today }, [founder, cem]);
      if (asked.got.join() !== `${founder}:redemption`) throw new Error(`die Anfrage ging an: ${asked.got.join(', ')}`);
      const request = page(founder).requests[0];
      if (request?.member !== me || request.price !== 3) throw new Error('der Verwalter sieht die Anfrage nicht');
      act(founder, { op: 'decide', id: request.id, yes: true, today }, [me, cem]);
      if (page(me).points !== 15) throw new Error(`${page(me).points} Punkte statt 15 nach dem Einlösen`);
      for (const reader of [founder, me, cem]) if (pointsOf(reader, me) !== 18) throw new Error('das Einlösen ändert die Rangliste');
      if (holdsRedemption(cem)) throw new Error('beim anderen Mitglied liegt eine Einlösung');
    });
    await ctx.step('give', async () => {
      refused(me, { op: 'give', member: me, points: 5, note: 'Testlauf', today }, 'manager', 'ein Mitglied gibt sich Punkte');
      act(founder, { op: 'give', member: cem, points: 4, note: 'Testlauf Umzug', today }, [me, cem]);
      act(founder, { op: 'give', member: cem, points: -1, note: 'Testlauf', today }, [me, cem]);
      if (pointsOf(me, cem) !== 3) throw new Error(`${pointsOf(me, cem)} Punkte statt 3 nach dem Geben und Abziehen`);
    });
    await ctx.step('join', async () => {
      join(nur, founder);
      if (JSON.stringify(page(nur).ranking) !== JSON.stringify(page(cem).ranking)) throw new Error(`Rangliste des neuen Mitglieds: ${JSON.stringify(page(nur).ranking)}`);
      if (holdsRedemption(nur)) throw new Error('das neue Mitglied bekam eine Einlösung');
      const forNode = circleAsk<unknown[]>('points', { q: 'outgoing', kind: 'redemption', id: 'testlauf', to: [''] });
      if (forNode.some((x) => x !== null)) throw new Error('eine Einlösung hätte eine Form für alle');
    });
    await ctx.step('again', async () => {
      const late = formFor(founder, 'system', `house:${HOUSE}`, me);
      act(founder, { op: 'end' }, [me, cem]);
      act(me, { op: 'create', settings, today }, [founder, cem]);
      for (const reader of [founder, me, cem]) {
        const took = take(reader, 'system', late, founder);
        if (took.ok) throw new Error('die gelöschten Punkte wurden wieder angenommen');
        if (page(reader).manager !== me) throw new Error('die neuen Punkte sind weg');
      }
    });
  },
});
