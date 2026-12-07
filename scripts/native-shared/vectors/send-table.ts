/**
 * The live line's send table (5984b; `src/app/lib/p2p-manager.ts`,
 * `SEND_WAY_KINDS`, `ausweis` and the 56 plain send ways — `sendEdit`,
 * `sendCalendarRsvp`, `sendPoll`, `sendProfileShare`, `sendGroupCallKey` …):
 * which rows a way's room ticket may carry (every way of the table against
 * a ticket of every row), and what each plain way does on a line — no line,
 * a line not open, an unproven ECDH line, the proven Signal line, a group
 * room, a blocked peer, sealing that fails, a refused ticket: whether it
 * hands the packet to a Nest (and with which tag and body), asks the block,
 * holds it fail-closed, seals it (tag and body), puts it on the wire, and
 * what it answers.
 *
 * The methods run on the real manager's prototype; the line, the Nest
 * hand-off, the block lookup and the sealing are played, the room tickets
 * are real (the core's register). Replayed by the core in
 * `core/tests/vectors_send_table.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';

/** Every row a delivery can have (`DeliveryKind`, delivery-pipeline.ts). */
const KINDS = [
  'message', 'file', 'calendar', 'calendar-revoke', 'task', 'task-list', 'task-revoke', 'task-list-revoke',
  'task-status', 'task-list-item-status', 'task-decline', 'task-approval-report', 'task-approval-decision',
  'family-reward', 'calendar-rsvp', 'calendar-proposal', 'calendar-proposal-response', 'calendar-counter',
  'call', 'group-call', 'space', 'space-leave', 'group-message', 'group-file', 'group-timeline', 'group-area',
  'group-moment', 'meal-suggestion', 'group-area-switch', 'message-edit', 'message-delete', 'chat-clear',
  'history-restore-ask', 'history-restore-grant', 'calendar-resync', 'booking', 'absence', 'room-task',
  'room-task-revoke', 'shopping-list', 'pocket-money', 'family-round', 'nest-invite', 'nest-invite-answer',
];

/** The ways that ask for a room ticket (the table's rows, as HEAD names them). */
const TICKET_WAYS = [
  'send', 'sendTaskDiscussion', 'sendFile', 'sendCalendarInvite', 'sendCalendarInviteCancel', 'sendTaskInvite',
  'sendTaskInviteRevoke', 'sendTaskListInvite', 'sendTaskListInviteRevoke', 'sendMoment', 'sendMomentRevoke',
  'sendMomentReact', 'sendMomentComment', 'sendPinboard', 'sendBringList', 'sendFoodOffer', 'sendMealSuggestion',
  'sendPoll', 'sendTimetablePlan', 'sendCostItem', 'sendBudgetItem', 'sendGroupAreaConfig', 'sendEdit', 'sendDelete',
  'sendChatClear', 'sendHistoryRestoreRequest', 'sendHistoryRestoreChunk', 'sendCalendarResyncOffer',
  'sendBookingRelay', 'sendRoomTaskUpsert', 'sendRoomTaskComment', 'sendRoomTaskRemove', 'sendShoppingList',
  'sendPocketMoneyConfig', 'sendPocketMoneyEntry', 'sendPocketMoneyRequest', 'sendFamilyRound', 'sendNestInvite',
  'sendNestInviteAnswer', 'sendAbsenceRelay', 'sendGroupCallRing', 'sendGroupCallCancel', 'sendGroupCallLive',
  'sendAttachment', 'sendGroupText', 'sendGroupFile', 'sendGroupEvent',
];

