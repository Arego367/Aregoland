/**
 * The orphan sweep of chat media (4933i, part 4 of
 * `src/app/lib/chat-media.ts`, 2943/4352b): `sweepOrphanedChatMedia` with its
 * `collectReferencedMediaIds` — once a day by the swept marker, which keys
 * name a medium (every `aregoland_msg_*` history, the delivery queue's file
 * orders, the house chats and their pending-decrypt buffer), which origins
 * have a source at all, broken JSON throwing, the orphan map with its 30-day
 * grace (a broken map starts it again), what falls, and the marker written
 * before the orphan map.
 *
 * Both functions are cut from the file and run as they are (since 5656 the
 * adapter's `sweepOrphanedChatMedia` over the core part `chatmediasweep`);
 * localStorage, the media store's listing and deletion, `Date.now` and
 * `Date.parse` stand in with each step's data (`world`). What was read,
 * parsed, listed, deleted and written is recorded (`calls`). Replayed by the
 * core in `core/tests/vectors_chat_media_sweep.rs`.
 *
 * 5656: the adapter reads every key the core names before the core parses
 * them; the web before stopped at the first text that threw. Reads change
 * nothing, so in a step that threw the reads after that text are left out
 * (`cutAfterThrow`) — the replay takes the core's further reads the same way.
 */
import { readFileSync } from 'node:fs';
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/chat-media.ts';
const NOW_ISO = '2026-10-21T12:00:00.000Z';
const NOW = Date.parse(NOW_ISO);
const SWEEP_KEY = 'aregoland_chat_media_swept';
const ORPHAN_KEY = 'aregoland_chat_media_orphans';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Texts `Date.parse` reads the same in every time zone: ISO with `Z` or an offset, a date-only ISO form, or one naming GMT/UTC or an offset. */
const ZONED = /(?:Z|[+-]\d\d:?\d\d|GMT|UTC)$|^\d{4}(?:-\d\d(?:-\d\d)?)?$|GMT[+-]\d{4}$/;

type World = {
  /** The swept marker's stored value. */
  marker?: string | null;
  /** The orphan map's stored value. */
  orphans?: string | null;
  /** localStorage: key → text, in key order (`null`: listed, reads nothing). */
  store: Record<string, string | null>;
  /** The media store's ids per origin. */
  metas?: { direct?: string[]; space?: string[] };
  /** The listing or the deletion throws. */
  listFails?: boolean;
  deleteFails?: boolean;
};

