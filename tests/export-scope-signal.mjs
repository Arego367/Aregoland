// ── The export-classification signal, run BEFORE the push (cover sheet 2100) ──
//
// THE CASE. `signaling-server/account-export-scope-guard.mjs` makes an
// unclassified table or column red in Phase 0 of the deploy gate. It is good
// and since 1550b it is fast — but it runs where the commit already lies on
// `main`, so one person's omission stops delivery for EVERY seat. Counted off
// that guard's own header, four times now: error #82 (`device_suspension`),
// #98 (`al_id_swap_orders`, 14 commits invisible), #102 (`space_domains` +
// `public_space_urls.art`), and #144/#145 — commit 7d1b2abb added
// `join_requests.user_bundle` and `.response_bundle` unclassified.
//
// By A20 the third repair at the same place changes the BUILDING FORM instead
// of setting another bolt. The form to change is not the check — Phase 0
// already fails in seconds and already names every gap at once. It is the LINE
// THE FAILURE TRAVELS ON: this run stands in front of the gate and stops the
// ONE work folder that carries the omission, so nothing of it reaches `main`
// and nothing goes red for anybody else.
//
// IT REPLACES NOTHING. The guard keeps its last word in Phase 0, unchanged.
// Everything here is a signal in front of it, so a miss costs exactly what it
// costs today and nothing more. That is why the guard header's own objection —
// that a pattern search over source goes silently wrong at the next rebuild —
// does not bite here: it bites against a check that REPLACES the schema
// reading. This one does not, and it may not: it must run where
// `better-sqlite3` is not installed, and without booting a server.
//
// WHERE THAT PACKAGE IS, because the first version of this sentence counted in
// the wrong place and got it exactly backwards. It is NOT a root dependency and
// never lies in the root `node_modules`: it is declared in
// `signaling-server/package.json` and lives in `signaling-server/node_modules`.
// A work folder is made without installing it there, so most folders lack it
// and the few that have it were fitted out by hand — measured 24.09.2026, 66 of
// the 70 folders under /root/Aregoland-work. That share moves with every folder
// created or installed; what does not move is the reason under it. Booting the
// real guard costs ~1.8 s (measured in /root/Aregoland, which does have the
// package) and needs nothing else — so running it per folder would mean one
// `pnpm install` in `signaling-server/` per folder, for a mistake that happens
// monthly. That is the trade the CEO ruled on in 2100a, and the correction to
// the number does not touch the ruling.
//
// WHY A STATIC READ IS ENOUGH FOR A SIGNAL — and where its errors go. This run
// replays the DDL of `initDb()` in source order (CREATE / ADD COLUMN / DROP /
// RENAME) and so reconstructs the schema a fresh boot would produce. That
// reconstruction can drift from the real one. It does not have to be perfect,
// because the CALLER never judges this state alone: it subtracts the gaps of
// the merge-base from the gaps of the folder and reports only the difference
// (`server/exportScopeSignal.ts`). Any parse quirk that is stable across both
// sides cancels itself out. Only a quirk in FRESHLY ADDED lines can speak up
// wrongly — and for exactly that there is the way past, which the notice names.
//
// HOW THE RECONSTRUCTION IS HELD AGAINST REALITY — and it is NOT by booting a
// server here, which this run cannot do. Measured 18.09.2026 against e54c64ee:
// the reconstruction gives exactly the 46 tables of `EXPORT_TABELLEN` and, for
// every exporting table, exactly its classified columns — this run is green.
// And the booted guard is green on `main` too, which says `EXPORT_TABELLEN`
// equals the REAL schema. Both together give what is wanted: reconstruction =
// classification = real schema. So the proof does not hang on a measurement
// somebody has to repeat; it is renewed at every publication, because a
// reconstruction that drifts makes THIS run red long before anybody asks.
// The mutants are in `tests/export-scope-signal.test.mjs`.
//
// AND IT IS NOT IN THE DEPLOY GATE, on purpose. A self-test of this run, hung
// in phase 0, would hold up delivery for everyone the moment the static reading
// drifted — the very failure this cover sheet exists to remove, rebuilt with
// its own bricks.
//
// RUN IT AT YOUR OWN BENCH:
//   node tests/export-scope-signal.mjs            # human, exit 1 when red
//   node tests/export-scope-signal.mjs --json     # for the caller
//   node tests/export-scope-signal.mjs <tree>     # judge another tree

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve, join } from 'node:path';

