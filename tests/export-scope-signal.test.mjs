// ── The counter-check for tests/export-scope-signal.mjs (cover sheet 2100) ────
//
// WHAT IT MEASURES: that the signal fires on the real omission, that it stays
// silent on everything else, and that it never answers „all classified" out of
// a measurement it did not make. Mutants, not fixtures — a green negative test
// proves nothing until the rig has been seen going red.
//
// IT DOES NOT TOUCH THE TREE. Every mutant is applied to a COPY of the source
// text in memory; `signaling-server/` is only ever read. So there is no reset
// to get wrong (the docs' own trap: a reset that silently fails stacks two
// mutants and both measurements are worthless).
//
// IT IS NOT IN THE DEPLOY GATE, and neither is the signal itself — reasoning in
// the head of `tests/export-scope-signal.mjs`. Run it by hand:
//   node --test tests/export-scope-signal.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { schemaAusQuelle, luecken, messen, schemaDateien } from './export-scope-signal.mjs';
import { EXPORT_TABELLEN, exportierendeTabellen } from '../signaling-server/account-export.js';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const QUELLE = schemaDateien(WURZEL).map((f) => readFileSync(join(WURZEL, f), 'utf8')).join('\n;\n');

/** The classification as data, so a mutant can take a column out of it. */
function ohneSpalte(tabelle, ...spalten) {
  const kopie = {};
  for (const [t, e] of Object.entries(EXPORT_TABELLEN)) {
    if (t !== tabelle || !e.spalten) { kopie[t] = e; continue; }
    const weggelassen = { ...(e.weggelassen ?? {}) };
    for (const sp of spalten) delete weggelassen[sp];
    kopie[t] = { ...e, spalten: e.spalten.filter((c) => !spalten.includes(c)), weggelassen };
  }
  return kopie;
}
const exportierendeAus = (tab) => () => Object.entries(tab).filter(([, e]) => Array.isArray(e.spalten));

const schluesselVon = (ls) => new Set(ls.flatMap((l) => l.keys));

// ── The healthy state ───────────────────────────────────────────────────────

test('the healthy tree is green — and that is a real measurement, not an empty one', async () => {
  const r = await messen(WURZEL);
  assert.equal(r.ok, true, r.grund);
  assert.ok(r.tabellen >= 40, `only ${r.tabellen} tables read — that is not the schema`);
  assert.deepEqual(r.gaps.map((l) => l.id), []);
});

test('the reconstruction equals the classification, table for table and column for column', () => {
  const schema = schemaAusQuelle(QUELLE);
  assert.deepEqual([...schema.keys()].sort(), Object.keys(EXPORT_TABELLEN).sort());
  for (const [t, e] of exportierendeTabellen()) {
    const eingeordnet = [...e.spalten, ...Object.keys(e.weggelassen ?? {})].sort();
    assert.deepEqual([...schema.get(t)].sort(), eingeordnet, `columns of ${t}`);
  }
});

// ── M1: the real case, commit 7d1b2abb ──────────────────────────────────────

test('M1 — the omission of 7d1b2abb: BOTH columns are named, not just the first', () => {
  const schema = schemaAusQuelle(QUELLE);
  assert.ok(schema.get('join_requests').includes('user_bundle'));
  assert.ok(schema.get('join_requests').includes('response_bundle'));

  const mutant = ohneSpalte('join_requests', 'user_bundle', 'response_bundle');
  const ls = luecken(schema, mutant, exportierendeAus(mutant));
  assert.equal(ls.length, 1, 'one gap, collected per table');
  assert.deepEqual([...schluesselVon(ls)].sort(), [
    'column:join_requests.response_bundle',
    'column:join_requests.user_bundle',
  ]);
  // Not only counted — both names have to stand in the text the seat reads.
  assert.match(ls[0].text, /user_bundle/);
  assert.match(ls[0].text, /response_bundle/);
  assert.match(ls[0].text, /weggelassen/);
});

// ── M2: silence where it must be ────────────────────────────────────────────

