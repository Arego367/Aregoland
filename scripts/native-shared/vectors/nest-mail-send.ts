/**
 * Nest mail send vectors (N2 follow-up 4459f; card 10, 4220bn/4220bo/4353d):
 * a packet handed to a contact's Nest when the line to the contact device
 * is down — written by the web app's own `nest-mail-send.ts`.
 *
 * Exact: the signed strings, what a receipt clears (`receiptIdsOf`), which
 * Nest a peer's packet goes to (`nestForPeer` over the stored contact
 * Nests). Run with stand-ins for the signaling rooms and the contact line:
 * what `offer` answers, which room it joined, the frame's form (members,
 * `type`, `v`, the author — device ids as role names, keys and seals are
 * fresh per run), the line transfer's head form, how many mails wait, and
 * which receipts a signed receipt of the Nest cleared. Since 4459f the file
 * is an adapter over the core (card 10 part `nestMail`), so writing this
 * file runs the core — the committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_nest_mail_send.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};

const STRINGS: Scenario = {
  name: 'the signed strings and the receipts',
  steps: [
    step('mailSigned', { nestId: 'AC-ABCD-1234', from: 'ef01-2345', id: 'mail-1', sha: 'ab'.repeat(32) }),
    step('ackSigned', { id: 'mail-1', from: 'ac-ef01-2345', nest: 'AC-ABCD-1234', at: '2026-11-20T10:00:00.000Z' }),
    ...[
      ['untagged:message', '{"_t":"msg","id":"m1","text":"x"}'],
      ['untagged:group-message', '{"id":"g1"}'],
      ['untagged:message', '{"_ob":"ob-7","id":"m1"}'],
      ['circle:moment', '{"_ob":"ob-8"}'],
      ['circle:moment', '{"id":"m1"}'],
      ['untagged:message', '{"id":""}'],
      ['untagged:message', '{"id":5}'],
      ['untagged:message', '{"_ob":""}'],
      ['untagged:message', '[1]'],
      ['untagged:message', 'null'],
      ['untagged:message', 'kein json'],
      ['untagged:message', '"text"'],
    ].map(([tag, payload]) => step('receiptIds', { tag, payload })),
  ],
};

const PEERS: Scenario = {
  name: 'which Nest a peer goes to',
  steps: [
    step('nestForPeer', { nests: { ben: { nestId: 'AC-BEN-NEST' }, cara: { nestId: 'AC-CARA-NEST' } }, peer: 'ben' }),
    step('nestForPeer', { nests: { ben: { nestId: 'AC-BEN-NEST' } }, peer: 'cara' }),
    step('nestForPeer', { nests: { ben: { nestId: 'AC-BEN-NEST' } }, peer: '' }),
    step('nestForPeer', { nests: {}, peer: 'ben' }),
    step('nestForPeer', { nests: { a: { nestId: 'N1' }, ben: { nestId: 'N2' } }, peer: 'ben' }),
  ],
};

const OFFER: Scenario = {
  name: 'a packet handed to the Nest',
  steps: [
    'inbox', 'inboxAgain', 'inboxLater', 'noNest', 'noReceipt', 'receiptGiven', 'receiptEmpty', 'touch', 'nestIsMe', 'foreignRoom',
    'lineOpen', 'lineClosed', 'lineBody', 'bodyNoLine', 'lineTooBig', 'tooBig', 'ack', 'ackWrongSig', 'ackOtherNest', 'ackUnknown', 'ackShape', 'swept',
  ].map((variant) => step('offer', { variant })),
};

export const SCENARIOS = [STRINGS, PEERS, OFFER];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const { createIdentity } = await import('../../../src/app/auth/identity');
  const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
  const S = await import('../../../src/app/lib/nest/nest-mail-send');
  // The route's idle timers (30 s, re-armed while mails wait) are glue and
  // would keep the run alive: they are left out; short waits stay.
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => ((ms ?? 0) >= 30_000 ? 0 : realTimeout(fn, ms))) as typeof setTimeout;
  const { subtle } = globalThis.crypto;
  const b64 = (buf: ArrayBuffer) => Buffer.from(new Uint8Array(buf)).toString('base64');

  const me = await createIdentity('Ich');
  const nestPair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const nestJwk = await subtle.exportKey('jwk', nestPair.publicKey);
  const nestId = await deriveDeviceIdFromJwk(nestJwk);
  const mal = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const BEN = 'AC-BEN0-1111-2222-3333-4444-0001';
  const setup = Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
  const restore = () => { for (const [k, v] of Object.entries(setup)) localStorage.setItem(k, v); };
  const names = new Map<string, string>([[me.deviceId, 'me'], [nestId, 'nest'], [BEN, 'ben']]);
  const named = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' ? (names.get(x) ?? x.split(me.deviceId).join('me').split(nestId).join('nest')) : x)));
  const room = [me.deviceId, BEN].sort().join(':');

  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    restore();
    switch (st.op) {
      case 'mailSigned': return { ret: text(S.nestMailSignedData(val(a.nestId) as string, val(a.from) as string, val(a.id) as string, val(a.sha) as string)) };
      case 'ackSigned': return { ret: text(S.nestMailAckSignedData(val(a.id) as string, val(a.from) as string, val(a.nest) as string, val(a.at) as string)) };
      case 'receiptIds': return { ret: text(S.receiptIdsOf(val(a.tag) as string, val(a.payload) as string)) };
      case 'nestForPeer': {
        localStorage.setItem('aregoland_contact_nests', JSON.stringify(val(a.nests)));
        return { ret: text(S.nestForPeer(val(a.peer) as string)) };
      }
      case 'offer': {
        const variant = val(a.variant) as string;
        const card = { nestId, jwk: { kty: 'EC', crv: 'P-256', x: nestJwk.x, y: nestJwk.y }, at: '2026-11-01T00:00:00.000Z', ...(variant.startsWith('line') ? { line: { key: 'K'.repeat(43), at: '2026-11-01T00:00:00.000Z' } } : {}) };
        localStorage.setItem('aregoland_contact_nests', JSON.stringify({ [BEN]: variant === 'noNest' ? undefined : variant === 'nestIsMe' ? { ...card, nestId: me.deviceId } : card }));
        if (variant === 'touch') {
          const id = JSON.parse(localStorage.getItem('aregoland_identity')!);
          localStorage.setItem('aregoland_identity', JSON.stringify({ ...id, keyMaterial: 'webauthn', keyType: 'webauthn' }));
        }
        let clock = 1_800_000_000_000;
        const joins: string[] = [];
        const frames: unknown[] = [];
        const signals = new Map<string, (m: unknown) => void>();
        const receipts: unknown[] = [];
        const lines: unknown[] = [];
        const mux = {
          joinRoom: (r: string, h: { onSignal?: (m: unknown) => void; onJoined?: () => void }) => { joins.push(r); if (h.onSignal) signals.set(r, h.onSignal); h.onJoined?.(); },
          leaveRoom: () => {},
          sendToRoom: (r: string, f: Record<string, unknown>) => { frames.push({ room: r, keys: Object.keys(f), type: f.type, v: f.v, from: f.from, sealed: typeof f.sealed === 'string' && f.sealed.length > 0 }); return true; },
          isRoomJoined: (r: string) => joins.includes(r),
        };
        const line = {
          isOpen: () => variant === 'lineOpen' || variant === 'lineTooBig',
          send: async (_n: unknown, t: { id: string; head: string; body?: unknown }) => { lines.push({ head: Object.keys(JSON.parse(t.head)), body: !!t.body }); return { ok: false, why: 'test' }; },
        };
        const route = S.createNestMailRoute({ mux: mux as never, sink: { nestReceipt: (r, m, p) => { receipts.push({ room: r === room, m, p }); } }, now: () => clock, line: line as never });
        const payload = variant === 'tooBig' || variant === 'lineTooBig' ? JSON.stringify({ _t: 'msg', id: 'm1', text: 'x'.repeat(variant === 'tooBig' ? 15_100_000 : 600_000) }) : '{"_t":"msg","id":"m1","text":"Hallo"}';
        const args: Record<string, unknown> = { roomId: room, peerId: BEN, tag: 'untagged:message', payload };
        if (variant === 'noReceipt') args.payload = '{"_t":"msg"}';
        if (variant === 'receiptGiven') { args.payload = '{"_t":"x"}'; args.receipt = { msgIds: ['m9'], packetIds: ['p9'] }; }
        if (variant === 'receiptEmpty') args.receipt = { msgIds: [], packetIds: [] };
        if (variant === 'foreignRoom') args.roomId = `AC-OTHER:${BEN}`;
        if (variant === 'lineBody' || variant === 'bodyNoLine') args.body = { blob: new Blob(['x']), sha: 'ab' };
        const results: unknown[] = [];
        results.push(await route.offer(args as never));
        await new Promise((r) => setTimeout(r, 0));
        if (variant === 'inboxAgain') results.push(await route.offer(args as never));
        if (variant === 'inboxLater') { clock += 60_001; results.push(await route.offer(args as never)); }
        if (variant === 'swept') { clock += 10 * 60_000 + 1; results.push(await route.offer({ ...args, payload: '{"_t":"msg","id":"m2"}' } as never)); }
        if (variant.startsWith('ack')) {
          const sent = frames[0] as { room: string } | undefined;
          const id = variant === 'ackUnknown' ? 'nope' : (await (async () => {
            const inner = JSON.stringify({ tag: args.tag, payload: args.payload });
            return Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(`${room}|${inner}`))).toString('base64url').slice(0, 32);
          })());
          const at = '2026-11-20T10:00:00.000Z';
          const signer = variant === 'ackWrongSig' ? mal.privateKey : nestPair.privateKey;
          const sig = b64(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, new TextEncoder().encode(S.nestMailAckSignedData(id, me.deviceId, nestId, at))));
          const ack: Record<string, unknown> = { type: 'nest_mail_ack', v: 1, id, nest: variant === 'ackOtherNest' ? 'AC-OTHER-NEST' : nestId, at, sig, jwk: { kty: 'EC', crv: 'P-256', x: nestJwk.x, y: nestJwk.y } };
          if (variant === 'ackShape') ack.v = 2;
          signals.get(`inbox:${me.deviceId}`)?.(ack);
          await new Promise((r) => setTimeout(r, 50));
          void sent;
        }
        return { ret: text(named({ results, joins, frames, lines, pending: route.pendingCount(), receipts })) };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('nest-mail-send-4459f', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: "Card 10 Nest mail send (4459f): the signed strings, the receipt ids and the peer's Nest exact; offer runs with stand-in rooms and line — its answers, the rooms joined, the frames' and line heads' forms, the waiting mails and the receipts a Nest receipt cleared, device ids as role names (keys and seals fresh per run).",
      sources: ['src/app/lib/nest/nest-mail-send.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-mail-send', [
    ['no receipt cleared a mail', (s) => s.op === 'offer' && typeof s.ret === 'string' && s.ret.includes('"receipts":[{')],
    ['no mail went over the line', (s) => s.op === 'offer' && typeof s.ret === 'string' && s.ret.includes('"head"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
