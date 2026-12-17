/**
 * Nest byte queue vectors (N2 follow-up 5200c; card 10 „Nest — byte
 * transport", 577h/2916c/2916g/939/940/2949f): written by the web app's own
 * `nest-byte-transport.ts`.
 *
 * Recorded: the holder candidates and the targets an offer and the queue
 * name (the Nests under their address, the other own devices as
 * `mesh:<id>`); files offered under every placement (kept here, mirrored,
 * pushed away), with Nests that hold, refuse, are full or prove nothing and
 * own devices that take, refuse or are out of reach, on Wi-Fi and on mobile
 * data, with and without this device's consent to keep only a preview, and
 * with the file already lying here before; the queue drained later (an
 * address that is no holder any more, a Nest without keys, a full Nest asked
 * once per round, a file gone here, waiting for Wi-Fi); and the stale or
 * surplus incoming transfers cleared. Each with what was sent where, the
 * queue after, and whether the file and its preview lie here.
 *
 * The transport's own pieces that do not belong to the queue stand in: the
 * upload of one object to one Nest (its outcome scripted), one file to one
 * own device (its answer scripted), the device mesh's reach, the keys; the
 * held proof is the real one against a stand-in Nest. Since 5200c the file is
 * an adapter over the core (card 10 part `nestTransport`), so writing this
 * file runs the core — the committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_nest_byte_queue.rs`).
 */
import { type Scenario, type Step, MIN, T0, j, play, problemsOf, text, throws, withRig } from './people';
import { pattern } from './env';
import { doorKnown, doorReseed, doorPieceKey, heldV3Proof, sealedDoor } from './nest-sealed-door';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const val = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(v as string));

const N1 = 'http://192.168.1.21:7443';
const N2 = 'http://192.168.1.22:7443';
const N3 = 'http://192.168.1.23:7443';
const URLS: Record<string, string> = { n1: N1, n2: N2, n3: N3 };
const nameOfUrl = (u: string) => Object.entries(URLS).find(([, x]) => x === u)?.[0] ?? u;
const ep = (n: string, deviceId?: string) => ({ url: URLS[n], ...(deviceId ? { deviceId } : {}) });
const CT = 'c7'.repeat(32);

const TARGETS: Scenario = {
  name: 'holder candidates and targets',
  steps: [
    step('targets', { devices: ['me'], endpoints: [], targets: [] }),
    step('targets', { devices: ['me', 'tab'], endpoints: [ep('n1', 'NEST-1')], targets: ['tab', 'NEST-1'] }),
    step('targets', { devices: ['me', 'tab', 'NEST-1'], endpoints: [ep('n1', 'NEST-1'), ep('n2')], targets: ['me', 'tab', 'NEST-1', 'NEST-2'] }),
    step('targets', { devices: ['me'], endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-1'), ep('n3', 'NEST-3')], targets: ['NEST-1', 'NEST-3', 'pc', ''] }),
    step('targets', { devices: ['me', 'pc'], endpoints: [ep('n2', 'NEST-2'), ep('n1', 'NEST-1')], targets: ['NEST-1', 'NEST-2', 'pc', 'pc'] }),
    step('targets', { devices: ['me', 'pc'], endpoints: [ep('n1', 'NEST-1')], targets: ['nest-1', 'PC'] }),
  ],
};

// `mode`: this device's placement for documents; `nests`: per Nest the scripted
// upload (`ok`, `full`, `interrupted`, `rejected`, `noct` = ok without a sealed hash)
// and whether it proves holding; `peers`: per own device reach and answer.
const NEST1 = [ep('n1', 'NEST-1')];
const OFFER: Scenario = {
  name: 'a file offered',
  steps: [
    step('offer', { file: 1, mode: 'only-this', endpoints: NEST1 }),
    step('offer', { file: 2, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 3, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: false } } }),
    step('offer', { file: 4, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'interrupted' } } }),
    step('offer', { file: 5, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'full' } } }),
    step('offer', { file: 6, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'rejected' } } }),
    step('offer', { file: 7, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'noct', proves: true } } }),
    step('offer', { file: 8, mode: 'not-this', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 9, mode: 'not-this', endpoints: NEST1, consent: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 10, mode: 'not-this', endpoints: NEST1, consent: true, nests: { n1: { upload: 'ok', proves: false } } }),
    step('offer', { file: 11, mode: 'not-this', endpoints: NEST1, had: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 12, mode: 'not-this', endpoints: NEST1, had: true, consent: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 13, mode: 'not-this', endpoints: NEST1, had: true, nests: { n1: { upload: 'interrupted' } } }),
    step('offer', { file: 14, mode: 'all', endpoints: NEST1, auto: true, cellular: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 15, mode: 'all', endpoints: NEST1, auto: true, cellular: true, cellularAllowed: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 16, mode: 'all', endpoints: NEST1, cellular: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 17, mode: 'only-this', endpoints: NEST1, auto: true, cellular: true }),
    step('offer', { file: 18, mode: 'not-this', endpoints: NEST1, auto: true, cellular: true, consent: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 19, mode: 'all', endpoints: [], roster: ['tab'], peers: { tab: { reachable: true, sent: true } } }),
    step('offer', { file: 20, mode: 'all', endpoints: [], roster: ['tab'], peers: { tab: { reachable: false, sent: true } } }),
    step('offer', { file: 21, mode: 'all', endpoints: [], roster: ['tab'], peers: { tab: { reachable: true, sent: false } } }),
    step('offer', { file: 22, mode: 'not-this', endpoints: NEST1, roster: ['tab'], consent: true, peers: { tab: { reachable: true, sent: true } }, nests: { n1: { upload: 'full' } } }),
    step('offer', { file: 23, mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-2')], nests: { n1: { upload: 'ok', proves: true }, n2: { upload: 'ok', proves: true } } }),
    step('offer', { file: 24, mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-2')], noKeys: ['n2'], nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 25, mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2')], nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 26, mode: 'all', endpoints: NEST1, area: 'photos', mime: 'image/jpeg', nests: { n1: { upload: 'ok', proves: true } } }),
  ],
};

