/**
 * House chat records, slice b (N2, 4014b; card 6 part 7b): written by the web
 * app's own functions in `space-chats.ts` —
 *
 * * `cases`: the wire rules — the wire form (the allowlist, in its order),
 *   the door for a message from outside (an id, bound to the channel of the
 *   room it came from, `sig2` a text or absent, the sealed block at most 90 MB,
 *   the rest at most 64 KB), the stored budget, the stripped outgoing form,
 *   the payload sealed under the sender key (the sent form), the two canonical
 *   forms and the signature payload, the decrypted payload's check and how it
 *   fills the message (thrown as the web threw, with its message), the replay
 *   key, unsigned, the second signature's rule (`asked`: `Date.parse` of a
 *   time not in ISO form), the back-fill plan and the pending buffer's
 *   admission before the key check;
 * * `scenarios`, with the harness of `people.ts`: the history
 *   `aregoland_space_chats` (read past an unreadable blob, which a write first
 *   moves aside to `aregoland_space_chats_unreadable` — or does not write at
 *   all; saved once per replay key, the newest 500 per channel, the largest
 *   newest rest that fits a store with a quota, the media id attached, found)
 *   and the pending buffer `aregoland_space_chat_pending_decrypt` (read from
 *   every shape, one entry per id, its local time, three days, 512 KiB over
 *   all channels with the oldest out first, removed with its count) — every
 *   step with its answer and the stored texts after.
 *
 * Signing, hashing, sealing and opening, the media store, the events and the
 * storage notices stay on the web.
 *
 * Since 4014b these functions are adapters over the core
 * (`core/src/cards/house/space_chats.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_chat_records.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, withRig, T0, MIN, DAY } from './people';

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

type Case = { fn: string; args: Record<string, string>; ret: string | null; asked?: { fn: string; args: (string | null)[]; answer: unknown }[] };

const CHATS = 'aregoland_space_chats';
const UNREADABLE = 'aregoland_space_chats_unreadable';
const PENDING = 'aregoland_space_chat_pending_decrypt';
export const KEYS = [CHATS, UNREADABLE, PENDING] as const;

const A = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const B = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const CH = 'ch-general';
const CH2 = 'ch-news';
const PUB = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const msg = (o: Record<string, unknown> = {}) => ({
  id: 'm-1', channelId: CH, authorId: A, authorName: 'Ana', text: 'Hallo', timestamp: '2026-11-05T10:00:00.000Z', ...o,
});
const signed = (o: Record<string, unknown> = {}) => msg({ sig: 'c2lnLTE=', sig2: 'c2lnLTI=', senderPublicKeyJwk: PUB, ...o });
const sealed = (o: Record<string, unknown> = {}) => signed({ text: '', authorName: '', enc: { algo: 'aes-gcm-v1', iv: 'aXY=', ct: 'Y3Q=' }, ...o });

// ── what arrives over the wire ──────────────────────────────────────────────
const WIRES: unknown[] = [
  msg(), signed(), sealed(), sealed({ mls: { algo: 'mls-rfc9420-v1', msg: 'bWxz', epoch: 3 }, enc: undefined }),
  null, undefined, 5, 'x', [], [msg()], {},
  msg({ id: 5 }), msg({ id: undefined }), msg({ id: '' }),
  msg({ channelId: CH2 }), msg({ channelId: '' }), msg({ channelId: undefined }), msg({ channelId: 5 }),
  signed({ sig2: 5 }), signed({ sig2: null }), signed({ sig2: undefined }),
  // fields outside the allowlist stay behind, whatever they are
  msg({ junk: 'x'.repeat(100), mediaId: 'local-1', type: 'image', fileData: 'data:x', fileName: 'f', mentions: [B], relatedTaskId: 't', __proto__x: 1 }),
  sealed({ enc: { algo: 'aes-gcm-v1', iv: 'i', ct: 5 } }), sealed({ enc: 'enc-as-text' }), sealed({ enc: ['a', 'b'] }), sealed({ enc: null }),
  sealed({ mls: { msg: 7 } }),
  msg({ text: 'Grüße 🎉 ä', authorName: 'Zoë' }), msg({ text: 'lone \ud800 half' }),
  { channelId: CH, id: 'm-9', authorId: A, timestamp: 't', text: '', authorName: '', sig: 'z', senderPublicKeyJwk: PUB, enc: { ct: 'c' }, mls: { msg: 'm' }, sig2: 'y' },
];

/** Around the 64 KB bound of everything but the sealed block: only the door and the budget judge them. */
const BIG: unknown[] = [
  msg({ authorName: 'n'.repeat(64 * 1024) }), msg({ authorName: 'n'.repeat(64 * 1024 - 200) }), msg({ text: 't'.repeat(65_400) }),
  signed({ sig: 's'.repeat(66_000) }), sealed({ enc: { algo: 'aes-gcm-v1', iv: 'i'.repeat(66_000), ct: 'c' } }),
  sealed({ enc: { algo: 'aes-gcm-v1', iv: 'i', ct: 'c'.repeat(66_000) } }), sealed({ mls: { algo: 'mls-rfc9420-v1', msg: 'm'.repeat(66_000), epoch: 1 } }),
  sealed({ enc: { algo: 'aes-gcm-v1', iv: 'i', ct: 66_000 }, x: 1 }),
];

