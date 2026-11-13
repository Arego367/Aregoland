/**
 * The send room's Ausweis and the table of the wire's sends (4454al, card 0
 * part `delivery`): written by the web's own `send-room.ts` and
 * `outbound-p2p.ts` —
 *
 *   * the issuers: claiming an origin (known, unknown, twice, after a
 *     release), issuing after the release;
 *   * the Ausweis: admitted for its kind and refused for another, revoked by
 *     its own issuer and not by another, the door-free one valid once, a
 *     string, a copy or nothing in its place; whether it was used, its kind,
 *     the refusals counted and whether a refusal is a send's;
 *   * every row of `OUTBOUND_P2P` (the send of each wire tag: its delivery
 *     row, never waiting, or its own queue and end) without its `why`.
 *
 * Since 4454al the rules are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_send_room.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const STEPS: Step[] = [
  { op: 'claim', origin: 'door' },
  { op: 'claim', origin: 'door' },
  { op: 'claim', origin: 'teleport' },
  { op: 'claim', origin: 'resend' },
  { op: 'claim', origin: 'before-door' },
  { op: 'issue', as: 'd1', origin: 'door', room: 'me:p2', kind: 'message' },
  { op: 'issue', as: 'd2', origin: 'door', room: 'me:p3', kind: 'task' },
  { op: 'issue', as: 'r1', origin: 'resend', room: 'me:p2', kind: 'file' },
  { op: 'issue', as: 'b1', origin: 'before-door', room: 'me:p4', kind: 'device-roster' },
  { op: 'admit', pass: 'd1', via: 'sendChatMessage', kinds: ['message'] },
  { op: 'admit', pass: 'd1', via: 'sendChatMessage', kinds: ['message', 'group-message'] },
  { op: 'admit', pass: 'd2', via: 'sendChatMessage', kinds: ['message'] },
  { op: 'admit', pass: 'r1', via: 'sendFile', kinds: ['file', 'group-file'] },
  { op: 'admit', pass: 'b1', via: 'sendDeviceRoster', kinds: ['device-roster'] },
  { op: 'admit', pass: 'b1', via: 'sendDeviceRoster', kinds: ['device-roster'] },
  { op: 'admit', pass: 'string', via: 'sendChatMessage', kinds: ['message'] },
  { op: 'admit', pass: 'copy:d1', via: 'sendChatMessage', kinds: ['message'] },
  { op: 'admit', pass: 'null', via: 'sendChatMessage', kinds: ['message'] },
  { op: 'admit', pass: 'object', via: 'sendChatMessage', kinds: ['message'] },
  { op: 'revoke', by: 'resend', pass: 'd2' },
  { op: 'admit', pass: 'd2', via: 'sendTask', kinds: ['task'] },
  { op: 'revoke', by: 'door', pass: 'd2' },
  { op: 'admit', pass: 'd2', via: 'sendTask', kinds: ['task'] },
  { op: 'refused', pass: 'd2', before: 0 },
  { op: 'refused', pass: 'd1', before: 0 },
  { op: 'refused', pass: 'r1', before: 99 },
  { op: 'issue', as: 'd3', origin: 'door', room: 'me:p6', kind: 'calendar' },
  { op: 'refused', pass: 'd3', before: 0 },
  { op: 'refused', pass: 'd3', before: 7 },
  { op: 'release', origin: 'resend' },
  { op: 'release', origin: 'resend' },
  { op: 'issue', as: 'r2', origin: 'resend', room: 'me:p2', kind: 'file' },
  { op: 'admit', pass: 'r1', via: 'sendFile', kinds: ['file'] },
  { op: 'claim', origin: 'resend' },
  { op: 'issue', as: 'r3', origin: 'resend', room: 'me:p5', kind: 'calendar' },
  { op: 'admit', pass: 'r3', via: 'sendCalendar', kinds: ['calendar'] },
];

function withoutWhy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWhy);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'why').map(([k, v]) => [k, withoutWhy(v)]));
  }
  return value;
}

export async function build() {
  const env = installEnv('send-room-vectors-4454');
  const realError = console.error;
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const sr = await import('../../../src/app/lib/send-room');
    let logged: string[] = [];
    console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
    const issuers = new Map<string, ReturnType<typeof sr.claimSendRoomIssuer>>();
    // Old issuers stay reachable after a release: issuing with one must still refuse.
    const released = new Map<string, ReturnType<typeof sr.claimSendRoomIssuer>>();
    const passes = new Map<string, unknown>();
    const steps = [];
    for (const s of STEPS) {
      logged = [];
      let result: unknown = null;
      try {
        switch (s.op) {
          case 'claim': issuers.set(s.origin as string, sr.claimSendRoomIssuer(s.origin as never)); result = 'claimed'; break;
          case 'release': {
            const i = issuers.get(s.origin as string) ?? released.get(s.origin as string);
            i?.release();
            if (issuers.has(s.origin as string)) { released.set(s.origin as string, i!); issuers.delete(s.origin as string); }
            break;
          }
          case 'issue': {
            const i = issuers.get(s.origin as string) ?? released.get(s.origin as string);
            const room = i!.issue(s.room as string, s.kind as never);
            passes.set(s.as as string, room);
            result = room.roomId;
            break;
          }
          case 'revoke': (issuers.get(s.by as string) ?? released.get(s.by as string))!.revoke(passes.get(s.pass as string) as never); break;
          case 'admit': {
            const p = s.pass as string;
            const pass = p === 'string' ? 'me:p2' : p === 'null' ? null : p === 'object' ? { roomId: 'me:p2' } : p.startsWith('copy:') ? { ...(passes.get(p.slice(5)) as object) } : passes.get(p);
            result = sr.admitSendRoom(pass, s.via as string, s.kinds as never);
            break;
          }
          case 'refused': result = sr.sendRoomRefused(passes.get(s.pass as string) as never, s.before as number); break;
          default: throw new Error(`send-room: unknown op ${s.op}`);
        }
      } catch (err) {
        result = { threw: String((err as Error).message) };
      }
      const used = Object.fromEntries([...passes].map(([k, v]) => [k, sr.sendRoomWasUsed(v as never)]));
      const kinds = Object.fromEntries([...passes].map(([k, v]) => [k, sr.sendRoomKind(v)]));
      steps.push({ args: JSON.stringify(s), result, rejections: sr.sendRoomRejections(), used, kinds, logged });
    }
    // Give the origins back, then load the table (its imports claim the door's and the resend's origin).
    for (const i of issuers.values()) i.release();
    const { OUTBOUND_P2P } = await import('../../../src/app/lib/outbound-p2p');
    const outbound = Object.entries(OUTBOUND_P2P).map(([key, rule]) => ({ key, rule: withoutWhy(rule) }));
    return { about: 'the send room Ausweis and the wire sends table (4454al, card 0 part `delivery`)', steps, outbound };
  } finally {
    console.error = realError;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => s.result === null && JSON.parse(s.args).op === 'admit')) bad.push('send-room: no Ausweis was ever refused');
  if (doc.outbound.length < 50) bad.push('send-room: the outbound table is not all there');
  return bad;
}
