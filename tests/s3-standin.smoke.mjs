// 3278n — the local S3 stand-in (scripts/s3-standin.mjs) carries a node's
// house store, through the daemon's own S3 client and storage adapter.
//
// A check seat starts it beside a node for checklist P156 (card 6.73): without
// a bucket the node keeps no posts and the catch-up hands nothing over. So
// what the node does with a bucket is what is checked here:
//  * the adapter takes it (`testConnection`, HEAD bucket over SigV4);
//  * posts go in and come back sealed, also after a „restart" (a new store);
//  * the range read, the list under a prefix, a missing object as none.
//
// Run: `node tests/s3-standin.smoke.mjs`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startS3Standin } from '../scripts/s3-standin.mjs';
import { createStorageAdapter } from '../daemon/storage.js';
import { createS3Client } from '../daemon/s3-client.js';
import { createHouseStore } from '../daemon/house-store.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const folder = mkdtempSync(join(tmpdir(), 's3-standin-smoke-'));
const nodeDir = mkdtempSync(join(tmpdir(), 's3-standin-node-'));
const s = await startS3Standin({ folder });
try {
  const cfg = { endpoint: s.endpoint, bucket: s.bucket, accessKey: 'pruef', secretKey: 'pruef', region: 'eu-central' };
  const logs = [];
  const adapter = createStorageAdapter(cfg, (l) => logs.push(l));
  expect(adapter.kind === 's3' && !!adapter.objects, 'the node takes the four S3 lines as a bucket');
  expect(await adapter.testConnection(), 'the bucket answers the node (HEAD bucket)');

  const identity = await loadOrCreateIdentity(nodeDir);
  const open = () => createHouseStore({ objects: adapter.objects, identity, nodeId: 'N-pruef', spaceId: 'S-pruef' });
  const store = await open();
  for (const [i, text] of ['Eins', 'Zwei', 'Drei'].entries()) {
    await store.posts.put('global', `p${i}`, 1000 + i, { text });
  }
  const again = await open();
  const meta = await again.posts.meta('global');
  const wires = await Promise.all(meta.map((m) => again.posts.wire('global', m.id)));
  expect(meta.length === 3, `three posts after a restart of the store (${meta.length})`);
  expect(wires.map((w) => w?.text).join(',') === 'Eins,Zwei,Drei', 'the three posts come back in order');

  const client = createS3Client(cfg);
  await client.putObject('probe/a', Buffer.from('abcdef'), 'application/octet-stream');
  expect((await client.getObjectRange('probe/a', 1, 3)).toString() === 'bcd', 'a range read returns the bytes asked for');
  expect((await client.listObjects('probe/')).map((o) => o.key).join() === 'probe/a', 'the list under a prefix names the object');
  expect(await adapter.objects.get('probe/missing') === null, 'a missing object reads as none');
  await adapter.objects.delete('probe/a');
  expect(await adapter.objects.get('probe/a') === null, 'a deleted object is gone');
} finally {
  await s.close();
  rmSync(folder, { recursive: true, force: true });
  rmSync(nodeDir, { recursive: true, force: true });
}

console.log(`\n${ok} ok, ${fail} failed`);
if (fail) process.exit(1);
