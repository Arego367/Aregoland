// 7240 — the word list: words that may not be written where everybody reads.
//
// Aras' own entries (KZ, area „Wünsche“): the word, a reason, and optionally a
// language and a meaning. Built for the wishes for Aregoland, but tied to
// nothing: a list has a SCOPE ('aregoland' is ours), so lists for houses and
// groups (plan 7242) can stand beside it and use the same check.
//
// THE CHECK (`findListedWord`) runs twice with the same result: here at every
// write, and in the app while a person types (`core/src/formats/word_check.rs`,
// the same rules in the core — CHANGE BOTH TOGETHER). What counts:
//   * a whole word, upper and lower case alike; a listed word that merely sits
//     inside another word passes („Rauchfuckel“);
//   * stretched („fuuuck“): a letter three times or more, u/i/y/ä/ö/ü from two,
//     or two letters doubled at once („ffuuck“). One doubled consonant or
//     a/e/o is another word („Bot“ is not „Boot“) and passes;
//   * disguised: separators between the letters („f.u.c.k“, „fu-ck“), single
//     letters with spaces („f u c k“), a sign or digit for a letter („f*ck“,
//     „sh1t“) as long as at least half of the letters are really there;
//   * an entry with a digit in it („1488“) counts only exactly as it stands.
//
// A newly accepted word touches nothing that is already published: the check
// runs only when something is written.

import { randomBytes } from 'node:crypto';

/** The four reasons Aras can pick; the app says them in the reader's language. Anything else is his own sentence. */
export const WORD_REASONS = Object.freeze(['swear', 'insult', 'hate', 'ad']);
export const WORD_MAX = 40;
export const WORD_REASON_MAX = 200;
export const WORD_MEANING_MAX = 300;
/** Who may see the list and suggest a word. */
export const WORD_LIST_AGE = 18;
const SUGGESTIONS_WAITING_MAX = 500;

// ── The check ────────────────────────────────────────────────────────────

const LETTER = /^\p{Alphabetic}$/u;
const DIGIT = /^[0-9]$/;
const SPACE = /^\p{White_Space}$/u;
/** What a sign or digit can stand for. `*` and `#` stand for any one letter. */
const STANDS_FOR = new Map([
  ['0', 'o'], ['1', 'il'], ['3', 'e'], ['4', 'a'], ['5', 's'], ['7', 't'], ['8', 'b'],
  ['@', 'a'], ['$', 's'], ['€', 'e'], ['!', 'il'], ['|', 'il'],
]);
const WILD = new Set(['*', '#']);
/** Doubled, these are never another word. */
const STRETCHED_FROM_TWO = new Set(['u', 'i', 'y', 'ä', 'ö', 'ü']);
/** At most this many signs between two letters of one word. */
const GAP_MAX = 3;
/** One letter is followed this often within one word; longer rows of it are read as three. */
const RUN_MAX = 12;

const unseen = (cp) => cp === 0xad || cp === 0xfeff || cp === 0x2060 || (cp >= 0x200b && cp <= 0x200f);
const mark = (cp) => cp >= 0x300 && cp <= 0x36f;
const UMLAUT = { a: 'ä', o: 'ö', u: 'ü' };

/** The text as the check reads it: one entry per letter, `at` = its place among the text's characters. */
function lettersOf(chars) {
  const out = [];
  chars.forEach((ch, at) => {
    let cp = ch.codePointAt(0);
    if (unseen(cp)) return;
    if (mark(cp)) {
      const last = out[out.length - 1];
      if (cp === 0x308 && last && UMLAUT[last.c]) last.c = UMLAUT[last.c];
      return;
    }
    if (cp >= 0xff01 && cp <= 0xff5e) cp -= 0xfee0; // full-width signs
    const low = String.fromCodePoint(cp).toLowerCase();
    if (low === 'ß') { out.push({ c: 's', at }, { c: 's', at }); return; }
    for (const c of low) if (!mark(c.codePointAt(0))) out.push({ c, at });
  });
  // „fuuuuuuuuck“ reads like „fuuuck“: a longer row says nothing more.
  const kept = [];
  for (const x of out) {
    const n = kept.length;
    if (n >= 3 && LETTER.test(x.c) && kept[n - 1].c === x.c && kept[n - 2].c === x.c && kept[n - 3].c === x.c) kept[n - 1].at = x.at;
    else kept.push(x);
  }
  return kept.map((x) => ({ ...x, letter: LETTER.test(x.c), digit: DIGIT.test(x.c), space: SPACE.test(x.c) }));
}

