// Smoke: Nest-Abgleich-Speicher (Aufgabe 717, Welle D — Daten-Drehscheibe).
//
// Prüft den generischen Topf-Speicher des Nest-Daemons (daemon/nest/sync-store.js):
// LWW-Merge über updatedAt, Lösch-Notizen mit Lösch-Bias, Sequenz-Delta
// („was kam seit X?"), Voll-Stand bei since=0, Wiederbelebungs-Schutz — plus den
// Krypto-Rundlauf der Antwort-Verschlüsselung (encryptResponseBody ↔ Web-Crypto-
// Layout iv||ct||tag, decryptUploadBody als Gegenprobe).
//
// Lauf: node tests/nest-sync-store.smoke.mjs

import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNestStore } from '../daemon/nest/account-store.js';
import { openSyncStore } from '../daemon/nest/sync-store.js';
import {
  deriveNestByteMaterial, encryptResponseBody, decryptUploadBody,
} from '../daemon/nest/nest-byte-crypto.js';

const dir = mkdtempSync(join(tmpdir(), 'nest-sync-'));

// Zeit-Achse der ganzen Prüfung — BEWUSST relativ zur echten Uhr, NIE ein festes
// Kalender-Datum. Die Lösch-Notizen im Speicher verfallen nach 180 Tagen
// (`daemon/nest/sync-store.js`, TOMBSTONE_RETENTION_MS, geräumt gegen `Date.now()`).
// Auf einem festen Datum ist das eine Zeitbombe: 180 Tage später ist die Notiz weg,
// der gelöschte Eintrag lebt wieder auf und die Prüfung wird rot, ohne dass jemand
// Code angefasst hat (Klasse Fehler #81).
// `t(0)` liegt 10 Tage zurück, der späteste Stempel `t(4)` damit sicher in der
// Vergangenheit — die Abstände zwischen den Ständen bleiben wie gehabt.
const ANKER = Date.now() - 10 * 86_400_000;
const t = (tage, stunden = 10) =>
  new Date(ANKER + tage * 86_400_000 + stunden * 60 * 60 * 1000).toISOString();
assert.ok(Date.now() - Date.parse(t(3)) < 179 * 86_400_000 && Date.parse(t(4)) < Date.now(),
  'Zeit-Achse liegt in der Aufbewahrung der Lösch-Notizen und in der Vergangenheit (muss relativ bleiben)');

function upsert(pot, id, updatedAt, item, origin) {
  return { pot, id, op: 'upsert', updatedAt, origin, item };
}
function remove(pot, id, deletedAt) {
  return { pot, id, op: 'remove', updatedAt: new Date(deletedAt).toISOString(), deletedAt };
}

async function main() {
  const store = openNestStore(dir);
  const sync = openSyncStore(store.db);

  // ── 1) Upserts landen, LWW: Älteres verliert ────────────────────────────────
  let r = sync.applyChanges([
    upsert('task', 't1', t(0), { id: 't1', title: 'Alt' }, 'Handy'),
    upsert('contact', 'c1', t(0, 11), { deviceId: 'c1', displayName: 'Lena' }, 'PC'),
  ]);
  assert.strictEqual(r.applied, 2, '1 zwei Upserts übernommen');
  r = sync.applyChanges([upsert('task', 't1', t(0, 9), { id: 't1', title: 'Uralt' })]);
  assert.strictEqual(r.applied, 0, '1 älterer Stand abgelehnt (LWW)');
  r = sync.applyChanges([upsert('task', 't1', t(1), { id: 't1', title: 'Neu' }, 'Tablet')]);
  assert.strictEqual(r.applied, 1, '1 jüngerer Stand übernommen');

  // ── 2) Voll-Stand (since=0) + Delta (seit Sequenz) ─────────────────────────
  const full = sync.changesSince(0);
  assert.strictEqual(full.full, true, '2 since=0 → Voll-Stand');
  assert.strictEqual(full.changes.filter((c) => c.op === 'upsert').length, 2, '2 Voll-Stand trägt beide Einträge');
  const t1 = full.changes.find((c) => c.pot === 'task' && c.id === 't1');
  assert.strictEqual(t1.item.title, 'Neu', '2 neuester Stand im Voll-Stand');
  assert.strictEqual(t1.origin, 'Tablet', '2 Geräte-NAME reist mit');

  const cut = full.maxSeq;
  sync.applyChanges([upsert('task', 't2', t(2), { id: 't2', title: 'Später' })]);
  const delta = sync.changesSince(cut);
  assert.strictEqual(delta.full, false, '3 seit Sequenz → Delta');
  assert.strictEqual(delta.changes.length, 1, '3 Delta trägt nur das Neue');
  assert.strictEqual(delta.changes[0].id, 't2', '3 richtiger Eintrag im Delta');

  // ── 3) Löschen: Lösch-Notiz + Delta trägt remove + Wiederbelebungs-Schutz ──
  const cut2 = sync.changesSince(0).maxSeq;
  const delAt = Date.parse(t(3));
  r = sync.applyChanges([remove('task', 't1', delAt)]);
  assert.strictEqual(r.applied, 1, '4 Löschung übernommen');
  const afterDel = sync.changesSince(cut2);
  assert.strictEqual(afterDel.changes.some((c) => c.op === 'remove' && c.id === 't1'), true, '4 Delta trägt die Löschung');
  assert.strictEqual(sync.changesSince(0).changes.some((c) => c.op === 'upsert' && c.id === 't1'), false, '4 Eintrag ist weg');

  // Gleichalter/älterer Stand darf den gelöschten Eintrag NICHT wiederbeleben.
  r = sync.applyChanges([upsert('task', 't1', t(3), { id: 't1', title: 'Zombie' })]);
  assert.strictEqual(r.applied, 0, '4 Gleichstand → Löschung gewinnt (Lösch-Bias)');
  // Ein echt JÜNGERER Stand überholt die Notiz (legitimes Wieder-Anlegen).
  r = sync.applyChanges([upsert('task', 't1', t(4), { id: 't1', title: 'Wieder da' })]);
  assert.strictEqual(r.applied, 1, '4 jüngerer Stand überholt die Lösch-Notiz');

  // ── 4) Krypto-Rundlauf der Abgleich-Antwort (iv||ct||tag) ───────────────────
  const { key } = deriveNestByteMaterial('test-konto-geheimnis');
  const payload = Buffer.from(JSON.stringify(sync.changesSince(0)), 'utf8');
  const encrypted = encryptResponseBody(key, payload);
  const roundtrip = decryptUploadBody(key, encrypted);
  assert.ok(roundtrip && roundtrip.equals(payload), '5 Antwort-Verschlüsselung: Rundlauf identisch');
  const { key: wrongKey } = deriveNestByteMaterial('falsches-geheimnis');
  assert.strictEqual(decryptUploadBody(wrongKey, encrypted), null, '5 falscher Schlüssel → null');

  store.close();
  console.log('Alle Nest-Abgleich-Speicher-Checks bestanden.');
}

main()
  .catch((e) => { console.error('FEHLGESCHLAGEN:', e.message); process.exitCode = 1; })
  .finally(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
