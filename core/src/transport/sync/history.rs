//! The sync engine's change history (4928c; TS `src/app/lib/sync-engine.ts`,
//! card 0 0.134.8): what this device knows about every entry it mirrors to its
//! siblings, and since when.
//!
//! * **The rows** (`aregoland_sync_history_v1`): per `pot\0id` the newest
//!   change only — its local sequence `s` (monotone, ≈ the time it was taken
//!   in), when it was ORIGINALLY made `c` (the sender's time, clamped against
//!   clocks ahead, never after `s`), the writer's device name `o`, and `d`, the
//!   deletion time, when the change was a deletion. `seq` is the next sequence
//!   base, `start` the horizon (below it a request gets the full state), `base`
//!   the horizon at the history's birth — it never moves (1708ao).
//! * **The cap**: past 4,000 rows the oldest go until 3,000 stay; the horizon
//!   moves behind them.
//! * **The condensed times** (`aregoland_sync_history_condensed`, 1708ao):
//!   what a dropped row leaves behind — a 32-bit FNV-1a hash of its key (base
//!   36) → the HOUR of its change time, rounded up; a hash collision keeps the
//!   larger. Past 20,000 hashes the oldest go and `floor` keeps what they knew.
//!   Every value is an upper bound: it never makes anything older.
//! * **changedAt** (1708z): the row's `c`, else its `s`; without a row the
//!   condensed hour; without that the larger of `base` and `floor`.
//! * **The write-behind** (3660): a change writes the rows a moment later
//!   (the platform's two-second timer, [`History::record`] says when to arm
//!   it), once for everything that came meanwhile. A flush that finds the key
//!   gone although it was stored (the account wiped under the page) forgets
//!   the rows instead of handing them to the next account. A refused write
//!   keeps the rows in memory for this run. The condensed times ride the same
//!   flush (5749): a record that takes a trace away or a cut that adds traces
//!   only marks them; the flush writes the whole text once. A boot catch-up
//!   used to rewrite the ~330 KB text for every row that stood again. The
//!   flush forgets them as it forgets the rows: when the rows' key is gone, or
//!   their own key is gone although it was stored. Whether the key still
//!   stands the flush asks the store's stamp first (6467): unchanged since
//!   this page read or wrote it, it stands — only a changed stamp, or a store
//!   without stamps, copies the text back to look.
//! * **The watermarks** (`aregoland_sync_peer_seq`): per sibling device the
//!   sequence up to which everything was taken; read fresh at every use.
//!
//! The stored texts are the web's, byte for byte (`vectors/sync-history.json`).
//! Two deliberate differences, both on broken stored text only: a row that is
//! no object, whose `s` is no number, or whose `c`/`d` is neither a number nor
//! `null`, and an `entries` that is no object, make the whole history
//! unreadable — it starts fresh, as the web does for text it cannot parse
//! (the next request falls back to the full state: additive, nothing lost);
//! the web would throw or compare `NaN`. The same for a condensed store whose
//! `at` is no object.

use std::collections::HashMap;

use crate::doors::keys;
use crate::js::js_string;
use crate::jsv::jv::Jv;
use crate::store::Store;
use crate::transport::sync::clock::clamp_future_ms;
use crate::transport::sync::json::{array_index, JsObject};

/// More rows than this: the oldest go.
pub const HISTORY_CAP: usize = 4000;
/// What stays after the rows were cut.
pub const HISTORY_PRUNE_TO: usize = 3000;
/// The condensed store's cap; what falls out lifts `floor`.
pub const CONDENSED_CAP: usize = 20_000;
pub const HOUR_MS: f64 = 3_600_000.0;
/// The write-behind's wait (the platform's timer).
pub const HISTORY_SAVE_DELAY_MS: i64 = 2000;

// ── an object with JavaScript's member order and a key index ────────────────

/// `Record<string, V>` as the web holds it: members in JavaScript's order
/// (array-index keys first, ascending; the rest as inserted), found by key at
/// once — the history has thousands of rows and every mirrored entry asks.
#[derive(Debug, Clone)]
pub struct Members<V> {
    list: Vec<(String, V)>,
    at: HashMap<String, usize>,
}

impl<V> Default for Members<V> {
    fn default() -> Self {
        Members { list: Vec::new(), at: HashMap::new() }
    }
}