/** The form an entry is compared by — '' when it is no single word. */
export function wordKey(word) {
  const l = lettersOf([...String(word ?? '').trim()]);
  if (!l.every((x) => x.letter || x.digit)) return '';
  return l.map((x) => x.c).join('');
}

/** A key as its runs of equal letters. */
function runsOf(key) {
  const runs = [];
  for (const c of key) {
    const last = runs[runs.length - 1];
    if (last && last.c === c) last.n++; else runs.push({ c, n: 1 });
  }
  return runs;
}

/** Does sign `x` write the letter `c`: 'real', 'stands' (another sign for it), or null. */
function writes(x, c) {
  if (x.c === c) return 'real';
  if (WILD.has(x.c) || STANDS_FOR.get(x.c)?.includes(c)) return 'stands';
  return null;
}

/**
 * The end (exclusive) of the longest writing of the word that starts at `i`, or
 * -1. `spaced`: single letters with spaces between. Every state is visited
 * once, so no text can make this run long (the server is one thread).
 */
function endOfMatch(t, i, runs, total, spaced) {
  let best = -1;
  const seen = new Set();
  // [place, run, letters of it read, signs standing for a letter, runs doubled where that is another word, runs stretched for sure]
  const open = [];
  const push = (p, r, k, stands, soft, sure) => {
    const key = ((((p - i) * 41 + r) * (RUN_MAX + 1) + k) * 21 + stands) * 9 + soft * 3 + sure;
    if (!seen.has(key)) { seen.add(key); open.push([p, r, k, stands, soft, sure]); }
  };
  const read = (p, r, k, stands, soft, sure) => {
    const run = runs[r];
    let spaces = 0;
    for (let g = 0; g <= GAP_MAX && p + g < t.length; g++) {
      const x = t[p + g];
      const how = writes(x, run.c);
      const gapFits = p === i || !spaced || spaces > 0;
      const alone = !spaced || p + g + 1 >= t.length || !t[p + g + 1].letter;
      // A stretched letter is really there; at most half of the word's letters are other signs.
      if (how && gapFits && alone && (how === 'real' || (k < run.n && (stands + 1) * 2 <= total))) {
        push(p + g + 1, r, k + 1, stands + (how === 'real' ? 0 : 1), soft, sure);
      }
      if (p === i || x.letter || x.digit || (x.space && !spaced)) return;
      if (x.space) spaces++;
    }
  };
  read(i, 0, 0, 0, 0, 0);
  while (open.length) {
    const [p, r, k, stands, soft0, sure0] = open.pop();
    const run = runs[r];
    if (k < RUN_MAX) read(p, r, k, stands, soft0, sure0);
    if (k < run.n) continue;
    let soft = soft0, sure = sure0;
    if (k > run.n) { if (k >= 3 || STRETCHED_FROM_TWO.has(run.c)) sure = Math.min(2, sure + 1); else soft = Math.min(2, soft + 1); }
    if (r < runs.length - 1) read(p, r + 1, 0, stands, soft, sure);
    else if ((p >= t.length || !t[p].letter) && (soft === 0 || soft + sure >= 2) && total - stands >= 2 && p > best) best = p;
  }
  return best;
}

