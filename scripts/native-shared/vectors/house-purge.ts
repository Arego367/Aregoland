/**
 * House farewell and purge vectors (N2, 4011g; card 6 part 4, slice g — the
 * farewell of an account to its houses and clearing a house from the own
 * device, 6.98/1197/1221): written by the web app's own functions in
 * `space-farewell.ts` (`planSpaceFarewell`: which houses get a farewell, the
 * roster without me with my tombstone, the recipients) and `space-purge.ts`
 * (`purgeSpaceData`, `purgeChannelData`, `allowSpaceAgain`: the re-creation
 * guard `aregoland_deleted_spaces`, and which stores a purge empties and what
 * it takes out of each — the house's channels and rooms resolved from its
 * state, the maps by house id, the keys with the house id, the record lists
 * with a house field, the booking requests through their templates, the
 * report marks through the house's reports).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment (`now`), the store before (`seed`: every key, raw text)
 * and after (`after`), and its answer (`ret`). A purge's further work —
 * the house list, the binding, the stores with their own clearing functions,
 * IndexedDB — stays on the web; it is in `after` too.
 *
 * Since 4011g these functions are adapters over the core
 * (`core/src/cards/house/purge.rs`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_purge.rs`).
 */
import { installEnv, FIXED_NOW } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-purge-4011g');
  const realIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const fw = await import('../../../src/app/lib/space-farewell');
    const pg = await import('../../../src/app/lib/space-purge');
    const ls = globalThis.localStorage;
    const NOW = FIXED_NOW;
    const S = 'space-4011-purge';
    const T = 'space-4011-keep';
    const iso = (ms: number) => new RealDate(ms).toISOString();

    const snapshot = () => {
      const out: Record<string, string> = {};
      const keys: string[] = [];
      for (let i = 0; i < ls.length; i++) keys.push(ls.key(i)!);
      for (const k of keys.sort()) out[k] = ls.getItem(k)!;
      return out;
    };
    const restore = (s: Record<string, string>) => {
      const keys: string[] = [];
      for (let i = 0; i < ls.length; i++) keys.push(ls.key(i)!);
      for (const k of keys) ls.removeItem(k);
      for (const [k, v] of Object.entries(s)) ls.setItem(k, v);
    };
    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number } = {}) => {
      clock = o.now ?? NOW;
      const seed = snapshot();
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      cases.push({ name, fn, args: argText(args), now: clock, seed, after: snapshot(), ret });
    };

    // ── the farewell's plan ─────────────────────────────────────────────────
    const ME = 'me-device', SIB = 'me-sibling';
    const m = (id: string, role = 'member', extra: Record<string, unknown> = {}) => ({ deviceId: id, displayName: id, role, roles: [role], ...extra });
    const houses = [
      { id: 'h-member', founderId: 'f1', members: [m('f1', 'founder'), m(ME), m('o1'), m('aregoland'), m('o2')], removedMembers: [{ deviceId: 'old', removedAt: iso(NOW - 86_400_000) }] },
      { id: 'h-founder', founderId: ME, members: [m(ME, 'founder'), m('o1')] },
      { id: 'h-founder-role', founderId: 'f2', members: [m('f2', 'admin'), m(ME, 'founder'), m('o1')] },
      { id: 'h-alone', founderId: 'f3', members: [m(ME), m('aregoland')] },
      { id: 'h-not-mine', founderId: 'f4', members: [m('f4', 'founder'), m('o1')] },
      { id: 'h-sibling', founderId: 'f5', members: [m('f5', 'founder'), m('my-member', 'member', { memberDevices: { devices: [{ deviceId: SIB }] } }), m('o3')] },
      { id: 'h-tomb', founderId: 'f6', members: [m('f6', 'founder'), m(ME)], removedMembers: [{ deviceId: ME, removedAt: iso(NOW - 1000) }] },
      { id: '', members: [m(ME), m('o1')] },
      null,
      { id: 'h-no-members', founderId: 'f7' },
    ];
    await add('farewell: the houses', 'planSpaceFarewell', { spaces: houses, myDeviceId: ME, nowMs: NOW }, () => fw.planSpaceFarewell(houses as never, ME, NOW));
    await add('farewell: as a sibling device', 'planSpaceFarewell', { spaces: houses, myDeviceId: SIB, nowMs: NOW }, () => fw.planSpaceFarewell(houses as never, SIB, NOW));
    await add('farewell: no device', 'planSpaceFarewell', { spaces: houses, myDeviceId: '', nowMs: NOW }, () => fw.planSpaceFarewell(houses as never, '', NOW));
    await add('farewell: the clock default', 'planSpaceFarewell', { spaces: houses.slice(0, 1), myDeviceId: ME }, () => fw.planSpaceFarewell(houses.slice(0, 1) as never, ME));
    await add('farewell: nothing', 'planSpaceFarewell', { spaces: [], myDeviceId: ME, nowMs: NOW }, () => fw.planSpaceFarewell([], ME, NOW));

    // ── the store a purge works on ──────────────────────────────────────────
    const space = {
      id: S, name: 'Haus', founderId: 'f', members: [m('f', 'founder'), m(ME)],
      channels: [{ id: `ch-global-${S}` }, { id: 'ch-a' }, null, { name: 'no id' }],
      rooms: [{ id: 'r1', channels: [{ id: 'ch-r1' }], rooms: [{ id: 'r1a', rooms: [{ id: 'r1b' }] }] }, { id: 'r2' }, null],
      reports: [{ id: 'rep-1' }, { id: 'rep-2' }, { nope: 1 }],
    };
    const other = { id: T, name: 'Bleibt', founderId: 'f', members: [m('f', 'founder'), m(ME)], channels: [{ id: 'ch-t' }], rooms: [{ id: 'rt' }], reports: [{ id: 'rep-t' }] };
    const both = (k: string) => ({ [S]: { v: k }, [T]: { v: k } });
    const rec = (sp: string, i: number, field = 'space_id') => ({ id: `${sp}-${i}`, [field]: sp });
    const full: Record<string, unknown> = {
      aregoland_spaces: [space, other],
      aregoland_spaces_order: [T, S, 'x'],
      aregoland_room_floating: { [S]: ['r1'], [T]: ['rt'] },
      aregoland_space_chats: {
        [`ch-global-${S}`]: [{ id: 'm1', mediaId: 'media-1' }, { id: 'm2', fileHash: 'h2' }, { id: 'm3', mediaId: '' }, null],
        'ch-a': [{ id: 'm4', fileHash: 'h4', mediaId: 'media-4' }],
        'ch-r1': 'not a list',
        'ch-t': [{ id: 'mt', mediaId: 'media-t' }],
      },
      aregoland_space_chat_pending_decrypt: { 'ch-a': [1], 'ch-t': [2] },
      aregoland_sender_keys: { [`ch-global-${S}`]: 'k', 'ch-r1': 'k', 'ch-t': 'k' },
      aregoland_received_sender_keys: { s1: { 'ch-a': 'x', 'ch-t': 'y' }, s2: { 'ch-a': 'x' }, s3: 'junk' },
      aregoland_space_file_consent: { 'ch-a|m4': true, 'ch-a:old': true, 'ch-t|mt': true, 'ch-ab|z': true },
      aregoland_space_appearance: both('appearance'),
      aregoland_space_versions: both('versions'),
      aregoland_space_wake_cursor: both('cursor'),
      aregoland_space_look_off: both('look'),
      aregoland_space_heartbeats: both('hb'),
      aregoland_space_gone_action_mirror: both('mirror'),
      aregoland_space_anchor_claims: both('claims'),
      aregoland_space_removal_proofs: both('proofs'),
      [`aregoland_space_tiles_${S}`]: [1], [`aregoland_space_tiles_${T}`]: [2],
      [`aregoland_room_tasks_${S}`]: [1], [`aregoland_room_task_comments_${S}`]: [1], [`aregoland_room_task_templates_${S}`]: [1],
      [`aregoland_room_task_tombstones_${S}`]: [1], [`aregoland_site_node_events_${S}`]: [1], [`aregoland_house_lines_${S}`]: [1], [`aregoland_house_lines_${T}`]: [2], [`aregoland_room_tasks_${T}`]: [2],
      'aregoland_room_tasks_pending_me:p1': [rec(S, 1), rec(T, 2), rec(S, 3, 'spaceId')],
      'aregoland_room_tasks_pending_me:p2': [rec(S, 4)],
      'aregoland_room_tasks_pending_me:p3': [rec(T, 5)],
      [`aregoland_space_delegation:${S}`]: 1, [`aregoland_space_delegation:${S}:fold`]: 1, [`aregoland_space_delegation:${S}x`]: 1, [`aregoland_space_delegation:${T}`]: 1,
      [`aregoland_space_folder_share:${S}:f1`]: 1,
      aregoland_mls_welcome_pending_r1: 1, aregoland_mls_welcome_pending_r1b: 1, aregoland_mls_welcome_pending_rt: 1,
      aregoland_booking_templates: [{ id: 'bt1', spaceId: S }, { id: 'bt2', spaceId: T }, { id: 7, spaceId: S }],
      aregoland_booking_requests: [{ id: 'q1', templateId: 'bt1' }, { id: 'q2', templateId: 'bt2' }, { id: 'q3' }, { id: 'q4', templateId: 7 }],
      aregoland_succession_notices: { [`${S}:a`]: 1, [`${S}x:b`]: 1, [`${T}:c`]: 1 },
      aregoland_space_index_files: [rec(S, 1), rec(T, 2), rec(S, 3, 'spaceId'), 'junk', null],
      aregoland_space_index_folders: [rec(T, 1)],
      aregoland_space_room_rights: [rec(S, 1)],
      aregoland_timetable_entries: [rec(S, 1, 'spaceId'), rec(T, 2, 'spaceId')],
      aregoland_held_join_responses: [rec(S, 1)],
      aregoland_house_site: [rec(S, 1), rec(T, 2)],
      aregoland_space_report_seen: { 'rep-1': 1, 'rep-t': 1, 'rep-x': 1 },
      aregoland_deleted_spaces: ['old-house'],
    };
    const seedFull = () => {
      restore({});
      for (const [k, v] of Object.entries(full)) ls.setItem(k, JSON.stringify(v));
    };

    seedFull();
    await add('purge: the house with its state', 'purgeSpaceData', { spaceId: S, opts: { space } }, () => pg.purgeSpaceData(S, { space: space as never }));
    seedFull();
    await add('purge: the state from the store', 'purgeSpaceData', { spaceId: S }, () => pg.purgeSpaceData(S));
    seedFull();
    await add('purge: without the re-creation guard', 'purgeSpaceData', { spaceId: S, opts: { keepDeletedMarker: false } }, () => pg.purgeSpaceData(S, { keepDeletedMarker: false }));
    seedFull();
    await add('purge: the other house', 'purgeSpaceData', { spaceId: T }, () => pg.purgeSpaceData(T));
    seedFull();
    await add('purge: an unknown house', 'purgeSpaceData', { spaceId: 'space-none' }, () => pg.purgeSpaceData('space-none'));
    await add('purge: no id', 'purgeSpaceData', { spaceId: '' }, () => pg.purgeSpaceData(''));
    seedFull();
    await add('purge: no state at all', 'purgeSpaceData', { spaceId: 'space-none-2', opts: { space: null } }, () => pg.purgeSpaceData('space-none-2', { space: null }));
    seedFull();
    await pg.purgeSpaceData(S);
    await add('purge: again, already gone', 'purgeSpaceData', { spaceId: S }, () => pg.purgeSpaceData(S));
    // Junk in the stores.
    restore({});
    for (const [k, v] of Object.entries({
      aregoland_spaces: [space], aregoland_spaces_order: { not: 'a list' }, aregoland_space_chats: [1, 2],
      aregoland_sender_keys: 'abc', aregoland_space_appearance: [S], aregoland_space_versions: null,
      aregoland_received_sender_keys: [{ 'ch-a': 1 }], aregoland_space_file_consent: 5, aregoland_booking_templates: { id: 'x' },
      aregoland_succession_notices: [`${S}:a`], aregoland_space_index_files: { [S]: 1 }, aregoland_space_report_seen: ['rep-1'],
      aregoland_deleted_spaces: { not: 'a list' },
    })) ls.setItem(k, JSON.stringify(v));
    ls.setItem('aregoland_space_heartbeats', '{broken');
    await add('purge: junk stores', 'purgeSpaceData', { spaceId: S }, () => pg.purgeSpaceData(S));
    restore({});
    ls.setItem('aregoland_spaces', JSON.stringify([space]));
    ls.setItem('aregoland_room_floating', JSON.stringify('a text'));
    await add('purge: the floating rooms a text', 'purgeSpaceData', { spaceId: S }, () => pg.purgeSpaceData(S));
    restore({});
    ls.setItem('aregoland_spaces', JSON.stringify([{ ...space, id: 'constructor' }]));
    ls.setItem('aregoland_space_appearance', JSON.stringify({ a: 1 }));
    await add('purge: a constructor house id', 'purgeSpaceData', { spaceId: 'constructor' }, () => pg.purgeSpaceData('constructor'));

    // ── one channel ─────────────────────────────────────────────────────────
    seedFull();
    await add('channel: one channel', 'purgeChannelData', { channelId: 'ch-a' }, () => pg.purgeChannelData('ch-a'));
    await add('channel: no id', 'purgeChannelData', { channelId: '' }, () => pg.purgeChannelData(''));

    // ── the re-creation guard ───────────────────────────────────────────────
    restore({});
    ls.setItem('aregoland_deleted_spaces', JSON.stringify(['a', S, 'b', S]));
    await add('allow again', 'allowSpaceAgain', { spaceId: S }, () => pg.allowSpaceAgain(S));
    await add('allow again: not blocked', 'allowSpaceAgain', { spaceId: S }, () => pg.allowSpaceAgain(S));
    await add('allow again: no id', 'allowSpaceAgain', { spaceId: '' }, () => pg.allowSpaceAgain(''));
    ls.setItem('aregoland_deleted_spaces', '{broken');
    await add('allow again: a broken store', 'allowSpaceAgain', { spaceId: 'a' }, () => pg.allowSpaceAgain('a'));
    ls.setItem('aregoland_deleted_spaces', JSON.stringify({ a: 1 }));
    await add('allow again: not a list', 'allowSpaceAgain', { spaceId: 'a' }, () => pg.allowSpaceAgain('a'));

    restore({});
    return {
      note: 'Card 6 house farewell and purge (4011g): every case is one web function of space-farewell.ts / space-purge.ts with its arguments (args, each JSON text), the moment (now), the whole store before (seed) and after (after), and its answer (ret).',
      cases,
    };
  } finally {
    if (realIdb) Object.defineProperty(globalThis, 'indexedDB', realIdb);
    g.Date = RealDate;
    g.fetch = realFetch;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 20) problems.push('house-purge: fewer cases than written');
  return problems;
}
