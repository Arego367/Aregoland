/**
 * What this device says about its own changes (4928g, card 4 part `sync`):
 * written by the web's own `sync-engine.ts` —
 *
 *   * a pot nobody registered: said once per call and pot, nothing sent;
 *   * an upsert: an entry without id does nothing; else its deletion note
 *     cleared, its history row with this device's name, then — unless a
 *     hidden identity's entry (by id or content) — the change sent with the
 *     pot's stamp (or now), the change time the history knows and the
 *     volatile mark;
 *   * a resend: no note, no row, the old change time, always volatile;
 *   * a removal (one, many): the note marked, the row with the deletion
 *     time, the removal sent unless the id is a hidden identity's;
 *   * value pots: sent only when changed, stamped first (no stamp, no
 *     offer); a sibling's value taken by its stamp (or the oldest creation
 *     for the account key), held back when the own stamp cannot be written,
 *     a refused apply deferred and the last sent value kept, a merging apply's
 *     newer stamp kept; a cleared value travels as null while stamped;
 *   * the snapshot before a bulk change and what is announced after it (a
 *     new entry that a deletion note covers removed again, not sent), the
 *     entries announced when an identity is shown again.
 *
 * Each step records what was sent, the lines said, the notes, the history,
 * the stamps and the pots. Since 4928g the decisions are the core's; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_sync_write.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const H = 60 * 60 * 1000;
const iso = (t: number) => new Date(t).toISOString();
const HIDDEN = 'hiddendev0002';
const TOMBS = 'aregoland_sync_tombstones';
const HISTORY = 'aregoland_sync_history_v1';
const STAMPS = ['aregoland_sync_at_wv', 'aregoland_sync_at_wo', 'aregoland_sync_at_wd', 'aregoland_sync_at_wdx', 'aregoland_sync_at_wn', 'aregoland_app_setting_at_calendar_colors'];

type Item = { id: unknown; updatedAt?: string; vol?: boolean; [k: string]: unknown };
type Step = { op: string; now: number; [k: string]: unknown };

export async function build() {
  const env = installEnv('sync-write-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor };
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  const said: string[] = [];
  const realSet = Storage.prototype.setItem;
  const refused = new Set<string>();
  Storage.prototype.setItem = function (k: string, v: string) {
    if (refused.has(k)) throw new DOMException('full', 'QuotaExceededError');
    return realSet.call(this, k, v);
  };
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = (...a: unknown[]) => { said.push(a.map(String).join(' ')); };
    console.warn = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'aa11bb22cc33', displayName: 'Ich' }));
    const engine = await import('../../../src/app/lib/sync-engine');
    const { COLOR_ROW_SYNC_AT_KEY } = await import('../../../src/app/lib/event-colors');
    const ds = await import('../../../src/app/lib/device-sync');
    const sent: unknown[] = [];
    (ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> }).broadcast = async (e) => { sent.push(e); };
    engine.initSyncEngine();

    const lists: Record<string, Item[]> = { wp: [], wq: [] };
    for (const pot of Object.keys(lists)) {
      engine.registerSyncPot<Item>({
        pot: pot as never,
        idOf: (i) => String(i.id ?? ''),
        updatedAtOf: (i) => String(i.updatedAt ?? ''),
        volatileItem: (i) => !!i.vol,
        applyUpsert(item) { lists[pot] = [...lists[pot].filter((x) => x.id !== item.id), item]; return true; },
        applyRemove(id) { const n = lists[pot].length; lists[pot] = lists[pot].filter((x) => x.id !== id); return lists[pot].length !== n; },
        readState: () => lists[pot],
      });
    }
    const vals: Record<string, unknown> = { wv: null, wo: null, wd: null, wdx: null, wn: null, wk: null };
    const applied: unknown[] = [];
    engine.registerSyncedValue({ pot: 'wv' as never, read: () => vals.wv, apply: (v) => { vals.wv = v; }, afterApply: (v) => { applied.push({ pot: 'wv', v }); } });
    engine.registerSyncedValue({
      pot: 'wo' as never, merge: 'oldest',
      createdAtOf: (v) => String((v as { createdAt?: string } | null)?.createdAt ?? ''),
      read: () => vals.wo, apply: (v) => { vals.wo = v; },
    });
    engine.registerSyncedValue({ pot: 'wd' as never, read: () => vals.wd, apply: (v) => { vals.wd = v; } });
    // Its stamp key begins with `wd`'s: a refused stamp here is one there too (the store's prefix match).
    engine.registerSyncedValue({ pot: 'wdx' as never, read: () => vals.wdx, apply: (v) => { vals.wdx = v; } });
    engine.registerSyncedValue({ pot: 'wn' as never, read: () => vals.wn, apply: (v) => { vals.wn = v; } });
    engine.registerSyncedValue({
      pot: 'wk' as never, atKey: COLOR_ROW_SYNC_AT_KEY, read: () => vals.wk,
      apply: (v) => {
        const o = v as { refuse?: boolean; merge?: boolean } | null;
        if (o?.refuse) return false;
        if (o?.merge) { vals.wk = { ...o, merged: true }; engine.syncValueChanged('wk' as never); return; }
        vals.wk = v;
      },
    });

    let snap: Map<string, Map<string, string>> | null = null;
    const hide = () => localStorage.setItem('aregoland_identities', JSON.stringify([{ id: 'hid-identity-0002', deviceIds: [HIDDEN], nickname: 'Versteckt', hidden: true }]));
    const show = () => localStorage.removeItem('aregoland_identities');
    const st = (pots: Record<string, unknown[]>, maxSeq: number) => ({ type: 'sync_state', full: false, maxSeq, origin: 'Tablet', pots });
    const v = (value: unknown, at: number | string) => ({ id: 'v', value, updatedAt: typeof at === 'number' ? iso(at) : at });

    const STEPS: Step[] = [
      { op: 'upsert', now: T0, pot: 'nope', item: { id: 'x' } },
      { op: 'upsert', now: T0 + 1, pot: 'nope', item: { id: 'y' } },
      { op: 'resend', now: T0 + 2, pot: 'nope', item: { id: 'x' } },
      { op: 'remove', now: T0 + 3, pot: 'nope', id: 'x' },
      { op: 'removeMany', now: T0 + 4, pot: 'nope', ids: ['x'] },
      { op: 'removeMany', now: T0 + 5, pot: 'nope', ids: ['x'] },
      { op: 'value', now: T0 + 6, pot: 'nopev', value: 1 },
      { op: 'upsert', now: T0 + H, pot: 'wp', item: { id: 'a', updatedAt: iso(T0 - H), t: 1 } },
      { op: 'upsert', now: T0 + H + 1, pot: 'wp', item: { id: '', updatedAt: iso(T0) } },
      { op: 'upsert', now: T0 + H + 2, pot: 'wp', item: { id: 'b' } },
      { op: 'upsert', now: T0 + H + 3, pot: 'wp', item: { id: 7, updatedAt: iso(T0), vol: true } },
      { op: 'upsert', now: T0 + H + 4, pot: 'wq', item: { id: 'q1', updatedAt: 'kein Datum', vol: false } },
      { op: 'remove', now: T0 + 2 * H, pot: 'wp', id: 'a', at: T0 + 2 * H - 10 },
      { op: 'remove', now: T0 + 2 * H + 1, pot: 'wp', id: '' },
      { op: 'remove', now: T0 + 2 * H + 2, pot: 'wp', id: 'gone' },
      { op: 'upsert', now: T0 + 3 * H, pot: 'wp', item: { id: 'a', updatedAt: iso(T0 + 3 * H), t: 2 } },
      { op: 'resend', now: T0 + 4 * H, pot: 'wp', item: { id: 'a', updatedAt: iso(T0 + 3 * H), t: 2 } },
      { op: 'resend', now: T0 + 4 * H + 1, pot: 'wp', item: { id: 'never' } },
      { op: 'resend', now: T0 + 4 * H + 2, pot: 'wp', item: { id: '' } },
      { op: 'removeMany', now: T0 + 5 * H, pot: 'wq', ids: ['m1', '', 'm2', 'm1'], at: T0 + 5 * H - 5 },
      { op: 'removeMany', now: T0 + 5 * H + 1, pot: 'wq', ids: ['', ''] },
      { op: 'removeMany', now: T0 + 5 * H + 2, pot: 'wq', ids: ['m3'] },
      { op: 'hide', now: T0 + 6 * H },
      { op: 'upsert', now: T0 + 6 * H + 1, pot: 'wp', item: { id: 'h1', who: `${HIDDEN} da`, updatedAt: iso(T0) } },
      { op: 'upsert', now: T0 + 6 * H + 2, pot: 'wp', item: { id: `${HIDDEN}-2`, updatedAt: iso(T0) } },
      { op: 'upsert', now: T0 + 6 * H + 3, pot: 'wp', item: { id: 'open', updatedAt: iso(T0) } },
      { op: 'resend', now: T0 + 6 * H + 4, pot: 'wp', item: { id: 'h1', who: `${HIDDEN} da`, updatedAt: iso(T0) } },
      { op: 'remove', now: T0 + 6 * H + 5, pot: 'wp', id: `${HIDDEN}-2` },
      { op: 'remove', now: T0 + 6 * H + 6, pot: 'wp', id: 'h1' },
      { op: 'removeMany', now: T0 + 6 * H + 7, pot: 'wq', ids: [`${HIDDEN}-3`, 'q9'] },
      { op: 'edit', now: T0 + 6 * H + 8, pot: 'wp', list: [{ id: 'h1', who: `${HIDDEN} da`, updatedAt: iso(T0) }, { id: `${HIDDEN}-4`, updatedAt: iso(T0) }, { id: 'plain', updatedAt: iso(T0) }] },
      { op: 'show', now: T0 + 6 * H + 9 },
      { op: 'where', now: T0 + 6 * H + 10, text: HIDDEN },
      { op: 'where', now: T0 + 6 * H + 11, text: 'nirgends' },
      // Value pots.
      { op: 'value', now: T0 + 7 * H, pot: 'wv', value: { a: 1 } },
      { op: 'value', now: T0 + 7 * H + 1, pot: 'wv', value: { a: 1 } },
      { op: 'value', now: T0 + 7 * H + 2, pot: 'wv', value: { a: 2 } },
      { op: 'refuse', now: T0 + 7 * H + 3, keys: ['aregoland_sync_at_wv'] },
      { op: 'value', now: T0 + 7 * H + 4, pot: 'wv', value: { a: 3 } },
      { op: 'refuse', now: T0 + 7 * H + 5, keys: [] },
      { op: 'value', now: T0 + 7 * H + 6, pot: 'wv', value: { a: 3 } },
      { op: 'value', now: T0 + 7 * H + 7, pot: 'wv', value: null },
      { op: 'full', now: T0 + 7 * H + 8 },
      { op: 'state', now: T0 + 8 * H, event: st({ wv: [v({ a: 'alt' }, T0)] }, 10) },
      { op: 'state', now: T0 + 8 * H + 1, event: st({ wv: [v({ a: 'neu' }, T0 + 8 * H)] }, 11) },
      { op: 'state', now: T0 + 8 * H + 2, event: st({ wv: [v({ a: 'gleich' }, T0 + 8 * H)] }, 12) },
      { op: 'state', now: T0 + 8 * H + 3, event: st({ wv: [{ id: 'v', updatedAt: iso(T0 + 9 * H) }] }, 13) },
      { op: 'state', now: T0 + 8 * H + 4, event: st({ wv: [v(null, T0 + 9 * H)] }, 14) },
      { op: 'value', now: T0 + 8 * H + 5, pot: 'wv', value: { a: 'neu' } },
      { op: 'value', now: T0 + 8 * H + 6, pot: 'wv', value: null },
      { op: 'state', now: T0 + 9 * H, event: st({ wo: [v({ k: 'b', createdAt: iso(T0 - 2 * H) }, T0)] }, 20) },
      { op: 'state', now: T0 + 9 * H + 1, event: st({ wo: [v({ k: 'c', createdAt: iso(T0 - H) }, T0 + 9 * H)] }, 21) },
      { op: 'state', now: T0 + 9 * H + 2, event: st({ wo: [v({ k: 'd', createdAt: iso(T0 - 3 * H) }, T0 - 5 * H)] }, 22) },
      { op: 'state', now: T0 + 9 * H + 3, event: st({ wo: [v({ k: 'e' }, T0)] }, 23) },
      { op: 'set', now: T0 + 10 * H, pot: 'wd', value: { mine: 1 } },
      { op: 'refuse', now: T0 + 10 * H + 1, keys: ['aregoland_sync_at_wd', 'aregoland_sync_at_wdx', HISTORY] },
      { op: 'value', now: T0 + 10 * H + 3, pot: 'wdx', value: { x: 1 } },
      { op: 'state', now: T0 + 10 * H + 4, event: st({ wd: [v({ theirs: 1 }, T0 + 10 * H)] }, 30) },
      { op: 'refuse', now: T0 + 10 * H + 5, keys: [] },
      { op: 'state', now: T0 + 10 * H + 7, event: st({ wd: [v({ theirs: 3 }, T0 + 10 * H + 1)] }, 32) },
      { op: 'state', now: T0 + 10 * H + 4, event: st({ wd: [v({ theirs: 2 }, T0 + 10 * H)] }, 31) },
      { op: 'value', now: T0 + 11 * H, pot: 'wk', value: { c: 1 } },
      { op: 'state', now: T0 + 11 * H + 1, event: st({ wk: [v({ c: 2, refuse: true }, T0 + 12 * H)] }, 40) },
      { op: 'value', now: T0 + 11 * H + 2, pot: 'wk', value: { c: 1 } },
      { op: 'state', now: T0 + 11 * H + 3, event: st({ wk: [v({ c: 3, merge: true }, T0 + 11 * H + 2)] }, 41) },
      { op: 'state', now: T0 + 11 * H + 4, event: st({ wk: [v({ c: 4 }, '')] }, 42) },
      { op: 'state', now: T0 + 11 * H + 5, event: st({ wn: [v({ n: 1 }, '')] }, 43) },
      { op: 'state', now: T0 + 11 * H + 6, event: st({ wn: [v({ n: 2 }, 'kein Datum')] }, 44) },
      { op: 'full', now: T0 + 11 * H + 5 },
      // The snapshot around a bulk change.
      { op: 'snapshot', now: T0 + 12 * H },
      { op: 'edit', now: T0 + 12 * H + 1, pot: 'wp', list: [{ id: 'h1', who: `${HIDDEN} da`, updatedAt: iso(T0) }, { id: 'plain', updatedAt: iso(T0 + 12 * H), changed: true }, { id: 'neu1', updatedAt: iso(T0 + 12 * H) }, { id: 'a', updatedAt: iso(T0) }, { id: '', updatedAt: iso(T0) }] },
      { op: 'edit', now: T0 + 12 * H + 2, pot: 'wq', list: [{ id: 'm2', updatedAt: iso(T0) }, { id: 'm3', updatedAt: iso(T0 + 20 * H) }] },
      { op: 'set', now: T0 + 12 * H + 3, pot: 'wd', value: { mine: 2 } },
      { op: 'announce', now: T0 + 12 * H + 4 },
      { op: 'announce', now: T0 + 12 * H + 5 },
    ];
    const stamps = () => Object.fromEntries(STAMPS.map((k) => [k, localStorage.getItem(k)]));
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      sent.length = 0;
      said.length = 0;
      applied.length = 0;
      const a = s as unknown as { pot: string; item: Item; id: string; ids: string[]; at?: number; value: unknown; keys: string[]; list: Item[]; text: string; event: Record<string, unknown> };
      let ret: unknown = null;
      switch (s.op) {
        case 'upsert': engine.syncUpsert(a.pot as never, a.item as never); break;
        case 'resend': engine.syncResend(a.pot as never, a.item as never); break;
        case 'remove': if (a.at === undefined) engine.syncRemove(a.pot as never, a.id); else engine.syncRemove(a.pot as never, a.id, a.at); break;
        case 'removeMany': if (a.at === undefined) engine.syncRemoveMany(a.pot as never, a.ids); else engine.syncRemoveMany(a.pot as never, a.ids, a.at); break;
        case 'value': vals[a.pot] = a.value; engine.syncValueChanged(a.pot as never); break;
        case 'set': vals[a.pot] = a.value; break;
        case 'refuse': refused.clear(); for (const k of a.keys) refused.add(k); break;
        case 'hide': hide(); break;
        case 'show': show(); break;
        case 'edit': lists[a.pot] = a.list; break;
        case 'where': ret = engine.announcePotItemsWhere((t) => t.includes(a.text)); break;
        case 'state': await engine.applySyncState(a.event as never, 'dev1'); break;
        case 'full': ret = engine.buildFullState((p) => p.startsWith('w') && !['wp', 'wq'].includes(p)); break;
        case 'snapshot': snap = engine.snapshotPots(); ret = [...snap].map(([p, m]) => [p, [...m]]).filter(([p]) => String(p).startsWith('w')); break;
        case 'announce': ret = engine.announcePotChanges(snap!); break;
        default: throw new Error(`sync-write: unknown op ${s.op}`);
      }
      engine.flushSyncHistory();
      steps.push({
        args: JSON.stringify(s),
        ret,
        sent: JSON.stringify(sent),
        said: [...said],
        applied: [...applied],
        tombstones: localStorage.getItem(TOMBS),
        history: localStorage.getItem(HISTORY),
        stamps: stamps(),
        lists: JSON.stringify(lists),
        vals: JSON.stringify(vals),
        peers: localStorage.getItem('aregoland_sync_peer_seq'),
      });
    }
    return { about: 'what this device says about its own changes (4928g, card 4 part `sync`)', steps };
  } finally {
    Storage.prototype.setItem = realSet;
    g.Date = RealDate;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const said = doc.steps.flatMap((s) => s.said);
  if (said.length < 5) bad.push('sync-write: the unregistered pots were not said');
  if (!doc.steps.some((s) => s.sent.includes('"vol":true'))) bad.push('sync-write: no volatile send');
  if (!doc.steps.some((s) => s.sent.includes('"op":"remove"'))) bad.push('sync-write: no removal sent');
  if (!doc.steps.some((s) => (s.ret as { keptDeleted?: number } | null)?.keptDeleted)) bad.push('sync-write: no entry kept deleted');
  return bad;
}
