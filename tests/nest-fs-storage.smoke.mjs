// Smoke: FS-Byte-Backend + vereinte Nest-Speicher-Schicht (Aufgabe 577c).
// Prüft inhalts-adressiertes Ablegen/Holen/Löschen, physische Auslastung,
// echte Dopplungsfreiheit (ein Blob je Fingerabdruck) und Limit-Ablehnung.

import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';

const dir = mkdtempSync(join(tmpdir(), 'nest-fs-'));

async function main() {
  const backend = createFsStorage(dir);
  assert.strictEqual(await backend.testConnection(), true, 'Platte beschreibbar');

  const store = openNestStore(dir);
  const nest = createNestStorage({ backend, store, limitBytes: 600 });

  // Ablegen + Holen.
  const a = Buffer.from('A'.repeat(300));
  const r1 = await nest.accept('k1', 'photos', a);
  assert.ok(r1.ok && !r1.deduped, 'k1 abgelegt');
  assert.strictEqual(nest.usage(), 300, 'physische Auslastung 300');
  assert.deepStrictEqual(await nest.get('k1'), a, 'Bytes unverändert zurück');

  // Dopplung: gleicher Inhalt unter neuem Schlüssel → kein zweiter Write,
  // Auslastung bleibt 300 (ein Blob je Fingerabdruck) — UND der zweite Schlüssel
  // ist trotzdem abrufbar (inhalts-adressiert).
  const r2 = await nest.accept('k2', 'photos', a);
  assert.ok(r2.ok && r2.deduped, 'k2 als Dopplung erkannt');
  assert.strictEqual(r1.hash, r2.hash, 'gleicher Fingerabdruck');
  assert.strictEqual(nest.usage(), 300, 'Dopplung belegt nicht doppelt');
  assert.deepStrictEqual(await nest.get('k2'), a, 'deduplizierter Schlüssel ist abrufbar');
  console.log('  ok  Ablegen/Holen/echte Dopplungsfreiheit');

  // Limit: 300 belegt, ein 400-Byte-Objekt würde 700 → Ablehnung (Limit 600).
  const big = Buffer.from('B'.repeat(400));
  const r3 = await nest.accept('k3', 'documents', big);
  assert.ok(!r3.ok && r3.reason === 'quota_exceeded', 'Limit lehnt neuen Inhalt ab');
  assert.strictEqual(nest.usage(), 300, 'abgelehntes Objekt belegt nichts');
  console.log('  ok  Limit-Ablehnung');

  // Löschen: solange ein anderer Schlüssel auf den Blob zeigt, bleibt er.
  await nest.remove('k1');
  assert.strictEqual(await nest.exists('k1'), false, 'k1-Schlüssel weg');
  assert.deepStrictEqual(await nest.get('k2'), a, 'Blob bleibt, k2 zeigt noch drauf');
  assert.strictEqual(nest.usage(), 300, 'Auslastung unverändert');
  // Letzter Verweis weg → Blob fällt.
  await nest.remove('k2');
  assert.strictEqual(await backend.existsBytes(r1.hash), false, 'Blob physisch weg');
  assert.strictEqual(nest.usage(), 0, 'Auslastung 0');
  console.log('  ok  Referenz-Zählung beim Löschen');

  store.close();
  console.log('nest-fs-storage: alle Checks ok');
}

main()
  .catch((err) => { console.error('FEHLER:', err); process.exitCode = 1; })
  .finally(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