// ── a decrypted payload ─────────────────────────────────────────────────────
const PAYLOADS: unknown[] = [
  { text: 'Hallo' }, { text: 'Hallo', authorName: 'Ana', type: 'text' }, {}, { text: 5 }, { text: null }, { text: undefined },
  null, 5, 'x', [], [{ text: 'a' }], true,
  ...['text', 'image', 'audio', 'file', 'video', '', 'TEXT', 5, null].map((t) => ({ text: 'a', type: t })),
  ...[0, 1, 2 ** 53 - 1, 2 ** 53, -1, 1.5, '5', null].map((n) => ({ text: 'a', fileSize: n })),
  { text: 'a', fileHash: 'h'.repeat(64), fileSize: 10 }, { text: 'a', fileHash: 'h'.repeat(256), fileSize: 0 }, { text: 'a', fileHash: 'h'.repeat(257), fileSize: 1 },
  { text: 'a', fileHash: 'h' }, { text: 'a', fileHash: '' }, { text: 'a', fileHash: 5, fileSize: 1 }, { text: 'a', fileHash: 'h', fileSize: null },
  { text: 'a', mentions: [] }, { text: 'a', mentions: [A, B] }, { text: 'a', mentions: Array(500).fill(A) }, { text: 'a', mentions: Array(501).fill(A) },
  { text: 'a', mentions: [null, A] }, { text: 'a', mentions: [5] }, { text: 'a', mentions: ['m'.repeat(1025)] }, { text: 'a', mentions: 'AB' }, { text: 'a', mentions: null },
  { text: 'a', authorName: 'n'.repeat(1024) }, { text: 'a', authorName: 'n'.repeat(1025) }, { text: 'a', authorName: 5 },
  { text: 'a', fileName: 'f'.repeat(1025) }, { text: 'a', fileMime: 7 }, { text: 'a', relatedTaskId: 't'.repeat(1025) }, { text: 'a', relatedTaskTitle: [] },
  { text: 'a', fileData: 'data:image/png;base64,AAAA', fileName: 'b.png', fileMime: 'image/png', type: 'image' },
  { text: 'a', type: 'nope', fileSize: -1 }, { text: 5, authorName: 5 },
  { text: 'a', extra: 'weg', enc: { ct: 'x' }, sig: 'forged', authorId: B },
];
const HOSTS: unknown[] = [sealed(), sealed({ authorName: 'Wire-Name' }), sealed({ type: 'image', fileData: 'old' }), msg({ mentions: [A] })];

