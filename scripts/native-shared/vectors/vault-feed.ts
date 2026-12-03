/**
 * Vault feed vectors (N2, 3828e; card 13 13.8, card 0.134): what a full
 * device gives its vault devices, what it takes from them and what it
 * believes about them, written by the web app's own functions —
 *
 *   * the snapshot the feed seals (`vault-feed.ts` `sendSnapshot`: the
 *     entries through `vaultItems`, the own filters through `snapshotFilters`
 *     over the entries' ids, the menu's hidden filters, the passkeys) for
 *     stored vaults of every kind — notes, cards in a filter, foreign members,
 *     broken rows — at a fixed `at`;
 *   * the gate (`acceptFromVaultDevice`) over frames a vault device may send;
 *   * the vault devices as the server declares them (`listVaultDevices` over
 *     `/identity/list` answers, through a stand-in fetch);
 *   * an extension's pairing code (`parseVaultDeviceQr`: its label cut and
 *     cleaned, a wrong key or id refused) and the browser its label names
 *     (`vaultDeviceBrowser`).
 *
 * Since 3828e the snapshot's content, the gate and the declarations run on
 * the core; `check` builds every snapshot again through the core and the file
 * must stay the web app's behaviour from before the switch
 * (`core/tests/vectors_vault_feed.rs`). Since 4460ab `vaultItems` and
 * `snapshotFilters` stand below as the oracle, verbatim, and the gate reads
 * the frames with the extension's `parseVaultFrame` (`extension/src/
 * vault-frames.ts`) — so the core holds the extension's reading too.
 */
import { deriveDeviceIdFromJwk } from '../../../src/app/auth/crypto';
import { FIXED_NOW, installEnv, p256FromScalar, pattern } from './env';

const text = (v: unknown) => JSON.stringify(v);
const AT = FIXED_NOW + 1234;
const EUDI = 'eudi-hash-3828e-feed';
const TOKEN = 'b7e2'.repeat(16);

const iso = '2026-10-21T12:00:00.000Z';
const entry = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, tone: 'teal', createdAt: iso, updatedAt: iso, ...extra });
const otp = { secret: 'JBSWY3DPEHPK3PXP', account: 'a', issuer: 'I', algorithm: 'SHA1', digits: 6, period: 30 };
const filt = (id: string, name: string, entryIds: string[]) => ({ id, name, entryIds, createdAt: iso, updatedAt: iso });
const pk = (id: string, entryId: string) => ({ id, entryId, rpId: 'github.com', userName: 'aras', userHandle: 'dXNlcg', privateKey: { kty: 'EC', crv: 'P-256', d: 'ZA', x: 'eA', y: 'eQ' }, createdAt: iso, createdOn: 'Pixel', updatedAt: iso });
const card = (id: string) => ({ id, kind: 'card', name: 'Karte', code: { value: 'x', format: 'qr' }, tone: 'blue', createdAt: iso, updatedAt: iso });

interface Vault { name: string; entries?: string | null; filters?: string | null; menu?: string | null; passkeys?: string | null; cards?: string | null }
const VAULTS: Vault[] = [
  { name: 'empty' },
  {
    name: 'everything',
    entries: text([
      entry('gh', 'GitHub', { username: 'aras', password: 'geheim', url: 'github.com', note: 'PIN 1234 — nur hier', otp }),
      entry('bank', 'Bank', { note: '', password: 'p' }),
      entry('n-first', 'Order', { note: 'x', zz: { b: 1 }, username: 'u' }),
    ]),
    filters: text([filt('f1', 'Arbeit', ['gh', 'card-1', 'gone', 'bank', 'gh']), filt('f2', 'Nur Karten', ['card-1'])]),
    menu: text({ hidden: ['codes', 'tickets', 'all'] }),
    passkeys: text([pk('cred-1', 'gh'), pk('cred-2', 'gone')]),
    cards: text([card('card-1')]),
  },
  {
    name: 'broken-rows',
    entries: '[{"id":"a","name":"A","tone":"teal","createdAt":"c","updatedAt":"u","note":"\\ud800"},{"id":"b","name":"B","tone":"red","createdAt":"c","updatedAt":"u"},null]',
    filters: '[{"id":"f","name":"F","entryIds":["a","b"],"createdAt":"c","updatedAt":"u"},{"id":"g","name":" ","entryIds":[],"createdAt":"c","updatedAt":"u"}]',
    menu: 'kaputt',
    passkeys: '[{"id":"bad/id","entryId":"a"}]',
  },
  { name: 'only-filters', filters: text([filt('f', 'Leer', ['x', 'y'])]), menu: text({ hidden: ['passkeys'] }) },
];

