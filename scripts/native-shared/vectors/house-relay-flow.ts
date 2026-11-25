/**
 * House cloud relay flow vectors (N2, 5201d, card 10 10.56): what the web
 * app's `space-cloud-relay.ts` does around the relay rules
 * (`house-relay.json` holds the rules themselves):
 *
 *   * the dispatcher's gates — no sender, this device itself, a message that
 *     names another house than its envelope, a stranger, the open-transfer
 *     limits, a chunk or a go from someone who did not open the transfer,
 *     a cancel by another device;
 *   * the bridge side — an upload offer accepted, refused for want of a
 *     slot or of the right (the claimed folder and the real folders of the
 *     key), its chunks to the end, a full storage moving on to the next
 *     slot, a broken chunk; a download request (unknown key, the real
 *     folder, the right to see), its go and its stream;
 *   * the member side — the bridge pick (the first accept wins, a denial
 *     ends it, an "unsupported" waits, the losers get a cancel), the stream
 *     to the winner, answers only from the winner, a download put together
 *     from pieces out of order, a failed or cancelled transfer.
 *
 * Every send goes through the real `sendSpaceSync` with a stand-in seal
 * (`house-traffic-seal.ts`); the storage is a stand-in server. Since 5201d
 * the gates are the core's (part `houseRelay`); the committed file is the
 * web app's behaviour from before (`core/tests/vectors_house_relay_flow.rs`).
 */
import { register } from 'node:module';
import { installEnv, FIXED_NOW } from './env';

const S = 'sp-relay-1';
const OTHER = 'sp-relay-2';
const iso = (ms: number) => new Date(ms).toISOString();

