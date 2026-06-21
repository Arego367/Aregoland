// Aufgabe 548g — Smoke-Test für die client-direkte Anbieter-Wallet
// (cloud-provider-api.ts + cloud-folder-secret-sync.ts). Der echte Code hängt an
// localStorage + device-sync-P2P — in Node nicht nachstellbar. Dieser Test bildet
// (wie die sibling-Smokes) die NEUE reine Logik 1:1 nach:
//
//   1) Anlegen: Secret-Felder wandern in den Geheimnis-Store, der Rest (non-secret)
//      in den providerAccountRef-Index. NextCloud-Passwort gilt als Secret.
//   2) account_id-Deref: eine Ordner-Ketten-Position mit { account_id } hydratisiert
//      die volle Adapter-Config aus Konto-Config + Konto-Geheimnis.
//   3) „Genutzt in Ordnern" + Belegt: Ketten-Positionen, die ein Konto per
//      account_id referenzieren, ergeben die Ordner-Liste; Belegt = Summe der
//      Datei-Größen in diesen Ordnern UND ihren Unterordnern (vererbte Kette).
//   4) Löschen: Index-Record UND Geheimnis verschwinden.
//
// Lauf:  node tests/cloud-wallet-accounts.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── 1:1-Nachbau der Secret-Feld-Logik (cloud-folder-secret-sync.ts) ───────────
const SECRET_FIELDS = {
  'custom-s3': ['secretKey'],
  'webdav': ['password'],
  'nextcloud': ['password'],
};
function extractProviderSecrets(provider, config) {
  const fields = SECRET_FIELDS[provider];
  if (!fields || !config || typeof config !== 'object') return null;
  const out = {};
  let any = false;
  for (const f of fields) {
    const v = config[f];
    if (v !== undefined && v !== null && v !== '') { out[f] = v; any = true; }
  }
  return any ? out : null;
}
function stripProviderSecretFields(provider, config) {
  const fields = SECRET_FIELDS[provider];
  if (!fields) return { ...config };
  const out = {};
  for (const [k, v] of Object.entries(config)) {
    if (!fields.includes(k)) out[k] = v;
  }
  return out;
}

// ── Mini-Stores (providerAccountRef-Index + Geheimnis-Store) ──────────────────
const ACCOUNT_PREFIX = 'account:';
let uuidCounter = 0;
function makeWorld() { return { index: [], secrets: [] }; }

function createWalletAccount(world, provider, label, fullConfig, quotaBytes) {
  const id = `${ACCOUNT_PREFIX}acc-${++uuidCounter}`;
  const config = stripProviderSecretFields(provider, fullConfig);
  world.index.push({ id, provider, label, config, quotaBytes: quotaBytes ?? null });
  const secrets = extractProviderSecrets(provider, fullConfig);
  if (secrets) world.secrets.push({ id, secrets });
  return id;
}
function getWalletAccountSecret(world, accountId) {
  const rec = world.secrets.find((r) => r.id === accountId);
  return rec ? rec.secrets : null;
}
function deleteWalletAccount(world, accountId) {
  world.index = world.index.filter((r) => r.id !== accountId);
  world.secrets = world.secrets.filter((r) => r.id !== accountId);
}

// account_id-Deref (Spiegel von buildFolderDirectAdapter): aus { account_id }
// die volle Adapter-Config bauen.
function hydrateConfig(world, positionConfig) {
  const accId = positionConfig.account_id;
  if (typeof accId !== 'string') return null;
  const acc = world.index.find((r) => r.id === accId);
  if (!acc) return null;
  return { provider: acc.provider, config: { ...(acc.config || {}), ...(getWalletAccountSecret(world, accId) ?? {}) } };
}

// ── 1) Anlegen: Secret-Split ──────────────────────────────────────────────────
{
  const w = makeWorld();
  const s3 = createWalletAccount(w, 'custom-s3', 'Hetzner',
    { endpoint: 'https://s3.x', bucket: 'b', accessKey: 'AK', secretKey: 'SK' }, null);
  const s3rec = w.index.find((r) => r.id === s3);
  expect('s3: secretKey NICHT im Index', s3rec.config.secretKey, undefined);
  expect('s3: non-secret im Index', [s3rec.config.endpoint, s3rec.config.bucket, s3rec.config.accessKey],
    ['https://s3.x', 'b', 'AK']);
  expect('s3: secretKey im Geheimnis-Store', getWalletAccountSecret(w, s3), { secretKey: 'SK' });

  const nc = createWalletAccount(w, 'nextcloud', 'Privat',
    { url: 'https://nc.x', username: 'me', password: 'APPPW' }, 5);
  const ncrec = w.index.find((r) => r.id === nc);
  expect('nextcloud: password NICHT im Index', ncrec.config.password, undefined);
  expect('nextcloud: url/username im Index', [ncrec.config.url, ncrec.config.username], ['https://nc.x', 'me']);
  expect('nextcloud: password im Geheimnis-Store', getWalletAccountSecret(w, nc), { password: 'APPPW' });
  expect('nextcloud: quota übernommen', ncrec.quotaBytes, 5);
}

