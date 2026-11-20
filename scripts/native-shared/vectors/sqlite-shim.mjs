// The few better-sqlite3 calls the Nest daemon's stores make, over Node's own
// `node:sqlite` (4459w). Only the vector writers that run a real Nest load it
// (through `sqlite-hook.mjs`), so `pnpm build` runs them where the gate has no
// native better-sqlite3 build; the daemon itself keeps better-sqlite3.
import { DatabaseSync } from 'node:sqlite';

export default class Database {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.depth = 0;
  }
  exec(sql) {
    this.db.exec(sql);
    return this;
  }
  prepare(sql) {
    return this.db.prepare(sql);
  }
  pragma(text) {
    return this.db.prepare(`PRAGMA ${text}`).all();
  }
  transaction(fn) {
    return (...args) => {
      const top = this.depth === 0;
      const point = `t${this.depth}`;
      this.db.exec(top ? 'BEGIN' : `SAVEPOINT ${point}`);
      this.depth++;
      try {
        const out = fn(...args);
        this.depth--;
        this.db.exec(top ? 'COMMIT' : `RELEASE ${point}`);
        return out;
      } catch (e) {
        this.depth--;
        this.db.exec(top ? 'ROLLBACK' : `ROLLBACK TO ${point}`);
        throw e;
      }
    };
  }
  close() {
    this.db.close();
  }
}