const FRAMES: string[] = [
  '{"v":1,"t":"want"}',
  '{"t":"want","v":1}',
  '{"v":1,"t":"want","extra":true}',
  '{"v":1.0,"t":"want"}',
  '{"v":"1","t":"want"}',
  '{"v":2,"t":"want"}',
  '{"v":1,"t":"WANT"}',
  '{"v":1,"t":"key","env":"enc:pw1:x"}',
  '{"v":1,"t":"snap","iv":"a","ct":"b"}',
  '{"v":1,"t":"snap","iv":"a"}',
  '{"v":1}',
  '{"t":"want"}',
  '[{"v":1,"t":"want"}]',
  'null',
  '"want"',
  'want',
  '',
  ' {"v":1,"t":"want"} ',
  '{"v":1,"t":"want"}x',
];

const ANSWERS: unknown[] = [
  { vault_devices: [] },
  {
    vault_devices: [
      { device_id: 'ext-1', device_name: 'Chrome auf Windows', public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, created_at: '2026-10-01T10:00:00Z', last_seen_at: '2026-10-20T09:00:00Z', extra: 1 },
      { device_id: 'ext-2' },
      { device_id: 'ext-3', device_name: 7, public_key_jwk: 'jwk', created_at: null, last_seen_at: 5 },
      { device_id: 'ext-4', public_key_jwk: ['x'], device_name: '' },
      { device_id: 5, device_name: 'Zahl' },
      { device_name: 'ohne id' },
      null,
      'ext-5',
      ['ext-6'],
    ],
  },
  { vault_devices: { 'ext-1': {} } },
  { vault_devices: null },
  { other: [] },
  [],
  'text',
  7,
  null,
];

function raw65(seed: number): Uint8Array {
  const { publicJwk } = p256FromScalar(pattern(32, seed));
  const b = (s: string) => Buffer.from(s, 'base64url');
  return new Uint8Array(Buffer.concat([Buffer.from([4]), b(publicJwk.x!), b(publicJwk.y!)]));
}
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

const LABELS: Array<string | number[]> = [
  'Chrome auf Windows',
  'Firefox auf Linux',
  'Microsoft Edge',
  'Brave (Chromium)',
  '',
  'a'.repeat(70),
  'Ä'.repeat(59) + '😀',
  'Tab\there\nnew\u0000line\u001f\u007f',
  [0xef, 0xbb, 0xbf, 0x41, 0x42],
  [0x61, 0xff, 0x62, 0xc3, 0x28],
];

const BROWSER_LABELS = ['Chrome auf Windows', 'FIREFOX', 'firefox chrome', 'Edge', 'microsoft edge chromium', 'Brave', 'Safari', '', 'chromium', 'ﬁrefox', 'Fırefox', 'CHROME'];

/**
 * The web's snapshot pieces as `vault-material.ts` held them until 4460ab
 * (the app has asked card 13's part `feed` since 3828e; these are the
 * vectors' oracle, kept verbatim).
 */
function vaultItems<T extends { note?: unknown }>(entries: T[]): Omit<T, 'note'>[] {
  return entries.map(({ note: _note, ...rest }) => rest);
}
function snapshotFilters(filters: { id: string; name: string; entryIds: string[] }[], entryIds: ReadonlySet<string>) {
  return filters.map((f) => ({ id: f.id, name: f.name, entryIds: f.entryIds.filter((id) => entryIds.has(id)) }));
}

