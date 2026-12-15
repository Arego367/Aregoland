/**
 * The live line's group fan-outs (5984r; `src/app/lib/p2p-manager.ts`,
 * `sendGroupText`, `sendGroupEvent`, `sendGroupFile`): for one member on each
 * kind of line — no ticket, no line, not open, no keys, the unproven ECDH line,
 * the proven line, a blocked member, a member who refused the file for good,
 * one without group receipts, sealing that fails, a refused resume point, a
 * line that breaks while streaming — and for a group of several members at
 * once: whether the way asks the refusal and the block, hands the packet to
 * the member's Nest (the text and the event as one packet, the file as
 * frames or one body), holds it fail-closed, seals it (tag and body), puts it
 * on the wire, streams the file, arms the receipt timer (and for how long),
 * and what the result list says per member.
 *
 * The methods run on the real manager's prototype; the lines, the Nest
 * hand-offs, the block and refusal lookups, the sealing, the resume point and
 * the stream are played, the timers are caught. Replayed by the core in
 * `core/tests/vectors_group_flow.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';

type Conn = { open: boolean; key: boolean; session: boolean; groupAck?: boolean };
type Line = { name: string; conn: Conn | null; blocked?: boolean; sealThrows?: boolean; refused?: boolean; fileRefused?: boolean; resumeRefused?: boolean; streamThrows?: boolean };
const PROVEN: Conn = { open: true, key: true, session: true, groupAck: true };
const LINES: Line[] = [
  { name: 'no line', conn: null },
  { name: 'a line not open', conn: { ...PROVEN, open: false } },
  { name: 'an open line without keys', conn: { ...PROVEN, key: false, session: false } },
  { name: 'the unproven ECDH line', conn: { ...PROVEN, session: false } },
  { name: 'the proven line', conn: PROVEN },
  { name: 'the proven line, a member without group receipts', conn: { ...PROVEN, groupAck: false } },
  { name: 'the proven line, the member blocked', conn: PROVEN, blocked: true },
  { name: 'the proven line, the file refused for good', conn: PROVEN, fileRefused: true },
  { name: 'the proven line, sealing fails', conn: PROVEN, sealThrows: true },
  { name: 'the proven line, the resume point refused', conn: PROVEN, resumeRefused: true },
  { name: 'the proven line, the line breaks while streaming', conn: PROVEN, streamThrows: true },
  { name: 'no line, the member blocked', conn: null, blocked: true },
  { name: 'no line, the file refused for good', conn: null, fileRefused: true },
  { name: 'a refused ticket', conn: PROVEN, refused: true },
];
/** Groups of several members at once, each on its own line. */
const GROUPS: string[][] = [
  ['the proven line', 'no line', 'a refused ticket', 'the proven line, the member blocked'],
  ['the unproven ECDH line', 'the proven line, a member without group receipts', 'the proven line'],
  [],
];

