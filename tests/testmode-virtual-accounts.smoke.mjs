// Smoke for 2955iz — the scenario accounts of the test world
// (src/app/lib/testmode/virtual-accounts.ts) against a real dev server.
//
// The scenarios connection.guardian-targets (4.57), connection.guardian-approve
// (4.26), connection.house-heartbeat (6.22) and connection.house-discover
// (6.15, 6007) run exactly these functions on
// the elternteil test device. Here they run against a local server started as
// the dev instance:
//   1. A new world: three accounts come online, take their hidden roles, the
//      guardian and the founder stand on 18, the child is linked.
//   2. Every check of the three scenarios is green on it.
//   3. A second round with the SAME stored keys goes through again (nothing
//      is set twice: role held, level kept, child already linked).
//   4. The hidden roles are not in the role picker.
//   5. Keys lost: a new world's first role is refused with the hint to free it.
//   7. A line that does not open names what plain HTTP reached (3786).
//   8. The same for the bare line connection.line-proof opens (3807).
//   9. The world holds one line of its own at a time, and none after close
//      (3908: the iPhone left a third line beside its own unopened).
//   3b. A round asks /whoami once per account (4397: the per-address brake).
//  10. A POST lost to a short network gap goes again, signed afresh (4485).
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
  'checkDiscoverListed', 'checkDiscoverFounderKey',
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

  // 4397: the server brakes /whoami per caller address (120 a minute) and all
  // test devices behind one home connection share that pot — a round asks once
  // per account and reuses the answer for level and link.
  await check('3b a round asks /whoami once per account (3, not 6)', async () => {
    const real = globalThis.fetch;
    let asks = 0;
    globalThis.fetch = (input, init) => {
      if (String(input?.url ?? input).includes('/whoami/')) asks++;
      return real(input, init);
    };
    try {
      const again = await V.bringOnline(server, await V.loadVirtualWorld(store));
      again.close();
    } finally {
      globalThis.fetch = real;
    }
    if (asks !== 3) throw new Error(`${asks} /whoami asks`);
  });

  await check('4 the hidden roles are not in the picker', async () => {
    const roles = (await (await fetch(server.url('/testgeraete/rollen'))).json()).roles.map((r) => r.role);
    for (const r of Object.values(V.VIRTUAL_ROLES)) if (roles.includes(r)) throw new Error(`${r} listed`);
    if (!roles.includes('kind')) throw new Error('shared roles missing');
  });

  // 3511 (house.family): a house of an 18-year-old account, the parent and his
  // child knocking, the scenario founder as the stranger. On the device the
  // founder is the app; here a fresh account founds and answers as it would.
  await check('6 the family at a fresh house: parent, stranger, child alone, guardian, both admitted, code dead after close', async () => {
    const w = await V.bringOnline(server, await V.loadVirtualWorld(store));
    const other = await V.loadVirtualWorld(memory());
    const acc = other.founder;
    const line = await V.goOnline(server, acc);
    try {
      await V.whoamiOf(server, acc);
      await V.ensureLevel(server, acc, 18);
      const founder = V.signerOf(acc);
      const spaceId = other.spaceId;
      let ts = Date.now();
      const anchor = await V.postJson(server, `/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        gruender_id: acc.id, timestamp: ts, gruender_public_key_jwk: acc.jwk,
        signature: await founder.sign(`space-sub-init|${spaceId}|${acc.id}|${ts}`),
      });
      if (anchor.status !== 200) throw new Error(`anchor ${anchor.status} ${JSON.stringify(anchor.json)}`);
      ts = Date.now();
      const code = 'HQ' + String(Date.now() % 10000).replace(/[01]/g, '2').padStart(4, '2');
      const inv = await V.postJson(server, '/invite', {
        spaceId, founderId: acc.id, role: 'guest', expiresAt: null, singleUse: false, code, sealed: '', joinIdentity: 'none',
        spaceName: '', founderName: '', timestamp: ts, founder_public_key_jwk: acc.jwk,
        signature: await founder.sign(`invite-create|${spaceId}|${acc.id}|${ts}`),
      });
      if (inv.status !== 200) throw new Error(`invite ${inv.status} ${JSON.stringify(inv.json)}`);
      const h = { spaceId, founderId: acc.id, code };
      await V.checkParentKnocks(server, w, h);
      await V.checkStrangerAnswers(server, w, h, founder);
      const yes1 = await V.respondAs(server, founder, w.guardian.id, spaceId, 'approve');
      if (yes1.status !== 200) throw new Error(`founder approve parent ${yes1.status} ${JSON.stringify(yes1.json)}`);
      await V.checkAdmitted(server, w, w.guardian, spaceId, 'Elternteil');
      await V.checkChildAlone(server, w, h, founder);
      await V.checkGuardianConsents(server, w, h, founder);
      const yes2 = await V.respondAs(server, founder, w.child.id, spaceId, 'approve');
      if (yes2.status !== 200) throw new Error(`founder approve child ${yes2.status} ${JSON.stringify(yes2.json)}`);
      await V.checkAdmitted(server, w, w.child, spaceId, 'Kind');
      ts = Date.now();
      const purge = await V.postJson(server, `/spaces/${encodeURIComponent(spaceId)}/purge`, {
        gruender_id: acc.id, timestamp: ts, gruender_public_key_jwk: acc.jwk,
        signature: await founder.sign(`space-purge|${spaceId}|${acc.id}|${ts}`),
      });
      if (purge.status !== 200) throw new Error(`purge ${purge.status} ${JSON.stringify(purge.json)}`);
      await V.checkCodeDead(server, w, h, 5_000);
    } finally {
      line.ws.close();
      w.close();
    }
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

  // 3786: the elternteil iPhone's line did not open for 90 s while the
  // server stood; the report must say what plain HTTP reached meanwhile.
  await check('7 a line that does not open: the error carries the HTTP probe', async () => {
    const dead = await smokePort();
    const cut = { url: server.url, wsUrl: () => `ws://127.0.0.1:${dead}/ws-signal` };
    try {
      await V.goOnline(cut, (await V.loadVirtualWorld(memory())).guardian);
      throw new Error('a line opened on a closed port');
    } catch (err) {
      if (!/ging nicht auf, auch nicht beim zweiten Versuch; Server per HTTP: HTTP 200; Leitungen der Seite: \d+ offen, \d+ im Aufbau, \d+ schließend, \d+ seit Start/.test(String(err?.message))) throw err;
    }
  });

  // 3807: connection.line-proof opens its two bare lines through openLine;
  // its red named no probe before. 4247: and the page's own line count after it.
  await check('8 a bare line that does not open: the error carries the HTTP probe', async () => {
    const dead = await smokePort();
    const cut = { url: server.url, wsUrl: () => `ws://127.0.0.1:${dead}/ws-signal` };
    try {
      (await V.openLine(cut)).close();
      throw new Error('a line opened on a closed port');
    } catch (err) {
      if (!/ging nicht auf, auch nicht beim zweiten Versuch; Server per HTTP: HTTP 200; Leitungen der Seite: \d+ offen, \d+ im Aufbau, \d+ schließend, \d+ seit Start/.test(String(err?.message))) throw err;
    }
    const open = await V.openLine(server);
    open.close();
  });

  // 4635: the iPhone's house heartbeat went red on one line that did not open
  // while HTTP answered; the second try opens it, and only one socket stays.
  await check('8b a line that fails once opens on the second try', async () => {
    const dead = await smokePort();
    let tries = 0;
    const flaky = { url: server.url, wsUrl: () => (++tries === 1 ? `ws://127.0.0.1:${dead}/ws-signal` : server.wsUrl()) };
    const ws = await V.openLine(flaky, undefined, 50);
    try {
      if (tries !== 2) throw new Error(`${tries} tries instead of 2`);
      if (ws.readyState !== 1) throw new Error(`second line not open (readyState ${ws.readyState})`);
    } finally { ws.close(); }
  });

  await check('9 the world holds one line at a time, and none after close', async () => {
    const Real = globalThis.WebSocket;
    let open = 0;
    let most = 0;
    globalThis.WebSocket = class extends Real {
      constructor(...args) {
        super(...args);
        open++;
        most = Math.max(most, open);
        this.addEventListener('close', () => { open--; });
      }
    };
    try {
      const w = await V.bringOnline(server, await V.loadVirtualWorld(store));
      for (const name of CHECKS) await V[name](server, w);
      if (open !== 1) throw new Error(`${open} lines open while the world stands`);
      w.close();
      // The last line counts until the server's close frame is in.
      const deadline = Date.now() + 5_000;
      while (open > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    } finally {
      globalThis.WebSocket = Real;
    }
    if (most !== 1) throw new Error(`${most} lines open at once`);
    if (open !== 0) throw new Error(`${open} lines still open after close`);
  });

  // 4485: the iPhone's guardian approve went red once on a bare „Load failed"
  // (no HTTP answer), green the next round on the same build. A POST without
  // any answer is sent again after a pause, signed afresh; a lasting gap
  // names the path and what plain HTTP reached.
  await check('10 a POST lost to a short network gap goes again, signed afresh', async () => {
    const Real = globalThis.fetch;
    const sent = [];
    let drop = 1;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/child-settings/approve-contact')) {
        sent.push(JSON.parse(init.body).signature);
        if (drop-- > 0) throw new TypeError('Load failed');
      }
      return Real(url, init);
    };
    try {
      const w = await V.bringOnline(server, await V.loadVirtualWorld(store));
      try {
        await V.checkApprove(server, w);
        if (sent.length !== 2) throw new Error(`${sent.length} sends, expected 2`);
        if (sent[0] === sent[1]) throw new Error('the resend carried the old signature');
        drop = 99;
        sent.length = 0;
        await w.online(w.guardian);
        try {
          await V.approveContact(server, w.guardian, w.child.id, w.founder.id);
          throw new Error('a lasting gap passed');
        } catch (err) {
          if (!/^\/child-settings\/approve-contact: keine Antwort \(3× Netzfehler: Load failed\); Server per HTTP: HTTP 200/.test(String(err?.message))) throw err;
        }
        if (sent.length !== 1 + V.POST_RESEND_PAUSES_MS.length) throw new Error(`${sent.length} sends on a lasting gap`);
      } finally {
        w.close();
      }
    } finally {
      globalThis.fetch = Real;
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
