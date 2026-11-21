/**
 * Nest carry vectors (N2 follow-up 4459e; card 10, „the Nest sends for its
 * owner"): what a contact's Nest brings for its owner and what this device
 * hands its own Nest to carry — written by the web app's own
 * `nest-carry-receive.ts` and `nest-carry-send.ts`.
 *
 * Keys are real and fresh per run (WebCrypto draws them, and every ECDSA
 * signature and every seal is random), so a step records what does not
 * depend on them: the outcome of a carried frame (`filed`, `not-filed`,
 * `refused`), the receipt's form with its members' names, what the sinks
 * were handed, and of a built carry its form (members, the nest seal's
 * `line`, the body and door). Device ids stand as their role names (`me`,
 * `ben`, …). The signed strings and the packet id are exact. Since 4459e the
 * two files are adapters over the core (card 10 part `nestCarry`), so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_nest_carry.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};

const STRINGS: Scenario = {
  name: 'the signed strings and the packet id',
  steps: [
    step('carrySigned', { to: 'AC-ABCD-1234', from: 'ac-ef01-2345', id: 'carry-0001', sha: 'aa'.repeat(32) }),
    step('carrySigned', { to: 'abcd1234', from: 'AC-AC-11', id: 'x', sha: '' }),
    step('ackSigned', { id: 'carry-0001', from: 'AC-ABCD-1234', to: 'ef01-2345', at: '2026-11-20T10:00:00.000Z' }),
    step('doorSigned', { door: { to: 'AC-1111', from: '2222', nest: 'ac-33-33', x: 'X', y: 'Y', line: 'L'.repeat(43), space: 'haus-1', at: '2026-11-20T10:00:00.000Z' } }),
    step('carryId', { roomId: 'AAAA:BBBB', inner: '{"tag":"t","payload":"p"}' }),
    step('carryId', { roomId: '', inner: '' }),
    step('carryId', { roomId: 'ÄÖ:ü', inner: '{"tag":"€","payload":"\u{1F600}"}' }),
    step('inlineMax', {}),
  ],
};

/** The frame variants handed to `handleNestCarry` (built against fresh keys in the rig). */
const RECEIVE: Scenario = {
  name: 'a carried frame',
  steps: [
    'good', 'goodTwice', 'type', 'version', 'idShort', 'idChars', 'fromBad', 'carrierBad', 'viaOther', 'viaSame',
    'sealedEmpty', 'sealedLong', 'jwkCurve', 'jwkMissing', 'fromMe', 'fromNotKey', 'sealOther', 'toOther', 'sigMallory',
    'innerNotJson', 'tagNumber', 'payloadObject', 'noSink', 'sinkFalse', 'sinkThrows', 'mailWithBody', 'bodyNoBody',
    'copyNoBody', 'leaveWithBody', 'doorMail', 'doorOther', 'furtherMail',
  ].map((variant) => step('receive', { variant })),
};

const SEND: Scenario = {
  name: 'a carry built for the own Nest',
  steps: [
    'noNest', 'good', 'toMe', 'foreignRoom', 'noKey', 'withNest', 'nestIsMe', 'withNestBody', 'withBodyDoor', 'doorNoBody', 'tooBig',
    'doorGood', 'doorNoLine', 'doorNoSpace',
  ].map((variant) => step('send', { variant })),
};