export async function build() {
  const env = installEnv('vault-feed-vectors-3828e');
  const g = globalThis as Record<string, unknown>;
  const realFetch = g.fetch;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu' } });
  const realError = console.error;
  console.error = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards().catch(() => undefined);
    const E = await import('../../../src/app/lib/passwords/entries');
    const F = await import('../../../src/app/lib/passwords/vault-filters');
    const P = await import('../../../src/app/lib/passwords/passkeys');
    // 4460ab: the gate as the extension's frame reader sees it (`acceptFromVaultDevice`
    // left the app, which asks the core) — the same body: only a `want` frame.
    const { parseVaultFrame } = await import('../../../extension/src/vault-frames');
    const api = await import('../../../src/app/lib/passwords/vault-device-api');
    const pairing = await import('../../../src/app/lib/passwords/vault-pairing');
    const token = await import('../../../src/app/auth/session-token');
    const { resetLocalWriteState } = await import('../../../src/app/lib/local-store');
    const storage = env.storage;

    const put = (k: string, v: string | null | undefined) => { if (v === null || v === undefined) storage.removeItem(k); else storage.setItem(k, v); };
    const snapshots = [];
    for (const vault of VAULTS) {
      storage.clear();
      resetLocalWriteState();
      put('aregoland_passwords', vault.entries);
      put('aregoland_vault_filters', vault.filters);
      put('aregoland_vault_filter_menu', vault.menu);
      put('aregoland_vault_passkeys', vault.passkeys);
      put('aregoland_vault_cards', vault.cards);
      // As `sendSnapshot` builds it.
      const entries = E.loadPasswordEntries();
      const snapshot = {
        v: 1,
        at: AT,
        items: vaultItems(entries),
        filters: snapshotFilters(F.loadVaultFilters(), new Set(entries.map((e) => e.id))),
        hiddenFilters: F.loadFilterMenu().hidden,
        passkeys: P.loadPasskeys(),
      };
      snapshots.push({ ...vault, at: AT, snapshot: text(snapshot) });
    }
    storage.clear();
    resetLocalWriteState();

    const frames = FRAMES.map((f) => ({ frame: f, accepted: parseVaultFrame(f)?.t === 'want' }));

    storage.setItem('aregoland_eudi_hash', EUDI);
    token.setSessionToken(TOKEN);
    const devices = [];
    for (const answer of ANSWERS) {
      g.fetch = async () => new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
      devices.push({ answer: text(answer), devices: text(await api.listVaultDevices()) });
    }
    g.fetch = async () => new Response('nope', { status: 500 });
    const refused = text(await api.listVaultDevices());
    token.clearSessionToken();
    storage.clear();

    const raw = raw65(31);
    const { jwkFromRawPoint } = await import('../../../src/app/lib/device-pairing');
    const deviceId = await deriveDeviceIdFromJwk(jwkFromRawPoint(raw)!);
    const { stampAregoCode } = await import('../../../src/app/lib/arego-code');
    const codes = [];
    for (const l of LABELS) {
      const bytes = typeof l === 'string' ? new TextEncoder().encode(l) : new Uint8Array(l);
      const code = stampAregoCode('vault', `${deviceId}:${b64url(raw)}:${b64url(bytes)}`);
      codes.push({ labelBytes: Buffer.from(bytes).toString('hex'), code, parsed: text(await pairing.parseVaultDeviceQr(code)) });
    }
    const otherRaw = raw65(32);
    const broken = [
      stampAregoCode('vault', `${deviceId}:${b64url(otherRaw)}:${b64url(new TextEncoder().encode('fremder Schlüssel'))}`),
      stampAregoCode('vault', `${deviceId.slice(0, -1)}x:${b64url(raw)}:QQ`),
      stampAregoCode('vault', `${deviceId}:${b64url(raw)}`),
      stampAregoCode('vault', `${deviceId}:${b64url(raw.slice(1))}:QQ`),
      stampAregoCode('vault', `:${b64url(raw)}:QQ`),
      stampAregoCode('vault', `${deviceId}:${b64url(raw)}:%%%`),
      stampAregoCode('contact', `${deviceId}:${b64url(raw)}:QQ`),
      'kein Code',
    ].map((code) => ({ code, parsed: 'pending' as unknown }));
    for (const b of broken) b.parsed = text(await pairing.parseVaultDeviceQr(b.code));
    const browsers = BROWSER_LABELS.map((label) => ({ label, browser: pairing.vaultDeviceBrowser(label) }));

    return {
      about: 'the vault feed: the snapshot a full device seals for its vault devices, the one frame a vault device may send, the vault devices as the server declares them, an extension\'s pairing code and its browser (3828e)',
      snapshots,
      frames,
      devices,
      refused,
      codes,
      broken,
      browsers,
    };
  } finally {
    console.error = realError;
    g.fetch = realFetch;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation);
    else delete g.location;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.snapshots.length !== VAULTS.length) problems.push('vault-feed: a vault is missing');
  const everything = JSON.parse(doc.snapshots[1].snapshot) as { items: Array<Record<string, unknown>> };
  if (everything.items.some((i) => 'note' in i)) problems.push('vault-feed: a note went into the snapshot');
  // The feed's code path (the core) gives the snapshot and the gate the web
  // app's own functions gave (`vaultItems`, `snapshotFilters`, `acceptFromVaultDevice`).
  const env = installEnv('vault-feed-vectors-3828e-check');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { resetLocalWriteState } = await import('../../../src/app/lib/local-store');
    const storage = env.storage;
    const put = (k: string, v: string | null | undefined) => { if (v === null || v === undefined) storage.removeItem(k); else storage.setItem(k, v); };
    for (const s of doc.snapshots) {
      storage.clear();
      resetLocalWriteState();
      put('aregoland_passwords', s.entries);
      put('aregoland_vault_filters', s.filters);
      put('aregoland_vault_filter_menu', s.menu);
      put('aregoland_vault_passkeys', s.passkeys);
      put('aregoland_vault_cards', s.cards);
      const got = core.queryCard<string>(core.CoreCard.Passwords, { feed: { q: 'snapshot', at: s.at } });
      if (got !== s.snapshot) problems.push(`vault-feed: the core's snapshot of "${s.name}" differs from the web's`);
    }
    for (const f of doc.frames) {
      if (core.queryCard<boolean>(core.CoreCard.Passwords, { feed: { q: 'accept', frame: f.frame } }) !== f.accepted) {
        problems.push(`vault-feed: the core's gate answers ${JSON.stringify(f.frame)} differently`);
      }
    }
    storage.clear();
    resetLocalWriteState();
  } catch (e) {
    problems.push(`vault-feed: the core's feed did not run — ${(e as Error).message}`);
  } finally {
    env.restore();
  }
  return problems;
}
