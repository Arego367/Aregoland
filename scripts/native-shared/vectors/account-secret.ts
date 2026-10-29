/**
 * Account secret vectors (N2, 3642o, card 2 rest part 6, 3996a): the account
 * secret, its rotation after a device's removal, the account's proof
 * fingerprint and the readers of the server's own-account answer, as the web
 * app runs them — written by the web app's own functions in
 * `src/app/auth/account-secret.ts`, `account-secret-rotation.ts`,
 * `account-proof-fp.ts` and `src/app/lib/account-truth.ts`:
 *
 *   * the stored secret, its read grace after a rotation (`_prev`, `_prev_at`:
 *     a missing or future stamp set to now, 14 days, cleared), the rotation's
 *     guard (`_rotated_at`) — the exact stored strings after every step;
 *   * the rotation handshake between real devices (one store per device,
 *     swapped in): the remover's pending list, the four `_dsrot` frames each
 *     side sends, the sealed inner record, and every refusal — a forged, a
 *     replayed, a foreign, an unlinked, an over-long and a broken frame;
 *   * the proof fingerprint record (`aregoland_account_proof_fp`): reading
 *     every shape, the replacement rule with real reveals, the own proof
 *     adopted and renewed, a pairing anchor's record, the suspension verdict;
 *   * `askAccountTruth` and the other whoami readers over every answer shape.
 *
 * After every step: the answer, whether it threw, the stored strings of the
 * keys the part owns, and what went out. For the handshake also the tape of
 * what the web signed and sealed (the core does neither). Built in a process
 * of its own (`isolated.ts`). Since 3996a the rules are adapters over the
 * core's account card (parts `secret`, `rotation`, `proofFp`, `truth`, start
 * module): the committed file is the web app's behaviour from before the
 * switch, which the core must keep (`core/tests/vectors_account_secret.rs`).
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };

const SECRET_KEYS = [
  'aregoland_account_secret', 'aregoland_account_secret_prev', 'aregoland_account_secret_prev_at', 'aregoland_account_secret_rotated_at',
  'aregoland_cloud_backup_upload_state', 'aregoland_cloud_backup_binary_state', 'aregoland_cloud_backup_binary_rekey_v1',
];
const ROTATION_KEYS = [
  'aregoland_account_secret', 'aregoland_account_secret_prev', 'aregoland_account_secret_prev_at', 'aregoland_account_secret_rotated_at',
  'aregoland_account_secret_rotation_pending',
];
const PROOF_KEYS = ['aregoland_account_proof_fp'];

const T0 = Date.UTC(2026, 9, 29, 9, 0, 0);
const DAY = 24 * 60 * 60_000;

let now = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

type Answers = Record<string, [number, unknown] | 'drop' | 'notjson'>;
let answers: Answers = {};
function installFetch(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const p = url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    const key = Object.keys(answers).find((k) => p === k || p.startsWith(`${k}/`));
    const a = key ? answers[key] : undefined;
    if (!a || a === 'drop') throw new TypeError('fetch failed');
    if (a === 'notjson') return new Response('kein json', { status: 200 });
    return new Response(JSON.stringify(a[1]), { status: a[0], headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}

/**
 * The parts' own notices. The store's change notice is the store door's
 * (`local-store.ts`), not a rule of these parts: since 3996a a removal goes
 * through `dropLocal` and is announced, which `localStorage.removeItem` was not.
 */
const OWN_EVENTS = new Set(['aregoland-account-secret-rotation-changed', 'aregoland-account-proof-fp-changed']);
const events: string[] = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event) => { if (OWN_EVENTS.has(e.type)) events.push(e.type); return true; };
  return () => { g.dispatchEvent = had; };
}

