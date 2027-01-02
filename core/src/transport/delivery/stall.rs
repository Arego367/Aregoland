//! The stalled-outbox check (1831, 4454aj; card 0's part `delivery`, card 0
//! 0.134.8). TS counterpart: `src/app/lib/outbox-stall-check.ts`.
//!
//! Something waits for a peer device for days, and that peer was not seen in
//! that time: only then does this device ask the server whether the peer's
//! account still exists. The clock per peer lives in the ledger
//! `aregoland_outbox_stall` (`{peer: {since, checkedAt?}}`, stays on the
//! device):
//!
//! * [`waiting`] — the peers the waiting rooms point at (the part of a pair
//!   room that is not me, a device id), each with its rooms, in first-met order;
//! * [`plan`] — the ledger made true (peers that wait no more leave, a missing
//!   or broken clock starts at `now` and keeps its last check) and the peers
//!   to ask now: waiting at least [`STALL_AFTER_MS`], not marked deleted, not
//!   checked within [`RECHECK_AFTER_MS`], not seen within [`STALL_AFTER_MS`],
//!   not asked in this session;
//! * [`checked`] — the server's answer: none is no statement (the ledger stays
//!   as it is), any status notes the check, 410 says the account is gone.
//!
//! **Giving up (6359, Aras 6307e/Q1698).** A peer that has waited at least
//! [`GIVE_UP_AFTER_MS`] (30 days) and was not seen in that time is given up:
//! [`Plan::give_up`] names it, the platform notes every waiting order of that
//! device as ended in the sending ledger („nicht zugestellt“, „Erneut senden“
//! starts anew) and removes it from the queue, so it stops coming back in every
//! wave. The entry keeps `gaveUp` (ms): what is parked for that device later
//! is given up at the next plan, until the device is seen after that time —
//! then the mark goes and the clock starts afresh. An entry whose peer waits
//! no more keeps only its `gaveUp`.
//!
//! **A closed house's notice waits by the same clock (7387).** Its outbox (card
//! 6.87, `cards/house/death.rs`) is no room, so the platform names its devices
//! beside the rooms ([`join_closings`]); a device that waits for nothing else
//! starts its clock when the notice went into the outbox ([`Facts::waited`]).
//! [`answered`]: a device that acknowledged is there — its entry goes, a
//! given-up mark too.
//!
//! Members keep JavaScript's order (an overwritten member keeps its place, a
//! new one goes to the end); every stored text is what `JSON.stringify` wrote.
//! A stored ledger that is no JSON object starts empty.

use super::json::{js, Json};
use crate::formats::account::is_device_id;

pub const STALL_AFTER_MS: f64 = 3.0 * 24.0 * 60.0 * 60.0 * 1000.0;
pub const RECHECK_AFTER_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// 6359: waiting this long and not seen in this time — the device is given up.
pub const GIVE_UP_AFTER_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// 6359 (5987i: was the web's copy): a peer is given up only after it waited
/// this long within this session — a page that just started first hears it.
pub const GIVE_UP_SESSION_GRACE_MS: f64 = 10.0 * 60.0 * 1000.0;
/// The server's „this account was deleted".
pub const GONE: i64 = 410;

/// What the platform knows of one waiting peer.
pub struct Facts<'a> {
    pub peer: &'a str,
    /// `getDeviceLastSeen` — the last time this device saw the peer, as the
    /// platform's `Date.parse` read it (ms).
    pub seen: Option<f64>,
    /// Already marked „Konto gelöscht".
    pub deleted: bool,
    /// Already asked in this session.
    pub asked: bool,
    /// 7387: waiting since then already (ms) — where a clock that starts now begins.
    pub waited: Option<f64>,
}

/// One waiting peer: its rooms, and (7387) since when a closed house's notice waits, when nothing else does.
pub type Waiting = (String, Vec<String>, Option<f64>);