/** How a red is recognised. Green has no sentence — it says nothing at all. */
export const MARKER_RED = 'EXPORT SCOPE SIGNAL RED';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Where the schema is created, and where it is classified. */
export const SCHEMA_DIR = 'signaling-server';
export const CLASSIFICATION = 'signaling-server/account-export.js';

/**
 * Which files of `SCHEMA_DIR` carry the PRODUCTION schema.
 *
 * NOT `server.js` alone — measured 18.09.2026, `server_keys` is created in
 * `web-push.js`, and five more tables in the `al-id-*` / `space-al-id` modules.
 * With server.js alone the reconstruction gave 45 of the 46 tables, and the one
 * missing came back as an invented „stands in EXPORT_TABELLEN but is never
 * created" — a false positive at exactly the place the classification is right.
 *
 * Smokes and test helpers are left out: they create throwaway tables that no
 * boot of the server ever produces, and every one of those would speak up as an
 * unclassified table.
 */
export function schemaDateien(wurzel) {
  const dir = join(wurzel, SCHEMA_DIR);
  if (!existsSync(dir)) return [];
  const alle = readdirSync(dir)
    .filter((n) => (n.endsWith('.js') || n.endsWith('.mjs')))
    .filter((n) => !n.endsWith('.smoke.mjs') && !n.endsWith('.test.mjs') && !n.startsWith('test-'))
    .sort();
  // server.js first: the renames and drops at the top of `initDb()` have to run
  // before the other modules add their tables.
  const kopf = alle.filter((n) => n === 'server.js');
  return [...kopf, ...alle.filter((n) => n !== 'server.js')].map((n) => `${SCHEMA_DIR}/${n}`);
}

// ── 1) The schema, reconstructed from the DDL in server.js ──────────────────

/**
 * Strip LINE comments so a `CREATE TABLE` quoted in prose cannot be mistaken
 * for one that runs. Crude on purpose: it only has to be right about DDL lines,
 * and no DDL statement hides behind a `//` on its own line.
 *
 * BLOCK COMMENTS ARE LEFT STANDING, and that is a measurement, not laziness.
 * A `/* … *\/` pass ate 1.1 of the 1.8 million characters of server.js
 * (measured 18.09.2026) — a regex literal or a division in the source opens a
 * false comment that then runs to the next `*\/`, and seven real tables
 * disappeared with it. The risk it would have removed is smaller: a block
 * comment would have to quote a whole `CREATE TABLE <name> (`, on one line, to
 * speak up wrongly. The counter-check in tests/export-scope-signal.test.mjs
 * holds the table count against the booted guard's.
 */
function withoutComments(src) {
  return src.replace(/^[ \t]*\/\/.*$/gm, ' ').replace(/([^:])\/\/.*$/gm, '$1');
}

