//! The test mode's decisions (card 0.130): what a device can, which scenarios
//! it runs in a round and in what order, and the partner half's answer to a
//! partner's call announcement. Pure: the web (and later each native test
//! app) measures, keeps the times and drives the calls; it hands the facts in
//! and does what the answer says.

use std::cmp::Ordering;

use crate::jsv::jv::U16;

/// The order of the categories in a round.
/// 3964i: `family` last — its one scenario runs only on the tester's order.
pub const CATEGORIES: &[&str] = &["connection", "chat", "media", "calendar", "house", "calls", "location", "family"];

/// What a scenario can need. `partner` is no fact of the device but of the
/// test server: a second device holds a role (3476).
pub const CAPABILITIES: &[&str] = &["camera", "microphone", "location", "calls", "push", "notifications", "partner"];

/// A partner answered „busy“ that did not ask again for this long has given
/// up its place in the line (3594).
pub const WAITING_TTL_MS: f64 = 90_000.0;

// ── Capabilities (3461e) ───────────────────────────────────────────────────

/// What was measured on the device — counts and yes/no, nothing identifying.
#[derive(Debug, Clone, Copy, Default)]
pub struct DeviceProbe {
    pub video_inputs: f64,
    pub audio_inputs: f64,
    pub geolocation: bool,
    pub webrtc: bool,
    /// Can be woken while the app is closed (FCM, APNs, web push).
    pub wake_when_closed: bool,
    /// Can show a system notification.
    pub system_notifications: bool,
}

/// The capabilities from the probe's facts, in this order. A scenario names
/// what it needs; a device runs it only where it has all of it (plan 3461a
/// point 4: „the app detects itself what the device can“).
pub fn capabilities_from(p: &DeviceProbe) -> Vec<&'static str> {
    let mut caps = Vec::new();
    if p.video_inputs > 0.0 {
        caps.push("camera");
    }
    if p.audio_inputs > 0.0 {
        caps.push("microphone");
    }
    if p.geolocation {
        caps.push("location");
    }
    // A call needs the peer connection and something to speak into.
    if p.webrtc && p.audio_inputs > 0.0 {
        caps.push("calls");
    }
    if p.wake_when_closed {
        caps.push("push");
    }
    if p.system_notifications {
        caps.push("notifications");
    }
    caps
}

/// `partner` by the test server's role list, asked anew each round (3476). A
/// count of `None` means the list could not be fetched — then the partner
/// scenarios run anyway, so the fetch error shows red instead of hiding
/// behind „absent“. Only a count of exactly 0 takes it away. The set keeps
/// JavaScript's insertion order (a set made from `caps`, `partner` appended).
pub fn with_partner(caps: &[U16], partner_count: Option<f64>) -> Vec<U16> {
    let partner: U16 = "partner".encode_utf16().collect();
    let mut next: Vec<U16> = Vec::new();
    for c in caps {
        if !next.contains(c) {
            next.push(c.clone());
        }
    }
    if partner_count == Some(0.0) {
        next.retain(|c| *c != partner);
    } else if !next.contains(&partner) {
        next.push(partner);
    }
    next
}

// ── Which scenarios run (3461e, 3483, 3550) ───────────────────────────────

/// 6915: from this `every_ms` on, a landed change to a red scenario's section
/// ends its pause early (`runnable`). A shorter pause guards a pot the server
/// keeps per address and is over soon anyway, so it always counts.
pub const PAUSE_LIFT_FROM_MS: f64 = 24.0 * 3_600_000.0;

/// What the selection reads of a scenario.
#[derive(Debug, Clone, Default)]
pub struct Candidate {
    pub id: U16,
    pub category: U16,
    pub needs: Vec<U16>,
    pub sections: Vec<U16>,
    /// At most one run in this time on a device (3483) — for a scenario that
    /// spends a pot the server keeps per address, which all test devices
    /// behind one connection share. `None` (or 0): every round.
    pub every_ms: Option<f64>,
    /// Its last run here; `None`: never.
    pub last: Option<LastRun>,
}

fn rank(category: &[u16]) -> i64 {
    CATEGORIES.iter().position(|c| c.encode_utf16().eq(category.iter().copied())).map_or(-1, |i| i as i64)
}

fn truthy(n: Option<f64>) -> Option<f64> {
    n.filter(|n| *n != 0.0 && !n.is_nan())
}

