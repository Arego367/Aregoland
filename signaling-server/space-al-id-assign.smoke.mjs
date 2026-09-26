// Eine bestimmte AL-H-ID von Hand an ein Haus geben (Deckblatt 1100m).
//
// Der Vorrat unter fünf Zeichen gilt seit 1099e für Häuser genauso wie für
// Personen — `AL-H-1` bis `AL-H-ZZZZ` vergibt der Zähler nie. Bei Personen führt
// der Gutschein (2.1.17) aus diesem Vorrat heraus; bei Häusern führte bisher
// nichts. Gut eine Million Adressen lagen damit hinter einer Tür ohne Klinke.
// `space-al-id.mjs` ist die Klinke.
//
// Geprüft wird das ECHTE Skript (`spawnSync`), nicht ein `INSERT` von Hand —
// dieselbe Machart wie beim Freibrief in `al-id-forced-swap.smoke.mjs`. Ein Test,
// der die Datenbank selbst beschreibt, prüft nur die Datenbank.
//
// Geprüft:
//   1. Setzen klappt: die Adresse steht am Haus, `seq = 0` (nicht aus dem
//      Zähler), und der Nachweis-Satz liegt in `space_al_id_assignments`.
//   2. Die ALTE Adresse ist tot — sie steht nirgends mehr.
//   3. Der Gründer bekommt eine Meldung vorbereitet (`forced_kind = 'assigned'`,
//      `forced_at` gesetzt) — und zwar OHNE Wort: es wurde nichts weggenommen.
//      Dass sie beim Heartbeat wirklich ankommt, prüft `al-id-forced-swap`.
//   4. Abgewiesen wird: eine schon vergebene Adresse, eine aus der
//      Schimpfwort-Liste, eine unmögliche, ein unbekanntes Haus, ein fehlender
//      oder zu kurzer Nachweis-Satz und ein Name der Notfall-Hilfe (R3 — den
//      bekommt niemand, auch kein Nachgewiesener).
//   5. Ein FREIBRIEF (1099c) an genau dieser Adresse hebt die Schimpfwort-Sperre
//      auf — der Weg, auf dem ein offiziell eingetragener Name zu seinem Träger
//      kommt. Mit Gegenprobe: ohne ihn bleibt dieselbe Adresse abgewiesen.
//   6. Die RESERVIERTE Liste sticht dieser Weg dagegen sehr wohl — genau dafür
//      ist sie da (nicht frei wählbar, aber von uns vergebbar).
//   7. `list` zeigt die gesetzte Adresse samt Nachweis.
//   9. Jede Form (1431g): `Aregoland` ganz ohne Vorsilbe lässt sich setzen, und
//      zwar in der getippten Schreibweise. Eine gefaltet gleiche (`AREG0LAND`)
//      setzt das Skript nur mit `--trotz-aehnlich` — vorher sagt es, womit sie
//      verwechselt werden kann.
//   8. Die ALTE Adresse war kein Schlüssel — wirklich nachgesehen statt zitiert:
//      `invite_registry` kennt gar keine AL-H-ID-Spalte, und der JOIN, mit dem
//      `GET /spaces` das Verzeichnis liest, liefert die neue Adresse.
//
// Lauf: `node signaling-server/space-al-id-assign.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-al-id-assign-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Der Import startet `server.listen`, es wird also wirklich gehorcht — darum
// ein Port aus der Vergabe.
process.env.DB_PATH = TEST_DB;
process.env.PORT = String(await smokePort());

await import('./server.js');   // legt das echte Schema an
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let ok = 0;
let bad = 0;
function check(cond, msg) {
  if (cond) { ok++; console.log(`✓ ${msg}`); }
  else { bad++; console.error(`✗ ${msg}`); }
}

const NOW = new Date().toISOString();

