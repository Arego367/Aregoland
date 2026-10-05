/**
 * Aregoland Signaling — DB-Layer (better-sqlite3 + WAL)
 *
 * Hintergrund: vorher lief der Signaling-Server auf sql.js (In-Memory-SQLite mit
 * periodischer Voll-Schreibung der ganzen Datei). Das verträgt sich nicht mit
 * zwei parallelen Prozessen auf derselben Datei — Last-Writer-Wins → stille
 * Datenverluste. WAL-Mode auf nativem SQLite ist der Standard-Weg für
 * "mehrere Prozesse, eine Datei": N Reader + 1 Writer mit OS-Locking.
 *
 * Diese Datei stellt eine schmale Kompat-Schicht über `better-sqlite3` bereit,
 * die dieselben Methoden anbietet wie die `Database`-Klasse von sql.js:
 *   - db.run(sql, params?)                — DDL oder DML
 *   - db.exec(sql, params?)               — liefert [{columns, values}] für SELECT
 *   - db.prepare(sql) → Statement         — .bind() / .step() / .getAsObject() / .free()
 *
 * Dadurch bleibt der existierende server.js-Code (heute über 30 000 Zeilen) unverändert; nur die
 * früheren `persistDb()`-Aufrufe entfallen (WAL persistiert sofort und sicher).
 */
import Database from 'better-sqlite3';
import { harvestAnchors, isAnchorColumn, rememberAnchor, looksLikeAnchor } from './eudi-guard.js';

/**
 * 1139: Die EINE Stelle, an der der Server einen EUDI-Anker in die Hand
 * bekommt. Jede Abfrage läuft hier durch, also wird hier gemerkt, welche Werte
 * Anker sind — der Riegel in `eudi-guard.js` erkennt sie danach an JEDEM
 * Ausgang wieder, egal welcher Endpunkt sie einbaut und unter welchem Feldnamen
 * sie reisen. Ein neuer Endpunkt braucht dafür nichts zu tun und kann nichts
 * vergessen (S12).
 *
 * Am Namen der Spalte, nicht an einer Tabellen-Liste: eine neue Tabelle mit
 * einer `eudi_hash`-Spalte ist von selbst mit drin.
 */
function harvestFromParams(sql, params) {
  if (typeof sql !== 'string' || !params) return;
  // Billiger Vorfilter — nur Statements, die überhaupt eine Anker-Spalte nennen.
  if (!sql.includes('eudi') && !sql.includes('EUDI')) return;
  const arr = Array.isArray(params) ? params : [params];
  for (const p of arr) if (looksLikeAnchor(p)) rememberAnchor(p);
}

class CompatStatement {
  constructor(stmt) {
    this._stmt = stmt;
    this._cols = stmt.reader ? stmt.columns().map((c) => c.name) : [];
    // Vorab merken, ob überhaupt eine Anker-Spalte dabei ist — dann kostet der
    // Riegel pro Zeile nichts weiter als diesen Blick.
    this._anchorCols = this._cols
      .map((name, i) => (isAnchorColumn(name) ? i : -1))
      .filter((i) => i >= 0);
    this._params = [];
    this._iter = null;
    this._lastRow = null;
  }

  // sql.js: stmt.bind([p1, p2, ...]) bindet Parameter für den nächsten step().
  bind(params) {
    this._params = Array.isArray(params) ? params : params == null ? [] : [params];
    this._iter = null;
    this._lastRow = null;
    harvestFromParams(this._stmt.source, this._params);
    return this;
  }

  // sql.js: stmt.step() rückt zum nächsten Zeilen-Resultat vor (false wenn fertig).
  step() {
    if (!this._iter) {
      const rawStmt = this._stmt.raw();
      this._iter = this._params.length > 0 ? rawStmt.iterate(this._params) : rawStmt.iterate();
    }
    const next = this._iter.next();
    if (next.done) {
      this._lastRow = null;
      return false;
    }
    this._lastRow = next.value;
    // 1139: Anker aus dieser Zeile merken (siehe harvestFromParams oben).
    for (const i of this._anchorCols) rememberAnchor(this._lastRow[i]);
    return true;
  }

  // sql.js: stmt.getAsObject() liefert die aktuelle Zeile als {col: value, ...}.
  getAsObject() {
    if (!this._lastRow) return {};
    const obj = {};
    for (let i = 0; i < this._cols.length; i++) {
      obj[this._cols[i]] = this._lastRow[i];
    }
    return obj;
  }