let hooked = false;
function hookSeal() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./house-traffic-seal.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)space-sync-crypto(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

type Rec = Record<string, unknown>;

export async function build() {
  hookSeal();
  const env = installEnv('house-relay-flow-5201');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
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
    const relay = await import('../../../src/app/lib/space-cloud-relay');
    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const sec = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const ls = globalThis.localStorage;
    const ME = 'dev-bridge-me', B2 = 'dev-bridge-2', M = 'dev-member', G = 'dev-guest', X = 'dev-stranger';
    const be = (who: string) => ls.setItem('aregoland_identity', JSON.stringify({ deviceId: who }));
    be(ME);
    const houses = [
      { id: S, name: 'Haus', founderId: ME, members: [
        { deviceId: ME, role: 'founder', memberDevices: { devices: [{ deviceId: B2 }] } },
        { deviceId: M, role: 'admin' }, { deviceId: G, role: 'guest' },
      ] },
      { id: OTHER, name: 'Anderes', founderId: X, members: [{ deviceId: X, role: 'founder' }, { deviceId: M, role: 'member' }] },
    ];
    ls.setItem('aregoland_spaces', JSON.stringify(houses));

    // The stand-in seal records every relay frame; the stand-in server answers.
    let sends: unknown[][] = [];
    const brief = (p: Rec): Rec => {
      const out: Rec = {};
      for (const [k, v] of Object.entries(p)) {
        if (k === 'kind' || k === 'space_id') continue;
        out[k] = k === 'data' && typeof v === 'string' ? `${v.length}:${v.slice(0, 12)}` : v;
      }
      return out;
    };
    g.__houseTrafficSeal = (_my: string, to: string, p: Rec) => {
      sends.push([to, p.space_id ?? null, brief(p)]);
      return { sealed: to };
    };
    let storage: string[] = [];
    const objects = new Map<string, Uint8Array>();
    g.fetch = async (url: string, init?: { method?: string; body?: unknown }) => {
      const u = String(url);
      if (u.endsWith('/space-sync')) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '{}' } as unknown as Response;
      }
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = u.replace(/^[a-z]+:\/\/[^/]+/i, '').split('?')[0];
      storage.push(`${method} ${u.replace(/\?.*$/, '')}`);
      if (method === 'PUT' && path.startsWith('/full/')) {
        return { ok: false, status: 507, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
      }
      if (method === 'PUT') {
        const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
        objects.set(path, body);
        return { ok: true, status: 200, headers: new Headers({ etag: '"e"' }), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
      }
      const held = objects.get(path);
      if (!held) return { ok: false, status: 404, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
      return new Response(held, { status: 200, headers: { 'content-length': String(held.length) } });
    };

    // The house cloud: folders, files and this device's (the bridge's) slots.
    const ts = iso(FIXED_NOW - 3_600_000);
    const at = { createdAt: ts, updatedAt: ts };
    for (const [id, parent] of [['fo-top', null], ['fo-sub', 'fo-top'], ['fo-2', null], ['fo-none', null]] as const) {
      idx.internalSaveSpaceRecord('folder', { id, spaceId: S, parentFolderId: parent, name: id, createdByDeviceId: ME, ...at } as never);
    }
    const kTop = `space-cloud/${S}/fi-top`;
    const k2 = `space-cloud/${S}/fi-2`;
    const file = (id: string, folderId: string, storageKey: string) => idx.internalSaveSpaceRecord('file', {
      id, spaceId: S, folderId, name: id, mimeType: 'text/plain', sizeBytes: 3, storageProvider: 'custom-s3', storageKey, createdByDeviceId: ME, ...at,
    } as never);
    file('fi-top', 'fo-top', kTop);
    file('fi-2', 'fo-2', k2);
    const s3 = (bucket: string) => ({ endpoint: 'https://s3.example', bucket, region: 'eu-central-1', accessKey: 'AK', secretKey: 'SK' });
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 0, 'custom-s3', s3('full'));
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 1, 'custom-s3', s3('room'));
    sec.setSpaceFolderProviderSecret(S, 'fo-2', 0, 'custom-s3', s3('room'));
    sec.setSpaceFolderProviderSecret(S, 'fo-2', 1, 'onedrive', { token: 'x' });
    objects.set(`/room/${kTop}`, new Uint8Array([1, 2, 3]));
    objects.set(`/full/${kTop}`, new Uint8Array([4, 5, 6]));
    // The stores the slot and folder rules read (as they stood before the steps).
    const stores = Object.fromEntries(['aregoland_space_index_folders', 'aregoland_space_index_files', 'aregoland_space_cloud_folder_secrets', 'aregoland_spaces']
      .map((k) => [k, ls.getItem(k)]));

    const steps: Rec[] = [];
    const settle = (ms = 30) => new Promise((res) => setTimeout(res, ms));
    const step = async (name: string, f: () => unknown, extra: Rec = {}, wait = 40) => {
      sends = [];
      storage = [];
      let ret: unknown;
      try { ret = await f(); } catch (e) { ret = { throws: String(e instanceof Error ? e.message : e), kind: e instanceof Error ? e.name : typeof e }; }
      await settle(wait);
      steps.push({ name, ...extra, ret: ret === undefined ? null : JSON.stringify(ret), sends, storage });
    };
    const msg = (op: string, requestId: string, fields: Rec = {}, space = S) => ({ kind: 'space-cloud-relay', space_id: space, requestId, op, ...fields });
    /** A frame arriving at this device: `sender` is the Olm-authenticated device, `envSpace` the envelope's house. */
    const arrive = (name: string, m: Rec, sender: string, envSpace = S, wait = 40) =>
      step(name, () => relay.applyIncomingSpaceCloudRelay(m as never, { spaceId: envSpace, senderDeviceId: sender }), { side: 'bridge', me: ME, sender, envSpace, message: m }, wait);
    const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');

    // ── A. the gates before anything ──
    const offer = (key: string, folderId = 'fo-top', totalBytes = 3) => ({ folderId, storageKey: key, contentType: 'text/plain', totalBytes });
    const kNew = `space-cloud/${S}/fi-new`;
    await arrive('no sender', msg('upload-offer', 'r-a1', offer(kNew)), '');
    await arrive('this device itself', msg('upload-offer', 'r-a2', offer(kNew)), ME);
    await arrive('a padded sender is trimmed (a member)', msg('upload-offer', 'r-a3', offer(kNew)), ` ${M} `);
    await arrive('the message names another house', msg('upload-offer', 'r-a4', offer(kNew), OTHER), M);
    await arrive('a stranger offers', msg('upload-offer', 'r-a5', offer(kNew)), X);
    await arrive('a stranger asks to download', msg('download-request', 'r-a6', { folderId: 'fo-top', provider: 'custom-s3', storageKey: kTop, mimeType: 'text/plain', size: 3 }), X);
    await arrive('a stranger cancels', msg('cancel', 'r-a3'), X);
    await arrive('a stranger sends a chunk', msg('upload-chunk', 'r-a3', { seq: 0, data: b64([1, 2, 3]), last: true }), X);

    // ── B. the bridge: uploads ──
    await arrive('an offer into a folder without a slot here', msg('upload-offer', 'r-b1', offer(`space-cloud/${S}/fi-x`, 'fo-none')), M);
    await arrive('a guest offers', msg('upload-offer', 'r-b2', offer(`space-cloud/${S}/fi-g`)), G);
    await arrive('a member offers over another folder\'s file', msg('upload-offer', 'r-b3', offer(k2, 'fo-top')), M);
    await arrive('a chunk from someone else', msg('upload-chunk', 'r-a3', { seq: 0, data: b64([1, 2, 3]), last: true }), G);
    await arrive('a chunk naming another house', msg('upload-chunk', 'r-a3', { seq: 0, data: b64([1, 2, 3]), last: true }, OTHER), M, OTHER);
    await arrive('the member\'s chunk: the full storage, then the next slot', msg('upload-chunk', 'r-a3', { seq: 0, data: b64([7, 8, 9]), last: true }), M, S, 200);
    await arrive('a second offer', msg('upload-offer', 'r-b4', offer(`space-cloud/${S}/fi-4`, 'fo-top', 6)), M);
    await arrive('its first piece', msg('upload-chunk', 'r-b4', { seq: 0, data: b64([1, 2, 3]), last: false }), M);
    await arrive('a piece past the plan', msg('upload-chunk', 'r-b4', { seq: 5, data: b64([1]), last: false }), M);
    await arrive('an offer under a taken request id', msg('upload-offer', 'r-b5', offer(`space-cloud/${S}/fi-5`, 'fo-top', 4)), M);
    await arrive('a cancel by another device', msg('cancel', 'r-b5'), G);
    await arrive('a cancel by its requester', msg('cancel', 'r-b5'), M);
    await arrive('a chunk after the cancel', msg('upload-chunk', 'r-b5', { seq: 0, data: b64([1, 2, 3, 4]), last: true }), M);
    for (const id of ['r-c1', 'r-c2', 'r-c3']) await arrive(`open transfer ${id}`, msg('upload-offer', id, offer(`space-cloud/${S}/${id}`)), M);
    await arrive('a fourth open transfer of the same member', msg('upload-offer', 'r-c4', offer(`space-cloud/${S}/r-c4`)), M);
    for (const id of ['r-c1', 'r-c2', 'r-c3']) await arrive(`close ${id}`, msg('cancel', id), M);

    // ── C. the bridge: downloads ──
    const dlReq = (key: string, provider = 'custom-s3', size: number | undefined = 3) => ({ folderId: 'fo-2', provider, storageKey: key, mimeType: 'text/plain', size });
    await arrive('a download of an unknown key', msg('download-request', 'r-d1', dlReq(`space-cloud/${S}/nix`)), M);
    await arrive('a download with a provider this device cannot serve', msg('download-request', 'r-d2', dlReq(kTop, 'webdav')), M);
    await arrive('a guest asks to download (may see)', msg('download-request', 'r-d3', dlReq(kTop)), G);
    await arrive('the guest\'s cancel', msg('cancel', 'r-d3'), G);
    await arrive('a download: the real folder of the key', msg('download-request', 'r-d4', dlReq(kTop)), M);
    await arrive('its request again', msg('download-request', 'r-d4', dlReq(kTop)), M);
    await arrive('a go from someone else', msg('download-go', 'r-d4'), G);
    await arrive('the go: the bytes stream to the member', msg('download-go', 'r-d4'), M, S, 200);
    await arrive('a go after the stream', msg('download-go', 'r-d4'), M);

    // ── D. the member side ──
    be(M);
    const offerIdOf = (list: unknown[][]) => ((list.find((s) => (s[2] as Rec).op === 'upload-offer' || (s[2] as Rec).op === 'download-request')?.[2] as Rec | undefined)?.requestId as string) ?? '';
    const member = async (name: string, start: () => Promise<unknown>, answers: Array<[string, (rid: string) => Rec, number?]>) => {
      sends = [];
      storage = [];
      let ret: unknown = 'pending';
      const p = start().then(async (v) => { ret = v instanceof Blob ? { bytes: Array.from(new Uint8Array(await v.arrayBuffer())), type: v.type } : v; }, (e) => { ret = { throws: String(e instanceof Error ? e.message : e), kind: e instanceof Error ? e.name : typeof e }; });
      await settle(30);
      const rid = offerIdOf(sends);
      const fed: Rec[] = [];
      for (const [from, make, wait] of answers) {
        const m = make(rid);
        fed.push({ from, message: { ...m, requestId: m.requestId === rid ? '<rid>' : m.requestId } });
        await relay.applyIncomingSpaceCloudRelay(m as never, { spaceId: S, senderDeviceId: from });
        await settle(wait ?? 30);
      }
      await Promise.race([p, settle(200)]);
      steps.push({ name, side: 'member', me: M, fed, ret: JSON.stringify(ret), sends: sends.map((s) => [s[0], s[1], { ...(s[2] as Rec), requestId: (s[2] as Rec).requestId === rid ? '<rid>' : (s[2] as Rec).requestId }]) });
    };
    const blob = (bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: 'text/plain' });
    const up = (bytes: number[]) => () => relay.relayUploadViaBridge({ spaceId: S, folderId: 'fo-top', storageKey: `space-cloud/${S}/fi-m`, blob: blob(bytes), contentType: 'text/plain' });
    const down = () => relay.relayDownloadViaBridge({ spaceId: S, folderId: 'fo-top', provider: 'custom-s3', storageKey: kTop, mimeType: 'text/plain', size: 3 });
    const r = (op: string, fields: Rec = {}) => (rid: string) => msg(op, rid, fields);
    await member('upload: one bridge cannot, the other accepts and stores', up([5, 6, 7]), [
      [B2, r('reject', { reason: 'unsupported' })], [ME, r('accept')], [B2, r('accept')],
      [B2, r('upload-result', { ok: true, provider: 'x', storage_key: 'y' })],
      [ME, r('upload-result', { ok: true, provider: 'custom-s3', storage_key: `space-cloud/${S}/fi-m` })],
    ]);
    await member('upload: a denial ends the pick', up([1]), [[ME, r('reject', { reason: 'denied' })], [B2, r('accept')]]);
    await member('upload: an error answer and a cancel by the winner', up([1, 2]), [
      [ME, r('reject', { reason: 'error' })], [B2, r('accept')], [ME, r('cancel')], [B2, r('cancel')],
    ]);
    await member('upload: the winner reports a failure', up([1, 2]), [[ME, r('accept')], [ME, r('upload-result', { ok: false, error: 'size_mismatch' })]]);
    await member('download: pieces out of order, one from the loser', down, [
      [ME, r('accept')], [B2, r('accept')], [B2, r('download-chunk', { seq: 0, data: b64([9, 9]), last: false })],
      [ME, r('download-chunk', { seq: 1, data: b64([3]), last: true })], [ME, r('download-chunk', { seq: 0, data: b64([1, 2]), last: false })],
    ]);
    await member('download: a denial', down, [[B2, r('reject', { reason: 'denied' })]]);
    await member('download: the winner fails', down, [[B2, r('accept')], [B2, r('download-result', { ok: false, error: 'no_adapter' })]]);
    await member('download: an answer in another house is not this transfer', down, [
      [ME, r('accept')], [ME, (rid) => msg('download-chunk', rid, { seq: 0, data: b64([4]), last: true }, OTHER)], [ME, r('cancel')],
    ]);
    be(ME);

    return {
      about: 'what the house cloud relay does around its rules (5201d, card 10 10.56)',
      sources: ['src/app/lib/space-cloud-relay.ts'],
      note: '`sends` are the sealed relay frames in order as [to, house, frame] (`data` as its length and first characters); `storage` the stand-in storage requests; member steps name the answers fed in (`<rid>` = the request id the member drew).',
      now: FIXED_NOW, space: S, otherSpace: OTHER, bridge: ME, bridgeSecond: B2, member: M, guest: G, stranger: X, houses, stores, steps,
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
  const st = (name: string) => doc.steps.find((s) => s.name === name) as Rec | undefined;
  const sent = (name: string) => JSON.stringify(st(name)?.sends ?? []);
  if (!sent('a stranger offers').includes('denied')) bad.push('house-relay-flow: a stranger\'s offer was not denied');
  if (!sent('the member\'s chunk: the full storage, then the next slot').includes('"ok":true')) bad.push('house-relay-flow: the upload did not move on past the full storage');
  return bad;
}