/** What the web signs and seals during a step — the core does neither. */
const tape = { signed: [] as string[], sealed: [] as string[] };
function installTape(): () => void {
  const subtle = globalThis.crypto.subtle as unknown as Record<string, unknown>;
  const signOwn = subtle.sign as (...a: unknown[]) => Promise<ArrayBuffer>;
  const encryptOwn = subtle.encrypt as (...a: unknown[]) => Promise<ArrayBuffer>;
  const sign = signOwn.bind(subtle);
  const encrypt = encryptOwn.bind(subtle);
  const view = (d: unknown) => new TextDecoder().decode(d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array((d as ArrayBufferView).buffer, (d as ArrayBufferView).byteOffset, (d as ArrayBufferView).byteLength));
  Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: (alg: unknown, key: unknown, data: unknown) => { tape.signed.push(view(data)); return sign(alg, key, data); } });
  Object.defineProperty(subtle, 'encrypt', {
    configurable: true, writable: true,
    value: (alg: unknown, key: unknown, data: unknown) => {
      const text = view(data);
      if (text.startsWith('{"v":1,"secret"')) tape.sealed.push(text);
      return encrypt(alg, key, data);
    },
  });
  return () => {
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: signOwn });
    Object.defineProperty(subtle, 'encrypt', { configurable: true, writable: true, value: encryptOwn });
  };
}

const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

/** The step without the members that went out as their own texts. */
const omit = (o: Record<string, unknown>, ks: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !ks.includes(k)));

const stored = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)]));

