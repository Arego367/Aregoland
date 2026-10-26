//! Link safety (866, 2941f; the switch and lists of `Doku/2 Account
//! Module.md` „Link-Prüfung"), moved into card 7 from
//! `src/app/lib/link-safety.ts` and `link-safety-lists.ts` (3642t, second
//! part): the switch, the rules of a list line and of a host, the hash field
//! the lists are kept in, the tables in memory and the lookup, and the
//! overview of what lies on this device.
//!
//! **The design (Aras, 838j/838k).** The lists of known fraud and malware
//! sites are loaded ONCE onto the device and then only asked LOCALLY. There
//! is deliberately no online check per link: it would send every tapped
//! address to a third party (for a children's app a running log of every
//! address a child taps) — the opposite of the privacy core. Only the WHOLE
//! list is loaded, through our EU server; the switch is off by default, and
//! whoever never switches it on never loads anything. Downloading, IndexedDB
//! and the URL parser stay with the platform; this part gets the lines, the
//! tables and the parsed hostname.
//!
//! **Why host lists, compared exactly.** The host editions of both sources
//! are mostly host-precise (a sample over 66 big platforms gave 2 hits, both
//! heavily abused hosters). The HOST is compared, exactly — only `www.` is
//! stripped, on both sides. Never rolled up to the parent domain, or one
//! listed host would make a whole domain with all its sub-pages suspicious.
//!
//! **Why a hash field.** 391,000 hosts as strings would be too heavy in a
//! phone's memory and too slow to read at start. Kept is a field of hash
//! values (open addressing, 4 bytes per slot, load ≤ 0.5): ready without
//! parsing, lookup in constant time. Two independent 32-bit hashes per host
//! (slot + fingerprint), a false hit about 1 in 10 billion. FNV-1a with a
//! Murmur3 finaliser is no security boundary (card 0, weak methods): filling
//! and asking use the same function, a forced collision only produces an
//! unneeded warning. The tables a device already stored were made by the web
//! code with exactly these hashes, so they stay valid.
//!
//! Runtime state (a builder per download, the finished tables, the tables in
//! memory) is this part's own field — it was module state in the web file.

use std::collections::BTreeMap;

use base64::Engine as _;

use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::viewmodel::{Context, CoreError};

use super::rec::{js_string, lower, number};

/// `aregoland-link-safety-changed`: every change of the switch.
pub const SWITCH_EVENT: &str = "aregoland-link-safety-changed";
/// `aregoland-link-safety-lists-changed`: every change of the lists on the
/// device (loaded, refreshed, deleted, trimmed).
pub const LISTS_EVENT: &str = "aregoland-link-safety-lists-changed";

/// When is the stock old? One week (Aras' value from 838j as an easily
/// changed default). Then the app ASKS once whether to refresh — nothing is
/// ever forced, and an old list keeps checking.
pub const STALE_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

const SEED_SLOT: u32 = 0x811c_9dc5;
const SEED_FINGERPRINT: u32 = 0x9e37_79b9;

// ── the rules of a host and a line ──────────────────────────────────────────

fn starts(s: &[u16], p: &str) -> bool {
    let p = u16s(p);
    s.len() >= p.len() && s[..p.len()] == p[..]
}

/// `normalizeHost`: the form hosts are compared in — lower case, no root
/// dot, no leading `www.`. Applied to BOTH sides (list line and checked
/// address), so `www.beispiel.de` and `beispiel.de` hit the same. IPv6
/// comes from the URL parser in brackets, in the lists without; the brackets
/// come off only when they close the text (a root dot after them keeps them).
pub fn normalize_host(host: &[u16]) -> U16 {
    let mut s = lower(trim(host));
    if starts(&s, "[") && s.last() == Some(&u16::from(b']')) {
        // `s.slice(1, -1)`
        s = if s.len() >= 2 { s[1..s.len() - 1].to_vec() } else { Vec::new() };
    }
    while s.last() == Some(&u16::from(b'.')) {
        s.pop();
    }
    if starts(&s, "www.") {
        s.drain(..4);
    }
    s
}

/// `/^[a-z0-9._:\-[\]]+$/` on one unit.
fn host_unit(u: u16) -> bool {
    matches!(u, 0x61..=0x7A | 0x30..=0x39 | 0x2E | 0x5F | 0x3A | 0x2D | 0x5B | 0x5D)
}

