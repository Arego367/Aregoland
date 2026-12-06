/**
 * Nest mail take vectors (N2 follow-up 4459t; card 10, 4220bn/4353e/5145):
 * this device takes what its own Nest kept for it while it was away —
 * written by the web app's own `nest-mail-take.ts` against a real Nest
 * (the daemon's byte server and mailbox, as `tests/nest-mail-take.smoke.mjs`).
 *
 * Recorded: whether an item's form and signature hold, what one round took
 * and left, what the mail sink was handed, which items stay on the Nest,
 * the own Nest card the Nest's answer signed or dropped, that a Nest
 * without a mailbox is not asked again within the hour, and the body
 * fetch's refusals before any request. Device ids as role names (keys are
 * fresh per run). Since 4459t the file is an adapter over the core (card 10
 * part `nestMailTake`), so writing this file runs the core — the committed
 * file is the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_mail_take.rs`).
 */
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { listenOnFreePort } from './byte-server-port';
import { scratchDir } from './scratch-dir';
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};

const HOLDS: Scenario = {
  name: "an item's form and signature",
  steps: ['good', 'forged', 'otherNest', 'fromOther', 'jwkCurve', 'jwkMissing', 'idNumber', 'innerNumber', 'sigNumber', 'null'].map((variant) => step('holds', { variant })),
};

const ROUNDS: Scenario = {
  name: 'rounds against the own Nest',
  steps: [
    step('handIn', { id: 'mail-good-000001', tag: 'untagged:message', payload: '{"_t":"msg","id":"m1","text":"Hallo"}' }),
    step('handIn', { id: 'mail-forge-00002', tag: 'untagged:message', payload: '{"_t":"msg","id":"m2"}', forge: true }),
    step('handIn', { id: 'mail-keep-000003', tag: 'untagged:message', payload: '{"_t":"msg","id":"m3","text":"nicht jetzt"}' }),
    step('handIn', { id: 'mail-raw-0000004', rawInner: 'kein json' }),
    step('handIn', { id: 'mail-tag-0000005', rawInner: '{"tag":5,"payload":"x"}' }),
    step('handIn', { id: 'mail-body-000006', tag: 'nest:body', payload: '{"first":{"tag":"t","payload":"p"},"chunks":{"tag":"t","base":{},"cut":"text","unit":1},"body":{"size":10,"sha":"ab"}}' }),
    step('take'),
    step('take'),
    step('handIn', { id: 'mail-good-000007', tag: 'circle:moment', payload: '{"_ob":"o1"}' }),
    step('take'),
    step('drop', { known: ['nest'] }),
    step('drop', { known: ['AC-OTHER-NEST'] }),
    step('drop', { known: [] }),
  ],
};

const NO_MAILBOX: Scenario = {
  name: 'a Nest without a mailbox',
  steps: [step('noMailbox', { status: 404 }), step('noMailbox', { status: 500 })],
};

const BODY: Scenario = {
  name: "a body's refusals before any request",
  steps: [
    { size: 0, sha: 'a'.repeat(64) },
    { size: 1.5, sha: 'a'.repeat(64) },
    { size: 10, sha: 'A'.repeat(64) },
    { size: 10, sha: 'a'.repeat(63) },
    { size: 10, sha: 'a'.repeat(64), rest: { key: 'k', size: 9 } },
    { size: 10, sha: 'a'.repeat(64), rest: { key: 5, size: 20 } },
    { size: 10, sha: 'a'.repeat(64), rest: { key: 'k', size: 2.5 } },
  ].map((body) => step('bodyRefused', { body })),
};

