/**
 * The live line's peer capabilities (5984c; `src/app/lib/p2p-manager.ts`,
 * `processIdFrame` and `teardownPeer`): which `peer*` flags of a line an
 * introduction sets from what it claims — every capability alone, all, none,
 * odd values, a second introduction over the first, an introduction from
 * someone who is not the room's peer, one without a self-certifying key —
 * which of them a teardown clears and which it leaves standing, and what a
 * waiter for the have-ask capability hears.
 *
 * The methods run on the real manager's prototype with a real identity (its
 * key certifies its id), the line is a plain object. Replayed by the core's
 * `sendtable` `caps` question; written from HEAD's web file and through the
 * adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => JSON.stringify(v, (_k, x) => (x === undefined ? '∅' : x));

/** Every capability an introduction may claim, as the wire names it (`p2p_signal.rs`). */
const FIELDS = [
  'deliveryCapable', 'haveCapable', 'groupAckCapable', 'groupAreaAckCapable', 'groupTimelineAckCapable', 'compactWire',
  'planAckCapable', 'spreadAckCapable', 'attachmentAckCapable', 'momentSmallCapable', 'mealSuggestionCapable',
  'groupAreaSwitchAckCapable', 'chatSignalAckCapable', 'restoreAckCapable', 'calendarResyncAckCapable', 'houseRelayAckCapable',
  'roomTaskAckCapable', 'shoppingAckCapable', 'pocketMoneyAckCapable', 'familyRoundAckCapable',
];
const on = (f: string) => (f === 'compactWire' ? 1 : true);

export async function build() {
  const env = installEnv('peer-caps-5984c');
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
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const C = await import('../../../src/app/auth/crypto');
    const M = await import('../../../src/app/lib/p2p-manager');
    const proto = M.P2PManager.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const ident = async () => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, publicKeyJwk };
    };
    const peer = await ident();
    const stranger = await ident();
    const all = Object.fromEntries(FIELDS.map((f) => [f, on(f)]));
    const none = Object.fromEntries(FIELDS.map((f) => [f, f === 'compactWire' ? 0 : false]));
    const odd = Object.fromEntries(FIELDS.map((f, i) => [f, f === 'compactWire' ? 2.5 : ['yes', 1, null, {}, []][i % 5]]));

    type Case = { name: string; intros: Array<{ from: 'peer' | 'stranger' | 'nokey'; claims: Record<string, unknown> }> };
    const CASES: Case[] = [
      ...FIELDS.map((f): Case => ({ name: `only ${f}`, intros: [{ from: 'peer', claims: { [f]: on(f) } }] })),
      { name: 'every capability', intros: [{ from: 'peer', claims: all }] },
      { name: 'every capability said no', intros: [{ from: 'peer', claims: none }] },
      { name: 'nothing claimed', intros: [{ from: 'peer', claims: {} }] },
      { name: 'odd values', intros: [{ from: 'peer', claims: odd }] },
      { name: 'compactWire as text', intros: [{ from: 'peer', claims: { compactWire: '1' } }] },
      { name: 'a second introduction with less', intros: [{ from: 'peer', claims: all }, { from: 'peer', claims: { deliveryCapable: true } }] },
      { name: 'from someone who is not the room\'s peer', intros: [{ from: 'stranger', claims: all }] },
      { name: 'without a key', intros: [{ from: 'nokey', claims: all }] },
      { name: 'the peer, then a stranger', intros: [{ from: 'peer', claims: all }, { from: 'stranger', claims: none }] },
    ];
    const flags = (c: Record<string, unknown>) => Object.fromEntries(Object.keys(c).filter((k) => /^peer.*(Capable|CompactWire)$/.test(k)).sort().map((k) => [k, c[k]]));
    const steps: Array<Record<string, unknown>> = [];
    for (const k of CASES) {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const roomId = 'a1a1a1a1a1a1a1a1a1a1a1a1:c0aaaaaaaaaaaaaaaaaaaaaa';
      const heard: unknown[] = [];
      m.conns = new Map();
      m.haveCapWaiters = new Map([[roomId, [(v: unknown) => heard.push(v)]]]);
      m.peerForRoom = () => peer.deviceId;
      m.storeOf = () => null;
      m.contactCb = null;
      const c: Record<string, unknown> = { roomId, channel: null, pc: null };
      for (const intro of k.intros) {
        const who = intro.from === 'stranger' ? stranger : peer;
        const frame = intro.from === 'nokey' ? { deviceId: who.deviceId, ...intro.claims } : { deviceId: who.deviceId, publicKeyJwk: who.publicKeyJwk, ...intro.claims };
        await (proto.processIdFrame as (c: unknown, t: string) => Promise<void>).call(m, c, JSON.stringify(frame));
      }
      const set = flags(c);
      (proto.teardownPeer as (c: unknown) => void).call(m, c);
      steps.push({ name: k.name, intros: J(k.intros.map((i) => ({ from: i.from, claims: i.claims }))), set: J(set), afterTeardown: J(flags(c)), heard: J(heard) });
    }
    return { note: 'the live line\'s peer capabilities (5984c): which flags an introduction sets, which a teardown clears, what a have-ask waiter hears.', steps };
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
  const steps = doc.steps as Array<{ name: string; set: string; afterTeardown: string }>;
  const every = steps.find((s) => s.name === 'every capability');
  if (!every || Object.keys(JSON.parse(every.set)).length !== 20) problems.push('peer-caps: an introduction with every capability does not set 20 flags');
  const stranger = steps.find((s) => s.name === 'from someone who is not the room\'s peer');
  if (!stranger || stranger.set !== '{}') problems.push('peer-caps: a stranger\'s introduction set flags');
  if (steps.length < 29) problems.push(`peer-caps: only ${steps.length} steps`);
  return problems;
}