function endOfExact(t, i, key) {
  const k = [...key];
  if (i + k.length > t.length) return -1;
  for (let n = 0; n < k.length; n++) if (t[i + n].c !== k[n]) return -1;
  const after = t[i + k.length];
  return after && (after.letter || after.digit) ? -1 : i + k.length;
}

/**
 * The first listed word in a text: `{ index, written }` — which entry (its place in
 * `keys`) and how it stands in the text — or null. `keys` are `wordKey`s.
 */
export function findListedWord(text, keys) {
  const chars = [...String(text ?? '')];
  const t = lettersOf(chars);
  // A word can only stand here if at least half of its letters do.
  const there = new Set(t.map((x) => x.c));
  const possible = (w) => w.exact || [...w.key].filter((c) => there.has(c)).length * 2 >= w.total;
  const words = keys.map((key, index) => ({ key, index, exact: /[0-9]/.test(key), runs: runsOf(key), total: [...key].length })).filter((w) => w.total >= 2 && possible(w));
  for (let i = 0; i < t.length; i++) {
    if (t[i].space || (i > 0 && t[i - 1].letter && t[i].letter)) continue;
    let hit = null;
    for (const w of words) {
      let end;
      if (w.exact) {
        if (i > 0 && (t[i - 1].letter || t[i - 1].digit)) continue;
        end = endOfExact(t, i, w.key);
      } else {
        if (i > 0 && t[i - 1].letter) continue;
        // A word begins with a letter or a sign for exactly this one, never with „*“.
        if (WILD.has(t[i].c) || !writes(t[i], w.runs[0].c)) continue;
        end = Math.max(endOfMatch(t, i, w.runs, w.total, false), w.total >= 3 && !t[i + 1]?.letter ? endOfMatch(t, i, w.runs, w.total, true) : -1);
      }
      if (end > 0 && (!hit || end > hit.end)) hit = { end, index: w.index };
    }
    if (hit) return { index: hit.index, written: chars.slice(t[i].at, t[hit.end - 1].at + 1).join('') };
  }
  return null;
}

// ── The store ────────────────────────────────────────────────────────────

export function ensureWordListTables(db) {
  // `state`: 'active' counts; 'suggested' waits for Aras; 'declined' stays so
  // that the same word does not come back. No row says who suggested it.
  db.run(`
    CREATE TABLE IF NOT EXISTS word_list (
      id         TEXT PRIMARY KEY,
      scope      TEXT NOT NULL,
      word       TEXT NOT NULL,
      word_key   TEXT NOT NULL,
      reason     TEXT NOT NULL,
      language   TEXT NOT NULL DEFAULT '',
      meaning    TEXT NOT NULL DEFAULT '',
      state      TEXT NOT NULL,
      changed_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_word_list_key ON word_list(scope, word_key)`);
}

const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/gu, ' ').trim().slice(0, max) : '');

/** An entry from outside: `{ ok, value }` or `{ ok: false, error }`. */
export function readWordEntry(raw) {
  const word = typeof raw?.word === 'string' ? raw.word.trim() : '';
  const key = [...word].length <= WORD_MAX ? wordKey(word) : '';
  if ([...key].length < 2) return { ok: false, error: 'word_invalid' };
  const reason = oneLine(raw.reason, WORD_REASON_MAX);
  if (!reason) return { ok: false, error: 'reason_missing' };
  const language = typeof raw.language === 'string' && /^[a-z]{2,3}$/.test(raw.language) ? raw.language : '';
  return { ok: true, value: { word, key, reason, language, meaning: oneLine(raw.meaning, WORD_MEANING_MAX) } };
}

