/**
 * Nest byte list vectors (N2 follow-up 5200e; card 10 „Nest — byte
 * transport", 2098/2949al/4225z/4307h/4307i/843): written by the web app's
 * own `nest-byte-transport.ts`.
 *
 * Recorded: Nest addresses as typed (kept, cut, refused); a Nest's settings
 * state (it lets this device in, refuses it, does not answer; its id bound
 * to the address, the sealed objects' areas added, a reseal round asked when
 * plain content is left); the object list over two Nests (sealed and plain
 * rows, an area asked, the first copy of a content wins, newest first, the
 * areas coerced, metas of the wrong form or moved); a folder's entries (its
 * plain list from before and its sealed entries — moved, of another
 * content, of the wrong form —, sorted by path); the folder list (plain and
 * sealed rows of one folder merged); folder changes (an entry that cannot
 * be sealed waits, the plain list's known paths leave it too, the Nest's
 * answer named by path); a folder dropped. Each against a stand-in Nest
 * behind the Nest's door, with the requests it saw.
 *
 * Since 5200e the file is an adapter over the core (card 10 part
 * `nestTransport`), so writing this file runs the core — the committed file
 * is the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_byte_lists.rs`).
 */
import { type Scenario, type Step, play, problemsOf, text, throws, withRig } from './people';
import { doorPieceKey, sealedDoor } from './nest-sealed-door';

const j = (v: unknown) => JSON.stringify(v);
const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const val = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(v as string));

const N1 = 'http://192.168.1.31:7443';
const N2 = 'http://192.168.1.32:7443';
const H = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
const CT = (n: number) => (n + 100).toString(16).padStart(2, '0').repeat(32);

const URLS: Scenario = {
  name: 'a Nest address as typed',
  steps: [
    ...['http://192.168.1.20:7443', ' https://nest.example.org/ ', 'https://nest.example.org/a/b///', 'HTTP://Nest.Example.ORG:80/x', 'https://nest.example.org:443',
      'ftp://nest.example.org', 'nest.example.org', '', '   ', 'http://', 'https://[::1]:8765/', 'https://user:pw@nest.example.org/p?q=1#f', 'http://192.168.1.20:7443/?x', 'javascript:alert(1)']
      .map((raw) => step('url', { raw })),
  ],
};

// `answer`: the Nest's settings answer — status and body (`throw` = it never answers).
const SETTINGS: Scenario = {
  name: "a Nest's settings state",
  steps: [
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, sealed: { count: 0 }, legacyLeft: { rows: 0, files: 0, folders: 0 } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, sealed: { count: 2 }, areas: { photos: { count: 1, bytes: 7 } } } }, objects: [1, 2, 'moved', 'badArea'] }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, legacyLeft: { rows: 3 } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, legacyLeft: { rows: null } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, legacyLeft: { objects: 2 } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, legacyLeft: { rows: 0, files: 1 } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, legacyLeft: { folders: null } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', legacyLeft: { rows: 3 } } } }),
    step('settings', { answer: { status: 200, body: { deviceId: '', rest: 1 } } }),
    step('settings', { answer: { status: 200, body: { deviceId: 5 } } }),
    step('settings', { answer: { status: 200, body: null } }),
    step('settings', { answer: { status: 401, body: { error: 'unauthorized' } } }),
    step('settings', { answer: { status: 401, body: { error: 'clock_skew' } } }),
    step('settings', { answer: { status: 401, text: 'kaputt' } }),
    step('settings', { answer: { status: 500, body: {} } }),
    step('settings', { answer: { status: 200, text: 'kaputt' } }),
    step('settings', { answer: { status: 200, body: { deviceId: 'NEST-1', rest: 1, sealed: { count: 1 } } }, noRest: true }),
  ],
};

// Object rows: a number = a sealed row of content n; `plain:n` a plain row; others named.
const OBJECTS: Scenario = {
  name: 'the object list over two Nests',
  steps: [
    step('objects', { n1: [1, 2, 'plain:3'], n2: [] }),
    step('objects', { n1: [1, 'plain:2'], n2: [2, 'plain:1', 4], local: [2] }),
    step('objects', { n1: [1, 2, 3, 'plain:4'], n2: [5], area: 'photos' }),
    step('objects', { n1: ['badArea', 'folders', 'moved', 'noCt', 'badHash', 'plainBad', 'plainOddArea', 'plainNoTime', null, 5], n2: [] }),
    step('objects', { n1: [1], n2: [2], n2Down: true }),
    step('objects', { n1: [1], n2: [2], n2NoKeys: true }),
  ],
};

