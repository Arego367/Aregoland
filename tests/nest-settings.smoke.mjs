// Smoke: Nest-App-Einstellungen über den gekoppelten Kanal (Aufgabe 588b).
// Prüft GET/PUT /nest/settings (Bearer-Auth aus dem Konto-Geheimnis, 662,
// verschlüsselter Body), das Setzen von Geräte-Name + Speicher-Limit zur
// Laufzeit, und den Default „kein Limit = freier Platz der Platte"
// (setLimit/quotaStatus). Ohne Konto-Geheimnis startet der Server nicht.

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv } from 'node:crypto';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nest-settings-'));
const SECRET = 'account-secret-test-588b';

/** Verschlüsselt ein JSON-Patch wie der Web-Crypto-Client: iv(12)||ct||tag(16). */
function sealBody(key, obj) {
  const iv = Buffer.alloc(12, 7);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]);
}

async function main() {
  const backend = createFsStorage(dir);
  const store = openNestStore(dir);

  // ── 1. Laufzeit-Limit + Disk-Default (ohne HTTP) ───────────────────────────
  const nest = createNestStorage({ backend, store, limitBytes: null });
  assert.strictEqual(nest.limitBytes, null, 'Start: kein Limit');
  const free = await nest.diskFreeBytes();
  assert.ok(free == null || free > 0, 'diskFreeBytes liefert eine Zahl oder null');
  const qNoLimit = nest.quotaStatus(free);
  // Ohne eingetipptes Limit, aber mit Platten-Wissen → Decke = freier Platz.
  if (free != null) assert.ok(qNoLimit.hasLimit, 'Default-Decke = freier Platz der Platte');
  nest.setLimit(500 * 1000 ** 3);
  assert.strictEqual(nest.limitBytes, 500 * 1000 ** 3, 'setLimit übernimmt 500 GB');
  nest.setLimit(null);
  assert.strictEqual(nest.limitBytes, null, 'setLimit(null) → zurück zu kein Limit');
  console.log('  ok  Laufzeit-Limit + Disk-Default');

  // ── 2. HTTP GET/PUT /nest/settings ─────────────────────────────────────────
  const account = { eudiHash: 'eudi-test-anchor-588b', deviceId: 'AC-1234-5678-9ABC-DEF0-1234-5678', deviceName: 'Nest (testhost)' };
  const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 1024 };
  // bytePort=0 schaltet den Server aus — zum Horchen einen echten Port holen.
  cfg.bytePort = await smokePort();

  // Ohne Konto-Geheimnis (Bestands-Kopplung vor 662) bleibt der Server aus.
  const noSecret = startByteServer({ cfg, nestStorage: nest, accountSecret: null, store, account, log: () => {} });
  assert.strictEqual(noSecret.server, null, 'ohne Konto-Geheimnis kein Server');

  const handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account, log: () => {} });
  assert.ok(handle.server, 'Server gestartet');
  // Waits for the server to listen, not a fixed 150 ms: under gate load the clock lost (2585).
  // A failed listen rejects here (`once` throws on 'error') instead of hanging.
  await once(handle.server, 'listening');

  const { key, authToken } = deriveNestByteMaterial(SECRET);
  const base = `http://127.0.0.1:${cfg.bytePort}`;
  const authH = { Authorization: `Bearer ${authToken}` };

  // GET ohne Auth → 401
  const noAuth = await fetch(`${base}/nest/settings`);
  assert.strictEqual(noAuth.status, 401, 'GET ohne Token → 401');

  // GET mit Auth → Default-Stand
  const g1 = await (await fetch(`${base}/nest/settings`, { headers: authH })).json();
  assert.strictEqual(g1.ok, true, 'GET ok');
  assert.strictEqual(g1.deviceId, account.deviceId, 'deviceId im Stand');
  assert.strictEqual(g1.deviceName, 'Nest (testhost)', 'Default-Name aus account');
  assert.strictEqual(g1.storageLimitRaw, '', 'kein Limit gesetzt');

  // PUT: Name + Limit setzen
  const putRes = await fetch(`${base}/nest/settings`, {
    method: 'PUT', headers: { ...authH, 'Content-Type': 'application/octet-stream' },
    body: sealBody(key, { deviceName: 'Omas Nest', storageLimitRaw: '2 TB' }),
  });
  const p = await putRes.json();
  assert.strictEqual(putRes.status, 200, 'PUT 200');
  assert.strictEqual(p.deviceName, 'Omas Nest', 'Name übernommen');
  assert.strictEqual(p.storageLimitRaw, '2 TB', 'Limit-Roh übernommen');
  assert.strictEqual(p.limitBytes, 2 * 1000 ** 4, '2 TB → Bytes, auf nestStorage angewandt');
  assert.strictEqual(nest.limitBytes, 2 * 1000 ** 4, 'laufendes Limit angewandt');
  assert.strictEqual(store.get('device_name'), 'Omas Nest', 'Name persistiert');
  assert.strictEqual(store.get('storage_limit_raw'), '2 TB', 'Limit persistiert');

  // PUT: Limit leeren → zurück zu freier Platte
  await fetch(`${base}/nest/settings`, {
    method: 'PUT', headers: { ...authH, 'Content-Type': 'application/octet-stream' },
    body: sealBody(key, { storageLimitRaw: '' }),
  });
  assert.strictEqual(nest.limitBytes, null, 'leeres Limit → kein Limit (freie Platte)');
  assert.strictEqual(store.get('storage_limit_raw'), '', 'leeres Limit persistiert');

  // PUT mit kaputtem Body → 400
  const badBody = await fetch(`${base}/nest/settings`, {
    method: 'PUT', headers: { ...authH, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('nicht-verschluesselt'),
  });
  assert.strictEqual(badBody.status, 400, 'kaputter Body → 400');

  handle.close();
  store.close();
  console.log('  ok  GET/PUT /nest/settings (Auth, Verschlüsselung, Persistenz)');
  console.log('nest-settings: alle Checks ok');
}

main()
  .catch((err) => { console.error('FEHLER:', err); process.exitCode = 1; })
  .finally(() => {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
    // A red run skips close() and the server would hold the process until the gate's timeout (2585).
    if (process.exitCode) process.exit();
  });