impl<V> Members<V> {
    fn reindex(&mut self) {
        self.at = self.list.iter().enumerate().map(|(i, (k, _))| (k.clone(), i)).collect();
    }

    pub fn len(&self) -> usize {
        self.list.len()
    }

    pub fn is_empty(&self) -> bool {
        self.list.is_empty()
    }

    pub fn get(&self, k: &str) -> Option<&V> {
        self.at.get(k).map(|&i| &self.list[i].1)
    }

    /// `obj[k] = v`: an existing member keeps its place.
    pub fn set(&mut self, k: &str, v: V) {
        if let Some(&i) = self.at.get(k) {
            self.list[i].1 = v;
            return;
        }
        match array_index(k) {
            None => {
                self.at.insert(k.to_string(), self.list.len());
                self.list.push((k.to_string(), v));
            }
            Some(i) => {
                let pos = self.list.iter().position(|(n, _)| array_index(n).is_none_or(|j| j > i)).unwrap_or(self.list.len());
                self.list.insert(pos, (k.to_string(), v));
                self.reindex();
            }
        }
    }

    /// `delete obj[k]`.
    pub fn remove(&mut self, k: &str) -> Option<V> {
        let i = self.at.remove(k)?;
        let (_, v) = self.list.remove(i);
        self.reindex();
        Some(v)
    }

    /// `delete obj[k]` for many keys, one pass.
    fn remove_all(&mut self, gone: &std::collections::HashSet<&str>) {
        self.list.retain(|(k, _)| !gone.contains(k.as_str()));
        self.reindex();
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &V)> {
        self.list.iter().map(|(k, v)| (k.as_str(), v))
    }

    fn from_object(o: JsObject<Jv>, mut read: impl FnMut(Jv) -> Option<V>) -> Option<Members<V>> {
        let mut m = Members::default();
        for (k, v) in o.iter() {
            m.list.push((k.to_string(), read(v.clone())?));
        }
        m.reindex();
        Some(m)
    }
}

// ── the rows ────────────────────────────────────────────────────────────────

/// One row: the stored object as it is (members the web never wrote stay),
/// with the numbers every rule reads.
#[derive(Debug, Clone)]
pub struct Row {
    raw: Jv,
    /// `s`.
    pub s: f64,
    /// `c ?? s`.
    pub changed: f64,
    /// `d` is there (`d !== undefined`) — a deletion leaves no condensed trace.
    pub deletion: bool,
    /// `d ?? null`.
    pub deleted_at: Option<f64>,
}

impl Row {
    fn read(v: Jv) -> Option<Row> {
        let Jv::Obj(o) = &v else { return None };
        let s = match o.get("s") {
            Some(Jv::Num(n)) => *n,
            _ => return None,
        };
        let c = match o.get("c") {
            None | Some(Jv::Null) => None,
            Some(Jv::Num(n)) => Some(*n),
            Some(_) => return None,
        };
        let (deletion, deleted_at) = match o.get("d") {
            None => (false, None),
            Some(Jv::Null) => (true, None),
            Some(Jv::Num(n)) => (true, Some(*n)),
            Some(_) => return None,
        };
        Some(Row { s, changed: c.unwrap_or(s), deletion, deleted_at, raw: v })
    }

    /// `o`: the writer's device name as stored (`None`: not there).
    pub fn origin(&self) -> Option<&Jv> {
        self.raw.get("o")
    }

    fn fresh(s: f64, origin: &str, deleted: Option<f64>, c: f64) -> Row {
        let mut o = JsObject::new();
        o.set("s", Jv::Num(s));
        o.set("o", Jv::s(origin));
        if let Some(d) = deleted {
            o.set("d", Jv::Num(d));
        }
        o.set("c", Jv::Num(c));
        Row { s, changed: c, deletion: deleted.is_some(), deleted_at: deleted, raw: Jv::Obj(o) }
    }
}

/// `HistoryState`: the stored object's top members in their order (`entries`
/// kept apart, written in its place), `seq`/`start` mirrored as numbers.
#[derive(Debug, Clone)]
pub struct Rows {
    top: JsObject<Jv>,
    pub seq: f64,
    pub start: f64,
    /// `base ?? start` — `base` is always set after a load.
    pub base: f64,
    pub entries: Members<Row>,
}

