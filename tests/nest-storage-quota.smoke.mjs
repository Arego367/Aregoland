// Smoke: Speicher-Limit-Mathematik des Nest-Geräts (Aufgabe 577c).

import assert from 'node:assert';
import {
  parseStorageLimit, evaluateQuota, quotaAccepts, formatBytes,
} from '../daemon/nest/storage-quota.js';

const GB = 1000 ** 3;
const TB = 1000 ** 4;

// parseStorageLimit
assert.strictEqual(parseStorageLimit('500GB'), 500 * GB);
assert.strictEqual(parseStorageLimit('2 TB'), 2 * TB);
assert.strictEqual(parseStorageLimit('1,5tb'), 1.5 * TB);
assert.strictEqual(parseStorageLimit('100'), 100 * GB, 'reine Zahl = GB');
assert.strictEqual(parseStorageLimit('1024 GiB'), 1024 * 1024 ** 3);
assert.strictEqual(parseStorageLimit(''), null);
assert.strictEqual(parseStorageLimit('abc'), null);
assert.strictEqual(parseStorageLimit('-5GB'), null);
assert.strictEqual(parseStorageLimit('0GB'), null);
console.log('  ok  parseStorageLimit');

// evaluateQuota Stufen
assert.strictEqual(evaluateQuota(0, null).level, 'none', 'kein Limit → none');
assert.strictEqual(evaluateQuota(10 * GB, 100 * GB).level, 'ok');
assert.strictEqual(evaluateQuota(80 * GB, 100 * GB).level, 'warn', '80% → warn');
assert.strictEqual(evaluateQuota(90 * GB, 100 * GB).level, 'critical', '90% → critical');
assert.strictEqual(evaluateQuota(100 * GB, 100 * GB).level, 'full', '100% → full');
assert.strictEqual(evaluateQuota(120 * GB, 100 * GB).level, 'full', '>100% → full');
assert.strictEqual(evaluateQuota(85 * GB, 100 * GB).percent, 85);
console.log('  ok  evaluateQuota');

// quotaAccepts
assert.strictEqual(quotaAccepts(90 * GB, 100 * GB, 5 * GB), true, '95 ≤ 100');
assert.strictEqual(quotaAccepts(90 * GB, 100 * GB, 20 * GB), false, '110 > 100');
assert.strictEqual(quotaAccepts(90 * GB, null, 9999 * TB), true, 'kein Limit → immer ja');
console.log('  ok  quotaAccepts');

// formatBytes
assert.strictEqual(formatBytes(2 * TB), '2.0 TB');
assert.strictEqual(formatBytes(500 * GB), '500.0 GB');
console.log('  ok  formatBytes');

console.log('nest-storage-quota: alle Checks ok');
