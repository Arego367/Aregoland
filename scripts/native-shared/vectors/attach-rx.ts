/**
 * The live line's attachment buffers (4931u; `src/app/lib/p2p-manager.ts`,
 * the `attachment_start` branch of `registerStartBuffer`,
 * `absorbAttachmentChunk`, `sweepAttachmentBuffers`; 11.20/2944e #2/2950q):
 * which heads open a buffer (the envelope and inner type, the head reader's
 * id form, wire ids, mime, kind, chunk count 1…600, receipt id), the
 * container's admission (asked always, a refusal opens nothing), the cap of
 * 8 per line after idle ones went, the same attachment again starting empty,
 * every chunk (too long, exactly the bound, no text, another type or
 * attachment, outside the count, not whole, twice, an empty one, the last one
 * filing and acknowledging) and the idle sweep after 5 minutes.
 *
 * Each scenario is a list of operations on the real manager's prototype with
 * a played clock; after every operation the buffers and what was asked,
 * filed and acknowledged are recorded. Replayed by the core in
 * `core/tests/vectors_attach_rx.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ROOM = 'a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM2 = 'b2b2b2b2b2b2b2b2b2b2b2b2:c1c1c1c1c1c1c1c1c1c1c1c1';
const ID = 'att-0123456789abcdef0123';
const id = (n: number) => `att-${n.toString(16).padStart(20, '0')}`;
/** The container that refuses the sender. */
export const REFUSED_GROUP = 'g-refuse';

type Op =
  | { op: 'start'; room?: string; t?: string; text: string }
  | { op: 'chunk'; room?: string; text: string }
  | { op: 'sweep' }
  | { op: 'tick'; ms: number };

const head = (over: Record<string, unknown> = {}) => JSON.stringify({ _t: 'attachment_start', attachmentId: ID, senderDeviceId: 'dev-a', groupId: 'g1', mime: 'image/jpeg', totalChunks: 3, ...over });
const part = (over: Record<string, unknown>) => JSON.stringify({ _t: 'attachment_chunk', attachmentId: ID, ...over });
const S = (over: Record<string, unknown> = {}, extra: Partial<Op> = {}): Op => ({ op: 'start', text: head(over), ...extra } as Op);
const C = (idx: unknown, data: unknown = 'A', over: Record<string, unknown> = {}): Op => ({ op: 'chunk', text: part({ idx, data, ...over }) });

