import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { circleAct, circleAsk } from '@/app/lib/core/circle-core';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { POINTS_KEYS, type PointsDone, type PointsItem, type PointsPage } from '@/app/lib/points';
import { finishedInGroup } from '@/app/lib/task-rewards';
import { toDateStr } from '@/app/lib/calendar-grid';
import type { Task } from '@/app/types';

/**
 * 6791f (card 11 11.78, 11.77): points of a group between a manager, two
 * members and one who joins later — each with stores of their own on this one
 * device. `setUp` — whoever sets them up manages, a member may not; `earn` —
 * my finished group task gives the points of the setting, opened again it
 * loses them, and only the manager hears for what; `redeem` — the request
 * reaches the manager alone, the price is set aside, the ranking stays;
 * `apart` — the other member's device holds neither the redemption nor what is
 * left; `give` — only the manager gives and takes, and takes no more than was
 * collected; `join` — a new member reads the same ranking; `leave` — whoever
 * follows a manager who left manages, nobody else; `contest` — of two set-ups
 * the earlier one stands, and the later person reads so once. Made-up people and tasks;
 * the core is asked directly, so nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.group-points',
  texts: {
    title: 'Punkte in der Gruppe: sammeln und einlösen',
    steps: {
      setUp: 'Punkte einrichten: Nur der Verwalter stellt ein',
      earn: 'Eine erledigte Gruppen-Aufgabe gibt Punkte',
      redeem: 'Einlösen wartet auf den Verwalter, die Rangliste bleibt gleich',
      apart: 'Ein anderes Mitglied erfährt nichts vom Einlösen',
      give: 'Nur der Verwalter gibt und nimmt Punkte',
      join: 'Ein neues Mitglied sieht dieselbe Rangliste',
      leave: 'Verlässt der Verwalter die Gruppe, übernimmt der Nachfolger',
      contest: 'Richten zwei gleichzeitig ein, gilt das Frühere, und der Spätere erfährt es',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const group = 'testlauf-punkte';
    const scope = `group:${group}`;
    const [manager, ben, cem, nur] = ['v', 'b', 'c', 'n'].map((x) => `testlauf-punkte-${x}`);
    const everybody = [manager, ben, cem, nur];
    const today = toDateStr(new Date());
    const stores = new Map<string, (string | null)[]>();
    const put = (texts: (string | null)[]) => POINTS_KEYS.forEach((key, i) => { const t = texts[i] ?? null; if (t === null) dropLocal(key); else writeLocal(key, t); });
    /** On the device of `me`; the own stores stand again before anything else runs. */
    const as = <T>(me: string, f: () => T): T => {
      const own = POINTS_KEYS.map((key) => readLocal(key));
      put(stores.get(me) ?? []);
      try { return f(); } finally {
        stores.set(me, POINTS_KEYS.map((key) => readLocal(key)));
        put(own);
      }
    };
    const page = (me: string) => as(me, () => circleAsk<PointsPage>('points', { q: 'page', scope, me, members: everybody, earned: [], today }));
    const formFor = (from: string, kind: string, id: string, to: string) => as(from, () => circleAsk<object | null>('points', { q: 'outgoing', kind, id, to }));
    const take = (me: string, kind: string, item: unknown, sender: string, more: object = {}) =>
      as(me, () => circleAct<PointsDone>('points', { op: 'receive', kind, item, sender, me, relay: false, mayCreate: true, today, ...more }));
    /** Act as `me` and bring what changed to the others, each in the form they may have. Answers who got what. */
    const act = (me: string, a: Record<string, unknown>, to: string[], more: object = {}): { items: PointsItem[]; got: string[] } => {
      const done = as(me, () => circleAct<PointsDone>('points', { scope, me, ...a }));
      if (!done.ok) throw new Error(`${String(a.op)} ging nicht: ${done.why}`);
      const got: string[] = [];
      for (const { kind, item } of done.items) for (const other of to) {
        const form = formFor(me, kind, kind === 'system' ? scope : (item as { id: string }).id, other);
        if (!form) continue;
        const took = take(other, kind, form, me, more);
        if (!took.ok && took.why !== 'known') throw new Error(`${kind} von ${String(a.op)} kam nicht an: ${took.why}`);
        got.push(`${other}:${kind}`);
      }
      return { items: done.items, got };
    };
    const refused = (me: string, a: Record<string, unknown>, why: string, what: string) => {
      const done = as(me, () => circleAct<PointsDone>('points', { scope, me, ...a }));
      if (done.ok || done.why !== why) throw new Error(`${what}: ${done.ok ? 'ging' : done.why} statt ${why}`);
    };
    const pointsOf = (reader: string, member: string) => page(reader).ranking.find((r) => r.member === member)?.points;
    const settings = { task: 5, goal: 7, bonus: 0, expire: 'never' };
    const task = (over: object) => ({
      id: 'testlauf-t', title: 'Testlauf Müll', groupId: group, status: 'open', invitedBy: manager, createdAt: new Date().toISOString(),
      invitedMembers: [{ deviceId: ben, displayName: 'B', status: 'accepted', ...over }],
    }) as unknown as Task;

    await ctx.step('setUp', async () => {
      act(manager, { op: 'create', settings, today }, [ben, cem]);
      act(manager, { op: 'reward', name: 'Testlauf Kino', price: 3 }, [ben, cem]);
      if (!page(manager).manages || page(ben).manages || page(ben).rewards.length !== 1) throw new Error('Verwalter oder Belohnung stimmen nicht');
      refused(ben, { op: 'settings', settings, today }, 'manager', 'ein Mitglied stellt die Punkte ein');
    });
    await ctx.step('earn', async () => {
      const settle = (t: Task) => act(ben, { op: 'settle', today, ...finishedInGroup([t], group, ben) }, [manager, cem]);
      const now = new Date().toISOString();
      const done = settle(task({ status: 'done', updatedAt: now }));
      if (done.items.length !== 1) throw new Error(`${done.items.length} Buchungen statt einer`);
      const id = (done.items[0].item as { id: string }).id;
      const note = (to: string) => (formFor(ben, 'entry', id, to) as { note?: string } | null)?.note;
      if (note(manager) !== 'Testlauf Müll' || note(cem) !== undefined) throw new Error(`wofür: beim Verwalter „${note(manager)}“, beim Mitglied „${note(cem)}“`);
      if (pointsOf(cem, ben) !== 5) throw new Error(`${pointsOf(cem, ben)} Punkte statt 5 in der Rangliste`);
      settle(task({ updatedAt: new Date(Date.now() + 1000).toISOString() }));
      if (pointsOf(cem, ben) !== 0) throw new Error('eine wieder geöffnete Aufgabe behält ihre Punkte');
      settle(task({ status: 'done', updatedAt: now }));
      if (pointsOf(cem, ben) !== 5) throw new Error('neu erledigt gibt die Aufgabe keine Punkte');
    });
    await ctx.step('redeem', async () => {
      const reward = page(ben).rewards[0].id;
      const asked = act(ben, { op: 'redeem', reward, earned: [], today }, [manager, cem]);
      if (asked.got.join() !== `${manager}:redemption`) throw new Error(`die Anfrage ging an: ${asked.got.join(', ')}`);
      const mine = page(ben);
      if (mine.points !== 5 || mine.setAside !== 3 || mine.rewards[0].state !== 'asked') throw new Error(`beim Warten: ${mine.points} Punkte, ${mine.setAside} vorgemerkt`);
      const request = page(manager).requests[0];
      if (request?.member !== ben || request.price !== 3) throw new Error('der Verwalter sieht die Anfrage nicht');
      act(manager, { op: 'decide', id: request.id, yes: true, today }, [ben, cem]);
      if (page(ben).points !== 2) throw new Error(`${page(ben).points} Punkte statt 2 nach dem Einlösen`);
      for (const reader of [manager, ben, cem]) if (pointsOf(reader, ben) !== 5) throw new Error('das Einlösen ändert die Rangliste');
    });
    await ctx.step('apart', async () => {
      as(cem, () => {
        const text = POINTS_KEYS.map((key) => readLocal(key) ?? '').join('');
        if (/"red-|"asked"|"confirmed"/.test(text)) throw new Error('beim anderen Mitglied liegt eine Einlösung');
      });
      const person = as(manager, () => circleAsk<object>('points', { q: 'person', scope, me: manager, member: ben }));
      if (!person || /Kino|redeemed/.test(JSON.stringify(person))) throw new Error(`die Seite der Person beim Verwalter: ${JSON.stringify(person)}`);
    });
    await ctx.step('give', async () => {
      refused(ben, { op: 'give', member: ben, points: 5, note: 'Testlauf', today }, 'manager', 'ein Mitglied gibt sich Punkte');
      refused(manager, { op: 'give', member: ben, points: -6, note: 'Testlauf', today }, 'collected', 'mehr abziehen als gesammelt');
      act(manager, { op: 'give', member: ben, points: 4, note: 'Testlauf Umzug', today }, [ben, cem]);
      if (pointsOf(cem, ben) !== 9 || page(ben).points !== 6) throw new Error(`nach dem Geben ${pointsOf(cem, ben)} gesammelt, ${page(ben).points} übrig statt 9 und 6`);
    });
    await ctx.step('join', async () => {
      for (const from of [manager, ben, cem]) {
        const owed = as(from, () => circleAsk<{ kind: string; id: string; relay: boolean }[]>('points', { q: 'owed', scope, me: from, asker: nur, members: everybody }));
        for (const { kind, id, relay } of owed) {
          const took = take(nur, kind, formFor(from, kind, id, nur), from, { relay });
          if (!took.ok) throw new Error(`${kind} kam beim neuen Mitglied nicht an: ${took.why}`);
        }
      }
      if (JSON.stringify(page(nur).ranking) !== JSON.stringify(page(cem).ranking)) throw new Error(`Rangliste des neuen Mitglieds: ${JSON.stringify(page(nur).ranking)}`);
    });
    await ctx.step('leave', async () => {
      const next = act(cem, { op: 'takeOver', heir: cem }, [ben, nur], { heir: cem });
      if (!page(cem).manages || page(ben).manager !== cem) throw new Error('der Nachfolger verwaltet nicht');
      const grab = { ...(next.items[0].item as object), manager: nur, updatedAt: new Date(Date.now() + 5000).toISOString() };
      const took = take(ben, 'system', grab, nur, { heir: cem });
      if (took.ok || took.why !== 'sender') throw new Error('ein anderes Mitglied macht sich zum Verwalter');
    });
    await ctx.step('contest', async () => {
      const both = `${scope}-2`;
      const ask = (me: string) => as(me, () => circleAsk<PointsPage>('points', { q: 'page', scope: both, me, members: [ben, cem], earned: [], today }));
      const setUp = (me: string) => as(me, () => circleAct<PointsDone>('points', { op: 'create', scope: both, me, settings, today }));
      const first = setUp(ben);
      await new Promise((r) => setTimeout(r, 5));
      if (!first.ok || !setUp(cem).ok) throw new Error('einrichten ging nicht');
      const gone = take(cem, 'system', first.items[0].item, ben);
      const told = ask(cem).gaveWay;
      if (!gone.ok || ask(cem).manager !== ben || told?.to !== ben || !told.manages) throw new Error(`der Spätere erfährt nichts: ${JSON.stringify(told)}`);
      if (ask(ben).gaveWay) throw new Error('der Hinweis steht beim Früheren');
      if (!as(cem, () => circleAct<PointsDone>('points', { op: 'seen', scope: both })).ok || ask(cem).gaveWay) throw new Error('der gelesene Hinweis bleibt stehen');
      take(cem, 'system', first.items[0].item, ben);
      if (ask(cem).gaveWay) throw new Error('der gelesene Hinweis kommt wieder');
      const form = as(cem, () => circleAsk<object>('points', { q: 'outgoing', kind: 'system', id: both, to: ben }));
      if ('gaveWay' in form) throw new Error('der Hinweis verlässt das Gerät');
    });
  },
});
