/**
 * The migration of inline chat media (4933i, part 3 of
 * `src/app/lib/chat-media.ts`, 1445/1685/2943): `migrateInlineChatMedia` —
 * the marker, which `aregoland_msg_*` histories carry `fileData`, the moved
 * messages laid onto the CURRENT history by id (messages that landed in
 * between stay, id-less ones stay inline), the house chats per channel, and
 * when the run counts as complete (a refused store, a refused history write or
 * a broken history keeps the marker down).
 *
 * The function is cut from the file and run as it is, together with the
 * file's own `externalizeMedia`; localStorage, the media store, the ids and
 * the clock stand in with each step's data (`world`). What was read,
 * externalized (with what came back), written and marked is recorded
 * (`calls`); a written history as its parsed value. Replayed by the core in
 * `core/tests/vectors_chat_media_migration.rs`.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/chat-media.ts';
const NOW_ISO = '2026-10-21T12:00:00.000Z';
const MARKER = 'aregoland_chat_media_migrated';
const HOUSE = 'aregoland_space_chats';

type World = {
  /** The marker's stored value. */
  marker?: string | null;
  /** localStorage: key → text, in key order (`null`: listed, nothing read). */
  store: Record<string, string | null>;
  /** What a history reads on its second read — landed in between. */
  between?: Record<string, string>;
  /** DataURLs (or `*` for every medium) the media store refuses. */
  refuse?: string[];
  /** Keys whose write is refused. */
  unwritable?: string[];
};

class FakeDate {
  toISOString() { return NOW_ISO; }
}