  // sql.js: stmt.get() liefert die aktuelle Zeile als Array.
  get() {
    return this._lastRow ? [...this._lastRow] : [];
  }

  // sql.js: stmt.free() gibt das Statement frei.
  free() {
    if (this._iter && typeof this._iter.return === 'function') {
      try { this._iter.return(); } catch { /* ignore */ }
    }
    this._iter = null;
    this._params = [];
    this._lastRow = null;
    return true;
  }
}

const STATEMENT_CACHE_MAX = 512;

class CompatDb {
  constructor(filePath) {
    this._raw = new Database(filePath);
    // WAL-Mode → mehrere Prozesse auf derselben Datei (1 Writer, N Reader).
    this._raw.pragma('journal_mode = WAL');
    // NORMAL ist der empfohlene Sync-Modus im WAL-Betrieb (Robustheit ↔ Speed).
    this._raw.pragma('synchronous = NORMAL');
    // Default-Wartezeit auf Locks (5 s) — verhindert sofortige BUSY-Fehler bei Schreib-Kollisionen.
    this._raw.pragma('busy_timeout = 5000');
    this._raw.pragma('foreign_keys = ON');
    // 2107: prepared statements are kept per SQL text. `exec` and `run` used to
    // prepare on EVERY call, and at a house room that is paid per recipient:
    // the membership and ban check behind every frame asks four to five
    // queries per member device. Measured (2107a, 400 member devices at
    // `space-mls:`): 14 of 30 s server CPU sat in `prepare` alone.
    // Bounded, because 28 call sites build their SQL with a variable
    // `IN (…)` list — every length is its own text. Full means: start over,
    // not evict one by one; a cold statement costs one `prepare`, exactly what
    // every call cost before.
    this._stmts = new Map();
  }

  _stmt(sql) {
    let stmt = this._stmts.get(sql);
    if (!stmt) {
      stmt = this._raw.prepare(sql);
      if (this._stmts.size >= STATEMENT_CACHE_MAX) this._stmts.clear();
      this._stmts.set(sql, stmt);
    }
    return stmt;
  }

  // sql.js: db.run(sql, params?) — DDL oder DML; Rückgabe wird vom Aufrufer nicht ausgewertet.
  run(sql, params) {
    if (params === undefined || params === null) {
      // Multi-Statement-fähig (für ad-hoc-DDL aus dem Init-Block). exec() bindet keine Parameter.
      this._raw.exec(sql);
      return;
    }
    const arr = Array.isArray(params) ? params : [params];
    // 1139: auch beim Schreiben merken. Ein Anker, den der Client gerade erst
    // geschickt hat, ist sonst bis zum ersten Lesen ungeschützt.
    harvestFromParams(sql, arr);
    this._stmt(sql).run(arr);
  }

  // sql.js: db.exec(sql, params?) — für SELECT [{columns, values}], sonst [].
  // Achtung: die sql.js-Version unterstützt nur EIN Statement; das hier ebenso.
  exec(sql, params) {
    const stmt = this._stmt(sql);
    if (stmt.reader) {
      const rawStmt = stmt.raw();
      const arr = params === undefined || params === null
        ? []
        : Array.isArray(params) ? params : [params];
      harvestFromParams(sql, arr);
      const values = arr.length > 0 ? rawStmt.all(arr) : rawStmt.all();
      if (values.length === 0) return [];
      const columns = stmt.columns().map((c) => c.name);
      // 1139: hier läuft JEDES Lesen durch — die Anker aus diesem Ergebnis
      // merken, damit der Riegel sie an jedem Ausgang wiedererkennt.
      harvestAnchors(columns, values);
      return [{ columns, values }];
    }
    if (params === undefined || params === null) {
      stmt.run();
    } else {
      const arr = Array.isArray(params) ? params : [params];
      harvestFromParams(sql, arr);
      stmt.run(arr);
    }
    return [];
  }

  // sql.js: db.prepare(sql) → Statement (mit .bind, .step, .getAsObject, .free).
  prepare(sql) {
    return new CompatStatement(this._raw.prepare(sql));
  }

  // sql.js: db.export() liefert das DB-File als Uint8Array. better-sqlite3 schreibt direkt
  // auf die Platte → export() wird nicht mehr gebraucht. Bleibt als No-Op für Aufrufer-Kompat.
  export() {
    return null;
  }

  close() {
    this._raw.close();
  }
}

export function openDb(filePath) {
  return new CompatDb(filePath);
}