/// The scenarios this device runs in one round, as indices into `list`: all
/// it has the capabilities for, minus those the plan switches off and those
/// whose `every_ms` has not passed since their last run here, in category
/// order (list order within a category; an unknown category goes first, as
/// the web's `indexOf` ranks it −1).
///
/// 6915: a daily pause (`PAUSE_LIFT_FROM_MS`) does not hold a scenario whose
/// last run here was red once a change to one of its sections lifts it
/// (`lift_of`: this page carries the change, the red run's code did not) — a
/// fix is proven on the next round, not a day later. A green one, and a red
/// one without a new change, keep the pause, so nothing loops.
pub fn runnable(list: &[Candidate], caps: &[U16], disabled: &[U16], touched: &[(U16, f64)], page_loaded_at: f64, now: f64) -> Vec<usize> {
    let due = |s: &Candidate| match truthy(s.every_ms) {
        None => true,
        Some(every) => match s.last {
            None => true,
            Some(l) => {
                now - l.at >= every
                    || (l.red && every >= PAUSE_LIFT_FROM_MS && lift_of(&s.sections, touched, s.last, page_loaded_at).is_some())
            }
        },
    };
    let mut rows: Vec<usize> = (0..list.len())
        .filter(|&i| {
            let s = &list[i];
            !disabled.contains(&s.id) && s.needs.iter().all(|n| caps.contains(n)) && due(s)
        })
        .collect();
    rows.sort_by(|&a, &b| rank(&list[a].category).cmp(&rank(&list[b].category)).then(a.cmp(&b)));
    rows
}

/// Does a touched card section (`6.73`, a whole card `6.*`) cover a
/// scenario's section? Exact, or below it — never a prefix of a number
/// (`6.7` does not cover `6.73`).
pub fn section_touched(touched: &[u16], section: &[u16]) -> bool {
    let dot = b'.' as u16;
    let under = |base: &[u16]| section.len() > base.len() && section.starts_with(base) && section[base.len()] == dot;
    if let Some(card) = touched.strip_suffix(&[dot, b'*' as u16][..]) {
        return section == card || under(card);
    }
    section == touched || under(touched)
}

/// When a scenario last ran here, when the code that ran it was loaded (3550),
/// and whether it came out red (6915).
#[derive(Debug, Clone, Copy)]
pub struct LastRun {
    pub at: f64,
    pub loaded_at: f64,
    pub red: bool,
}

/// 3550 (Aras): the round as a list that keeps turning. A scenario whose
/// card section a change touched since it last ran here jumps to the front —
/// the oldest such change first; once it ran it goes back down, and the next
/// change to the same section lifts it again. The rest follow, the longest
/// unrun first (never run before all of them, in list order).
///
/// `touched` is section → when the change reached dev (the server's
/// `/testgeraete/vorrang`), in the order the server's object gave them. A
/// change counts as run only by a run whose code was loaded after it reached
/// dev (`loaded_at`): a run on the old code in between proves nothing. One
/// that reached dev after this page loaded is not here yet
/// (`page_loaded_at`) — the reload for new code comes first.
///
/// `list[i]` is a scenario's sections and its last run; the answer is the
/// indices in round order.
pub fn order_round(list: &[(Vec<U16>, Option<LastRun>)], touched: &[(U16, f64)], page_loaded_at: f64) -> Vec<usize> {
    struct Row {
        i: usize,
        due: Option<f64>,
        at: f64,
    }
    let mut rows: Vec<Row> = list
        .iter()
        .enumerate()
        .map(|(i, (sections, last))| Row {
            i,
            due: lift_of(sections, touched, *last, page_loaded_at).map(|(_, at)| at),
            at: last.map_or(-1.0, |l| l.at),
        })
        .collect();
    // The web's comparator, a − b as a sign; NaN compares as equal there.
    let sign = |d: f64| if d > 0.0 { Ordering::Greater } else if d < 0.0 { Ordering::Less } else { Ordering::Equal };
    rows.sort_by(|a, b| match (a.due, b.due) {
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(x), Some(y)) if x != y => sign(x - y),
        _ => sign(a.at - b.at).then(a.i.cmp(&b.i)),
    });
    rows.into_iter().map(|r| r.i).collect()
}

/// The change that lifts a scenario to the front (`order_round`'s rule): the
/// oldest touched section of it that reached dev before this page loaded and
/// after the code of its last run here was loaded; `None` when none does.
/// The answer is the touched section as the server named it, and when.
pub fn lift_of(sections: &[U16], touched: &[(U16, f64)], last: Option<LastRun>, page_loaded_at: f64) -> Option<(U16, f64)> {
    let mut lift: Option<(U16, f64)> = None;
    for (t, at) in touched {
        if *at > page_loaded_at || last.is_some_and(|l| l.loaded_at >= *at) {
            continue;
        }
        if !sections.iter().any(|sec| section_touched(t, sec)) {
            continue;
        }
        if lift.as_ref().is_none_or(|(_, d)| *at < *d) {
            lift = Some((t.clone(), *at));
        }
    }
    lift
}