export const SCENARIOS = [STRINGS, RECEIVE, SEND];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const { createIdentity } = await import('../../../src/app/auth/identity');
  const { saveContact } = await import('../../../src/app/auth/contacts');
  const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
  const { encryptForRecipient } = await import('../../../src/app/lib/cross-owner-crypto');
  const R = await import('../../../src/app/lib/nest/nest-carry-receive');
  const S = await import('../../../src/app/lib/nest/nest-carry-send');
  const sinks = await import('../../../src/app/lib/nest/nest-mail-sink');
  const { NEST_MAIL_MAX_SEALED_CHARS } = await import('../../../src/app/lib/nest/nest-mail-send');
  const { subtle } = globalThis.crypto;
  const b64 = (buf: ArrayBuffer) => Buffer.from(new Uint8Array(buf)).toString('base64');
  const sha = async (s: string) => Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');

  const me = await createIdentity('Ich');
  const mkKey = async () => {
    const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await subtle.exportKey('jwk', pair.publicKey);
    return { pair, pub, id: await deriveDeviceIdFromJwk(pub) };
  };
  const ben = await mkKey();
  const mal = await mkKey();
  const other = await mkKey();
  const NEST = 'AC-BENS-NEST-0000-0000-0000-0001';
  saveContact({ deviceId: ben.id, displayName: 'Ben', publicKeyJwk: ben.pub, addedAt: '2026-11-01T00:00:00.000Z' } as never);
  // The harness empties the store before every scenario: the identity and the
  // contact made here are laid back before each step.
  const setup = Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
  const restore = () => { for (const [k, v] of Object.entries(setup)) localStorage.setItem(k, v); };
  const names = new Map<string, string>([[me.deviceId, 'me'], [ben.id, 'ben'], [mal.id, 'mal'], [other.id, 'other']]);
  const named = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' && names.has(x) ? names.get(x) : x)));

  const sign = async (key: CryptoKey, data: string) => b64(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data)));
  async function frame(o: { id?: string; tag?: unknown; payload?: unknown; inner?: string; signer?: CryptoKey; sealTo?: { id: string; jwk: JsonWebKey }; to?: string; from?: typeof ben } = {}) {
    const from = o.from ?? ben;
    const id = o.id ?? 'carry-ben-0001';
    const inner = o.inner ?? JSON.stringify({ tag: o.tag ?? 'untagged:message', payload: o.payload ?? '{"_t":"msg","id":"m1","text":"Hallo"}' });
    const to = o.to ?? me.deviceId;
    const sig = await sign(o.signer ?? from.pair.privateKey, R.nestCarrySignedData(to, from.id, id, await sha(inner)));
    const target = o.sealTo ?? { id: me.deviceId, jwk: me.publicKeyJwk };
    const blob = await encryptForRecipient(target.id, target.jwk, new TextEncoder().encode(JSON.stringify({ inner, sig, to, at: '2026-11-20T10:00:00.000Z' })).slice().buffer);
    const { kty, crv, x, y } = from.pub;
    return { type: 'nest_carry', v: 1, id, from: from.id, jwk: { kty, crv, x, y }, sealed: b64(await blob.arrayBuffer()), carrier: NEST } as Record<string, unknown>;
  }

  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    restore();
    switch (st.op) {
      case 'carrySigned': return { ret: text(R.nestCarrySignedData(val(a.to) as string, val(a.from) as string, val(a.id) as string, val(a.sha) as string)) };
      case 'ackSigned': return { ret: text(R.nestCarryAckSignedData(val(a.id) as string, val(a.from) as string, val(a.to) as string, val(a.at) as string)) };
      case 'doorSigned': return { ret: text(R.nestDoorSignedData(val(a.door) as never)) };
      case 'carryId': return { ret: text(await S.carryIdOf(val(a.roomId) as string, val(a.inner) as string)) };
      case 'inlineMax': return { ret: text(S.CARRY_INLINE_MAX_CHARS) };
      case 'receive': {
        const variant = val(a.variant) as string;
        const handed: unknown[] = [];
        sinks.setNestMailSink(async (room, tag, payload) => { handed.push({ room: room.includes(me.deviceId) && room.includes(ben.id), tag, payload }); return true; });
        sinks.setNestBodySink(null);
        const acks: unknown[] = [];
        const deps: Record<string, unknown> = { send: (c: string, f: Record<string, unknown>) => acks.push({ carrier: c, keys: Object.keys(f), type: f.type, v: f.v, id: f.id, from: f.from, to: f.to }) };
        let f: Record<string, unknown> = await frame();
        const blob = { blob: new Blob(['x']), sha: 'abc' };
        switch (variant) {
          case 'good': break;
          case 'goodTwice': await R.handleNestCarry(f, deps as never); break;
          case 'type': f.type = 'nest_mail'; break;
          case 'version': f.v = 2; break;
          case 'idShort': f = await frame({ id: 'short' }); break;
          case 'idChars': f = await frame({ id: 'carry ben 0001' }); break;
          case 'fromBad': f.from = 'AC!'; break;
          case 'carrierBad': f.carrier = 'nest/1'; break;
          case 'viaOther': deps.viaNest = 'AC-OTHER-NEST-0000-0000-0000-0001'; break;
          case 'viaSame': deps.viaNest = 'bens-nest-0000-0000-0000-0001'; break;
          case 'sealedEmpty': f.sealed = ''; break;
          case 'sealedLong': f.sealed = 'A'.repeat(NEST_MAIL_MAX_SEALED_CHARS + 1); break;
          case 'jwkCurve': f.jwk = { ...(f.jwk as object), crv: 'P-384' }; break;
          case 'jwkMissing': delete f.jwk; break;
          case 'fromMe': f.from = me.deviceId; break;
          case 'fromNotKey': f.from = mal.id; break;
          case 'sealOther': f = await frame({ sealTo: { id: other.id, jwk: other.pub } }); break;
          case 'toOther': f = await frame({ to: other.id }); break;
          case 'sigMallory': f = await frame({ signer: mal.pair.privateKey }); break;
          case 'innerNotJson': f = await frame({ inner: 'kein json' }); break;
          case 'tagNumber': f = await frame({ tag: 5 }); break;
          case 'payloadObject': f = await frame({ payload: { a: 1 } }); break;
          case 'noSink': sinks.setNestMailSink(null); break;
          case 'sinkFalse': sinks.setNestMailSink(async () => false); break;
          case 'sinkThrows': sinks.setNestMailSink(async () => { throw new Error('x'); }); break;
          case 'mailWithBody': deps.body = blob; break;
          case 'bodyNoBody': f = await frame({ tag: 'nest:body' }); break;
          case 'copyNoBody': f = await frame({ tag: R.COPY_CARRY_TAG }); break;
          case 'leaveWithBody': f = await frame({ tag: 'space_leave' }); deps.body = blob; break;
          case 'doorMail': deps.door = { authors: [ben.id] }; break;
          case 'doorOther': f = await frame({ tag: R.COPY_CARRY_TAG }); deps.door = { authors: [mal.id] }; break;
          case 'furtherMail': deps.identity = { ...me, deviceId: other.id }; break;
          default: throw new Error(`people vectors: no variant ${variant}`);
        }
        const outcome = await R.handleNestCarry(f, deps as never);
        return { ret: text(named({ outcome, acks, handed })) };
      }
      case 'send': {
        const variant = val(a.variant) as string;
        const room = `${me.deviceId}:${ben.id}`.split(':').sort().join(':');
        localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: 'AC-MY-NEST-0000-0000-0000-0001', jwk: { kty: 'EC', crv: 'P-256', x: 'nx', y: 'ny' }, line: { key: 'K'.repeat(43), at: '2026-11-01T00:00:00.000Z' }, at: '2026-11-01T00:00:00.000Z', sig: 'c2ln' }));
        const targetNest = { nestId: other.id, jwk: other.pub, line: { key: 'L'.repeat(43), at: '2026-11-01T00:00:00.000Z' } };
        const body = { addr: 'obj-1', size: 10, sha: 'ab' };
        const args: Record<string, unknown> = { roomId: room, target: ben.id, tag: 'untagged:message', payload: '{"_t":"msg"}', now: () => Date.parse('2026-11-20T10:00:00.000Z') };
        if (variant.startsWith('door')) {
          if (variant === 'doorNoLine') localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: 'AC-MY-NEST', jwk: { x: 'nx', y: 'ny' }, sig: 'c2ln' }));
          // 5146j/g: a door carries the target's own key from my Nest — Ben is a contact, so his line part kept beside my card.
          else {
            const card = JSON.parse(localStorage.getItem('aregoland_own_nest_card') as string) as Record<string, unknown>;
            const hex = ben.id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
            localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ ...card, lines: { nestId: card.nestId, parts: { [hex]: { key: 'M'.repeat(43), at: '2026-11-01T00:00:00.000Z', sig: 'c2ln', ref: 'R'.repeat(22) } }, ended: true } }));
          }
          if (variant !== 'doorNoBody') {
            const d = await S.buildNestDoor({ target: ben.id, targetJwk: ben.pub, space: variant === 'doorNoSpace' ? '' : 'haus-1', now: args.now as () => number });
            return { ret: text(named({ door: typeof d === 'string' && d.length > 0 ? 'sealed' : d })) };
          }
          args.door = 'DOOR';
        }
        switch (variant) {
          case 'noNest': localStorage.removeItem('aregoland_own_nest_card'); break;
          case 'good': break;
          case 'toMe': args.target = me.deviceId; break;
          case 'foreignRoom': args.roomId = `${other.id}:${ben.id}`; break;
          case 'noKey': args.target = mal.id; break;
          case 'withNest': args.targetNest = targetNest; break;
          case 'nestIsMe': args.targetNest = { ...targetNest, nestId: me.deviceId }; break;
          case 'withNestBody': args.targetNest = targetNest; args.body = body; break;
          case 'withBodyDoor': args.body = body; args.door = 'DOOR'; break;
          case 'doorNoBody': break;
          case 'tooBig': args.payload = 'x'.repeat(200 * 1024); break;
          default: throw new Error(`people vectors: no variant ${variant}`);
        }
        const c = await S.buildCarry(args as never);
        const form = c && {
          // The id hashes the room, whose device ids are fresh per run: told as what it is.
          keys: Object.keys(c), v: c.v, id: c.id === await S.carryIdOf(args.roomId as string, JSON.stringify({ tag: args.tag, payload: args.payload })) ? 'carryIdOf(room, inner)' : c.id, from: c.from, jwkKeys: Object.keys(c.jwk), sealed: c.sealed.length > 0,
          nest: c.nest ? { keys: Object.keys(c.nest), id: c.nest.id, line: c.nest.line ?? null } : null,
          body: c.body ?? null, door: c.door ?? null,
        };
        return { ret: text(named(form)) };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('nest-carry-4459e', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: "Card 10 Nest carry (4459e): signed strings and the packet id exact; a carried frame's outcome, the receipt's form and what the sinks were handed, and a built carry's form, with device ids as role names (keys, signatures and seals are fresh and random per run).",
      sources: ['src/app/lib/nest/nest-carry-receive.ts', 'src/app/lib/nest/nest-carry-send.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-carry', [
    ['no frame was filed', (s) => s.op === 'receive' && typeof s.ret === 'string' && s.ret.includes('"filed"')],
    ['no frame was refused', (s) => s.op === 'receive' && typeof s.ret === 'string' && s.ret.includes('"refused"')],
    ['no carry was built', (s) => s.op === 'send' && typeof s.ret === 'string' && s.ret.includes('"keys"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
