/**
 * Nest recovery flow vectors (N2 follow-up 5200h; card 10 „Nest — account
 * recovery", 867, 876, 3301): written by the web app's own `nest-recovery.ts`,
 * beside `cloud-nest-pieces.json` (3835l: the vault, the memo, the health
 * from the Nests' answers), which keeps its cases.
 *
 * Recorded: a deposit over the entered Nests (taken, another proof there,
 * not reachable; no vault, no Nest) with the memo after; a drop (all gone or
 * one failed); the health's order (no memo, a memo that no longer fits, no
 * Nest, then the Nests' answers); whether the deposit is current (the vault
 * or the proof changed, no proof); a proof renewed (kept only when it went
 * out); the silent refresh (no memo, no proof, current, stale); and an
 * account recovered from a Nest (the address's form, no answer, no vault,
 * refused, another status, no JSON, no sealed vault, a vault that does not
 * open, the right one). Each with the requests seen.
 *
 * Since 5200h the file is an adapter over the core (card 10 part
 * `nestRecovery`), so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_recovery_flow.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const EUDI = 'eudi-hash-5200h';
const SECRET = 'account-secret-5200h-0123456789';
const NESTS = ['http://192.168.1.60:1', 'http://192.168.1.60:2', 'http://192.168.1.60:3'];
type Push = 'ok' | 'other_proof' | 'failed';

export async function build() {
  const env = installEnv('nest-recovery-flow-vectors-5200h');
  const realFetch = globalThis.fetch;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const calls: string[] = [];
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const rec = await import('../../../src/app/lib/nest/nest-recovery');
    const er = await import('../../../src/app/auth/eudi-recovery');
    const transport = (await import('../../../src/app/lib/nest/nest-byte-transport')).getNestByteTransport() as unknown as Record<string, unknown>;
    let urls: string[] = [];
    let pushes: Record<string, Push> = {};
    let drops: Record<string, boolean> = {};
    let states: Record<string, unknown> = {};
    transport.getEndpoints = () => urls.map((url) => ({ url }));
    transport.pushRecoveryVault = async (url: string, p: { replace?: boolean }) => { calls.push(`push ${url.slice(-1)}${p.replace ? ' replace' : ''}`); return pushes[url] ?? 'failed'; };
    transport.dropRecoveryVault = async (url: string) => { calls.push(`drop ${url.slice(-1)}`); return drops[url] ?? false; };
    transport.fetchRecoveryState = async (url: string) => { calls.push(`state ${url.slice(-1)}`); return (states[url] ?? null) as never; };
    const account = (secret: string | null, eudi: string | null = EUDI) => {
      if (eudi === null) localStorage.removeItem('aregoland_eudi_hash'); else localStorage.setItem('aregoland_eudi_hash', eudi);
      if (secret === null) localStorage.removeItem('aregoland_account_secret'); else localStorage.setItem('aregoland_account_secret', secret);
    };
    const memo = () => { const s = rec.getDepositState(); return s ? { ...s, fingerprint: s.fingerprint ? 'fp' : s.fingerprint, proofFingerprint: s.proofFingerprint ? 'pfp' : s.proofFingerprint } : null; };
    const proofA = { source: 'self' as const, value: 'AAAA-BBBB-CCCC-DDDD-EEEE' };
    const proofB = { source: 'self' as const, value: 'FFFF-GGGG-HHHH-JJJJ-KKKK' };
    const reset = () => { calls.length = 0; clock += 60_000; };

    const deposits = [];
    for (const [name, us, ps, secret] of [
      ['all taken', NESTS.slice(0, 2), ['ok', 'ok'], SECRET],
      ['one taken, one another proof, one down', NESTS, ['ok', 'other_proof', 'failed'], SECRET],
      ['none taken', NESTS.slice(0, 2), ['failed', 'other_proof'], SECRET],
      ['no vault (no secret)', NESTS.slice(0, 1), ['ok'], null],
      ['no Nest', [], [], SECRET],
    ] as Array<[string, string[], Push[], string | null]>) {
      reset();
      account(secret);
      localStorage.removeItem('aregoland_eudi_recovery_deposited');
      urls = us; pushes = Object.fromEntries(us.map((u, i) => [u, ps[i]]));
      er.setLocalEudiProof(proofA as never);
      const r = await rec.depositRecoveryVault({ proof: proofA as never });
      deposits.push({ name, ret: r, memo: memo(), calls: [...calls] });
    }

    const dropsOut = [];
    for (const [name, ds] of [['all gone', [true, true]], ['one failed', [true, false]], ['no Nest', []]] as Array<[string, boolean[]]>) {
      reset();
      account(SECRET);
      urls = NESTS.slice(0, 2); pushes = { [urls[0]]: 'ok' };
      await rec.depositRecoveryVault({ proof: proofA as never });
      urls = NESTS.slice(0, ds.length); drops = Object.fromEntries(urls.map((u, i) => [u, ds[i]]));
      calls.length = 0;
      const r = await rec.dropRecoveryVault();
      dropsOut.push({ name, ret: r, memo: memo(), calls: [...calls] });
    }

    const health = [];
    const healthCase = async (name: string, setup: () => Promise<void>) => {
      reset();
      account(SECRET);
      er.setLocalEudiProof(proofA as never);
      urls = NESTS.slice(0, 1); pushes = { [NESTS[0]]: 'ok' };
      localStorage.removeItem('aregoland_eudi_recovery_deposited');
      await setup();
      calls.length = 0;
      health.push({ name, ret: await rec.checkRecoveryHealth(), calls: [...calls] });
    };
    const rid = async () => rec.getDepositState()?.recoveryId ?? null;
    await healthCase('no memo', async () => {});
    await healthCase('secret rotated', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); account(SECRET + 'x'); });
    await healthCase('proof changed', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); er.setLocalEudiProof(proofB as never); });
    await healthCase('no proof here', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); localStorage.removeItem('aregoland_eudi_recovery_proof'); localStorage.removeItem('aregoland_eudi_recovery_source'); });
    await healthCase('no Nest entered', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); urls = []; });
    await healthCase('every Nest has it', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); urls = NESTS.slice(0, 2); const r = await rid(); states = { [NESTS[0]]: { hasVault: true, recoveryId: r }, [NESTS[1]]: { hasVault: true, recoveryId: r } }; });
    await healthCase('one has another', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); urls = NESTS.slice(0, 2); const r = await rid(); states = { [NESTS[0]]: { hasVault: true, recoveryId: r }, [NESTS[1]]: { hasVault: true, recoveryId: 'other' } }; });
    await healthCase('none reachable', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); urls = NESTS.slice(0, 2); states = {}; });

    const refresh = [];
    const refreshCase = async (name: string, setup: () => Promise<void>) => {
      reset();
      account(SECRET);
      er.setLocalEudiProof(proofA as never);
      urls = NESTS.slice(0, 1); pushes = { [NESTS[0]]: 'ok' };
      localStorage.removeItem('aregoland_eudi_recovery_deposited');
      await setup();
      calls.length = 0;
      await rec.refreshRecoveryDepositIfStale();
      refresh.push({ name, calls: [...calls], memo: memo() });
    };
    await refreshCase('no memo', async () => {});
    await refreshCase('current', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); });
    await refreshCase('stale', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); account(SECRET + 'y'); });
    await refreshCase('no proof', async () => { await rec.depositRecoveryVault({ proof: proofA as never }); account(SECRET + 'y'); localStorage.removeItem('aregoland_eudi_recovery_proof'); localStorage.removeItem('aregoland_eudi_recovery_source'); });

    const renew = [];
    for (const [name, p] of [['went out', 'ok'], ['did not', 'failed']] as Array<[string, Push]>) {
      reset();
      account(SECRET);
      er.setLocalEudiProof(proofA as never);
      urls = NESTS.slice(0, 1); pushes = { [NESTS[0]]: p };
      const r = await rec.renewRecoveryProof();
      const now = er.getLocalEudiProof();
      renew.push({ name, ok: r.ok, proofGiven: !!r.proof, proofKeptIsNew: !!r.proof && now?.value === r.proof.value, oldKept: now?.value === proofA.value, calls: [...calls] });
    }

    // Recovered from a Nest: its answers scripted.
    const mat = await er.deriveEudiRecoveryMaterial(proofA as never);
    account(SECRET);
    const vault = rec.buildRecoveryVault()!;
    const sealedRight = await er.sealRecoveryVault(mat, vault);
    const matB = await er.deriveEudiRecoveryMaterial(proofB as never);
    const sealedOther = await er.sealRecoveryVault(matB, vault);
    const recover = [];
    for (const [name, url, answer] of [
      ['right', 'http://192.168.1.61:1/', { status: 200, body: { sealed: sealedRight, storedAt: '2026-11-01T00:00:00Z' } }],
      ['right, no time', ' HTTPS://192.168.1.61:2// ', { status: 200, body: { sealed: sealedRight, storedAt: 5 } }],
      ['not a web address', 'ftp://192.168.1.61:3', null],
      ['no scheme', '192.168.1.61:4', null],
      ['throws', 'http://192.168.1.61:5', 'throw'],
      ['404', 'http://192.168.1.61:6', { status: 404 }],
      ['401', 'http://192.168.1.61:7', { status: 401 }],
      ['500', 'http://192.168.1.61:8', { status: 500 }],
      ['no JSON', 'http://192.168.1.61:9', { status: 200, text: 'kaputt' }],
      ['JSON null', 'http://192.168.1.61:10', { status: 200, text: 'null' }],
      ['no sealed', 'http://192.168.1.61:11', { status: 200, body: { storedAt: 'x' } }],
      ['sealed empty', 'http://192.168.1.61:12', { status: 200, body: { sealed: '' } }],
      ['sealed no text', 'http://192.168.1.61:13', { status: 200, body: { sealed: 5 } }],
      ['another proof\'s vault', 'http://192.168.1.61:14', { status: 200, body: { sealed: sealedOther } }],
    ] as Array<[string, string, { status: number; body?: unknown; text?: string } | 'throw' | null]>) {
      calls.length = 0;
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get('authorization') ?? '';
        calls.push(`${input} ${auth === `Bearer ${mat.recoveryId}` ? 'bearer=recoveryId' : 'bearer=?'}`);
        if (answer === 'throw' || answer === null) throw new TypeError('Failed to fetch');
        return new Response(answer.text ?? (answer.body === undefined ? null : JSON.stringify(answer.body)), { status: answer.status });
      }) as typeof fetch;
      const r = await rec.recoverAccountFromNest(url, proofA as never);
      recover.push({ name, url, ret: { ...r, vault: r.vault ? 'vault' : undefined, recoveryId: r.recoveryId ? (r.recoveryId === mat.recoveryId ? 'rid' : 'other') : undefined }, calls: [...calls] });
    }
    return { about: 'the Nest recovery flow (5200h, card 10): deposit, drop, the health order, the deposit current, renew, the silent refresh, an account recovered from a Nest', deposits, drops: dropsOut, health, refresh, renew, recover };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.deposits.some((d) => d.ret.ok)) problems.push('nest-recovery-flow: no deposit was taken');
  if (!doc.recover.some((r) => r.ret.status === 'ok')) problems.push('nest-recovery-flow: no account was recovered');
  if (doc.recover.some((r) => r.name === "another proof's vault" && r.ret.status === 'ok')) problems.push('nest-recovery-flow: another proof opened a vault');
  return problems;
}