export async function build() {
  const env = installEnv('chat-media-sweep-4933i');
  try {
    const src = readFileSync(FILE, 'utf-8');
    // The day and the 30-day grace stand in the core (`chat_media_sweep.rs`) since 5656.
    const sweepLines = src.includes('const SWEEP_INTERVAL_MS') ? ['const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;', 'const ORPHAN_GRACE_MS = 30 * 24 * 60 * 60 * 1000;'] : [];
    for (const line of [...sweepLines, 'localKey("aregoland_chat_media_swept"', 'localKey("aregoland_chat_media_orphans"']) {
      if (!src.includes(line)) throw new Error(`chat-media-sweep vectors: \`${line}\` is gone from ${FILE}`);
    }
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let zoneFault: string | null = null;
    let world: World = { store: {} };
    const RealDate = Date;
    class FakeDate extends RealDate {
      static now() { return NOW; }
      static parse(s: string) {
        const r = RealDate.parse(s);
        // 5655c: a text read as local time gives another number in another
        // time zone — the vectors must not depend on where they are written.
        if (Number.isFinite(r) && !ZONED.test(s.trim())) zoneFault = `chat-media-sweep vectors: \`${s}\` parses in the local time zone`;
        calls.push(['parse', s, r]);
        return r;
      }
    }
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error, Map, Set, Object, Array, Promise, TypeError, SyntaxError,
      Date: FakeDate,
      SWEEP_KEY, ORPHAN_KEY,
      SWEEP_INTERVAL_MS: DAY,
      ORPHAN_GRACE_MS: 30 * DAY,
      localStorageKeys: () => { const keys = Object.keys(world.store); calls.push(['keys', keys]); return keys; },
      readLocal: (key: string) => {
        calls.push(['read', key]);
        if (key === SWEEP_KEY) return world.marker ?? null;
        if (key === ORPHAN_KEY) return world.orphans ?? null;
        return world.store[key] ?? null;
      },
      listChatMediaMeta: async (origin: 'direct' | 'space') => {
        calls.push(['list', origin]);
        if (world.listFails) throw new Error('list refused');
        return (world.metas?.[origin] ?? []).map((id) => ({ id, origin, storedAt: 1 }));
      },
      deleteChatMedia: async (ids: string[]) => {
        calls.push(['delete', [...ids]]);
        if (world.deleteFails && ids.length > 0) throw new Error('delete refused');
      },
      writeLocalBackground: (key: string, value: string) => { calls.push(['write', key, value]); return true; },
    };
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`chat-media-sweep vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    // HEAD's scan, or the adapter's helper.
    for (const name of ['collectReferencedMediaIds', 'ask']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const sweep = fn('sweepOrphanedChatMedia')!;

    /**
     * Does this text stop the scan — broken JSON, or house chats (or their
     * buffer) that are `null` (`Object.values` throws)? A history that reads
     * nothing is `[]`; the other keys that read nothing are passed over.
     */
    const stops = (key: string, text: string | null) => {
      try {
        if (key.startsWith('aregoland_msg_')) { JSON.parse(text ?? '[]'); return false; }
        if (!text) return false;
        return JSON.parse(text) === null && key !== 'aregoland_delivery_queue';
      } catch {
        return true;
      }
    };
    /** In a step that threw, the reads after the text that stopped the scan are cut. */
    const cutAfterThrow = (trace: unknown[]) => {
      const from = trace.findIndex((c) => Array.isArray(c) && c[0] === 'keys');
      if (from < 0) return trace;
      for (let i = from + 1; i < trace.length; i++) {
        const c = trace[i] as unknown[];
        if (c[0] !== 'read') break;
        const key = c[1] as string;
        if (key !== SWEEP_KEY && key !== ORPHAN_KEY && stops(key, world.store[key] ?? null)) {
          return trace.slice(0, i + 1); // after it the adapter only read
        }
      }
      return trace;
    };

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, w: World) => {
      const start = J(w);
      world = JSON.parse(start!);
      calls = [];
      let ret: string | null;
      try {
        await sweep();
        ret = null;
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
        calls = cutAfterThrow(calls);
      }
      if (zoneFault) throw new Error(zoneFault);
      steps.push({ name, world: start, ret, calls: J(calls) });
    };

    const T = (v: unknown) => JSON.stringify(v);
    const msg = (mediaId: unknown, extra: Record<string, unknown> = {}) => ({ id: `m-${String(mediaId)}`, type: 'image', mediaId, ...extra });
    const iso = (ms: number) => new RealDate(ms).toISOString();

    // ── whether it runs ───────────────────────────────────────────────────
    const base: World = { store: { 'aregoland_msg_c1': T([msg('a')]) }, metas: { direct: ['a', 'b'] } };
    const markers: Array<[string, string | null]> = [
      ['none', null], ['empty', ''], ['garbage', 'x'], ['just now', NOW_ISO],
      ['an hour ago', iso(NOW - HOUR)], ['a moment short of a day', iso(NOW - DAY + 1)],
      ['exactly a day', iso(NOW - DAY)], ['a day and a moment', iso(NOW - DAY - 1)], ['a year ago', iso(NOW - 365 * DAY)],
      ['an hour ahead', iso(NOW + HOUR)], ['far ahead', '2999-01-01T00:00:00.000Z'],
      ['a date only, today', '2026-10-21'], ['a date only, two days ago', '2026-10-19'],
      ['a bare year', '2000Z'], ['a long number', String(NOW)], ['a local form', 'Wed Oct 21 2026 11:00:00 GMT+0000'],
      ['an invalid day', '2026-02-31T00:00:00.000Z'], ['JSON null', 'null'], ['spaces', '   '],
    ];
    for (const [what, marker] of markers) await add(`due: ${what}`, { ...base, marker });

    // ── what is referenced ────────────────────────────────────────────────
    const all = ['a', 'b', 'c', 'd', 'e', 'f'];
    const scans: Array<[string, Record<string, string | null>]> = [
      ['nothing stored', {}],
      ['one history', { 'aregoland_msg_c1': T([msg('a'), msg('b')]) }],
      ['two histories', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_msg_group-1': T([msg('c')]) }],
      ['a key without the prefix', { 'aregoland_msgs_c1': T([msg('a')]), 'x_aregoland_msg_c1': T([msg('b')]) }],
      ['the bare prefix', { 'aregoland_msg_': T([msg('a')]) }],
      ['upper case prefix', { 'AREGOLAND_MSG_c1': T([msg('a')]) }],
      ['a history reading nothing', { 'aregoland_msg_c1': null }],
      ['an empty history', { 'aregoland_msg_c1': T([]) }],
      ['a history that is an object', { 'aregoland_msg_c1': T({ x: msg('a') }) }],
      ['a history that is null', { 'aregoland_msg_c1': 'null' }],
      ['a history that is a number', { 'aregoland_msg_c1': '5' }],
      ['a history that is a text', { 'aregoland_msg_c1': T('mediaId') }],
      ['a broken history', { 'aregoland_msg_c1': '[{"mediaId":"a"' }],
      ['an empty text history', { 'aregoland_msg_c1': '' }],
      ['a broken history after a good one', { 'aregoland_msg_a': T([msg('a')]), 'aregoland_msg_b': '{' }],
      ['a broken history before the house', { 'aregoland_msg_b': '[', 'aregoland_space_chats': T({ ch: [msg('b')] }) }],
      ['odd messages', { 'aregoland_msg_c1': T([null, 3, 'x', [], true, { mediaId: null }, msg('a')]) }],
      ['falsy media ids', { 'aregoland_msg_c1': T([msg(''), msg(0), msg(false), msg(null)]) }],
      ['non-text media ids', { 'aregoland_msg_c1': T([msg(5), msg(true), msg({ a: 1 }), msg(['a'])]) }],
      ['a number id beside its text twin', { 'aregoland_msg_c1': T([msg(5)]) }],
      ['a media id with spaces', { 'aregoland_msg_c1': T([msg(' a'), msg('b ')]) }],
      ['a repeated id', { 'aregoland_msg_c1': T([msg('a'), msg('a')]), 'aregoland_msg_c2': T([msg('a')]) }],
      ['a lone surrogate id', { 'aregoland_msg_c1': '[{"mediaId":"\\ud800"},{"mediaId":"a"}]' }],
      ['an escaped id', { 'aregoland_msg_c1': '[{"mediaId":"\\u0061"}]' }],
      ['a duplicate member', { 'aregoland_msg_c1': '[{"mediaId":"b","mediaId":"a"}]' }],
      ['a deep history', { 'aregoland_msg_c1': `${'['.repeat(40)}${']'.repeat(40)}` }],
      ['white space around', { 'aregoland_msg_c1': ` \n${T([msg('a')])}\t ` }],
      // the delivery queue
      ['a file order', { 'aregoland_delivery_queue': T([{ family: 'file', order: { mediaId: 'b' } }]) }],
      ['a file order beside a history', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_delivery_queue': T([{ family: 'file', order: { mediaId: 'b' } }]) }],
      ['orders of other families', { 'aregoland_msg_c1': T([]), 'aregoland_delivery_queue': T([{ family: 'text', order: { mediaId: 'a' } }, { family: 'File', order: { mediaId: 'b' } }, { order: { mediaId: 'c' } }]) }],
      ['odd file orders', { 'aregoland_msg_c1': T([]), 'aregoland_delivery_queue': T([null, 5, { family: 'file' }, { family: 'file', order: null }, { family: 'file', order: 'x' }, { family: 'file', order: { mediaId: '' } }, { family: 'file', order: { mediaId: 7 } }, { family: 'file', order: { mediaId: 'd' } }]) }],
      ['a queue that is an object', { 'aregoland_msg_c1': T([]), 'aregoland_delivery_queue': T({ 0: { family: 'file', order: { mediaId: 'a' } } }) }],
      ['a queue that is null', { 'aregoland_msg_c1': T([]), 'aregoland_delivery_queue': 'null' }],
      ['an empty queue text', { 'aregoland_msg_c1': T([]), 'aregoland_delivery_queue': '' }],
      ['a broken queue', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_delivery_queue': '[{' }],
      // the house chats
      ['the house chats', { 'aregoland_space_chats': T({ ch1: [msg('c')], ch2: [msg('d'), msg('')] }) }],
      ['the house chats beside a history', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_space_chats': T({ ch1: [msg('c')] }) }],
      ['house chats with no channels', { 'aregoland_space_chats': T({}) }],
      ['an empty house chats text', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_space_chats': '' }],
      ['house chats that are null', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_space_chats': 'null' }],
      ['house chats that are a list', { 'aregoland_space_chats': T([[msg('c')], msg('d')]) }],
      ['house chats that are a number', { 'aregoland_space_chats': '5' }],
      ['house chats that are false', { 'aregoland_space_chats': 'false' }],
      ['house chats that are a text', { 'aregoland_space_chats': T('ab') }],
      ['broken house chats', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_space_chats': '{"ch":[' }],
      ['odd channels', { 'aregoland_space_chats': T({ ch1: null, ch2: msg('c'), ch3: 'd', ch4: [null, msg('e')], 7: [msg('f')] }) }],
      // the pending-decrypt buffer
      ['only the buffer', { 'aregoland_space_chat_pending_decrypt': T({ ch1: [msg('c')] }) }],
      ['only an empty buffer', { 'aregoland_space_chat_pending_decrypt': T({}) }],
      ['the buffer beside the house chats', { 'aregoland_space_chats': T({ ch1: [msg('c')] }), 'aregoland_space_chat_pending_decrypt': T({ ch1: [msg('d')] }) }],
      ['the buffer beside a history', { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_space_chat_pending_decrypt': T({ ch1: [msg('b')] }) }],
      ['a buffer that is null', { 'aregoland_space_chats': T({ ch1: [msg('c')] }), 'aregoland_space_chat_pending_decrypt': 'null' }],
      ['a broken buffer', { 'aregoland_space_chats': T({ ch1: [msg('c')] }), 'aregoland_space_chat_pending_decrypt': '{' }],
      ['an empty buffer text', { 'aregoland_space_chats': T({ ch1: [msg('c')] }), 'aregoland_space_chat_pending_decrypt': '' }],
      ['everything', {
        'aregoland_msg_c1': T([msg('a')]), 'other': T([msg('b')]), 'aregoland_msg_c2': T([msg('e')]),
        'aregoland_delivery_queue': T([{ family: 'file', order: { mediaId: 'b' } }]),
        'aregoland_space_chats': T({ ch1: [msg('c')] }), 'aregoland_space_chat_pending_decrypt': T({ ch1: [msg('d')] }),
      }],
    ];
    const media = { direct: ['a', 'b', 'x1', 'cm-5', '5', '\ud800'], space: ['c', 'd', 'x2', 'e'] };
    for (const [what, store] of scans) {
      await add(`scan: ${what}`, { store, metas: media });
      await add(`scan: ${what}, all seen long ago`, { store, metas: media, orphans: T(Object.fromEntries([...media.direct, ...media.space, ...all].map((id) => [id, NOW - 40 * DAY]))) });
    }

    // ── what falls ────────────────────────────────────────────────────────
    const h = { 'aregoland_msg_c1': T([msg('a')]), 'aregoland_space_chats': T({ ch1: [msg('c')] }) };
    const metas = { direct: ['a', 'o1', 'o2'], space: ['c', 's1'] };
    const seens: Array<[string, string | null]> = [
      ['no map', null],
      ['an empty map', T({})],
      ['a broken map', '{"o1":'],
      ['an empty text', ''],
      ['a list', T([NOW - 40 * DAY])],
      ['null', 'null'],
      ['a number', '5'],
      ['a text', T('o1')],
      ['fresh', T({ o1: NOW - HOUR, s1: NOW - DAY })],
      ['a moment short of the grace', T({ o1: NOW - 30 * DAY + 1, s1: NOW - 30 * DAY + 1 })],
      ['exactly the grace', T({ o1: NOW - 30 * DAY, s1: NOW - 30 * DAY })],
      ['past the grace', T({ o1: NOW - 31 * DAY, o2: NOW - 29 * DAY, s1: NOW - 100 * DAY })],
      ['in the future', T({ o1: NOW + DAY, s1: NOW + 40 * DAY })],
      ['zero', T({ o1: 0, s1: -1 })],
      ['fractions', T({ o1: NOW - 30 * DAY + 0.5, s1: NOW - 30 * DAY - 0.5 })],
      ['a named one seen before', T({ a: NOW - 40 * DAY, c: NOW - 40 * DAY, o1: NOW - HOUR })],
      ['ones no longer stored', T({ gone: NOW - 40 * DAY, gone2: NOW - HOUR, o1: NOW - HOUR })],
      ['odd values', T({ o1: null, o2: 'x', s1: true })],
      ['number texts', T({ o1: String(NOW - 40 * DAY), o2: ` ${NOW - HOUR} `, s1: '0x10' })],
      ['empty values', T({ o1: '', o2: [], s1: [null] })],
      ['wrapped numbers', T({ o1: [NOW - 40 * DAY], o2: [[NOW - HOUR]], s1: [1, 2] })],
      ['objects', T({ o1: {}, o2: { a: 1 }, s1: [{}] })],
      ['booleans', T({ o1: false, o2: true })],
      ['Infinity texts', T({ o1: 'Infinity', o2: '-Infinity' })],
      ['a duplicate member', `{"o1":${NOW - HOUR},"o1":${NOW - 40 * DAY}}`],
      ['huge numbers', `{"o1":1e400,"o2":-1e400,"s1":1e308}`],
    ];
    for (const [what, orphans] of seens) {
      await add(`decide: ${what}`, { store: h, metas, orphans });
      await add(`decide: ${what}, the deletion fails`, { store: h, metas, orphans, deleteFails: true });
    }
    const odd: Array<[string, string[], string | null]> = [
      ['inherited names', ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'o1'], null],
      ['inherited names seen long ago', ['constructor', 'toString', '__proto__', 'valueOf', 'o1'], T({ constructor: NOW - 40 * DAY, toString: NOW - HOUR, ['__proto__']: NOW - HOUR, o1: NOW - HOUR })],
      ['an own __proto__ past the grace', ['__proto__', 'o1'], `{"__proto__":${NOW - 40 * DAY},"o1":${NOW - HOUR}}`],
      ['an own __proto__ that is null', ['__proto__'], '{"__proto__":null}'],
      ['index-like ids', ['b9', '10', '2', '01', '4294967295', '4294967294', '-1', '1.5', 'a'], null],
      ['index-like ids seen', ['b9', '10', '2', 'a'], T({ 2: NOW - HOUR, b9: NOW - HOUR, 10: NOW - 40 * DAY })],
      ['a repeated id', ['o1', 'o1', 'o2'], T({ o1: NOW - 40 * DAY })],
      ['a repeated fresh id', ['o2', 'o1', 'o2'], null],
      ['the same id in both origins', ['o1'], null],
      ['a lone surrogate', ['\ud800', '\udc00x', 'o1'], '{"\\ud800":1}'],
      ['texts that need escaping', ['a"b', 'c\\d', 'e\nf', 'ü', '😀'], T({ 'a"b': NOW - 40 * DAY })],
      ['an empty id', ['', 'o1'], T({ '': NOW - 40 * DAY })],
      ['no media', [], T({ o1: NOW - HOUR })],
    ];
    for (const [what, ids, orphans] of odd) {
      const m = what.includes('both origins') ? { direct: ids, space: ids } : { direct: ids, space: [] };
      await add(`odd ids: ${what}`, { store: h, metas: m, orphans });
    }
    // Origins without a source are not listed.
    for (const [what, store] of [
      ['no histories', { 'aregoland_space_chats': T({ ch1: [] }) }],
      ['no house chats', { 'aregoland_msg_c1': T([]) }],
      ['neither', { 'other': 'x' }],
      ['only the buffer', { 'aregoland_space_chat_pending_decrypt': T({}) }],
      ['only the queue', { 'aregoland_delivery_queue': T([]) }],
    ] as Array<[string, Record<string, string>]>) {
      await add(`sources: ${what}`, { store, metas: { direct: ['o1'], space: ['s1'] }, orphans: T({ o1: NOW - 40 * DAY, s1: NOW - 40 * DAY }) });
    }
    await add('the listing fails', { store: h, metas, listFails: true });
    await add('a sweep a day after the last', { store: h, metas, marker: iso(NOW - DAY), orphans: T({ o1: NOW - 30 * DAY }) });

    return { description: 'The orphan sweep of chat media (4933i, card 0 0.134.8): chat-media.ts part 4.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; calls: string; ret: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`chat-media-sweep: no step where ${what}`); };
  any('a medium fell', steps.some((s) => /"delete",\["/.test(s.calls)));
  any('nothing fell', steps.some((s) => s.calls.includes('"delete",[]')));
  any('a sweep was not due', steps.some((s) => !s.calls.includes('"keys"')));
  any('a broken history threw', steps.some((s) => s.ret === 'throws SyntaxError'));
  any('null house chats threw', steps.some((s) => s.ret === 'throws TypeError'));
  any('the marker was written', steps.some((s) => s.calls.includes(`"write","${SWEEP_KEY}"`)));
  any('the space origin was listed', steps.some((s) => s.calls.includes('"list","space"')));
  if (steps.length < 190) problems.push(`chat-media-sweep: only ${steps.length} steps`);
  return problems;
}