export async function build() {
  const env = installEnv('chat-media-migration-4933i');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: World = { store: {} };
    let reads: Record<string, number> = {};
    let ids = 0;
    let depth = 0;
    const refused = (what: string) => (world.refuse ?? []).includes('*') || (world.refuse ?? []).includes(what);
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error, Map, Set, Object, Array, Promise, Blob, TypeError,
      Date: FakeDate,
      BLOB_MEDIA_MIN_BYTES: 8 * 1024 * 1024,
      MIGRATION_KEY: MARKER,
      localStorageKeys: () => { const keys = Object.keys(world.store); calls.push(['keys', keys]); return keys; },
      readLocal: (key: string) => {
        calls.push(['read', key]);
        if (key === MARKER) return world.marker ?? null;
        reads[key] = (reads[key] ?? 0) + 1;
        if (reads[key] === 2 && world.between && key in world.between) world.store[key] = world.between[key];
        return world.store[key] ?? null;
      },
      movedLocalKey: (key: string) => key,
      writeLocal: (key: string, text: string) => {
        const ok = !(world.unwritable ?? []).includes(key);
        calls.push(['write', key, JSON.parse(text), ok]);
        if (ok) world.store[key] = text;
        return ok;
      },
      writeLocalBackground: (key: string, value: string) => { calls.push(['marker', key, value]); return true; },
      newChatMediaId: () => `cm-${++ids}`,
      chatMediaKindOf: (type: string | undefined, mime: string | undefined) => `${type ?? '-'}|${mime ?? '-'}`,
      blobToDataUrl: async (b: { size?: number }, mime?: string) => `data:${mime ?? ''};base64,B${String(b.size)}`,
      putChatMedia: async (m: { dataUrl: string }) => {
        calls.push(['put', m]);
        if (refused(m.dataUrl)) throw new Error('store refused');
      },
      putChatMediaBlob: async (a: unknown) => {
        calls.push(['putBlob', a]);
        if (refused('blob')) throw new Error('store refused');
      },
      noteStoreRefused: () => { calls.push(['noted']); },
    };
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`chat-media-migration vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    for (const name of ['ask', 'carrierOf', 'shapesOf']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const externalize = fn('externalizeMedia')!;
    scope.externalizeMedia = async (m: unknown, origin: string) => {
      if (depth > 0) return externalize(m, origin);
      depth++;
      const at = calls.length;
      try {
        const r = await externalize(m, origin);
        calls.splice(at, 0, ['externalize', m, origin, { ok: r }]);
        return r;
      } catch (e) {
        calls.splice(at, 0, ['externalize', m, origin, { throws: (e as Error).name }]);
        throw e;
      } finally {
        depth--;
      }
    };
    const migrate = fn('migrateInlineChatMedia')!;

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, w: World) => {
      const start = J(w);
      world = JSON.parse(start!);
      calls = [];
      reads = {};
      ids = 0;
      let ret: string | null;
      try {
        await migrate();
        ret = null;
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: 'migrate', world: start, ret, calls: J(calls), store: J(world.store) });
    };

    const T = (v: unknown) => JSON.stringify(v);
    const img = (id: unknown, data = 'data:image/png;base64,AAA', extra: Record<string, unknown> = {}) => ({ id, type: 'image', fileData: data, fileName: 'a.png', ...extra });
    const txt = (id: unknown) => ({ id, type: 'text', text: `hello ${String(id)}` });

    // ── whether it runs ───────────────────────────────────────────────────
    const one = { 'aregoland_msg_c1': T([img('m1')]) };
    for (const marker of [null, '', NOW_ISO, 'x', '0', 'false']) {
      await add(`marker ${J(marker)}`, { marker, store: { ...one } });
    }

    // ── which histories ───────────────────────────────────────────────────
    const keyed: Array<[string, Record<string, string | null>]> = [
      ['nothing stored', {}],
      ['one history with a medium', { ...one }],
      ['a key without the prefix', { 'aregoland_msgs_c1': T([img('m1')]), 'x_aregoland_msg_c1': T([img('m2')]) }],
      ['the bare prefix', { 'aregoland_msg_': T([img('m1')]) }],
      ['upper case prefix', { 'AREGOLAND_MSG_c1': T([img('m1')]) }],
      ['a history without media', { 'aregoland_msg_c1': T([txt('t1'), txt('t2')]) }],
      ['an empty history', { 'aregoland_msg_c1': T([]) }],
      ['a listed key reading nothing', { 'aregoland_msg_c1': null }],
      ['a history that is an object', { 'aregoland_msg_c1': T({ id: 'm1', fileData: 'data:x' }) }],
      ['a history that is a text', { 'aregoland_msg_c1': T('fileData') }],
      ['a history that is null', { 'aregoland_msg_c1': 'null' }],
      ['a history that is a number', { 'aregoland_msg_c1': '5' }],
      ['a broken history', { 'aregoland_msg_c1': '[{"id":"m1","fileData":"data:x"' }],
      ['an empty text', { 'aregoland_msg_c1': '' }],
      ['two histories, one broken', { 'aregoland_msg_a': '{', 'aregoland_msg_b': T([img('m1')]) }],
      ['null messages around a medium', { 'aregoland_msg_c1': T([null, 3, 'x', img('m1'), [], true]) }],
      ['a falsy fileData', { 'aregoland_msg_c1': T([{ id: 'm1', fileData: '' }, { id: 'm2', fileData: 0 }, { id: 'm3', fileData: null }, { id: 'm4', fileData: false }]) }],
      ['a fileData that is a number', { 'aregoland_msg_c1': T([{ id: 'm1', fileData: 5 }]) }],
      ['a fileData that is an object', { 'aregoland_msg_c1': T([{ id: 'm1', fileData: { a: 1 } }, img('m2')]) }],
      ['a fileData that is true', { 'aregoland_msg_c1': T([{ id: 'm1', fileData: true }]) }],
      ['bare base64', { 'aregoland_msg_c1': T([img('m1', 'AAAA', { fileMime: 'image/jpeg' }), img('m2', 'BBBB')]) }],
      ['a medium with a media id already', { 'aregoland_msg_c1': T([img('m1', 'data:x', { mediaId: 'cm-old' })]) }],
      ['a medium with an empty media id', { 'aregoland_msg_c1': T([img('m1', 'data:x', { mediaId: '' })]) }],
      ['a medium with a blob object', { 'aregoland_msg_c1': T([img('m1', 'data:x', { fileBlob: {} })]) }],
      ['a medium with a small blob object', { 'aregoland_msg_c1': T([img('m1', 'data:x', { fileBlob: { size: 3 }, fileMime: 'image/gif' })]) }],
      ['many histories', {
        'aregoland_msg_a': T([txt('t1'), img('m1'), txt('t2')]),
        'other': T([img('o1')]),
        'aregoland_msg_b': T([img('m2', 'data:audio/webm;base64,Q', { type: 'voice' }), img('m3', 'data:video/mp4;base64,Q', { type: 'file' })]),
        'aregoland_msg_c': T([txt('t3')]),
      }],
    ];
    for (const [what, store] of keyed) {
      await add(`histories: ${what}`, { store });
      await add(`histories: ${what}, the store refuses all`, { store, refuse: ['*'] });
    }

    // ── laying the moved ones back ────────────────────────────────────────
    const ided: Array<[string, unknown[]]> = [
      ['ids', [img('m1'), txt('t1'), img('m2', 'data:b')]],
      ['no id', [img(undefined), img('m2', 'data:b')]],
      ['a number id', [img(7), img('m2', 'data:b')]],
      ['an empty id', [img(''), img('m2', 'data:b')]],
      ['a null id', [img(null)]],
      ['an object id', [img({ a: 1 })]],
      ['the same id twice', [img('m1', 'data:a'), img('m1', 'data:b')]],
      ['the same id, the second refused', [img('m1', 'data:a'), img('m1', 'data:refuse')]],
      ['the same id, the first refused', [img('m1', 'data:refuse'), img('m1', 'data:b')]],
      ['one refused among three', [img('m1', 'data:a'), img('m2', 'data:refuse'), img('m3', 'data:c')]],
      ['an id like a key', [img('__proto__'), img('constructor', 'data:b')]],
    ];
    const betweens: Array<[string, (msgs: unknown[]) => string | undefined]> = [
      ['nothing in between', () => undefined],
      ['a text landed', (m) => T([...m, txt('t9')])],
      ['a medium landed', (m) => T([...m, img('m9', 'data:new')])],
      ['a message removed', (m) => T(m.slice(1))],
      ['reordered', (m) => T([...m].reverse())],
      ['an entry already moved elsewhere', (m) => T(m.map((x) => (x && typeof x === 'object' && 'fileData' in x ? { ...(x as object), fileData: undefined, mediaId: 'cm-elsewhere' } : x)))],
      ['an entry lost its bytes', (m) => T(m.map((x, i) => (i === 0 && x && typeof x === 'object' ? { ...(x as object), fileData: '' } : x)))],
      ['emptied', () => T([])],
      ['no longer a list', () => T({ a: 1 })],
      ['null', () => 'null'],
      ['broken', () => '[{'],
      ['gone', () => ''],
    ];
    for (const [what, msgs] of ided) {
      for (const [bwhat, b] of betweens) {
        const between = b(msgs);
        const w: World = { store: { 'aregoland_msg_c1': T(msgs) }, refuse: ['data:refuse'] };
        if (between !== undefined) w.between = { 'aregoland_msg_c1': between };
        await add(`lay: ${what}, ${bwhat}`, w);
      }
      await add(`lay: ${what}, the write refused`, { store: { 'aregoland_msg_c1': T(msgs) }, refuse: ['data:refuse'], unwritable: ['aregoland_msg_c1'] });
    }
    await add('lay: the write of one history of two refused', {
      store: { 'aregoland_msg_a': T([img('m1')]), 'aregoland_msg_b': T([img('m2', 'data:b')]) }, unwritable: ['aregoland_msg_a'],
    });
    await add('lay: a gone history read back as nothing', { store: { 'aregoland_msg_c1': T([img('m1')]) }, between: { 'aregoland_msg_c1': 'null' } });

    // ── house chats ───────────────────────────────────────────────────────
    const houses: Array<[string, string | null]> = [
      ['none', null],
      ['empty text', ''],
      ['no channels', T({})],
      ['a channel without media', T({ ch1: [txt('t1')] })],
      ['a channel with a medium', T({ ch1: [txt('t1'), img('h1'), img(undefined, 'data:z')] })],
      ['two channels, one with media', T({ ch1: [txt('t1')], ch2: [img('h2')] })],
      ['two channels with media', T({ ch1: [img('h1')], ch2: [img('h2', 'data:b'), txt('t2')] })],
      ['a medium with a media id', T({ ch1: [img('h1', 'data:x', { mediaId: 'cm-old' })] })],
      ['a channel that is no list', T({ ch1: { id: 'h1', fileData: 'data:x' }, ch2: [img('h2')] })],
      ['a channel that is null', T({ ch1: null, ch2: [img('h2')] })],
      ['a null message in a moving channel', T({ ch1: [img('h1'), null] })],
      ['a null message in a quiet channel', T({ ch1: [null, txt('t1')], ch2: [img('h2')] })],
      ['a fileData that is a number', T({ ch1: [{ id: 'h1', fileData: 5 }] })],
      ['an earlier channel then a broken one', T({ ch1: [img('h1')], ch2: [img('h2'), null] })],
      ['numeric channel names', T({ 2: [img('h2')], 1: [img('h1')], b: [img('hb')] })],
      ['a list', T([[img('h1')], [txt('t1')]])],
      ['null', 'null'],
      ['a number', '5'],
      ['a text', T('abc')],
      ['broken', '{"ch1":['],
    ];
    for (const [what, raw] of houses) {
      const store: Record<string, string | null> = raw === null ? {} : { [HOUSE]: raw };
      await add(`house: ${what}`, { store });
      await add(`house: ${what}, the store refuses all`, { store, refuse: ['*'] });
      await add(`house: ${what}, refuses one`, { store, refuse: ['data:b'] });
      await add(`house: ${what}, the write refused`, { store, unwritable: [HOUSE] });
      await add(`house: ${what}, beside a history`, { store: { ...store, 'aregoland_msg_c1': T([img('m1')]) } });
    }

    // ── the whole run ─────────────────────────────────────────────────────
    const full = {
      'aregoland_msg_a': T([img('m1'), txt('t1')]),
      [HOUSE]: T({ ch1: [img('h1', 'data:b')] }),
      'aregoland_msg_b': T([img('m2', 'data:c')]),
    };
    for (const refuse of [[], ['*'], ['data:b'], ['data:c'], ['data:image/png;base64,AAA'], ['blob']]) {
      for (const unwritable of [[], ['aregoland_msg_a'], [HOUSE], ['aregoland_msg_b', HOUSE]]) {
        await add(`run: refuse ${J(refuse)}, unwritable ${J(unwritable)}`, { store: { ...full }, refuse, unwritable });
      }
    }

    return { description: 'The migration of inline chat media (4933i, card 0 0.134.8): chat-media.ts part 3.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`chat-media-migration: no step where ${what}`); };
  any('the marker was set', steps.some((s) => s.calls.includes('"marker"')));
  any('the marker stayed down after a medium was moved', steps.some((s) => s.calls.includes('"write"') && !s.calls.includes('"marker"')));
  any('a set marker ran nothing', steps.some((s) => !s.calls.includes('"keys"')));
  any('a history landed in between', steps.some((s) => s.name.includes('landed') && s.calls.includes('"write"')));
  any('a house chat was written', steps.some((s) => s.calls.includes(`"write","${HOUSE}"`)));
  any('an externalize threw', steps.some((s) => s.calls.includes('"throws"')));
  if (steps.length < 300) problems.push(`chat-media-migration: only ${steps.length} steps`);
  return problems;
}
