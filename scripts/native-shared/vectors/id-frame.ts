/**
 * The live line's id frame (4931h; `src/app/lib/p2p-manager.ts`,
 * `processIdFrame`, `sendIdHandshake`, `idNameVisibleTo`, the `id_relay`
 * hold in `handleSignal`, `reintroduceOverOlmWedge`; 374-A/379e/381/454ax/
 * 538/550y/802/2943/3207/3301/3309/4703p): what an introduction may change
 * (a key that proves its id or not, the room's own peer or another, a room
 * without a peer, a name, a withheld name, none, capabilities, MLS key
 * packages, a bundle), how an introduction leaves (the open channel or the
 * relay, no way, no key, no own introduction, sealed on Olm with or without
 * the name, as a further identity, over ECDH to a peer stuck outside Olm,
 * the name debt), whether a peer may see my name, the relayed introductions
 * held without a key (four at most), the ICE candidates held before the
 * answer (5399; and in the 1:1 call, a house call peer and the own-device
 * mesh, 5410) and the Olm reintroduction once a minute.
 *
 * The methods run on the real manager's prototype with real identities;
 * what they change is recorded where it lands (the contact callback, the
 * learned key and name, the learned key packages, the line's capability
 * fields, the sends). Replayed by the core in `core/tests/vectors_id_frame.rs`;
 * written from HEAD's web file and through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('id-frame-4931h');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  const realLog = console.log;
  const realDebug = console.debug;
  const realNow = Date.now;
  console.log = () => undefined;
  console.debug = () => undefined;
  let clock = 1_800_000_000_000;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import('../../../src/app/auth/crypto');
    const mine = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const ME = await deriveDeviceIdFromJwk(mine.publicKeyJwk);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: mine.publicKeyJwk, privateKeyJwk: mine.privateKeyJwk, createdAt: '2026-10-01T09:00:00.000Z', keyType: 'jwk' }));
    const peerPair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const P = await deriveDeviceIdFromJwk(peerPair.publicKeyJwk);
    const otherPair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const O = await deriveDeviceIdFromJwk(otherPair.publicKeyJwk);
    const M = await import('../../../src/app/lib/p2p-manager');
    const L = await import('../../../src/app/lib/learned-identity-keys');
    const steps: Array<Record<string, unknown>> = [];
    const ROOM = [ME, P].sort().join(':');
    const CAP_FIELDS = ['peerDeliveryCapable', 'peerHaveCapable', 'peerGroupAckCapable', 'peerSpreadAckCapable', 'peerCompactWire'];
    Date.now = () => clock;

    // ── what an introduction may change ────────────────────────────────────
    const take = async (name: string, info: Record<string, unknown>, peer: string | null, store = false) => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const log: unknown[] = [];
      m.peerForRoom = () => peer;
      m.storeOf = () => (store ? {} : null);
      m.contactCb = (i: { deviceId?: string; displayName?: string }, r: string) => log.push(['contact', i.deviceId === P ? 'P' : i.deviceId === O ? 'O' : i.deviceId ?? null, i.displayName ?? null, r === ROOM]);
      m.chooseOlm = async () => { log.push(['chooseOlm']); return false; };
      m.haveCapWaiters = new Map([[ROOM, [(v: boolean) => log.push(['waiter', v])]]]);
      const c: Record<string, unknown> = { roomId: ROOM };
      await (m.processIdFrame as (c: unknown, t: string) => Promise<void>).call(m, c, JSON.stringify(info));
      const id = (info.deviceId as string) ?? '';
      // The proof the core is asked for, read here through the same reader.
      const selfCert = info.deviceId && info.publicKeyJwk ? await L.isKeySelfCertifying(info.deviceId as string, info.publicKeyJwk as JsonWebKey) : null;
      steps.push({ selfCert, device: J(info.deviceId === P ? 'P' : info.deviceId === O ? 'O' : null),
        name, fn: 'take', info: J({ ...info, publicKeyJwk: info.publicKeyJwk ? (info.publicKeyJwk === peerPair.publicKeyJwk ? 'peer' : 'other') : null }),
        peer: J(peer === P ? 'P' : peer === O ? 'O' : peer), store, log: J(log),
        learned: J([L.getLearnedIdentityKey(id) ? 'key' : null, L.getLearnedIdentityName(id)]),
        packages: J(localStorage.getItem('aregoland_mls_learned_keypackages') !== null),
        caps: J(CAP_FIELDS.map((f) => c[f] ?? null)),
      });
      // forget what this step learned
      localStorage.removeItem('aregoland_learned_identity_keys');
      localStorage.removeItem('aregoland_mls_learned_keypackages');
    };
    const base = (over: Record<string, unknown> = {}) => ({ t: 'id', deviceId: P, publicKeyJwk: peerPair.publicKeyJwk, displayName: 'Peter', deliveryCapable: true, haveCapable: true, spreadAckCapable: true, compactWire: 1, ...over });
    await take('the peer with its own key', base(), P);
    await take('a key that is another id\'s', base({ publicKeyJwk: otherPair.publicKeyJwk }), P);
    await take('another self-certified id', { ...base(), deviceId: O, publicKeyJwk: otherPair.publicKeyJwk }, P);
    await take('a room without a peer', base(), null);
    await take('a room without a peer, another id', { ...base(), deviceId: O, publicKeyJwk: otherPair.publicKeyJwk }, null);
    await take('no name', base({ displayName: '' }), P);
    await take('the name withheld', base({ nameWithheld: true }), P);
    await take('the name withheld and none', base({ displayName: undefined, nameWithheld: true }), P);
    await take('no key', base({ publicKeyJwk: undefined }), P);
    await take('no id', base({ deviceId: undefined }), P);
    await take('no capabilities', base({ deliveryCapable: undefined, haveCapable: 'yes', spreadAckCapable: 1, compactWire: 'x' }), P);
    await take('key packages', base({ mlsKeyPackages: ['a2V5', 'a2V5Mg'] }), P);
    await take('key packages, another id', { ...base({ mlsKeyPackages: ['a2V5'] }), deviceId: O, publicKeyJwk: undefined }, P);
    await take('a bundle without a store', base({ signalBundle: { x: 1 } }), P);
    await take('a bundle with a store', base({ signalBundle: { x: 1 } }), P, true);

    // ── how an introduction leaves ─────────────────────────────────────────
    const send = async (name: string, line: Record<string, unknown>, ways: { channel: boolean; ws: boolean }, via: 'ecdh' | undefined, visible: boolean) => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const out: unknown[] = [];
      m.mux = { isRoomJoined: () => ways.ws, sendToRoom: (_r: string, f: unknown) => { out.push(['relay', typeof f]); return true; } };
      m.storeOf = () => null;
      m.bundleOf = () => null;
      m.encryptForRelay = async (_c: unknown, text: string, t: string) => { out.push(['sealLine', t, JSON.parse(text).displayName ?? null, JSON.parse(text).nameWithheld ?? null]); return 'sealed'; };
      let asked = 0;
      m.idNameVisibleTo = async () => { asked++; return visible; };
      const c: Record<string, unknown> = { roomId: ROOM, identityPayload: JSON.stringify({ t: 'id', deviceId: ME, displayName: 'Ich', publicKeyJwk: mine.publicKeyJwk }), idNameOwed: 'unset', ...line };
      if (ways.channel) c.channel = { readyState: 'open', send: (x: string) => out.push(['channel', x === 'sealed']) };
      await (m.sendIdHandshake as (c: unknown, o?: unknown) => Promise<void>).call(m, c, via ? { via } : {});
      steps.push({ name, fn: 'send', line: J(Object.keys(line)), ways: J(ways), via: via ?? null, visible, asked, out: J(out), owed: J(c.idNameOwed) });
    };
    const both = { channel: true, ws: true };
    await send('Olm line, both ways', { signalSession: {} }, both, undefined, true);
    await send('Olm line, the name hidden', { signalSession: {} }, both, undefined, false);
    await send('Olm line, relay only', { signalSession: {} }, { channel: false, ws: true }, undefined, true);
    await send('ECDH line only', { sessionKey: {} }, both, undefined, true);
    await send('no way', { signalSession: {} }, { channel: false, ws: false }, undefined, true);
    await send('no line key', {}, both, undefined, true);
    await send('as a further identity', { signalSession: {}, own: { identityId: 'x' } }, both, undefined, false);
    await send('over ECDH to a peer outside Olm', { signalSession: {}, sessionKey: {} }, both, 'ecdh', true);
    {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      m.mux = { isRoomJoined: () => true, sendToRoom: () => true };
      const c: Record<string, unknown> = { roomId: ROOM, signalSession: {}, idNameOwed: 'unset' };
      await (m.sendIdHandshake as (c: unknown) => Promise<void>).call(m, c);
      steps.push({ name: 'no own introduction', fn: 'send', line: J(['signalSession']), ways: J(both), via: null, visible: true, asked: 0, out: J([]), owed: J(c.idNameOwed), noPayload: true });
    }

    // ── whether the peer may see my name ───────────────────────────────────
    for (const [name, peer] of [['a room without a peer', null], ['a stranger', O], ['the peer', P]] as const) {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      m.peerForRoom = () => peer;
      const v = await (m.idNameVisibleTo as (r: string) => Promise<boolean>).call(m, ROOM);
      steps.push({ name: `name visible: ${name}`, fn: 'visible', peer: J(peer === P ? 'P' : peer === O ? 'O' : null), ret: J(v) });
    }
    {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      m.peerForRoom = () => { throw new Error('played'); };
      const v = await (m.idNameVisibleTo as (r: string) => Promise<boolean>).call(m, ROOM);
      steps.push({ name: 'name visible: the lookup throws', fn: 'visible', peer: J('throws'), ret: J(v) });
    }

    // ── relayed introductions without a key ────────────────────────────────
    {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const processed: string[] = [];
      m.ensureSignalSessionLoaded = async () => undefined;
      m.processIdRelay = async (_c: unknown, p: string) => { processed.push(p); };
      const c: Record<string, unknown> = { roomId: ROOM, destroyed: false };
      const marks: unknown[] = [];
      for (let i = 0; i < 6; i++) {
        await (m.handleSignal as (c: unknown, s: unknown) => Promise<void>).call(m, c, { type: 'id_relay', payload: `p${i}` });
        marks.push([`p${i}`, (c.pendingIdRelay as string[] | undefined)?.length ?? null, processed.length]);
      }
      c.sessionKey = {};
      await (m.handleSignal as (c: unknown, s: unknown) => Promise<void>).call(m, c, { type: 'id_relay', payload: 'p6' });
      marks.push(['with a key', (c.pendingIdRelay as string[] | undefined)?.length ?? null, processed.length]);
      steps.push({ name: 'relayed introductions', fn: 'relay', marks: J(marks), held: J(c.pendingIdRelay ?? null), processed: J(processed) });
    }

    // ── ICE candidates before the answer (5399) ────────────────────────────
    {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const added: string[] = [];
      const pc = { remoteDescription: null as unknown, addIceCandidate: async (x: { candidate: string }) => { added.push(x.candidate); } };
      const c: Record<string, unknown> = { roomId: ROOM, pc: null };
      const marks: unknown[] = [];
      const ice = (i: number) => (m.handleSignal as (c: unknown, s: unknown) => Promise<void>).call(m, c, { type: 'ice', candidate: { candidate: `c${i}` } });
      for (let i = 0; i < 3; i++) {
        await ice(i);
        marks.push([`c${i} without a line`, (c.pendingIce as unknown[] | undefined)?.length ?? null, added.length]);
      }
      c.pc = pc;
      for (let i = 3; i < 6; i++) {
        await ice(i);
        marks.push([`c${i} before the answer`, (c.pendingIce as unknown[] | undefined)?.length ?? null, added.length]);
      }
      pc.remoteDescription = { type: 'answer' };
      await (m.flushPendingIce as (c: unknown) => Promise<void>).call(m, c);
      marks.push(['the answer', (c.pendingIce as unknown[] | undefined)?.length ?? null, added.length]);
      await ice(6);
      marks.push(['c6 after the answer', (c.pendingIce as unknown[] | undefined)?.length ?? null, added.length]);
      steps.push({ name: 'ICE candidates before the answer', fn: 'ice', marks: J(marks), added: J(added) });
    }

    // ── the same hold in the calls and the own-device mesh (5410) ──────────
    // The 1:1 call (`call-manager.ts` handleIce/flushPendingIce), the house
    // call's mesh peer (`space-call-manager.ts` handleIce; its flush stands
    // inside the SDP handling, so the step ends on one added after the
    // answer) and the own-device mesh (`device-sync-mesh.ts`).
    {
      const C = await import('../../../src/app/lib/call-manager');
      const m = Object.create(C.CallManager.prototype) as Record<string, unknown>;
      const added: string[] = [];
      const pc = { remoteDescription: null as unknown, addIceCandidate: async (x: { candidate: string }) => { added.push(x.candidate); } };
      m.pc = null;
      m.pendingIceCandidates = [];
      m.iceTally = { remote: {}, mdns: 0 };
      const held = () => (m.pendingIceCandidates as unknown[] | undefined)?.length ?? null;
      const ice = (i: number) => (m.handleIce as (s: unknown) => Promise<void>).call(m, { action: 'ice', candidate: { candidate: `c${i}` } });
      const marks: unknown[] = [];
      for (let i = 0; i < 3; i++) { await ice(i); marks.push([`c${i} without a line`, held(), added.length]); }
      m.pc = pc;
      for (let i = 3; i < 6; i++) { await ice(i); marks.push([`c${i} before the answer`, held(), added.length]); }
      pc.remoteDescription = { type: 'answer' };
      await (m.flushPendingIce as () => Promise<void>).call(m);
      marks.push(['the answer', held(), added.length]);
      await ice(6);
      marks.push(['c6 after the answer', held(), added.length]);
      steps.push({ name: 'ICE candidates before the answer: the 1:1 call', fn: 'ice', marks: J(marks), added: J(added) });
    }
    {
      const S = await import('../../../src/app/lib/space-call-manager');
      const m = Object.create(S.SpaceCallManager.prototype) as Record<string, unknown>;
      const added: string[] = [];
      const pc = { remoteDescription: null as unknown, addIceCandidate: async (x: { candidate: string }) => { added.push(x.candidate); } };
      const peer = { deviceId: P, pc, pendingIce: [] as unknown[] };
      m.meshPeers = new Map([[P, peer]]);
      m.earlyIce = new Map();
      m.resolveIncoming = async (_from: string, sealed: { ct: string }) => ({ text: JSON.stringify({ candidate: sealed.ct }) });
      const ice = (i: number) => (m.handleIce as (s: unknown) => Promise<void>).call(m, { type: 'space_call_ice', fromId: P, sealedCandidate: { iv: 'i', ct: `c${i}` } });
      const marks: unknown[] = [];
      for (let i = 0; i < 6; i++) { await ice(i); marks.push([`c${i} before the answer`, peer.pendingIce.length, added.length]); }
      pc.remoteDescription = { type: 'answer' };
      await ice(6);
      marks.push(['c6 after the answer', peer.pendingIce.length, added.length]);
      steps.push({ name: 'ICE candidates before the answer: a house call peer', fn: 'ice', marks: J(marks), added: J(added), early: J((m.earlyIce as Map<string, unknown>).size) });
    }
    {
      const D = await import('../../../src/app/lib/device-sync-mesh');
      const m = Object.create(D.DeviceSyncMesh.prototype) as Record<string, unknown>;
      const added: string[] = [];
      const pc = { remoteDescription: null as unknown, addIceCandidate: async (x: { candidate: string }) => { added.push(x.candidate); } };
      const link: Record<string, unknown> = { pc: null };
      const held = () => (link.pendingIce as unknown[] | undefined)?.length ?? null;
      const ice = (i: number) => (m.addOrQueueIce as (l: unknown, c: unknown) => Promise<void>).call(m, link, { candidate: `c${i}` });
      const marks: unknown[] = [];
      for (let i = 0; i < 3; i++) { await ice(i); marks.push([`c${i} without a line`, held(), added.length]); }
      link.pc = pc;
      for (let i = 3; i < 6; i++) { await ice(i); marks.push([`c${i} before the answer`, held(), added.length]); }
      pc.remoteDescription = { type: 'answer' };
      await (m.flushPendingIce as (l: unknown) => Promise<void>).call(m, link);
      marks.push(['the answer', held(), added.length]);
      await ice(6);
      marks.push(['c6 after the answer', held(), added.length]);
      steps.push({ name: 'ICE candidates before the answer: the own-device mesh', fn: 'ice', marks: J(marks), added: J(added) });
    }

    // ── the Olm reintroduction ─────────────────────────────────────────────
    {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const sent: unknown[] = [];
      m.sendIdHandshake = async (_c: unknown, o: unknown) => { sent.push(o); };
      const marks: unknown[] = [];
      const olmLine = { olm: true };
      const lines: Array<[string, Record<string, unknown>, number]> = [
        ['no Olm line', { signalSession: { kind: 'signal' }, sessionKey: {} }, 0],
        ['no ECDH key', { signalSession: olmLine }, 0],
        ['the first time', { signalSession: olmLine, sessionKey: {} }, 0],
      ];
      for (const [label, line] of lines) {
        const c: Record<string, unknown> = { roomId: ROOM, ...line };
        (m.reintroduceOverOlmWedge as (c: unknown) => void).call(m, c);
        marks.push([label, sent.length, c.olmReintroAt === clock]);
      }
      const c: Record<string, unknown> = { roomId: ROOM, signalSession: olmLine, sessionKey: {} };
      for (const [label, dt] of [['once', 0], ['at once again', 0], ['59.999 s', 59_999], ['60 s', 1]] as const) {
        clock += dt;
        (m.reintroduceOverOlmWedge as (c: unknown) => void).call(m, c);
        marks.push([label, sent.length, c.olmReintroAt === clock]);
      }
      steps.push({ name: 'Olm reintroduction', fn: 'reintro', marks: J(marks), via: J(sent) });
    }
    return { note: 'the live line\'s id frame (4931h): each step one method of the real manager, what it learned, kept and sent.', steps };
  } finally {
    Date.now = realNow;
    console.log = realLog;
    console.debug = realDebug;
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; log?: string; out?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`id-frame: no step where ${what}`); };
  any('a contact was taken', steps.some((s) => s.fn === 'take' && (s.log ?? '').includes('"contact"')));
  any('an introduction left', steps.some((s) => s.fn === 'send' && s.out !== '[]'));
  if (steps.length < 25) problems.push(`id-frame: only ${steps.length} steps`);
  return problems;
}
