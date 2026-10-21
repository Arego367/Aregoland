// Smoke for 2955iz — the scenario accounts of the test world
// (src/app/lib/testmode/virtual-accounts.ts) against a real dev server.
//
// The scenarios connection.guardian-targets (4.57), connection.guardian-approve
// (4.26) and connection.house-heartbeat (6.22) run exactly these functions on
// the elternteil test device. Here they run against a local server started as
// the dev instance:
//   1. A new world: three accounts come online, take their hidden roles, the
//      guardian and the founder stand on 18, the child is linked.
//   2. Every check of the three scenarios is green on it.
//   3. A second round with the SAME stored keys goes through again (nothing
//      is set twice: role held, level kept, child already linked).
//   4. The hidden roles are not in the role picker.
//   5. Keys lost: a new world's first role is refused with the hint to free it.
//
// Proof: tests/mutants/tests/testmode-virtual-accounts.smoke.mjs.patch lets
// /call/guardian-targets answer anyone → red on checkStrangerTargets.
//
// Run: `npx tsx tests/testmode-virtual-accounts.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from '../signaling-server/test-port.mjs';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

const V = await import('../src/app/lib/testmode/virtual-accounts.ts');

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB = smokeDbPath('testmode-virtual-accounts-smoke.db');
for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
const PORT = await smokePort();
const child = spawn(process.execPath, [resolve(__dirname, '../signaling-server/server.js')], {
  env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'test', S3_BUCKET: '', INSTANCE_ID: 'dev' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));

const server = { url: (p) => `http://127.0.0.1:${PORT}${p}`, wsUrl: () => `ws://127.0.0.1:${PORT}/ws-signal` };
const memory = () => { let v = null; return { read: () => v, write: (x) => { v = x; } }; };

let ok = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { fail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}

const CHECKS = [
  'checkGuardianTargets', 'checkStrangerTargets', 'checkApprove', 'checkStrangerApprove',
  'checkHouseHeartbeat', 'checkStrangerHeartbeat', 'checkFskHeartbeat',
];

try {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try { if ((await fetch(server.url('/version'))).ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('server not ready');
    await new Promise((r) => setTimeout(r, 200));
  }

  const store = memory();
  let world = null;
  await check('1 a new world comes online, takes its roles, links the child', async () => {
    world = await V.bringOnline(server, await V.loadVirtualWorld(store));
    if (!store.read()) throw new Error('keys not stored');
  });
  for (const name of CHECKS) {
    await check(`2 ${name}`, () => V[name](server, world));
  }
  world?.close();

  await check('3 the same keys again: online, every check green', async () => {
    const again = await V.bringOnline(server, await V.loadVirtualWorld(store));
    try {
      if (again.child.id !== world.child.id) throw new Error('other keys');
      for (const name of CHECKS) await V[name](server, again);
    } finally {
      again.close();
    }
  });

  await check('4 the hidden roles are not in the picker', async () => {
    const roles = (await (await fetch(server.url('/testgeraete/rollen'))).json()).roles.map((r) => r.role);
    for (const r of Object.values(V.VIRTUAL_ROLES)) if (roles.includes(r)) throw new Error(`${r} listed`);
    if (!roles.includes('kind')) throw new Error('shared roles missing');
  });

  await check('5 keys lost: the role is held by the old account, the error says how to free it', async () => {
    try {
      const lost = await V.bringOnline(server, await V.loadVirtualWorld(memory()));
      lost.close();
      throw new Error('a second world took the roles');
    } catch (err) {
      if (!/dev-testrolle freigeben szenario-verwalter/.test(String(err?.message))) throw err;
    }
  });
} catch (err) {
  fail++;
  console.error(err?.message || err);
} finally {
  child.kill('SIGTERM');
}
if (fail) for (const l of out.join('').split('\n').slice(-30)) console.error(l);
console.log(`\ntestmode-virtual-accounts: ${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