const DRAIN: Scenario = {
  name: 'the queue drained later',
  steps: [
    step('offer', { file: 31, mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-2')], roster: ['tab'], peers: { tab: { reachable: false } }, nests: { n1: { upload: 'interrupted' }, n2: { upload: 'interrupted' } } }),
    step('offer', { file: 32, mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-2')], roster: ['tab'], peers: { tab: { reachable: false } }, nests: { n1: { upload: 'interrupted' }, n2: { upload: 'interrupted' } } }),
    step('drain', { mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-2')], roster: ['tab'], peers: { tab: { reachable: false } }, nests: { n1: { upload: 'full' }, n2: { upload: 'interrupted' } } }),
    step('drain', { mode: 'all', endpoints: [ep('n1', 'NEST-1'), ep('n2', 'NEST-2')], roster: ['tab'], noKeys: ['n1'], peers: { tab: { reachable: true, sent: true } }, nests: { n2: { upload: 'ok', proves: true } } }),
    step('drain', { mode: 'all', endpoints: [ep('n1', 'NEST-1')], roster: [], nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 33, mode: 'not-this', endpoints: NEST1, nests: { n1: { upload: 'interrupted' } } }),
    step('offer', { file: 34, mode: 'not-this', endpoints: NEST1, nests: { n1: { upload: 'interrupted' } } }),
    step('drain', { mode: 'not-this', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: true } }, gone: [34] }),
    step('offer', { file: 35, mode: 'not-this', endpoints: NEST1, nests: { n1: { upload: 'interrupted' } } }),
    step('drain', { mode: 'not-this', endpoints: NEST1, consent: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('offer', { file: 36, mode: 'all', endpoints: NEST1, auto: true, cellular: true }),
    step('offer', { file: 37, mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'interrupted' } } }),
    step('drain', { mode: 'all', endpoints: NEST1, cellular: true, nests: { n1: { upload: 'ok', proves: true } } }),
    step('drain', { mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: false } } }),
    step('drain', { mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: true } } }),
    step('drain', { mode: 'all', endpoints: NEST1, nests: { n1: { upload: 'ok', proves: true } } }),
  ],
};

const EVICT: Scenario = {
  name: 'stale incoming transfers cleared',
  steps: [
    step('evict', { rows: [] }),
    step('evict', { rows: [['a', 0], ['b', 5 * MIN], ['c', 5 * MIN + 1], ['d', 60 * MIN]] }),
    step('evict', { rows: Array.from({ length: 16 }, (_, i) => [`r${i}`, i * 1000]) }),
    step('evict', { rows: Array.from({ length: 15 }, (_, i) => [`r${i}`, i * 1000]) }),
    step('evict', { rows: Array.from({ length: 20 }, (_, i) => [`r${i}`, i === 3 ? 6 * MIN : 0]) }),
    step('evict', { rows: [['x', -MIN], ['y', 5 * MIN - 1]] }),
  ],
};

const SCENARIOS = [TARGETS, OFFER, DRAIN, EVICT];

interface NestCfg { upload?: string; proves?: boolean }
interface PeerCfg { reachable?: boolean; sent?: boolean }