test('M2 — a change that touches neither schema nor classification changes nothing', () => {
  const schema = schemaAusQuelle(QUELLE);
  const unbeteiligt = schemaAusQuelle(
    QUELLE + '\n// a comment, a new function, anything that is not DDL\nfunction x() { return 1; }\n',
  );
  assert.deepEqual([...unbeteiligt.keys()], [...schema.keys()]);
  assert.deepEqual(luecken(unbeteiligt, EXPORT_TABELLEN, exportierendeTabellen).map((l) => l.id), []);
});

// ── M3/M4: the two shapes that stopped a deploy before ──────────────────────

test('M3 — a new, unclassified table is named with its columns and the three forms', () => {
  const schema = schemaAusQuelle(
    QUELLE + '\ndb.run(`CREATE TABLE IF NOT EXISTS neue_sache (device_id TEXT PRIMARY KEY, wert TEXT)`);\n',
  );
  const ls = luecken(schema, EXPORT_TABELLEN, exportierendeTabellen);
  assert.deepEqual(ls.map((l) => l.id), ['table:neue_sache']);
  assert.match(ls[0].text, /device_id, wert/);
  assert.match(ls[0].text, /nicht_im_export/);
  assert.match(ls[0].text, /nur_kategorie/);
  // The `wo` suggestion follows the real columns, so it can be pasted.
  assert.match(ls[0].text, /inListe\('device_id', ctx\.geraete\)/);
});

test('M4 — a new column on an exporting table', () => {
  const schema = schemaAusQuelle(
    QUELLE + '\ntry { db.run(`ALTER TABLE join_requests ADD COLUMN neues_feld TEXT DEFAULT NULL`); } catch {}\n',
  );
  const ls = luecken(schema, EXPORT_TABELLEN, exportierendeTabellen);
  assert.deepEqual([...schluesselVon(ls)], ['column:join_requests.neues_feld']);
});

// ── The two readings that cost seven tables and three columns ───────────────

test('the multi-file scan: server_keys lives in web-push.js, not in server.js', () => {
  const dateien = schemaDateien(WURZEL);
  assert.ok(dateien.includes('signaling-server/server.js'));
  assert.equal(dateien[0], 'signaling-server/server.js', 'server.js runs first — it renames and drops');
  assert.ok(dateien.includes('signaling-server/web-push.js'));
  assert.ok(!dateien.some((f) => f.endsWith('.smoke.mjs')), 'smokes create throwaway tables');
  assert.ok(schemaAusQuelle(QUELLE).has('server_keys'));
  // With server.js alone it would be reported as classified-but-never-created.
  const nurServer = schemaAusQuelle(readFileSync(join(WURZEL, 'signaling-server/server.js'), 'utf8'));
  assert.ok(!nurServer.has('server_keys'), 'the counter-check itself has to be able to fail');
});

test('the rebuild pattern is a union: al_id_registry keeps what the ALTERs added', () => {
  const schema = schemaAusQuelle(QUELLE);
  for (const sp of ['forced_word', 'forced_at', 'forced_kind'])
    assert.ok(schema.get('al_id_registry').includes(sp), `${sp} fell out of the rebuild`);
  // And the counter-check that this is the union and not luck: without the
  // DROP/RENAME pair the columns are there anyway, so the test above only says
  // something because the pair really stands in the source.
  assert.match(QUELLE, /ALTER TABLE al_id_registry_new RENAME TO al_id_registry/);
});

// ── No empty measurement may look like an all-clear ─────────────────────────

test('nothing measured is never „everything classified"', async () => {
  assert.equal(schemaAusQuelle('const x = 1;').size, 0);
  const r = await messen('/nonexistent-tree-for-this-test');
  assert.equal(r.ok, false);
  assert.match(r.grund, /does not exist/);
});

test('a block comment does not eat the source (it did: 1.1 of 1.8 million characters)', () => {
  // A regex literal opens a false `/*` for a naive stripper; the tables behind
  // it disappeared silently. Measured here as a count, not as a feeling.
  assert.ok(schemaAusQuelle(QUELLE).size >= 40);
});
