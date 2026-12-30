/**
 * Made-up people who share points, each with stores of their own on this one
 * device (`family.group-points`, `house.points`). The core is asked directly,
 * so nothing leaves the device.
 */
import { circleAct, circleAsk } from '@/app/lib/core/circle-core';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { POINTS_KEYS, type PointsDone, type PointsItem, type PointsPage } from '@/app/lib/points';

type Owed = { kind: string; item: object; relay: boolean };

export function pointsPeople(scope: string, everybody: string[], today: string) {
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
  const formFor = (from: string, kind: string, id: string, to: string) => as(from, () => circleAsk<(object | null)[]>('points', { q: 'outgoing', kind, id, to: [to] })[0]);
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
  /** `asker` joined and asks `from` for what is here; the entries come in one bundle. */
  const join = (asker: string, from: string) => {
    const owed = as(from, () => circleAsk<Owed[]>('points', { q: 'owed', scope, me: from, asker, members: everybody }));
    for (const { kind, item, relay } of owed.filter((o) => o.kind === 'system')) {
      const took = take(asker, kind, item, from, { relay });
      if (!took.ok && took.why !== 'known') throw new Error(`die Einrichtung kam beim neuen Mitglied nicht an: ${took.why}`);
    }
    const items = owed.filter((o) => o.kind === 'entry').map(({ item, relay }) => ({ item, relay }));
    if (items.length === 0) return;
    const took = as(asker, () => circleAct<PointsDone & { refused?: { why: string }[] }>('points', { op: 'receiveMany', items, sender: from, today }));
    if (!took.ok || took.refused?.length) throw new Error(`das Bündel kam nicht ganz an: ${took.ok ? took.refused?.[0].why : took.why}`);
  };
  const pointsOf = (reader: string, member: string) => page(reader).ranking.find((r) => r.member === member)?.points;
  /** Does a redemption lie on this device? */
  const holdsRedemption = (me: string) => as(me, () => /"red-|"asked"|"confirmed"/.test(POINTS_KEYS.map((key) => readLocal(key) ?? '').join('')));
  return { as, page, formFor, take, act, refused, join, pointsOf, holdsRedemption };
}
