/**
 * The live line's outbound receipts (4931e; `src/app/lib/p2p-manager.ts`,
 * `acknowledgeDroppedStranger`, `ackWhenFiled`, `issueReceipt`,
 * `sendDeliveryAck`; 802/1816/1818/1844/2013o/2042/3404g/4220ba): which ids
 * of a dropped stranger's frame are acknowledged (chat ids of `msg` and
 * `group_msg`, a file's chunk id, a door frame's `_ob`; texts of 1–128
 * units; only on a pair room), what a handler's verdict lets out (a stored
 * yes for exactly its id — the others withheld as vouched elsewhere —, a
 * due receipt for all, a `not-yet` withheld with its reason, a handler that
 * gave nothing or threw), what counts as filed for the Nest, which frame
 * carries a receipt, and the `msg_ack` body (the spread form only to a peer
 * that announced it).
 *
 * The methods run on the real manager's prototype; the sends are recorded
 * where they leave (`issueReceipt`, `sendPacketAck`, the channel), a stored
 * yes is issued by the chat history itself (its look into the history played
 * at the core's door), the withheld reasons are read from the delivery
 * probe's lines. Replayed by the core in `core/tests/vectors_rx_ack.rs`;
 * written from HEAD's web file and through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';

export async function build() {
  const env = installEnv('rx-ack-4931e');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    const lines: string[] = [];
    const mod = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
    const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string; act: (c: unknown, a: string) => string } } }).AppCore.prototype;
    const realQuery = proto.query;
    const realAct = proto.act;
    proto.query = function (card: unknown, q: string) {
      const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
      if (o.history?.q === 'has') return 'true';
      return realQuery.call(this, card, q);
    };
    proto.act = function (card: unknown, a: string) {
      const o = JSON.parse(a) as Record<string, Record<string, unknown>>;
      if (o.diag?.op === 'log' && o.diag.probe === 'delivery' && typeof o.diag.detail === 'string' && o.diag.detail.includes('Grund:')) lines.push(o.diag.detail);
      return realAct.call(this, card, a);
    };
    const { setProbeEnabled } = await import('../../../src/app/lib/diagnostics');
    setProbeEnabled('delivery', true);
    const M = await import('../../../src/app/lib/p2p-manager');
    const RV = await import('../../../src/app/lib/receipt-verdict');
    const { receiptFromHistory } = await import('../../../src/app/lib/chats');
    const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
    const steps: Array<Record<string, unknown>> = [];
    let n = 0;
    const room = () => [ME, `c${String(++n).padStart(23, '0')}`].sort().join(':');

    // ── a dropped stranger's ids ───────────────────────────────────────────
    const texts: unknown[] = [
      { _t: 'msg', id: 'm1', text: 'x' }, { _t: 'group_msg', id: 'g1' }, { _t: 'msg', id: 'm1', chunkId: 'k1', _ob: 'o1' },
      { _t: 'file_chunk', id: 'f1', chunkId: 'k2' }, { _t: 'task_invite', _ob: 'o2', id: 'nein' }, { _t: 'msg', id: '' },
      { _t: 'msg', id: 'i'.repeat(128) }, { _t: 'msg', id: 'i'.repeat(129) }, { _t: 'msg', id: 5, chunkId: null, _ob: 7 },
      { _t: 'Msg', id: 'm2' }, { id: 'm3' }, [], [1], null, 5, 'text', { _ob: '' },
    ];
    for (const t of texts) {
      for (const [label, r] of [['pair room', room()], ['group room', 'group-abc']] as const) {
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        const calls: unknown[] = [];
        m.ackWhenFiled = (roomId: string, ids: string[], v: { filed: string; why?: string }, via: string) => calls.push({ ids, filed: v.filed, via });
        const text = typeof t === 'string' ? t : JSON.stringify(t);
        (m.acknowledgeDroppedStranger as (r: string, t: string) => void).call(m, r, text);
        steps.push({ name: `stranger ${label}: ${text}`, fn: 'stranger', room: r, text, calls: J(calls) });
      }
    }

    {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const calls: unknown[] = [];
      m.ackWhenFiled = (_r: string, ids: string[], v: { filed: string }, via: string) => calls.push({ ids, filed: v.filed, via });
      const r = room();
      (m.acknowledgeDroppedStranger as (r: string, t: string) => void).call(m, r, '{kaputt');
      steps.push({ name: 'stranger: text that does not parse', fn: 'stranger', room: r, text: '{kaputt', calls: J(calls) });
    }

    // ── what a verdict lets out ────────────────────────────────────────────
    const verdicts: Array<[string, () => unknown]> = [
      ['no verdict', () => undefined],
      ['never', () => RV.neverFiled('nie')],
      ['not yet', () => RV.notYetFiled('noch nicht, Speicher voll')],
      ['a yes nobody issued', () => ({ filed: 'yes' })],
      ['a promise of never', () => Promise.resolve(RV.neverFiled('später nie'))],
      ['a handler that throws', () => { const p = Promise.reject(new Error('kaputt')); p.catch(() => undefined); return p; }],
      ['the history\'s yes for m1', () => receiptFromHistory('r', 'm1')],
      ['the history\'s yes for m1, later', () => Promise.resolve(receiptFromHistory('r', 'm1'))],
    ];
    const idLists: string[][] = [['m1'], ['m1', 'm2'], ['m2'], ['m1', 'm1', 'm3'], ['m2', 'm1'], []];
    for (const [vName, make] of verdicts) {
      for (const ids of idLists) {
        for (const via of ['message-ack', 'door-ack']) {
          const r = room();
          const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
          const issued: unknown[] = [];
          const nest: Array<Promise<boolean>> = [];
          m.nestIngestVerdicts = nest;
          m.issueReceipt = async (roomId: string, i: string[], v: string) => { issued.push({ same: roomId === r, ids: i, via: v }); };
          lines.length = 0;
          (m.ackWhenFiled as (r: string, i: string[], v: unknown, via: string) => void).call(m, r, ids, make(), via);
          await settle();
          const nestOut = await Promise.all(nest);
          steps.push({ name: `verdict ${vName}: ${J(ids)} ${via}`, fn: 'verdict', verdict: vName, ids: J(ids), via, issued: J(issued), nest: J(nestOut), withheld: J(lines.map((l) => l.replace(/^device=\S+ · /, ''))) });
        }
      }
    }

    // ── which frame carries it ─────────────────────────────────────────────
    for (const via of ['message-ack', 'door-ack', 'other']) {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const sent: unknown[] = [];
      m.sendDeliveryAck = async (_r: string, ids: string[]) => { sent.push(['msg_ack', ids]); };
      m.sendPacketAck = async (_r: string, ids: string[]) => { sent.push(['pkt_ack', ids]); };
      await (m.issueReceipt as (r: string, i: string[], v: string) => Promise<void>).call(m, room(), ['x1'], via);
      steps.push({ name: `route: ${via}`, fn: 'route', via, sent: J(sent) });
    }

    // ── the msg_ack body ───────────────────────────────────────────────────
    const capables: unknown[] = [true, false, undefined, 'true', 1, null];
    const mirrors: Array<[string, () => Promise<boolean>]> = [['travels', async () => true], ['stays', async () => false]];
    for (const capable of capables) {
      for (const [mName, mirror] of mirrors) {
        for (const ids of [['m1'], ['m1', 'm2'], [], ['\ud800x']]) {
          const r = room();
          const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
          const bodies: string[] = [];
          let asked = 0;
          m.conns = new Map([[r, { roomId: r, peerSpreadAckCapable: capable, channel: { send: (x: string) => bodies.push(`sent:${x}`) } }]]);
          m.isEncryptionReady = () => true;
          m.encryptForConn = async (_c: unknown, body: string, t: string) => `${t}|${body}`;
          m.chatMirrorSpreads = async () => { asked++; return mirror(); };
          await (m.sendDeliveryAck as (r: string, i: string[]) => Promise<void>).call(m, r, ids);
          steps.push({ name: `body: capable ${J(capable)}, mirror ${mName}, ${J(ids)}`, fn: 'body', capable: J(capable), mirror: mName, ids: J(ids), asked, bodies: J(bodies) });
        }
      }
    }
    return { note: 'the live line\'s outbound receipts (4931e): each step one method on the real manager, what it acknowledged, withheld and sent.', steps };
  } finally {
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; issued?: string; withheld?: string; bodies?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`rx-ack: no step where ${what}`); };
  any('a stored yes issued only its id', steps.some((s) => s.name === 'verdict the history\'s yes for m1: ["m1","m2"] message-ack' && s.issued === '[{"same":true,"ids":["m1"],"via":"message-ack"}]'));
  any('a reason was withheld', steps.some((s) => s.fn === 'verdict' && s.withheld !== '[]'));
  any('a spread body went', steps.some((s) => s.fn === 'body' && (s.bodies ?? '').includes('spreads')));
  if (steps.length < 150) problems.push(`rx-ack: only ${steps.length} steps`);
  return problems;
}
