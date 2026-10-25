/**
 * Provider vectors (N2, 3835h, card 10): the storage providers of the user
 * cloud as the web app keeps them, written by the web app's own functions —
 *
 *   * the URL rules (`cloud-provider-url.ts`): the scheme a bare host gets,
 *     the home-network host, the refused URL per provider, NextCloud's root,
 *     the URL field of a provider config;
 *   * the provider secrets (`cloud-folder-secret-sync.ts`): the secret fields
 *     per provider, a folder slot's and a wallet account's secret written,
 *     read, pruned and removed, last-write-wins and the deletion notes for
 *     incoming records, stored shapes the code does not expect;
 *   * the backup cloud access (`cloud-access-sync.ts`): set, read, cleared,
 *     an incoming value, „known to a removed device";
 *   * the wallet (`cloud-provider-api.ts`): create (NextCloud, S3, WebDAV, a
 *     refused URL), the list with its folders and used bytes, edit, update,
 *     the connection test's stamp, the quota, delete.
 *
 * Every step records its answer, the window events, what went to the sync
 * engine (`sent`) and the stored keys after it. The clock is set per step.
 * Since 3835h these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep
 * (`core/tests/vectors_cloud_providers.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEYS = [
  'aregoland_cloud_folder_secrets',
  'aregoland_cloud_index_providers',
  'aregoland_cloud_index_folders',
  'aregoland_cloud_index_files',
  'aregoland_sync_tombstones',
  'aregoland_backup_cloud_access',
  'aregoland_backup_cloud_access_at',
] as const;

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const iso = (ms: number) => new Date(ms).toISOString();

const URL_SCHEMES = [
  '', '   ', 'nbg1.your-objectstorage.com', '  host.de/pfad  ', 'http://nas.local', 'HTTPS://x.de', 'ftp://x', 'file:///x',
  'a+b.c-d://y', '1abc://y', 'mailto:x@y', '://x', 'h ttp://x', '\u00a0\ufeffhost\u3000',
];
const HOSTS = [
  'localhost', 'app.localhost', 'nas.local', 'box.lan', 'x.home.arpa', 'fritz.box', 'my.fritz.box', 'nas.home', 'db.internal', 'pi.tail1234.ts.net',
  '10.0.0.1', '127.0.0.1', '192.168.1.20', '192.169.1.1', '172.16.0.1', '172.31.255.255', '172.32.0.1', '172.15.0.1', '169.254.1.1', '100.64.0.1', '8.8.8.8',
  '[::1]', '::1', '[fc00::1]', '[fd12:3456::1]', 'fc00::1', '[fe80::1]', '[febf::1]', '[fec0::1]', '[2001:db8::1]', 'fcab:', 'fcabc:', 'fe8:',
  'nas', 'raspberrypi', 'example.com', 'EXAMPLE.COM', 'NAS.LOCAL', '', '[]', '1.2.3', '1.2.3.4.5', '999.1.1.1', '0300.0.0.1',
];
const PROBLEMS: Array<[string, unknown]> = [
  ['webdav', 'http://nas.local/dav'], ['webdav', 'http://example.com/dav'], ['webdav', 'https://example.com/dav'], ['webdav', 'example.com'],
  ['nextcloud', 'http://192.168.1.5/nextcloud'], ['nextcloud', 'http://cloud.example.org'], ['nextcloud', 'http://user@nas.local'],
  ['nextcloud', 'http://nas.local@evil.example'], ['custom-s3', 'http://s3.example.com'], ['custom-s3', 'ftp://s3.example.com'],
  ['webdav', 'ftp://x'], ['webdav', 'http://[::1]:8080'], ['webdav', 'http://0x7f.0.0.1/'], ['webdav', 'http://2130706433/'],
  ['webdav', 'http://exa mple.com'], ['webdav', 'http://müller-nas.de'], ['webdav', ''], ['webdav', '  '], ['webdav', null], ['webdav', 5],
  ['google-drive', 'http://example.com'], ['webdav', 'HTTP://Example.COM'], ['webdav', 'http://pi.tail1.ts.net'],
];
const NEXTCLOUD = [
  'cloud.example.org', 'https://cloud.example.org/index.php/apps/files', 'https://cloud.example.org/remote.php/dav/files/me/',
  'https://x.de/nextcloud/', 'https://x.de/nextcloud/apps/files/?dir=/', 'https://x.de/APPS', 'https://x.de/application', 'https://X.DE:443/a//',
  'http://nas.local:8080/Index.PHP/x', '', '  ', 'ftp://x/apps', 'https://exa mple.com/apps///', 'https://x.de/apps#frag', 'https://x.de/a/remote.php',
];
const FIELDS = ['custom-s3', 'webdav', 'nextcloud', 'google-drive', 'sftp', ''];

const folder = (id: string, parent: string | null, name: string) => ({ id, updatedAt: iso(T0), parentFolderId: parent, name, storageProvider: 's3', storageConfig: null, createdAt: T0 });
const file = (id: string, folderId: string, sizeBytes: unknown, extra: Record<string, unknown> = {}) => ({ id, updatedAt: iso(T0), folderId, name: id, mimeType: 'image/jpeg', sizeBytes, storageProvider: 's3', storageKey: `k/${id}`, createdAt: T0, ...extra });

const SCENARIOS: Scenario[] = [
  {
    name: 'url-rules',
    steps: [
      { op: 'scheme', now: T0, values: URL_SCHEMES },
      { op: 'local', now: T0, values: HOSTS },
      { op: 'problem', now: T0, pairs: PROBLEMS },
      { op: 'nextcloudRoot', now: T0, values: NEXTCLOUD },
      { op: 'field', now: T0, values: FIELDS },
      { op: 'configProblem', now: T0, pairs: [['custom-s3', { endpoint: 'http://s3.example.com' }], ['webdav', { url: 'http://example.com' }], ['webdav', { url: 7 }], ['nextcloud', {}], ['google-drive', { url: 'ftp://x' }]] },
    ],
  },
  {
    name: 'secret-fields',
    steps: [
      { op: 'fields', now: T0, values: ['custom-s3', 'webdav', 'nextcloud', 'google-drive', 'sftp'] },
      { op: 'extract', now: T0, pairs: [
        ['custom-s3', { endpoint: 'https://s3', accessKey: 'AK', secretKey: 'SK' }], ['custom-s3', { secretKey: '' }], ['custom-s3', { secretKey: null }],
        ['custom-s3', { secretKey: 0 }], ['webdav', { url: 'u', password: 'pw', user: 'x' }], ['nextcloud', { password: false }], ['sftp', { password: 'pw' }],
        ['webdav', null], ['webdav', 'password'], ['webdav', ['pw']], ['webdav', {}],
      ] },
      { op: 'strip', now: T0, pairs: [
        ['custom-s3', JSON.stringify({ endpoint: 'https://s3', secretKey: 'SK', bucket: 'b', '2': 'x' })], ['webdav', JSON.stringify({ password: 'pw', url: 'u' })],
        ['google-drive', JSON.stringify({ token: 't' })], ['nextcloud', '{}'],
      ] },
    ],
  },
  {
    name: 'secrets-store',
    steps: [
      { op: 'set', now: T0, folderId: 'f-1', position: 0, provider: 'custom-s3', config: JSON.stringify({ endpoint: 'https://s3', accessKey: 'AK', secretKey: 'SK-1' }) },
      { op: 'set', now: T0, folderId: 'f-1', position: 1, provider: 'webdav', config: JSON.stringify({ url: 'https://dav', username: 'me', password: 'pw-1' }) },
      // An empty field means „keep": nothing is written.
      { op: 'set', now: T0 + MIN, folderId: 'f-1', position: 1, provider: 'webdav', config: JSON.stringify({ url: 'https://dav', password: '' }) },
      { op: 'set', now: T0 + MIN, folderId: 'f-2', position: 0, provider: 'google-drive', config: JSON.stringify({ token: 'x' }) },
      { op: 'set', now: T0 + MIN, folderId: 'f-1', position: 0, provider: 'custom-s3', config: JSON.stringify({ secretKey: 'SK-2' }) },
      // Same stamp: the stored one stays.
      { op: 'set', now: T0 + MIN, folderId: 'f-1', position: 0, provider: 'custom-s3', config: JSON.stringify({ secretKey: 'SK-3' }) },
      { op: 'get', now: T0 + MIN, folderId: 'f-1', position: 0 },
      { op: 'get', now: T0 + MIN, folderId: 'f-9', position: 0 },
      { op: 'setWallet', now: T0 + 2 * MIN, id: 'account:w-1', provider: 'nextcloud', config: JSON.stringify({ url: 'https://nc', password: 'np' }) },
      { op: 'getWallet', now: T0 + 2 * MIN, id: 'account:w-1' },
      { op: 'list', now: T0 + 2 * MIN },
      { op: 'set', now: T0 + 3 * MIN, folderId: 'f-1', position: 2, provider: 'custom-s3', config: JSON.stringify({ secretKey: 'SK-pos2' }) },
      { op: 'set', now: T0 + 3 * MIN, folderId: 'f-10', position: 0, provider: 'custom-s3', config: JSON.stringify({ secretKey: 'SK-other-folder' }) },
      { op: 'prune', now: T0 + 4 * MIN, folderId: 'f-1', keep: ['f-1:0'] },
      { op: 'remove', now: T0 + 5 * MIN, folderId: 'f-1', position: 0 },
      { op: 'remove', now: T0 + 5 * MIN, folderId: 'f-1', position: 0 },
      { op: 'removeWallet', now: T0 + 5 * MIN, id: 'account:w-1' },
      { op: 'list', now: T0 + 5 * MIN },
      // Incoming records: older than the deletion note stays out, newer comes back.
      { op: 'incoming', now: T0 + 6 * MIN, records: JSON.stringify([{ id: 'f-1:0', folderId: 'f-1', position: 0, provider: 'custom-s3', secrets: { secretKey: 'old' }, updatedAt: iso(T0 + 4 * MIN) }]) },
      { op: 'incoming', now: T0 + 6 * MIN, records: JSON.stringify([{ id: 'f-1:0', folderId: 'f-1', position: 0, provider: 'custom-s3', secrets: { secretKey: 'new' }, updatedAt: iso(T0 + 6 * MIN) }]) },
      { op: 'incoming', now: T0 + 6 * MIN, records: JSON.stringify([{ id: 'f-3:0', folderId: 'f-3', position: 0, provider: 'webdav', secrets: { password: 'x' } }]) },
      { op: 'incoming', now: T0 + 6 * MIN, records: JSON.stringify([{ id: 'f-3:0', folderId: 'f-3', position: 0, provider: 'webdav', secrets: { password: 'y' }, updatedAt: 'kein Datum' }]) },
      { op: 'incomingRemove', now: T0 + 7 * MIN, removeIds: ['f-3:0', 'f-gibt-es-nicht:0'] },
      { op: 'get', now: T0 + 7 * MIN, folderId: 'f-1', position: 0 },
      { op: 'list', now: T0 + 7 * MIN },
    ],
  },
  {
    name: 'secrets-stored-shapes',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_cloud_folder_secrets', value: 'kein JSON' },
      { op: 'list', now: T0 },
      { op: 'set', now: T0, folderId: 'f-1', position: 0, provider: 'webdav', config: JSON.stringify({ password: 'pw' }) },
      { op: 'raw', now: T0, key: 'aregoland_cloud_folder_secrets', value: '{"id":"f-1:0"}' },
      { op: 'list', now: T0 },
      { op: 'get', now: T0, folderId: 'f-1', position: 0 },
      { op: 'set', now: T0 + MIN, folderId: 'f-1', position: 0, provider: 'webdav', config: JSON.stringify({ password: 'pw' }) },
      { op: 'raw', now: T0, key: 'aregoland_cloud_folder_secrets', value: 'null' },
      { op: 'get', now: T0, folderId: 'f-1', position: 0 },
      { op: 'raw', now: T0, key: 'aregoland_cloud_folder_secrets', value: '[{"id":"f-1:0","folderId":"f-1","position":0,"provider":"webdav"},{"id":"f-1:1","folderId":"f-1","position":"1"}]' },
      { op: 'get', now: T0, folderId: 'f-1', position: 0 },
      { op: 'prune', now: T0 + MIN, folderId: 'f-1', keep: [] },
      { op: 'list', now: T0 + MIN },
    ],
  },
  {
    name: 'backup-access',
    steps: [
      { op: 'accessGet', now: T0 },
      { op: 'accessKnown', now: T0, rotatedAt: iso(T0) },
      { op: 'accessSet', now: T0, access: JSON.stringify({ provider: 'webdav', config: { url: 'https://box', username: 'u', password: 'p' }, label: 'Box' }) },
      { op: 'accessGet', now: T0 },
      { op: 'accessKnown', now: T0, rotatedAt: null },
      { op: 'accessKnown', now: T0, rotatedAt: iso(T0 + MIN) },
      { op: 'raw', now: T0, key: 'aregoland_backup_cloud_access_at', value: iso(T0) },
      { op: 'accessKnown', now: T0, rotatedAt: iso(T0 + MIN) },
      { op: 'accessKnown', now: T0, rotatedAt: iso(T0 - MIN) },
      { op: 'accessKnown', now: T0, rotatedAt: '  ' },
      { op: 'accessKnown', now: T0, rotatedAt: 'kein Datum' },
      { op: 'raw', now: T0, key: 'aregoland_backup_cloud_access_at', value: 'kaputt' },
      { op: 'accessKnown', now: T0, rotatedAt: iso(T0 + MIN) },
      { op: 'accessIncoming', now: T0 + MIN, value: JSON.stringify({ provider: 'custom-s3', config: { endpoint: 'https://s3', secretKey: 'S' } }) },
      { op: 'accessGet', now: T0 + MIN },
      { op: 'accessClear', now: T0 + 2 * MIN },
      { op: 'accessGet', now: T0 + 2 * MIN },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_backup_cloud_access', value: '{"provider":5,"config":{}}' },
      { op: 'accessGet', now: T0 + 2 * MIN },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_backup_cloud_access', value: '{"provider":"webdav","config":null}' },
      { op: 'accessGet', now: T0 + 2 * MIN },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_backup_cloud_access', value: '{"provider":"webdav","config":[1],"label":7}' },
      { op: 'accessGet', now: T0 + 2 * MIN },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_backup_cloud_access', value: 'kaputt' },
      { op: 'accessGet', now: T0 + 2 * MIN },
      { op: 'full', now: T0 + 3 * MIN, on: true },
      { op: 'accessSet', now: T0 + 3 * MIN, access: JSON.stringify({ provider: 'webdav', config: { url: 'https://neu' } }) },
      { op: 'accessGet', now: T0 + 3 * MIN },
      { op: 'full', now: T0 + 3 * MIN, on: false },
      { op: 'accessGet', now: T0 + 3 * MIN },
    ],
  },
  {
    name: 'wallet',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: JSON.stringify([folder('top', null, 'Fotos'), folder('sub', 'top', 'Urlaub'), folder('subsub', 'sub', 'Strand'), folder('other', null, 'Docs')]) },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_files', value: JSON.stringify([file('a', 'top', 100), file('b', 'sub', 50.5), file('c', 'subsub', 25), file('d', 'other', 1000), file('e', 'sub', '7'), file('g', 'top', 999, { deletedAt: iso(T0) })]) },
      { op: 'any', now: T0 },
      { op: 'list', now: T0 },
      { op: 'createNextcloud', now: T0 + MIN, args: { label: '', url: ' https://Cloud.Example.org/index.php/apps/files ', username: '  me ', password: 'np', quotaBytes: 5e9 } },
      { op: 'createCred', now: T0 + 2 * MIN, provider: 'custom-s3', args: { label: 'Hetzner', config: JSON.stringify({ endpoint: 'nbg1.your-objectstorage.com', bucket: 'b', accessKey: 'AK', secretKey: 'SK', region: 'eu' }) } },
      { op: 'createCred', now: T0 + 3 * MIN, provider: 'webdav', args: { label: 'Box', config: JSON.stringify({ url: 'http://192.168.1.9/dav', username: 'u', password: '' }), quotaBytes: null } },
      { op: 'createCred', now: T0 + 3 * MIN, provider: 'webdav', args: { label: 'Offen', config: JSON.stringify({ url: 'http://example.com/dav', password: 'p' }) } },
      { op: 'createNextcloud', now: T0 + 3 * MIN, args: { label: 'NC', url: 'ftp://nc.example', username: 'x', password: 'p' } },
      { op: 'any', now: T0 + 3 * MIN },
      // A chain position that names the S3 account, and a PKCE account the wallet does not list.
      { op: 'chainRef', now: T0 + 4 * MIN, record: JSON.stringify({ id: 'top:0', updatedAt: iso(T0 + 4 * MIN), provider: 'custom-s3', config: { account_id: '$S3' } }) },
      { op: 'chainRef', now: T0 + 4 * MIN, record: JSON.stringify({ id: 'other:1', updatedAt: iso(T0 + 4 * MIN), provider: 'custom-s3', config: { account_id: '$S3' } }) },
      { op: 'chainRef', now: T0 + 4 * MIN, record: JSON.stringify({ id: ':2', updatedAt: iso(T0 + 4 * MIN), provider: 'custom-s3', config: { account_id: '$S3' } }) },
      { op: 'chainRef', now: T0 + 4 * MIN, record: JSON.stringify({ id: 'account:g-1', updatedAt: iso(T0 + 4 * MIN), provider: 'google-drive', label: 'G', config: { pkce: true } }) },
      { op: 'list', now: T0 + 4 * MIN },
      { op: 'edit', now: T0 + 4 * MIN, id: '$S3' },
      { op: 'edit', now: T0 + 4 * MIN, id: 'account:g-1' },
      { op: 'edit', now: T0 + 4 * MIN, id: 'account:nope' },
      { op: 'update', now: T0 + 5 * MIN, id: '$S3', args: { label: '', config: JSON.stringify({ endpoint: 'https://fsn1.example.com/', bucket: 'b2', accessKey: 'AK2', secretKey: '' }) } },
      { op: 'update', now: T0 + 5 * MIN, id: '$NC', args: { label: 'Nextcloud', config: JSON.stringify({ url: 'https://cloud.example.org/remote.php/dav/files/me/', username: ' me2 ', password: 'np2' }), quotaBytes: 1234.5 } },
      { op: 'update', now: T0 + 5 * MIN, id: '$NC', args: { label: 'X', config: JSON.stringify({ url: 'http://cloud.example.org' }) } },
      { op: 'update', now: T0 + 5 * MIN, id: 'account:g-1', args: { label: 'X', config: '{}' } },
      { op: 'edit', now: T0 + 5 * MIN, id: '$NC' },
      { op: 'test', now: T0 + 6 * MIN, id: '$S3' },
      { op: 'test', now: T0 + 6 * MIN, id: '$DAV' },
      { op: 'test', now: T0 + 6 * MIN, id: 'account:nope' },
      { op: 'quota', now: T0 + 7 * MIN, id: '$DAV', quotaBytes: 0 },
      { op: 'quota', now: T0 + 7 * MIN, id: '$DAV', quotaBytes: 99.5 },
      { op: 'quota', now: T0 + 7 * MIN, id: 'account:nope', quotaBytes: 1 },
      { op: 'list', now: T0 + 7 * MIN },
      { op: 'delete', now: T0 + 8 * MIN, id: '$NC' },
      { op: 'list', now: T0 + 8 * MIN },
      { op: 'any', now: T0 + 8 * MIN },
    ],
  },
];

export async function build() {
  const env = installEnv('cloud-providers-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const realFetch = globalThis.fetch;
  // The connection test writes one byte and deletes it again — the S3 server says yes.
  globalThis.fetch = (async () => new Response(null, { status: 200 })) as typeof fetch;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const urls = await import('../../../src/app/lib/cloud-provider-url');
    const sec = await import('../../../src/app/lib/cloud-folder-secret-sync');
    const acc = await import('../../../src/app/lib/cloud-access-sync');
    const wal = await import('../../../src/app/lib/cloud-provider-api');
    const idx = await import('../../../src/app/lib/cloud-index-sync');
    const store = await import('../../../src/app/lib/local-store');
    const engine = await import('../../../src/app/lib/sync-engine');
    const ds = await import('../../../src/app/lib/device-sync');
    const sent: string[] = [];
    (ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> }).broadcast = async (e: unknown) => {
      const ev = e as Record<string, unknown>;
      sent.push(JSON.stringify({ op: ev.op, pot: ev.pot, id: ev.id, item: ev.item, updatedAt: ev.updatedAt }));
    };
    // The engine wired, so the value pot of the backup access takes an incoming value.
    engine.initSyncEngine();
    await idx.initCloudIndexSync();
    await sec.initCloudFolderSecretSync();
    await acc.initCloudAccessSync();

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const guarded = async (fn: () => unknown) => {
      // A TypeError's wording is the engine's; a refusal's message is the answer.
      try { return await fn(); } catch (e) { return (e as Error).name === 'TypeError' ? { throws: 'TypeError' } : { throws: (e as Error).name, message: (e as Error).message }; }
    };
    // Account ids are random: the vectors name them by their place.
    const ids: Record<string, string> = {};
    const named = (v: unknown): unknown => (typeof v === 'string' && v.startsWith('$') ? ids[v] ?? v : v);
    const deep = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => named(x)));
    const SK = null as never;
    // The browser's parse of a URL with its scheme — the platform's part, which
    // the core's rules read (the Rust replay hands these in).
    const parse = (text: unknown) => {
      if (typeof text !== 'string' || !text) return null;
      try {
        const u = new URL(text);
        return { protocol: u.protocol, host: u.host, hostname: u.hostname, pathname: u.pathname };
      } catch { return null; }
    };
    const parseField = (provider: string, config: Record<string, unknown> | null | undefined) => {
      const f = urls.providerUrlField(provider);
      const v = f && config ? config[f] : undefined;
      return typeof v === 'string' ? parse(urls.ensureUrlScheme(v)) : null;
    };
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      clock = sc.steps[0].now;
      for (const k of Object.keys(ids)) delete ids[k];
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events.length = 0;
        sent.length = 0;
        const s = step as Record<string, never>;
        let ret: unknown;
        let parsed: unknown;
        switch (step.op) {
          case 'scheme': ret = (s.values as string[]).map((v) => urls.ensureUrlScheme(v)); break;
          case 'local': ret = (s.values as string[]).map((v) => urls.isLocalNetworkHost(v)); break;
          case 'problem':
            parsed = (s.pairs as [string, unknown][]).map(([, v]) => (typeof v === 'string' ? parse(urls.ensureUrlScheme(v)) : null));
            ret = (s.pairs as [string, unknown][]).map(([p, v]) => urls.providerUrlProblem(p, v));
            break;
          case 'nextcloudRoot':
            parsed = (s.values as string[]).map((v) => parse(urls.ensureUrlScheme(v)));
            ret = (s.values as string[]).map((v) => urls.normalizeNextcloudUrl(v));
            break;
          case 'field': ret = (s.values as string[]).map((v) => urls.providerUrlField(v)); break;
          case 'configProblem':
            parsed = (s.pairs as [string, Record<string, unknown>][]).map(([p, c]) => parseField(p, c));
            ret = (s.pairs as [string, Record<string, unknown>][]).map(([p, c]) => urls.providerConfigUrlProblem(p, c));
            break;
          case 'fields': ret = (s.values as string[]).map((p) => sec.FOLDER_PROVIDER_SECRET_FIELDS[p] ?? null); break;
          case 'extract': ret = (s.pairs as [string, never][]).map(([p, c]) => sec.extractProviderSecrets(p, c)); break;
          case 'strip': ret = (s.pairs as [string, string][]).map(([p, c]) => JSON.stringify(sec.stripProviderSecretFields(p, JSON.parse(c)))); break;
          case 'set': ret = await guarded(() => sec.setFolderProviderSecret(s.folderId, s.position, s.provider, JSON.parse(s.config))); break;
          case 'setWallet': ret = await guarded(() => sec.setWalletAccountSecret(s.id, s.provider, JSON.parse(s.config))); break;
          case 'get': ret = await guarded(() => JSON.stringify(sec.getFolderProviderSecret(s.folderId, s.position) ?? null)); break;
          case 'getWallet': ret = await guarded(() => JSON.stringify(sec.getWalletAccountSecret(s.id) ?? null)); break;
          case 'list': {
            if (sc.name === 'wallet') {
              ret = await guarded(async () => JSON.stringify(await wal.listProviderAccounts('owner-1')));
            } else {
              ret = await guarded(() => JSON.stringify(sec.readFolderProviderSecrets()));
            }
            break;
          }
          case 'prune': ret = await guarded(() => sec.pruneFolderProviderSecrets(s.folderId, new Set(s.keep as string[]))); break;
          case 'remove': ret = await guarded(() => sec.removeFolderProviderSecret(s.folderId, s.position)); break;
          case 'removeWallet': ret = await guarded(() => sec.removeWalletAccountSecret(s.id)); break;
          case 'incoming':
            ret = await guarded(() => engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: { cloud_folder_secret: JSON.parse(s.records) }, ts: iso(clock) } as never, 'cloud'));
            break;
          case 'incomingRemove':
            ret = await guarded(() => engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: {}, removes: { cloud_folder_secret: (s.removeIds as string[]).map((id) => ({ id, at: clock })) }, ts: iso(clock) } as never, 'cloud'));
            break;
          case 'accessGet': ret = JSON.stringify(acc.getBackupCloudAccess() ?? null); break;
          case 'accessKnown':
            if (s.rotatedAt === null) localStorage.removeItem('aregoland_account_secret_rotated_at');
            else localStorage.setItem('aregoland_account_secret_rotated_at', s.rotatedAt);
            ret = acc.isBackupCloudAccessKnownToRemovedDevice();
            break;
          case 'accessSet': ret = await guarded(() => acc.setBackupCloudAccess(JSON.parse(s.access))); break;
          case 'accessClear': ret = await guarded(() => acc.clearBackupCloudAccess()); break;
          case 'accessIncoming':
            ret = await guarded(() => engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: { cloud_access: [{ id: 'v', value: JSON.parse(s.value), updatedAt: iso(clock) }] }, ts: iso(clock) } as never, 'cloud'));
            break;
          case 'any': ret = wal.hasProviderAccounts(); break;
          case 'createNextcloud': {
            parsed = parse(urls.ensureUrlScheme((s.args as { url: string }).url));
            ret = await guarded(async () => {
              const a = await wal.createNextcloudAccount(SK, 'owner-1', s.args);
              ids[`$${Object.keys(ids).length === 0 ? 'NC' : `A${Object.keys(ids).length}`}`] = a.id;
              return JSON.stringify(a);
            });
            break;
          }
          case 'createCred': {
            parsed = parseField(s.provider, JSON.parse((s.args as { config: string }).config));
            ret = await guarded(async () => {
              const args = s.args as { config: string };
              const a = await wal.createCredProviderAccount(SK, 'owner-1', s.provider, { ...args, config: JSON.parse(args.config) } as never);
              ids[s.provider === 'custom-s3' ? '$S3' : '$DAV'] = a.id;
              return JSON.stringify(a);
            });
            break;
          }
          case 'chainRef': ret = await guarded(() => idx.saveAndBroadcastRecord('providerAccountRef', deep(JSON.parse(s.record)) as never)); break;
          case 'edit': ret = JSON.stringify(wal.getWalletAccountForEdit(named(s.id) as string) ?? null); break;
          case 'update':
            parsed = parseField(named(s.id) === ids.$NC ? 'nextcloud' : named(s.id) === ids.$S3 ? 'custom-s3' : 'webdav', JSON.parse((s.args as { config: string }).config));
            ret = await guarded(async () => JSON.stringify(await wal.updateWalletAccount(SK, 'owner-1', named(s.id) as string, { ...(s.args as object), config: JSON.parse((s.args as { config: string }).config) } as never))); break;
          case 'test': ret = await guarded(async () => JSON.stringify(await wal.testProviderAccount(SK, 'owner-1', named(s.id) as string))); break;
          case 'quota': ret = await guarded(async () => JSON.stringify(await wal.updateProviderQuota(SK, 'owner-1', named(s.id) as string, s.quotaBytes))); break;
          case 'delete': ret = await guarded(() => wal.deleteProviderAccount(SK, 'owner-1', named(s.id) as string)); break;
          case 'full': setFull(step.on as boolean); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`cloud-providers vectors: no op ${step.op}`);
        }
        out.push({ ...step, ...(parsed === undefined ? {} : { parsed }), ids: { ...ids }, ret: ret === undefined ? null : ret, events: [...events], sent: [...sent], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: "the storage providers of the user cloud: URL rules, provider secrets, backup cloud access, the wallet (3835h, card 10)",
      scenarios,
    };
  } finally {
    restoreClock();
    Storage.prototype.setItem = realSet;
    globalThis.fetch = realFetch;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cloud-providers: a scenario is missing');
  const wallet = doc.scenarios.find((s) => s.name === 'wallet');
  if (!wallet?.steps.some((s) => s.op === 'createCred' && typeof s.ret === 'object' && s.ret !== null && 'throws' in (s.ret as object))) problems.push('cloud-providers: a password over plain http to the internet became an account');
  return problems;
}
