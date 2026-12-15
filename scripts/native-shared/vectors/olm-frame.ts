/**
 * The live line's Olm frame type (4931aj; `src/app/lib/p2p-manager.ts`,
 * `decryptOlm`, and the Olm switch of `processIdFrame`; 1852/2943 G MED 8/
 * 3534e/4703s/4703v/5034c): the message type the peer chose decides what
 * this side does around the decryption — a pre-key message (type 0) grants
 * the peer's first use before and notes that it opened a session after; a
 * normal message (type 1) that no session of ours opens is the one that
 * may start a repair (at most once a minute per line, `idframe` `restart`);
 * an unreadable frame (no session, untrusted) is logged; a stale key answers
 * with the introduction again; a read frame proves the line and, the first
 * time or after the peer restarted, flushes what waited. A verified bundle
 * with Olm keys moves a line that is not on Olm yet to Olm.
 *
 * Real Olm: Bob and Alice of `scripts/native-shared/kit/olm-attack-kit.mjs` with real
 * account-signed bundles (and Mallory without one); Bob's real manager
 * decrypts their frames, the core's door recording the grants, notes and
 * repair questions, the line's own steps (introduction, Olm choice, flush)
 * standing in. Replayed by the core in `core/tests/vectors_olm_frame.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  // The manager's own console lines would land in the writer's output.
  for (const k of ['log', 'debug', 'info', 'warn', 'error'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  // The kit installs its own environment (Olm, IndexedDB, the key manager); this writer runs alone.
  const kit = await import('../kit/olm-attack-kit.mjs');
  const { S, enc, dec, BOB, ALICE } = kit as unknown as { S: Record<string, (...a: unknown[]) => Promise<{ type: number; body: Uint8Array }>>; enc: (s: string) => Uint8Array; dec: (b: Uint8Array) => string; BOB: string; ALICE: string };
  const malloryFirst = (kit as unknown as { malloryFirst: (t?: string) => { messageType: number; body: Uint8Array } }).malloryFirst;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const door: unknown[] = [];
  const names = new Map<unknown, string>();
  for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
    const mod = await import(path);
    const proto = (mod as { AppCore: { prototype: Record<string, (c: unknown, q: string) => string> } }).AppCore.prototype;
    for (const fn of ['query', 'act']) {
      const real = proto[fn];
      proto[fn] = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        const op = o.olm?.op ?? o.olm?.q;
        if (op === 'grant' || op === 'peerOpened' || op === 'repair') {
          const a = JSON.parse(o.olm.a as string) as Record<string, unknown>;
          door.push([op, names.get(a.peer) ?? a.peer, a.id ?? null]);
        }
        return real.call(this, card, q);
      };
    }
  }
  const M = await import('../../../src/app/lib/p2p-manager');
  const steps: Array<Record<string, unknown>> = [];
  const conn = (room: string) => ({ roomId: room, destroyed: false, signalSession: null as unknown, signalProven: undefined as unknown, olmRestartAt: undefined as unknown });
  const manager = (peer: string) => {
    const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
    const calls: unknown[] = [];
    m.signalStore = { ok: true };
    m.peerForRoom = () => peer;
    m.olmIdentityOf = () => null;
    m.sendIdHandshake = async () => { calls.push('introduction'); };
    m.chooseOlm = async () => { calls.push('chooseOlm'); return true; };
    m.flushAfterSignalConverged = () => { calls.push('flush'); };
    return { m, calls };
  };
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); };
  const run = async (name: string, peer: string, c: ReturnType<typeof conn>, frame: { type: number; body: Uint8Array }) => {
    const { m, calls } = manager(peer);
    door.length = 0;
    let ret: string;
    try {
      const plain = await (m.decryptOlm as (c: unknown, t: number, b: Uint8Array) => Promise<Uint8Array>).call(m, c, frame.type, frame.body);
      ret = `read ${dec(plain)}`;
    } catch (e) { ret = `threw ${(e as Error).constructor.name}`; }
    await settle();
    steps.push({ name, type: frame.type, ret, door: J([...door]), calls: J(calls), line: J({ olm: !!(c.signalSession as { olm?: boolean } | null)?.olm, proven: c.signalProven === true, restartAt: c.olmRestartAt !== undefined }) });
  };
  const ROOM = [BOB, ALICE].sort().join(':');
  // The accounts are made afresh each run: the record names them.
  names.set(ALICE, 'alice');
  names.set(BOB, 'bob');

  const line = conn(ROOM);
  const first = await S.olmEncrypt(BOB, enc('hallo'), 'alice');
  await run('a pre-key message opens the line', ALICE, line, first);
  const again = await S.olmEncrypt(BOB, enc('noch einmal'), 'alice');
  await run('a second pre-key message on the open line', ALICE, line, again);
  const back = await S.olmEncrypt(ALICE, enc('zurück'), null);
  await S.olmDecrypt(BOB, back, 'alice');
  const normal = await S.olmEncrypt(BOB, enc('normal'), 'alice');
  await run('a normal message', ALICE, line, normal);
  await run('a normal message on a fresh line', ALICE, conn(ROOM), await S.olmEncrypt(BOB, enc('neu'), 'alice'));

  const UNKNOWN = 'f0f0f0f0f0f0f0f0f0f0f0f0';
  const wedge = conn(`${BOB}:${UNKNOWN}`);
  await run('a normal message no session opens', UNKNOWN, wedge, { type: 1, body: normal.body });
  await run('the same again within the minute', UNKNOWN, wedge, { type: 1, body: normal.body });
  await run('a pre-key message of an unbound sender', UNKNOWN, conn(`${BOB}:${UNKNOWN}`), (() => { const f = malloryFirst('ich bin Alice'); return { type: f.messageType, body: f.body }; })());
  await run('a pre-key message that is no Olm', UNKNOWN, conn(`${BOB}:${UNKNOWN}`), { type: 0, body: enc('kaputt') });
  await run('another type', UNKNOWN, conn(`${BOB}:${UNKNOWN}`), { type: 2, body: enc('kaputt') });
  // ── a verified bundle with Olm keys moves the line to Olm (3534e) ───────
  const k2 = kit as unknown as { aliceAcc: { publicKeyJwk: JsonWebKey }; alice: { bundle: Record<string, unknown> } };
  const intro = async (name: string, bundle: unknown, onOlm: boolean, chosen: boolean) => {
    const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
    const calls: unknown[] = [];
    m.peerForRoom = () => ALICE;
    m.storeOf = () => ({});
    m.contactCb = () => {};
    m.haveCapWaiters = new Map();
    m.chooseOlm = async () => { calls.push('chooseOlm'); return chosen; };
    m.sendIdHandshake = async () => { calls.push('introduction'); };
    m.flushAfterSignalConverged = () => { calls.push('flush'); };
    const c: Record<string, unknown> = { roomId: ROOM, signalSession: onOlm ? { olm: true, peer: ALICE, identityId: null } : null };
    const info = { t: 'id', deviceId: ALICE, publicKeyJwk: k2.aliceAcc.publicKeyJwk, displayName: 'Alice', signalBundle: bundle };
    await (m.processIdFrame as (c: unknown, t: string) => Promise<void>).call(m, c, JSON.stringify(info));
    await settle();
    steps.push({ name: `bundle: ${name}`, onOlm, chosen, calls: J(calls) });
  };
  await intro('a line not on Olm', k2.alice.bundle, false, true);
  await intro('a line already on Olm', k2.alice.bundle, true, true);
  await intro('the Olm choice says no', k2.alice.bundle, false, false);
  await intro('a bundle without Olm keys', { ...k2.alice.bundle, olm: undefined }, false, true);
  await intro('a bundle that is no object', 'kaputt', false, true);
  // 5984f: the receive care's own rules — its numbers, the twin, the marks
  // kept, the store wait, the session lookup, the introduction again, the
  // frame handler's entry gate and its branch order.
  const rc = await import('../../../src/app/lib/rx-care');
  const B = [false, true];
  const care = {
    numbers: ((n) => J({ storeWaitMs: n.storeWaitMs, rxStepMaxMs: n.rxStepMaxMs, olmOpenedKept: n.olmOpenedKept, sessionMissMs: n.sessionMissMs }))(rc.rxNumbers()),
    twin: B.flatMap((seen) => [undefined, 'stale', 'noSession', 'untrusted', 'other'].map((failed) => ({ seen, failed: failed ?? null, ret: J(rc.olmTwin({ seen, failed })) }))),
    marks: [0, 1, 63, 64, 65, 66, 200].map((kept) => ({ kept, ret: J(rc.olmMarksDrop(kept)) })),
    store: B.flatMap((own) => B.map((store) => ({ own, store, ret: J(rc.storeWait({ own, store })) }))),
    lookup: B.flatMap((session) => B.flatMap((store) => [undefined, 0, 1, 2_999, 3_000, 3_001, 60_000, -5].map((missAgoMs) => ({ session, store, missAgoMs: missAgoMs ?? null, ret: J(rc.sessionLookup({ session, store, missAgoMs })) })))),
    again: [] as Array<Record<string, unknown>>,
    enter: [] as Array<Record<string, unknown>>,
    branch: [] as Array<Record<string, unknown>>,
  };
  for (const why of ['open', 'name'] as const) for (const channelOpen of B) for (const session of B) for (const nameOwed of B) care.again.push({ why, channelOpen, session, nameOwed, ret: J(rc.idAgain({ why, channelOpen, session, nameOwed })) });
  for (const destroyed of B) for (const opened of B) for (const key of B) for (const session of B) care.enter.push({ destroyed, opened, key, session, ret: J(rc.rxEnter({ destroyed, opened, key, session })) });
  for (const packet of B) for (const rest of B) for (const signal of B) care.branch.push({ packet, rest, signal, ret: J(rc.rxBranch({ packet, rest, signal })) });
  return { note: 'the live line\'s Olm frame type (4931aj): Bob\'s real manager decrypts real Olm frames; the grants, notes and repair questions at the core\'s door, the line\'s own steps standing in; and the receive care\'s own rules (5984f).', steps, care };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; ret: string; door: string; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`olm-frame: no step where ${what}`); };
  any('a pre-key message was read', steps.some((s) => s.ret.startsWith('read') && s.door.includes('"grant"')));
  any('a lost session asked the repair', steps.some((s) => s.door.includes('"repair"')));
  if (steps.length < 8) problems.push(`olm-frame: only ${steps.length} steps`);
  const care = (doc as { care?: { branch: Array<{ ret: string }>; lookup: Array<{ ret: string }> } }).care;
  if (!care || new Set(care.branch.map((b) => b.ret)).size !== 4 || new Set(care.lookup.map((b) => b.ret)).size !== 2) problems.push('olm-frame: the receive care grids miss an answer');
  return problems;
}
