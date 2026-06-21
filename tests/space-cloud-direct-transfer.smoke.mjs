// Aufgabe 524bv — Smoke-Test für den client-direkten Byte-Transfer der HAUS-Wolke
// (Brücken-Modell, Weg B). Der echte Modul-Code hängt an localStorage + den
// Eigenbau-Adaptern (cloud-storage-adapter) — in Node nicht nachstellbar. Dieser
// Test bildet (wie die sibling-Smokes) die NEUE reine Logik 1:1 nach:
//
//   1) extractNonSecretConfig: das Komplement zu extractProviderSecrets — alle
//      Config-Felder OHNE die geheimen (leere Werte fallen raus).
//   2) getSpaceFolderProviderFullConfig: non-secret Config + Secrets gemerged,
//      Secret gewinnt bei Kollision; kein Record (= keine Brücke) -> null.
//   3) buildSpaceDirectAdapter-Gating: nur ein direkt-fähiger Provider MIT voller
//      Config liefert einen Adapter; non-Brücke (config null) oder nicht-direkt-
//      fähig (sftp/onedrive) -> null = Server-/Relay-Fallback.
//   4) Provider-voll-Erkennung (507/413) -> nächster Kandidat.
//
// Lauf:  node tests/space-cloud-direct-transfer.smoke.mjs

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

const SECRET_FIELDS = { 'custom-s3': ['secretKey'], 'webdav': ['password'] };

// 1) extractNonSecretConfig (Nachbau) ────────────────────────────────────────
function extractNonSecretConfig(provider, config) {
  if (!config || typeof config !== 'object') return undefined;
  const secret = new Set(SECRET_FIELDS[provider] ?? []);
  const out = {};
  for (const [k, v] of Object.entries(config)) {
    if (secret.has(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
expect('non-secret: s3 ohne secretKey',
  extractNonSecretConfig('custom-s3', { endpoint: 'e', region: 'r', bucket: 'b', accessKey: 'a', secretKey: 'S' }),
  { endpoint: 'e', region: 'r', bucket: 'b', accessKey: 'a' });
expect('non-secret: webdav ohne password',
  extractNonSecretConfig('webdav', { url: 'u', username: 'n', password: 'P' }),
  { url: 'u', username: 'n' });
expect('non-secret: leere Felder fallen raus',
  extractNonSecretConfig('custom-s3', { endpoint: 'e', region: '', bucket: 'b', secretKey: 'S' }),
  { endpoint: 'e', bucket: 'b' });

// 2) getSpaceFolderProviderFullConfig (Nachbau: config + secrets) ─────────────
function fullConfig(rec) {
  if (!rec) return null;
  return { ...(rec.config ?? {}), ...rec.secrets };
}
expect('full: merge non-secret + secret',
  fullConfig({ config: { endpoint: 'e', bucket: 'b', accessKey: 'a' }, secrets: { secretKey: 'S' } }),
  { endpoint: 'e', bucket: 'b', accessKey: 'a', secretKey: 'S' });
expect('full: keine Brücke (kein Record) -> null', fullConfig(null), null);
expect('full: Secret gewinnt bei Kollision',
  fullConfig({ config: { secretKey: 'masked' }, secrets: { secretKey: 'real' } }),
  { secretKey: 'real' });

// 3) buildSpaceDirectAdapter-Gating (Nachbau) ────────────────────────────────
const DIRECT = new Set(['custom-s3', 's3', 'webdav', 'nextcloud', 'google-drive']);
function isDirectTransferSupported(provider) { return DIRECT.has(provider); }
// fakeResolve: liefert nur dann einen "Adapter", wenn die Pflichtfelder da sind.
function fakeResolve(provider, config) {
  if (provider === 'custom-s3' || provider === 's3') {
    return config.endpoint && config.bucket && config.accessKey && config.secretKey ? { kind: provider } : null;
  }
  if (provider === 'webdav' || provider === 'nextcloud') {
    return config.url && config.username && config.password ? { kind: provider } : null;
  }
  return null;
}
function buildSpaceDirectAdapter(provider, rec) {
  if (!isDirectTransferSupported(provider)) return null;
  const cfg = fullConfig(rec);
  if (!cfg) return null;
  return fakeResolve(provider, cfg);
}
const s3Rec = { config: { endpoint: 'e', bucket: 'b', accessKey: 'a' }, secrets: { secretKey: 'S' } };
expect('adapter: Brücke + S3 voll -> Adapter', buildSpaceDirectAdapter('custom-s3', s3Rec), { kind: 'custom-s3' });
expect('adapter: non-Brücke (kein Record) -> null', buildSpaceDirectAdapter('custom-s3', null), null);
expect('adapter: nicht-direkt-fähig (sftp) -> null', buildSpaceDirectAdapter('sftp', s3Rec), null);
expect('adapter: nicht-direkt-fähig (onedrive) -> null', buildSpaceDirectAdapter('onedrive', s3Rec), null);
expect('adapter: S3 ohne secretKey (kein Geheimnis synct) -> null',
  buildSpaceDirectAdapter('custom-s3', { config: { endpoint: 'e', bucket: 'b', accessKey: 'a' }, secrets: {} }), null);

// 4) Provider-voll-Erkennung ─────────────────────────────────────────────────
function isProviderFullStatusSpace(status) { return status === 507 || status === 413; }
expect('voll: 507', isProviderFullStatusSpace(507), true);
expect('voll: 413', isProviderFullStatusSpace(413), true);
expect('voll: 500 nein', isProviderFullStatusSpace(500), false);

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE GRÜN');
process.exit(failed ? 1 : 0);