export const SCENARIOS = [HOLDS, ROUNDS, NO_MAILBOX, BODY];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const { createIdentity } = await import('../../../src/app/auth/identity');
  const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
  const { deriveRoomId } = await import('../../../src/app/auth/share');
  const { deriveNestByteMaterial } = await import('../../../src/app/lib/nest/nest-byte-crypto');
  const T = await import('../../../src/app/lib/nest/nest-mail-take');
  const card = await import('../../../src/app/lib/nest/nest-card');
  const sinks = await import('../../../src/app/lib/nest/nest-mail-sink');
  const { nestMailSignedData } = await import('../../../src/app/lib/nest/nest-mail-send');
  // 4459w: the Nest's database over node:sqlite — the gate builds no native better-sqlite3.
  (await import('node:module')).register(new URL('./sqlite-hook.mjs', import.meta.url));
  const nestMail = await import('../../../daemon/nest/nest-mail.js');
  const { sealFor } = await import('../../../daemon/wishes-crypto.js');
  const daemonIdentity = await import('../../../daemon/identity.js');
  const { openNestStore } = await import('../../../daemon/nest/account-store.js');
  const { createNestStorage } = await import('../../../daemon/nest/nest-storage.js');
  const { createFsStorage } = await import('../../../daemon/nest/fs-storage.js');
  const { startByteServer } = await import('../../../daemon/nest/byte-server.js');
  const vec = JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

  const me = await createIdentity('Ich');
  await (await import('../../../src/app/lib/account-key')).ensureAccountKey();
  const dirs = [scratchDir('take-ben-'), scratchDir('take-mal-'), scratchDir('take-nest-')];
  const ben = await daemonIdentity.loadOrCreateIdentity(dirs[0]);
  const benId = await deriveDeviceIdFromJwk(ben.publicKeyJwk);
  const mal = await daemonIdentity.loadOrCreateIdentity(dirs[1]);
  const dir = dirs[2];
  const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
  const nestId = await (await import('../../../daemon/nest/account-crypto.js')).deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
  const nstore = openNestStore(dir);
  const mailStore = nestMail.openMailStore(nstore.db);
  // 6006: a kernel-given port, not smokePort's shared start (byte-server-port.ts).
  const { handle: server, port: bytePort } = await listenOnFreePort((port) => startByteServer({
    cfg: { bytePort: port, byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') },
    nestStorage: createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null }),
    accountSecret: vec.material.accountSecret, store: nstore, account: { deviceId: nestId, deviceName: 'Nest (v)' },
    identity: nestKeys, mailStore,
  }));
  const ep = { url: `http://127.0.0.1:${bytePort}`, deviceId: nestId };
  const material = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);
  const box = nestMail.createNestMailbox({ line: { nonce: () => 'n', send: () => true }, nestId, identity: nestKeys, mailStore });

  // 5129: the own card is signed only for a Nest my device list holds as
  // storage device — the server's `/identity/list`, stood in here naming this Nest.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if ((typeof input === 'string' ? input : input instanceof URL ? input.href : input.url) !== '/identity/list') return realFetch(input, init);
    return new Response(JSON.stringify({ linked_identities: [
      { device_id: me.deviceId, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
      { device_id: nestId, is_storage_device: true, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  localStorage.setItem('aregoland_eudi_hash', vec.material.eudiHash);
  (await import('../../../src/app/auth/session-token')).setSessionToken('session-5129');

  const setup = Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
  let carried: Record<string, string> = {};
  const names = new Map<string, string>([[me.deviceId, 'me'], [benId, 'ben'], [nestId, 'nest']]);
  const named = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' && names.has(x) ? names.get(x) : x)));
  const handed: unknown[] = [];
  sinks.setNestMailSink(async (room, tag, payload) => { handed.push({ room: room === deriveRoomId(me.deviceId, benId), tag, payload }); return !payload.includes('nicht'); });

  const sign = async (signer: typeof ben, id: string, inner: string) =>
    daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(signer.privateKeyJwk), nestMailSignedData(nestId, benId, id, createHash('sha256').update(inner).digest('hex')));
  const { kty, crv, x, y } = ben.publicKeyJwk;
  const jwk = { kty, crv, x, y };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    // The harness empties the store per scenario: the identity, account key
    // and what earlier steps of a scenario wrote are laid back.
    for (const [k, v] of Object.entries({ ...setup, ...carried })) localStorage.setItem(k, v);
    const keep = () => { carried = Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!])); };
    switch (st.op) {
      case 'holds': {
        const variant = val(a.variant) as string;
        const inner = '{"tag":"untagged:message","payload":"{}"}';
        const item: Record<string, unknown> = { seq: 1, id: 'mail-h-1', from: benId, jwk, inner, sig: await sign(variant === 'forged' ? mal : ben, 'mail-h-1', inner) };
        let nest = nestId;
        if (variant === 'otherNest') nest = 'AC-OTHER-NEST-0000';
        if (variant === 'fromOther') item.from = await deriveDeviceIdFromJwk(mal.publicKeyJwk);
        if (variant === 'jwkCurve') item.jwk = { ...jwk, crv: 'P-384' };
        if (variant === 'jwkMissing') delete item.jwk;
        if (variant === 'idNumber') item.id = 7;
        if (variant === 'innerNumber') item.inner = 5;
        if (variant === 'sigNumber') item.sig = 5;
        return { ret: text(await T.nestMailItemHolds(variant === 'null' ? (null as never) : (item as never), nest)) };
      }
      case 'handIn': {
        const id = val(a.id) as string;
        if (a.rawInner !== undefined) {
          const inner = val(a.rawInner) as string;
          await mailStore.put({ id, from: benId, jwk, inner, sig: await sign(ben, id, inner), to: me.deviceId, kind: 'x', at: '' });
        } else {
          const inner = JSON.stringify({ tag: val(a.tag), payload: val(a.payload) });
          const sig = await sign(a.forge !== undefined ? mal : ben, id, inner);
          if (a.forge !== undefined) await mailStore.put({ id, from: benId, jwk, inner, sig, to: me.deviceId, kind: 'x', at: '' });
          else {
            box.handle({ type: 'nest_mail', v: 1, id, from: benId, jwk, sealed: await sealFor(nestId, nestKeys.publicKeyJwk, { inner, sig, to: me.deviceId, kind: val(a.tag), at: '2026-11-20T10:00:00.000Z' }) });
            for (let i = 0; i < 50 && !mailStore.list(0).some((m: { id: string }) => m.id === id); i++) await new Promise((r) => setTimeout(r, 20));
          }
        }
        keep();
        return { ret: text(mailStore.list(0).map((m: { id: string }) => m.id)) };
      }
      case 'take': {
        handed.length = 0;
        const r = await T.takeNestMail(ep, material, [nestId]);
        const own = card.getOwnNestCard();
        keep();
        return { ret: text(named({ result: r, handed: [...handed], left: mailStore.list(0).map((m: { id: string }) => m.id), card: own ? { nestId: own.nestId, jwk: !!own.jwk?.x } : null })) };
      }
      case 'drop': {
        const known = (val(a.known) as string[]).map((k) => (k === 'nest' ? nestId : k));
        await T.dropOwnCardIfNoNest(known);
        const own = card.getOwnNestCard();
        keep();
        return { ret: text(named(own ? { nestId: own.nestId } : null)) };
      }
      case 'noMailbox': {
        let asked = 0;
        const status = val(a.status) as number;
        const fake = createServer((_q, res) => { asked++; res.statusCode = status; res.end('{}'); });
        fake.listen(0, '127.0.0.1');
        await once(fake, 'listening');
        const port = (fake.address() as { port: number }).port;
        const out: unknown[] = [];
        for (let i = 0; i < 2; i++) out.push(await T.takeNestMail({ url: `http://127.0.0.1:${port}/`, deviceId: nestId }, material, [nestId]));
        fake.close();
        return { ret: text({ out, asked }) };
      }
      case 'bodyRefused': {
        let asked = 0;
        const fake = createServer((_q, res) => { asked++; res.statusCode = 500; res.end(); });
        fake.listen(0, '127.0.0.1');
        await once(fake, 'listening');
        const port = (fake.address() as { port: number }).port;
        const blob = await T.fetchNestMailBody(`http://127.0.0.1:${port}`, material, 'mail-1', val(a.body) as never, { left: 1 << 30 });
        fake.close();
        return { ret: text({ blob: blob === null ? null : 'blob', asked }) };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
  const close = () => {
    server.server.closeAllConnections?.(); server.close(); nstore.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true }); // 6006: scratch-dir.ts lies in the checkout
  };
  return { run, close };
}

export async function build() {
  return withRig('nest-mail-take-4459t', [], async (rig) => {
    const { run, close } = await rigOps();
    let played;
    try { played = await play(rig, SCENARIOS, () => false, run); } finally { close(); }
    return {
      note: "Card 10 Nest mail take (4459t): against a real Nest — an item's checks, what a round took and left, what the sink was handed, what stays on the Nest, the own card signed or dropped, the no-mailbox recheck, the body fetch's refusals; device ids as role names (fresh keys per run).",
      sources: ['src/app/lib/nest/nest-mail-take.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-mail-take', [
    ['no mail was taken', (s) => s.op === 'take' && typeof s.ret === 'string' && s.ret.includes('"handed":[{')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
