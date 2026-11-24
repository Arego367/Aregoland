/**
 * House cloud index sync vectors (N2, 5201c, card 10 10.53): what the web
 * app's `space-cloud-index-sync.ts` does AROUND the index it keeps on the core
 * (`house-index.json` holds the index itself):
 *
 *   * who gets an index push — the members' devices and the founder, never
 *     this device nor `aregoland` — and who counts as a member on receive
 *     (a further device of a member, the founder outside the roster, a padded
 *     id, a stranger, an unknown house);
 *   * the sends held for want of a line (3764v): which answers hold one
 *     (no line, a server error, no seal) and which do not (a refusal), one
 *     per recipient and record (a removal replaces a held write, an older
 *     send does not replace a newer), requests not held, the cap of 500
 *     (the oldest goes), the six-hour lifetime, a recipient who left, a
 *     flush that fails again;
 *   * the backfill of the own records (the kinds with an author, 25 a
 *     portion, 500 a run) and the healing of own open delete requests made
 *     under the page's id (3835ed);
 *   * a folder deletion refused while its subtree holds a file here (4896k):
 *     a file deep below, a newer folder, an empty folder, a device that may
 *     not write there, the snapshot handed to the deleter;
 *   * the writes put back until their folder is known (one per record, the
 *     newer wins, the cap of 500, ten minutes, eight rounds) and the order
 *     of a snapshot's kinds.
 *
 * Every send goes out through the real `sendSpaceSync` with a stand-in seal
 * (`house-traffic-seal.ts`) and a stand-in server that answers per target.
 * Since 5201c the rules are the core's (part `houseIndex`); the committed
 * file is the web app's behaviour from before (`core/tests/vectors_house_index_sync.rs`).
 */
import { register } from 'node:module';
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const SPACE = 'sp-sync-1';
const ROSTER = 'sp-sync-roster';
const KEEP = 'sp-sync-keep';
const HEAL = 'sp-sync-heal';
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60 * 1000;
const H = 60 * MIN;
const DAY = 24 * H;