export function createWordList(db, scope, now = Date.now) {
  const COLS = 'id, word, reason, language, meaning, state, changed_at';
  const shape = ([id, word, reason, language, meaning, state, changedAt]) => ({ id, word, reason, language, meaning, state, changed_at: Number(changedAt) });
  const rows = (where, params = []) => (db.exec(`SELECT ${COLS} FROM word_list WHERE scope = ? AND ${where}`, [scope, ...params])[0]?.values ?? []).map(shape);
  const byKey = (key) => rows('word_key = ?', [key])[0] ?? null;
  const byId = (id) => rows('id = ?', [String(id ?? '')])[0] ?? null;
  const insert = (v, state) => {
    const id = randomBytes(12).toString('hex');
    db.run(`INSERT INTO word_list (id, scope, word, word_key, reason, language, meaning, state, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, scope, v.word, v.key, v.reason, v.language, v.meaning, state, now()]);
    return byId(id);
  };
  const write = (id, v, state) => {
    db.run(`UPDATE word_list SET word = ?, word_key = ?, reason = ?, language = ?, meaning = ?, state = ?, changed_at = ? WHERE id = ? AND scope = ?`,
      [v.word, v.key, v.reason, v.language, v.meaning, state, now(), id, scope]);
    return byId(id);
  };
  return {
    active: () => rows(`state = 'active' ORDER BY word_key`),
    suggested: () => rows(`state = 'suggested' ORDER BY changed_at`),
    /** What a text runs into: `{ word, reason }` (the word as it was written) or null. */
    refusal(...texts) {
      const list = rows(`state = 'active' ORDER BY word_key`);
      const keys = list.map((w) => wordKey(w.word));
      for (const text of texts) {
        const hit = text ? findListedWord(text, keys) : null;
        if (hit) return { word: hit.written, reason: list[hit.index].reason };
      }
      return null;
    },
    /** Aras adds a word. One that was suggested or declined becomes active. */
    add(raw) {
      const read = readWordEntry(raw);
      if (!read.ok) return read;
      const there = byKey(read.value.key);
      if (there?.state === 'active') return { ok: false, error: 'word_exists' };
      return { ok: true, entry: there ? write(there.id, read.value, 'active') : insert(read.value, 'active') };
    },
    /** Aras changes an entry, or accepts a suggestion (as it is, or changed). */
    change(id, raw, { accept = false } = {}) {
      const there = byId(id);
      if (!there || there.state !== (accept ? 'suggested' : 'active')) return { ok: false, error: 'word_unknown' };
      const read = readWordEntry({ word: raw?.word ?? there.word, reason: raw?.reason ?? there.reason, language: raw?.language ?? there.language, meaning: raw?.meaning ?? there.meaning });
      if (!read.ok) return read;
      const other = byKey(read.value.key);
      if (other && other.id !== there.id) {
        if (other.state === 'active') return { ok: false, error: 'word_exists' };
        db.run(`DELETE FROM word_list WHERE id = ?`, [other.id]);
      }
      return { ok: true, entry: write(there.id, read.value, 'active') };
    },
    decline(id) {
      if (byId(id)?.state !== 'suggested') return { ok: false, error: 'word_unknown' };
      db.run(`UPDATE word_list SET state = 'declined', changed_at = ? WHERE id = ?`, [now(), id]);
      return { ok: true };
    },
    remove(id) {
      if (byId(id)?.state !== 'active') return { ok: false, error: 'word_unknown' };
      db.run(`DELETE FROM word_list WHERE id = ?`, [id]);
      return { ok: true };
    },
    /**
     * A person suggests a word. The answer is the same whether the word is new,
     * already suggested, listed or declined: nothing tells what Aras decided.
     */
    suggest(raw) {
      const read = readWordEntry(raw);
      if (!read.ok) return read;
      if (!byKey(read.value.key)) {
        const waiting = Number(db.exec(`SELECT COUNT(*) FROM word_list WHERE scope = ? AND state = 'suggested'`, [scope])[0]?.values[0][0] ?? 0);
        if (waiting >= SUGGESTIONS_WAITING_MAX) return { ok: false, error: 'rate_limited' };
        insert(read.value, 'suggested');
      }
      return { ok: true };
    },
  };
}
