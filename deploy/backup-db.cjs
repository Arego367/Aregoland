// Copy, empty and VACUUM the app database for `backup-secrets.sh` — with the
// app's OWN SQLite (better-sqlite3 in the image `aregoland-signaling`), 2728.
//
// WHY NOT THE HOST'S sqlite3: from 29.08.2026 the backup carried no database
// for 34 nights. The host CLI (3.45.1) cannot parse the index
// `idx_al_id_registry_canon` (2704 characters, `alIdCanonSql` in
// signaling-server/al-id-policy.js, commit c74c4d75 of 28.08.): every command
// on the copy ended in „parser stack overflow", the database itself was fine
// (quick_check ok with the app's 3.49.2). Whatever SQL the app writes, its own
// SQLite reads — a second SQLite on the host can always fall behind it again.
//
// Called as:  node backup-db.cjs <source> <target> <tables> <table.column …>
// (the lists space-separated, from FLUECHTIGE_TABELLEN / FLUECHTIGE_SPALTEN).
// Prints `geleert: …` and `spalten: …` on stdout; any failure goes to stderr as
// `FEHLER <step>: <sqlite message>`, exit 1, and the target is removed — a
// copy that could not be emptied carries deleted data on (the safeguard).
'use strict'
const fs = require('node:fs')
const Database = require('better-sqlite3')

const [quelle, ziel, tabellen = '', spaltenListe = ''] = process.argv.slice(2)
const woerter = (s) => s.split(/\s+/).filter(Boolean)
// Names go into SQL as identifiers — only plain names, never a list entry with quotes.
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

let schritt = 'Aufruf'
function fehler(e) {
  try { fs.rmSync(ziel, { force: true }) } catch {}
  for (const n of ['-wal', '-shm', '-journal']) { try { fs.rmSync(ziel + n, { force: true }) } catch {} }
  process.stderr.write(`FEHLER ${schritt}: ${e && e.message ? e.message : e}\n`)
  process.exit(1)
}

async function main() {
  if (!quelle || !ziel) throw new Error('usage: backup-db.cjs <source> <target> [tables] [table.column …]')
  for (const t of woerter(tabellen)) if (!NAME.test(t)) throw new Error(`table name not plain: ${t}`)
  for (const e of woerter(spaltenListe)) {
    const [t, s, rest] = e.split('.')
    if (!NAME.test(t || '') || !NAME.test(s || '') || rest !== undefined) throw new Error(`column entry not table.column: ${e}`)
  }

  // The SQLite online backup: takes the WAL contents along, works on the live file.
  schritt = 'Kopieren'
  if (!fs.existsSync(quelle)) throw new Error(`${quelle} missing`)
  const src = new Database(quelle, { readonly: true, fileMustExist: true })
  try { await src.backup(ziel) } finally { src.close() }

  const db = new Database(ziel, { fileMustExist: true })
  try {
    // One file, no -wal beside it; and overwrite freed bytes on top of the VACUUM.
    schritt = 'Vorbereiten'
    db.pragma('journal_mode = DELETE')
    db.pragma('secure_delete = ON')
    const hatTabelle = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")

    schritt = 'Leeren'
    const geleert = []
    for (const t of woerter(tabellen)) {
      if (!hatTabelle.get(t)) continue
      db.exec(`DELETE FROM "${t}"`)
      geleert.push(t)
    }
    const spalten = []
    for (const e of woerter(spaltenListe)) {
      const [t, s] = e.split('.')
      if (!hatTabelle.get(t)) continue
      // Columns come by ALTER TABLE at runtime and are missing on an old database (1181).
      if (!db.pragma(`table_info("${t}")`).some((c) => c.name === s)) continue
      db.exec(`UPDATE "${t}" SET "${s}" = NULL`)
      spalten.push(e)
    }

    schritt = 'VACUUM'
    db.exec('VACUUM')

    schritt = 'Integritätsprüfung'
    const ergebnis = db.pragma('integrity_check', { simple: true })
    if (ergebnis !== 'ok') throw new Error(String(ergebnis))

    process.stdout.write(`geleert: ${geleert.join(' ') || 'keine'}\nspalten: ${spalten.join(' ') || 'keine'}\nsqlite: ${db.prepare('SELECT sqlite_version() AS v').get().v}\n`)
  } finally {
    db.close()
  }
}

main().catch(fehler)