const FOLDERS: Scenario = {
  name: "a folder's entries, the folder list and folder changes",
  steps: [
    step('entries', { legacy: [{ path: 'b.txt', hash: H(1), size: '5', mtime: 'x' }, { path: 'a.txt', hash: H(2) }, { path: 5, hash: H(3) }, null], sealed: ['c.txt:4', 'b.txt:5', 'moved:6', 'otherAddr:7', 'badHash', 'noPath'] }),
    step('entries', { legacy: [], sealed: [], legacyDown: true }),
    step('entries', { legacy: [], sealed: [], sealedDown: true }),
    step('list', { folders: [
      { legacy: 1, id: 'F1', name: 'Fotos', device: 'Laptop', count: 2, bytes: 10, updatedAt: '2026-11-01' },
      { sealedOf: { id: 'F1', name: 'Fotos neu', device: null }, count: 3, bytes: 5, updatedAt: '2026-11-05' },
      { sealedOf: { id: 'F2', name: null, device: 'PC' }, count: 'x', bytes: null, updatedAt: 5 },
      { sealedOf: { id: 'F3', name: 'x' }, moved: true, count: 1, bytes: 1, updatedAt: '' },
      { legacy: 1, id: 'F2', name: 7, device: 'Handy', count: 1, bytes: 2, updatedAt: '2026-10-01' },
      { id: 5 }, null, { meta: '' , id: 'F9' },
    ] }),
    step('list', { down: true }),
    step('list', { body: { folders: 'x' } }),
    step('change', { folder: 'F1', patch: { name: 'Fotos', device: 'Laptop', put: [{ path: 'a.txt', hash: H(1), size: 5, mtime: 9 }, { path: 'b.txt', hash: H(2), size: 1, mtime: 1 }], remove: ['c.txt'] }, ct: [1], answer: { put: 1, removed: 1, missing: [], refused: ['a.txt'] } }),
    step('change', { folder: 'F1', patch: { remove: ['b.txt', 'z.txt'] }, legacyKnown: ['b.txt', 'c.txt'], answer: { removed: 1 }, legacyAnswer: { removed: 1 } }),
    step('change', { folder: 'F1', patch: { remove: ['b.txt'] }, legacyKnown: ['b.txt'], answer: { removed: 1 }, legacyDown: true }),
    step('change', { folder: 'F1', patch: { put: [{ path: 'a.txt', hash: H(1), size: 5, mtime: 9 }] }, ct: [1], answer: { missing: ['a.txt'] } }),
    step('change', { folder: 'F1', patch: {}, down: true }),
    step('change', { folder: 'F1', patch: {}, answer: {} }),
    step('drop', { folder: 'F1' }),
    step('drop', { folder: 'F1', legacyDown: true }),
    step('drop', { folder: 'F1', sealedDown: true }),
  ],
};

const SCENARIOS = [URLS, SETTINGS, OBJECTS, FOLDERS];