async function rigOps() {
  const T = (await import('../../../src/app/lib/nest/nest-byte-transport')).getNestByteTransport();
  const t = T as unknown as Record<string, unknown> & { [k: string]: any };
  const Q = await import('../../../src/app/lib/nest/nest-upload-queue');
  const store = await import('../../../src/app/lib/nest/nest-byte-store');
  const previews = await import('../../../src/app/lib/nest/nest-preview-store');
  const auth = await import('../../../src/app/lib/nest/nest-auth');
  const rc = await import('../../../src/app/lib/nest/nest-rest-crypto');
  const { sha256Hex } = await import('../../../src/app/lib/nest/nest-byte-crypto');
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();

  const mat = {
    key: new Uint8Array(32).map((_, i) => i + 7),
    authToken: 'token-5200c',
    channelId: 'test',
    rest: await rc.nestRestKeys('5c'.repeat(32)),
  };
  doorPieceKey(mat.key);
  for (const origin of [N1, N2, N3]) await doorKnown(origin);
  const fileBytes = (n: number) => pattern(2048 + n * 17, n);
  const hashOf = new Map<string, string>();
  for (let n = 1; n <= 40; n++) hashOf.set(await sha256Hex(fileBytes(n)), `f${n}`);
  const fileName = (h: string) => hashOf.get(h) ?? h;

  let nests: Record<string, NestCfg> = {};
  let peers: Record<string, PeerCfg> = {};
  let noKeys = new Set<string>();
  let calls: string[] = [];

  // The held proof against a stand-in Nest (the daemon's v3 form, 6116co: signed with the door's key).
  const realFetch = globalThis.fetch;
  globalThis.fetch = sealedDoor(mat.authToken, async (url: string) => {
    const u = new URL(url);
    const cfg = nests[nameOfUrl(u.origin)] ?? {};
    const m = /^\/nest\/held\/([0-9a-f]{64})$/.exec(u.pathname);
    calls.push(`GET ${nameOfUrl(u.origin)} ${m ? 'held' : u.pathname}`);
    if (!m) return new Response('', { status: 404 });
    const nonce = u.searchParams.get('n') ?? '';
    const proof = await heldV3Proof(u.origin, m[1], CT, nonce);
    return Response.json(cfg.proves ? { ok: true, held: true, proof } : { ok: true, held: false });
  }) as typeof fetch;

  // The transport's pieces outside the queue stand in.
  t.ownDeviceId = 'me';
  t.stopped = false;
  t.ensureMaterial = async () => mat;
  t.matFor = async (url: string) => (noKeys.has(nameOfUrl(url)) ? null : mat);
  t.ctOf = async () => { calls.push('ctOf'); return CT; };
  t.fetchNestSettings = async (url: string) => { calls.push(`bind ${nameOfUrl(url)}`); return null; };
  t.mesh = { isReachable: (id: string) => peers[id]?.reachable === true };
  t.sendToPeer = async (peerId: string, hash: string, area: string, input: { name: string }) => {
    calls.push(`send ${peerId} ${fileName(hash)} ${area} ${input.name}`);
    return peers[peerId]?.sent === true;
  };
  t.uploadToNestDevice = async (url: string, item: { hash: string }) => {
    const kind = nests[nameOfUrl(url)]?.upload ?? 'interrupted';
    calls.push(`upload ${nameOfUrl(url)} ${fileName(item.hash)}`);
    const outcome = kind === 'ok' ? { kind: 'ok', ctHash: CT } : kind === 'noct' ? { kind: 'ok' }
      : kind === 'full' ? { kind: 'full', usedBytes: 10, limitBytes: 10 } : { kind };
    Q.noteNestUploadOutcome(item.hash, url, outcome as never);
    return outcome;
  };

  const setWorld = (a: Record<string, unknown>) => {
    nests = (val(a.nests) as Record<string, NestCfg> | undefined) ?? {};
    peers = (val(a.peers) as Record<string, PeerCfg> | undefined) ?? {};
    noKeys = new Set((val(a.noKeys) as string[] | undefined) ?? []);
    const roster = (val(a.roster) as string[] | undefined) ?? [];
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me' }));
    localStorage.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries(['me', ...roster].map((id) => [id, { deviceId: id }]))));
    const mode = val(a.mode) as string | undefined;
    if (mode) {
      localStorage.setItem('aregoland_nest_placements', JSON.stringify({
        me: { deviceId: 'me', placements: { documents: mode, photos: mode }, updatedAt: '2026-10-04T00:00:00Z' },
      }));
    }
    if (a.endpoints !== undefined) T.setEndpoints(val(a.endpoints) as never);
    if (a.consent !== undefined) localStorage.setItem('aregoland.media.reduce.consent.v1.me', '1');
    else localStorage.removeItem('aregoland.media.reduce.consent.v1.me');
    const cellular = val(a.cellular) === true;
    Object.defineProperty(navigator, 'connection', { value: cellular ? { type: 'cellular' } : { type: 'wifi' }, configurable: true });
    if (val(a.cellularAllowed) === true) localStorage.setItem('aregoland_auto_upload_cellular', 'true');
    else localStorage.removeItem('aregoland_auto_upload_cellular');
    auth.resetNestReachability();
    doorReseed();
    calls = [];
  };

  const queueShown = () => Q.loadNestQueue().map((i) => ({
    file: fileName(i.hash), area: i.area, auto: i.auto, drop: i.drop,
    targets: Object.fromEntries(Object.entries(i.targets).map(([u, s]) => [nameOfUrl(u), s])),
  }));
  // What lies here of the files `from`..40 (the store outlives a scenario).
  const localShown = async (from: number, to = 40) => {
    const out: Record<string, string> = {};
    for (const [h, n] of hashOf) {
      const k = Number(n.slice(1));
      if (k < from || k > to) continue;
      const held = await store.hasNestByteObject(h);
      const prev = !!(await previews.getNestPreview(h).catch(() => null));
      if (held || prev) out[n] = held ? 'file' : 'preview';
    }
    return out;
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'targets': {
        const devices = val(a.devices) as string[];
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me' }));
        localStorage.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries(devices.map((id) => [id, { deviceId: id }]))));
        T.setEndpoints(val(a.endpoints) as never);
        const targets = val(a.targets) as string[];
        const { getNestKnownDeviceIds } = await import('../../../src/app/lib/nest/nest-placement-sync');
        return {
          ret: text({
            known: getNestKnownDeviceIds(),
            candidates: t.knownHolderCandidates(),
            nest: (t.nestTargetsFor(targets) as string[]).map(nameOfUrl),
            queue: (t.queueTargetsFor(targets) as string[]).map(nameOfUrl),
          }),
        };
      }
      case 'offer': {
        setWorld(a);
        const n = val(a.file) as number;
        const mime = (val(a.mime) as string | undefined) ?? 'application/pdf';
        const area = (val(a.area) as string | undefined) ?? 'documents';
        const blob = new Blob([fileBytes(n)], { type: mime });
        if (val(a.had) === true) {
          await store.putNestByteObject({ hash: await sha256Hex(fileBytes(n)), area: area as never, name: `had${n}`, mime, sizeBytes: blob.size, blob, storedAt: new Date(T0).toISOString() });
        }
        const r = await T.offerObject({ name: `f${n}.pdf`, mime, blob, area: area as never }, a.auto !== undefined ? { auto: true } : {});
        return { ret: text({ result: { ...r, hash: fileName(r.hash) }, calls, queue: queueShown(), local: await localShown(n, n) }) };
      }
      case 'drain': {
        setWorld(a);
        for (const n of (val(a.gone) as number[] | undefined) ?? []) await store.deleteNestByteObject(await sha256Hex(fileBytes(n)));
        T.kickQueue();
        while (t.draining) await t.draining;
        return { ret: text({ calls, queue: queueShown(), local: await localShown(31) }) };
      }
      case 'evict': {
        const rows = val(a.rows) as Array<[string, number]>;
        t.incoming = new Map(rows.map(([id, age]) => [id, { touched: Date.now() - age }]));
        t.evictStaleIncoming();
        return { ret: text([...(t.incoming as Map<string, unknown>).keys()]) };
      }
      default: throw new Error(`nest-byte-queue vectors: no op ${st.op}`);
    }
  };
  const close = () => {
    globalThis.fetch = realFetch;
    t.stopped = true;
  };
  return { run, close };
}

export async function build() {
  return withRig('nest-byte-queue-5200c', [], async (rig) => {
    const { run, close } = await rigOps();
    let played;
    try { played = await play(rig, SCENARIOS, () => false, run); } finally { close(); }
    return {
      note: "Card 10 Nest byte queue (5200c): holder candidates and queue targets, files offered under every placement (Nests that hold, refuse, are full or prove nothing, own devices in and out of reach, mobile data, the preview consent, a file that lay here before), the queue drained later, stale or surplus incoming transfers cleared — with what was sent where, the queue after and what lies here.",
      sources: ['src/app/lib/nest/nest-byte-transport.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-byte-queue', [
    ['no file reached a Nest', (s) => s.op === 'offer' && typeof s.ret === 'string' && s.ret.includes('"confirmed":1')],
    ['no drained file left this device', (s) => s.op === 'drain' && typeof s.ret === 'string' && s.ret.includes('"upload n1 f35"') && !s.ret.includes('"f35":"file"')],
    ['no transfer was cleared', (s) => s.op === 'evict' && typeof s.ret === 'string' && !s.ret.includes('"r0"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
