// Smoke for 3461d — the test devices' accounts survive the playground sweep
// (card 0.130). Aras (3461a point 3): a test device's role account STAYS; the
// nightly reset must not take it, and everything else on dev still goes.
//
// Part 1 (no server): `sweepPlayground` against fake paths — kept accounts and
// their device cluster stay, every other account goes through the deletion
// path once per cluster, houses go unless their founder is kept.
// Part 2 (a real dev server): two accounts come online, one takes a role; a
// second role for the same account and a taken role are refused; the sweep
// deletes the other account (its whoami answers deleted) and keeps the role
// account. 2955iz: a hidden scenario role is held like one, but neither the
// picker nor the partner list shows it. Part 3: the same routes on a live instance answer 404 — live never
// has a role and never sweeps.
//
// Proof: tests/mutants/signaling-server/testgeraete.smoke.mjs.patch lets the
// sweep ignore the keep list → red on 'the role account is kept'.
//
// Run: `node signaling-server/testgeraete.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online, signAccountDelete } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { sweepPlayground, ensureTestgeraeteTables, ensureTestgeraeteProfileTable, takeRole, freeRole, isTestRolePair, listRoles, partnersOf, saveProfile, listProfiles, getProfile, deleteProfile, TEST_ROLES, TEST_SCENARIO_ROLES, TEST_SCRIPT_ROLES, partnerRank, ensureTestgeraeteVorrangTable, setVorrang, listVorrang, VORRANG_KEPT_MS, ensureTestgeraeteAuftragTable, setAuftrag, auftragOf, answerAuftrag, splitOrder, ensureTestgeraeteResultTable, storeResult, readResult, readResultSections, resultsAfter, RESULTS_KEPT_MS, listTombstones, roleInUse, ROLE_IN_USE_MS, createTestgeraeteRoutes } from './testgeraete.js';
import { openDb } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let ok = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { fail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function truthy(cond, label) { if (!cond) throw new Error(label); }

// ── Part 1: the sweep's rule, against fake paths ──────────────────────────
{
  const UNIT_DB = smokeDbPath('testgeraete-unit-smoke.db');
  for (const p of [UNIT_DB, UNIT_DB + '-wal', UNIT_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  const db = await openDb(UNIT_DB);
  ensureTestgeraeteTables(db);
  await check('a role is taken once, one role per account, unknown roles refused', async () => {
    eq(takeRole(db, { role: 'kind', deviceId: 'k1', alId: 'AL-K', deviceLabel: 'Galaxy A17', now: 1 }).ok, true, 'take');
    eq(takeRole(db, { role: 'kind', deviceId: 'x1', alId: 'AL-X', deviceLabel: 'iPhone', now: 2 }).error, 'role_taken', 'taken');
    eq(takeRole(db, { role: 'freund', deviceId: 'k1', alId: 'AL-K', deviceLabel: 'Galaxy A17', now: 3 }).error, 'already_holds', 'second role');
    eq(takeRole(db, { role: 'kind', deviceId: 'k1', alId: 'AL-K', deviceLabel: 'Galaxy A17', now: 4 }).ok, true, 'same role again');
    eq(takeRole(db, { role: 'chef', deviceId: 'y1', alId: 'AL-Y', deviceLabel: 'Mac', now: 5 }).error, 'unknown_role', 'unknown');
    eq(takeRole(db, { role: 'grosseltern', deviceId: 'y1', alId: 'AL-Y', deviceLabel: '  ', now: 6 }).error, 'device_label_missing', 'label');
    truthy(TEST_ROLES.length >= 3, 'roles');
  });
  await check('5745: the role pick asks for its own role AND loads dev\'s newer build — a pick on an old build never heals', async () => {
    const pick = readFileSync(resolve(__dirname, '../src/app/components/testmode/TestRolePickScreen.tsx'), 'utf8');
    truthy(/roleOfThisAccount\(\)/.test(pick), 'own role asked');
    truthy(/reloadForNewCode\(/.test(pick), 'new build loaded');
  });
  await check('5741: a failed account lookup answers 503, never no_role; the sweep deletes nothing then', async () => {
    const broken = () => { throw new Error('db busy'); };
    const routes = createTestgeraeteRoutes({ db, isDev: () => true, readBody: async () => '', provenCaller: () => 'k1', alIdOf: broken, checkAdminAuth: () => false, sweepDeps: {}, takeRateSlot: () => true });
    let status = 0;
    let body = '';
    const res = { headersSent: false, writeHead(s) { status = s; this.headersSent = true; }, end(b) { body = String(b ?? ''); } };
    eq(await routes.handle({ url: '/testgeraete/partner', method: 'GET', headers: {} }, res), true, 'handled');
    eq(status, 503, 'status');
    eq(JSON.parse(body).error, 'unavailable', 'error');
    let deleted = 0;
    let threw = false;
    try {
      await sweepPlayground(db, { accountDeviceIds: () => ['k1', 'z1'], alIdOf: broken, clusterOf: (id) => [id], deleteAccount: async () => { deleted++; }, spaceFounders: () => [], deleteSpace: () => {} });
    } catch { threw = true; }
    eq([threw, deleted], [true, 0], 'sweep stops before deleting');
  });
  await check('4848: the tombstone list names time, reason and the role\'s device, newest first, never an id', async () => {
    db.run(`CREATE TABLE IF NOT EXISTS deleted_device_ids (device_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL, deletion_reason TEXT DEFAULT NULL)`);
    db.run(`INSERT INTO deleted_device_ids VALUES ('k1', '2026-11-12T13:28:00Z', 'manual'), ('z9', '2026-11-12T10:00:00Z', 'dev_reset'), ('z8', '2026-11-11T10:00:00Z', NULL)`);
    const list = listTombstones(db, 2);
    eq(list, [{ deletedAt: '2026-11-12T13:28:00Z', reason: 'manual', role: 'kind' }, { deletedAt: '2026-11-12T10:00:00Z', reason: 'dev_reset', role: null }], 'list');
    truthy(!JSON.stringify(listTombstones(db, 500)).includes('k1'), 'no id');
    eq(listTombstones(db, 500).length, 3, 'all three');
    db.run(`DELETE FROM deleted_device_ids`);
  });
  await check('3550: the priority keeps each section\'s newest time, refuses junk, drops the old', async () => {
    ensureTestgeraeteVorrangTable(db);
    eq(setVorrang(db, ['4.30', '6.*', '2.4.13c'], 1000).ok, true, 'set');
    eq(setVorrang(db, ['4.30'], 900).ok, true, 'older time');
    eq(listVorrang(db), { '2.4.13c': 1000, '4.30': 1000, '6.*': 1000 }, 'never back in time');
    eq(setVorrang(db, ["4.30'; DROP"], 2000).error, 'bad_sections', 'junk section');
    eq(setVorrang(db, [], 2000).error, 'bad_sections', 'empty');
    eq(setVorrang(db, ['4.30'], 'x').error, 'bad_at', 'bad time');
    eq(setVorrang(db, ['6.91'], 1000 + VORRANG_KEPT_MS + 1).ok, true, 'a month later');
    eq(listVorrang(db), { '6.91': 1000 + VORRANG_KEPT_MS + 1 }, 'the old ones are gone');
  });
  await check('5742: every scenario of the core table keeps all its card sections at the result door', async () => {
    // A row the door refused was dropped by the device without a trace: seven
    // scenarios whose sections end in a letter (2.5.3a) never reported.
    const table = readFileSync(resolve(__dirname, '../core/src/testmode/table.rs'), 'utf8');
    const rows = [...table.matchAll(/row\(\s*"([a-z]+\.[a-z0-9-]+)",\s*"([a-z]*)",\s*&\[[^\]]*\],\s*&\[([^\]]*)\]/g)];
    truthy(rows.length > 150, `the table's rows were found (${rows.length})`);
    for (const [, id, category, list] of rows) {
      const sections = [...list.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      const r = readResult({ scenario: id, category, ok: false, failedStep: 'x', error: 'y', durationMs: 600_000, at: 1, sections });
      eq(r.error, undefined, `${id} is taken`);
      eq(r.value.sections, sections, `${id} keeps its sections`);
    }
    eq(readResultSections(['2.5.3a', '10.15a', '4.*', '2.4.13c']), ['2.5.3a', '10.15a', '4.*', '2.4.13c'], 'sections with a letter stay');
    const odd = readResult({ scenario: 'chat.text', category: 'chat', ok: true, durationMs: 1, at: 1, sections: ['4.41', "4.30'; DROP", 7] });
    eq([odd.error, odd.value?.sections], [undefined, ['4.41']], 'an unfit section name goes, the result stays');
  });
  await check('3976c: a result and a figures row go after 14 days, the younger stay', async () => {
    ensureTestgeraeteResultTable(db);
    const holder = { role: 'kind', device: 'Galaxy A17' };
    const row = (scenario, metrics) => ({ scenario, category: metrics ? 'metrics' : 'chat', ok: true, failedStep: null, error: null, durationMs: 0, at: 1, platform: 'android', version: '0.0.1', sections: [], metrics });
    storeResult(db, holder, row('device.metrics', { up: 1 }), 1000);
    storeResult(db, holder, row('chat.text', null), 1000);
    const kept = () => resultsAfter(db, 0).map((r) => r.scenario);
    storeResult(db, holder, row('call.ring', null), 1000 + RESULTS_KEPT_MS);
    eq(kept(), ['device.metrics', 'chat.text', 'call.ring'], 'exactly 14 days: still there');
    storeResult(db, holder, row('device.metrics', { up: 3 }), 1001 + RESULTS_KEPT_MS + 3_600_000);
    eq(kept(), ['call.ring', 'device.metrics'], 'older than 14 days: gone, result and figures alike');
  });
  await check('4355o: a result keeps which steps ran and why the others did not', async () => {
    ensureTestgeraeteResultTable(db);
    const holder = { role: 'kind', device: 'Galaxy A17' };
    const steps = [{ step: 'none', ran: true }, { step: 'parentIn', ran: true }, { step: 'seal', ran: false, why: 'no own Nest entered on this device' }];
    const base = { scenario: 'connection.nest-carry', category: 'connection', ok: true, failedStep: null, error: null, durationMs: 0, at: 1, platform: 'android', version: '0.0.1', sections: [] };
    storeResult(db, holder, { ...base, steps }, 5_000_000_000_000);
    storeResult(db, holder, { ...base, scenario: 'chat.text' }, 5_000_000_000_000);
    const got = resultsAfter(db, 0).filter((r) => r.receivedAt === 5_000_000_000_000);
    eq(got.find((r) => r.scenario === 'connection.nest-carry').steps, steps, 'steps come back as stored');
    eq(got.find((r) => r.scenario === 'chat.text').steps, undefined, 'no steps: none come back');
  });
  await check('5731: a result of the scenario the role\'s order names comes back ordered, others not', async () => {
    ensureTestgeraeteResultTable(db);
    ensureTestgeraeteAuftragTable(db);
    const base = { category: 'house', ok: false, failedStep: 'linked', error: 'skript-kind ist auf diesem Gerät kein Kontakt', durationMs: 0, at: 1, platform: 'iOS', version: '0.0.4', sections: [] };
    setAuftrag(db, { role: 'elternteil', scenario: 'house.call-questions', action: 'start', now: 100 });
    storeResult(db, { role: 'elternteil', device: 'iPhone/iPad' }, { ...base, scenario: 'house.call-questions' }, 6_000_000_000_000);
    storeResult(db, { role: 'elternteil', device: 'iPhone/iPad' }, { ...base, scenario: 'house.call' }, 6_000_000_000_000);
    storeResult(db, { role: 'kind', device: 'Galaxy A17' }, { ...base, scenario: 'house.call-questions' }, 6_000_000_000_000);
    setAuftrag(db, { role: 'elternteil', scenario: 'house.call-questions', action: 'ende', now: 200 });
    storeResult(db, { role: 'elternteil', device: 'iPhone/iPad' }, { ...base, scenario: 'house.call-questions', at: 2 }, 6_000_000_000_000);
    setAuftrag(db, { role: 'elternteil', scenario: 'family.child-setup', action: 'start', now: 300 });
    const got = resultsAfter(db, 0).filter((r) => r.receivedAt === 6_000_000_000_000).map((r) => [r.role, r.scenario, r.ordered ?? false]);
    eq(got, [
      ['elternteil', 'house.call-questions', true],
      ['elternteil', 'house.call', false],
      ['kind', 'house.call-questions', false],
      ['elternteil', 'house.call-questions', true],
    ], 'ordered as stored; a later order for another scenario does not take the mark back');
    db.run('DELETE FROM testgeraete_auftrag');
  });
  await check('3964: an order starts a scenario for a role, ends once, and a new one replaces it', async () => {
    ensureTestgeraeteAuftragTable(db);
    eq(auftragOf(db, 'elternteil'), null, 'none yet');
    eq(setAuftrag(db, { role: 'elternteil', scenario: 'house.call-questions', action: 'start', now: 100 }), { ok: true, at: 100 }, 'start');
    eq(auftragOf(db, 'elternteil'), { scenario: 'house.call-questions', at: 100, endedAt: null }, 'open');
    eq(setAuftrag(db, { role: 'elternteil', scenario: 'house.call', action: 'ende', now: 150 }).ended, false, 'another scenario does not end it');
    eq(setAuftrag(db, { role: 'elternteil', scenario: 'house.call-questions', action: 'ende', now: 200 }).ended, true, 'end');
    eq(setAuftrag(db, { role: 'elternteil', scenario: 'house.call-questions', action: 'ende', now: 300 }).ended, false, 'ended once');
    eq(auftragOf(db, 'elternteil'), { scenario: 'house.call-questions', at: 100, endedAt: 200 }, 'ended');
    eq(setAuftrag(db, { role: 'elternteil', scenario: 'house.call-questions', action: 'start', now: 400 }).at, 400, 'again');
    eq(auftragOf(db, 'elternteil'), { scenario: 'house.call-questions', at: 400, endedAt: null }, 'replaced');
    eq(setAuftrag(db, { role: 'chef', scenario: 'house.call', action: 'start', now: 1 }).error, 'unknown_role', 'unknown role');
    eq(setAuftrag(db, { role: 'kind', scenario: "x'; DROP", action: 'start', now: 1 }).error, 'bad_scenario', 'junk scenario');
    eq(setAuftrag(db, { role: 'kind', scenario: 'house.call', action: 'weg', now: 1 }).error, 'bad_action', 'junk action');
  });
  await check('5794i: an order carries an argument in, the device answers once, ending returns the answer and forgets both', async () => {
    ensureTestgeraeteAuftragTable(db);
    db.run('DELETE FROM testgeraete_auftrag');
    eq(splitOrder('house.testhaus-pair.abcd23efgh45'), { scenario: 'house.testhaus-pair', arg: 'abcd23efgh45' }, 'split');
    eq(splitOrder('house.call'), { scenario: 'house.call', arg: null }, 'no argument');
    eq(splitOrder('house.call.A B'), null, 'an argument only of a-z0-9-');
    eq(setAuftrag(db, { role: 'chrome-laptop', scenario: 'house.testhaus-pair.abcd23efgh45', action: 'start', now: 100 }).ok, true, 'start with argument');
    eq(auftragOf(db, 'chrome-laptop'), { scenario: 'house.testhaus-pair', at: 100, endedAt: null, arg: 'abcd23efgh45' }, 'the device reads it');
    eq(answerAuftrag(db, { role: 'chrome-laptop', at: 99, text: 'K7M2 XQ4P' }).error, 'no_open_order', 'an answer to another order');
    eq(answerAuftrag(db, { role: 'chrome-laptop', at: 100, text: "x'; DROP" }).error, 'bad_answer', 'junk answer');
    eq(answerAuftrag(db, { role: 'kind', at: 100, text: 'K7M2' }).error, 'no_open_order', 'another role');
    eq(answerAuftrag(db, { role: 'chrome-laptop', at: 100, text: 'K7M2 XQ4P' }).ok, true, 'answer');
    eq(answerAuftrag(db, { role: 'chrome-laptop', at: 100, text: 'ZZZZ' }).error, 'answered', 'once');
    eq(setAuftrag(db, { role: 'chrome-laptop', scenario: 'house.testhaus-pair', action: 'ende', now: 200 }), { ok: true, ended: true, answer: 'K7M2 XQ4P' }, 'ending returns it (named without the argument)');
    eq(auftragOf(db, 'chrome-laptop'), { scenario: 'house.testhaus-pair', at: 100, endedAt: 200 }, 'argument forgotten');
    const kept = db.exec("SELECT arg, antwort FROM testgeraete_auftrag WHERE role = 'chrome-laptop'")[0]?.values[0];
    eq(kept, [null, null], 'nothing kept');
    eq(answerAuftrag(db, { role: 'chrome-laptop', at: 100, text: 'K7M2' }).error, 'no_open_order', 'no answer after the end');
    db.run('DELETE FROM testgeraete_auftrag');
  });
  await check('4114af: a role is in use while its device works, idle after 20 min, and an old holder\'s results do not count', async () => {
    ensureTestgeraeteResultTable(db);
    eq(roleInUse(db, 'freund', 1000), null, 'free');
    eq(takeRole(db, { role: 'freund', deviceId: 'f1', alId: 'AL-F', deviceLabel: 'Windows-PC', now: 1_000_000 }).ok, true, 'take');
    eq(roleInUse(db, 'freund', 1_000_100), null, 'taken, no sign yet');
    eq(roleInUse(db, 'freund', 1_000_100, 1_000_050), { device: 'Windows-PC', lastAt: 1_000_050 }, 'a call');
    eq(roleInUse(db, 'freund', 1_000_050 + ROLE_IN_USE_MS, 1_000_050), null, 'idle after the window');
    freeRole(db, 'freund');
  });
  await check('3479: two role devices are a test pair, a role device and a stranger are not', async () => {
    eq(takeRole(db, { role: 'elternteil', deviceId: 'e1', alId: 'AL-E', deviceLabel: 'iPhone', now: 7 }).ok, true, 'take');
    eq(isTestRolePair(db, 'k1', 'e1'), true, 'both hold a role');
    eq(isTestRolePair(db, 'e1', 'k1'), true, 'either way round');
    eq(isTestRolePair(db, 'k1', 'z9'), false, 'stranger');
    eq(isTestRolePair(db, 'k1', 'k1'), false, 'itself');
    eq(isTestRolePair(db, null, 'k1'), false, 'no sender');
    freeRole(db, 'elternteil');
    eq(isTestRolePair(db, 'k1', 'e1'), false, 'freed');
  });
  await check('3544e: the four browser roles are in the picker; the app roles stay the first partners', async () => {
    eq(['safari-mac', 'firefox-laptop', 'edge-laptop', 'chrome-laptop'].every((r) => listRoles(db).some((x) => x.role === r)), true, 'browser roles listed');
    eq(takeRole(db, { role: 'chrome-laptop', deviceId: 'c1', alId: 'AL-C', deviceLabel: 'Laptop (Chrome)', now: 8 }).ok, true, 'take a browser role');
    eq(takeRole(db, { role: 'grosseltern', deviceId: 'g1', alId: 'AL-G', deviceLabel: 'Mac', now: 9 }).ok, true, 'take grosseltern');
    eq(isTestRolePair(db, 'c1', 'k1'), true, 'a browser role is a test pair with an app role');
    eq(partnersOf(db, 'AL-K').map((p) => p.role), ['grosseltern', 'chrome-laptop'], 'app roles first, not by name');
    freeRole(db, 'chrome-laptop');
    freeRole(db, 'grosseltern');
  });
  await check('3489ic: the partner list is a ring — no device is everybody\'s first partner', async () => {
    const all = TEST_ROLES.map((r) => r.role);
    const first = (own) => all.filter((r) => r !== own).sort((a, b) => partnerRank(own, a) - partnerRank(own, b))[0];
    eq(first('kind'), 'elternteil', 'kind → elternteil');
    eq(first('elternteil'), 'freund', 'elternteil → freund');
    eq(first('kind2'), 'kind', 'the ring closes');
    eq(first('safari-mac'), 'kind', 'a browser starts at its own app role');
    eq(first('firefox-laptop'), 'elternteil', 'the next browser at the next one');
    const load = {};
    for (const own of all) load[first(own)] = (load[first(own)] ?? 0) + 1;
    eq(Math.max(...Object.values(load)) <= 2, true, `at most two devices start at one partner (${JSON.stringify(load)})`);
    eq(all.filter((r) => r !== 'freund').sort((a, b) => partnerRank('freund', a) - partnerRank('freund', b)).slice(0, 4).every((r) => all.indexOf(r) < 5), true, 'app roles before browser roles');
    eq(takeRole(db, { role: 'grosseltern', deviceId: 'g1', alId: 'AL-G', deviceLabel: 'Mac', now: 10 }).ok, true, 'take grosseltern');
    eq(takeRole(db, { role: 'kind2', deviceId: 'q1', alId: 'AL-Q', deviceLabel: 'Linux', now: 11 }).ok, true, 'take kind2');
    eq(partnersOf(db, 'AL-G').map((p) => p.role), ['kind2', 'kind'], 'partnersOf follows the ring');
    eq(partnersOf(db, 'AL-K').map((p) => p.role), ['grosseltern', 'kind2'], 'from kind the ring runs on');
    freeRole(db, 'kind2');
    freeRole(db, 'grosseltern');
  });
  await check('3489kb: a row of a dropped role (the emulators\' elternteil2) is no partner', async () => {
    eq(TEST_ROLES.some((r) => r.role === 'elternteil2' || r.role === 'freund2'), false, 'the emulator roles are gone');
    eq(takeRole(db, { role: 'elternteil2', deviceId: 'x1', alId: 'AL-X', deviceLabel: 'Emulator', now: 12 }).error, 'unknown_role', 'cannot be taken any more');
    db.run(`INSERT INTO testgeraete_rollen (role, al_id, device_id, device_label, taken_at) VALUES ('elternteil2', 'AL-X', 'x1', 'Emulator', 12)`);
    eq(takeRole(db, { role: 'grosseltern', deviceId: 'g1', alId: 'AL-G', deviceLabel: 'Mac', now: 13 }).ok, true, 'take grosseltern');
    eq(partnersOf(db, 'AL-K').map((p) => p.role), ['grosseltern'], 'the old row is left out');
    freeRole(db, 'elternteil2');
    freeRole(db, 'grosseltern');
  });
  await check('the sweep keeps the role account with its cluster and its houses, takes the rest', async () => {
    const alIds = { k1: 'AL-K', k2: 'AL-K', s1: 'AL-S', s2: 'AL-S', t1: 'AL-T' };
    const clusters = { k1: ['k1', 'k2'], k2: ['k1', 'k2'], s1: ['s1', 's2'], s2: ['s1', 's2'], t1: ['t1'] };
    const deleted = [];
    const spacesGone = [];
    const r = await sweepPlayground(db, {
      accountDeviceIds: () => ['k1', 'k2', 's1', 's2', 't1'],
      alIdOf: (id) => alIds[id] ?? null,
      clusterOf: (id) => clusters[id],
      deleteAccount: async (id) => { deleted.push(id); },
      spaceFounders: () => [['h-kept', 'k2'], ['h-gone', 's1'], ['h-orphan', null]],
      deleteSpace: (id) => { spacesGone.push(id); },
    });
    eq(deleted, ['s1', 't1'], 'deleted once per cluster, never the kept one');
    eq(spacesGone, ['h-gone', 'h-orphan'], 'houses without a kept founder go');
    eq(r, { kept: 2, roles: 1, accounts: 2, spaces: 2 }, 'counts');
  });
  await check('2955iz: a scenario role is held like a role, but no picker entry and no partner', async () => {
    const role = TEST_SCENARIO_ROLES[0];
    eq(takeRole(db, { role, deviceId: 'v1', alId: 'AL-V', deviceLabel: 'Szenario-Konto (elternteil)', now: 8 }).ok, true, 'take');
    eq(listRoles(db).some((r) => r.role === role), false, 'not in the picker');
    eq(partnersOf(db, 'AL-K').some((p) => p.role === role), false, 'not a partner');
    eq(partnersOf(db, 'AL-V').some((p) => p.role === 'kind'), true, 'the shared roles stay partners');
    freeRole(db, role);
  });
  await check('3522bs: a script role is held, hidden, and the last partner of its one role only', async () => {
    const { role, partnerOf } = TEST_SCRIPT_ROLES[0];
    eq([role, partnerOf], ['skript-sender', 'kind'], 'the server sender serves kind');
    eq(partnersOf(db, 'AL-K').some((p) => p.role === role), false, 'no partner while it is free');
    eq(takeRole(db, { role: 'grosseltern', deviceId: 'g1', alId: 'AL-G', deviceLabel: 'Mac', now: 8 }).ok, true, 'take grosseltern');
    eq(takeRole(db, { role, deviceId: 's9', alId: 'AL-S', deviceLabel: 'CC-Server (Skript)', now: 8 }).ok, true, 'take the script role');
    eq(listRoles(db).some((r) => r.role === role), false, 'not in the picker');
    eq(partnersOf(db, 'AL-K').map((p) => p.role), ['grosseltern', role], 'kind sees it, last');
    eq(partnersOf(db, 'AL-G').some((p) => p.role === role), false, 'no other role sees it');
    eq(partnersOf(db, 'AL-S').map((p) => p.role), ['kind'], 'it sees kind only');
    eq(isTestRolePair(db, 's9', 'k1'), true, 'a test pair with kind (requests pass)');
    eq(freeRole(db, role), true, 'freed by the admin like any role');
    eq(takeRole(db, { role: 'skript-unbekannt', deviceId: 's8', alId: 'AL-S8', deviceLabel: 'x', now: 9 }).error, 'unknown_role', 'only the listed script roles');
    freeRole(db, 'grosseltern');
  });
  await check('3964h: the server child is hidden and the last partner of elternteil only', async () => {
    const { role, partnerOf } = TEST_SCRIPT_ROLES[1];
    eq([role, partnerOf], ['skript-kind', 'elternteil'], 'the server child serves elternteil');
    eq(takeRole(db, { role: 'elternteil', deviceId: 'e7', alId: 'AL-E7', deviceLabel: 'iPhone', now: 9 }).ok, true, 'take elternteil');
    eq(takeRole(db, { role, deviceId: 'sk9', alId: 'AL-SK', deviceLabel: 'CC-Server (Skript)', now: 9 }).ok, true, 'take it');
    eq(listRoles(db).some((r) => r.role === role), false, 'not in the picker');
    eq(partnersOf(db, 'AL-E7').at(-1)?.role, role, 'elternteil sees it, last');
    eq(partnersOf(db, 'AL-K').some((p) => p.role === role), false, 'kind does not see it');
    eq(partnersOf(db, 'AL-SK').map((p) => p.role), ['elternteil'], 'it sees elternteil only');
    eq(isTestRolePair(db, 'sk9', 'e7'), true, 'a test pair with elternteil (requests pass)');
    eq(freeRole(db, role), true, 'freed like any role');
    freeRole(db, 'elternteil');
  });
  await check('3497: a profile reaches only the account that saved it; a freed or retaken role loses it', async () => {
    ensureTestgeraeteProfileTable(db);
    const copy = { kind: 'aregoland-testkopie', v: 1, made: 'x', pots: { own_profile: [{ id: 'v', value: { name: 'Echt' } }] } };
    const count = () => Number(db.exec(`SELECT COUNT(*) FROM testgeraete_profile WHERE role = 'freund'`)[0].values[0][0]);
    eq(takeRole(db, { role: 'freund', deviceId: 'a1', alId: 'AL-A', deviceLabel: 'Pixel', now: 10 }).ok, true, 'A takes freund');
    eq(saveProfile(db, { role: 'freund', alId: 'AL-A', name: 'Mein', copy, now: 11 }).ok, true, 'A saves');
    eq(listProfiles(db, 'freund', 'AL-A').map((p) => p.name), ['Mein'], 'A lists its own');
    eq(listProfiles(db, 'freund', 'AL-B'), [], 'another account in the same role lists nothing');
    eq(getProfile(db, 'freund', 'AL-B', 'Mein'), null, 'nor gets it');
    eq(deleteProfile(db, 'freund', 'AL-B', 'Mein'), false, 'nor deletes it');
    freeRole(db, 'freund');
    eq(count(), 0, 'freeing the role takes the profiles saved in it');
    eq(takeRole(db, { role: 'freund', deviceId: 'b1', alId: 'AL-B', deviceLabel: 'iPhone', now: 12 }).ok, true, 'B takes the freed role');
    eq(listProfiles(db, 'freund', 'AL-B'), [], 'the new holder sees no profile');
    // a row an earlier holder left (laid before 3497) goes when another account takes the role
    db.run(`INSERT INTO testgeraete_profile (role, name, data, saved_by, saved_at) VALUES ('freund', 'Alt', '{}', 'AL-A', 1)`);
    freeRole(db, 'freund');
    db.run(`INSERT INTO testgeraete_profile (role, name, data, saved_by, saved_at) VALUES ('freund', 'Alt', '{}', 'AL-A', 1)`);
    eq(takeRole(db, { role: 'freund', deviceId: 'b1', alId: 'AL-B', deviceLabel: 'iPhone', now: 13 }).ok, true, 'B takes it again');
    eq(count(), 0, 'the earlier holder\'s row is gone at the take');
    eq(saveProfile(db, { role: 'freund', alId: 'AL-B', name: 'Mein', copy, now: 14 }).ok, true, 'B saves its own');
    eq(deleteProfile(db, 'freund', 'AL-B', 'Mein'), true, 'B deletes its own');
    freeRole(db, 'freund');
  });
  db.close?.();
  for (const p of [UNIT_DB, UNIT_DB + '-wal', UNIT_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}

// ── Parts 2 and 3: a real server, dev and live ────────────────────────────
async function startServer(instance, adminToken) {
  const db = smokeDbPath(`testgeraete-${instance}-smoke.db`);
  for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  const port = await smokePort();
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: db, PORT: String(port), NODE_ENV: 'test', S3_BUCKET: '', INSTANCE_ID: instance, AREGOLAND_ADMIN_TOKEN: adminToken },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = [];
  child.stdout.on('data', (b) => out.push(b.toString()));
  child.stderr.on('data', (b) => out.push(b.toString()));
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`server (${instance}) ended at start:\n${out.join('').slice(-1500)}`);
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return { port, base: `http://127.0.0.1:${port}`, child, db, out };
}
function stop(s) {
  try { s.child.kill('SIGTERM'); } catch {}
  for (const p of [s.db, s.db + '-wal', s.db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}

const ADMIN = 'testgeraete-smoke-admin';
const dev = await startServer('dev', ADMIN);
const sockets = [];
try {
  const tokens = {};
  const alIds = {};
  const bring = async (who) => {
    const ws = await online(dev.port, who, { onAuthOk: (m) => { tokens[who.id] = m.session_token ?? null; alIds[who.id] = m.al_id ?? null; } });
    sockets.push(ws);
    truthy(tokens[who.id], `no session token for ${who.id}`);
  };
  const role = await makeIdentity();
  const other = await makeIdentity();
  await bring(role);
  await bring(other);
  const post = (path, body, headers = {}) => fetch(`${dev.base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });

  await check('on dev a person gets a visible test ID (AL-T-…, 3461z)', async () => {
    truthy(/^AL-T-[0-9A-Z]{5,}$/.test(alIds[role.id] ?? '') && /^AL-T-/.test(alIds[other.id] ?? ''), JSON.stringify(alIds));
  });
  await check('the roles are listed, all free', async () => {
    const r = await (await fetch(`${dev.base}/testgeraete/rollen`)).json();
    truthy(r.roles.length === TEST_ROLES.length && r.roles.every((x) => !x.taken), JSON.stringify(r));
  });
  await check('3550: only the admin sets the priority, every device reads it', async () => {
    const at = Date.now();
    eq((await fetch(`${dev.base}/admin/testgeraete/vorrang`, { method: 'POST', body: JSON.stringify({ at, sections: ['4.30'] }) })).status, 401, 'no admin');
    const w = await fetch(`${dev.base}/admin/testgeraete/vorrang`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` }, body: JSON.stringify({ at, sections: ['4.30'] }) });
    eq(w.status, 200, `admin ${await w.clone().text()}`);
    eq((await (await fetch(`${dev.base}/testgeraete/vorrang`)).json()).sections, { '4.30': at }, 'read');
  });
  await check('without a proven account no role is taken (401)', async () => {
    eq((await post('/testgeraete/rolle', { role: 'kind', deviceLabel: 'Galaxy' })).status, 401, 'status');
  });
  await check('a proven account takes a role, the list names the device', async () => {
    const r = await post('/testgeraete/rolle', { role: 'kind', deviceLabel: 'Galaxy A17' }, { 'x-session-token': tokens[role.id] });
    eq(r.status, 200, `status ${await r.clone().text()}`);
    const l = await (await fetch(`${dev.base}/testgeraete/rollen`)).json();
    const kind = l.roles.find((x) => x.role === 'kind');
    eq([kind.taken, kind.device], [true, 'Galaxy A17'], 'kind');
  });
  await check('3964: only the admin gives an order, only the role\'s account reads it', async () => {
    const order = { role: 'kind', scenario: 'house.call-questions', action: 'start' };
    eq((await post('/admin/testgeraete/auftrag', order)).status, 401, 'no admin');
    const w = await post('/admin/testgeraete/auftrag', order, { Authorization: `Bearer ${ADMIN}` });
    eq(w.status, 200, `admin ${await w.clone().text()}`);
    eq((await fetch(`${dev.base}/testgeraete/auftrag`)).status, 401, 'no account');
    eq((await fetch(`${dev.base}/testgeraete/auftrag`, { headers: { 'x-session-token': tokens[other.id] } })).status, 403, 'no role');
    const r = await (await fetch(`${dev.base}/testgeraete/auftrag`, { headers: { 'x-session-token': tokens[role.id] } })).json();
    eq([r.auftrag?.scenario, r.auftrag?.endedAt], ['house.call-questions', null], 'read');
  });
  await check('5794i: only the role\'s proven account answers its order', async () => {
    const w = await post('/admin/testgeraete/auftrag', { role: 'kind', scenario: 'house.call-questions.abc234', action: 'start' }, { Authorization: `Bearer ${ADMIN}` });
    eq(w.status, 200, 'order with argument');
    const r = await (await fetch(`${dev.base}/testgeraete/auftrag`, { headers: { 'x-session-token': tokens[role.id] } })).json();
    eq([r.auftrag?.scenario, r.auftrag?.arg], ['house.call-questions', 'abc234'], 'read with argument');
    eq((await post('/testgeraete/auftrag/antwort', { at: r.auftrag.at, text: 'K7M2' })).status, 401, 'no account');
    eq((await post('/testgeraete/auftrag/antwort', { at: r.auftrag.at, text: 'K7M2' }, { 'x-session-token': tokens[other.id] })).status, 403, 'no role');
    eq((await post('/testgeraete/auftrag/antwort', { at: r.auftrag.at, text: 'K7M2' }, { 'x-session-token': tokens[role.id] })).status, 200, 'answered');
    eq((await post('/testgeraete/auftrag/antwort', { at: r.auftrag.at, text: 'K7M2' }, { 'x-session-token': tokens[role.id] })).status, 409, 'once');
    const e = await (await post('/admin/testgeraete/auftrag', { role: 'kind', scenario: 'house.call-questions', action: 'ende' }, { Authorization: `Bearer ${ADMIN}` })).json();
    eq([e.ended, e.answer], [true, 'K7M2'], 'ending returns the answer');
  });
  await check('a taken role is refused to another account (409)', async () => {
    const r = await post('/testgeraete/rolle', { role: 'kind', deviceLabel: 'iPhone' }, { 'x-session-token': tokens[other.id] });
    eq([r.status, (await r.json()).error], [409, 'role_taken'], 'refusal');
  });
  // 3461et: two role devices learn each other's key over presence — without it
  // the role's contact request waited unsealed in its outbox for good.
  const keyOver = (ws, targetId) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('no presence_update')), 3000);
    const onMsg = (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'presence_update' && msg.statuses && targetId in msg.statuses) {
          clearTimeout(t); ws.off('message', onMsg); res(msg.keys?.[targetId] ?? null);
        }
      } catch {}
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: true, watchIds: [targetId] }));
  });
  const partnerDevice = await makeIdentity();
  await bring(partnerDevice);
  await check('two role devices learn each other\'s key over presence; a device without a role does not (3461et)', async () => {
    eq((await post('/testgeraete/rolle', { role: 'grosseltern', deviceLabel: 'Mac' }, { 'x-session-token': tokens[partnerDevice.id] })).status, 200, 'partner takes grosseltern');
    const roleWs = sockets[0];
    const key = await keyOver(roleWs, partnerDevice.id);
    eq(key?.x, partnerDevice.jwk.x, 'the partner\'s key comes along');
    eq(await keyOver(roleWs, other.id), null, 'no key for a device without a role');
  });
  const RESULT = { scenario: 'chat.text', category: 'chat', sections: ['4.41', '4.42'], ok: false, failedStep: 'partner confirms', error: 'no receipt\nafter 60 s', durationMs: 60_000, at: 1_790_000_000_000, platform: 'android', version: '0.0.61+abc' };
  await check('a role account sends a result; it is kept with its role and device', async () => {
    const r = await post('/testgeraete/ergebnis', RESULT, { 'x-session-token': tokens[role.id] });
    eq(r.status, 200, `status ${await r.clone().text()}`);
    // 4069: the roles list says when a role last sent — the Mac keeper's dead-man
    const l = await (await fetch(`${dev.base}/testgeraete/rollen`)).json();
    const kind = l.roles.find((x) => x.role === 'kind');
    truthy(typeof kind.lastAt === 'number' && Date.now() - kind.lastAt < 60_000, JSON.stringify(kind));
    eq(kind.lastVersion, RESULT.version, '4073: the build of the last result');
    eq(l.roles.find((x) => x.role === 'freund').lastAt, null, 'a role that never sent');
    eq(l.roles.find((x) => x.role === 'freund').lastVersion, null, 'no build without a result');
  });
  await check('an account without a role sends none (403), a bad body is refused (400)', async () => {
    eq((await post('/testgeraete/ergebnis', RESULT, { 'x-session-token': tokens[other.id] })).status, 403, 'no role');
    eq((await post('/testgeraete/ergebnis', RESULT)).status, 401, 'no session');
    const bad = await post('/testgeraete/ergebnis', { ...RESULT, scenario: 'Chat Text' }, { 'x-session-token': tokens[role.id] });
    eq([bad.status, (await bad.json()).error], [400, 'bad_scenario'], 'bad scenario');
  });
  await check('a role account gets the other roles\' devices; without a role none (3461g)', async () => {
    const r = await fetch(`${dev.base}/testgeraete/partner`, { headers: { 'x-session-token': tokens[role.id] } });
    eq(r.status, 200, 'status');
    eq((await r.json()).role, 'kind', 'own role');
    eq((await fetch(`${dev.base}/testgeraete/partner`, { headers: { 'x-session-token': tokens[other.id] } })).status, 403, 'no role');
    eq((await fetch(`${dev.base}/testgeraete/partner`)).status, 401, 'no session');
  });
  await check('4114af: the admin does not free a role whose device is at work, unless forced', async () => {
    const free = (role, force) => post('/admin/testgeraete/freigeben', force ? { role, force: true } : { role }, { Authorization: `Bearer ${ADMIN}` });
    const r = await free('kind');
    const body = await r.json();
    eq([r.status, body.error, body.device], [409, 'role_in_use', 'Galaxy A17'], 'refused while kind works');
    eq((await (await fetch(`${dev.base}/testgeraete/rollen`)).json()).roles.find((x) => x.role === 'kind').taken, true, 'still held');
    eq((await (await free('freund')).json()).freed, false, 'a free role answers as before');
    const f = await free('kind', true);
    eq([f.status, (await f.json()).freed], [200, true], 'forced');
    eq((await post('/testgeraete/rolle', { role: 'kind', deviceLabel: 'Galaxy A17' }, { 'x-session-token': tokens[role.id] })).status, 200, 'taken again');
  });
  await check('CC fetches the results after an id, with dev\'s admin token only', async () => {
    eq((await fetch(`${dev.base}/admin/testgeraete/ergebnisse?nach=0`)).status, 401, 'no token');
    const r = await (await fetch(`${dev.base}/admin/testgeraete/ergebnisse?nach=0`, { headers: { Authorization: `Bearer ${ADMIN}` } })).json();
    eq(r.results.length, 1, 'one result');
    const x = r.results[0];
    eq([x.role, x.device, x.scenario, x.ok, x.failedStep, x.error, x.platform, x.sections], ['kind', 'Galaxy A17', 'chat.text', false, 'partner confirms', 'no receipt after 60 s', 'android', ['4.41', '4.42']], 'fields');
    const after = await (await fetch(`${dev.base}/admin/testgeraete/ergebnisse?nach=${r.last}`, { headers: { Authorization: `Bearer ${ADMIN}` } })).json();
    eq([after.results.length, after.last], [0, r.last], 'nothing after the last');
  });
  await check('3815: a role device sends its queue; only the newest stays and CC reads it with the results', async () => {
    const q1 = { at: 1000, queue: [{ id: 'chat.text', st: 'vorn', s: '4.*', t: 900 }, { id: 'house.family', st: 'pause', due: 5000 }, { id: 'calls.accept', st: 'nicht', needs: ['microphone'] }] };
    eq((await post('/testgeraete/reihe', q1)).status, 401, 'no session');
    eq((await post('/testgeraete/reihe', q1, { 'x-session-token': tokens[other.id] })).status, 403, 'no role');
    const bad = await post('/testgeraete/reihe', { at: 1000, queue: [{ id: 'chat.text', st: 'bald' }] }, { 'x-session-token': tokens[role.id] });
    eq([bad.status, (await bad.json()).error], [400, 'bad_queue'], 'a state it does not know');
    const extra = await post('/testgeraete/reihe', { at: 1000, queue: [{ id: 'chat.text', st: 'reihe', text: 'Hallo' }] }, { 'x-session-token': tokens[role.id] });
    eq(extra.status, 200, 'an extra field is dropped, not refused');
    eq((await post('/testgeraete/reihe', q1, { 'x-session-token': tokens[role.id] })).status, 200, 'sent');
    eq((await post('/testgeraete/reihe', { at: 500, queue: [] }, { 'x-session-token': tokens[role.id] })).status, 200, 'an older one');
    const r = await (await fetch(`${dev.base}/admin/testgeraete/ergebnisse?nach=0`, { headers: { Authorization: `Bearer ${ADMIN}` } })).json();
    eq(r.reihen, [{ role: 'kind', ...q1 }], 'the newest queue, an older one does not replace it');
  });
  await check('test profiles of a role: save, list, get, replace, delete (3461ck)', async () => {
    const h = { 'x-session-token': tokens[role.id] };
    const copy = { kind: 'aregoland-testkopie', v: 1, made: '2026-10-20T08:00:00Z', pots: { own_profile: [{ id: 'v', value: { name: 'Kind' } }] } };
    eq((await post('/testgeraete/profil', { name: 'Morgens', copy }, h)).status, 200, 'save');
    const again = await post('/testgeraete/profil', { name: 'Morgens', copy: { ...copy, made: '2026-10-20T09:00:00Z' } }, h);
    eq((await again.json()).replaced, true, 'same name replaces');
    const list = await (await fetch(`${dev.base}/testgeraete/profile`, { headers: h })).json();
    eq([list.role, list.profiles.map((p) => p.name)], ['kind', ['Morgens']], 'list');
    const got = await (await fetch(`${dev.base}/testgeraete/profil?name=Morgens`, { headers: h })).json();
    eq(got.copy.made, '2026-10-20T09:00:00Z', 'the replaced copy comes back');
    eq((await post('/testgeraete/profil', { name: 'x', copy: { kind: 'other' } }, h)).status, 400, 'not a copy');
    eq((await fetch(`${dev.base}/testgeraete/profile`, { headers: { 'x-session-token': tokens[other.id] } })).status, 403, 'no role');
    eq((await (await post('/testgeraete/profil-loeschen', { name: 'Morgens' }, h)).json()).deleted, true, 'delete');
    eq((await fetch(`${dev.base}/testgeraete/profil?name=Morgens`, { headers: h })).status, 404, 'gone');
  });
  await check('3497: a freed role\'s next holder lists and loads none of the previous holder\'s profiles', async () => {
    const h = { 'x-session-token': tokens[role.id] };
    const copy = { kind: 'aregoland-testkopie', v: 1, made: 'x', pots: { own_profile: [{ id: 'v', value: { name: 'Echt' } }] } };
    eq((await post('/testgeraete/profil', { name: 'Privat', copy }, h)).status, 200, 'holder saves');
    eq((await post('/admin/testgeraete/freigeben', { role: 'kind' }, { Authorization: `Bearer ${ADMIN}` })).status, 200, 'role freed');
    const next = { 'x-session-token': tokens[other.id] };
    eq((await post('/testgeraete/rolle', { role: 'kind', deviceLabel: 'iPhone' }, next)).status, 200, 'another account takes kind');
    eq((await (await fetch(`${dev.base}/testgeraete/profile`, { headers: next })).json()).profiles, [], 'no profile listed');
    eq((await fetch(`${dev.base}/testgeraete/profil?name=Privat`, { headers: next })).status, 404, 'none loaded');
    eq((await post('/admin/testgeraete/freigeben', { role: 'kind' }, { Authorization: `Bearer ${ADMIN}` })).status, 200, 'freed again');
    eq((await post('/testgeraete/rolle', { role: 'kind', deviceLabel: 'Galaxy A17' }, h)).status, 200, 'the first holder takes kind back');
  });
  await check('deleting an account frees its test role (3461bx, Art. 17)', async () => {
    const leaver = await makeIdentity();
    await bring(leaver);
    eq((await post('/testgeraete/rolle', { role: 'elternteil', deviceLabel: 'Laptop' }, { 'x-session-token': tokens[leaver.id] })).status, 200, 'takes elternteil');
    const del = await post('/account/delete', await signAccountDelete(leaver));
    eq(del.status, 200, `account deleted ${await del.clone().text()}`);
    const l = await (await fetch(`${dev.base}/testgeraete/rollen`)).json();
    const e = l.roles.find((x) => x.role === 'elternteil');
    eq([e.taken, e.device], [false, null], 'elternteil is free again, no device name left');
  });
  await check('deleting an account takes the test profiles it saved (3461ck, Art. 17)', async () => {
    const leaver = await makeIdentity();
    await bring(leaver);
    const h = { 'x-session-token': tokens[leaver.id] };
    eq((await post('/testgeraete/rolle', { role: 'freund', deviceLabel: 'iPhone' }, h)).status, 200, 'takes freund');
    eq((await post('/testgeraete/profil', { name: 'Eins', copy: { kind: 'aregoland-testkopie', v: 1, made: 'x', pots: {} } }, h)).status, 200, 'saves');
    eq((await post('/account/delete', await signAccountDelete(leaver))).status, 200, 'deleted');
    const look = await openDb(dev.db);
    const n = look.exec(`SELECT COUNT(*) FROM testgeraete_profile WHERE name = 'Eins'`)[0].values[0][0];
    look.close?.();
    eq(Number(n), 0, 'the saved profile is gone with its account');
  });
  await check('the sweep needs dev\'s admin token', async () => {
    eq((await post('/admin/testgeraete/sweep', {})).status, 401, 'no token');
    eq((await post('/admin/testgeraete/sweep', {}, { Authorization: 'Bearer wrong' })).status, 403, 'wrong token');
  });
  for (const ws of sockets) { try { ws.close(); } catch {} }
  await new Promise((r) => setTimeout(r, 200));
  await check('the sweep takes the account without a role, and keeps the role account', async () => {
    const r = await post('/admin/testgeraete/sweep', {}, { Authorization: `Bearer ${ADMIN}` });
    eq(r.status, 200, 'status');
    const counts = await r.json();
    eq([counts.accounts, counts.roles], [1, 2], `counts ${JSON.stringify(counts)}`);
  });
  await check('the role account is kept', async () => {
    const w = await fetch(`${dev.base}/whoami/${role.id}`);
    const body = await w.json().catch(() => ({}));
    truthy(w.status === 200 && !body.deleted, `role account: ${w.status} ${JSON.stringify(body)}`);
  });
  await check('the results survive the sweep', async () => {
    const r = await (await fetch(`${dev.base}/admin/testgeraete/ergebnisse?nach=0`, { headers: { Authorization: `Bearer ${ADMIN}` } })).json();
    eq(r.results.length, 1, 'still there');
  });
  await check('the other account is gone', async () => {
    const w = await fetch(`${dev.base}/whoami/${other.id}`);
    const body = await w.json().catch(() => ({}));
    truthy(w.status !== 200 || body.deleted === true || body.exists === false, `other account: ${w.status} ${JSON.stringify(body)}`);
  });
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  stop(dev);
}

const live = await startServer('prod', ADMIN);
try {
  await check('on live every route of it answers 404', async () => {
    eq((await fetch(`${live.base}/testgeraete/rollen`)).status, 404, 'roles');
    eq((await fetch(`${live.base}/testgeraete/vorrang`)).status, 404, 'priority');
    eq((await fetch(`${live.base}/testgeraete/auftrag`)).status, 404, 'order');
    eq((await fetch(`${live.base}/testgeraete/ergebnis`, { method: 'POST', body: '{}' })).status, 404, 'result');
    eq((await fetch(`${live.base}/testgeraete/reihe`, { method: 'POST', body: '{}' })).status, 404, 'queue');
    eq((await fetch(`${live.base}/admin/testgeraete/sweep`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` }, body: '{}' })).status, 404, 'sweep');
    eq((await fetch(`${live.base}/admin/testgeraete/grabsteine`, { headers: { Authorization: `Bearer ${ADMIN}` } })).status, 404, 'tombstones');
  });
} finally {
  stop(live);
}

console.log(`\ntestgeraete: ${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