/// `parseHostLine`: a line of a list file as a host — or `None` when it is
/// none (empty, a `#` head line of the URLhaus edition, an adblock `!` line,
/// junk). Deliberately strict: only what looks like a host or an IP goes in
/// — no path, no scheme, no space, and a dot (domain/IPv4) or a colon (IPv6).
pub fn parse_host_line(line: &[u16]) -> Option<U16> {
    let raw = trim(line);
    if raw.is_empty() || starts(raw, "#") || starts(raw, "!") {
        return None;
    }
    let host = normalize_host(raw);
    if host.len() < 4 || host.len() > 253 {
        return None;
    }
    if !host.iter().all(|&u| host_unit(u)) {
        return None;
    }
    if !host.iter().any(|&u| u == u16::from(b'.') || u == u16::from(b':')) {
        return None;
    }
    Some(host)
}

// ── the hash field ──────────────────────────────────────────────────────────

/// FNV-1a over 32 bits with Murmur3's finaliser, over UTF-16 units.
pub fn hash32(s: &[u16], seed: u32) -> u32 {
    let mut h = seed;
    for &u in s {
        h ^= u32::from(u);
        h = h.wrapping_mul(0x0100_0193);
    }
    h ^= h >> 16;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13;
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    h
}

/// 0 marks a free slot — a fingerprint 0 is drawn up to 1.
fn fingerprint(host: &[u16]) -> u32 {
    match hash32(host, SEED_FINGERPRINT) {
        0 => 1,
        fp => fp,
    }
}

/// The smallest power of two ≥ 2·n, at least 16 (load ≤ 0.5 keeps probing short).
fn table_size_for(n: usize) -> usize {
    let mut size = 16;
    while size < n * 2 {
        size *= 2;
    }
    size
}

/// A builder: takes hosts as the file comes in pieces and builds the field at
/// the end. It keeps only the two hashes per host (8 bytes), not the strings.
#[derive(Debug, Default, Clone)]
pub struct Builder {
    pairs: Vec<u32>,
}

impl Builder {
    /// Offers one raw line; true when it was taken as a host.
    pub fn add_line(&mut self, line: &[u16]) -> bool {
        let Some(host) = parse_host_line(line) else { return false };
        self.pairs.push(hash32(&host, SEED_SLOT));
        self.pairs.push(fingerprint(&host));
        true
    }

    /// Hosts taken so far (duplicates counted).
    pub fn count(&self) -> usize {
        self.pairs.len() / 2
    }

    /// Builds the field. Duplicate hosts fall together (the count counts
    /// them once); so does a host whose fingerprint matches one already in
    /// its probe chain — harmless either way.
    pub fn finish(&self) -> (Vec<u32>, usize) {
        let size = table_size_for(self.count());
        let mask = size - 1;
        let mut table = vec![0u32; size];
        let mut unique = 0;
        for pair in self.pairs.chunks_exact(2) {
            let fp = pair[1];
            let mut slot = pair[0] as usize & mask;
            loop {
                let cur = table[slot];
                if cur == 0 {
                    table[slot] = fp;
                    unique += 1;
                    break;
                }
                if cur == fp {
                    break;
                }
                slot = (slot + 1) & mask;
            }
        }
        (table, unique)
    }
}

/// `indexHasHost`: is this (already normalised) host in the field? Probing
/// stops at a free slot, at the fingerprint, or after one round — a field
/// without a free slot (never built so, but read from a device's storage)
/// answers no instead of running forever. A field of fewer than two slots
/// holds nothing.
pub fn table_has(table: &[u32], host: &[u16]) -> bool {
    let len = table.len();
    if len < 2 {
        return false;
    }
    let mask = len - 1;
    let fp = fingerprint(host);
    let mut slot = hash32(host, SEED_SLOT) as usize & mask;
    for _ in 0..=mask {
        let cur = table[slot];
        if cur == 0 {
            return false;
        }
        if cur == fp {
            return true;
        }
        slot = (slot + 1) & mask;
    }
    false
}