/// A scenario of the catalog as the queue reads it.
#[derive(Debug, Clone, Default)]
pub struct QueueRow {
    pub id: U16,
    pub category: U16,
    pub needs: Vec<U16>,
    pub sections: Vec<U16>,
    pub every_ms: Option<f64>,
    pub last: Option<LastRun>,
}

/// Where a scenario stands in the device's queue (3815).
#[derive(Debug, Clone, PartialEq)]
pub enum QueueState {
    /// Lifted to the front by a change to `section` at `at`.
    Front { section: U16, at: f64 },
    /// The turning rest.
    Row,
    /// Waiting for its `every_ms`, over at `due`.
    Pause { due: f64 },
    /// This device lacks these capabilities for it.
    Not { needs: Vec<U16> },
}

/// 3815 (Aras: „die Liste von Szenarien, die genau in der Reihenfolge gemacht
/// werden“) — the whole queue from now, for the KZ's tab „Testgeräte“: first
/// what `order_round` over `runnable` runs, in that order — lifted, then the
/// turning rest —, then the ones waiting for their `every_ms` (the soonest
/// first), then the ones this device lacks a capability for (catalog order).
/// The answer is `(index into catalog, state)`.
pub fn round_queue(catalog: &[QueueRow], caps: &[U16], touched: &[(U16, f64)], page_loaded_at: f64, now: f64) -> Vec<(usize, QueueState)> {
    let cands: Vec<Candidate> = catalog
        .iter()
        .map(|s| Candidate {
            id: s.id.clone(),
            category: s.category.clone(),
            needs: s.needs.clone(),
            sections: s.sections.clone(),
            every_ms: s.every_ms,
            last: s.last,
        })
        .collect();
    let ran = runnable(&cands, caps, &[], touched, page_loaded_at, now);
    let rows: Vec<(Vec<U16>, Option<LastRun>)> = ran.iter().map(|&i| (catalog[i].sections.clone(), catalog[i].last)).collect();
    let mut out: Vec<(usize, QueueState)> = order_round(&rows, touched, page_loaded_at)
        .into_iter()
        .map(|k| {
            let i = ran[k];
            let s = &catalog[i];
            match lift_of(&s.sections, touched, s.last, page_loaded_at) {
                Some((section, at)) => (i, QueueState::Front { section, at }),
                None => (i, QueueState::Row),
            }
        })
        .collect();
    let mut paused: Vec<(usize, f64)> = (0..catalog.len())
        .filter(|i| !ran.contains(i) && catalog[*i].needs.iter().all(|n| caps.contains(n)))
        .map(|i| (i, catalog[i].last.map_or(now, |l| l.at) + catalog[i].every_ms.unwrap_or(0.0)))
        .collect();
    // The web's `a.due - b.due`, a stable sort; NaN compares as equal there.
    paused.sort_by(|a, b| {
        let d = a.1 - b.1;
        if d > 0.0 { Ordering::Greater } else if d < 0.0 { Ordering::Less } else { Ordering::Equal }
    });
    out.extend(paused.into_iter().map(|(i, due)| (i, QueueState::Pause { due })));
    for (i, s) in catalog.iter().enumerate() {
        let missing: Vec<U16> = s.needs.iter().filter(|n| !caps.contains(n)).cloned().collect();
        if !missing.is_empty() {
            out.push((i, QueueState::Not { needs: missing }));
        }
    }
    out
}

// ── The partner half's answer to a call announcement (3483, 3489, 3594, 3595) ──

/// This device's own call scenario (3483): announcing (waiting for the
/// partner's yes), calling, or waiting for its own turn (3595).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OwnCall {
    Announcing,
    Calling,
    Waiting,
}

/// A partner answered „busy“ before: when it first asked and when last.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Waiting {
    pub since: f64,
    pub last: f64,
}

/// What `call_busy` weighs.
#[derive(Debug, Clone, Default)]
pub struct BusyFacts {
    pub own: Option<OwnCall>,
    pub target: Option<U16>,
    pub my_id: U16,
    /// The partner whose announcement is answered.
    pub from: U16,
    /// Calls other partners announced here: peer → until when.
    pub armed: Vec<(U16, f64)>,
    pub now: f64,
    /// 3489: the page is in the background (iOS holds `getUserMedia` there).
    pub hidden: bool,
    /// 3489: a partner's call taken here is still being talked or hung up.
    pub serving: bool,
    /// 3594: partners answered busy before, in the line's order.
    pub waiting: Vec<(U16, Waiting)>,
    /// 3595: since when this device waits for its own turn; `None` = now.
    pub own_since: Option<f64>,
    /// 3642ca: the test run is paused — a person (or a step file) drives the
    /// device. A partner's call taken now opens its chat over whatever they
    /// have open and, once hung up, leaves it to the start page: Alltag with
    /// its task sheet jumped home on the Galaxy (P103, 24.10).
    pub paused: bool,
}