/** The plain ways: [name, takes a room ticket, how it is called]. */
const PLAIN: Array<[string, boolean, 'msg' | 'msgGroup' | 'num']> = [
  ['sendMealSuggestion', true, 'msg'], ['sendEdit', true, 'msg'], ['sendDelete', true, 'msg'], ['sendChatClear', true, 'msg'],
  ['sendCalendarInvite', true, 'msg'], ['sendCalendarInviteCancel', true, 'msg'],
  ['sendCalendarRsvp', false, 'msg'], ['sendCalendarProposal', false, 'msg'], ['sendCalendarProposalResponse', false, 'msg'],
  ['sendEventAlternativeProposal', false, 'msg'], ['sendMomentMediaRequest', false, 'msg'], ['sendMomentMediaHold', false, 'msg'],
  ['sendHistoryRestoreRequest', true, 'msg'], ['sendHistoryRestoreChunk', true, 'msg'], ['sendCalendarResyncOffer', true, 'msg'],
  ['sendBookingRelay', true, 'msg'], ['sendAbsenceRelay', true, 'msg'],
  ['sendMomentRevoke', true, 'msgGroup'], ['sendMomentReact', true, 'msgGroup'], ['sendMomentComment', true, 'msgGroup'],
  ['sendGroupCallRing', true, 'msg'], ['sendGroupCallCancel', true, 'msg'], ['sendGroupCallLive', true, 'msg'],
  ['sendPocketMoneyConfig', true, 'msg'], ['sendGroupAreaConfig', true, 'msg'], ['sendPinboard', true, 'msg'],
  ['sendBringList', true, 'msg'], ['sendFoodOffer', true, 'msg'], ['sendShoppingList', true, 'msg'], ['sendPoll', true, 'msg'],
  ['sendTimetablePlan', true, 'msg'], ['sendCostItem', true, 'msg'], ['sendBudgetItem', true, 'msg'],
  ['sendPocketMoneyEntry', true, 'msg'], ['sendFamilyReward', false, 'msg'], ['sendPocketMoneyRequest', true, 'msg'],
  ['sendFamilyRound', true, 'msg'], ['sendNestInvite', true, 'msg'], ['sendNestInviteAnswer', true, 'msg'],
  ['sendGroupCallKey', false, 'msg'], ['sendTaskInvite', true, 'msg'], ['sendTaskStatusUpdate', false, 'msg'],
  ['sendTaskListInvite', true, 'msg'], ['sendTaskListItemStatus', false, 'msg'], ['sendTaskListInviteRevoke', true, 'msg'],
  ['sendTaskInviteRevoke', true, 'msg'], ['sendTaskInviteDecline', false, 'msg'], ['sendTaskApprovalReport', false, 'msg'],
  ['sendTaskApprovalDecision', false, 'msg'], ['sendRoomTaskUpsert', true, 'msg'], ['sendRoomTaskRemove', true, 'msg'],
  ['sendRoomTaskComment', true, 'msg'], ['sendProfileShare', false, 'msg'], ['sendDeviceRoster', false, 'msg'],
  ['sendDeliveryStateRequest', false, 'num'], ['sendDeliveryState', false, 'num'],
];

/** The lines a plain way meets. */
type Line = { name: string; room: 'pair' | 'group'; conn: null | { open: boolean; key: boolean; session: boolean }; blocked?: boolean; sealThrows?: boolean; refused?: boolean };
const LINES: Line[] = [
  { name: 'no line', room: 'pair', conn: null },
  { name: 'a line not open', room: 'pair', conn: { open: false, key: true, session: true } },
  { name: 'an open line without keys', room: 'pair', conn: { open: true, key: false, session: false } },
  { name: 'the unproven ECDH line', room: 'pair', conn: { open: true, key: true, session: false } },
  { name: 'the proven line', room: 'pair', conn: { open: true, key: true, session: true } },
  { name: 'the proven line, the peer blocked', room: 'pair', conn: { open: true, key: true, session: true }, blocked: true },
  { name: 'the proven line, sealing fails', room: 'pair', conn: { open: true, key: true, session: true }, sealThrows: true },
  { name: 'a group room on its key', room: 'group', conn: { open: true, key: true, session: false } },
  { name: 'a group room without a line', room: 'group', conn: null },
  { name: 'a refused ticket', room: 'pair', conn: { open: true, key: true, session: true }, refused: true },
];

