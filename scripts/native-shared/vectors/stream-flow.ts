/**
 * The live line's streamed send ways (5984s; `src/app/lib/p2p-manager.ts`,
 * `sendFile`, `sendMoment`, `sendAttachment`, `sendAvatarChunks`): each call
 * on each kind of line — no ticket, no line, not open, no keys, the unproven
 * ECDH line, the proven line, a peer without receipts or the small form, a
 * blocked peer, a file refused for good, sealing that fails, a refused or
 * complete resume point, a line that breaks while streaming, a receiver that
 * holds the medium, a room that is no pair room: whether the way asks the
 * refusal and the block, hands the file to the peer's Nest (frames or one
 * body), holds it fail-closed, seals the head and its chunks (tags, sizes,
 * the chunk it starts at, the small form), puts them on the wire, streams
 * the file, arms the receipt timer (and for how long), and what it answers.
 *
 * The methods run on the real manager's prototype; the lines, the Nest
 * hand-offs, the block and refusal lookups, the sealing, the resume point,
 * the drain and the file stream are played, the timers are caught. Long
 * payloads are logged by their head and length. Replayed by the core in
 * `core/tests/vectors_stream_flow.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
/** A payload as the log keeps it: whole up to 160 characters, else its head and its length. */
const short = (s: string) => (s.length <= 160 ? s : `${s.slice(0, 120)}…(${s.length})`);
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const PEER = 'c0aaaaaaaaaaaaaaaaaaaaaa';

type Conn = { open: boolean; key: boolean; session: boolean; delivery?: boolean; small?: boolean };
type Line = {
  name: string; conn: Conn | null; blocked?: boolean; sealThrows?: boolean; refused?: boolean; fileRefused?: boolean;
  resume?: 'refused' | 'all'; streamThrows?: boolean; holds?: boolean; noPair?: boolean;
};
const PROVEN: Conn = { open: true, key: true, session: true, delivery: true, small: true };
const LINES: Line[] = [
  { name: 'no line', conn: null },
  { name: 'a line not open', conn: { ...PROVEN, open: false } },
  { name: 'an open line without keys', conn: { ...PROVEN, key: false, session: false } },
  { name: 'the unproven ECDH line', conn: { ...PROVEN, session: false } },
  { name: 'the proven line', conn: PROVEN },
  { name: 'the proven line, a peer without receipts or the small form', conn: { ...PROVEN, delivery: false, small: false } },
  { name: 'the proven line, the peer blocked', conn: PROVEN, blocked: true },
  { name: 'the proven line, the file refused for good', conn: PROVEN, fileRefused: true },
  { name: 'the proven line, sealing fails', conn: PROVEN, sealThrows: true },
  { name: 'the proven line, the resume point refused', conn: PROVEN, resume: 'refused' },
  { name: 'the proven line, the receiver had it all', conn: PROVEN, resume: 'all' },
  { name: 'the proven line, the line breaks while streaming', conn: PROVEN, streamThrows: true },
  { name: 'the proven line, the receiver holds the medium', conn: PROVEN, holds: true },
  { name: 'the proven line, a room that is no pair room', conn: PROVEN, noPair: true },
  { name: 'no line, the peer blocked', conn: null, blocked: true },
  { name: 'no line, the file refused for good', conn: null, fileRefused: true },
  { name: 'a refused ticket', conn: PROVEN, refused: true },
];

const AT = '2026-10-01T09:00:00.000Z';
const photo = (n: number) => `data:image/jpeg;base64,${'Q'.repeat(n)}`;