/// Must the announcement of `from` be answered „busy“? Yes while the page is
/// in the background (3489), while the run is paused (3642ca), while a
/// partner's call taken here still runs (3489), while this device calls,
/// while another partner's call is due here, while a partner answered busy
/// before still waits its turn and came first (3594 — five roles share one
/// partner, and with each asking again at random times a caller could lose
/// every round), while this device itself waits its turn and came first
/// (3595 — every role calls the same first contact, so that contact, a caller
/// itself, never got its own call through), and while it waits for the
/// answer to its own announcement — except when that went to `from` itself:
/// both announced at once, then the lower device id calls first and the
/// other takes the call. Ids compare as JavaScript strings (UTF-16 units).
pub fn call_busy(o: &BusyFacts) -> bool {
    if o.hidden || o.paused || o.serving || o.own == Some(OwnCall::Calling) {
        return true;
    }
    if o.armed.iter().any(|(peer, until)| *peer != o.from && *until > o.now) {
        return true;
    }
    let mine = o.waiting.iter().find(|(peer, _)| *peer == o.from).map_or(o.now, |(_, w)| w.since);
    if o.waiting.iter().any(|(peer, w)| *peer != o.from && o.now - w.last <= WAITING_TTL_MS && w.since < mine) {
        return true;
    }
    if o.own == Some(OwnCall::Waiting) && o.target.as_ref() != Some(&o.from) {
        return o.own_since.unwrap_or(o.now) <= mine;
    }
    if o.own.is_none() {
        return false;
    }
    o.target.as_ref() != Some(&o.from) || o.my_id < o.from
}

/// 3594: `from` was answered busy at `now` — it keeps its place in the line.
/// Partners that did not ask again for `WAITING_TTL_MS` leave the line first;
/// a new one goes to its end, one already in it keeps its place and its
/// `since`.
pub fn note_waiting(line: &mut Vec<(U16, Waiting)>, from: &[u16], now: f64) {
    line.retain(|(_, w)| !(now - w.last > WAITING_TTL_MS));
    match line.iter_mut().find(|(peer, _)| peer.as_slice() == from) {
        Some((_, w)) => w.last = now,
        None => line.push((from.to_vec(), Waiting { since: now, last: now })),
    }
}

/// 3489: the device a call came from — the other half of its pair room
/// (`<idA>:<idB>`, sorted). The chat id is the contact's, which with a
/// contact of several devices need not be the device that announced the call.
pub fn caller_device(room_id: Option<&[u16]>, my_id: &[u16]) -> Option<U16> {
    let room = room_id.filter(|r| !r.is_empty() && r.contains(&(b':' as u16)))?;
    room.split(|&u| u == b':' as u16).find(|p| *p != my_id).map(<[u16]>::to_vec)
}

/// 3775: a call announcement older than this was given up by its caller — it
/// waits 60 s for the receipt, then asks again under a new nonce.
pub const ANNOUNCE_FRESH_MS: f64 = 90_000.0;

/// What the partner half does with a partner's call announcement (3775).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnnounceAction {
    Answer,
    /// The receipt „bereit“ went out before this page started; arm again.
    Rearm,
    /// Answered already, or its caller moved on.
    Skip,
}

/// 3775: a partner's call announcement `nonce`, sent at `at`, against the
/// texts this side sent in that chat (`mine`, trimmed). A restarted partner
/// half answered every announcement still in the chat's last 30 — a burst of
/// „besetzt“, or a „bereit“ that armed it for a call that never came.
pub fn announce_action(nonce: &[u16], at: Option<f64>, mine: &[U16], now: f64) -> AnnounceAction {
    let fresh = at.is_some_and(|at| now - at <= ANNOUNCE_FRESH_MS);
    let has = |t: U16| mine.contains(&t);
    if has(super::text::receipt_text(nonce)) {
        return if fresh { AnnounceAction::Rearm } else { AnnounceAction::Skip };
    }
    if has(super::text::receipt_text(&super::text::busy_nonce(nonce))) || !fresh {
        return AnnounceAction::Skip;
    }
    AnnounceAction::Answer
}
