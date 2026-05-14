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
 * Dadurch bleibt der existierende ~4800-Zeilen-server.js-Code unverändert; nur die
 * früheren `persistDb()`-Aufrufe entfallen (WAL persistiert sofort und sicher).
 */
import Database from 'better-sqlite3';

class CompatStatement {
  constructor(stmt) {
    this._stmt = stmt;
    this._cols = stmt.reader ? stmt.columns().map((c) => c.name) : [];
    this._params = [];
    this._iter = null;
    this._lastRow = null;
  }

  // sql.js: stmt.bind([p1, p2, ...]) bindet Parameter für den nächsten step().
  bind(params) {
    this._params = Array.isArray(params) ? params : params == null ? [] : [params];
    this._iter = null;
    this._lastRow = null;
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
  }

  // sql.js: db.run(sql, params?) — DDL oder DML; Rückgabe wird vom Aufrufer nicht ausgewertet.
  run(sql, params) {
    if (params === undefined || params === null) {
      // Multi-Statement-fähig (für ad-hoc-DDL aus dem Init-Block). exec() bindet keine Parameter.
      this._raw.exec(sql);
      return;
    }
    const arr = Array.isArray(params) ? params : [params];
    this._raw.prepare(sql).run(arr);
  }

  // sql.js: db.exec(sql, params?) — für SELECT [{columns, values}], sonst [].
  // Achtung: die sql.js-Version unterstützt nur EIN Statement; das hier ebenso.
  exec(sql, params) {
    const stmt = this._raw.prepare(sql);
    if (stmt.reader) {
      const rawStmt = stmt.raw();
      const arr = params === undefined || params === null
        ? []
        : Array.isArray(params) ? params : [params];
      const values = arr.length > 0 ? rawStmt.all(arr) : rawStmt.all();
      if (values.length === 0) return [];
      const columns = stmt.columns().map((c) => c.name);
      return [{ columns, values }];
    }
    if (params === undefined || params === null) {
      stmt.run();
    } else {
      const arr = Array.isArray(params) ? params : [params];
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
