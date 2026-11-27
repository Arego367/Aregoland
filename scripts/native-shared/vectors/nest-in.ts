/**
 * What a device takes back from its Nest (4931z; `src/app/lib/p2p-manager.ts`,
 * `ingestFromNest`, `ingestFromNestBody`; 4220ba/4220bo/4353e/4354m): a
 * mail of one frame only under a tag a sender hands to a Nest; a mail of
 * several frames (`nest:frames`) only as a non-empty list whose every frame
 * is a file, moment or attachment frame with a text payload; a mail with a
 * body only with a first frame of those tags and a text payload, chunks of
 * those tags cut `b64` or `text` by a whole unit above 0 from a base object,
 * every chunk frame the base with its index and data; nothing from a room
 * without a peer; filed only when every frame said filed and at least one
 * did.
 *
 * The methods run on the real manager's prototype; `handleFrame` stands in
 * and records the opened frames it is handed, answering filed or not as the
 * scenario says. Replayed by the core in `core/tests/vectors_nest_in.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ROOM = 'a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1';

export async function build() {
  const env = installEnv('nest-in-4931z');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];
    const manager = (verdicts: Array<boolean | 'none'>, peer = true) => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const handed: unknown[] = [];
      let i = 0;
      m.conns = new Map();
      m.peerForRoom = () => (peer ? 'c1c1c1c1c1c1c1c1c1c1c1c1' : null);
      m.handleFrame = async (c: { roomId: string }, _d: unknown, opened: { text?: string }) => {
        handed.push([c.roomId, opened.text ?? null]);
        const v = verdicts[i++] ?? true;
        if (v !== 'none') (m.nestIngestVerdicts as Array<Promise<boolean>>)?.push(Promise.resolve(v));
      };
      return { m, handed };
    };
    const mail = async (name: string, tag: string, payload: string, verdicts: Array<boolean | 'none'> = [], peer = true) => {
      const { m, handed } = manager(verdicts, peer);
      const ret = await (m.ingestFromNest as (r: string, t: string, p: string) => Promise<boolean>).call(m, ROOM, tag, payload);
      steps.push({ name, kind: 'mail', tag, payload, verdicts: J(verdicts), peer, ret, handed: J(handed) });
    };
    const body = async (name: string, form: unknown, bytes: string, verdicts: Array<boolean | 'none'> = [], peer = true) => {
      const { m, handed } = manager(verdicts, peer);
      const ret = await (m.ingestFromNestBody as (r: string, f: unknown, b: Blob) => Promise<boolean>).call(m, ROOM, form, new Blob([bytes]));
      steps.push({ name, kind: 'body', form: J(form), bytes, verdicts: J(verdicts), peer, ret, handed: J(handed) });
    };

    // ── one frame ──────────────────────────────────────────────────────────
    const text = JSON.stringify({ _t: 'msg', id: 'm1', text: 'Hallo' });
    for (const tag of ['untagged:message', 'untagged:group-message', 'calendar_invite', 'mls_welcome', 'pocket_money_entry', 'group_areas', 'history_restore_chunk']) {
      await mail(`mail: ${tag}`, tag, text);
    }
    for (const tag of ['file', 'moment_start', 'id', 'msg_ack', 'nest:other', '', 'untagged:Message']) await mail(`mail refused: ${JSON.stringify(tag)}`, tag, text);
    await mail('mail: not filed', 'untagged:message', text, [false]);
    await mail('mail: no answer', 'untagged:message', text, ['none']);
    await mail('mail: no peer', 'untagged:message', text, [], false);

    // ── several frames ─────────────────────────────────────────────────────
    const F = (tag: string, p: unknown = { _t: 'x' }) => ({ tag, payload: typeof p === 'string' ? p : JSON.stringify(p) });
    const frames: Array<[string, unknown, Array<boolean | 'none'>?]> = [
      ['a file', [F('file', { _t: 'file_start', chunkId: 'f', totalChunks: 1 }), F('file', { _t: 'file_chunk', chunkId: 'f', idx: 0, data: 'QQ' })]],
      ['a group file', [F('file:group'), F('file:group')]],
      ['a moment', [F('moment_start'), F('moment_chunk'), F('moment_chunk')]],
      ['an attachment', [F('attachment_start'), F('attachment_chunk')]],
      ['one not filed', [F('file'), F('file')], [true, false]],
      ['one with no answer', [F('file'), F('file')], [true, 'none']],
      ['none answers', [F('file')], ['none']],
      ['an empty list', []],
      ['a frame of another tag', [F('file'), F('untagged:message')]],
      ['a frame whose payload is no text', [F('file'), { tag: 'file', payload: { _t: 'x' } }]],
      ['a frame that is null', [F('file'), null]],
      ['a frame that is a list', [['file', 'x']]],
      ['a frame without tag', [{ payload: 'x' }]],
      ['an object', { tag: 'file', payload: 'x' }],
      ['a number', 5],
    ];
    for (const [name, list, v] of frames) await mail(`frames: ${name}`, 'nest:frames', JSON.stringify(list), v);
    await mail('frames: not JSON', 'nest:frames', '[{kaputt');
    await mail('frames: no peer', 'nest:frames', JSON.stringify([F('file')]), [], false);

    // ── a body ─────────────────────────────────────────────────────────────
    const first = F('file', { _t: 'file_start', chunkId: 'f', size: 7 });
    const chunks = { tag: 'file', base: { _t: 'file_chunk', chunkId: 'f' }, cut: 'b64', unit: 3 };
    const B = (o: Record<string, unknown> = {}, c: Record<string, unknown> = {}) => ({ first, chunks: { ...chunks, ...c }, ...o });
    const bodies: Array<[string, unknown, string?, Array<boolean | 'none'>?]> = [
      ['a file cut b64', B()],
      ['cut as text', B({}, { cut: 'text', tag: 'moment_chunk', base: { _t: 'moment_chunk', momentId: 'mo' } })],
      ['a unit of one', B({}, { unit: 1 })],
      ['a unit larger than the body', B({}, { unit: 100 })],
      ['an empty body', B(), ''],
      ['umlauts cut as text', B({}, { cut: 'text', unit: 2 }), 'äöü'],
      ['one chunk not filed', B(), 'ABCDEFG', [true, true, false]],
      ['the first with no answer', B(), 'ABC', ['none', true]],
      ['a base with its own index and data', B({}, { base: { idx: 9, data: 'alt', _t: 'file_chunk' } })],
      ['a base that is a list', B({}, { base: ['x'] })],
      ['a base that is text', B({}, { base: 'x' })],
      ['no base', B({}, { base: null })],
      ['another cut', B({}, { cut: 'hex' })],
      ['a unit of zero', B({}, { unit: 0 })],
      ['a negative unit', B({}, { unit: -3 })],
      ['a fraction unit', B({}, { unit: 1.5 })],
      ['a unit as text', B({}, { unit: '3' })],
      ['an unsafe unit', B({}, { unit: 2 ** 53 })],
      ['a chunk tag of another kind', B({}, { tag: 'untagged:message' })],
      ['no chunks', { first }],
      ['a first of another tag', B({ first: F('calendar_invite') })],
      ['a first whose payload is no text', B({ first: { tag: 'file', payload: 5 } })],
      ['no first', B({ first: null })],
      ['no form', null],
    ];
    for (const [name, form, bytes, v] of bodies) await body(`body: ${name}`, form, bytes ?? 'ABCDEFG', v);
    await body('body: no peer', B(), 'ABC', [], false);
    return { note: 'what a device takes back from its Nest (4931z): each step one mail or one mail with a body through the real manager, the frames handed to the line and whether it counts as filed.', room: ROOM, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; ret: boolean; handed: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`nest-in: no step where ${what}`); };
  any('a mail was filed', steps.some((s) => s.ret === true));
  any('a body was cut into frames', steps.some((s) => s.name.startsWith('body:') && (JSON.parse(s.handed) as unknown[]).length > 2));
  any('a mail was refused before any frame', steps.some((s) => s.ret === false && s.handed === '[]'));
  if (steps.length < 50) problems.push(`nest-in: only ${steps.length} steps`);
  return problems;
}