export async function build() {
  const env = installEnv('attach-rx-4931u');
  const realNow = Date.now;
  let clock = 1_800_000_000_000;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const M = await import('../../../src/app/lib/p2p-manager');
    Date.now = () => clock;
    const steps: Array<Record<string, unknown>> = [];

    const run = async (name: string, ops: Op[]) => {
      const at = clock;
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      let log: unknown[] = [];
      m.attachmentBuffers = new Map();
      m.attachmentAdmitCb = (room: string, h: { groupId: string }) => { log.push(['admit', room, h]); return h.groupId !== REFUSED_GROUP; };
      m.attachmentCb = (room: string, info: unknown) => { log.push(['file', room, info]); return { filed: 'yes' }; };
      m.ackWhenFiled = (room: string, ids: string[]) => log.push(['ack', room, ids]);
      m.awaitRxOverrun = async () => { log.push(['overrun']); };
      const after: unknown[] = [];
      for (const o of ops) {
        let ret: unknown = null;
        if (o.op === 'start') ret = (m.registerStartBuffer as (c: unknown, t: unknown, text: string) => unknown).call(m, { roomId: o.room ?? ROOM }, o.t ?? 'attachment_start', o.text) === null ? null : 'buffer';
        else if (o.op === 'chunk') await (m.absorbAttachmentChunk as (c: unknown, text: string) => Promise<void>).call(m, { roomId: o.room ?? ROOM }, o.text);
        else if (o.op === 'sweep') (m.sweepAttachmentBuffers as () => void).call(m);
        else clock += o.ms;
        after.push(structuredClone({ ret, log, buffers: [...(m.attachmentBuffers as Map<string, unknown>).entries()] }));
        log = [];
      }
      steps.push({ name, start: at, ops: J(ops), after: J(after) });
    };
    // The clock each scenario starts on is recorded (`start`); scenarios move it forward.

    // ── heads ──────────────────────────────────────────────────────────────
    const heads: Array<[string, Op]> = [
      ['a group head', S()],
      ['a task head', S({ scope: 'task' })],
      ['a group kind', S({ scope: 'group' })],
      ['another kind', S({ scope: 'house' })],
      ['a receipt id', S({ _ob: 'ob-1' })],
      ['a malformed receipt id', S({ _ob: '' })],
      ['a receipt id that is no text', S({ _ob: 7 })],
      ['an id in capitals', S({ attachmentId: 'att-0123456789ABCDEF0123' })],
      ['an id too short', S({ attachmentId: 'att-0123' })],
      ['no id', S({ attachmentId: undefined })],
      ['a mime without a side', S({ mime: 'image' })],
      ['a mime with a space', S({ mime: 'image/ jpeg' })],
      ['no mime', S({ mime: undefined })],
      ['an empty sender', S({ senderDeviceId: '' })],
      ['a sender with a control character', S({ senderDeviceId: 'dev\u0001a' })],
      ['a sender with a lone surrogate', S({ senderDeviceId: 'dev-\ud800' })],
      ['a container of 200', S({ groupId: 'g'.repeat(200) })],
      ['a container of 201', S({ groupId: 'g'.repeat(201) })],
      ['a zero count', S({ totalChunks: 0 })],
      ['one chunk', S({ totalChunks: 1 })],
      ['600 chunks', S({ totalChunks: 600 })],
      ['601 chunks', S({ totalChunks: 601 })],
      ['four billion chunks', S({ totalChunks: 4_000_000_000 })],
      ['a fraction count', S({ totalChunks: 2.5 })],
      ['a text count', S({ totalChunks: '3' })],
      ['another inner type', S({ _t: 'moment_start' })],
      ['another envelope', S({}, { t: 'moment_chunk' })],
      ['not JSON', { op: 'start', text: '{kaputt' }],
      ['a list', { op: 'start', text: '[1,2]' }],
      ['a refused container', S({ groupId: REFUSED_GROUP })],
      ['a refused container with a receipt id', S({ groupId: REFUSED_GROUP, _ob: 'ob-1' })],
    ];
    for (const [name, op] of heads) await run(`head: ${name}`, [op]);

    // ── the line's cap ─────────────────────────────────────────────────────
    const eight = Array.from({ length: 8 }, (_, i) => S({ attachmentId: id(i + 1) }));
    await run('cap: a ninth head is refused', [...eight, S({ attachmentId: id(9) })]);
    await run('cap: a ninth refused container is asked too', [...eight, S({ attachmentId: id(9), groupId: REFUSED_GROUP })]);
    await run('cap: one of the eight again starts empty', [...eight, { op: 'chunk', text: part({ attachmentId: id(3), idx: 0, data: 'A' }) }, S({ attachmentId: id(3) })]);
    await run('cap: another line is not counted', [...eight, S({ attachmentId: id(9) }, { room: ROOM2 })]);
    await run('cap: idle ones go first', [...eight, { op: 'tick', ms: 5 * 60_000 }, S({ attachmentId: id(9) }), { op: 'tick', ms: 1 }, S({ attachmentId: id(10) })]);
    await run('cap: a fresh chunk keeps its buffer', [...eight, { op: 'tick', ms: 4 * 60_000 }, { op: 'chunk', text: part({ attachmentId: id(2), idx: 0, data: 'A' }) }, { op: 'tick', ms: 60_001 }, S({ attachmentId: id(9) }), S({ attachmentId: id(10) })]);
    await run('cap: the same again', [S(), C(0), S({ totalChunks: 2 })]);

    // ── chunks ─────────────────────────────────────────────────────────────
    const chunks: Array<[string, Op[]]> = [
      ['in order', [S(), C(0, 'AAA'), C(1, 'BBB'), C(2, 'CC')]],
      ['in order with a receipt id', [S({ _ob: 'ob-1' }), C(0), C(1), C(2)]],
      ['a task attachment', [S({ scope: 'task', totalChunks: 1 }), C(0, 'data:image/jpeg;base64,AA')]],
      ['out of order', [S(), C(2, 'C'), C(0, 'A'), C(1, 'B')]],
      ['twice', [S(), C(0, 'A'), C(0, 'X'), C(1), C(2)]],
      ['an empty one twice', [S(), C(0, ''), C(0, 'A'), C(1)]],
      ['outside the count', [S(), C(3), C(-1), C(1)]],
      ['not whole', [S(), C(1.5), C('1'), C(null), C(undefined)]],
      ['too long', [S({ totalChunks: 1 }), C(0, 'A'.repeat(16_001))]],
      ['exactly the bound', [S({ totalChunks: 1 }), C(0, 'A'.repeat(16_000))]],
      ['no text', [S(), C(0, 12), C(1, null)]],
      ['another type', [S(), { op: 'chunk', text: JSON.stringify({ _t: 'moment_chunk', attachmentId: ID, idx: 0, data: 'A' }) }]],
      ['another attachment', [S(), C(0, 'A', { attachmentId: id(5) })]],
      ['another line', [S(), { op: 'chunk', room: ROOM2, text: part({ idx: 0, data: 'A' }) }]],
      ['no buffer', [C(0)]],
      ['after the last', [S({ totalChunks: 1 }), C(0), C(0)]],
      ['a lone surrogate in the data', [S({ totalChunks: 1 }), C(0, 'x\udc00')]],
    ];
    for (const [name, ops] of chunks) await run(`chunks: ${name}`, ops);

    // ── the idle sweep ─────────────────────────────────────────────────────
    await run('sweep: the old first, then all', [S({ attachmentId: id(1) }), { op: 'tick', ms: 60_000 }, S({ attachmentId: id(2) }), { op: 'tick', ms: 4 * 60_000 }, { op: 'sweep' }, { op: 'tick', ms: 1 }, { op: 'sweep' }, { op: 'tick', ms: 60_000 }, { op: 'sweep' }]);
    return { note: 'the live line\'s attachment buffers (4931u): each step a list of operations on the real manager with a played clock, after each the buffers and what was asked, filed and acknowledged.', refusedGroup: REFUSED_GROUP, steps };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; after: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`attach-rx: no step where ${what}`); };
  any('an attachment was filed', steps.some((s) => s.after.includes('"file"')));
  any('an attachment was acknowledged', steps.some((s) => s.after.includes('"ack"')));
  any('a head was refused at the cap', steps.some((s) => s.name.startsWith('cap: a ninth')));
  if (steps.length < 50) problems.push(`attach-rx: only ${steps.length} steps`);
  return problems;
}
