/**
 * The live line's send ways with gates of their own (5984l;
 * `src/app/lib/p2p-manager.ts`, `send`, `sendTaskDiscussion`,
 * `sendDeliveryHaveRequest`, `sendDeliveryHave`, `sendPacketAck`,
 * `sendDeliveryAck`, `sendMlsWelcome`, `armDeliveryAck`): on each kind of
 * line — no line, not open, no keys, the unproven ECDH line, the proven
 * line, a blocked peer, sealing that fails, a group room, a peer that does or
 * does not understand the have-ask or the spread receipt — whether the way
 * hands the packet to a Nest (the recipient's, or mine for a Welcome), asks
 * the block, holds it fail-closed, seals it (tag and body), puts it on the
 * wire, arms the receipt timer (and for how long), drops the Welcome's Nest
 * order, and what it answers.
 *
 * The methods run on the real manager's prototype; the line, the Nest
 * hand-offs, the block lookup and the sealing are played, the timers are
 * caught, the Welcome order lives in the real delivery queue. Replayed by the
 * core in `core/tests/vectors_send_flow.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';

type Conn = { open: boolean; key: boolean; session: boolean; delivery?: boolean; have?: boolean; spread?: boolean };
type Line = { name: string; room: 'pair' | 'group'; conn: Conn | null; blocked?: boolean; sealThrows?: boolean; refused?: boolean };
const PROVEN: Conn = { open: true, key: true, session: true, delivery: true, have: true, spread: true };
const LINES: Line[] = [
  { name: 'no line', room: 'pair', conn: null },
  { name: 'a line not open', room: 'pair', conn: { ...PROVEN, open: false } },
  { name: 'an open line without keys', room: 'pair', conn: { ...PROVEN, key: false, session: false } },
  { name: 'the unproven ECDH line', room: 'pair', conn: { ...PROVEN, session: false } },
  { name: 'the proven line', room: 'pair', conn: PROVEN },
  { name: 'the proven line, a peer without receipts', room: 'pair', conn: { ...PROVEN, delivery: false } },
  { name: 'the proven line, a peer without the have-ask', room: 'pair', conn: { ...PROVEN, have: false } },
  { name: 'the proven line, an older receipt shape', room: 'pair', conn: { ...PROVEN, spread: false } },
  { name: 'the proven line, the peer blocked', room: 'pair', conn: PROVEN, blocked: true },
  { name: 'the proven line, sealing fails', room: 'pair', conn: PROVEN, sealThrows: true },
  { name: 'a group room on its key', room: 'group', conn: { ...PROVEN, session: false } },
  { name: 'a group room without a line', room: 'group', conn: null },
  { name: 'a refused ticket', room: 'pair', conn: PROVEN, refused: true },
];

export async function build() {
  const env = installEnv('send-flow-5984l');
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
    const W = await import('../../../src/app/lib/mls/welcome-pending');
    const Q = await import('../../../src/app/lib/delivery-queue');
    const proto = M.P2PManager.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const steps: Array<Record<string, unknown>> = [];
    const PAIR = [ME, P].sort().join(':');
    const GROUP = 'group-abc';
    const settle = () => new Promise<void>((r) => realSet(r, 0));

    type Call = { name: string; way: string; ticket: boolean; args: unknown[]; welcome?: boolean };
    const inner = { spaceId: 's1', epoch: 3, welcome: 'w' };
    const CALLS: Call[] = [
      { name: 'a bare text', way: 'send', ticket: true, args: ['hallo'] },
      { name: 'a text with its id', way: 'send', ticket: true, args: ['hallo', 'm1'] },
      { name: 'a text with its send time', way: 'send', ticket: true, args: ['hallo', 'm1', 1_800_000_000_000] },
      { name: 'a text with an odd send time', way: 'send', ticket: true, args: ['hallo', 'm1', -5] },
      { name: 'a reply asking to call back', way: 'send', ticket: true, args: ['hallo', 'm1', undefined, { id: 'm0', text: 'vorher' }, true] },
      { name: 'a task comment', way: 'sendTaskDiscussion', ticket: true, args: ['dazu', 'tdm-1', 't1', 'Einkauf'] },
      { name: 'a task comment with its send time', way: 'sendTaskDiscussion', ticket: true, args: ['dazu', 'tdm-1', 't1', 'Einkauf', 1_800_000_000_000] },
      { name: 'a have-ask', way: 'sendDeliveryHaveRequest', ticket: false, args: ['p1', [{ id: 'i1', k: 'msg' }]] },
      { name: 'an empty have-ask', way: 'sendDeliveryHaveRequest', ticket: false, args: ['p1', []] },
      { name: 'a have-answer', way: 'sendDeliveryHave', ticket: false, args: ['p1', ['i1']] },
      { name: 'an empty have-answer', way: 'sendDeliveryHave', ticket: false, args: ['p1', []] },
      { name: 'a packet receipt', way: 'sendPacketAck', ticket: false, args: [['k1', 'k2']] },
      { name: 'an empty packet receipt', way: 'sendPacketAck', ticket: false, args: [[]] },
      { name: 'a text receipt', way: 'sendDeliveryAck', ticket: false, args: [['m1', 'm2']] },
      { name: 'an empty text receipt', way: 'sendDeliveryAck', ticket: false, args: [[]] },
      { name: 'a Welcome', way: 'sendMlsWelcome', ticket: false, args: [inner], welcome: true },
    ];

    for (const call of CALLS) {
      for (const line of LINES) {
        if (!call.ticket && line.refused) continue; // nothing to refuse
        const roomId = line.room === 'pair' ? PAIR : GROUP;
        const log: unknown[] = [];
        const frames: string[] = [];
        const timers: number[] = [];
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        m.conns = new Map();
        m.pendingDeliveryAcks = new Map(); m.nestOnSilence = new Map();
        m.peerForRoom = (r: string) => (r === PAIR ? P : null);
        if (line.conn) {
          m.conns = new Map([[roomId, {
            roomId,
            sessionKey: line.conn.key ? {} : null,
            signalSession: line.conn.session ? {} : null,
            peerDeliveryCapable: line.conn.delivery,
            peerHaveCapable: line.conn.have,
            peerSpreadAckCapable: line.conn.spread,
            channel: { readyState: line.conn.open ? 'open' : 'connecting', bufferedAmount: 0, send: (x: string) => frames.push(String(x)) },
          }]]);
        }
        m.offerNest = async (r: string, tag: string, payload: () => string | Promise<string>) => {
          log.push(['nest', r === roomId, tag, await payload()]);
          return 'nest';
        };
        m.carryWelcomeForOwnNest = async (r: string, w: unknown) => { log.push(['ownNest', r === roomId, J(w)]); };
        m.chatMirrorSpreads = async () => true;
        m.isBlockedRoom = (r: string) => { log.push(['blockAsk', r === roomId]); return !!line.blocked; };
        m.encryptForConn = async (_c: unknown, plain: string, tag: string) => {
          log.push(['seal', tag, plain]);
          if (line.sealThrows) throw new Error('played: sealing fails');
          return `S:${plain}`;
        };
        if (call.ticket) m.ausweis = (_r: unknown, w: string) => { log.push(['ticket', w]); return line.refused ? null : roomId; };
        if (call.welcome) W.parkWelcomeOrder(P, inner as never);
        (globalThis as Record<string, unknown>).setTimeout = (_fn: () => void, ms: number) => { timers.push(ms); return 0; };
        let said: unknown;
        try {
          said = await (proto[call.way] as (...a: unknown[]) => Promise<unknown>).call(m, call.ticket ? { ticket: true } : roomId, ...call.args);
        } catch (e) {
          said = `throws ${(e as Error).message}`;
        } finally {
          (globalThis as Record<string, unknown>).setTimeout = realSet;
        }
        await settle();
        await settle();
        const order = call.welcome ? Q.loadOrders(P).some((o: { receipt: string }) => o.receipt === W.welcomeReceipt(inner)) : null;
        if (call.welcome) Q.removeOrders(P, [W.welcomeReceipt(inner)]);
        steps.push({
          name: `${call.name} on ${line.name}`, way: call.way, call: call.name, line: line.name,
          said: J(said), log: J(log), frames: J(frames), timers: J(timers), armed: J([...(m.pendingDeliveryAcks as Map<string, unknown>).keys()]), silence: J([...(m.nestOnSilence as Map<string, unknown>).keys()]), order: J(order),
        });
      }
    }
    return { note: 'the live line\'s send ways with gates of their own (5984l): each way on each kind of line — Nest hand-offs, block, the have-ask peer, fail-closed hold, sealing, the wire, the receipt timer, the packet kept for the Nest on silence (6367) and the Welcome\'s Nest order.', steps };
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
  const steps = doc.steps as Array<{ name: string; way: string; silence?: string; said?: string; log?: string; frames?: string; timers?: string; order?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`send-flow: no step where ${what}`); };
  any('a text armed its receipt timer', steps.some((s) => s.way === 'send' && s.timers !== '[]'));
  any('a text kept its packet for the Nest until the receipt comes (6367)', steps.some((s) => s.way === 'send' && s.silence !== '[]' && s.silence !== undefined));
  any('a Welcome went to my Nest', steps.some((s) => (s.log ?? '').includes('ownNest')));
  any('a Welcome sent directly dropped its order', steps.some((s) => s.way === 'sendMlsWelcome' && s.said === 'true' && s.order === 'false'));
  any('a have-ask was not asked of a peer without it', steps.some((s) => s.way === 'sendDeliveryHaveRequest' && s.name.endsWith('without the have-ask') && s.said === 'false' && s.frames === '[]'));
  any('a receipt went on the wire', steps.some((s) => s.way === 'sendDeliveryAck' && s.frames !== '[]'));
  if (steps.length < 180) problems.push(`send-flow: only ${steps.length} steps`);
  return problems;
}