// ── 2) account_id-Deref ───────────────────────────────────────────────────────
{
  const w = makeWorld();
  const s3 = createWalletAccount(w, 'custom-s3', 'Hetzner',
    { endpoint: 'https://s3.x', bucket: 'b', accessKey: 'AK', secretKey: 'SK' }, null);
  const hydrated = hydrateConfig(w, { account_id: s3 });
  expect('Deref: Provider', hydrated.provider, 'custom-s3');
  expect('Deref: volle Config inkl. Secret', hydrated.config,
    { endpoint: 'https://s3.x', bucket: 'b', accessKey: 'AK', secretKey: 'SK' });
  expect('Deref: unbekanntes Konto -> null', hydrateConfig(w, { account_id: 'account:nope' }), null);
  expect('Deref: ohne account_id -> null', hydrateConfig(w, { url: 'inline' }), null);
}

// ── 3) „Genutzt in Ordnern" + Belegt (mit Unterordner-Vererbung) ─────────────
{
  // Index-Records: Wallet-Konto + Ketten-Positionen (folderId:pos) + Ordner + Dateien.
  const w = makeWorld();
  const acc = createWalletAccount(w, 'custom-s3', 'A', { endpoint: 'e', bucket: 'b', accessKey: 'a', secretKey: 's' }, null);
  // Kette am Top-Ordner f1 referenziert das Konto; f2 ist Unterordner von f1.
  const chain = [{ id: 'f1:0', config: { account_id: acc } }];
  const folders = [
    { id: 'f1', parentFolderId: null, name: 'Wurzel' },
    { id: 'f2', parentFolderId: 'f1', name: 'Unter' },
    { id: 'f9', parentFolderId: null, name: 'Fremd' },
  ];
  const files = [
    { folderId: 'f1', sizeBytes: 100, deletedAt: null },
    { folderId: 'f2', sizeBytes: 50, deletedAt: null },
    { folderId: 'f2', sizeBytes: 30, deletedAt: '2026-06-21T00:00:00Z' }, // gelöscht zählt nicht
    { folderId: 'f9', sizeBytes: 999, deletedAt: null },                  // fremder Ordner zählt nicht
  ];

  // accountFolderUsage: account_id -> Set<folderId> der Ketten-Eigner.
  const byAccount = new Map();
  for (const r of chain) {
    const folderId = r.id.slice(0, r.id.lastIndexOf(':'));
    const aid = r.config.account_id;
    if (!byAccount.has(aid)) byAccount.set(aid, new Set());
    byAccount.get(aid).add(folderId);
  }
  const owners = byAccount.get(acc);
  expect('Usage: Ordner-Eigner', [...owners], ['f1']);

  // expandWithDescendants
  const childrenOf = new Map();
  for (const f of folders) {
    if (f.parentFolderId) {
      if (!childrenOf.has(f.parentFolderId)) childrenOf.set(f.parentFolderId, []);
      childrenOf.get(f.parentFolderId).push(f.id);
    }
  }
  const scope = new Set(owners);
  const stack = [...owners];
  while (stack.length) {
    const cur = stack.pop();
    for (const c of childrenOf.get(cur) ?? []) if (!scope.has(c)) { scope.add(c); stack.push(c); }
  }
  expect('Scope: inkl. Unterordner', [...scope].sort(), ['f1', 'f2']);

  let used = 0;
  for (const f of files) { if (!f.deletedAt && scope.has(f.folderId)) used += f.sizeBytes; }
  expect('Belegt: f1(100)+f2(50), ohne gelöscht/fremd', used, 150);
}

// ── 4) Löschen entfernt Index + Geheimnis ─────────────────────────────────────
{
  const w = makeWorld();
  const acc = createWalletAccount(w, 'webdav', 'W', { url: 'u', username: 'n', password: 'P' }, null);
  expect('vor Löschen: Geheimnis da', getWalletAccountSecret(w, acc), { password: 'P' });
  deleteWalletAccount(w, acc);
  expect('nach Löschen: Index leer', w.index.length, 0);
  expect('nach Löschen: Geheimnis weg', getWalletAccountSecret(w, acc), null);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE GRÜN');
process.exit(failed ? 1 : 0);