export async function build() {
  const env = installEnv('stream-flow-5984s');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  const realLog = console.log;
  const realWarn = console.warn;
  const realError = console.error;
  console.log = () => undefined;
  console.warn = () => undefined;
  console.error = () => undefined;
  const realSet = globalThis.setTimeout;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: AT }));
    const M = await import('../../../src/app/lib/p2p-manager');
    const proto = M.P2PManager.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const steps: Array<Record<string, unknown>> = [];
    const settle = () => new Promise<void>((r) => realSet(r, 0));

    const moment = (id: string, media: Record<string, string>) => ({ id, groupId: 'g1', authorDeviceId: ME, text: 'schau', createdAt: AT, updatedAt: AT, recipients: [], ...media });
    type Call = { name: string; way: string; args: unknown[] };
    const CALLS: Call[] = [
      { name: 'a file as text', way: 'sendFile', args: ['aGFsbG8=', 'a.txt', 'text/plain', 'f1'] },
      { name: 'a file as a blob with its send time', way: 'sendFile', args: [new Blob(['hallo welt']), 'b.bin', 'application/octet-stream', 'f2', 1_800_000_000_000] },
      { name: 'a file with an odd send time', way: 'sendFile', args: [new Blob(['x']), 'c.bin', '', 'f3', -5] },
      { name: 'a moment with a photo', way: 'sendMoment', args: [moment('m1', { photo: photo(20_000) }), 'ob1'] },
      { name: 'a moment with its small form', way: 'sendMoment', args: [moment('m2', { video: photo(30_000) }), null, { small: photo(200), originalBytes: 22_500, kind: 'video' }] },
      { name: 'a moment from its second chunk', way: 'sendMoment', args: [moment('m3', { video: photo(30_000) }), null, null, 1] },
      { name: 'a moment from a chunk past its end', way: 'sendMoment', args: [moment('m4', { audio: photo(30_000) }), null, null, 9] },
      { name: 'a moment from an odd chunk', way: 'sendMoment', args: [moment('m5', { photo: photo(30_000) }), null, null, 1.5] },
      { name: 'a moment without a medium', way: 'sendMoment', args: [moment('m6', {}), 'ob6'] },
      { name: 'a group attachment', way: 'sendAttachment', args: [{ attachmentId: 'a1', dataUrl: photo(20_000), mime: 'image/jpeg', groupId: 'g1', senderDeviceId: ME }, 'ob7'] },
      { name: 'a task attachment', way: 'sendAttachment', args: [{ attachmentId: 'a2', dataUrl: photo(100), mime: 'image/jpeg', groupId: 't1', scope: 'task', senderDeviceId: ME }] },
      { name: 'an empty attachment', way: 'sendAttachment', args: [{ attachmentId: 'a3', dataUrl: '', mime: 'image/jpeg', groupId: 'g1', senderDeviceId: ME }] },
      { name: 'an avatar in two segments', way: 'sendAvatarChunks', args: [ME, AT, [{ idx: 0, total: 2, data: 'AAAA' }, { idx: 1, total: 2, data: 'BBBB' }]] },
      { name: 'an avatar without segments', way: 'sendAvatarChunks', args: [ME, AT, []] },
    ];

    for (const call of CALLS) {
      for (const line of LINES) {
        const log: unknown[] = [];
        const frames: string[] = [];
        const timers: number[] = [];
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        const conns = new Map<string, unknown>();
        const roomId = line.noPair ? `r-${PEER}` : [ME, PEER].sort().join(':');
        if (line.conn) {
          conns.set(roomId, {
            roomId,
            sessionKey: line.conn.key ? {} : null,
            signalSession: line.conn.session ? {} : null,
            peerDeliveryCapable: line.conn.delivery,
            peerMomentSmallCapable: line.conn.small,
            channel: { readyState: line.conn.open ? 'open' : 'connecting', bufferedAmount: 0, send: (x: string) => frames.push(short(String(x))) },
          });
        }
        m.conns = conns;
        m.pendingDeliveryAcks = new Map(); m.nestOnSilence = new Map();
        m.momentSends = new Map();
        m.momentSendsHeld = new Set();
        m.refusedFiles = new Map();
        m.peerForRoom = () => PEER;
        m.ausweis = (room: { roomId: string }, w: string) => { log.push(['ticket', w]); return line.refused ? null : room.roomId; };
        m.offerNest = async (_r: string, tag: string, payload: () => string | Promise<string>) => { log.push(['nest', tag, short(await payload())]); return 'nest'; };
        m.nestFileFrames = async (_b: Blob, tag: string, meta: () => Promise<string> | string, chunk: (idx: number, data: string) => string) => [{ tag, payload: await meta() }, { tag, payload: chunk(0, 'd0') }];
        m.offerNestFrames = async (_r: string, receipt: unknown, build: () => Promise<Array<{ tag: string; payload: string }> | null>, bodyForm?: () => Promise<{ first: { tag: string; payload: string }; chunks: unknown; blob: Blob } | null>) => {
          const fs = await build();
          const body = bodyForm ? await bodyForm() : null;
          log.push(['nestFrames', J(receipt), J(fs && fs.map((f) => ({ tag: f.tag, payload: short(f.payload) }))),
            J(body && { first: { tag: body.first.tag, payload: short(body.first.payload) }, chunks: body.chunks, size: body.blob.size })]);
          return 'nestFrames';
        };
        m.isBlockedRoom = () => { log.push(['blockAsk']); return !!line.blocked; };
        m.isFileRefused = (_r: string, id: string) => { log.push(['refusedAsk', id]); return line.fileRefused ? { at: 1 } : null; };
        let seals = 0;
        m.encryptForConn = async (_c: unknown, plain: string, tag: string) => {
          log.push(['seal', tag, short(plain)]);
          if (line.sealThrows) throw new Error('played: sealing fails');
          seals++;
          if (line.streamThrows && seals > 1) throw new Error('played: the line breaks');
          return `S:${plain}`;
        };
        m.awaitSendDrain = async () => {
          log.push(['drain']);
          if (line.holds) for (const id of (m.momentSends as Map<string, string>).keys()) (m.momentSendsHeld as Set<string>).add(id);
        };
        m.awaitResumePoint = async (_r: string, id: string, size: number) => {
          log.push(['resume', id, size]);
          return line.resume === 'refused' ? -1 : line.resume === 'all' ? 1 : 0;
        };
        m.streamFileChunks = async (_c: unknown, _b: Blob, total: number, from: number, tag: string, mk: (idx: number, data: string) => string, label?: string) => {
          log.push(['stream', total, from, tag, mk(0, 'd0'), label ?? null]);
          if (line.streamThrows) throw new Error('played: the line breaks');
        };
        (globalThis as Record<string, unknown>).setTimeout = (_fn: () => void, ms: number) => { timers.push(ms); return 0; };
        let said: unknown;
        try {
          const first = call.way === 'sendAvatarChunks' ? roomId : { roomId };
          said = await (proto[call.way] as (...a: unknown[]) => Promise<unknown>).call(m, first, ...call.args);
        } catch (e) {
          said = `throws ${(e as Error).message}`;
        } finally {
          (globalThis as Record<string, unknown>).setTimeout = realSet;
        }
        await settle();
        await settle();
        steps.push({
          name: `${call.name} on ${line.name}`, way: call.way, call: call.name, line: line.name,
          said: J(said), log: J(log), frames: J(frames), timers: J(timers), armed: J([...(m.pendingDeliveryAcks as Map<string, unknown>).keys()]),
        });
      }
    }
    // 5984e: the Nest hand-off's own rules — its numbers, the medium limit,
    // the gate, whether the frames are read and the steps in their order.
    const nh = await import('../../../src/app/lib/nest-handoff');
    const nestRules = {
      numbers: ((n) => J({ mediaMaxBytes: n.mediaMaxBytes, bodyRetryMs: n.bodyRetryMs }))(nh.nestNumbers()),
      fits: [0, 1, 8 * 1024 * 1024 - 1, 8 * 1024 * 1024, 8 * 1024 * 1024 + 0.5, 8 * 1024 * 1024 + 1, 1e12, -1, NaN].map((bytes) => ({ bytes: Number.isFinite(bytes) ? bytes : String(bytes), ret: J(nh.nestFits(bytes)) })),
      mayHand: ([['aa:bb', undefined], ['aa:bb', 0], ['aa:bb', 1], ['aa:bb', 3], ['group-1', undefined], ['group-1', 2], ['', undefined], [':', 1]] as Array<[string, number | undefined]>)
        .map(([roomId, receipts]) => ({ roomId, receipts: receipts ?? null, ret: J(nh.nestMayHand(roomId, receipts)) })),
      read: [[false, false], [true, false], [false, true], [true, true]].map(([theirNest, myNest]) => ({ theirNest, myNest, ret: J(nh.nestReadFrames({ theirNest, myNest })) })),
      steps: [] as Array<Record<string, unknown>>,
    };
    for (const theirNest of [false, true]) for (const myNest of [false, true]) for (const framesFit of [false, true]) for (const bodyForm of [false, true]) for (const theirLine of [false, true]) {
      nestRules.steps.push({ theirNest, myNest, framesFit, bodyForm, theirLine, ret: J(nh.nestSteps({ theirNest, myNest, framesFit, bodyForm, theirLine })) });
    }
    return { note: 'the live line\'s streamed send ways (5984s): each call on each kind of line — ticket, refusal, block, Nest hand-off (frames or one body), fail-closed hold, the head and its chunks sealed, the wire, the stream, the receipt timer and the answer; and the Nest hand-off\'s own rules (5984e).', steps, nestRules };
  } finally {
    (globalThis as Record<string, unknown>).setTimeout = realSet;
    console.log = realLog;
    console.warn = realWarn;
    console.error = realError;
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; way: string; line: string; said?: string; log?: string; frames?: string; timers?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`stream-flow: no step where ${what}`); };
  any('a file armed the longer timer', steps.some((s) => s.way === 'sendFile' && s.timers === '[30000]'));
  any('a file the receiver had armed no timer', steps.some((s) => s.way === 'sendFile' && s.line.endsWith('had it all') && s.timers === '[]' && s.said === 'true'));
  any('a file went to a Nest as frames', steps.some((s) => s.way === 'sendFile' && (s.log ?? '').includes('nestFrames')));
  any('a moment went to a Nest', steps.some((s) => s.way === 'sendMoment' && (s.log ?? '').includes('nestFrames')));
  // The small form is one chunk where the original takes three (the head itself is logged shortened).
  const chunks = (s: { log?: string }) => ((s.log ?? '').match(/"moment_chunk"/g) ?? []).length;
  any('a moment went in its small form', steps.some((s) => s.name === 'a moment with its small form on the proven line' && chunks(s) === 1)
    && steps.some((s) => s.name === 'a moment with its small form on the proven line, a peer without receipts or the small form' && chunks(s) === 3));
  any('an attachment went in chunks', steps.some((s) => s.way === 'sendAttachment' && (s.log ?? '').includes('attachment_chunk')));
  any('an avatar went in segments', steps.some((s) => s.way === 'sendAvatarChunks' && (s.frames ?? '').includes('avatarChunk')));
  any('a blocked peer got no avatar', steps.some((s) => s.way === 'sendAvatarChunks' && s.line.endsWith('the peer blocked') && s.frames === '[]'));
  any('a file was streamed', steps.some((s) => (s.log ?? '').includes('"stream"')));
  if (steps.length < 200) problems.push(`stream-flow: only ${steps.length} steps`);
  const nr = (doc as { nestRules?: { steps: Array<{ ret: string }> } }).nestRules;
  if (!nr || !nr.steps.some((s) => s.ret.includes('myFramesElseBody')) || !nr.steps.some((s) => s.ret.includes('theirBody'))) problems.push('stream-flow: the Nest steps grid misses a step');
  return problems;
}
