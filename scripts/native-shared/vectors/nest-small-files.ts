/**
 * The small Nest files' vectors (N2 follow-up 5200z; card 10 „Nest — pieces",
 * 10.27, 4354f, 4352d, 4889, 2949an, 577s): written by the web app's own
 * `nest-rest-crypto.ts` (the piece-size checks, the carried rest body),
 * `nest-partial-store.ts` (which stored windows count), `nest-capture-manager.ts`
 * (the type an auto-captured picture goes with, whether anyone could hold it)
 * and `nest-transit.ts` (which waiting files go up, the hash a byte fetch
 * takes). The placements' prune rule is recorded by `cloud-nest-placements.json`.
 *
 * Recorded: pieces sealed and opened at every size around the 1 MiB piece;
 * carried rest bodies of every form (none, no key, a key not 32 bytes or not
 * base64, a size not whole, a hash not 64 lower hex, another content, the
 * right one); windows laid sealed, from before 4889, not a blob, under a
 * changed seal — which count as held, which open, which go; pictures from
 * the gallery with and without a type, with a Nest, with another own device
 * and with neither; waiting files whose order names no medium, no hash, no
 * type, whose bytes are gone or whose upload fails; byte fetches by hashes of
 * every form.
 *
 * Since 5200z these files are adapters over the core (card 10 parts
 * `nestPieces`, `nestPlacements`; the piece sizes in `formats/nest_rest.rs`),
 * so writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_nest_small_files.rs`).
 */
import { createHash } from 'node:crypto';
import { installEnv, pattern } from './env';

const MIB = 1024 * 1024;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const shown = (u: Uint8Array | null) => (u === null ? null : { length: u.length, hash: sha(u).slice(0, 16) });
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