impl Rows {
    fn fresh(now: f64) -> Rows {
        let mut top = JsObject::new();
        top.set("seq", Jv::Num(now));
        top.set("start", Jv::Num(now));
        top.set("base", Jv::Num(now));
        top.set("entries", Jv::Null);
        Rows { top, seq: now, start: now, base: now, entries: Members::default() }
    }

    /// `loadHistory`'s check: `seq` and `start` numbers, `entries` there; a
    /// missing `base` (a history from before 1708ao) takes `start`.
    fn read(text: &str) -> Option<Rows> {
        let Jv::Obj(mut top) = Jv::parse(text)? else { return None };
        let seq = match top.get("seq") {
            Some(Jv::Num(n)) => *n,
            _ => return None,
        };
        let start = match top.get("start") {
            Some(Jv::Num(n)) => *n,
            _ => return None,
        };
        let entries = match top.get("entries") {
            Some(v) if !v.truthy() => return None,
            None => return None,
            Some(Jv::Obj(o)) => Members::from_object(o.clone(), Row::read)?,
            Some(_) => return None,
        };
        let base = match top.get("base") {
            Some(Jv::Num(n)) => *n,
            _ => {
                top.set("base", Jv::Num(start));
                start
            }
        };
        top.set("entries", Jv::Null);
        Some(Rows { top, seq, start, base, entries })
    }

    /// `JSON.stringify(history)`.
    pub fn text(&self) -> String {
        let mut out = String::from("{");
        for (i, (k, v)) in self.top.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&Jv::s(k).text());
            out.push(':');
            match k {
                "seq" => out.push_str(&Jv::Num(self.seq).text()),
                "start" => out.push_str(&Jv::Num(self.start).text()),
                "entries" => {
                    out.push('{');
                    for (j, (key, row)) in self.entries.iter().enumerate() {
                        if j > 0 {
                            out.push(',');
                        }
                        out.push_str(&Jv::s(key).text());
                        out.push(':');
                        out.push_str(&row.raw.text());
                    }
                    out.push('}');
                }
                _ => out.push_str(&v.text()),
            }
        }
        out.push('}');
        out
    }
}

// ── the condensed times ─────────────────────────────────────────────────────

/// `CondensedState`: hash → hour (base 36), and `floor`.
#[derive(Debug, Clone)]
pub struct Condensed {
    top: JsObject<Jv>,
    pub at: Members<Jv>,
    pub floor: f64,
}

impl Condensed {
    fn fresh() -> Condensed {
        let mut top = JsObject::new();
        top.set("at", Jv::Null);
        top.set("floor", Jv::Num(0.0));
        Condensed { top, at: Members::default(), floor: 0.0 }
    }

    fn read(text: Option<&str>) -> Option<Condensed> {
        let Jv::Obj(top) = Jv::parse(text.unwrap_or("null"))? else { return None };
        let at = match top.get("at") {
            Some(Jv::Obj(o)) => Members::from_object(o.clone(), Some)?,
            _ => return None,
        };
        let floor = match top.get("floor") {
            Some(Jv::Num(n)) => *n,
            _ => return None,
        };
        let mut top = top;
        top.set("at", Jv::Null);
        Some(Condensed { top, at, floor })
    }

    pub fn text(&self) -> String {
        let mut out = String::from("{");
        for (i, (k, v)) in self.top.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&Jv::s(k).text());
            out.push(':');
            match k {
                "at" => {
                    out.push('{');
                    for (j, (h, hours)) in self.at.iter().enumerate() {
                        if j > 0 {
                            out.push(',');
                        }
                        out.push_str(&Jv::s(h).text());
                        out.push(':');
                        out.push_str(&hours.text());
                    }
                    out.push('}');
                }
                "floor" => out.push_str(&Jv::Num(self.floor).text()),
                _ => out.push_str(&v.text()),
            }
        }
        out.push('}');
        out
    }

    /// `parseInt(store.at[hash], 36)` of a member that is there.
    fn hours(&self, hash: &str) -> Option<f64> {
        self.at.get(hash).map(parse_int36)
    }
}

/// `${pot}\u0000${id}` — NUL comes in no id.
pub fn history_key(pot: &str, id: &str) -> String {
    format!("{pot}\u{0}{id}")
}