/** The column names out of a CREATE TABLE body, top-level commas only. */
function columnsOf(body) {
  const teile = [];
  let tiefe = 0;
  let jetzt = '';
  for (const z of body) {
    if (z === '(') tiefe++;
    else if (z === ')') tiefe--;
    if (z === ',' && tiefe === 0) { teile.push(jetzt); jetzt = ''; continue; }
    jetzt += z;
  }
  teile.push(jetzt);
  const nichtSpalte = new Set(['primary', 'unique', 'foreign', 'check', 'constraint', 'key']);
  const raus = [];
  for (const t of teile) {
    const wort = t.trim().split(/[\s(]/)[0].replace(/^["'`\[]|["'`\]]$/g, '');
    if (!wort || nichtSpalte.has(wort.toLowerCase())) continue;
    raus.push(wort);
  }
  return raus;
}

/** Find the body of the CREATE TABLE whose opening `(` sits at `ab`. */
function klammerInhalt(src, ab) {
  let tiefe = 0;
  for (let i = ab; i < src.length; i++) {
    if (src[i] === '(') tiefe++;
    else if (src[i] === ')') { tiefe--; if (tiefe === 0) return src.slice(ab + 1, i); }
  }
  return null;
}

const NAME = '[`"\'\\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\'\\]]?';

/**
 * Replay the DDL in source order and return `{ table: [column, …] }`.
 *
 * SOURCE ORDER IS THE POINT. `initDb()` renames, then creates, then adds, then
 * drops; a set of everything that was ever named would count the migration
 * scratch tables (`push_tokens_mig`, `al_id_registry_new`, …) as real, and they
 * are dropped again three lines later.
 */
export function schemaAusQuelle(serverJs) {
  const src = withoutComments(serverJs);
  const schema = new Map();
  // What a DROP took away, kept for the rebuild pattern below.
  const gestrichen = new Map();

  const muster = new RegExp(
    '\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?' + NAME + '\\s*\\('
    + '|\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?' + NAME
    + '|\\bALTER\\s+TABLE\\s+' + NAME + '\\s+ADD\\s+COLUMN\\s+' + NAME
    + '|\\bALTER\\s+TABLE\\s+' + NAME + '\\s+DROP\\s+COLUMN\\s+' + NAME
    + '|\\bALTER\\s+TABLE\\s+' + NAME + '\\s+RENAME\\s+COLUMN\\s+' + NAME + '\\s+TO\\s+' + NAME
    + '|\\bALTER\\s+TABLE\\s+' + NAME + '\\s+RENAME\\s+TO\\s+' + NAME,
    'gi',
  );

  for (let m = muster.exec(src); m; m = muster.exec(src)) {
    const [, create, drop, addT, addC, dropT, dropC, renCT, renCA, renCB, renTA, renTB] = m;
    if (create) {
      const inhalt = klammerInhalt(src, m.index + m[0].length - 1);
      if (inhalt !== null) schema.set(create, columnsOf(inhalt));
    } else if (drop) {
      if (schema.has(drop)) gestrichen.set(drop, schema.get(drop));
      schema.delete(drop);
    } else if (addT) {
      const s = schema.get(addT);
      if (s && !s.includes(addC)) s.push(addC);
    } else if (dropT) {
      const s = schema.get(dropT);
      if (s) schema.set(dropT, s.filter((c) => c !== dropC));
    } else if (renCT) {
      const s = schema.get(renCT);
      if (s) schema.set(renCT, s.map((c) => (c === renCA ? renCB : c)));
    } else if (renTA) {
      const s = schema.get(renTA);
      if (s) {
        schema.delete(renTA);
        // THE REBUILD PATTERN, and why it is a UNION and not a replacement.
        // `CREATE TABLE x_new` → `DROP TABLE x` → `RENAME x_new TO x` sits in
        // server.js three times (al_id_registry, push_tokens twice,
        // al_id_vouchers), and every one of them stands inside an `if` that
        // only fires on a LEGACY database — a fresh boot, which is what the
        // guard measures, never runs it. Replaying it flat took three columns
        // off `al_id_registry` that the ALTERs above had added
        // (forced_word/forced_at/forced_kind) and reported all three as
        // classified-but-nonexistent. Keeping both sides is the reading that
        // matches the fresh boot; what it can get wrong is a column a rebuild
        // really removes, and that error is bounded by the base subtraction in
        // the caller.
        const vorher = gestrichen.get(renTB) ?? [];
        schema.set(renTB, [...s, ...vorher.filter((c) => !s.includes(c))]);
      }
    }
  }
  return schema;
}

// ── 2) The gaps ─────────────────────────────────────────────────────────────

/**
 * The three entry forms, ready to paste — the same shape the booted guard
 * offers, and for the same reason: out of a stopped publication this makes an
 * insertion. The `wo` suggestion follows the table's real columns.
 */
function eintragsVorschlag(tabelle, spalten) {
  const hat = (c) => spalten.includes(c);
  const wo = hat('device_id') ? `wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),`
    : hat('space_id') ? `wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),`
    : hat('al_id') ? `wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),`
    : `wo: (ctx) => ({ sql: inListe('<spalte>', ctx.geraete), params: ctx.geraete }), // Spalte selbst wählen`;
  return [
    '    a) It belongs in the export:',
    `       ${tabelle}: {`,
    `         gruppe: '${tabelle}',`,
    `         beschreibung: '<one sentence, min. 20 chars: what this says about the person>',`,
    `         ${wo}`,
    `         spalten: [${spalten.map((c) => `'${c}'`).join(', ')}],`,
    '         weggelassen: {},',
    '       },',
    '',
    '    b) Name it only as a category (the blocks case):',
    `       ${tabelle}: { nur_kategorie: '<reason>' },`,
    '',
    '    c) Not in the export at all:',
    `       ${tabelle}: { nicht_im_export: '<reason: why nothing here is about a person>' },`,
  ];
}

/**
 * Collect ALL gaps, never throw on the first. That sharpness the guard gave up
 * once already (its header on `assertEq` and cover sheet 1538): behind the
 * missing table lay a missing column, and whoever entered only the reported
 * name pushed back into the same red gate.
 *
 * EACH GAP CARRIES ATOMIC `keys` BESIDE ITS `id`, and the caller subtracts on
 * those, not on the id (`server/exportScopeSignal.ts`). Per id it would go
 * wrong both ways: a gap that grew from one unclassified column to two has a
 * different id on each side and would count as wholly new, and a gap somebody
 * made SMALLER would stop the very folder that repaired half of it.
 */
export function luecken(schema, EXPORT_TABELLEN, exportierendeTabellen) {
  const raus = [];
  const echt = [...schema.keys()].sort();

  for (const t of echt) {
    if (t in EXPORT_TABELLEN) continue;
    const s = schema.get(t) ?? [];
    raus.push({
      id: `table:${t}`,
      keys: [`table:${t}`],
      text: [
        `Table \`${t}\` is created in ${SCHEMA_DIR}/, but it is not in`,
        '    EXPORT_TABELLEN (signaling-server/account-export.js).',
        '',
        `    Its columns: ${s.join(', ') || '(none)'}`,
        '',
        '    Enter ONE of the three forms:',
        '',
        ...eintragsVorschlag(t, s),
      ].join('\n'),
    });
  }

  for (const t of Object.keys(EXPORT_TABELLEN)) {
    if (schema.has(t)) continue;
    raus.push({
      id: `phantom-table:${t}`,
      keys: [`phantom-table:${t}`],
      text: [
        `Table \`${t}\` stands in EXPORT_TABELLEN, but ${SCHEMA_DIR}/ does not create it`,
        '    (typo, or the table was removed and the entry stayed behind).',
        '',
        `    Take the entry \`${t}\` out of EXPORT_TABELLEN.`,
      ].join('\n'),
    });
  }

  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    const s = schema.get(tabelle);
    if (!s) continue; // No such table — already stated above.
    const eingeordnet = [...eintrag.spalten, ...Object.keys(eintrag.weggelassen ?? {})];
    const offen = s.filter((c) => !eingeordnet.includes(c));
    const erfunden = eingeordnet.filter((c) => !s.includes(c));
    if (offen.length) {
      raus.push({
        id: `columns:${tabelle}:${offen.join(',')}`,
        keys: offen.map((c) => `column:${tabelle}.${c}`),
        text: [
          `Table \`${tabelle}\` exports, but these columns are not classified:`,
          `    ${offen.join(', ')}`,
          '',
          '    Each goes either into `spalten` (then it stands in the Art. 15 export) or',
          '    into `weggelassen` with a reason (min. 10 chars, so the decision stays',
          '    readable afterwards) — in signaling-server/account-export.js:',
          '',
          `       spalten: [..., ${offen.map((c) => `'${c}'`).join(', ')}],`,
          '       weggelassen: {',
          ...offen.map((c) => `         ${c}: '<Grund>',`),
          '       },',
        ].join('\n'),
      });
    }
    if (erfunden.length) {
      raus.push({
        id: `phantom-columns:${tabelle}:${erfunden.join(',')}`,
        keys: erfunden.map((c) => `phantom-column:${tabelle}.${c}`),
        text: [
          `Table \`${tabelle}\`: these classified columns do not exist:`,
          `    ${erfunden.join(', ')}`,
          '',
          `    Real columns are: ${s.join(', ')}`,
          '',
          '    Take them out of `spalten`/`weggelassen` or correct the name.',
        ].join('\n'),
      });
    }
    const ohneGrund = Object.entries(eintrag.weggelassen ?? {})
      .filter(([, grund]) => typeof grund !== 'string' || grund.trim().length < 10)
      .map(([sp]) => sp);
    if (ohneGrund.length) {
      raus.push({
        id: `no-reason:${tabelle}:${ohneGrund.join(',')}`,
        keys: ohneGrund.map((c) => `no-reason:${tabelle}.${c}`),
        text: [
          `Table \`${tabelle}\`: these omitted columns name no reason:`,
          `    ${ohneGrund.join(', ')}`,
          '',
          '    An empty field would be a decision nobody can read up afterwards.',
          '    Write one sentence per column (min. 10 chars) on why it stays out.',
        ].join('\n'),
      });
    }
  }
  return raus;
}

// ── 3) Measure one tree ─────────────────────────────────────────────────────

export async function messen(wurzel) {
  if (!existsSync(join(wurzel, CLASSIFICATION)))
    return { ok: false, grund: `${CLASSIFICATION} does not exist in ${wurzel}` };
  const dateien = schemaDateien(wurzel);
  if (dateien.length === 0)
    return { ok: false, grund: `${SCHEMA_DIR}/ carries no schema files in ${wurzel}` };
  const quelle = dateien.map((f) => readFileSync(join(wurzel, f), 'utf8')).join('\n;\n');
  const schema = schemaAusQuelle(quelle);
  // An EMPTY reconstruction never counts as „everything classified": zero
  // tables means nothing was measured, not that nothing is missing. Otherwise
  // a renamed `initDb` would be the most confident all-clear there is.
  if (schema.size === 0)
    return { ok: false, grund: `no CREATE TABLE found in ${SCHEMA_DIR}/ — nothing was measured` };
  let mod;
  try {
    mod = await import(pathToFileURL(join(wurzel, CLASSIFICATION)).href);
  } catch (e) {
    return { ok: false, grund: `${CLASSIFICATION} could not be read: ${String(e)}` };
  }
  if (!mod.EXPORT_TABELLEN || typeof mod.exportierendeTabellen !== 'function')
    return { ok: false, grund: `${CLASSIFICATION} carries no EXPORT_TABELLEN/exportierendeTabellen` };
  return { ok: true, tabellen: schema.size, gaps: luecken(schema, mod.EXPORT_TABELLEN, mod.exportierendeTabellen) };
}

// ── 4) Called directly ──────────────────────────────────────────────────────

const direkt = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (direkt) {
  const args = process.argv.slice(2);
  const alsJson = args.includes('--json');
  const wurzel = resolve(args.find((a) => !a.startsWith('--')) ?? resolve(__dirname, '..'));
  const r = await messen(wurzel);
  if (alsJson) {
    process.stdout.write(JSON.stringify(r) + '\n');
    process.exit(r.ok ? 0 : 2);
  }
  if (!r.ok) {
    process.stderr.write(`export scope signal: no judgement — ${r.grund}\n`);
    process.exit(2);
  }
  if (r.gaps.length === 0) process.exit(0);
  process.stderr.write(
    `${MARKER_RED} — ${r.gaps.length} gap(s) in the Art. 15 classification (${r.tabellen} tables read):\n\n`
    + r.gaps.map((l, i) => `${i + 1}. ${l.text}`).join('\n\n') + '\n',
  );
  process.exit(1);
}