export async function build() {
  const env = installEnv('nest-small-files-vectors-5200z');
  const g = globalThis as Record<string, unknown>;
  const events = new EventTarget();
  const saved = ['addEventListener', 'removeEventListener', 'dispatchEvent', '__TAURI_INTERNALS__', 'CustomEvent'].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
  try {
    const native = {
      transformCallback: () => 1,
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'plugin:aregolandnative|shell_info') return { platform: 'android' };
        if (cmd === 'plugin:aregolandnative|has_media_permissions') return true;
        if (cmd === 'plugin:aregolandnative|read_media_item_range') {
          const uri = String(args?.uri ?? '');
          if (uri.includes('gone')) return null;
          const all = new TextEncoder().encode(`media ${uri}`);
          const off = Number(args?.offset ?? 0);
          return { base64: b64(all.subarray(off, off + Number(args?.length ?? 0))), size: all.length };
        }
        return null;
      },
    };
    for (const [k, v] of [
      ['addEventListener', events.addEventListener.bind(events)],
      ['removeEventListener', events.removeEventListener.bind(events)],
      ['dispatchEvent', events.dispatchEvent.bind(events)],
      ['__TAURI_INTERNALS__', native],
      ['CustomEvent', class CustomEvent extends Event { detail: unknown; constructor(type: string, init?: { detail?: unknown }) { super(type); this.detail = init?.detail; } }],
    ] as const) Object.defineProperty(g, k, { value: v, configurable: true, writable: true });

    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const rc = await import('../../../src/app/lib/nest/nest-rest-crypto');

    // ── the rest pieces: sizes around the 1 MiB piece ──
    const keys = await rc.nestRestKeys('5c'.repeat(32));
    const content = pattern(Math.floor(2.5 * MIB), 7);
    const objKey = await rc.nestRestObjectKey(keys, sha(content));
    const seals = [];
    for (const [len, last] of [[0, true], [1, true], [MIB - 1, true], [MIB, true], [MIB + 1, true], [MIB - 1, false], [MIB, false], [MIB + 1, false], [0, false]] as Array<[number, boolean]>) {
      let ret: unknown;
      try { ret = shown(await rc.nestRestSealPiece(objKey, 0, last, content.subarray(0, len))); } catch (e) { ret = `throws: ${(e as Error).message}`; }
      seals.push({ len, last, ret });
    }
    const whole = await rc.nestRestSealPiece(objKey, 0, false, content.subarray(0, MIB));
    const short = await rc.nestRestSealPiece(objKey, 2, true, content.subarray(0, 300));
    const opens = [];
    for (const [name, bytes, index, last] of [
      ['empty', new Uint8Array(0), 0, true], ['15 bytes', whole.subarray(0, 15), 0, true], ['16 bytes', whole.subarray(0, 16), 0, true],
      ['a whole piece', whole, 0, false], ['a whole piece as the last', whole, 0, true], ['one byte over', new Uint8Array([...whole, 0]), 0, false],
      ['a short last piece', short, 2, true], ['at another index', short, 1, true], ['a byte changed', Uint8Array.from(short, (b, i) => (i === 5 ? b ^ 1 : b)), 2, true],
    ] as Array<[string, Uint8Array, number, boolean]>) {
      opens.push({ name, len: bytes.length, index, last, ret: shown(await rc.nestRestOpenPiece(objKey, index, last, bytes)) });
    }

    // ── the carried rest body ──
    const small = pattern(5000, 9);
    const sealed = (await rc.nestRestSealObject(keys, sha(small), small)).sealed;
    const raw = await rc.nestRestObjectKeyRaw(keys, sha(small));
    const key = b64(raw);
    const body = new Blob([sealed as BlobPart]);
    const plainBody = new Blob(['plain body']);
    const carried = [];
    const rests: Array<[string, unknown]> = [
      ['none', undefined], ['null', null], ['a text', 'x'], ['empty', {}],
      ['right', { key, size: small.length, sha: sha(small) }],
      ['key with white space', { key: ` ${key.slice(0, 20)}\n${key.slice(20)} `, size: small.length, sha: sha(small) }],
      ['key without padding', { key: key.replace(/=+$/, ''), size: small.length, sha: sha(small) }],
      ['key url-safe', { key: key.replace(/\+/g, '-').replace(/\//g, '_'), size: small.length, sha: sha(small) }],
      ['key a number', { key: 5, size: small.length, sha: sha(small) }],
      ['key not base64', { key: '***', size: small.length, sha: sha(small) }],
      ['key of 31 bytes', { key: b64(raw.subarray(0, 31)), size: small.length, sha: sha(small) }],
      ['key of 33 bytes', { key: b64(new Uint8Array([...raw, 0])), size: small.length, sha: sha(small) }],
      ['another key', { key: b64(new Uint8Array(32).fill(3)), size: small.length, sha: sha(small) }],
      ['size not whole', { key, size: 4999.5, sha: sha(small) }],
      ['size a text', { key, size: '5000', sha: sha(small) }],
      ['size too big', { key, size: 2 ** 53, sha: sha(small) }],
      ['size another', { key, size: 4999, sha: sha(small) }],
      ['size negative', { key, size: -1, sha: sha(small) }],
      ['hash upper case', { key, size: small.length, sha: sha(small).toUpperCase() }],
      ['hash short', { key, size: small.length, sha: sha(small).slice(1) }],
      ['hash another', { key, size: small.length, sha: sha(pattern(5000, 10)) }],
      ['hash a number', { key, size: small.length, sha: 7 }],
    ];
    for (const [name, rest] of rests) {
      const r = await rc.openCarriedRestBody(rest, name === 'none' ? plainBody : body);
      carried.push({ name, ret: r === null ? null : r === plainBody ? 'unchanged' : shown(new Uint8Array(await r.arrayBuffer())) });
    }

    // ── the partial windows ──
    const ps = await import('../../../src/app/lib/nest/nest-partial-store');
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('aregoland-nest-partials', 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore('windows', { keyPath: 'key' }); s.createIndex('hash', 'hash'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const put = (row: Record<string, unknown>) => new Promise<void>((res) => { const tx = db.transaction('windows', 'readwrite'); tx.objectStore('windows').put(row); tx.oncomplete = () => res(); });
    const keysLeft = () => new Promise<string[]>((res) => { const r = db.transaction('windows', 'readonly').objectStore('windows').getAllKeys(); r.onsuccess = () => res((r.result as string[]).map(String).sort()); });
    const hw = 'h-windows';
    await ps.putNestWindow(hw, 0, new Blob(['w0']));
    await ps.putNestWindow(hw, 2, new Blob(['w2']));
    await ps.putNestWindow(hw, 3, new Blob(['w3']));
    await put({ key: `${hw}:1`, hash: hw, win: 1, blob: new Blob(['plain from before']), at: 5 });
    await put({ key: `${hw}:4`, hash: hw, win: 4, blob: new Blob(['x']), sealed: '1', at: 5 });
    await put({ key: `${hw}:5`, hash: hw, win: 5, blob: 'not a blob', sealed: 1, at: 5 });
    await put({ key: `${hw}:6`, hash: hw, win: 6, blob: new Blob(['not sealed under this aad']), sealed: 1, at: 5 });
    await put({ key: `${hw}:7`, hash: hw, win: 7, blob: new Blob(['x']), sealed: true, at: 5 });
    await put({ key: 'other:0', hash: 'other', win: 0, blob: new Blob(['x']), at: 5 });
    const windows: Record<string, unknown> = {};
    windows.held = [...(await ps.heldNestWindows(hw))].sort();
    windows.afterHeld = await keysLeft();
    const opened = await ps.getNestWindows(hw);
    windows.opened = await Promise.all([...opened].sort((a, b) => a[0] - b[0]).map(async ([w, b]) => [w, await b.text()]));
    windows.afterOpen = await keysLeft();

    // ── the auto-capture: the type and whether anyone could hold it ──
    const DEV = 'dev-5200z';
    const OTHER = 'dev-5200z-other';
    const diag = await import('../../../src/app/lib/diagnostics');
    diag.setProbeEnabled('sync', true);
    const { initNativeBridge } = await import('../../../src/app/lib/native/bridge');
    await initNativeBridge();
    const settings = await import('../../../src/app/lib/nest/nest-capture-settings');
    for (const a of ['photos', 'videos'] as const) settings.setNestAutoCapture(DEV, a, true);
    const T = (await import('../../../src/app/lib/nest/nest-byte-transport')).getNestByteTransport() as unknown as Record<string, unknown>;
    const offered: string[] = [];
    let endpoints: unknown[] = [];
    T.getEndpoints = () => endpoints;
    T.offerObject = async (o: { name: string; mime: string; blob: Blob; area: string }, opts: unknown) => { offered.push(`${o.area} ${o.name} ${JSON.stringify(o.mime)} ${o.blob.size} ${JSON.stringify(opts)}`); return {}; };
    const knownKey = 'aregoland_device_sync_known_devices';
    const { initNestCaptureManager } = await import('../../../src/app/lib/nest/nest-capture-manager');
    const stop = initNestCaptureManager(DEV);
    const settle = () => new Promise((r) => setTimeout(r, 20));
    await settle();
    const capture = [];
    const items = [
      { uri: 'u/1', name: 'a.png', mimeType: 'image/png', family: 'photo' },
      { uri: 'u/2', name: 'b', mimeType: '', family: 'photo' },
      { uri: 'u/3', name: 'c', family: 'video' },
      { uri: 'u/4', name: 'd', mimeType: null, family: 'video' },
      { uri: 'u/gone', name: 'e', mimeType: 'image/jpeg', family: 'photo' },
    ];
    for (const [name, eps, known] of [
      ['a Nest entered', [{ url: 'http://192.168.1.60:7443' }], null],
      ['no Nest, no other device', [], null],
      ['no Nest, only this device known', [], [DEV, '']],
      ['no Nest, another own device', [], [DEV, OTHER]],
    ] as Array<[string, unknown[], string[] | null]>) {
      endpoints = eps;
      if (known) localStorage.setItem(knownKey, JSON.stringify(known)); else localStorage.removeItem(knownKey);
      offered.length = 0;
      diag.clearProbe('sync');
      dispatchEvent(new CustomEvent('aregolandnative:photo-backup-batch', { detail: { items } }));
      for (let i = 0; i < 10; i++) await settle();
      const skipped = diag.getProbeText('sync', 'x').split('\n').filter((l) => l.includes('nest capture skipped')).length;
      capture.push({ name, offered: [...offered], skipped });
    }
    stop();

    // ── the waiting files on the own Nest ──
    const tr = await import('../../../src/app/lib/nest/nest-transit');
    const H = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
    const me = 'me-5200z';
    const orders = [
      { id: 'o1', createdBy: me, order: { mediaId: 'm1', hash: H(1), fileMime: 'image/jpeg' } },
      { id: 'o2', createdBy: me, order: { mediaId: 'm2', hash: H(2) } },
      { id: 'o3', createdBy: me, order: { mediaId: 'm3', hash: H(3), fileMime: 5 } },
      { id: 'o4', createdBy: me, order: { mediaId: 4, hash: H(4) } },
      { id: 'o5', createdBy: me, order: { hash: H(5) } },
      { id: 'o6', createdBy: me, order: { mediaId: 'm6', hash: 6 } },
      { id: 'o7', createdBy: me, order: { mediaId: 'gone', hash: H(7) } },
      { id: 'o8', createdBy: me, order: { mediaId: 'm8', hash: H(8), fileMime: 'text/plain' } },
      { id: 'o9', createdBy: me, order: { mediaId: 'throws', hash: H(9) } },
    ];
    const transit = [];
    for (const [name, failUp] of [['every upload taken', false], ['the uploads fail', true]] as Array<[string, boolean]>) {
      const calls: string[] = [];
      const t = {
        getEndpoints: () => [{ url: 'http://192.168.1.61:7443' }],
        folderEntries: async () => [],
        folderUpload: async (_u: string, j: { hash: string; name: string; mime: string; blob: Blob }) => { calls.push(`upload ${j.name} ${j.hash.slice(0, 4)} ${j.mime} ${j.blob.size}`); return !failUp && j.name !== 'o8'; },
        folderChange: async (_u: string, f: string, c: unknown) => { calls.push(`change ${f} ${JSON.stringify(c)}`); return { put: 1, removed: 0 }; },
        folderDownload: async () => null,
      };
      const pot = {
        fileOrders: () => orders,
        me: () => me,
        gone: () => false,
        bytes: async (id: string) => { if (id === 'throws') throw new Error('x'); return id === 'gone' ? null : new Blob([`bytes ${id}`]); },
      };
      const ret = await tr.reconcileTransit(t as never, pot as never, 1_700_000_000_000);
      transit.push({ name, ret, calls });
    }
    const fetches = [];
    for (const h of [H(0xab), H(0xab).toUpperCase(), H(0xab).slice(1), `${H(0xab)}0`, `g${H(0xab).slice(1)}`, '', ` ${H(0xab)}`, `${H(0xab)}\n`]) {
      const asked: string[] = [];
      const t = { getEndpoints: () => [{ url: 'a' }, { url: 'b' }], folderDownload: async (u: string, x: string) => { asked.push(`${u} ${x.slice(0, 4)}`); return u === 'b' ? new Blob(['b']) : null; } };
      const r = await tr.fetchTransitBytes(t as never, h);
      fetches.push({ hash: h, ret: r === null ? null : await r.text(), asked });
    }
    return { about: "the small Nest files (5200z, card 10): the rest pieces' sizes, the carried rest body, the partial windows that count, the auto-capture's type and holder, the waiting files on the own Nest", seals, opens, carried, windows, capture, transit, fetches };
  } finally {
    for (const [k, d] of saved) { if (d) Object.defineProperty(g, k, d); else delete g[k]; }
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.seals.some((s) => typeof s.ret === 'string') || !doc.seals.some((s) => s.ret && typeof s.ret === 'object')) problems.push('nest-small-files: the piece sizes were not both taken and refused');
  if (!doc.carried.some((c) => c.ret && typeof c.ret === 'object')) problems.push('nest-small-files: no carried body was opened');
  if (!doc.capture.some((c) => c.offered.length > 0) || !doc.capture.some((c) => c.skipped > 0)) problems.push('nest-small-files: the capture neither offered nor skipped');
  if (!doc.transit.some((t) => t.calls.some((c) => c.startsWith('upload')))) problems.push('nest-small-files: no waiting file went up');
  return problems;
}