export async function build() {
  const env = installEnv('group-flow-5984r');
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
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    const M = await import('../../../src/app/lib/p2p-manager');
    const proto = M.P2PManager.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const steps: Array<Record<string, unknown>> = [];
    const settle = () => new Promise<void>((r) => realSet(r, 0));
    const peer = (i: number) => `c${i}`.padEnd(24, String.fromCharCode(97 + i));

    const members = { groupMeta: { name: 'Familie' }, members: [{ deviceId: ME, displayName: 'Ich', role: 'owner' }] };
    type Call = { name: string; way: string; args: Record<string, unknown> };
    const CALLS: Call[] = [
      { name: 'a group text', way: 'sendGroupText', args: { groupId: 'g1', msgId: 'gm1', text: 'hallo', senderDeviceId: ME, senderName: 'Ich' } },
      { name: 'a group text with its send time and members', way: 'sendGroupText', args: { groupId: 'g1', msgId: 'gm1', text: 'hallo', senderDeviceId: ME, senderName: 'Ich', sentAt: 1_800_000_000_000, ...members } },
      { name: 'a group reply', way: 'sendGroupText', args: { groupId: 'g1', msgId: 'gm2', text: 'ja', senderDeviceId: ME, senderName: 'Ich', sentAt: -5, re: { id: 'gm1', text: 'hallo' } } },
      { name: 'a group event', way: 'sendGroupEvent', args: { evt: { _t: 'group_event', groupId: 'g1', action: 'meta_updated' } } },
      { name: 'a group file as text', way: 'sendGroupFile', args: { groupId: 'g1', msgId: 'gf1', fileData: 'aGFsbG8=', fileName: 'a.txt', fileMime: 'text/plain', senderDeviceId: ME, senderName: 'Ich' } },
      { name: 'a group file as a blob with its send time', way: 'sendGroupFile', args: { groupId: 'g1', msgId: 'gf2', fileData: new Blob(['hallo welt']), fileName: 'b.bin', fileMime: 'application/octet-stream', senderDeviceId: ME, senderName: 'Ich', sentAt: 1_800_000_000_000, ...members } },
    ];
    const byName = new Map(LINES.map((l) => [l.name, l]));

    for (const call of CALLS) {
      for (const group of [...LINES.map((l) => [l.name]), ...GROUPS]) {
        const log: unknown[] = [];
        const frames: string[] = [];
        const timers: number[] = [];
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        const conns = new Map<string, unknown>();
        const roomOf = new Map<string, Line>();
        const peerOf = new Map<string, string>();
        const targets = group.map((lineName, i) => {
          const line = byName.get(lineName)!;
          const p = peer(i);
          const roomId = [ME, p].sort().join(':');
          roomOf.set(roomId, line);
          peerOf.set(roomId, p);
          if (line.conn) {
            conns.set(roomId, {
              roomId,
              sessionKey: line.conn.key ? {} : null,
              signalSession: line.conn.session ? {} : null,
              peerGroupAckCapable: line.conn.groupAck,
              channel: { readyState: line.conn.open ? 'open' : 'connecting', bufferedAmount: 0, send: (x: string) => frames.push(`${i}:${String(x)}`) },
            });
          }
          return { deviceId: p, room: { roomId, i } };
        });
        const at = (r: string) => targets.findIndex((t) => t.room.roomId === r);
        m.conns = conns;
        m.pendingDeliveryAcks = new Map(); m.nestOnSilence = new Map();
        m.peerForRoom = (r: string) => peerOf.get(r) ?? null;
        m.ausweis = (room: { roomId: string; i: number }, w: string) => { log.push([room.i, 'ticket', w]); return roomOf.get(room.roomId)!.refused ? null : room.roomId; };
        m.offerNest = async (r: string, tag: string, payload: () => string | Promise<string>) => { log.push([at(r), 'nest', tag, await payload()]); return 'nest'; };
        m.nestFileFrames = async (_b: Blob, tag: string, meta: () => Promise<string> | string, chunk: (idx: number, data: string) => string) => [{ tag, payload: await meta() }, { tag, payload: chunk(0, 'd0') }];
        m.offerNestFrames = async (r: string, receipt: unknown, build: () => Promise<unknown>, bodyForm?: () => Promise<unknown>) => {
          log.push([at(r), 'nestFrames', J(receipt), J(await build()), J(bodyForm ? await bodyForm() : null)]);
          return 'nestFrames';
        };
        m.isBlockedRoom = (r: string) => { log.push([at(r), 'blockAsk']); return !!roomOf.get(r)?.blocked; };
        m.isFileRefused = (r: string, id: string) => { log.push([at(r), 'refusedAsk', id]); return roomOf.get(r)?.fileRefused ? { at: 1 } : null; };
        m.encryptForConn = async (c: { roomId: string }, plain: string, tag: string) => {
          log.push([at(c.roomId), 'seal', tag, plain]);
          if (roomOf.get(c.roomId)?.sealThrows) throw new Error('played: sealing fails');
          return `S:${plain}`;
        };
        m.awaitResumePoint = async (r: string, id: string, size: number) => { log.push([at(r), 'resume', id, size]); return roomOf.get(r)?.resumeRefused ? -1 : 0; };
        m.streamFileChunks = async (c: { roomId: string }, _b: Blob, total: number, from: number, tag: string, mk: (idx: number, data: string) => string, label: string) => {
          log.push([at(c.roomId), 'stream', total, from, tag, mk(0, 'd0'), label]);
          if (roomOf.get(c.roomId)?.streamThrows) throw new Error('played: the line breaks');
        };
        (globalThis as Record<string, unknown>).setTimeout = (_fn: () => void, ms: number) => { timers.push(ms); return 0; };
        let said: unknown;
        try {
          said = await (proto[call.way] as (...a: unknown[]) => Promise<unknown>).call(m, { ...call.args, perMemberRoomIds: targets });
        } catch (e) {
          said = `throws ${(e as Error).message}`;
        } finally {
          (globalThis as Record<string, unknown>).setTimeout = realSet;
        }
        await settle();
        await settle();
        steps.push({
          name: `${call.name} to ${group.length === 1 ? group[0] : `a group of ${group.length}`}`, way: call.way, call: call.name, members: J(group),
          said: J(said), log: J(log), frames: J(frames), timers: J(timers), armed: J([...(m.pendingDeliveryAcks as Map<string, unknown>).keys()]), silence: J([...(m.nestOnSilence as Map<string, unknown>).keys()]),
        });
      }
    }
    return { note: 'the live line\'s group fan-outs (5984r): each way to one member on each kind of line and to groups of several — ticket, refusal, block, Nest hand-off (one packet or frames), fail-closed hold, sealing, the wire, the stream, the receipt timer, the packet kept for the Nest on silence (6367) and the result list.', steps };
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
  const steps = doc.steps as Array<{ name: string; way: string; silence?: string; said?: string; log?: string; frames?: string; timers?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`group-flow: no step where ${what}`); };
  any('a group text armed its receipt timer', steps.some((s) => s.way === 'sendGroupText' && s.timers === '[6000]'));
  any('a group text kept its packet for the Nest until the receipt comes (6367)', steps.some((s) => s.way === 'sendGroupText' && s.silence !== undefined && s.silence !== '[]'));
  any('a group file armed the longer timer', steps.some((s) => s.way === 'sendGroupFile' && s.timers === '[30000]'));
  any('a file went to a Nest as frames', steps.some((s) => (s.log ?? '').includes('nestFrames')));
  any('an event went to a Nest', steps.some((s) => s.way === 'sendGroupEvent' && (s.log ?? '').includes('"nest"')));
  any('a member without group receipts got no timer', steps.some((s) => s.name.endsWith('without group receipts') && s.frames !== '[]' && s.timers === '[]'));
  any('a file was streamed', steps.some((s) => (s.log ?? '').includes('"stream"')));
  any('a blocked member got nothing', steps.some((s) => s.name.endsWith('the member blocked') && s.frames === '[]'));
  if (steps.length < 90) problems.push(`group-flow: only ${steps.length} steps`);
  return problems;
}