/// What a plan or a check does to the stored ledger: `None` leaves it,
/// `Some(None)` removes it (empty), `Some(Some(text))` writes the text.
pub type Write = Option<Option<String>>;

pub struct Plan {
    /// The ledger as it stands now (JSON text), to hand to [`checked`].
    pub ledger: String,
    pub write: Write,
    /// The peers to ask, in waiting order.
    pub ask: Vec<String>,
    /// 6359: the peers given up — their waiting orders leave, in waiting order.
    pub give_up: Vec<String>,
}

pub struct Checked {
    pub ledger: String,
    pub write: Write,
    /// The account is gone: mark it, end the trying of its rooms.
    pub gone: bool,
}

type Members = Vec<(String, Json)>;

/// `getPeerIdFromRoomId(room, me)` → the waiting peers with their rooms.
pub fn waiting(rooms: &[String], me: &str) -> Vec<(String, Vec<String>)> {
    let mut peers: Vec<(String, Vec<String>)> = Vec::new();
    for room in rooms {
        if me.is_empty() || !room.contains(':') {
            continue;
        }
        let Some(peer) = room.split(':').find(|p| *p != me) else { continue };
        if peer.is_empty() || !is_device_id(peer) {
            continue;
        }
        match peers.iter_mut().find(|(p, _)| p == peer) {
            Some((_, list)) => {
                if !list.contains(room) {
                    list.push(room.clone());
                }
            }
            None => peers.push((peer.to_string(), vec![room.clone()])),
        }
    }
    peers
}

/// 7387: the devices a closed house's notice waits for, beside the rooms' peers.
pub fn join_closings(rooms: Vec<(String, Vec<String>)>, closings: &[(String, Option<f64>)]) -> Vec<Waiting> {
    let mut out: Vec<Waiting> = rooms.into_iter().map(|(p, r)| (p, r, None)).collect();
    let mut known: std::collections::HashSet<String> = out.iter().map(|w| w.0.clone()).collect();
    for (peer, since) in closings {
        if !peer.is_empty() && known.insert(peer.clone()) {
            out.push((peer.clone(), vec![], *since));
        }
    }
    out
}

/// 7387: `peer` answered — it is there. Its clock and a given-up mark go.
pub fn answered(ledger: Option<&str>, peer: &str) -> Write {
    let mut m = load(ledger);
    let before = m.len();
    m.retain(|(k, _)| k != peer);
    (m.len() != before).then(|| store(&m).1)
}

fn load(text: Option<&str>) -> Members {
    match text.and_then(js::parse) {
        Some(Json::Obj(m)) => m,
        _ => vec![],
    }
}

fn store(m: &Members) -> (String, Option<String>) {
    let text = js::stringify(&Json::Obj(m.clone()));
    let write = if m.is_empty() { None } else { Some(text.clone()) };
    (text, write)
}

/// JavaScript's truthiness of a stored value.
fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Num(n) => *n != 0.0 && !n.is_nan(),
        Json::Str(s) => !s.is_empty(),
        Json::Arr(_) | Json::Obj(_) => true,
    }
}

fn get<'a>(m: &'a Members, k: &str) -> Option<&'a Json> {
    m.iter().find(|(x, _)| x == k).map(|(_, v)| v)
}

fn put(m: &mut Members, k: &str, v: Json) {
    match m.iter_mut().find(|(x, _)| x == k) {
        Some(slot) => slot.1 = v,
        None => m.push((k.to_string(), v)),
    }
}

fn num_of(entry: Option<&Json>, k: &str) -> Option<f64> {
    match entry {
        Some(Json::Obj(e)) => get(e, k).and_then(Json::num),
        _ => None,
    }
}

