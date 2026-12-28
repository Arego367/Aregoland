//! The contact line's delivery memory (4454ah). TS counterpart:
//! `src/app/lib/contact-delivery.ts`.
//!
//! * **The send history** per pair room (`aregoland_contact_hist_<room>`):
//!   what went out and is not acknowledged yet, by kind and domain key, with
//!   a sequence that never goes back (at least the clock), capped at 500 and
//!   then cut to the newest 400; **the peer cursor** (`aregoland_contact_peer_seq`)
//!   only moves forward; **the delta** „what came since X" answers the
//!   entries past X that a deadline can still carry, at most 50 at once.
//! * **The throttles**: a delivery-state request and answer at most once a
//!   minute per room, a have answer at most once per 2 s.
//! * **The packet throttle**: a packet sent recently is not sent again
//!   within the resend spacing; a line that closed forgets the fresh ones
//!   (not those whose spacing had let up).
//! * **The issued receipts** per room (`aregoland_contact_acked_<room>`):
//!   kept 30 days, the last 200, swept at most hourly — the receiver answers a
//!   have-ask from them alone, never from its history (P9). A packet turned
//!   away for good (7097: a stranger's while strangers are off, a stranger's to
//!   a screened child) carries a mark there: a second copy of it that comes later
//!   (relay mailbox, Nest) is acknowledged and dropped as well.
//! * **The have-ask**: what a request may carry, one open ask per room, which
//!   ids were asked recently, and how an answer splits into the two receipts.
//!
//! The ask's promise and timer are the platform's; this holds what they
//! stand for.

use std::collections::{BTreeMap, BTreeSet};

use super::json::{js, Json};
use super::resend::{resend_spacing_ms, RESEND_THROTTLE_MS};
use super::{read_text, write_text};
use crate::doors::{families, keys};
use crate::store::Store;
use crate::transport::Millis;

pub const HIST_CAP_MAX: usize = 500;
pub const HIST_CAP_KEEP: usize = 400;
pub const DELIVERY_BATCH_MAX: usize = 50;
pub const DELIVERY_STATE_THROTTLE_MS: Millis = 60_000;
pub const ASK_MAX_ITEMS: usize = 200;
pub const ASK_TIMEOUT_MS: Millis = 5_000;
pub const ASK_REPEAT_MS: Millis = 60_000;
pub const ASK_ANSWER_THROTTLE_MS: Millis = 2_000;
pub const ASK_MAX_ID_LENGTH: usize = 128;
pub const ISSUED_ACK_KEEP: usize = 200;
pub const ISSUED_ACK_KEEP_MS: Millis = 30 * 24 * 60 * 60 * 1000;
pub const ISSUED_ACK_SWEEP_MS: Millis = 60 * 60 * 1000;

/// JavaScript's length of a string (UTF-16 units).
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn num(n: f64) -> String {
    crate::js::js_num(n)
}

// ── the send history ────────────────────────────────────────────────────────

struct Hist {
    seq: f64,
    start: f64,
    /// The entries as they were stored (their members and order kept).
    entries: Vec<Json>,
}

fn field_num(e: &Json, k: &str) -> Option<f64> {
    e.field(k).and_then(Json::num)
}

fn field_str<'a>(e: &'a Json, k: &str) -> Option<&'a str> {
    e.field(k).and_then(Json::str)
}

fn load_hist(store: &dyn Store, room: &str) -> Hist {
    let empty = Hist { seq: 0.0, start: 0.0, entries: vec![] };
    let Some(raw) = read_text(store, &families::AREGOLAND_CONTACT_HIST_.key(room)) else { return empty };
    if raw.is_empty() {
        return empty;
    }
    let Some(j) = js::parse(&raw) else { return empty };
    Hist {
        seq: field_num(&j, "seq").unwrap_or(0.0),
        start: field_num(&j, "start").unwrap_or(0.0),
        entries: match j.field("entries") {
            Some(Json::Arr(a)) => a.clone(),
            _ => vec![],
        },
    }
}