let hooked = false;
function hookSeal() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./house-traffic-seal.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)space-sync-crypto(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

type Answer = 200 | 403 | 499 | 500 | 503 | 'net' | 'noseal';

export async function build() {
  hookSeal();
  const env = installEnv('house-index-sync-5201');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const realFetch = g.fetch;
  const realWarn = console.warn;
  const realInfo = console.info;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  console.warn = () => undefined;
  console.info = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
    const ls = globalThis.localStorage;
    const keys = {
      me: { device: p256FromScalar(pattern(32, 90)), account: p256FromScalar(pattern(32, 91)) },
      f: { device: p256FromScalar(pattern(32, 92)), account: p256FromScalar(pattern(32, 93)) },
      g: { device: p256FromScalar(pattern(32, 94)), account: p256FromScalar(pattern(32, 95)) },
    };
    type Who = keyof typeof keys;
    const ids = {
      me: await deriveDeviceIdFromJwk(keys.me.device.publicJwk),
      f: await deriveDeviceIdFromJwk(keys.f.device.publicJwk),
      g: await deriveDeviceIdFromJwk(keys.g.device.publicJwk),
    };
    const ME = ids.me; const F = ids.f; const G = ids.g;
    const H1 = 'dev-h-net'; const N1 = 'dev-n-noseal'; const R1 = 'dev-r-refuses'; const E1 = 'dev-e-500'; const L1 = 'dev-l-499';
    const G2 = 'dev-g-second'; const Z = 'dev-z-founder-only';
    /** Sign as `who` from now on (its identity and account key). */
    const be = (who: Who, account = true) => {
      const p = keys[who];
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ids[who], publicKeyJwk: p.device.publicJwk, privateKeyJwk: p.device.privateJwk, keyType: 'jwk' }));
      if (account) ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.account.publicJwk, privateKeyJwk: p.account.privateJwk, createdAt: iso(FIXED_NOW - DAY) }));
      else ls.removeItem('aregoland_account_key');
      ls.removeItem('aregoland_account_key_cert');
    };
    const houses: Array<Record<string, unknown>> = [
      { id: SPACE, name: 'Haus', founderId: F, members: [
        { deviceId: F, role: 'founder' }, { deviceId: ME, role: 'member' }, { deviceId: G, role: 'admin', memberDevices: { devices: [{ deviceId: G2 }] } },
        { deviceId: H1, role: 'member' }, { deviceId: N1, role: 'member' }, { deviceId: R1, role: 'member' }, { deviceId: E1, role: 'member' }, { deviceId: L1, role: 'member' },
      ] },
      { id: ROSTER, name: 'Liste', founderId: Z, members: [
        { deviceId: F, role: 'admin' }, { deviceId: ME, role: 'member' }, { role: 'member', name: 'ohne Gerät' }, { deviceId: '', role: 'member' },
        { deviceId: 'aregoland', role: 'member' }, { deviceId: F, role: 'member' }, { deviceId: G, role: 'guest' },
      ] },
      { id: KEEP, name: 'Behalten', founderId: ME, members: [{ deviceId: ME, role: 'founder' }, { deviceId: F, role: 'admin' }, { deviceId: G, role: 'guest' }] },
      { id: HEAL, name: 'Profil', founderId: F, members: [{ deviceId: F, role: 'founder' }, { deviceId: 'dev-profile-me', role: 'member' }, { deviceId: G, role: 'member' }] },
    ];
    const putHouses = () => ls.setItem('aregoland_spaces', JSON.stringify(houses));
    putHouses();
    be('me');

    // The stand-in server and seal: what went out, to whom, answered how.
    const answers = new Map<string, Answer>();
    const answerOf = (to: string): Answer => answers.get(to) ?? 200;
    let sends: unknown[][] = [];
    g.__houseTrafficSeal = (_my: string, to: string, p: Record<string, unknown>) => {
      const a = answerOf(to);
      const rec = (p.record ?? {}) as { id?: unknown; updatedAt?: unknown };
      const counts = p.op === 'snapshot'
        ? Object.fromEntries(Object.entries((p.records ?? {}) as Record<string, unknown[]>).map(([k, v]) => [k, (v as Array<{ id?: string }>).map((x) => x?.id ?? null)]))
        : undefined;
      // [to, op, kind, id, ts, answer] — and a snapshot's record ids per kind.
      sends.push([to, p.op, p.record_kind ?? null, p.op === 'remove' ? p.record_id ?? null : rec.id ?? null, p.ts ?? null, a, ...(counts ? [counts] : [])]);
      return a === 'noseal' ? null : { sealed: to };
    };
    g.fetch = async (_url: string, init?: { body?: string }) => {
      let to = '';
      try { to = String(JSON.parse(String(init?.body ?? '{}')).target_user_id ?? ''); } catch { /* none */ }
      const a = answerOf(to);
      if (a === 'net') throw new TypeError('fetch failed');
      const status = typeof a === 'number' ? a : 200;
      return { ok: status < 300, status, headers: { get: () => null }, json: async () => ({}), text: async () => '{}' } as unknown as Response;
    };
    const api = await import('../../../src/app/lib/spaces-api');
    // What `sendSpaceSync` gives back for each answer (the held-send rule reads it).
    const results: Record<string, unknown> = {};
    for (const a of [200, 403, 499, 500, 503, 'net', 'noseal'] as Answer[]) {
      answers.set('dev-probe', a);
      results[String(a)] = await api.sendSpaceSync('dev-probe', { kind: 'probe', space_id: SPACE } as never);
    }
    answers.delete('dev-probe');
    sends = [];

    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const w = await import('../../../src/app/lib/space-cloud-index-write-signature');
    const d = await import('../../../src/app/lib/space-cloud-index-delete-signature');
    const keysStore = await import('../../../src/app/lib/identities/keys');
    const registry = await import('../../../src/app/lib/identities/registry');
    const r = idx.spaceIndexRules;
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const settle = (ms = 20) => new Promise((res) => setTimeout(res, ms));
    const allHeld = () => Object.fromEntries([F, G, G2, H1, N1, R1, E1, L1, Z].map((x) => [x, idx.heldSendCount(x)]));
    /** The index of a house as id@stamp per kind. */
    const view = (space: string) => Object.fromEntries((['folder', 'file', 'fileDeleteRequest'] as const).map((k) =>
      [k, r.read(k, space).map((x) => `${x.id}@${x.updatedAt}${'requestedByDeviceId' in x ? `:${(x as { requestedByDeviceId: string }).requestedByDeviceId}` : ''}`)]));
    const steps: Array<Record<string, unknown>> = [];
    const RAW = ['aregoland_space_index_folders', 'aregoland_space_index_files', 'aregoland_space_index_delete_requests', 'aregoland_sync_tombstones'];
    const raw = () => Object.fromEntries(RAW.map((k) => [k, ls.getItem(k)]));
    /** `kind`: what the step does — send (the own writes and requests), flush, receive, backfill, read. */
    const step = async (name: string, space: string, f: () => unknown, wait = 20, kind = 'send', extra: Record<string, unknown> = {}) => {
      sends = [];
      const before = extra.full ? raw() : undefined;
      let ret: unknown;
      try { ret = await f(); } catch (e) { ret = { throws: String(e) }; }
      await settle(wait);
      const { full: _full, ...rest } = extra;
      steps.push({ name, kind, now: clock, space, ...rest, ...(before ? { before } : {}), ret: J(ret), sends, held: allHeld(), total: idx.heldSendCount(), index: view(space) });
    };
    type Rec = Record<string, unknown>;
    /** What the core reads of an incoming message's records: kind, id, folder, parent, stamp. */
    const brief = (m: Rec) => {
      const one = (kind: string, x: unknown) => (x && typeof x === 'object'
        ? [kind, (x as Rec).id ?? null, (x as Rec).folderId ?? null, (x as Rec).parentFolderId ?? null, (x as Rec).updatedAt ?? null, (x as Rec).spaceId ?? null] : [kind, null]);
      if (m.op === 'snapshot') return Object.entries((m.records ?? {}) as Record<string, unknown[]>).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => one(k, x)) : []));
      if (m.op === 'add' || m.op === 'update') return [one(String(m.record_kind), m.record)];
      return [];
    };
    const msg = (op: string, extra: Record<string, unknown>, space = SPACE) => ({ kind: 'space-cloud-index', op, space_id: space, ts: iso(clock), ...extra });
    const receive = (name: string, m: Rec, sender: string, space = SPACE, wait = 20, full = false) =>
      step(name, space, () => idx.applyIncomingSpaceCloudIndex(m as never, { spaceId: space, senderDeviceId: sender }), wait, 'receive', {
        sender, op: m.op, messageSpace: m.space_id, records: brief(m), ...(m.op === 'remove' ? { deletion: J(m.deletion) } : {}), full });
    const folder = (id: string, space: string, extra: Record<string, unknown> = {}) => ({
      spaceId: space, id, parentFolderId: null, name: `Ordner ${id}`, createdByDeviceId: F, createdAt: iso(FIXED_NOW - 3 * DAY), updatedAt: iso(FIXED_NOW - 2 * DAY), ...extra,
    });
    const file = (id: string, space: string, folderId: string, extra: Record<string, unknown> = {}) => ({
      spaceId: space, id, folderId, name: `Datei ${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 10, storageProvider: 's3', storageKey: `k/${id}`,
      createdByDeviceId: F, createdAt: iso(FIXED_NOW - 3 * DAY), mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null,
      recipientUserFileId: null, recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null, updatedAt: iso(FIXED_NOW - 2 * DAY), ...extra,
    });
    const signed = async (who: Who, kind: string, rec: Record<string, unknown>) => {
      be(who);
      let out = { ...rec };
      const c = await w.createSpaceIndexCreateProof({ kind: kind as never, record: out as never });
      if (c) out = { ...out, createProof: c };
      const p = await w.createSpaceIndexWriteProof({ kind: kind as never, record: out as never });
      be('me');
      return p ? { ...out, writeProof: p } : out;
    };
    const deletion = async (who: Who, space: string, kind: string, id: string, at: number) => {
      be(who);
      const p = await d.createSpaceIndexDeleteProof({ spaceId: space, kind: kind as never, recordId: id, roomId: null, deletedAt: iso(at) });
      be('me');
      return p;
    };

    // ── A. recipients and members ──
    be('me', false);
    await step('a request to the house', SPACE, () => idx.requestSpaceCloudIndex(SPACE));
    await step('a request to a house with a bent roster', ROSTER, () => idx.requestSpaceCloudIndex(ROSTER));
    await step('a request to an unknown house', 'sp-unknown', () => idx.requestSpaceCloudIndex('sp-unknown'));
    const memberCases: Array<[string, string, string]> = [
      ['a request from a member', SPACE, G], ['a request from a member\'s further device', SPACE, G2],
      ['a request from the founder outside the roster', ROSTER, Z], ['a request from a padded id', SPACE, ` ${G} `],
      ['a request from a stranger', SPACE, 'dev-stranger'], ['a request from no one', SPACE, ''],
      ['a request from aregoland', ROSTER, 'aregoland'], ['a request from myself', SPACE, ME],
      ['a request in an unknown house', 'sp-unknown', F],
    ];
    for (const [name, space, sender] of memberCases) await receive(name, msg('request', { requester_id: 'dev-x' }, space), sender, space);
    await receive('a request whose message names another house', msg('request', { requester_id: 'dev-x' }, ROSTER), F, SPACE);

    // ── B. held sends ──
    for (const [who, a] of [[G, 503], [G2, 200], [H1, 'net'], [N1, 'noseal'], [R1, 403], [E1, 500], [L1, 499]] as Array<[string, Answer]>) answers.set(who, a);
    answers.set(F, 200);
    const t0 = clock;
    await step('remove a folder: who holds what', SPACE, () => idx.removeAndBroadcastSpaceRecord('folder', SPACE, 'fo-held-1'));
    await step('a request is not held', SPACE, () => idx.requestSpaceCloudIndex(SPACE));
    clock = t0 + MIN;
    await step('write a folder (unsigned): held per recipient and record', SPACE, () => idx.saveAndBroadcastSpaceRecord('folder', folder('fo-held-2', SPACE, { updatedAt: undefined }) as never, 'add'));
    clock = t0 + 2 * MIN;
    await step('remove the same folder: the removal replaces the held write', SPACE, () => idx.removeAndBroadcastSpaceRecord('folder', SPACE, 'fo-held-2'));
    clock = t0 + 30 * 1000;
    await step('an older removal of the same: the newer stays held', SPACE, () => idx.removeAndBroadcastSpaceRecord('folder', SPACE, 'fo-held-2'));
    clock = t0 + 3 * MIN;
    answers.set(G, 200);
    await step('the line is back for one: flushed', SPACE, () => idx.flushHeldSends(), 20, 'flush');
    await step('nothing held for it any more: a flush sends nothing to it', SPACE, () => idx.flushHeldSends(), 20, 'flush');
    // The recipient who left the house.
    const hHouse = houses[0].members as Array<Record<string, unknown>>;
    houses[0].members = hHouse.filter((m) => m.deviceId !== H1);
    putHouses();
    await step('a recipient left the house: dropped at the flush', SPACE, () => idx.flushHeldSends(), 20, 'flush');
    houses[0].members = hHouse;
    putHouses();
    // The lifetime: six hours from when it was held.
    await step('held again at the same time', SPACE, () => idx.removeAndBroadcastSpaceRecord('fileTag', SPACE, 'tag-life'));
    const lifeStart = clock;
    clock = lifeStart + 6 * H;
    await step('six hours on: sent again (still failing)', SPACE, () => idx.flushHeldSends(), 20, 'flush');
    clock = lifeStart + 6 * H + 1;
    await step('six hours and a millisecond: the old ones dropped', SPACE, () => idx.flushHeldSends(), 20, 'flush');
    // The cap: at most 500 held, the oldest goes.
    clock = lifeStart + 7 * H;
    for (const a of [G2, F, R1, E1, L1, N1]) answers.set(a, 200);
    await step('501 removals to a dead line: 500 held', SPACE, async () => {
      for (let i = 0; i < 501; i++) await idx.removeAndBroadcastSpaceRecord('fileTag', SPACE, `cap-${String(i).padStart(3, '0')}`);
    }, 50);
    answers.set(H1, 200);
    await step('the line is back: the 500 go, the first one not', SPACE, () => idx.flushHeldSends(), 20, 'flush');
    answers.clear();
    await step('nothing held', SPACE, () => idx.flushHeldSends(), 20, 'flush');

    // ── C. backfill and healing ──
    clock = FIXED_NOW + DAY;
    be('me');
    for (let i = 0; i < 30; i++) r.save('folder', folder(`fo-own-${String(i).padStart(2, '0')}`, SPACE, { createdByDeviceId: ME }) as never);
    r.save('file', file('f-own', SPACE, 'fo-own-00', { createdByDeviceId: ME }) as never);
    r.save('fileTag', { spaceId: SPACE, id: 'f-own:rot', fileId: 'f-own', tag: 'rot', updatedAt: iso(FIXED_NOW - DAY) } as never);
    r.save('settings', { spaceId: SPACE, id: SPACE, defaultRetentionMode: 'all', defaultRetentionValue: null, updatedAt: iso(FIXED_NOW - DAY) } as never);
    r.save('download', { spaceId: SPACE, id: 'dl-own', roomId: 'room-1', title: 't', description: '', version: '', fileName: 'a', mimeType: 'text/plain', sizeBytes: 1,
      contentHash: '00', storageProvider: 's3', storageKey: 'k/dl', access: 'open', entryKeyId: null, publicListed: false, createdByDeviceId: ME, createdAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - DAY) } as never);
    r.save('folder', folder('fo-theirs', SPACE) as never);
    const signedOf = (space: string) => (['folder', 'file', 'fileVersion', 'fileTag', 'settings', 'fileDeleteRequest', 'download'] as const)
      .map((k) => [k, r.read(k, space).filter((x) => x.writeProof).length]);
    await step('backfill: the kinds with an author, mine only', SPACE, () => idx.backfillOwnWriteProofs(SPACE), 20, 'backfill');
    steps[steps.length - 1].signed = signedOf(SPACE);
    for (let i = 0; i < 520; i++) r.save('folder', folder(`fo-many-${String(i).padStart(3, '0')}`, SPACE, { createdByDeviceId: ME }) as never);
    await step('backfill 520 more: 500 a run', SPACE, () => idx.backfillOwnWriteProofs(SPACE), 20, 'backfill');
    steps[steps.length - 1].signed = signedOf(SPACE);
    steps[steps.length - 1].index = null;
    await step('backfill again: the rest', SPACE, () => idx.backfillOwnWriteProofs(SPACE), 20, 'backfill');
    steps[steps.length - 1].signed = signedOf(SPACE);
    steps[steps.length - 1].index = null;
    for (let i = 0; i < 520; i++) r.remove('folder', SPACE, `fo-many-${String(i).padStart(3, '0')}`, FIXED_NOW);
    for (let i = 0; i < 30; i++) r.remove('folder', SPACE, `fo-own-${String(i).padStart(2, '0')}`, FIXED_NOW);
    // Healing: this house knows me under a profile's id.
    const PROFILE = 'dev-profile-me';
    keysStore.writeIdentityKeys({ identityId: 'profile-5201', deviceId: PROFILE, publicKeyJwk: keys.me.device.publicJwk, privateKeyJwk: keys.me.device.privateJwk,
      eudiHash: 'eudi-5201', profileRoot: PROFILE, accountSecret: null } as never);
    registry.putIdentity({ id: 'profile-5201', deviceIds: [PROFILE], alId: null, nickname: 'P', avatar: null, createdAt: iso(FIXED_NOW - DAY), hidden: false } as never);
    registry.bindIdentity('profile-5201', 'haus', HEAL);
    const req = (id: string, by: string, status: string, space = HEAL) => ({ spaceId: space, id, spaceFileId: 'f-9', requestedByDeviceId: by, reason: '', status,
      decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - DAY) });
    r.save('fileDeleteRequest', req('dr-stuck', ME, 'pending') as never);
    r.save('fileDeleteRequest', req('dr-stuck-2', ME, 'pending') as never);
    r.save('fileDeleteRequest', req('dr-decided', ME, 'rejected') as never);
    r.save('fileDeleteRequest', req('dr-theirs', F, 'pending') as never);
    r.save('fileDeleteRequest', req('dr-ahead', ME, 'pending', HEAL) as never);
    r.save('fileDeleteRequest', { ...req('dr-ahead', ME, 'pending'), updatedAt: iso(clock + 2 * MIN) } as never);
    await step('heal: my open requests under the page\'s id', HEAL, () => idx.backfillOwnWriteProofs(HEAL), 20, 'backfill', { full: true });
    await step('heal again: nothing left', HEAL, () => idx.backfillOwnWriteProofs(HEAL), 20, 'backfill', { full: true });
    r.save('fileDeleteRequest', req('dr-free', ME, 'pending', SPACE) as never);
    await step('an unbound house: nothing to heal', SPACE, () => idx.backfillOwnWriteProofs(SPACE), 20, 'backfill');

    // ── D. a folder deletion while its subtree holds files (4896k) ──
    clock = FIXED_NOW + 2 * DAY;
    const old = iso(clock - DAY);
    for (const [id, parent] of [['fo-top', null], ['fo-mid', 'fo-top'], ['fo-deep', 'fo-mid'], ['fo-empty', null], ['fo-new', null], ['fo-g', null], ['fo-self', null]] as Array<[string, string | null]>) {
      r.save('folder', folder(id, KEEP, { parentFolderId: parent, updatedAt: old }) as never);
    }
    r.save('file', file('f-deep', KEEP, 'fo-deep', { updatedAt: old }) as never);
    r.save('file', file('f-new', KEEP, 'fo-new', { updatedAt: old }) as never);
    r.save('file', file('f-g', KEEP, 'fo-g', { updatedAt: old }) as never);
    r.save('file', file('f-self', KEEP, 'fo-self', { updatedAt: old }) as never);
    r.save('file', file('f-other-house', SPACE, 'fo-empty', { updatedAt: old }) as never);
    r.save('folder', folder('fo-new', KEEP, { updatedAt: iso(clock - 10 * MIN) }) as never);
    const del = async (name: string, who: Who, id: string, at: number, sender = ids[who], wait = 2_200) => {
      const p = await deletion(who, KEEP, 'folder', id, at);
      await receive(name, msg('remove', { record_kind: 'folder', record_id: id, deletion: p }, KEEP), sender, KEEP, wait, true);
    };
    await del('the top folder, a file deep below: kept, renewed, the deleter gets the snapshot', 'f', 'fo-top', clock - MIN);
    await del('the same old deletion again: nothing', 'f', 'fo-top', clock - MIN, F, 100);
    await del('a folder newer than the deletion: not this rule', 'f', 'fo-new', clock - 20 * MIN, F, 100);
    await del('an empty folder (a file of another house in it): taken', 'f', 'fo-empty', clock - MIN, F, 100);
    await del('my own deletion holding a file: kept, no snapshot to me', 'me', 'fo-self', clock - MIN, ME, 2_200);
    // A device that may not write there: the guest keeps the folder for itself.
    houses[2].members = [{ deviceId: F, role: 'founder' }, { deviceId: ME, role: 'guest' }, { deviceId: G, role: 'admin' }];
    houses[2].founderId = F;
    putHouses();
    await del('a guest here: kept, not renewed', 'f', 'fo-g', clock - MIN, F, 100);

    // ── E. writes put back until their folder is known ──
    clock = FIXED_NOW + 3 * DAY;
    const lateAt = (m: number) => iso(clock - H + m);
    const fLate = await signed('g', 'file', file('f-late', SPACE, 'fo-late', { updatedAt: lateAt(0) }));
    await receive('a file before its folder: put back', msg('add', { record_kind: 'file', record: fLate }), G);
    const fLateOld = await signed('g', 'file', file('f-late', SPACE, 'fo-late', { name: 'älter', updatedAt: lateAt(-5) }));
    await receive('an older copy of it: the held one stays', msg('update', { record_kind: 'file', record: fLateOld }), G);
    const fLateSame = await signed('g', 'file', file('f-late', SPACE, 'fo-late', { name: 'gleich alt', updatedAt: lateAt(0) }));
    await receive('a copy at the same stamp: the held one stays', msg('update', { record_kind: 'file', record: fLateSame }), G);
    const fLateNew = await signed('g', 'file', file('f-late', SPACE, 'fo-late', { name: 'neuer', updatedAt: lateAt(5) }));
    await receive('a newer copy: it replaces the held one', msg('update', { record_kind: 'file', record: fLateNew }), G);
    const foLate = await signed('g', 'folder', folder('fo-late', SPACE, { updatedAt: lateAt(10) }));
    await receive('its folder: the newer copy is taken', msg('add', { record_kind: 'folder', record: foLate }), G);
    steps[steps.length - 1].names = r.read('file', SPACE).filter((x) => x.id === 'f-late').map((x) => (x as { name: string }).name);
    // Ten minutes.
    const fStale = await signed('g', 'file', file('f-stale', SPACE, 'fo-stale', { updatedAt: lateAt(20) }));
    await receive('a file put back', msg('add', { record_kind: 'file', record: fStale }), G);
    const foStale = await signed('g', 'folder', folder('fo-stale', SPACE, { updatedAt: lateAt(21) }));
    const fEdge = await signed('g', 'file', file('f-edge', SPACE, 'fo-edge', { updatedAt: lateAt(22) }));
    const foEdge = await signed('g', 'folder', folder('fo-edge', SPACE, { updatedAt: lateAt(23) }));
    const staleStart = clock;
    clock = staleStart + 10 * MIN + 1;
    await receive('its folder ten minutes and a millisecond later: the file is gone', msg('add', { record_kind: 'folder', record: foStale }), G);
    await receive('another file put back', msg('add', { record_kind: 'file', record: fEdge }), G);
    clock += 10 * MIN;
    await receive('its folder exactly ten minutes later: taken', msg('add', { record_kind: 'folder', record: foEdge }), G);
    // Eight rounds: a chain of ten folders, the deepest first.
    clock = FIXED_NOW + 4 * DAY;
    const chain: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 10; i++) chain.push(await signed('g', 'folder', folder(`fo-chain-${i}`, SPACE, { parentFolderId: i === 0 ? null : `fo-chain-${i - 1}`, updatedAt: iso(clock - H + i) })));
    for (let i = 9; i >= 1; i--) await receive(`chain folder ${i} before its parent`, msg('add', { record_kind: 'folder', record: chain[i] }), G);
    await receive('the chain\'s top: eight rounds take eight', msg('add', { record_kind: 'folder', record: chain[0] }), G);
    await receive('the next message: the rest taken', msg('add', { record_kind: 'fileTag', record: null }), G);
    // A snapshot's kinds in pot order: its files after its folders.
    const foSnap = await signed('g', 'folder', folder('fo-snap', SPACE, { updatedAt: iso(clock - H) }));
    const fSnap = await signed('g', 'file', file('f-snap', SPACE, 'fo-snap', { updatedAt: iso(clock - H) }));
    const tSnap = await signed('g', 'fileTag', { spaceId: SPACE, id: 'f-snap:blau', fileId: 'f-snap', tag: 'blau', updatedAt: iso(clock - H) });
    await receive('a snapshot naming files before folders', msg('snapshot', { records: { fileTag: [tSnap], file: [fSnap], folder: [foSnap] }, tombstones: {}, deletions: [] }), G);
    // The cap: at most 500 put back, the oldest goes.
    clock = FIXED_NOW + 5 * DAY;
    const capFiles: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 501; i++) capFiles.push(await signed('g', 'file', file(`f-cap-${String(i).padStart(3, '0')}`, SPACE, 'fo-cap', { updatedAt: iso(clock - H + i) })));
    await receive('501 files of an unknown folder: put back', msg('snapshot', { records: { file: capFiles }, tombstones: {}, deletions: [] }), G);
    const foCap = await signed('g', 'folder', folder('fo-cap', SPACE, { updatedAt: iso(clock - H) }));
    await receive('their folder: 500 taken, the first not', msg('add', { record_kind: 'folder', record: foCap }), G);
    for (const s of steps.slice(-2)) {
      const files = (s.index as { file: string[] }).file.filter((x) => x.startsWith('f-cap-'));
      (s.index as Record<string, unknown>).file = { cap: files.length, first: files[0] ?? null, last: files[files.length - 1] ?? null };
    }

    return {
      about: 'what the house cloud index sync does around the index (5201c, card 10 10.53)',
      sources: ['src/app/lib/space-cloud-index-sync.ts'],
      note: '`sends` are the sealed messages in order with the stand-in server\'s answer to each; `held` the sends waiting for the line per recipient after the step; `index` the house\'s folders, files and delete requests as id@stamp. `results` is what `sendSpaceSync` gives back for each answer.',
      now: FIXED_NOW, me: ME, founder: F, member: G, memberSecond: G2, net: H1, noSeal: N1, refuses: R1, err500: E1, err499: L1, founderOnly: Z, profile: PROFILE,
      houses: { [SPACE]: houses[0], [ROSTER]: houses[1], [HEAL]: houses[3] }, results, steps,
    };
  } finally {
    g.fetch = realFetch;
    console.warn = realWarn;
    console.info = realInfo;
    win.dispatchEvent = realDispatch;
    delete g.__houseTrafficSeal;
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const st = (name: string) => doc.steps.find((s) => s.name === name);
  if (!(st('a request to the house')?.sends as unknown[] | undefined)?.length) bad.push('house-index-sync: a request went to no one');
  if ((st('a request from a stranger')?.sends as unknown[] | undefined)?.length) bad.push('house-index-sync: a stranger got a snapshot');
  if ((st('the line is back: the 500 go, the first one not')?.sends as unknown[] | undefined)?.length !== 500) bad.push('house-index-sync: the held cap is not 500');
  return bad;
}