/// Made true and asked: see the module text. `peers` in waiting order.
pub fn plan(ledger: Option<&str>, peers: &[Facts], now: f64) -> Plan {
    let mut m = load(ledger);
    let mut dirty = false;
    let before = m.len();
    // 6359: a given-up peer that waits no more keeps only its mark.
    let mut kept: Members = Vec::with_capacity(m.len());
    for (k, v) in m {
        if peers.iter().any(|f| f.peer == k) {
            kept.push((k, v));
            continue;
        }
        let Some(gave) = num_of(Some(&v), "gaveUp") else { continue };
        let only: Members = vec![("gaveUp".into(), Json::Num(gave))];
        if !matches!(&v, Json::Obj(e) if e.len() == 1) {
            dirty = true;
        }
        kept.push((k, Json::Obj(only)));
    }
    m = kept;
    if m.len() != before {
        dirty = true;
    }
    for f in peers {
        // 6359: seen after it was given up — the mark goes, the clock starts afresh.
        let gave = num_of(get(&m, f.peer), "gaveUp");
        if let (Some(g), Some(t)) = (gave, f.seen) {
            if t > g {
                put(&mut m, f.peer, Json::Obj(vec![("since".into(), Json::Num(now))]));
                dirty = true;
                continue;
            }
        }
        let entry = get(&m, f.peer);
        let since = num_of(entry, "since");
        if since.is_some_and(|s| s <= now) {
            continue;
        }
        let start = f.waited.filter(|w| *w <= now).unwrap_or(now);
        let mut fresh: Members = vec![("since".into(), Json::Num(start))];
        if let Some(Json::Obj(e)) = entry {
            if let Some(c) = get(e, "checkedAt").filter(|c| truthy(c)) {
                fresh.push(("checkedAt".into(), c.clone()));
            }
            if let Some(g) = get(e, "gaveUp").filter(|g| g.num().is_some()) {
                fresh.push(("gaveUp".into(), g.clone()));
            }
        }
        put(&mut m, f.peer, Json::Obj(fresh));
        dirty = true;
    }
    let mut give_up: Vec<String> = vec![];
    for f in peers {
        if give_up.iter().any(|p| p == f.peer) {
            continue;
        }
        let entry = get(&m, f.peer);
        if num_of(entry, "gaveUp").is_some() {
            give_up.push(f.peer.to_string());
            continue;
        }
        let Some(since) = num_of(entry, "since") else { continue };
        if now - since < GIVE_UP_AFTER_MS {
            continue;
        }
        if f.seen.is_some_and(|t| t <= now && now - t < GIVE_UP_AFTER_MS) {
            continue;
        }
        if let Some((_, Json::Obj(e))) = m.iter_mut().find(|(k, _)| k == f.peer) {
            put(e, "gaveUp", Json::Num(now));
        }
        dirty = true;
        give_up.push(f.peer.to_string());
    }
    let mut ask = vec![];
    for f in peers {
        let entry = get(&m, f.peer);
        let Some(since) = num_of(entry, "since") else { continue };
        if now - since < STALL_AFTER_MS || f.deleted {
            continue;
        }
        if num_of(entry, "checkedAt").is_some_and(|c| c <= now && now - c < RECHECK_AFTER_MS) {
            continue;
        }
        if f.seen.is_some_and(|t| t <= now && now - t < STALL_AFTER_MS) {
            continue;
        }
        if f.asked {
            continue;
        }
        ask.push(f.peer.to_string());
    }
    let (text, write) = store(&m);
    Plan { ledger: text, write: dirty.then_some(write), ask, give_up }
}

/// The server answered `status` (`None`: no answer) for `peer` at `at`.
pub fn checked(ledger: &str, peer: &str, at: f64, status: Option<i64>) -> Checked {
    let mut m = load(Some(ledger));
    let Some(status) = status else {
        let (text, _) = store(&m);
        return Checked { ledger: text, write: None, gone: false };
    };
    if let Some((_, Json::Obj(e))) = m.iter_mut().find(|(k, _)| k == peer) {
        put(e, "checkedAt", Json::Num(at));
    }
    let (text, write) = store(&m);
    Checked { ledger: text, write: Some(write), gone: status == GONE }
}
