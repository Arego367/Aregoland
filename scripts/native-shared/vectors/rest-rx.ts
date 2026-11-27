/**
 * The live line's last deciding branches (4931ae; `src/app/lib/p2p-manager.ts`,
 * `handleFrame`; 802/1039b/1490af/1758l/3005x): a delivery state request
 * with its `since` (a number, else none), a reported state with its `maxSeq`
 * (only a number); a moment's head without chunks filed at once, a head
 * whose medium this device holds back filed without it, acknowledged and the
 * hold sent back to the sender (with its send id), a head with chunks left
 * to its buffer; a hold of a send of mine — only on the line it runs on; a
 * request for a held medium with a text id; the retired `family_group`
 * dropped.
 *
 * Every step hands one opened frame to the real manager's `handleFrame`
 * (the gate's lookups played as a contact; the moment heads also pass the
 * real buffer registration with the receive bound played), the handlers
 * standing in; what reached them, the receipts, the holds sent and the
 * held sends are recorded. Replayed by the core in
 * `core/tests/vectors_rest_rx.rs`; written from HEAD's web file and through
 * the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');
const OTHER = 'a1a1a1a1a1a1a1a1a1a1a1a1:d1d1d1d1d1d1d1d1d1d1d1d1';

export async function build() {
  const env = installEnv('rest-rx-4931ae');
  const g = globalThis as Record<string, unknown>;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
      const real = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.blocked?.q === 'has') return 'false';
        if (o.menschen?.q === 'gate' && o.menschen.kind === 'dropUnknown') return 'false';
        return real.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];
    type Set_ = { admit?: string; sends?: Array<[string, string]> };
    const drive = async (name: string, t: string, text: string, set: Set_ = {}) => {
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      const log: unknown[] = [];
      const rec = (n: string, out?: unknown) => (...a: unknown[]) => { log.push(['handler', n, ...a]); return out; };
      m.deliveryStateRequestCb = rec('stateRequest');
      m.deliveryStateCb = rec('state');
      m.momentPostCb = rec('momentPost', Promise.resolve({ filed: 'yes' }));
      m.momentMediaRequestCb = rec('mediaRequest');
      m.momentProgressCb = () => {};
      if (set.admit) m.momentMediaAdmitCb = () => set.admit;
      m.sendMomentMediaHold = async (r: string, msg: unknown) => { log.push(['holdSent', r, msg]); return true; };
      m.ackWhenFiled = (r: string, ids: unknown[], f: unknown, how: string) => log.push(['ack', r, ids, how, f instanceof Promise]);
      for (const [id, room] of set.sends ?? []) (m.momentSends as Map<string, string>).set(id, room);
      m.peerForRoom = () => P;
      let threw: string | null = null;
      try {
        await (m.handleFrame as (c: unknown, d: unknown, x: unknown) => Promise<void>).call(m, { roomId: ROOM, destroyed: false }, null, { text, innerMsg: { t } });
      } catch (e) { threw = (e as Error).name; }
      const sweep = m.momentSweepTimer as ReturnType<typeof setInterval> | null;
      if (sweep) clearInterval(sweep);
      steps.push({
        name, t, text, set: J(set), threw,
        log: J(structuredClone(log)),
        heldSends: J([...(m.momentSendsHeld as Set<string>)]),
        held: J([...(m.momentHeld as Map<string, unknown>).keys()]),
        buffers: J([...(m.momentBuffers as Map<string, unknown>).keys()]),
      });
    };
    const O = (o: unknown) => JSON.stringify(o);

    // ── delivery state ─────────────────────────────────────────────────────
    for (const [name, text] of [['a number', O({ since: 5 })], ['zero', O({ since: 0 })], ['a text', O({ since: '5' })], ['null', O({ since: null })], ['none', O({})],
      ['a value', '5'], ['a list', '[1]'], ['the body null', 'null'], ['not JSON', '{kaputt']]) {
      await drive(`state request: ${name}`, 'delivery_state_request', text);
    }
    for (const [name, text] of [['a number', O({ maxSeq: 3 })], ['zero', O({ maxSeq: 0 })], ['a text', O({ maxSeq: '3' })], ['none', O({})], ['a value', '5'], ['the body null', 'null'], ['not JSON', '{kaputt']]) {
      await drive(`state: ${name}`, 'delivery_state', text);
    }

    // ── a moment's head ────────────────────────────────────────────────────
    const H = (o: Record<string, unknown> = {}) => O({ _t: 'moment_start', momentId: 'mo1', moment: { id: 'mo1', text: 'Hallo' }, totalChunks: 0, ...o });
    for (const [name, o, set] of [
      ['no chunks', { _ob: 'ob-1' }], ['no chunks without receipt id', {}], ['no chunks, a numeric receipt id', { _ob: 7 }], ['no chunks, an empty receipt id', { _ob: '' }],
      ['no id', { momentId: '' }], ['a negative count', { totalChunks: -1 }], ['a fraction count', { totalChunks: 1.5 }], ['a text count', { totalChunks: '0' }], ['another inner type', { _t: 'x' }],
      ['chunks', { totalChunks: 2, mediaKind: 'video', mediaBytes: 20_000, _ob: 'ob-1' }],
      ['chunks taken by the bound', { totalChunks: 2, mediaKind: 'video', mediaBytes: 20_000, _ob: 'ob-1' }, { admit: 'take' }],
      ['chunks held back', { totalChunks: 2, mediaKind: 'video', mediaBytes: 20_000, _ob: 'ob-1', sendId: 's1' }, { admit: 'too-big' }],
      ['chunks held back without send id', { totalChunks: 2, mediaKind: 'audio', mediaBytes: 20_000, _ob: 'ob-1' }, { admit: 'no-room' }],
      ['chunks held back, a numeric send id', { totalChunks: 2, mediaKind: 'video', mediaBytes: 20_000, sendId: 5 }, { admit: 'too-big' }],
      ['chunks held back without receipt id', { totalChunks: 2, mediaKind: 'video', mediaBytes: 20_000, sendId: 's2' }, { admit: 'too-big' }],
    ] as Array<[string, Record<string, unknown>, Set_?]>) {
      await drive(`moment head: ${name}`, 'moment_start', H(o), set);
    }
    await drive('moment head: null', 'moment_start', 'null');
    await drive('moment head: not JSON', 'moment_start', '{kaputt');

    // ── a hold of my send, a request for a held medium ─────────────────────
    const sends: Array<[string, string]> = [['s1', ROOM], ['s2', OTHER]];
    for (const [name, o] of [['on its line', { sendId: 's1' }], ['on another line', { sendId: 's2' }], ['an unknown send', { sendId: 's9' }], ['a numeric send id', { sendId: 5 }],
      ['another inner type', { _t: 'x', sendId: 's1' }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`hold: ${name}`, 'moment_media_hold', O({ _t: 'moment_media_hold', momentId: 'mo1', ...o }), { sends });
    }
    await drive('hold: null', 'moment_media_hold', 'null', { sends });
    for (const [name, o] of [['a request', { momentId: 'mo1' }], ['an empty id', { momentId: '' }], ['a numeric id', { momentId: 5 }], ['another inner type', { _t: 'x', momentId: 'mo1' }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`media request: ${name}`, 'moment_media_request', O({ _t: 'moment_media_request', ...o }));
    }
    await drive('media request: null', 'moment_media_request', 'null');
    await drive('family_group: dropped', 'family_group', O({ _t: 'family_group', text: 'Hallo' }));
    return { note: 'the live line\'s last deciding branches (4931ae): each step one opened frame through the real manager\'s handleFrame, what reached the handlers, the receipts, the holds sent and the held sends.', room: ROOM, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; log: string; heldSends: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`rest-rx: no step where ${what}`); };
  any('a held moment sent its hold back', steps.some((s) => s.log.includes('"holdSent"')));
  any('a send of mine was held', steps.some((s) => s.heldSends !== '[]'));
  any('a state request reached its handler', steps.some((s) => s.log.includes('"stateRequest"')));
  if (steps.length < 40) problems.push(`rest-rx: only ${steps.length} steps`);
  return problems;
}