export async function build() {
  const env = installEnv('send-table-5984b');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  // The manager and the register log to the console; the writer's stdout is its JSON.
  const realLog = console.log;
  const realWarn = console.warn;
  const realError = console.error;
  console.log = () => undefined;
  console.warn = () => undefined;
  console.error = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    const M = await import('../../../src/app/lib/p2p-manager');
    const S = await import('../../../src/app/lib/send-room');
    let issuer: { issue: (r: string, k: string) => unknown } | null = null;
    for (const origin of ['before-door', 'resend', 'door'] as const) {
      try { issuer = S.claimSendRoomIssuer(origin) as typeof issuer; break; } catch { /* taken by a loaded module */ }
    }
    if (!issuer) throw new Error('send-table: no room ticket issuer free');
    const steps: Array<Record<string, unknown>> = [];
    const PAIR = [ME, P].sort().join(':');
    const GROUP = 'group-abc';
    const proto = M.P2PManager.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;

    // ── which rows each way's ticket may carry ─────────────────────────────
    for (const way of TICKET_WAYS) {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      m.conns = new Map();
      const takes: string[] = [];
      for (const kind of KINDS) {
        const ticket = issuer.issue(PAIR, kind);
        const room = (proto.ausweis as (r: unknown, w: string) => string | null).call(m, ticket, way);
        if (room !== null) takes.push(kind);
      }
      steps.push({ name: `the rows of ${way}`, fn: 'kinds', way, takes: J(takes) });
    }

    // ── each plain way on each line ────────────────────────────────────────
    const probe = { _t: 'probe', id: 'x1', groupId: 'g1', poll: { groupId: 'g1' }, plan: { groupId: 'g1' }, item: { groupId: 'g1' }, entry: { groupId: 'g1' }, list: { groupId: 'g1' }, offer: { groupId: 'g1' }, config: { groupId: 'g1' }, removedBy: 'f1' };
    for (const [way, ticket, shape] of PLAIN) {
      for (const line of LINES) {
        const roomId = line.room === 'pair' ? PAIR : GROUP;
        const log: unknown[] = [];
        const frames: string[] = [];
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        m.conns = new Map();
        if (line.conn) {
          m.conns = new Map([[roomId, {
            roomId,
            sessionKey: line.conn.key ? {} : null,
            signalSession: line.conn.session ? {} : null,
            channel: { readyState: line.conn.open ? 'open' : 'connecting', bufferedAmount: 0, send: (x: string) => frames.push(String(x)) },
          }]]);
        }
        m.offerNest = async (r: string, tag: string, payload: () => string | Promise<string>) => {
          log.push(['nest', r === roomId, tag, await payload()]);
          return 'nest';
        };
        m.isBlockedRoom = (r: string) => { log.push(['blockAsk', r === roomId]); return !!line.blocked; };
        m.encryptForConn = async (_c: unknown, plain: string, tag: string) => {
          log.push(['seal', tag, plain]);
          if (line.sealThrows) throw new Error('played: sealing fails');
          return `S:${plain}`;
        };
        if (ticket) m.ausweis = (_r: unknown, w: string) => { log.push(['ticket', w]); return line.refused ? null : roomId; };
        const fn = proto[way] as (...a: unknown[]) => Promise<unknown>;
        let said: unknown;
        try {
          const target = ticket ? { ticket: true } : roomId;
          said = shape === 'num' ? await fn.call(m, target, 7)
            : shape === 'msgGroup' ? await fn.call(m, target, { ...probe }, 'g1')
            : await fn.call(m, target, { ...probe });
        } catch (e) {
          said = `throws ${(e as Error).message}`;
        }
        if (!ticket && line.refused) continue; // a way without a ticket has nothing to refuse
        steps.push({ name: `${way} on ${line.name}`, fn: 'plain', way, line: line.name, said: J(said), log: J(log), frames: J(frames) });
      }
    }
    return { note: 'the live line\'s send table (5984b): the rows each way\'s room ticket may carry, and each plain send way on each kind of line — Nest hand-off, block, fail-closed hold, sealing, the wire and the answer.', steps };
  } finally {
    console.log = realLog;
    console.warn = realWarn;
    console.error = realError;
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; way?: string; said?: string; log?: string; frames?: string; takes?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`send-table: no step where ${what}`); };
  any('a way went to a Nest', steps.some((s) => s.fn === 'plain' && s.said === '"nest"'));
  any('a way held fail-closed', steps.some((s) => s.fn === 'plain' && s.name.endsWith('the unproven ECDH line') && s.said === 'false' && s.frames === '[]'));
  any('a way went on the wire', steps.some((s) => s.fn === 'plain' && s.said === 'true' && s.frames !== '[]'));
  any('a blocked peer was refused', steps.some((s) => s.fn === 'plain' && (s.log ?? '').includes('blockAsk') && s.said === 'false'));
  if (steps.some((s) => s.fn === 'kinds' && (JSON.parse(s.takes ?? '[]') as string[]).length !== 1)) problems.push('send-table: a way whose ticket takes no row or several');
  if (steps.filter((s) => s.fn === 'kinds').length !== TICKET_WAYS.length) problems.push('send-table: a way without its rows');
  if (steps.length < 500) problems.push(`send-table: only ${steps.length} steps`);
  return problems;
}