fn save_hist(store: &dyn Store, room: &str, h: &Hist) {
    let text = format!(
        "{{\"seq\":{},\"start\":{},\"entries\":{}}}",
        num(h.seq),
        num(h.start),
        js::stringify(&Json::Arr(h.entries.clone()))
    );
    write_text(store, &families::AREGOLAND_CONTACT_HIST_.key(room), &text);
}

fn same_entry(e: &Json, kind: &str, dom: &str) -> bool {
    field_str(e, "kind") == Some(kind) && field_str(e, "domKey") == Some(dom)
}

/// JavaScript's `(a, b) => a.seq - b.seq` on numbers (a missing seq sorts as if equal).
fn by_seq(list: &mut [Json]) {
    list.sort_by(|a, b| {
        let (x, y) = (field_num(a, "seq"), field_num(b, "seq"));
        match (x, y) {
            (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
            _ => std::cmp::Ordering::Equal,
        }
    });
}

/// `recordContactSend`: the entry (again) at the end, with a sequence that never goes back.
pub fn record_send(store: &dyn Store, room: &str, kind: &str, dom: &str, now: Millis) -> f64 {
    let mut h = load_hist(store, room);
    let seq = (h.seq + 1.0).max(now as f64);
    h.seq = seq;
    let mut kept: Vec<Json> = h.entries.into_iter().filter(|e| !same_entry(e, kind, dom)).collect();
    kept.push(Json::Obj(vec![
        ("seq".into(), Json::Num(seq)),
        ("kind".into(), Json::Str(kind.into())),
        ("domKey".into(), Json::Str(dom.into())),
        ("at".into(), Json::Num(now as f64)),
    ]));
    if kept.len() > HIST_CAP_MAX {
        by_seq(&mut kept);
        let cut = kept.len() - HIST_CAP_KEEP;
        kept.drain(0..cut);
        h.start = kept.first().and_then(|e| field_num(e, "seq")).unwrap_or(h.start);
    }
    h.entries = kept;
    save_hist(store, room, &h);
    seq
}

/// `forgetContactSend`: written only when something went.
pub fn forget_send(store: &dyn Store, room: &str, kind: &str, dom: &str) {
    let mut h = load_hist(store, room);
    let before = h.entries.len();
    h.entries.retain(|e| !same_entry(e, kind, dom));
    if h.entries.len() != before {
        save_hist(store, room, &h);
    }
}

fn load_peer_map(store: &dyn Store) -> Vec<(String, Json)> {
    match read_text(store, &keys::AREGOLAND_CONTACT_PEER_SEQ).filter(|r| !r.is_empty()).and_then(|r| js::parse(&r)) {
        Some(Json::Obj(m)) => m,
        _ => vec![],
    }
}

fn save_peer_map(store: &dyn Store, m: Vec<(String, Json)>) {
    write_text(store, &keys::AREGOLAND_CONTACT_PEER_SEQ, &js::stringify(&Json::Obj(m)));
}

/// `clearContactHistory`: the history and the room's cursor go.
pub fn clear_history(store: &dyn Store, room: &str) {
    let _ = store.remove(&families::AREGOLAND_CONTACT_HIST_.key(room));
    let mut m = load_peer_map(store);
    if m.iter().any(|(k, _)| k == room) {
        m.retain(|(k, _)| k != room);
        if m.is_empty() {
            let _ = store.remove(&keys::AREGOLAND_CONTACT_PEER_SEQ);
        } else {
            save_peer_map(store, m);
        }
    }
}

/// `loadContactPeerSeq`.
pub fn peer_seq(store: &dyn Store, room: &str) -> Option<f64> {
    load_peer_map(store).into_iter().find(|(k, _)| k == room).and_then(|(_, v)| v.num())
}

/// `saveContactPeerSeq`: only forwards.
pub fn save_peer_seq(store: &dyn Store, room: &str, seq: f64) {
    let mut m = load_peer_map(store);
    match m.iter_mut().find(|(k, _)| k == room) {
        Some((_, v)) => {
            if v.num().is_some_and(|cur| cur >= seq) {
                return;
            }
            *v = Json::Num(seq);
        }
        None => m.push((room.to_string(), Json::Num(seq))),
    }
    save_peer_map(store, m);
}

/// `buildContactDelta`: `(entries, maxSeq, capped)`.
pub fn delta(store: &dyn Store, room: &str, since: Option<f64>, now: Millis, longest_deadline: Millis) -> (Vec<Json>, f64, bool) {
    let h = load_hist(store, room);
    let Some(since) = since else { return (vec![], h.seq, false) };
    let older_than = (now - longest_deadline) as f64;
    let mut beyond: Vec<Json> = h
        .entries
        .into_iter()
        .filter(|e| field_num(e, "seq").is_some_and(|s| s > since) && !field_num(e, "at").is_some_and(|a| a < older_than))
        .collect();
    by_seq(&mut beyond);
    let capped = beyond.len() > DELIVERY_BATCH_MAX;
    if capped {
        beyond.truncate(DELIVERY_BATCH_MAX);
    }
    let max_seq = if capped && !beyond.is_empty() { field_num(beyond.last().unwrap(), "seq").unwrap_or(h.seq) } else { h.seq };
    (beyond, max_seq, capped)
}

// ── the issued receipts ─────────────────────────────────────────────────────

/// One issued receipt: the id, when, and whether the packet was turned away for
/// good (7097): acknowledged and never filed, so a second copy of it — the sealed
/// one from the relay mailbox or a Nest — is dropped like the first, whatever the
/// switch says by then.
#[derive(Debug, Clone)]
struct Issued {
    id: String,
    at: f64,
    dropped: bool,
}

/// The order's id of a part's (`<ob>#<idx>/<total>`, the web's `partOf`), else the id itself.
fn order_of(id: &str) -> &str {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    match id.rsplit_once('#') {
        Some((ob, part)) if !ob.is_empty() && part.split_once('/').is_some_and(|(i, n)| digits(i) && digits(n)) => ob,
        _ => id,
    }
}

fn load_issued(store: &dyn Store, room: &str, now: Millis) -> Vec<Issued> {
    let raw = read_text(store, &families::AREGOLAND_CONTACT_ACKED_.key(room)).filter(|r| !r.is_empty());
    let Some(Json::Arr(list)) = raw.and_then(|r| js::parse(&r)) else { return vec![] };
    list.into_iter()
        .filter_map(|x| match x {
            Json::Arr(p) => match p.as_slice() {
                [Json::Str(id), Json::Num(t), rest @ ..] if (now as f64) - t < ISSUED_ACK_KEEP_MS as f64 => {
                    Some(Issued { id: id.clone(), at: *t, dropped: matches!(rest.first(), Some(Json::Num(d)) if *d == 1.0) })
                }
                _ => None,
            },
            _ => None,
        })
        .collect()
}

fn save_issued(store: &dyn Store, room: &str, entries: &[Issued]) {
    let key = families::AREGOLAND_CONTACT_ACKED_.key(room);
    if entries.is_empty() {
        let _ = store.remove(&key);
        return;
    }
    let parts: Vec<String> = entries
        .iter()
        .map(|e| format!("[{},{}{}]", crate::js::js_str(&e.id), num(e.at), if e.dropped { ",1" } else { "" }))
        .collect();
    write_text(store, &key, &format!("[{}]", parts.join(",")));
}

// ── the memory per page ─────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct OpenAsk {
    pid: String,
    /// The asked ids with their receipt kind, in the order first asked.
    items: Vec<(String, &'static str)>,
    t0: Millis,
}

/// What the page remembers between calls (the web's module maps).
#[derive(Debug, Default)]
pub struct ContactMemory {
    last_request: BTreeMap<String, Millis>,
    last_answer: BTreeMap<String, Millis>,
    last_have_answer: BTreeMap<String, Millis>,
    recent: BTreeMap<String, Millis>,
    let_up: BTreeSet<String>,
    last_issued_sweep: Millis,
    open: BTreeMap<String, OpenAsk>,
    asked_at: BTreeMap<String, Millis>,
    /// 6863: what a peer just answered „not here“ to — room and id, and when.
    not_there: BTreeMap<(String, String), Millis>,
}

/// One item of a have-ask (`HaveItem`): `k` is `msg` or `pkt`.
pub type HaveItem = (&'static str, String);

/// `parseHaveItems`: at most 200, a known receipt kind, an id of 1..=128 units, each id once.
pub fn parse_have(raw: &Json) -> Vec<HaveItem> {
    let Json::Arr(list) = raw else { return vec![] };
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for x in list {
        if out.len() >= ASK_MAX_ITEMS {
            break;
        }
        let k: &'static str = match x.field("k").and_then(Json::str) {
            Some("msg") => "msg",
            Some("pkt") => "pkt",
            _ => continue,
        };
        let Some(id) = x.field("id").and_then(Json::str) else { continue };
        if id.is_empty() || js_len(id) > ASK_MAX_ID_LENGTH || !seen.insert(id.to_string()) {
            continue;
        }
        out.push((k, id.to_string()));
    }
    out
}

fn throttle(map: &mut BTreeMap<String, Millis>, room: &str, gap: Millis, now: Millis) -> bool {
    let last = map.get(room).copied().unwrap_or(0);
    if now - last < gap {
        return false;
    }
    map.insert(room.to_string(), now);
    true
}

fn asked_key(room: &str, id: &str) -> String {
    format!("{room}|{id}")
}

/// What an applied have answer gives back: the receipts per kind, how many were asked, since when.
pub struct Applied {
    pub message_ids: Vec<String>,
    pub packet_ids: Vec<String>,
    pub asked: usize,
    pub t0: Millis,
}

impl ContactMemory {
    pub fn should_request_state(&mut self, room: &str, now: Millis) -> bool {
        throttle(&mut self.last_request, room, DELIVERY_STATE_THROTTLE_MS, now)
    }

    pub fn should_answer_state(&mut self, room: &str, now: Millis) -> bool {
        throttle(&mut self.last_answer, room, DELIVERY_STATE_THROTTLE_MS, now)
    }

    pub fn should_answer_have(&mut self, room: &str, now: Millis) -> bool {
        throttle(&mut self.last_have_answer, room, ASK_ANSWER_THROTTLE_MS, now)
    }

    /// `markPacketSent`.
    pub fn mark_packet(&mut self, key: &str, unacked: f64, now: Millis) {
        self.recent.insert(key.to_string(), now);
        if unacked > 0.0 {
            self.let_up.insert(key.to_string());
        } else {
            self.let_up.remove(key);
        }
    }

    /// `unmarkPacketSent`.
    pub fn unmark_packet(&mut self, key: &str) {
        self.recent.remove(key);
        self.let_up.remove(key);
    }

    /// `forgetFreshSendsOfClosedLine` (the packet half; the door's half is the spacing's).
    pub fn forget_fresh_packets(&mut self, room: &str, now: Millis) {
        let prefix = format!("{room}|");
        let gone: Vec<String> = self
            .recent
            .iter()
            .filter(|(k, t)| !self.let_up.contains(*k) && k.starts_with(&prefix) && now - **t < RESEND_THROTTLE_MS)
            .map(|(k, _)| k.clone())
            .collect();
        for k in gone {
            self.recent.remove(&k);
        }
    }

    /// `wasRecentlySent`: within the spacing of its unacknowledged runs; past it the mark goes.
    pub fn was_recently_sent(&mut self, key: &str, unacked: f64, now: Millis) -> bool {
        let Some(t) = self.recent.get(key).copied() else { return false };
        if now - t >= resend_spacing_ms(unacked) {
            self.recent.remove(key);
            self.let_up.remove(key);
            return false;
        }
        true
    }

    /// `packetDueInMs`.
    pub fn packet_due_in(&self, key: &str, unacked: f64, now: Millis) -> Millis {
        self.recent.get(key).map_or(0, |t| (t + resend_spacing_ms(unacked) - now).max(0))
    }

    /// `recordIssuedAcks`: only for a pair room, only ids of 1..=128 units, the last 200, then the sweep.
    /// `dropped` (7097): the packet was turned away for good; the mark stays through later receipts of the id.
    pub fn record_issued(&mut self, store: &dyn Store, room: &str, ids: &[String], dropped: bool, now: Millis) {
        if !room.contains(':') {
            return;
        }
        let fresh: Vec<&String> = ids.iter().filter(|id| !id.is_empty() && js_len(id) <= ASK_MAX_ID_LENGTH).collect();
        if fresh.is_empty() {
            return;
        }
        let set: BTreeSet<&str> = fresh.iter().map(|s| s.as_str()).collect();
        let (old, mut kept): (Vec<Issued>, Vec<Issued>) = load_issued(store, room, now).into_iter().partition(|e| set.contains(e.id.as_str()));
        for id in fresh {
            let was = old.iter().any(|e| e.dropped && &e.id == id);
            kept.push(Issued { id: id.clone(), at: now as f64, dropped: dropped || was });
        }
        let from = kept.len().saturating_sub(ISSUED_ACK_KEEP);
        save_issued(store, room, &kept[from..]);
        self.sweep_issued(store, now);
    }

    fn sweep_issued(&mut self, store: &dyn Store, now: Millis) {
        if now - self.last_issued_sweep < ISSUED_ACK_SWEEP_MS {
            return;
        }
        self.last_issued_sweep = now;
        let Ok(members) = store.members(&families::AREGOLAND_CONTACT_ACKED_) else { return };
        let prefix = "aregoland_contact_acked_";
        for key in members {
            let Some(room) = key.name().strip_prefix(prefix) else { continue };
            let all_len = match read_text(store, &key).filter(|r| !r.is_empty()).and_then(|r| js::parse(&r)) {
                Some(Json::Arr(a)) => Some(a.len()),
                Some(_) => None,
                None => Some(0),
            };
            let kept = load_issued(store, room, now);
            if all_len != Some(kept.len()) {
                save_issued(store, room, &kept);
            }
        }
    }

    pub fn has_issued(&self, store: &dyn Store, room: &str, id: &str, now: Millis) -> bool {
        load_issued(store, room, now).iter().any(|e| e.id == id)
    }

    /// 7097: the ids this device turned away for good in this room (a frame with one of them is never filed).
    pub fn dropped(&self, store: &dyn Store, room: &str, now: Millis) -> Vec<String> {
        load_issued(store, room, now).into_iter().filter(|e| e.dropped).map(|e| e.id).collect()
    }

    /// 7097: is one of `ids` (a part counts for its order) turned away for good here?
    pub fn was_dropped(&self, store: &dyn Store, room: &str, ids: &[String], now: Millis) -> bool {
        let gone = self.dropped(store, room, now);
        ids.iter().any(|id| gone.iter().any(|g| g == id || order_of(g) == order_of(id)))
    }

    /// `answerHaveItems`: of the first 200 asked, the ids this device acknowledged.
    pub fn answer_have(&self, store: &dyn Store, room: &str, items: &[HaveItem], now: Millis) -> Vec<String> {
        let issued: BTreeSet<String> = load_issued(store, room, now).into_iter().map(|e| e.id).collect();
        items.iter().take(ASK_MAX_ITEMS).filter(|(_, id)| issued.contains(id)).map(|(_, id)| id.clone()).collect()
    }

    pub fn open_ask(&self, room: &str) -> Option<&str> {
        self.open.get(room).map(|a| a.pid.as_str())
    }

    /// `wasAskedRecently`: asked within a minute; past it the mark goes.
    pub fn was_asked_recently(&mut self, room: &str, id: &str, now: Millis) -> bool {
        let k = asked_key(room, id);
        let Some(t) = self.asked_at.get(&k).copied() else { return false };
        if now - t >= ASK_REPEAT_MS {
            self.asked_at.remove(&k);
            return false;
        }
        true
    }

    /// 6863: did the device `target` say within [`ASK_REPEAT_MS`] that this id is not there?
    pub fn said_missing(&self, target: &str, id: &str, now: Millis) -> bool {
        self.not_there
            .iter()
            .any(|((room, i), t)| i == id && (0..ASK_REPEAT_MS).contains(&(now - *t)) && room.split(':').any(|side| side == target))
    }

    /// `beginHaveAsk` with the pid the platform drew: one ask per room — an
    /// open one is answered instead (`false`: it was not new).
    pub fn begin_ask(&mut self, room: &str, items: &[HaveItem], pid: &str, now: Millis) -> (String, bool, usize) {
        if let Some(open) = self.open.get(room) {
            return (open.pid.clone(), false, open.items.len());
        }
        let mut map: Vec<(String, &'static str)> = Vec::new();
        for (k, id) in items.iter().take(ASK_MAX_ITEMS) {
            match map.iter_mut().find(|(x, _)| x == id) {
                Some(slot) => slot.1 = k,
                None => map.push((id.clone(), k)),
            }
        }
        if self.asked_at.len() > ASK_MAX_ITEMS * 4 {
            self.asked_at.retain(|_, t| now - *t < ASK_REPEAT_MS);
        }
        for (id, _) in &map {
            self.asked_at.insert(asked_key(room, id), now);
        }
        let n = map.len();
        self.open.insert(room.to_string(), OpenAsk { pid: pid.to_string(), items: map, t0: now });
        (pid.to_string(), true, n)
    }

    /// `settleHaveAsk`: the open ask with this pid is over; one that never went
    /// out gives its ids back to be asked again.
    pub fn settle_ask(&mut self, room: &str, pid: &str, not_sent: bool) -> bool {
        match self.open.get(room) {
            Some(a) if a.pid == pid => {}
            _ => return false,
        }
        let open = self.open.remove(room).expect("checked");
        if not_sent {
            for (id, _) in &open.items {
                self.asked_at.remove(&asked_key(room, id));
            }
        }
        true
    }

    /// `applyHaveAnswer`'s split: the answered ids that were asked, each once, per receipt kind.
    /// 6863: what was asked and is not named is noted as missing there ([`Self::said_missing`]).
    pub fn apply_answer(&mut self, room: &str, pid: &str, have: &Json, now: Millis) -> Option<Applied> {
        let open = self.open.get(room).filter(|a| a.pid == pid)?;
        let (mut message_ids, mut packet_ids) = (vec![], vec![]);
        if let Json::Arr(list) = have {
            let mut seen = BTreeSet::new();
            for x in list {
                let Some(id) = x.str() else { continue };
                if seen.contains(id) {
                    continue;
                }
                let Some((_, k)) = open.items.iter().find(|(i, _)| i == id) else { continue };
                seen.insert(id.to_string());
                if *k == "pkt" {
                    packet_ids.push(id.to_string());
                } else {
                    message_ids.push(id.to_string());
                }
            }
            self.not_there.retain(|_, t| now - *t < ASK_REPEAT_MS);
            for (id, _) in &open.items {
                let key = (room.to_string(), id.clone());
                if seen.contains(id) {
                    self.not_there.remove(&key);
                } else {
                    self.not_there.insert(key, now);
                }
            }
        }
        Some(Applied { message_ids, packet_ids, asked: open.items.len(), t0: open.t0 })
    }
}