export async function build() {
  const env = installEnv('account-secret-vectors-3996a');
  const restoreClock = installClock();
  const restoreFetch = installFetch();
  const restoreEvents = installEvents();
  const restoreTape = installTape();
  const g = globalThis as Record<string, unknown>;
  const realTimeout = g.setTimeout;
  // The rotation restarts the device sync 500 ms after an adopted secret; the
  // vectors leave the sync alone (it is not part of the rule).
  g.setTimeout = ((fn: () => void, ms?: number) => (ms === 500 ? 0 : (realTimeout as typeof setTimeout)(fn, ms))) as unknown as typeof setTimeout;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });
  try {
    const S = await import('../../../src/app/auth/account-secret');
    const R = await import('../../../src/app/auth/account-secret-rotation');
    const P = await import('../../../src/app/auth/account-proof-fp');
    const T = await import('../../../src/app/lib/account-truth');
    const E = await import('../../../src/app/auth/eudi-recovery');
    const D = await import('../../../src/app/auth/device-id');
    const token = await import('../../../src/app/auth/session-token');

    // ── the secret on one device ────────────────────────────────────────────
    localStorage.clear();
    now = T0;
    const secretSteps: Step[] = [
      { op: 'get' }, { op: 'rotatedAt' }, { op: 'prev' },
      { op: 'ensure' }, { op: 'ensure' }, { op: 'get' },
      { op: 'set', secret: '  neu-1  ' }, { op: 'set', secret: 'neu-1' }, { op: 'set', secret: '   ' }, { op: 'set', secret: '' },
      { op: 'apply', secret: 'neu-2', at: '2026-10-29T09:00:00.000Z' },
      { op: 'prev' }, { op: 'rotatedAt' },
      { op: 'clock', now: T0 + 13 * DAY }, { op: 'prev' },
      { op: 'clock', now: T0 + 14 * DAY }, { op: 'prev' },
      { op: 'clock', now: T0 + 14 * DAY + 1 }, { op: 'prev' }, { op: 'prev' },
      { op: 'apply', secret: 'neu-2', at: '2026-10-30T09:00:00.000Z' }, { op: 'prev' },
      { op: 'apply', secret: ' neu-3 ', at: '2026-10-31T09:00:00.000Z' }, { op: 'prev' },
      { op: 'apply', secret: '', at: '2026-11-01T09:00:00.000Z' }, { op: 'apply', secret: 'neu-4', at: '' },
      // A missing stamp (before 1531) starts the grace now; a future one is pulled back.
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: null }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: 'kaputt' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: '0' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: '-5' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: String(T0 + 100 * DAY) }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: ' 12 ' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev_at', value: '1e3' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev', value: '   ' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_prev', value: 'alt' }, { op: 'raw', key: 'aregoland_account_secret_prev_at', value: 'Infinity' }, { op: 'prev' },
      { op: 'clearPrev' }, { op: 'prev' },
      { op: 'raw', key: 'aregoland_account_secret_rotated_at', value: '  ' }, { op: 'rotatedAt' },
      { op: 'raw', key: 'aregoland_account_secret_rotated_at', value: ' x ' }, { op: 'rotatedAt' },
      { op: 'raw', key: 'aregoland_account_secret', value: '  ' }, { op: 'get' },
      { op: 'raw', key: 'aregoland_account_secret', value: ' mit-rand ' }, { op: 'get' }, { op: 'ensure' },
      { op: 'apply', secret: 'mit-rand', at: '2026-11-02T09:00:00.000Z' }, { op: 'prev' },
    ];
    const secret: unknown[] = [];
    for (const step of secretSteps) {
      let ret: unknown;
      let error: string | null = null;
      events.length = 0;
      try {
        switch (step.op) {
          case 'get': ret = S.getAccountSecret(); break;
          case 'rotatedAt': ret = S.getAccountSecretRotatedAt(); break;
          case 'prev': ret = S.getPrevAccountSecret(); break;
          case 'clearPrev': S.clearPrevAccountSecret(); break;
          case 'ensure': ret = S.ensureAccountSecret(); break;
          case 'set': S.setAccountSecret(step.secret as string); break;
          case 'apply': S.applyRotatedAccountSecret(step.secret as string, step.at as string); break;
          case 'clock': now = step.now as number; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            break;
          default: throw new Error(`secret vectors: no op ${step.op}`);
        }
      } catch {
        error = 'threw';
      }
      secret.push({ ...step, now, ret: ret === undefined ? null : ret, error, store: stored(SECRET_KEYS) });
    }

    // ── the rotation between devices ────────────────────────────────────────
    const dev = async (salt: number) => {
      const k = p256FromScalar(pattern(32, salt));
      const id = await D.deriveDeviceIdFromJwk(k.publicJwk);
      return { id, k };
    };
    const RM = await dev(201); // the remover
    const T1 = await dev(202); // a remaining device
    const T2 = await dev(203); // a second remaining device
    const XD = await dev(204); // the removed device (still in the roster)
    const FD = await dev(205); // a stranger (in no roster)
    const NAMES: Record<string, string> = { [RM.id]: 'RM', [T1.id]: 'T1', [T2.id]: 'T2', [XD.id]: 'XD', [FD.id]: 'FD' };
    const EUDI = 'e'.repeat(64);
    const roster = [RM, T1, T2, XD].map((d) => ({ deviceId: d.id, publicKeyJwk: d.k.publicJwk, isMain: d === RM, updatedAt: '2026-10-01T00:00:00.000Z' }));
    const row = (id: string) => ({ device_id: id, is_separated: false, created_at: '2026-01-01T00:00:00.000Z', last_seen_at: '2026-01-01T00:00:00.000Z' });
    const registry = (ids: string[]) => ({ '/identity/list': [200, { linked_identities: ids.map(row) }] as [number, unknown] });
    const stores = new Map<string, Record<string, string>>();
    const seed = (d: typeof RM) => {
      const s: Record<string, string> = {
        aregoland_identity: JSON.stringify({ deviceId: d.id, displayName: 'Ada', publicKeyJwk: d.k.publicJwk, privateKeyJwk: d.k.privateJwk, createdAt: '2026-01-01T00:00:00.000Z', keyMaterial: 'software', keyType: 'jwk' }),
        aregoland_eudi_hash: EUDI,
        aregoland_account_devices: JSON.stringify(d === FD ? [{ deviceId: FD.id, publicKeyJwk: FD.k.publicJwk, isMain: true, updatedAt: '2026-10-01T00:00:00.000Z' }] : roster),
        aregoland_account_secret: 'alt-geheim',
      };
      stores.set(d.id, s);
    };
    for (const d of [RM, T1, T2, XD, FD]) seed(d);
    let current: string | null = null;
    const use = (id: string) => {
      if (current === id) return;
      if (current) {
        const out: Record<string, string> = {};
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; out[k] = localStorage.getItem(k)!; }
        stores.set(current, out);
      }
      localStorage.clear();
      for (const [k, v] of Object.entries(stores.get(id)!)) localStorage.setItem(k, v);
      current = id;
    };
    token.setSessionToken('token-3996a');
    now = T0;

    // The frames as the scenario sends them on: `sent` of an earlier step by index.
    type RotStep = Step & { dev?: string; peer?: string; frame?: unknown; ref?: [number, number]; patch?: Record<string, unknown>; targets?: string[]; registry?: string[] };
    const DEVS = { RM, T1, T2, XD, FD } as Record<string, typeof RM>;
    const id = (n: string) => DEVS[n].id;
    /** A device's name becomes its id; any other text stays as it is. */
    const pid = (v: unknown) => (typeof v === 'string' && v in DEVS ? DEVS[v].id : v);
    const rotSteps: RotStep[] = [
      { op: 'pending', dev: 'RM' },
      { op: 'nudge', dev: 'RM', peer: 'T1' },
      // Removing XD: T1 and T2 are left to deliver (the own id and duplicates fall out).
      { op: 'begin', dev: 'RM', targets: ['T1', 'T2', 'T1', 'RM', ''] },
      { op: 'pending', dev: 'RM' },
      { op: 'nudge', dev: 'RM', peer: 'XD' },
      { op: 'nudge', dev: 'RM', peer: 'T1' }, // 5: offer → T1
      { op: 'nudge', dev: 'RM', peer: 'T1' }, // throttled
      { op: 'clock', now: T0 + 11_000 },
      { op: 'nudge', dev: 'RM', peer: 'T1' }, // 8: offer again
      // T1: the offer, verified against the roster and the registry.
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], registry: ['RM', 'T1', 'T2'] }, // 9: request → RM
      // Forged and foreign offers on T1.
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { sig: 'AAAA' }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { rotated_at: '2026-10-29T09:00:00.001Z' }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { to: 'T2' }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { from: 'T1' }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { rotated_at: 5 }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { from: null }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { _dsrot: 'other' }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { sig: 5 }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { sig: null }, registry: ['RM', 'T1', 'T2'] },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [5, 0], patch: { rotated_at: 'x'.repeat(200_000) }, registry: ['RM', 'T1', 'T2'] },
      // The removed device offers its own rotation: in the roster, not in the registry.
      { op: 'offerBy', dev: 'T1', peer: 'XD', by: 'XD', rotatedAt: '2026-10-29T10:00:00.000Z', registry: ['RM', 'T1', 'T2'] },
      // A stranger offers one: in no roster.
      { op: 'offerBy', dev: 'T1', peer: 'FD', by: 'FD', rotatedAt: '2026-10-29T10:00:00.000Z', registry: ['RM', 'T1', 'T2', 'FD'] },
      // RM: the request — sealed delivery.
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [9, 0] }, // 22: deliver → T1
      // Requests that get nothing.
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [9, 0], patch: { sig: 'AAAA' } },
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [9, 0], patch: { eph: 'BBBB' } },
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [9, 0], patch: { eph: 5 } },
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [9, 0], patch: { rotated_at: '2026-10-29T09:00:00.001Z' } },
      { op: 'frame', dev: 'RM', peer: 'XD', ref: [9, 0], patch: { from: 'XD' } },
      // T1: a deliver whose sealed text was changed, then the real one.
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [22, 0], patch: { sealed: 'PWv1:AAAA' } },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [22, 0], patch: { rotated_at: '2026-10-29T09:00:00.002Z' } },
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [22, 0] }, // 30: ack → RM, secret adopted
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [22, 0] }, // replayed: the one-time key is gone
      // The same offer again after adopting: only the ack.
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [8, 0], registry: ['RM', 'T1', 'T2'] },
      // RM: acks — a wrong rotation, then T1's.
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [30, 0], patch: { rotated_at: '2026-10-28T09:00:00.000Z' } },
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [30, 0] },
      { op: 'pending', dev: 'RM' },
      { op: 'frame', dev: 'RM', peer: 'T1', ref: [30, 0] }, // a second ack changes nothing
      // T2: the whole handshake, then the last ack ends the grace.
      { op: 'clock', now: T0 + 30_000 },
      { op: 'nudge', dev: 'RM', peer: 'T2' }, // 38
      { op: 'frame', dev: 'T2', peer: 'RM', ref: [38, 0], registry: [] }, // registry empty: doubt
      { op: 'clock', now: T0 + 100_000 },
      { op: 'frame', dev: 'T2', peer: 'RM', ref: [38, 0], registry: ['RM', 'T1'] }, // T2 not listed: doubt
      { op: 'clock', now: T0 + 200_000 },
      { op: 'frame', dev: 'T2', peer: 'RM', ref: [38, 0], registry: ['RM', 'T1', 'T2'] }, // 43: request
      { op: 'frame', dev: 'RM', peer: 'T2', ref: [43, 0] }, // 44: deliver
      { op: 'frame', dev: 'T1', peer: 'RM', ref: [44, 0] }, // the deliver for T2 on T1
      { op: 'frame', dev: 'T2', peer: 'RM', ref: [44, 0] }, // 46: ack
      { op: 'frame', dev: 'RM', peer: 'T2', ref: [46, 0] },
      { op: 'pending', dev: 'RM' },
      { op: 'nudge', dev: 'RM', peer: 'T2' },
      { op: 'pending', dev: 'T1' }, { op: 'pending', dev: 'T2' },
      // A two-device account: no target, the rotation ends at once.
      { op: 'clock', now: T0 + 300_000 },
      { op: 'begin', dev: 'T2', targets: ['T2'] },
      { op: 'pending', dev: 'T2' },
      // Broken pending lists as stored.
      ...['kaputt', 'null', '5', '{}', '{"rotatedAt":5,"targets":["a"]}', '{"rotatedAt":"r","targets":"a"}', '{"rotatedAt":"r","targets":[]}', '{"rotatedAt":"r","targets":["",5,null,"a","a"]}', '{"targets":["a"],"rotatedAt":"r","z":1}'].flatMap((value) => [
        { op: 'raw', dev: 'RM', key: 'aregoland_account_secret_rotation_pending', value },
        { op: 'pending', dev: 'RM' },
        { op: 'clock', now: (T0 + 400_000) + value.length * 20_000 },
        { op: 'nudge', dev: 'RM', peer: 'a' },
        { op: 'frame', dev: 'RM', peer: 'a', frame: { _dsrot: 'ack', from: 'a', to: RM.id, rotated_at: 'r' } },
        { op: 'pending', dev: 'RM' },
      ]),
    ];
    const rotation: unknown[] = [];
    const sentOf: string[][] = [];
    for (const step of rotSteps) {
      let ret: unknown;
      let error: string | null = null;
      const sent: Array<{ to: string; raw: string }> = [];
      const send = (to: string, raw: string) => { sent.push({ to, raw }); };
      tape.signed.length = 0;
      tape.sealed.length = 0;
      events.length = 0;
      let frameText: string | undefined;
      try {
        if (step.dev) use(id(step.dev));
        if (step.registry) answers = registry(step.registry.map(id));
        switch (step.op) {
          case 'pending': ret = R.getPendingRotationTargets(); break;
          case 'nudge': R.nudgeRotationDelivery(pid(step.peer) as string, send); break;
          case 'begin': ret = await R.beginAccountSecretRotation((step.targets ?? []).map((t) => (t ? id(t) : ''))); break;
          case 'clock': now = step.now as number; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            break;
          case 'offerBy': {
            // A self-made offer of another device, signed with its own key.
            const by = ({ XD, FD } as Record<string, typeof RM>)[step.by as string];
            const C = await import('../../../src/app/auth/crypto');
            const sig = await C.signData({ keyType: 'jwk', privateKeyJwk: by.k.privateJwk }, `${id(step.dev!)}secret-rotate-offer${by.id}${step.rotatedAt}`);
            const frame = { _dsrot: 'offer', from: by.id, to: id(step.dev!), rotated_at: step.rotatedAt, sig };
            frameText = JSON.stringify(frame);
            await R.handleRotationFrame(frame, by.id, send);
            break;
          }
          case 'frame': {
            let frame: Record<string, unknown>;
            if (step.ref) frame = JSON.parse(sentOf[step.ref[0]][step.ref[1]]) as Record<string, unknown>;
            else frame = step.frame as Record<string, unknown>;
            for (const [k, v] of Object.entries(step.patch ?? {})) frame[k] = pid(v);
            frameText = JSON.stringify(frame);
            await R.handleRotationFrame(frame, pid(step.peer) as string, send);
            break;
          }
          default: throw new Error(`rotation vectors: no op ${step.op}`);
        }
        await settle();
      } catch {
        error = 'threw';
      }
      sentOf.push(sent.map((s) => s.raw));
      const kept = omit(step, ['ref', 'patch', 'frame']);
      rotation.push({
        ...kept,
        ...(frameText !== undefined ? { frameText } : {}),
        now,
        ret: ret === undefined ? null : ret,
        error,
        sent,
        signed: [...tape.signed],
        sealed: [...tape.sealed],
        events: [...events],
        store: stored(ROTATION_KEYS),
      });
    }
    use(RM.id);
    const devices = Object.fromEntries([RM, T1, T2, XD, FD].map((d) => [NAMES[d.id], { id: d.id, publicKeyJwk: d.k.publicJwk }]));

    // ── the proof fingerprint ───────────────────────────────────────────────
    localStorage.clear();
    const H = (c: string) => c.repeat(64);
    const W1 = { source: 'wallet', value: '  wallet-nachweis-1 ' };
    const W2 = { source: 'wallet', value: 'wallet-nachweis-2' };
    const W3 = { source: 'wallet', value: 'wallet-nachweis-3' };
    const SELF = { source: 'self', value: 'ABCD-EFGH-JKLM-NPQR' };
    const proofSteps: Step[] = [
      { op: 'get' }, { op: 'verdict', fp: H('a') }, { op: 'matches', proof: W1 }, { op: 'matches', proof: null },
      ...[null, '', 'kaputt', 'null', '5', '[]', '{}', { v: 1, fp: H('a'), commit: H('b') }, { v: 1, fp: H('a'), commit: H('b'), reveals: 'x' },
        { v: 1, fp: H('a'), commit: H('b'), reveals: [H('c'), 5, 'zz', H('d').toUpperCase(), H('e')] },
        { v: 1, fp: H('A'), commit: H('b'), reveals: [] }, { v: 2, fp: H('a'), commit: H('b'), reveals: [] }, { v: '1', fp: H('a'), commit: H('b'), reveals: [] },
        { v: 1, fp: H('a').slice(1), commit: H('b'), reveals: [] }, { v: 1, fp: H('a'), commit: 5, reveals: [] },
        { reveals: Array.from({ length: 12 }, (_, i) => String(i % 10).repeat(64)), commit: H('b'), fp: H('a'), v: 1, z: true },
        JSON.stringify({ v: 1, fp: H('a'), commit: H('b'), reveals: [H('c')] }), '{"v":1.0,"fp":"' + H('a') + '","commit":"' + H('b') + '"}', 7, true,
      ].map((raw) => ({ op: 'parse', raw })),
      { op: 'adopt', proof: { source: 'wallet', value: '   ' }, prev: null },
      { op: 'adopt', proof: W1, prev: null }, { op: 'get' },
      { op: 'adopt', proof: W1, prev: null }, { op: 'adopt', proof: { source: 'wallet', value: 'wallet-nachweis-1' }, prev: null },
      { op: 'adopt', proof: W2, prev: null }, { op: 'adopt', proof: W2, prev: W3 },
      { op: 'verdict', fp: 'own' }, { op: 'verdict', fp: H('a') }, { op: 'matches', proof: W1 }, { op: 'matches', proof: W2 }, { op: 'matches', proof: null },
      { op: 'snap', name: 'one' },
      { op: 'adopt', proof: W2, prev: W1 }, { op: 'get' }, { op: 'snap', name: 'two' },
      { op: 'adopt', proof: SELF, prev: W2 }, { op: 'get' }, { op: 'snap', name: 'three' },
      { op: 'matches', proof: SELF }, { op: 'matches', proof: { source: 'self', value: 'abcd efgh jklm npqr' } },
      // The replacement rule over the kept records.
      { op: 'may', stored: 'one', incoming: 'two' }, { op: 'may', stored: 'one', incoming: 'three' }, { op: 'may', stored: 'two', incoming: 'one' },
      { op: 'may', stored: null, incoming: 'one' }, { op: 'may', stored: 'one', incoming: null }, { op: 'may', stored: 'one', incoming: 'one' },
      { op: 'may', stored: 'one', incoming: 'forged' }, { op: 'may', stored: 'one', incoming: 'sameFpOtherCommit' },
      // A pairing anchor's record: taken on a fresh device, not over another proof.
      { op: 'clear' }, { op: 'take', raw: 'two' }, { op: 'get' }, { op: 'take', raw: 'one' }, { op: 'take', raw: 'three' }, { op: 'get' },
      { op: 'take', raw: 'three' }, { op: 'take', raw: 'forged' }, { op: 'take', raw: 'kaputt' }, { op: 'take', raw: null }, { op: 'take', raw: 'threeText' },
      { op: 'clear' }, { op: 'take', raw: 'forged' }, { op: 'get' }, { op: 'take', raw: 'one' }, { op: 'take', raw: 'shorter' },
      { op: 'store', rec: 'one' }, { op: 'store', rec: 'one', announce: false }, { op: 'get' },
      { op: 'raw', key: 'aregoland_account_proof_fp', value: 'kaputt' }, { op: 'get' }, { op: 'verdict', fp: H('a') }, { op: 'matches', proof: null },
      { op: 'adopt', proof: W3, prev: null }, { op: 'get' },
    ];
    const kept: Record<string, unknown> = {};
    const proof: unknown[] = [];
    const resolve = (v: unknown): unknown => {
      if (typeof v !== 'string') return v;
      if (v === 'forged') return { ...(kept.one as object), fp: H('f'), reveals: [H('9')] };
      if (v === 'sameFpOtherCommit') return { ...(kept.one as object), commit: H('7') };
      if (v === 'threeText') return JSON.stringify(kept.three);
      if (v === 'shorter') return { ...(kept.one as object) };
      return v in kept ? kept[v] : v;
    };
    for (const step of proofSteps) {
      let ret: unknown;
      let error: string | null = null;
      events.length = 0;
      const wire: Record<string, unknown> = {};
      try {
        switch (step.op) {
          case 'get': ret = P.getAccountProofRecord(); break;
          case 'parse': ret = P.parseAccountProofRecord(step.raw); break;
          case 'verdict': {
            const fp = step.fp === 'own' ? (P.getAccountProofRecord()?.fp ?? '') : step.fp as string;
            wire.fp = fp;
            ret = P.suspensionFingerprintVerdict(fp);
            break;
          }
          case 'matches': ret = await P.ownProofMatchesAccount(step.proof as never); break;
          case 'adopt': ret = await P.adoptOwnProof(step.proof as never, step.prev as never); break;
          case 'snap': kept[step.name as string] = P.getAccountProofRecord(); break;
          case 'may': {
            const s = resolve(step.stored) as never;
            const i = resolve(step.incoming) as never;
            wire.stored = s ?? null;
            wire.incoming = i ?? null;
            ret = await P.mayReplaceAccountProof(s, i);
            break;
          }
          case 'take': { const raw = resolve(step.raw); wire.raw = raw ?? null; ret = await P.takeIncomingAccountProof(raw); break; }
          case 'store': { const rec = resolve(step.rec) as never; wire.rec = rec; ret = step.announce === false ? P.storeAccountProofRecord(rec, false) : P.storeAccountProofRecord(rec); break; }
          case 'clear': localStorage.clear(); break;
          case 'raw': localStorage.setItem(step.key as string, step.value as string); break;
          default: throw new Error(`proof vectors: no op ${step.op}`);
        }
      } catch {
        error = 'threw';
      }
      // The proof as the core hashes it (the normalisation stays on the web).
      const norm = (p: unknown) => (p ? { source: (p as { source: string }).source, value: E.normalizeEudiProofValue((p as { value: string }).value, (p as { source: 'wallet' }).source) } : null);
      if (step.op === 'adopt' || step.op === 'matches') {
        wire.proof = norm(step.proof);
        if (step.op === 'adopt') wire.prev = norm(step.prev);
      }
      const rawText = 'raw' in step && step.op === 'parse' ? { rawText: step.raw === undefined ? null : JSON.stringify(step.raw) } : {};
      const wireText = Object.fromEntries(Object.entries(wire).map(([k, v]) => [`${k}Text`, JSON.stringify(v)]));
      const rest = omit(step, ['raw', 'stored', 'incoming', 'rec']);
      proof.push({ ...rest, ...(step.op === 'parse' ? rawText : {}), ...wireText, ret: ret === undefined ? null : ret, error, events: [...events], store: stored(PROOF_KEYS) });
    }

    // ── the whoami readers ──────────────────────────────────────────────────
    current = null;
    use(RM.id);
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const forced = { reason: 'kollision', at: '2026-10-01' };
    const BODIES: Array<[number, unknown] | 'drop' | 'notjson'> = [
      [200, { fsk_stufe: 16 }], [200, { fsk_stufe: 18, al_id: 'AL-1', age_proven: 18, al_id_forced: forced }], [200, { fsk_stufe: 12, al_id: '', age_proven: '18', al_id_forced: 'x' }],
      [200, { fsk_stufe: 7 }], [200, { fsk_stufe: '16' }], [200, { fsk_stufe: 0, al_id_forced: null, age_proven: 1.5 }], [200, { fsk_stufe: 6, al_id: 5 }], [200, {}], [200, null], [200, [1]], [200, 'text'],
      [410, { error: 'account_deleted' }], [410, {}], [404, {}], [500, { fsk_stufe: 16 }], 'drop', 'notjson',
      [200, { linked_children: [{ child_id: 'k1', nickname_self_edit: true }, { child_id: 5 }, null, { child_id: 'k2', nickname_self_edit: 'ja' }, { nickname_self_edit: false }] }],
      [200, { linked_children: 'k1' }], [200, { linked_children: [] }],
      [200, { guardian_1: 'g1', guardian_2: null, is_child: true, guardian_confirmed: false }], [200, { guardian_1: null, guardian_2: 'g2', is_child: false, guardian_confirmed: true }],
      [200, { guardian_1: 5, guardian_2: null, is_child: true }], [200, { guardian_1: 'g1', is_child: 'ja', guardian_confirmed: 'ja' }], [200, { guardian_1: '', guardian_2: 'g1', is_child: true, guardian_confirmed: true }],
      [200, { guardian_2: 'g1', is_child: true }], [404, { guardian_1: 'g1', guardian_2: null }], [200, { al_id: '  ' }], [200, { al_id: ' AL-2 ' }],
    ];
    const truth: unknown[] = [];
    for (const body of BODIES) {
      answers = { '/whoami': body };
      const row: Record<string, unknown> = { answer: body };
      const run = async (name: string, f: () => Promise<unknown>) => {
        try { row[name] = (await f()) ?? null; } catch { row[name] = 'threw'; }
      };
      await run('truth', () => T.askAccountTruth(identity));
      await run('children', () => T.askLinkedChildren(identity));
      await run('childK1', () => T.askChildStillLinked(identity, 'k1'));
      await run('childNone', () => T.askChildStillLinked(identity, ''));
      await run('guardianG1', () => T.askGuardianStillLinked(identity, 'g1'));
      await run('guardianNone', () => T.askGuardianStillLinked(identity, ''));
      await run('slots', () => T.askOwnGuardianSlots(identity));
      await run('confirmed', () => T.askOwnGuardianConfirmed(identity));
      await run('nicknameK1', () => T.askChildNicknameSelfEdit(identity, 'k1'));
      await run('nicknameK2', () => T.askChildNicknameSelfEdit(identity, 'k2'));
      await run('alId', () => T.askOwnAlId(identity));
      truth.push(row);
    }
    localStorage.clear();
    return { about: 'the account secret, its rotation, the proof fingerprint and the whoami readers (card 2, 3996a)', t0: T0, devices, secret, rotation, proof, truth };
  } finally {
    g.setTimeout = realTimeout;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    restoreTape();
    restoreEvents();
    restoreFetch();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const rot = doc.rotation as Array<{ op: string; sent: Array<{ raw: string }> }>;
  for (const kind of ['offer', 'request', 'deliver', 'ack']) {
    if (!rot.some((s) => s.sent.some((x) => x.raw.includes(`"_dsrot":"${kind}"`)))) problems.push(`account-secret: no ${kind} sent`);
  }
  if (!rot.some((s) => s.op === 'frame' && s.sent.length === 0)) problems.push('account-secret: no refused frame');
  const proof = doc.proof as Array<{ op: string; ret: unknown }>;
  for (const r of ['stored', 'same', 'kept']) if (!proof.some((s) => s.op === 'adopt' && s.ret === r)) problems.push(`account-secret: no adopt ${r}`);
  if (!proof.some((s) => s.op === 'may' && s.ret === true) || !proof.some((s) => s.op === 'may' && s.ret === false)) problems.push('account-secret: replacement rule one-sided');
  const secret = doc.secret as Array<{ op: string; ret: unknown }>;
  if (!secret.some((s) => s.op === 'prev' && typeof s.ret === 'string') || !secret.some((s) => s.op === 'prev' && s.ret === null)) problems.push('account-secret: grace one-sided');
  return problems;
}