async function rigOps() {
  const mod = await import('../../../src/app/lib/nest/nest-byte-transport');
  const T = mod.getNestByteTransport();
  const t = T as unknown as { [k: string]: any };
  const rc = await import('../../../src/app/lib/nest/nest-rest-crypto');
  const { sealPiece } = await import('../../../src/app/lib/nest/nest-byte-crypto');
  const store = await import('../../../src/app/lib/nest/nest-byte-store');
  const auth = await import('../../../src/app/lib/nest/nest-auth');
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();

  const rest = await rc.nestRestKeys('6e'.repeat(32));
  const mat = { key: new Uint8Array(32).map((_, i) => i + 11), authToken: 'token-5200e', channelId: 'test', rest };
  doorPieceKey(mat.key);
  const names = new Map<string, string>();
  for (let n = 1; n <= 9; n++) {
    names.set(await rc.nestRestAddress(rest, H(n)), `addr${n}`);
    names.set(H(n), `h${n}`);
    names.set(CT(n), `ct${n}`);
  }
  for (const id of ['F1', 'F2', 'F3', 'F9']) names.set(await rc.nestRestFolderId(rest, id), `nest:${id}`);
  const named = (s: string) => {
    let out = s;
    for (const [k, v] of names) out = out.split(k).join(v);
    return out;
  };

  let calls: string[] = [];
  let kicked: string[] = [];
  type Answer = { status: number; body?: unknown; text?: string };
  let route: (method: string, path: string, body: unknown) => Promise<Answer | 'throw'> = async () => ({ status: 404 });
  const enc = new TextEncoder();
  const plain = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: unknown = null;
    if (init?.body) {
      const { openPiece } = await import('../../../src/app/lib/nest/nest-byte-crypto');
      const opened = await openPiece(mat.key, new Uint8Array(init.body as ArrayBuffer));
      body = opened ? JSON.parse(new TextDecoder().decode(opened)) : '<unopened>';
    }
    const who = u.origin === N1 ? 'n1' : u.origin === N2 ? 'n2' : u.origin;
    calls.push(named(`${who} ${method} ${decodeURIComponent(u.pathname)}${u.search}${body ? ' ' + JSON.stringify(body) : ''}`));
    const a = await route(method, `${who}${decodeURIComponent(u.pathname)}${u.search}`, body);
    if (a === 'throw') throw new TypeError('Failed to fetch');
    if (a.text !== undefined) return new Response(a.text, { status: a.status });
    // Lists come sealed (the transport opens them); settings and changes plain JSON.
    if (/\/nest\/(objects|folders?)/.test(u.pathname) && method === 'GET' && a.status === 200) {
      const sealed = await sealPiece(mat.key, enc.encode(JSON.stringify(a.body)));
      return new Response(sealed as BodyInit, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    }
    return Response.json(a.body ?? null, { status: a.status });
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = sealedDoor(mat.authToken, plain);

  let noKeys = new Set<string>();
  t.ownDeviceId = 'me';
  t.stopped = false;
  t.ensureMaterial = async () => mat;
  t.matFor = async (url: string) => (noKeys.has(url) ? null : mat);
  t.kickReseal = (url: string) => { kicked.push(`reseal ${url === N1 ? 'n1' : url}`); };
  t.kickQueue = () => { kicked.push('queue'); };

  const metaOf = async (spec: unknown) => {
    if (typeof spec === 'number') return { addr: await rc.nestRestAddress(rest, H(spec)), meta: await rc.nestRestSealMeta(rest, { v: 1, hash: H(spec), ctHash: CT(spec), area: spec % 2 ? 'photos' : 'videos', name: `n${spec}`, mime: 'image/jpeg', size: spec * 10 }), storedAt: `2026-11-0${spec}` };
    if (typeof spec === 'string' && spec.startsWith('plain:')) {
      const n = Number(spec.slice(6));
      return { hash: H(n), area: 'documents', name: `p${n}`, mime: 'application/pdf', sizeBytes: n, storedAt: `2026-10-0${n}`, legacy: 1 };
    }
    switch (spec) {
      case 'badArea': return { addr: await rc.nestRestAddress(rest, H(6)), meta: await rc.nestRestSealMeta(rest, { v: 1, hash: H(6), ctHash: CT(6), area: 'music', name: 7, size: 'x' }), storedAt: 5 };
      case 'folders': return { addr: await rc.nestRestAddress(rest, H(7)), meta: await rc.nestRestSealMeta(rest, { v: 1, hash: H(7), ctHash: CT(7), area: 'folders', name: 'f', size: 3 }), storedAt: '2026-11-07' };
      case 'moved': return { addr: await rc.nestRestAddress(rest, H(8)), meta: await rc.nestRestSealMeta(rest, { v: 1, hash: H(9), ctHash: CT(9), area: 'photos' }) };
      case 'noCt': return { addr: await rc.nestRestAddress(rest, H(8)), meta: await rc.nestRestSealMeta(rest, { v: 1, hash: H(8), area: 'photos' }) };
      case 'badHash': return { hash: 'XYZ', area: 'photos' };
      case 'plainBad': return { hash: H(9).toUpperCase(), area: 'photos' };
      case 'plainOddArea': return { hash: H(8), area: 'folders', name: 5, mime: null, sizeBytes: '12', storedAt: '2026-12-01' };
      case 'plainNoTime': return { hash: H(9), area: 'videos' };
      default: return spec;
    }
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    calls = []; kicked = []; noKeys = new Set(); t.legacyFolderPaths = new Map(); t.ctHashes = new Map(); t.openedMetas = new Map();
    auth.resetNestReachability();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me' }));
    switch (st.op) {
      case 'url': return { ret: text(mod.normalizeNestEndpointUrl(val(a.raw) as string)) };
      case 'settings': {
        T.setEndpoints([{ url: N1 }] as never);
        if (a.noRest !== undefined) noKeys.add(N1);
        const answer = val(a.answer) as Answer;
        const objects = await Promise.all(((val(a.objects) as unknown[] | undefined) ?? []).map(metaOf));
        route = async (method, path) => (path === 'n1/nest/settings' ? answer : path === 'n1/nest/objects' ? { status: 200, body: { objects } } : { status: 404 });
        const r = await T.fetchNestSettingsState(N1);
        return { ret: text({ state: r, endpoints: T.getEndpoints(), kicked, calls }) };
      }
      case 'objects': {
        const lists: Record<string, unknown[]> = { n1: await Promise.all((val(a.n1) as unknown[]).map(metaOf)), n2: await Promise.all((val(a.n2) as unknown[]).map(metaOf)) };
        for (const n of (val(a.local) as number[] | undefined) ?? []) await store.putNestByteObject({ hash: H(n), area: 'photos', name: 'l', mime: 'image/jpeg', sizeBytes: 1, blob: new Blob([new Uint8Array(1)]), storedAt: 'x' });
        T.setEndpoints([{ url: N1, deviceId: 'NEST-1' }, { url: N2, deviceId: 'NEST-2' }] as never);
        if (a.n2NoKeys !== undefined) noKeys.add(N2);
        route = async (_m, path) => {
          const who = path.slice(0, 2);
          if (who === 'n2' && a.n2Down !== undefined) return { status: 500 };
          return path.startsWith(`${who}/nest/objects`) ? { status: 200, body: { objects: lists[who] } } : { status: 404 };
        };
        const list = await T.listNestObjects(val(a.area) as never);
        for (const n of (val(a.local) as number[] | undefined) ?? []) await store.deleteNestByteObject(H(n));
        return { ret: text({ list: JSON.parse(named(JSON.stringify(list).split(N1).join('n1').split(N2).join('n2'))), calls: [...calls].sort() }) }; // the Nests are asked at once
      }
      case 'entries': {
        const legacy = val(a.legacy) as unknown[];
        const sealed = await Promise.all((val(a.sealed) as string[]).map(async (s) => {
          const [kind, n] = s.split(':');
          const k = Number(n);
          if (kind === 'badHash') return { id: await rc.nestRestEntryId(rest, 'F1', 'x'), addr: 'a', meta: await rc.nestRestSealMeta(rest, { path: 'x', hash: 'XYZ' }) };
          if (kind === 'noPath') return { id: 'i', addr: 'a', meta: await rc.nestRestSealMeta(rest, { hash: H(1) }) };
          const path = kind === 'moved' || kind === 'otherAddr' ? `${kind}.txt` : kind;
          const id = await rc.nestRestEntryId(rest, 'F1', kind === 'moved' ? 'elsewhere.txt' : path);
          const addr = await rc.nestRestAddress(rest, H(kind === 'otherAddr' ? 1 : k));
          return { id, addr, meta: await rc.nestRestSealMeta(rest, { v: 1, path, size: k, mtime: k * 2, hash: H(k), ctHash: CT(k) }) };
        }));
        sealed.push(null as never, { id: 5 } as never);
        T.setEndpoints([{ url: N1, deviceId: 'NEST-1' }] as never);
        route = async (_m, path) => {
          if (path === 'n1/nest/folder/F1') return a.legacyDown !== undefined ? { status: 500 } : { status: 200, body: { entries: legacy } };
          if (path.startsWith('n1/nest/folder/')) return a.sealedDown !== undefined ? { status: 500 } : { status: 200, body: { sealed } };
          return { status: 404 };
        };
        const entries = await T.folderEntries(N1, 'F1');
        return { ret: text({ entries: entries && JSON.parse(named(JSON.stringify(entries))), legacyPaths: [...(t.legacyFolderPaths.get(`${N1}\nF1`) ?? [])], ct: [...t.ctHashes.values()].map(named), calls }) };
      }
      case 'list': {
        const rows = await Promise.all(((val(a.folders) as Record<string, unknown>[] | undefined) ?? []).map(async (f) => {
          if (!f || !f.sealedOf) return f;
          const of = f.sealedOf as { id: string };
          const { sealedOf: _s, moved, ...rest2 } = f;
          return { ...rest2, id: await rc.nestRestFolderId(rest, moved ? 'F9' : of.id), meta: await rc.nestRestSealMeta(rest, { v: 1, ...of }) };
        }));
        T.setEndpoints([{ url: N1, deviceId: 'NEST-1' }] as never);
        route = async (_m, path) => (path === 'n1/nest/folders' ? (a.down !== undefined ? { status: 500 } : { status: 200, body: (val(a.body) as unknown) ?? { folders: rows } }) : { status: 404 });
        return { ret: text({ list: await T.folderList(N1), calls }) };
      }
      case 'change': {
        T.setEndpoints([{ url: N1, deviceId: 'NEST-1' }] as never);
        for (const n of (val(a.ct) as number[] | undefined) ?? []) await t.noteCtHash(mat, H(n), CT(n));
        const known = val(a.legacyKnown) as string[] | undefined;
        if (known) t.legacyFolderPaths.set(`${N1}\nF1`, new Set(known));
        const answer = val(a.answer) as Record<string, unknown>;
        const entryIds = new Map<string, string>();
        for (const p of ['a.txt', 'b.txt', 'c.txt']) entryIds.set(p, await rc.nestRestEntryId(rest, 'F1', p));
        const asIds = (paths: unknown) => Array.isArray(paths) ? paths.map((p) => entryIds.get(p as string) ?? p) : paths;
        route = async (method, path) => {
          if (method !== 'PUT') return { status: 404 };
          if (path === 'n1/nest/folder/F1') return a.legacyDown !== undefined ? { status: 500 } : { status: 200, body: val(a.legacyAnswer) ?? {} };
          if (a.down !== undefined) return { status: 500 };
          return { status: 200, body: { ...answer, missing: asIds(answer.missing), refused: asIds(answer.refused) } };
        };
        const r = await T.folderChange(N1, val(a.folder) as string, val(a.patch) as never);
        for (const [p, id] of entryIds) names.set(id, `entry:${p}`);
        return { ret: text({ result: r, legacyPaths: [...(t.legacyFolderPaths.get(`${N1}\nF1`) ?? [])], calls: calls.map((c) => named(c).replace(/"meta":"[^"]*"/g, '"meta":"<sealed>"').replace(/"addr":"[^"]*"/g, (m) => m)) }) };
      }
      case 'drop': {
        T.setEndpoints([{ url: N1, deviceId: 'NEST-1' }] as never);
        t.legacyFolderPaths.set(`${N1}\nF1`, new Set(['a.txt']));
        route = async (method, path) => {
          if (method !== 'DELETE') return { status: 404 };
          if (path === 'n1/nest/folder/F1') return a.legacyDown !== undefined ? { status: 500 } : { status: 200, body: {} };
          return a.sealedDown !== undefined ? 'throw' : { status: 200, body: {} };
        };
        const ok = await T.folderDrop(N1, val(a.folder) as string);
        return { ret: text({ ok, legacyKept: t.legacyFolderPaths.has(`${N1}\nF1`), calls }) };
      }
      default: throw new Error(`nest-byte-lists vectors: no op ${st.op}`);
    }
  };
  const close = () => { globalThis.fetch = realFetch; t.stopped = true; };
  return { run, close };
}

export async function build() {
  return withRig('nest-byte-lists-5200e', [], async (rig) => {
    const { run, close } = await rigOps();
    let played;
    try { played = await play(rig, SCENARIOS, () => false, run); } finally { close(); }
    return {
      note: "Card 10 Nest byte lists (5200e): Nest addresses as typed, a Nest's settings state, the object list over two Nests, a folder's entries, the folder list, folder changes and a folder dropped — against a stand-in Nest behind the Nest's door, with the requests it saw.",
      sources: ['src/app/lib/nest/nest-byte-transport.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-byte-lists', [
    ['no address was kept', (s) => s.op === 'url' && typeof s.ret === 'string' && s.ret.startsWith('"http')],
    ['no Nest let this device in', (s) => s.op === 'settings' && typeof s.ret === 'string' && s.ret.includes('"kind":"ok"')],
    ['no object was listed', (s) => s.op === 'objects' && typeof s.ret === 'string' && s.ret.includes('"hash":"h1"')],
    ['no folder entry was read', (s) => s.op === 'entries' && typeof s.ret === 'string' && s.ret.includes('"path":"c.txt"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