/// FNV-1a, 32 bits, over the UTF-16 units, as base 36.
pub fn condensed_hash(key: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for u in key.encode_utf16() {
        h ^= u as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    radix36(h as f64)
}

/// `n.toString(36)` for the whole numbers the store holds (V8's digits: past
/// 2⁵³ the unrepresented digits are zeros).
pub fn radix36(n: f64) -> String {
    if n.is_nan() {
        return "NaN".into();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let negative = n < 0.0;
    let mut integer = n.abs().floor();
    let mut out: Vec<u8> = Vec::new();
    while integer / 36.0 >= 9_007_199_254_740_992.0 {
        integer /= 36.0;
        out.push(b'0');
    }
    loop {
        let rem = integer % 36.0;
        out.push(DIGITS[rem as usize]);
        integer = (integer - rem) / 36.0;
        if integer <= 0.0 {
            break;
        }
    }
    if negative {
        out.push(b'-');
    }
    out.reverse();
    String::from_utf8(out).expect("ascii")
}

/// `parseInt(String(v), 36)`.
pub fn parse_int36(v: &Jv) -> f64 {
    let text = match v {
        Jv::Str(s) => String::from_utf16_lossy(s),
        other => js_string(&other.to_value()),
    };
    let t = text.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (sign, digits) = match t.as_bytes().first() {
        Some(b'-') => (-1.0, &t[1..]),
        Some(b'+') => (1.0, &t[1..]),
        _ => (1.0, t),
    };
    let mut n = 0.0f64;
    let mut any = false;
    for c in digits.chars() {
        let Some(d) = c.to_digit(36) else { break };
        n = n * 36.0 + d as f64;
        any = true;
    }
    if any {
        sign * n
    } else {
        f64::NAN
    }
}

/// `Math.max(a, b)` (NaN wins).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// A JS comparator's answer: NaN counts as equal.
fn by(a: f64, b: f64) -> std::cmp::Ordering {
    (a - b).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
}

fn read_text(store: &dyn Store, key: &crate::doors::LocalKey) -> Option<String> {
    store.get(key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
}

fn write_text(store: &dyn Store, key: &crate::doors::LocalKey, text: &str) -> bool {
    store.put(key, text.as_bytes()).is_ok()
}

// ── the history of one page ─────────────────────────────────────────────────

/// The module state of `sync-engine.ts`: the rows (loaded at first use), the
/// condensed times (loaded once), whether the rows are stored, whether the
/// platform's write timer is armed.
#[derive(Debug, Default)]
pub struct History {
    rows: Option<Rows>,
    stored: bool,
    condensed: Option<Condensed>,
    /// The condensed text was in the store (read, or written by a flush).
    condensed_stored: bool,
    /// The condensed times changed since the last flush (5749).
    condensed_dirty: bool,
    armed: bool,
    /// 6467: the store's stamp of the rows' text as this page last read or
    /// wrote it — an unchanged stamp says the key still stands, so a flush
    /// does not copy the whole text (~400 KB) back only to see it is there.
    rows_stamp: Option<u64>,
    /// The same for the condensed times.
    condensed_stamp: Option<u64>,
}

/// Does the key still hold a text? An unchanged stamp answers without a copy
/// (6467); a store that cannot tell, or a changed stamp, reads.
fn still_stored(store: &dyn Store, key: &crate::doors::LocalKey, known: Option<u64>) -> bool {
    let now = store.stamp(key);
    if now.is_some() && now == known {
        return true;
    }
    read_text(store, key).is_some()
}

impl History {
    /// `loadHistory`.
    pub fn rows(&mut self, store: &dyn Store, now: i64) -> &mut Rows {
        if self.rows.is_none() {
            match read_text(store, &keys::AREGOLAND_SYNC_HISTORY_V1).as_deref().and_then(Rows::read) {
                Some(r) => {
                    self.rows = Some(r);
                    self.stored = true;
                    self.rows_stamp = store.stamp(&keys::AREGOLAND_SYNC_HISTORY_V1);
                }
                None => self.rows = Some(Rows::fresh(now as f64)),
            }
        }
        self.rows.as_mut().expect("loaded")
    }

    /// `loadCondensed`.
    fn condensed(&mut self, store: &dyn Store) -> &mut Condensed {
        if self.condensed.is_none() {
            let text = read_text(store, &keys::AREGOLAND_SYNC_HISTORY_CONDENSED);
            self.condensed_stored = text.is_some();
            self.condensed_stamp = if text.is_some() { store.stamp(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED) } else { None };
            self.condensed = Some(Condensed::read(text.as_deref()).unwrap_or_else(Condensed::fresh));
        }
        self.condensed.as_mut().expect("loaded")
    }

    /// `recordHistory(pot, id, origin, deletedAtMs, changedAtMs)`: the newest
    /// change of the entry; `deleted` truthy = it was a deletion. `changed` is
    /// the sender's time (any value: only a finite number counts). `true` when
    /// the platform arms its write timer now.
    pub fn record(&mut self, store: &dyn Store, now: i64, pot: &str, id: &str, origin: &str, deleted: Option<f64>, changed: Option<f64>) -> bool {
        let h = self.rows(store, now);
        // nextSeq
        h.seq = js_max(h.seq + 1.0, now as f64);
        let s = h.seq;
        let c = match changed {
            Some(ms) if ms.is_finite() => clamp_future_ms(ms, now).min(s),
            _ => s,
        };
        let row_key = history_key(pot, id);
        let deleted = deleted.filter(|d| *d != 0.0 && !d.is_nan());
        h.entries.set(&row_key, Row::fresh(s, origin, deleted, c));
        let mut cut: Option<(Vec<(String, f64)>, f64)> = None;
        if h.entries.len() > HISTORY_CAP {
            let mut sorted: Vec<(&str, f64)> = h.entries.iter().map(|(k, r)| (k, r.s)).collect();
            sorted.sort_by(|a, b| by(a.1, b.1));
            let n = h.entries.len() - HISTORY_PRUNE_TO;
            let traces: Vec<(String, f64)> = sorted[..n]
                .iter()
                .filter_map(|(k, _)| {
                    let gone = h.entries.get(k).expect("listed");
                    (!gone.deletion).then(|| (k.to_string(), gone.changed))
                })
                .collect();
            let start_key = sorted[n].0.to_string();
            let gone: Vec<String> = sorted[..n].iter().map(|(k, _)| k.to_string()).collect();
            let gone_set: std::collections::HashSet<&str> = gone.iter().map(String::as_str).collect();
            h.entries.remove_all(&gone_set);
            let seq = h.seq;
            h.start = h.entries.get(&start_key).map(|r| r.s).unwrap_or(seq);
            cut = Some((traces, 0.0));
        }
        let store_c = self.condensed(store);
        let mut changed_condensed = false;
        // The row stands again — its condensed trace is outdated.
        let own = condensed_hash(&row_key);
        if store_c.at.remove(&own).is_some() {
            changed_condensed = true;
        }
        if let Some((traces, _)) = cut {
            for (k, at) in traces {
                let hash = condensed_hash(&k);
                let hours = (at / HOUR_MS).ceil();
                let prev = store_c.hours(&hash).unwrap_or(0.0);
                store_c.at.set(&hash, Jv::s(&radix36(js_max(prev, hours))));
                changed_condensed = true;
            }
            if store_c.at.len() > CONDENSED_CAP {
                // The oldest traces fall out; `floor` keeps what they knew.
                let mut by_hour: Vec<(String, f64)> = store_c.at.iter().map(|(h, v)| (h.to_string(), parse_int36(v))).collect();
                by_hour.sort_by(|a, b| by(a.1, b.1));
                let n = by_hour.len() - CONDENSED_CAP;
                for (_, hours) in &by_hour[..n] {
                    store_c.floor = js_max(store_c.floor, hours * HOUR_MS);
                }
                let gone: std::collections::HashSet<&str> = by_hour[..n].iter().map(|(h, _)| h.as_str()).collect();
                store_c.at.remove_all(&gone);
            }
        }
        // Written by the flush, once for the burst (5749).
        if changed_condensed {
            self.condensed_dirty = true;
        }
        // saveHistory
        if self.armed {
            return false;
        }
        self.armed = true;
        true
    }

    /// `changedAtOf(pot, id)`.
    pub fn changed_at(&mut self, store: &dyn Store, now: i64, pot: &str, id: &str) -> f64 {
        let key = history_key(pot, id);
        let (row, base) = {
            let h = self.rows(store, now);
            (h.entries.get(&key).map(|r| r.changed), h.base)
        };
        if let Some(c) = row {
            return c;
        }
        let c = self.condensed(store);
        if let Some(hours) = c.hours(&condensed_hash(&key)) {
            return hours * HOUR_MS;
        }
        js_max(base, c.floor)
    }

    /// `flushSyncHistory`: write a waiting history now.
    pub fn flush(&mut self, store: &dyn Store) {
        self.armed = false;
        let Some(h) = &self.rows else {
            self.flush_condensed(store);
            return;
        };
        // The key is gone although it was there: the store was emptied under
        // this page (account wiped) — forgotten, not handed to the next account.
        // The condensed times went with it.
        if self.stored && !still_stored(store, &keys::AREGOLAND_SYNC_HISTORY_V1, self.rows_stamp) {
            self.rows = None;
            self.stored = false;
            self.rows_stamp = None;
            self.forget_condensed();
            return;
        }
        // Refused: the rows stay valid in memory for this run.
        if write_text(store, &keys::AREGOLAND_SYNC_HISTORY_V1, &h.text()) {
            self.stored = true;
            self.rows_stamp = store.stamp(&keys::AREGOLAND_SYNC_HISTORY_V1);
        }
        self.flush_condensed(store);
    }

    /// The condensed times, written when they changed since the last flush.
    fn flush_condensed(&mut self, store: &dyn Store) {
        if !self.condensed_dirty {
            return;
        }
        let Some(c) = &self.condensed else {
            self.condensed_dirty = false;
            return;
        };
        // Their own key gone although it was there: wiped under the page.
        if self.condensed_stored && !still_stored(store, &keys::AREGOLAND_SYNC_HISTORY_CONDENSED, self.condensed_stamp) {
            self.forget_condensed();
            return;
        }
        // Refused: they stay marked and go with the next flush.
        if write_text(store, &keys::AREGOLAND_SYNC_HISTORY_CONDENSED, &c.text()) {
            self.condensed_stored = true;
            self.condensed_dirty = false;
            self.condensed_stamp = store.stamp(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED);
        }
    }

    fn forget_condensed(&mut self) {
        self.condensed = None;
        self.condensed_stored = false;
        self.condensed_dirty = false;
        self.condensed_stamp = None;
    }

    /// Is the platform's write timer armed?
    pub fn armed(&self) -> bool {
        self.armed
    }
}

// ── the watermarks ──────────────────────────────────────────────────────────

/// `loadPeerSeq()`: the stored object (an array passes the web's check too);
/// anything else is `{}`.
fn peer_seq(store: &dyn Store) -> Jv {
    let raw = read_text(store, &keys::AREGOLAND_SYNC_PEER_SEQ);
    match Jv::parse(raw.as_deref().unwrap_or("{}")) {
        Some(v @ (Jv::Obj(_) | Jv::Arr(_))) => v,
        _ => Jv::Obj(JsObject::new()),
    }
}

/// `loadPeerSeq()[peer] ?? null`.
pub fn peer_seq_of(store: &dyn Store, peer: &str) -> Jv {
    match peer_seq(store) {
        Jv::Obj(o) => o.get(peer).cloned().unwrap_or(Jv::Null),
        _ => Jv::Null,
    }
}

/// `if (!(map[peer] >= seq)) { map[peer] = seq; savePeerSeq(map) }`. A
/// refused write asks the same sequence again at the next meeting: too
/// much, never too little.
pub fn raise_peer_seq(store: &dyn Store, peer: &str, seq: f64) {
    let map = peer_seq(store);
    let text = match map {
        Jv::Obj(mut o) => {
            let held = o.get(peer).map(|v| crate::js::js_number(&v.to_value()));
            if held.is_some_and(|h| h >= seq) {
                return;
            }
            o.set(peer, Jv::Num(seq));
            Jv::Obj(o).text()
        }
        // An array takes the member, but JSON.stringify does not write it.
        arr => arr.text(),
    };
    let _ = write_text(store, &keys::AREGOLAND_SYNC_PEER_SEQ, &text);
}

/// `fetchAgainAfterRestoreChoice`: the watermarks dropped — the next request
/// to every sibling asks „since never".
pub fn drop_peer_seq(store: &dyn Store) {
    let _ = store.remove(&keys::AREGOLAND_SYNC_PEER_SEQ);
}