/** Das echte Skript fahren — so, wie es auf dem Server aufgerufen wird. */
function werkzeug(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'space-al-id.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB },
    encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function freibrief(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-exemption.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB },
    encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function hausZeile(spaceId) {
  const rows = db.exec(
    `SELECT al_id, seq, forced_word, forced_at, forced_kind FROM al_id_registry WHERE device_id = ? AND kind = 'space'`,
    [spaceId]);
  if (!rows.length || !rows[0].values.length) return null;
  const [al_id, seq, forced_word, forced_at, forced_kind] = rows[0].values[0];
  return { al_id, seq, forced_word, forced_at, forced_kind };
}
function traegtIrgendwer(alId) {
  for (const t of ['al_id_registry', 'al_id_account_anchor']) {
    const r = db.exec(`SELECT COUNT(*) FROM ${t} WHERE UPPER(al_id) = UPPER(?)`, [alId]);
    if (r.length && Number(r[0].values[0][0]) > 0) return true;
  }
  return false;
}

// ── Aufbau: ein Haus aus dem Zähler, ein zweites als Platzhalter ────────────
db.run(`INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at)
        VALUES ('haus-1', 'AL-H-10000', 'space', 1048576, ?)`, [NOW]);
db.run(`INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at)
        VALUES ('haus-2', 'AL-H-10001', 'space', 1048577, ?)`, [NOW]);

const NACHWEIS = 'Stadt Musterstadt, Amtsschreiben lag vor';

// ── 1) Setzen klappt. ──────────────────────────────────────────────────────
const gesetzt = werkzeug('set', 'haus-1', 'AL-H-42', NACHWEIS);
check(gesetzt.code === 0, `1 Setzen geht durch (${gesetzt.out.trim().split('\n')[0]})`);
const z1 = hausZeile('haus-1');
check(z1?.al_id === 'AL-H-42', `1 das Haus trägt die gesetzte Adresse (${z1?.al_id})`);
check(Number(z1?.seq) === 0, '1 seq = 0 — nicht aus dem Zähler');
{
  const r = db.exec(`SELECT note FROM space_al_id_assignments WHERE al_id = 'AL-H-42'`);
  check(r.length && r[0].values[0][0] === NACHWEIS, '1 der Nachweis-Satz ist abgelegt');
}

// ── 2) Die alte Adresse ist tot. ───────────────────────────────────────────
check(!traegtIrgendwer('AL-H-10000'), '2 die alte Adresse steht nirgends mehr');

// ── 3) Der Gründer bekommt eine Meldung — ohne Wort. ───────────────────────
check(z1?.forced_kind === 'assigned', '3 die Meldung hat ihre eigene Art (assigned)');
check(!!z1?.forced_at, '3 mit Zeitpunkt');
check(z1?.forced_word === null, '3 und OHNE getroffenes Wort — es wurde nichts weggenommen');

// ── 4) Was abgewiesen wird. ────────────────────────────────────────────────
const abgewiesen = [
  [['set', 'haus-2', 'AL-H-42', NACHWEIS], 'schon vergeben'],
  [['set', 'haus-2', 'AL-H-9FUCK2', NACHWEIS], 'Schimpfwort-Liste'],
  // 1431g: Die Form ist die des Gutscheins — Bindestriche einzeln, Zeichen
  // lateinisch. Was bis dahin am `AL-H-`-Zwang scheiterte (`AL-4711`,
  // `AL-H-MÜNCHEN`), geht jetzt; siehe 9.
  [['set', 'haus-2', 'AL-H--X', NACHWEIS], 'zwei Bindestriche hintereinander'],
  [['set', 'haus-2', 'AL-H-\u0410BC', NACHWEIS], 'kyrillisches А'],
  [['set', 'haus-2', 'AL-H-' + 'X'.repeat(33), NACHWEIS], 'zu lang'],
  [['set', 'gibtesnicht', 'AL-H-43', NACHWEIS], 'unbekanntes Haus'],
  [['set', 'haus-2', 'AL-H-43'], 'kein Nachweis-Satz'],
  [['set', 'haus-2', 'AL-H-43', 'kurz'], 'Alibi-Satz'],
  [['set', 'haus-2', 'AL-H-NOTRUF1', NACHWEIS], 'Name der Notfall-Hilfe (R3)'],
];
for (const [args, warum] of abgewiesen) {
  check(werkzeug(...args).code === 1, `4 abgewiesen: ${warum}`);
}
check(hausZeile('haus-2')?.al_id === 'AL-H-10001', '4 und Haus 2 trägt weiter seine alte Adresse');

// ── 5) Freibrief hebt die Schimpfwort-Sperre auf. ──────────────────────────
// Erst die Gegenprobe (oben schon: ohne Freibrief abgewiesen), dann mit.
check(freibrief('create', 'AL-H-9FUCK2', 'eingetragene Firma, Registerauszug lag vor').code === 0,
  '5 Freibrief für die Haus-Adresse eingetragen');
check(werkzeug('set', 'haus-2', 'AL-H-9FUCK2', NACHWEIS).code === 0,
  '5 mit Freibrief geht dieselbe Adresse durch');
check(hausZeile('haus-2')?.al_id === 'AL-H-9FUCK2', '5 und steht am Haus');

// ── 6) Die reservierte Liste sticht dieser Weg. ────────────────────────────
// Genau dafür ist Liste 2 da: nicht frei wählbar, aber von uns vergebbar.
db.run(`INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at)
        VALUES ('haus-3', 'AL-H-10002', 'space', 1048578, ?)`, [NOW]);
check(werkzeug('set', 'haus-3', 'AL-H-Arego', 'Aras selbst, eigenes Haus').code === 0,
  '6 ein reservierter Name lässt sich von Hand vergeben');
check(hausZeile('haus-3')?.al_id === 'AL-H-Arego', '6 in der eingetippten Schreibweise');

// ── 8) Die alte Adresse war kein SCHLÜSSEL — nachgesehen, nicht zitiert. ───
//
// Der Tausch ist nur vertretbar, wenn an der alten Adresse nichts hängt. Zwei
// Stellen, an denen sie hängen KÖNNTE, und beide werden hier wirklich gefragt:
//
//   • Einladungen. `invite_registry` kennt gar keine Spalte `al_id` — sie läuft
//     über `short_code` + `space_id`. Eine Einladung, die vor dem Setzen
//     ausgestellt wurde, zeigt danach unverändert auf dasselbe Haus.
//   • Das Verzeichnis. `GET /spaces` liest die Adresse bei jeder Abfrage frisch
//     per `LEFT JOIN al_id_registry ON reg.device_id = ps.space_id` — hier steht
//     derselbe JOIN, und er muss die NEUE liefern, nicht die gespeicherte alte.
{
  const spalten = db.exec(`PRAGMA table_info(invite_registry)`);
  const namen = spalten.length ? spalten[0].values.map((v) => String(v[1])) : [];
  check(namen.length > 0 && !namen.some((n) => /al_id/i.test(n)),
    `8 Einladungen kennen gar keine AL-H-ID (${namen.length} Spalten, keine davon al_id)`);

  db.run(`INSERT INTO invite_registry (short_code, space_id, space_name, role, founder_id, founder_name, created_at, last_heartbeat)
          VALUES ('EINL01', 'haus-1', 'Testhaus', 'member', 'AL-G1', 'G', ?, ?)`, [NOW, NOW]);
  const einl = db.exec(`SELECT space_id FROM invite_registry WHERE short_code = 'EINL01'`);
  check(einl.length && einl[0].values[0][0] === 'haus-1',
    '8 eine Einladung zeigt weiter auf dasselbe Haus');

  db.run(`INSERT INTO public_spaces (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
          VALUES ('haus-1', 'Testhaus', '', 'de', '[]', 1, 'AL-G1', ?, ?, 1, 18)`, [NOW, NOW]);
  const verz = db.exec(
    `SELECT reg.al_id FROM public_spaces ps
       LEFT JOIN al_id_registry reg ON reg.device_id = ps.space_id
      WHERE ps.space_id = 'haus-1'`);
  check(verz.length && verz[0].values[0][0] === 'AL-H-42',
    `8 das Verzeichnis liefert die NEUE Adresse (${verz.length ? verz[0].values[0][0] : '—'})`);
}

// ── 9) Jede Form (1431g). ──────────────────────────────────────────────────
//
// Aras (1431f): unser Haus heißt `Aregoland`, ganz ohne `AL-`. Nichts wird
// davorgesetzt, die Schreibweise bleibt, und die reservierte Liste sticht der
// Weg von Hand wie in 6.
check(werkzeug('set', 'haus-3', 'Aregoland', 'Unser eigenes Haus, Aras 1431f').code === 0,
  '9 Aregoland ohne Vorsilbe lässt sich setzen');
check(hausZeile('haus-3')?.al_id === 'Aregoland', '9 und steht so am Haus');
check(!traegtIrgendwer('AL-H-Aregoland') && !traegtIrgendwer('AL-Aregoland'), '9 nichts wurde davorgesetzt');
db.run(`INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at)
        VALUES ('haus-4', 'AL-H-10003', 'space', 1048579, ?)`, [NOW]);
const aehnlich = werkzeug('set', 'haus-4', 'AREG0LAND', NACHWEIS);
check(aehnlich.code === 1, '9 die gefaltet gleiche setzt es ohne Zusage nicht');
check(aehnlich.out.includes('Aregoland'), '9 und nennt, womit sie verwechselt werden kann');
check(hausZeile('haus-4')?.al_id === 'AL-H-10003', '9 Haus 4 trägt bis dahin seine alte');
check(werkzeug('set', 'haus-4', 'AREG0LAND', NACHWEIS, '--trotz-aehnlich').code === 0,
  '9 mit --trotz-aehnlich setzt es sie');
check(hausZeile('haus-4')?.al_id === 'AREG0LAND', '9 und beide stehen nebeneinander');
check(werkzeug('set', 'haus-4', 'Aregoland', NACHWEIS, '--trotz-aehnlich').code === 1,
  '9 die genaue Schreibweise eines anderen Hauses bleibt vergeben, auch mit Zusage');
check(werkzeug('set', 'haus-4', 'ST-Haus-München', NACHWEIS).code === 0, '9 eine fremde Vorsilbe mit Zeichen geht');

// ── 7) `list` zeigt sie. ───────────────────────────────────────────────────
const liste = werkzeug('list');
check(liste.code === 0 && liste.out.includes('AL-H-42') && liste.out.includes(NACHWEIS),
  '7 list zeigt die gesetzte Adresse samt Nachweis');

console.log(bad === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${bad} Prüfung(en) FEHLGESCHLAGEN.`);
process.exit(bad === 0 ? 0 : 1);