/// A field as it crosses to the platform: little-endian `u32`s, base64.
pub fn table_text(table: &[u32]) -> String {
    let mut bytes = Vec::with_capacity(table.len() * 4);
    for v in table {
        bytes.extend_from_slice(&v.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// A field from the platform (its storage); `None` when the text is no
/// base64 of whole `u32`s.
pub fn table_of(text: &str) -> Option<Vec<u32>> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(text).ok()?;
    if bytes.len() % 4 != 0 {
        return None;
    }
    Some(bytes.chunks_exact(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

// ── the runtime state ───────────────────────────────────────────────────────

/// One builder (and, once finished, its field) or a field the platform
/// handed in.
#[derive(Debug, Default)]
struct Slot {
    builder: Builder,
    table: Option<Vec<u32>>,
}

/// The part's memory: open builders and finished fields by number, and the
/// fields that check (`indexCache`, by source id, in the order they came).
#[derive(Debug, Default)]
pub struct Links {
    slots: BTreeMap<u32, Slot>,
    next: u32,
    cache: Vec<(String, Vec<u32>)>,
}

fn no_slot(id: u32) -> CoreError {
    CoreError::Format(format!("world links: no builder {id}"))
}

impl Links {
    pub fn build(&mut self) -> u32 {
        self.next = self.next.wrapping_add(1);
        self.slots.insert(self.next, Slot::default());
        self.next
    }

    pub fn lines(&mut self, id: u32, lines: &[U16]) -> Result<usize, CoreError> {
        let slot = self.slots.get_mut(&id).ok_or_else(|| no_slot(id))?;
        Ok(lines.iter().filter(|l| slot.builder.add_line(l)).count())
    }

    pub fn count(&self, id: u32) -> Result<usize, CoreError> {
        Ok(self.slots.get(&id).ok_or_else(|| no_slot(id))?.builder.count())
    }

    /// Finishes the builder: (field, hosts in it). The slot keeps the field
    /// for [`Links::keep`] and [`Links::has`].
    pub fn finish(&mut self, id: u32) -> Result<(&[u32], usize), CoreError> {
        let slot = self.slots.get_mut(&id).ok_or_else(|| no_slot(id))?;
        let (table, count) = slot.builder.finish();
        slot.table = Some(table);
        Ok((slot.table.as_deref().unwrap_or_default(), count))
    }

    /// A field the platform holds (one it made earlier) as a slot of its own.
    pub fn adopt(&mut self, table: Vec<u32>) -> u32 {
        let id = self.build();
        if let Some(s) = self.slots.get_mut(&id) {
            s.table = Some(table);
        }
        id
    }

    pub fn has(&self, id: u32, host: &[u16]) -> Result<bool, CoreError> {
        let slot = self.slots.get(&id).ok_or_else(|| no_slot(id))?;
        let table = slot.table.as_deref().ok_or_else(|| CoreError::Format(format!("world links: builder {id} is not finished")))?;
        Ok(table_has(table, host))
    }

    pub fn drop_slot(&mut self, id: u32) {
        self.slots.remove(&id);
    }

    fn set_index(&mut self, source: &str, table: Vec<u32>) {
        match self.cache.iter_mut().find(|(s, _)| s == source) {
            Some(entry) => entry.1 = table,
            None => self.cache.push((source.to_string(), table)),
        }
    }

    /// The finished field of a slot checks from now on, as `source`'s (the
    /// slot is gone).
    pub fn keep(&mut self, id: u32, source: &str) -> Result<(), CoreError> {
        let slot = self.slots.remove(&id).ok_or_else(|| no_slot(id))?;
        let table = slot.table.ok_or_else(|| CoreError::Format(format!("world links: builder {id} is not finished")))?;
        self.set_index(source, table);
        Ok(())
    }

    /// A field read from the device's storage checks from now on.
    pub fn load(&mut self, source: &str, table: Vec<u32>) {
        self.set_index(source, table);
    }

    pub fn clear(&mut self) {
        self.cache.clear();
    }

    pub fn ready(&self) -> bool {
        !self.cache.is_empty()
    }

    pub fn indexed(&self) -> Vec<String> {
        self.cache.iter().map(|(s, _)| s.clone()).collect()
    }

    /// `isLinkListed` after the platform's URL parser: is the address's
    /// hostname on a field in memory? No field, or no host left after
    /// normalising (`www.`), is no — then nothing is checked and nothing
    /// warns.
    pub fn listed(&self, hostname: &[u16]) -> bool {
        if self.cache.is_empty() {
            return false;
        }
        let host = normalize_host(hostname);
        if host.is_empty() {
            return false;
        }
        self.cache.iter().any(|(_, t)| table_has(t, &host))
    }
}

// ── the switch ──────────────────────────────────────────────────────────────

/// „Links auf Gefahren prüfen" — off by default. Read as the store really
/// holds it (the web read `localStorage.getItem`): "1" is on.
pub fn enabled(cx: &Context) -> bool {
    matches!(cx.store.get_committed(&keys::AREGOLAND_LINK_SAFETY), Ok(Some(v)) if v == b"1")
}

/// Writes the switch and names the event. A write the store refused still
/// fires it (the web's `writeLocal` answered false and went on); a removal
/// that throws fires nothing.
pub fn set_enabled(cx: &Context, on: bool) -> Vec<&'static str> {
    if on {
        let _ = cx.store.put(&keys::AREGOLAND_LINK_SAFETY, b"1");
    } else if cx.store.remove(&keys::AREGOLAND_LINK_SAFETY).is_err() {
        return Vec::new();
    }
    vec![SWITCH_EVENT]
}

// ── the overview ────────────────────────────────────────────────────────────

/// `readSummary`: the overview of the lists on THIS device (it never
/// travels): every member that is an object with a text `id` and a number
/// `fetchedAt`, kept as it is stored.
pub fn summary(cx: &Context) -> Vec<Jv> {
    let raw = match cx.store.get_committed(&keys::AREGOLAND_LINK_SAFETY_LISTS) {
        Ok(Some(v)) if !v.is_empty() => v,
        _ => return Vec::new(),
    };
    let Some(Jv::Arr(list)) = std::str::from_utf8(&raw).ok().and_then(Jv::parse) else { return Vec::new() };
    list.into_iter().filter(|s| matches!(s.get("id"), Some(Jv::Str(_))) && matches!(s.get("fetchedAt"), Some(Jv::Num(_)))).collect()
}

/// `writeSummary`: an empty overview is removed, any other written; a full
/// or locked store keeps the tables usable anyway. The event fires always.
pub fn write_summary(cx: &Context, sources: &[Jv]) -> Vec<&'static str> {
    if sources.is_empty() {
        let _ = cx.store.remove(&keys::AREGOLAND_LINK_SAFETY_LISTS);
    } else {
        let _ = cx.store.put(&keys::AREGOLAND_LINK_SAFETY_LISTS, Jv::Arr(sources.to_vec()).text().as_bytes());
    }
    vec![LISTS_EVENT]
}

/// JavaScript's `a + b`: text when either side is text after `ToPrimitive`
/// (an object is `[object Object]`, an array its join), else numbers.
fn js_add(a: &Jv, b: Option<&Jv>) -> Jv {
    let prim = |v: Option<&Jv>| -> Option<Jv> {
        match v {
            Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => Some(Jv::Str(js_string(v))),
            other => other.cloned(),
        }
    };
    let (pa, pb) = (prim(Some(a)), prim(b));
    if matches!(pa, Some(Jv::Str(_))) || matches!(pb, Some(Jv::Str(_))) {
        let mut s = js_string(pa.as_ref());
        s.extend(js_string(pb.as_ref()));
        Jv::Str(s)
    } else {
        Jv::Num(number(pa.as_ref()) + number(pb.as_ref()))
    }
}

/// The oldest load time of the overview (`Math.min` over the members' numbers).
fn oldest(sources: &[Jv]) -> Option<f64> {
    sources
        .iter()
        .filter_map(|s| match s.get("fetchedAt") {
            Some(Jv::Num(n)) => Some(*n),
            _ => None,
        })
        .reduce(|a, b| if a.is_nan() || b.is_nan() { f64::NAN } else if a == b { if a.is_sign_negative() { a } else { b } } else { a.min(b) })
}

/// A sum as it crosses: a number, a text — or, not finite, a marker the
/// adapter turns back into NaN / ±Infinity (JSON has none).
fn sum_value(v: &Jv) -> serde_json::Value {
    match v {
        Jv::Num(n) if !n.is_finite() => serde_json::json!({ "$num": if n.is_nan() { "NaN" } else if *n > 0.0 { "Infinity" } else { "-Infinity" } }),
        other => other.to_value(),
    }
}

/// `getLinkSafetyStatus`: what lies on this device. `fetchedAt` is the
/// OLDEST load over all lists — the age question hangs on it. The sums add
/// the stored members with JavaScript's `+` (a member stored as text joins).
pub fn status(cx: &Context) -> serde_json::Value {
    let sources = summary(cx);
    if sources.is_empty() {
        return serde_json::json!({ "loaded": false, "fetchedAt": null, "entryCount": 0, "transferBytes": 0, "storedBytes": 0, "sources": "[]" });
    }
    let sum = |k: &str| sources.iter().fold(Jv::Num(0.0), |n, s| js_add(&n, s.get(k)));
    serde_json::json!({
        "loaded": true,
        "fetchedAt": oldest(&sources).map(Jv::Num).unwrap_or(Jv::Null).to_value(),
        "entryCount": sum_value(&sum("entryCount")),
        "transferBytes": sum_value(&sum("transferBytes")),
        "storedBytes": sum_value(&sum("storedBytes")),
        // As stored, member order kept: the text, parsed by the adapter.
        "sources": Jv::Arr(sources).text(),
    })
}

/// `linkSafetyAgeDays`: whole days since the OLDEST list was loaded (a list
/// loaded alone later does not make the stock look younger); `None` when
/// nothing is loaded (or loaded at time 0).
pub fn age_days(cx: &Context) -> Option<f64> {
    let f = oldest(&summary(cx)).filter(|f| *f != 0.0 && !f.is_nan())?;
    Some(((cx.clock.now() as f64 - f) / DAY_MS).floor().max(0.0))
}

/// `isLinkSafetyStale`: older than [`STALE_MS`]?
pub fn stale(cx: &Context) -> bool {
    match oldest(&summary(cx)).filter(|f| *f != 0.0 && !f.is_nan()) {
        Some(f) => cx.clock.now() as f64 - f > STALE_MS,
        None => false,
    }
}

/// The overview trimmed to the sources whose field is in memory (after
/// loading from storage): the browser may have cleared IndexedDB, and the
/// setting must not show protection that is not there — also when only ONE
/// source is missing (2941f). The events of the write, if one was needed.
/// `sources` is the overview as read when the loading began (the web read
/// it once, before waiting on the storage).
pub fn trim_summary(cx: &Context, links: &Links, sources: &[Jv]) -> Vec<&'static str> {
    let present: Vec<Jv> = sources
        .iter()
        .filter(|s| match s.get("id") {
            Some(Jv::Str(id)) => links.cache.iter().any(|(k, _)| u16s(k) == *id),
            _ => false,
        })
        .cloned()
        .collect();
    if present.len() == sources.len() {
        Vec::new()
    } else {
        write_summary(cx, &present)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jsv::jv::lossy;

    #[test]
    fn hash_is_the_web_hash() {
        // FNV-1a/Murmur3 of "" with the slot seed: only the finaliser runs.
        let mut h: u32 = SEED_SLOT;
        h ^= h >> 16;
        h = h.wrapping_mul(0x85eb_ca6b);
        h ^= h >> 13;
        h = h.wrapping_mul(0xc2b2_ae35);
        h ^= h >> 16;
        assert_eq!(hash32(&[], SEED_SLOT), h);
        assert_ne!(hash32(&u16s("a.example"), SEED_SLOT), hash32(&u16s("a.example"), SEED_FINGERPRINT));
    }

    #[test]
    fn hosts_and_lines() {
        assert_eq!(lossy(&normalize_host(&u16s(" WWW.Boese.Example.. "))), "boese.example");
        assert_eq!(lossy(&normalize_host(&u16s("[2001:db8::1]"))), "2001:db8::1");
        assert_eq!(parse_host_line(&u16s("# x")), None);
        assert_eq!(parse_host_line(&u16s("a.b")), None);
        assert_eq!(parse_host_line(&u16s("x.example/p")), None);
        assert_eq!(lossy(&parse_host_line(&u16s("www.x.example")).unwrap()), "x.example");
    }

    #[test]
    fn tables_cross_and_find() {
        let mut b = Builder::default();
        for h in ["a.example", "b.example", "a.example"] {
            assert!(b.add_line(&u16s(h)));
        }
        let (t, n) = b.finish();
        assert_eq!((t.len(), n), (16, 2));
        assert_eq!(table_of(&table_text(&t)).unwrap(), t);
        assert!(table_has(&t, &u16s("a.example")));
        assert!(!table_has(&t, &u16s("c.example")));
        assert!(!table_has(&[1, 2, 3, 4], &u16s("c.example")));
        assert_eq!(table_of("abc"), None);
    }
}