// ── the canonical forms ─────────────────────────────────────────────────────
const CONTENTS: unknown[] = [
  msg(), msg({ text: undefined, authorName: undefined }), msg({ type: 'image', fileData: 'data:x', fileName: 'a.png', fileMime: 'image/png' }),
  msg({ mentions: [A] }), msg({ mentions: [] }), msg({ mentions: 'AB' }), msg({ mentions: {} }), msg({ relatedTaskId: 't-1', relatedTaskTitle: 'Müll' }),
  msg({ relatedTaskId: '' }), msg({ fileHash: 'abc', fileSize: 9 }), msg({ fileHash: 'abc' }), msg({ fileHash: '', fileSize: 9 }),
  msg({ text: null, type: null, fileData: null }), msg({ authorName: { name: 'x' } }), msg({ text: 'Grüße 🎉' }),
  msg({ type: 'file', fileHash: 'h', fileSize: 0, mentions: [B], relatedTaskTitle: 'x', extra: 1 }),
];

export async function build() {
  return withRig('house-chat-records', KEYS, async (rig) => {
    const C = await import('../../../src/app/lib/space-chats');
    const cases: Case[] = [];
    const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown, asked?: Case['asked']) => {
      const argText: Record<string, string> = {};
      for (const [k, v] of Object.entries(args)) {
        const t = J(v);
        if (t !== undefined) argText[k] = t;
      }
      const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]));
      let ret: string | null;
      try {
        const v = run(fresh);
        ret = v === undefined ? null : JSON.stringify(v);
      } catch (err) {
        const name = (err as Error)?.name ?? 'Error';
        // Only this file's own error carries its sentence; V8's texts are V8's.
        ret = name === 'SpaceChatPayloadInvalidError' ? `throws ${name}: ${(err as Error).message}` : `throws ${name}`;
      }
      cases.push(asked ? { fn, args: argText, ret, asked } : { fn, args: argText, ret });
    };
    const M = (a: Record<string, unknown>) => a.msg as never;

    for (const raw of WIRES) {
      for (const channelId of [CH, CH2, '', undefined]) {
        add('acceptIncomingWire', { raw, channelId }, (a) => C.acceptIncomingWire(a.raw, a.channelId as string));
      }
      if (raw && typeof raw === 'object') {
        add('toWireForm', { msg: raw }, (a) => C.toWireForm(M(a)));
        add('fitsStoredBudget', { msg: raw }, (a) => C.fitsStoredBudget(M(a)));
        add('stripPlaintextContent', { msg: raw }, (a) => C.stripPlaintextContent(M(a)));
        add('spaceChatMessageKey', { msg: raw }, (a) => C.spaceChatMessageKey(M(a)));
        add('isUnsignedMessage', { msg: raw }, (a) => C.isUnsignedMessage(M(a)));
      }
    }
    for (const raw of BIG) {
      add('acceptIncomingWire', { raw, channelId: CH }, (a) => C.acceptIncomingWire(a.raw, a.channelId as string));
      add('fitsStoredBudget', { msg: raw }, (a) => C.fitsStoredBudget(M(a)));
    }
    for (const m of [null, 5]) add('spaceChatMessageKey', { msg: m }, (a) => C.spaceChatMessageKey(M(a)));
    for (const host of HOSTS) {
      for (const payload of PAYLOADS) {
        add('applyDecryptedContent', { msg: host, payload }, (a) => C.applyDecryptedContent(M(a), a.payload));
      }
    }
    for (const m of CONTENTS) {
      add('canonicalContentV1', { msg: m }, (a) => C.canonicalContentV1(M(a)));
      add('canonicalContentV2', { msg: m }, (a) => C.canonicalContentV2(M(a)));
      add('extractPayload', { msg: m }, (a) => C.extractPayload(M(a)));
    }
    for (const args of [
      { senderDeviceId: A, channelId: CH, timestamp: '2026-11-05T10:00:00.000Z', contentHash: 'ab' },
      { senderDeviceId: A, channelId: CH, timestamp: undefined, contentHash: 'ab' },
      { contentHash: 'ab', timestamp: 't', channelId: 5, senderDeviceId: null, extra: 1 },
      {},
    ]) add('signaturePayload', { args }, (a) => C.signaturePayload(a.args as never));
    // the second signature's rule — `Date.parse` of a time not in ISO form is the web's;
    // only forms that name their zone (or none it could read): a local-time form would
    // make the file depend on the zone it is written in
    for (const o of [
      { sig2: 'x' }, { sig2: '' }, { sig2: 5 }, { sig2: null }, { sig2: undefined, timestamp: '2026-10-19T23:59:59.999Z' },
      { sig2: undefined, timestamp: '2026-10-20T00:00:00.000Z' }, { sig2: undefined, timestamp: '2026-11-05T10:00:00.000Z' },
      { sig2: undefined, timestamp: 'Mon, 19 Oct 2026 10:00:00 GMT' }, { sig2: undefined, timestamp: 'Tue, 20 Oct 2026 10:00:00 GMT' },
      { sig2: undefined, timestamp: 'kaputt' }, { sig2: undefined, timestamp: '' }, { sig2: undefined, timestamp: undefined },
      { sig2: undefined, timestamp: '2026-10-19' }, { sig2: undefined, timestamp: '+275760-09-13T00:00:00.000Z' },
    ]) {
      const m = signed(o);
      const ts = (m as Record<string, unknown>).timestamp;
      const asked = [{ fn: 'dateParse', args: [JSON.stringify(String(ts))], answer: Number.isNaN(Date.parse(ts as string)) ? null : Date.parse(ts as string) }];
      add('sig2Check', { msg: m }, (a) => C.sig2Check(M(a)), asked);
    }
    // the back-fill plan
    for (const m of [msg(), msg({ authorId: B }), msg({ channelId: CH2 }), msg({ fileHash: 'h' }), msg({ fileHash: '' }), msg({ channelId: undefined }), msg({ authorId: undefined })]) {
      for (const own of [A, B, undefined, '']) {
        for (const mls of [false, true]) {
          add('backfillPlan', { msg: m, channelId: CH, ownDeviceId: own, mls }, (a) => C.backfillPlan(M(a), a.channelId as string, a.ownDeviceId as string, a.mls as boolean));
        }
      }
    }
    // the pending buffer's admission before the key check
    for (const m of [msg(), signed(), msg({ sig: 'x' }), msg({ senderPublicKeyJwk: PUB }), signed({ sig: '' })]) {
      for (const outsider of [false, true]) {
        for (const roles of [[], ['member'], ['guest'], ['guest', 'member']]) {
          for (const channel of [{}, { writeRoles: [] }, { writeRoles: ['member'] }, { writeRoles: ['admin', 'member'] }]) {
            add('pendingAdmissionFrom', { msg: m, outsider, authorRoles: roles, channel }, (a) => C.pendingAdmissionFrom(M(a), a.outsider as boolean, a.authorRoles as string[], a.channel as never));
          }
        }
      }
    }

    // ── the stores ──
    const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
    const arg = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
    const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...arg(o) });
    const save = (channelId: unknown, m: unknown) => st('save', { channelId, msg: m });
    const many = (n: number, o: (i: number) => Record<string, unknown> = () => ({})) => Array.from({ length: n }, (_, i) => msg({ id: `m-${i}`, text: `n${i}`, ...o(i) }));
    const scenarios: Scenario[] = [
      {
        name: 'the history',
        steps: [
          st('load', { channelId: CH }), st('loadAll'), st('isStored', { channelId: CH, msg: msg() }),
          save(CH, msg()), save(CH, msg()), save(CH, msg({ text: 'other text, same id' })), st('load', { channelId: CH }),
          // a signed message is known by its signature, not its id
          save(CH, signed({ id: 's-1' })), save(CH, signed({ id: 's-2' })), save(CH, signed({ id: 's-3', sig: 'b3RoZXI=' })),
          save(CH, msg({ id: 'u-1', sig: 'c2lnLTE=' })), st('isStored', { channelId: CH, msg: signed({ id: 'fresh' }) }),
          save(CH2, msg({ channelId: CH2, id: 'n-1' })), st('loadAll'),
          st('find', { channelId: CH, msgId: 'm-1' }), st('find', { channelId: CH, msgId: 'none' }), st('find', { channelId: 'none', msgId: 'm-1' }),
          st('attach', { channelId: CH, msgId: 'm-1', mediaId: 'media-1' }), st('attach', { channelId: CH, msgId: 'none', mediaId: 'x' }),
          st('attach', { channelId: 'none', msgId: 'm-1', mediaId: 'x' }), st('find', { channelId: CH, msgId: 'm-1' }),
          { op: 'full', on: true }, save(CH, msg({ id: 'late' })), st('attach', { channelId: CH, msgId: 's-1', mediaId: 'm' }), { op: 'full', on: false },
          st('load', { channelId: CH }),
        ],
      },
      {
        name: 'the newest 500',
        steps: [
          raw(CHATS, { [CH]: Array.from({ length: 500 }, (_, i) => ({ id: `m-${i}` })), [CH2]: [msg({ channelId: CH2 })] }),
          save(CH, msg({ id: 'm-500' })), st('load', { channelId: CH }), save(CH, msg({ id: 'm-0' })), save(CH, msg({ id: 'm-1' })),
        ],
      },
      {
        name: 'a store with a quota',
        steps: [
          raw(CHATS, { [CH]: many(40), [CH2]: many(5, () => ({ channelId: CH2 })) }),
          { op: 'quota', chars: 9_000 }, save(CH, msg({ id: 'q-1', text: 'q'.repeat(200) })), st('load', { channelId: CH }),
          { op: 'quota', chars: 3_200 }, save(CH, msg({ id: 'q-2' })), st('load', { channelId: CH }),
          // the other channel eats the space: nothing of it is sacrificed
          { op: 'quota', chars: 1_200 }, save(CH, msg({ id: 'q-3', text: 'big'.repeat(200) })), st('loadAll'),
          { op: 'quota', chars: null },
        ],
      },
      {
        name: 'an unreadable history',
        steps: [
          raw(CHATS, '{kaputt'), st('load', { channelId: CH }), st('loadAll'), st('isStored', { channelId: CH, msg: msg() }),
          { op: 'full', on: true }, save(CH, msg()), { op: 'full', on: false },
          save(CH, msg()), st('loadAll'),
          raw(CHATS, '[1,2]'), save(CH, msg({ id: 'x' })),
          raw(CHATS, 'null'), st('attach', { channelId: CH, msgId: 'x', mediaId: 'm' }),
          raw(CHATS, '5'), st('loadAll'),
          raw(CHATS, { [CH]: 'not a list', [CH2]: { a: 1 }, other: [null] }), st('load', { channelId: CH }), st('load', { channelId: CH2 }),
          save(CH, msg()), st('isStored', { channelId: 'other', msg: msg() }), save('other', msg()), st('find', { channelId: 'other', msgId: 'm-1' }),
          raw(CHATS, { [CH]: [5, 'x', { id: 'm-1' }] }), st('find', { channelId: CH, msgId: 'm-1' }), st('attach', { channelId: CH, msgId: 'm-1', mediaId: 'z' }),
          raw(CHATS, `{"constructor":[${j(msg())}],"__proto__":[${j(msg())}],"toString":5}`), st('load', { channelId: 'constructor' }), st('load', { channelId: 'toString' }),
          st('load', { channelId: '__proto__' }), save('__proto__', msg({ id: 'p' })), st('loadAll'),
        ],
      },
      {
        name: 'the pending buffer',
        steps: [
          st('pLoad', { channelId: CH }), st('pAdd', { channelId: CH, msg: sealed() }), st('pAdd', { channelId: CH, msg: sealed({ text: 'again' }) }),
          st('pAdd', { channelId: CH2, msg: sealed({ id: 'p-2', channelId: CH2 }) }), st('pLoad', { channelId: CH }), st('pLoad', { channelId: CH2 }),
          st('pRemove', { channelId: CH, ids: ['m-1', 'none'] }), st('pRemove', { channelId: CH, ids: ['m-1'] }), st('pRemove', { channelId: 'none', ids: [] }),
          // three days, by the local time — never by the message's own stamp
          st('pAdd', { channelId: CH, msg: sealed({ id: 'old', timestamp: '2099-01-01T00:00:00.000Z' }) }),
          { ...st('pPurge'), now: T0 + 3 * DAY - MIN }, { ...st('pLoad', { channelId: CH }), now: T0 + 3 * DAY - MIN },
          { ...st('pPurge'), now: T0 + 4 * DAY }, { ...st('pLoad', { channelId: CH }), now: T0 + 4 * DAY },
          // entries from before 829 carry no time: adopted now, then due
          raw(PENDING, { [CH]: [sealed({ id: 'legacy' }), sealed({ id: 'odd', _pendingAt: 'abc' }), sealed({ id: 'str', _pendingAt: String(T0 + 10 * DAY) })] }),
          { ...st('pPurge'), now: T0 + 10 * DAY }, { ...st('pLoad', { channelId: CH }), now: T0 + 10 * DAY },
          { ...st('pPurge'), now: T0 + 14 * DAY }, { ...st('pLoad', { channelId: CH }), now: T0 + 14 * DAY },
          { op: 'full', on: true }, st('pAdd', { channelId: CH, msg: sealed({ id: 'f' }) }), st('pRemove', { channelId: CH, ids: ['f'] }), { op: 'full', on: false },
        ],
      },
      {
        name: 'the byte budget',
        steps: [
          // alone over the budget: never taken in, nothing waiting is pushed out
          st('pAdd', { channelId: CH, msg: sealed({ id: 'huge', enc: { algo: 'aes-gcm-v1', iv: 'i', ct: 'c'.repeat(525_000) } }) }),
          st('pAdd', { channelId: CH2, msg: sealed({ id: 'b-0', channelId: CH2, enc: { algo: 'aes-gcm-v1', iv: 'i', ct: 'c'.repeat(262_000) } }) }),
          // over all channels together: the oldest goes first
          st('pAdd', { channelId: CH, msg: sealed({ id: 'b-1', enc: { algo: 'aes-gcm-v1', iv: 'i', ct: 'c'.repeat(262_000) } }) }),
        ],
      },
      {
        name: 'a pending buffer of odd shapes',
        steps: [
          raw(PENDING, '{kaputt'), st('pLoad', { channelId: CH }), st('pAdd', { channelId: CH, msg: sealed() }),
          raw(PENDING, '[1]'), st('pLoad', { channelId: CH }),
          raw(PENDING, { [CH]: [null, 5, 'x', [1], { id: 'ok' }], [CH2]: 'no list', '7': [{ id: 'seven' }] }), st('pLoad', { channelId: CH }), st('pLoad', { channelId: CH2 }),
          st('pAdd', { channelId: '7', msg: sealed({ id: 'eight' }) }), st('pRemove', { channelId: CH, ids: ['ok', 5] }),
        ],
      },
    ];

    const realSet = Storage.prototype.setItem;
    let quota: number | null = null;
    const used = () => { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; n += k.length + (localStorage.getItem(k) ?? '').length; } return n; };
    const p = (step: Step, k: string) => (step[k] === undefined ? undefined : JSON.parse(step[k] as string));
    let out;
    try {
      out = await play(rig, scenarios, (step) => {
        if (step.op === 'quota') {
          quota = step.chars as number | null;
          Storage.prototype.setItem = quota === null ? realSet : function (this: Storage, k: string, v: string) {
            const before = (this.getItem(k) ?? '');
            if (used() - (before ? k.length + before.length : 0) + k.length + v.length > (quota as number)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
            realSet.call(this, k, v);
          };
          if (quota === null) rig.setFull(false);
          return true;
        }
        return commonOps(rig, () => ({}))(step);
      }, async (step) => {
        switch (step.op) {
          case 'load': return { ret: C.loadSpaceChatMessages(p(step, 'channelId')) };
          case 'loadAll': return { ret: C.loadAllSpaceChatMessages() };
          case 'isStored': return { ret: C.isSpaceChatMessageStored(p(step, 'channelId'), p(step, 'msg')) };
          case 'save': return { ret: C.saveSpaceChatRecord(p(step, 'channelId'), p(step, 'msg')) };
          case 'attach': return { ret: C.attachSpaceChatMediaRecord(p(step, 'channelId'), p(step, 'msgId'), p(step, 'mediaId')) };
          case 'find': return { ret: C.findSpaceChatMessage(p(step, 'channelId'), p(step, 'msgId')) };
          case 'pLoad': return { ret: C.loadPendingDecrypt(p(step, 'channelId')) };
          case 'pAdd': return { ret: C.addPendingDecryptRecord(p(step, 'channelId'), p(step, 'msg')) };
          case 'pPurge': C.purgeExpiredPendingDecrypt(); return { ret: undefined };
          case 'pRemove': return { ret: C.removePendingDecrypt(p(step, 'channelId'), p(step, 'ids')) };
          default: throw new Error(`people vectors: house-chat-records has no op ${step.op}`);
        }
      });
    } finally {
      Storage.prototype.setItem = realSet;
    }
    return {
      note: 'Card 6 house chat records (4014b): cases — one web function (fn), its arguments as JSON text (absent = undefined), its answer ret (JSON text, null = undefined, or throws <name>, with its sentence for SpaceChatPayloadInvalidError), the web\'s answers it needed (asked); scenarios — the history and the pending buffer step by step with the stored texts after.',
      sources: ['src/app/lib/space-chats.ts'],
      cases,
      scenarios: out,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-chat-records: no case where ${what}`);
  };
  any('a wire message passed the door', (c) => c.fn === 'acceptIncomingWire' && (c.ret ?? '').startsWith('{'));
  any('another channel was refused', (c) => c.fn === 'acceptIncomingWire' && c.ret === 'null' && (c.args.raw ?? '').includes('ch-news') && c.args.channelId === '"ch-general"');
  any('a payload was refused', (c) => c.fn === 'applyDecryptedContent' && (c.ret ?? '').startsWith('throws SpaceChatPayloadInvalidError'));
  any('a back-filled message was left out', (c) => c.fn === 'backfillPlan' && c.ret === 'null');
  any('a signed message waits for its key check', (c) => c.fn === 'pendingAdmissionFrom' && c.ret === '"check-key"');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  const has = (what: string, ok: (s: { op: string; ret: unknown }) => boolean) => {
    if (!steps.some(ok)) problems.push(`house-chat-records: no step where ${what}`);
  };
  has('a save trimmed the channel', (s) => s.op === 'save' && s.ret === 'trimmed');
  has('a save stayed unsaved', (s) => s.op === 'save' && s.ret === 'unsaved');
  has('a replay was a duplicate', (s) => s.op === 'save' && s.ret === 'duplicate');
  has('the budget dropped an entry', (s) => s.op === 'pAdd' && JSON.stringify(s.ret) === '{"held":false,"unsaved":false}');
  if (doc.cases.length < 750) problems.push(`house-chat-records: only ${doc.cases.length} cases`);
  return problems;
}
