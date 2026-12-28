//! The wake series of a sender (card 0 App Module.md 0.134.8 „The wake
//! rhythm" and 0.135 „The wake"; covers 6147, 3998): when a wake-up to a
//! target goes out, waits or is covered — the 20 s rhythm (448s), the easing
//! after the first five minutes (1924/1924i), the catch-up of a held occasion
//! (3495cd/3522am/5523ad), the retry after a 429 (3630d), the house's minute
//! budget (880), the blinded chat tags (3495cd), the silent wake of the own
//! devices (3358/3471) and the second try of a call push. Sans-IO, one for
//! every platform: the native apps over `ffi_peer::PeerWake`, the web over
//! card 0's part `delivery` (`ws…`). The platform signs, sends, holds the
//! timers and says how the server answered.
//!
//! 6469: a chat wake its series' last chat notice does not cover (another
//! kind, another chat, or that notice older than the longest pause) never
//! waits out a pause — it knocks in the 20 s rhythm. And [`WakeBook::flush`]
//! hands every held catch-up back to go at once, for an app about to be
//! stopped (Android freezes a stopped app; its timer would never fire).
//!
//! One series per target device, in memory only — a restart begins at the
//! front again (the safe direction). It ends at the first sign of life
//! ([`WakeBook::alive`]: the line to the target stands).

use std::collections::{HashMap, HashSet};

use crate::crypto;
use crate::transport::delivery::tap::chat_tag;

/// 448s: one wake-up per target in this rhythm (the server takes five a minute
/// from one sender to one target). It was 60 s: a phone woken briefly that slept
/// again before the line stood then got no wake-up for the next messages.
pub const THROTTLE_MS: f64 = 20_000.0;
/// 1924: the first five minutes knock flat, for that same phone. After them each
/// wake-up begins a pause (1, 2, 4, then 5 min), counted from the last one sent;
/// an occasion inside a pause knocks once at its end, so nothing waits longer
/// than 5 min (1924i: pauses up to 60 min cost waiting and saved little). It
/// saves traffic to a target that does not wake; it is no protection.
pub const FIRST_WINDOW_MS: f64 = 5.0 * 60_000.0;
pub const FIRST_PAUSE_MS: f64 = 60_000.0;
pub const PAUSE_GROWTH: f64 = 2.0;
pub const MAX_PAUSE_MS: f64 = 5.0 * 60_000.0;
/// A 429 knocks again after this.
pub const RATE_LIMIT_RETRY_MS: f64 = 60_000.0;
/// 3495cd: at most this many chats are named; more make the wake-up untagged.
pub const MAX_WAKE_CHATS: usize = 4;
const NONCE_BYTES: usize = 12;
/// 880: of the server's five wake-ups a minute and sender a house takes at most these.
pub const SPACE_BUDGET: usize = 2;
const SPACE_WINDOW_MS: f64 = 60_000.0;

/// The chats a wake-up names: `None` = untagged (it always shows its notice).
pub type Chats = Option<Vec<String>>;

fn chat_kind(kind: &str) -> bool {
    kind == "message" || kind == "file"
}

/// 6469 `SILENT_WAKE_KINDS`: never a notice, a server pot of their own.
fn silent_kind(kind: &str) -> bool {
    kind == "revoke" || kind == "deliver"
}

/// `wakePause(n)`.
pub fn pause(n: u32) -> f64 {
    (FIRST_PAUSE_MS * PAUSE_GROWTH.powi(n.saturating_sub(1) as i32)).min(MAX_PAUSE_MS)
}

/// `mergeWakeChats` (`None` outer = not set).
fn merge(a: Option<Chats>, b: Chats) -> Chats {
    let Some(a) = a else { return b };
    match (a, b) {
        (None, _) | (_, None) => None,
        (Some(mut a), Some(b)) => {
            for c in b {
                if !a.contains(&c) {
                    a.push(c);
                }
            }
            if a.len() > MAX_WAKE_CHATS { None } else { Some(a) }
        }
    }
}

/// `wakeChatsCovered`.
fn covered(sent: &Option<Chats>, chats: &Chats) -> bool {
    match (sent, chats) {
        (None, _) => false,
        (Some(None), _) => true,
        (Some(Some(_)), None) => false,
        (Some(Some(s)), Some(c)) => c.iter().all(|x| s.contains(x)),
    }
}

/// `wakeChatFields`: a fresh nonce and the sorted tags, or none.
pub fn chat_fields(chats: &Chats) -> Option<(String, Vec<String>)> {
    let c = chats.as_ref()?;
    if c.is_empty() || c.len() > MAX_WAKE_CHATS {
        return None;
    }
    let nonce = crypto::b64url(&crypto::random::<NONCE_BYTES>().ok()?);
    let mut tags: Vec<String> = c.iter().map(|k| chat_tag(&nonce, k)).collect();
    tags.sort();
    Some((nonce, tags))
}

#[derive(Debug, Clone, Default)]
struct Prev {
    last_at: f64,
    last_any_at: f64,
    paused: u32,
    held_kind: Option<String>,
    held_chats: Option<Chats>,
    last_chats: Option<Chats>,
    last_chat_kind: Option<String>,
    last_chat_at: f64,
    last_sound_at: f64,
}

#[derive(Debug, Clone, Default)]
struct Series {
    first_at: f64,
    last_at: f64,
    last_any_at: f64,
    paused: u32,
    sent: u32,
    held: u32,
    held_kind: Option<String>,
    /// `None` = not set (`undefined`).
    held_chats: Option<Chats>,
    last_chats: Option<Chats>,
    last_chat_kind: Option<String>,
    /// 6469: when that last message/file wake-up went out.
    last_chat_at: f64,
    /// 6469: when the last wake-up that can show a notice went out.
    last_sound_at: f64,
    /// 6469: the newest send — a refusal takes back only that one's state.
    last_sent: Option<(String, Chats)>,
    /// The numbers of this series' first and newest send.
    first_no: Option<u64>,
    last_no: u64,
    catch_up_at: Option<f64>,
    /// 6469: [`WakeBook::flush`] handed the held catch-up out — it skips the pause.
    flushed: bool,
    prev: Option<Prev>,
}

/// Where a series stands, for the diagnosis: counts and times only.
#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub sent: u32,
    pub held: u32,
    pub since_first_ms: f64,
    /// 0 in the first five minutes, else the running or last pause's number.
    pub pause_no: u32,
    pub in_pause: bool,
}

/// What of a series a made-up one needs (the scenario `connection.held-wake-hidden`).
#[derive(Debug, Clone, Default)]
pub struct MadeUp {
    pub first_at: f64,
    pub last_at: f64,
    pub last_any_at: f64,
    pub last_sound_at: f64,
    pub paused: u32,
    pub last_chats: Option<Chats>,
    pub last_chat_kind: Option<String>,
    pub last_chat_at: f64,
}

impl MadeUp {
    fn series(self) -> Series {
        Series {
            first_at: self.first_at,
            last_at: self.last_at,
            last_any_at: self.last_any_at,
            last_sound_at: self.last_sound_at,
            paused: self.paused,
            last_chats: self.last_chats,
            last_chat_kind: self.last_chat_kind,
            last_chat_at: self.last_chat_at,
            ..Default::default()
        }
    }

    /// Until when the pause holds the occasion (0 = not at all).
    pub fn pause_hold(self, kind: &str, chats: &Chats, now: f64, flushed: bool) -> f64 {
        self.series().pause_hold(kind, &named(kind, chats.clone()), now, flushed).unwrap_or(0.0)
    }

    /// Until when the 20 s rhythm holds it (0 = not at all), and whether it knocks then.
    pub fn rhythm_hold(self, kind: &str, chats: &Chats, now: f64, leaving: bool) -> (f64, bool) {
        self.series().rhythm_hold(kind, &named(kind, chats.clone()), now, leaving).unwrap_or((0.0, false))
    }
}

/// 3495cd: only a message or a file names its chat.
fn named(kind: &str, chats: Chats) -> Chats {
    if chat_kind(kind) { chats } else { None }
}

impl Series {
    fn snapshot(&self, now: f64) -> Snapshot {
        let in_pause = now < self.paused_until(now);
        let pause_no = if now - self.first_at < FIRST_WINDOW_MS { 0 } else { self.paused + u32::from(in_pause) };
        Snapshot { sent: self.sent, held: self.held, since_first_ms: now - self.first_at, pause_no, in_pause }
    }

    /// 6469: until when the pause holds the occasion back; a flushed catch-up,
    /// `deliver` and a chat wake the last notice does not cover never wait.
    fn pause_hold(&self, kind: &str, chats: &Chats, now: f64, flushed: bool) -> Option<f64> {
        if kind == "deliver" || flushed || (chat_kind(kind) && !self.chat_covered(kind, chats, now)) {
            return None;
        }
        let until = self.paused_until(now);
        (now < until).then_some(until)
    }

    fn paused_until(&self, now: f64) -> f64 {
        if now - self.first_at < FIRST_WINDOW_MS { 0.0 } else { self.last_at + pause(self.paused + 1) }
    }

    /// 6469 `chatNoticeCovers`: the last chat notice stands for this occasion —
    /// same kind, its chats, and not older than the longest pause.
    fn chat_covered(&self, kind: &str, chats: &Chats, now: f64) -> bool {
        self.last_chat_kind.as_deref() == Some(kind)
            && covered(&self.last_chats, chats)
            && now - self.last_chat_at < MAX_PAUSE_MS
    }

    /// 6469 `wakeRhythmHold`: until when the 20 s rhythm holds the occasion
    /// back, and whether it knocks then; `None` = now. A chat occasion is
    /// covered only by a chat wake-up inside the rhythm, never by an older one
    /// behind a silent knock, and does not wait for a silent knock.
    fn rhythm_hold(&self, kind: &str, chats: &Chats, now: f64, leaving: bool) -> Option<(f64, bool)> {
        let chat = chat_kind(kind);
        if chat && self.chat_covered(kind, chats, now) && now - self.last_chat_at < THROTTLE_MS {
            return Some((self.last_chat_at + THROTTLE_MS, false));
        }
        if leaving {
            return None;
        }
        let until = (if chat { self.last_sound_at } else { self.last_any_at }) + THROTTLE_MS;
        (now < until).then_some((until, kind != "deliver"))
    }

    /// `holdKind`.
    fn hold(&mut self, kind: &str, chats: &Chats) {
        if kind == "deliver" {
            return;
        }
        let keep_file = self.held_kind.as_deref() == Some("file") && kind == "message";
        // 1924i: a house occasion names the catch-up only when nothing else waits.
        if !keep_file && (kind != "space" || self.held_kind.is_none()) {
            self.held_kind = Some(kind.to_string());
        }
        if chat_kind(kind) {
            self.held_chats = Some(merge(self.held_chats.take(), chats.clone()));
        }
    }
}

/// What a wake-up asked for does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WakeDo {
    /// Send it now: the signed request's `kind` and, for a chat, the blinded tags.
    Send { kind: String, chat_nonce: Option<String>, chat_tags: Vec<String> },
    /// Not now (`paused` or `throttled`); a held occasion knocks later as the catch-up.
    Held { why: String },
}

/// A catch-up that is due: ask it again with `catch_up`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatchUp {
    pub target: String,
    pub kind: String,
    pub chats: Chats,
}

/// What the platform's timer for the target's catch-up does now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Timer {
    Keep,
    Clear,
    /// Ring at this time and hand the catch-up out ([`WakeBook::take`]).
    At(f64),
}

/// The answer to [`WakeBook::ask_as`].
#[derive(Debug, Clone, PartialEq)]
pub struct Asked {
    pub what: WakeDo,
    /// The send's number, to be named with its answer; 0 when nothing goes out.
    pub no: u64,
    pub timer: Timer,
}

/// The series of every target.
#[derive(Debug, Default)]
pub struct WakeBook {
    series: HashMap<String, Series>,
    next_no: u64,
    /// 880: the house wake-ups of the running minute, by send number.
    space: Vec<(u64, f64)>,
}

impl WakeBook {
    pub fn new() -> WakeBook {
        WakeBook::default()
    }

    /// 880: how many house wake-ups the running minute still carries.
    pub fn space_free(&self, now: f64) -> usize {
        SPACE_BUDGET.saturating_sub(self.space.iter().filter(|(_, at)| now - at < SPACE_WINDOW_MS).count())
    }

    pub fn snapshot(&self, target: &str, now: f64) -> Option<Snapshot> {
        self.series.get(target).map(|s| s.snapshot(now))
    }

    /// 2076v: when the series lets the next knock at the target through.
    pub fn next_for(&self, target: &str, now: f64) -> f64 {
        self.series.get(target).map_or(now, |s| now.max(s.paused_until(now)).max(s.last_any_at + THROTTLE_MS))
    }

    /// [`WakeBook::ask_as`] for an app whose timers run.
    pub fn ask(&mut self, target: &str, kind: &str, chats: Chats, catch_up: bool, now: f64) -> WakeDo {
        self.ask_as(target, kind, chats, catch_up, false, now).what
    }

    /// May a wake-up of [kind] (naming [chats]) go to [target] now? `hidden`:
    /// the app is out of sight, a chat occasion cannot trust a timer (6469).
    pub fn ask_as(&mut self, target: &str, kind: &str, chats: Chats, catch_up: bool, hidden: bool, now: f64) -> Asked {
        // Before the target's rhythm: a call the budget turns away takes no 20 s from the target.
        if kind == "space" {
            self.space.retain(|(_, at)| now - at < SPACE_WINDOW_MS);
            if self.space.len() >= SPACE_BUDGET {
                return Asked { what: WakeDo::Held { why: "houseBudget".into() }, no: 0, timer: Timer::Keep };
            }
        }
        let s = self.series.entry(target.to_string()).or_insert_with(|| Series { first_at: now, ..Default::default() });
        let chats = named(kind, chats);
        let flushed = catch_up && s.flushed;
        if let Some(until) = s.pause_hold(kind, &chats, now, flushed) {
            if !catch_up {
                s.held += 1;
            }
            s.hold(kind, &chats);
            s.flushed = false;
            let at = until.max(s.last_any_at + THROTTLE_MS);
            s.catch_up_at = Some(at);
            return Asked { what: WakeDo::Held { why: "paused".into() }, no: 0, timer: Timer::At(at) };
        }
        if let Some((until, keep)) = s.rhythm_hold(kind, &chats, now, flushed || (hidden && chat_kind(kind))) {
            let mut timer = Timer::Keep;
            if catch_up || keep {
                s.hold(kind, &chats);
                s.flushed = flushed;
                s.catch_up_at = Some(until);
                timer = Timer::At(until);
            }
            return Asked { what: WakeDo::Held { why: "throttled".into() }, no: 0, timer };
        }
        s.prev = Some(Prev {
            last_at: s.last_at,
            last_any_at: s.last_any_at,
            paused: s.paused,
            held_kind: s.held_kind.clone(),
            held_chats: s.held_chats.clone(),
            last_chats: s.last_chats.clone(),
            last_chat_kind: s.last_chat_kind.clone(),
            last_chat_at: s.last_chat_at,
            last_sound_at: s.last_sound_at,
        });
        self.next_no += 1;
        let no = self.next_no;
        s.first_no.get_or_insert(no);
        s.last_no = no;
        s.last_sent = Some((kind.to_string(), chats.clone()));
        s.last_any_at = now;
        if !silent_kind(kind) {
            s.last_sound_at = now;
        }
        s.sent += 1;
        s.flushed = false;
        let mut timer = Timer::Keep;
        if kind != "deliver" {
            if now - s.first_at >= FIRST_WINDOW_MS {
                s.paused += 1;
            }
            s.last_at = now;
            s.held_kind = None;
            s.held_chats = None;
            if chat_kind(kind) {
                s.last_chats = Some(chats.clone());
                s.last_chat_kind = Some(kind.to_string());
                s.last_chat_at = now;
            }
            s.catch_up_at = None;
            timer = Timer::Clear;
        }
        if kind == "space" {
            self.space.push((no, now));
        }
        let (chat_nonce, chat_tags) = match chat_fields(&chats) {
            Some((n, t)) => (Some(n), t),
            None => (None, Vec::new()),
        };
        Asked { what: WakeDo::Send { kind: kind.to_string(), chat_nonce, chat_tags }, no, timer }
    }

    /// The server's answer to a sent wake-up (`status` `None`: no answer). A
    /// refusal takes the send back; a 429 knocks again in a minute. `no`: the
    /// send's number, when the platform keeps it — else its kind and chats name it.
    pub fn answered(&mut self, target: &str, kind: &str, chats: Chats, no: Option<u64>, status: Option<u16>, now: f64) -> Timer {
        if status.is_some_and(|s| (200..300).contains(&s)) {
            return Timer::Keep;
        }
        if status != Some(429) {
            // 880: what the server did not take does not count against the minute.
            self.space.retain(|(n, _)| Some(*n) != no);
        }
        let Some(s) = self.series.get_mut(target) else { return Timer::Keep };
        // The answer of a series that ended meanwhile says nothing about this one.
        if no.is_some_and(|n| s.first_no.is_none_or(|f| n < f)) {
            return Timer::Keep;
        }
        // 6469: a text may go out while a silent knock's answer is still open —
        // the older one's refusal does not take back what the newer recorded.
        let of_newest = match no {
            Some(n) => s.last_no == n,
            None => s.last_sent.as_ref().is_some_and(|(k, c)| k == kind && (!chat_kind(kind) || *c == chats)),
        };
        if status == Some(429) {
            // A house wake-up is not asked again: its minute really was full.
            if kind == "deliver" || kind == "space" {
                return Timer::Keep;
            }
            s.sent = s.sent.saturating_sub(1);
            // 6469: a refused call posted no notice — it covers no later occasion.
            if let Some(p) = s.prev.as_ref().filter(|_| of_newest) {
                s.last_chats = p.last_chats.clone();
                s.last_chat_kind = p.last_chat_kind.clone();
                s.last_chat_at = p.last_chat_at;
            }
            s.hold(kind, &named(kind, chats));
            s.flushed = false;
            s.catch_up_at = Some(now + RATE_LIMIT_RETRY_MS);
            return Timer::At(now + RATE_LIMIT_RETRY_MS);
        }
        if !of_newest {
            s.sent = s.sent.saturating_sub(1);
            return Timer::Keep;
        }
        let Some(p) = s.prev.take() else { return Timer::Keep };
        s.last_at = p.last_at;
        s.last_any_at = p.last_any_at;
        s.paused = p.paused;
        s.sent = s.sent.saturating_sub(1);
        s.last_chats = p.last_chats;
        s.last_chat_kind = p.last_chat_kind;
        s.last_chat_at = p.last_chat_at;
        s.last_sound_at = p.last_sound_at;
        let mut timer = Timer::Keep;
        if p.held_kind.is_some() && kind != "deliver" {
            s.held_kind = p.held_kind;
            s.held_chats = p.held_chats;
            let at = s.paused_until(now).max(s.last_any_at + THROTTLE_MS);
            s.catch_up_at = Some(at);
            timer = Timer::At(at);
        }
        if s.sent == 0 {
            self.series.remove(target);
            return Timer::Clear;
        }
        timer
    }

    /// The target's catch-up, its timer having rung: ask it again with `catch_up`.
    pub fn take(&mut self, target: &str) -> Option<CatchUp> {
        let s = self.series.get_mut(target)?;
        s.catch_up_at.take()?;
        let kind = s.held_kind.clone()?;
        Some(CatchUp { target: target.to_string(), kind, chats: s.held_chats.clone().unwrap_or(None) })
    }

    /// The catch-ups due at [now], each taken off its series.
    pub fn due(&mut self, now: f64) -> Vec<CatchUp> {
        let mut out = Vec::new();
        for (target, s) in self.series.iter_mut() {
            if s.catch_up_at.is_some_and(|at| at <= now) {
                s.catch_up_at = None;
                if let Some(kind) = s.held_kind.clone() {
                    out.push(CatchUp { target: target.clone(), kind, chats: s.held_chats.clone().unwrap_or(None) });
                }
            }
        }
        out
    }

    /// 6469: every held catch-up at once, each taken off its series and marked
    /// to skip the pause and the rhythm when asked again (`catch_up`). For an
    /// app about to be stopped: Android freezes it, and a catch-up left to a timer never fires.
    pub fn flush(&mut self) -> Vec<CatchUp> {
        let mut out = Vec::new();
        // The oldest series first: the server's minute may not carry them all.
        let mut all: Vec<_> = self.series.iter_mut().collect();
        all.sort_by(|(a, x), (b, y)| x.first_at.total_cmp(&y.first_at).then_with(|| a.cmp(b)));
        for (target, s) in all {
            if s.catch_up_at.take().is_some() {
                if let Some(kind) = s.held_kind.clone() {
                    s.flushed = true;
                    out.push(CatchUp { target: target.clone(), kind, chats: s.held_chats.clone().unwrap_or(None) });
                }
            }
        }
        out
    }

    /// When the next catch-up is due, if one waits.
    pub fn next_due(&self) -> Option<f64> {
        self.series.values().filter_map(|s| s.catch_up_at).reduce(f64::min)
    }

    /// `clearMessageWakeupThrottle`: a sign of life of [target] ends its
    /// series; with [wake_held] a catch-up that waited is handed back to go now.
    pub fn alive(&mut self, target: &str, wake_held: bool) -> Option<CatchUp> {
        let s = self.series.remove(target)?;
        if wake_held && s.catch_up_at.is_some() {
            return s.held_kind.map(|kind| CatchUp { target: target.to_string(), kind, chats: s.held_chats.unwrap_or(None) });
        }
        None
    }
}

/// The silent wake of the own devices (483g): one per device in this time.
const SYNC_THROTTLE_MS: f64 = 15_000.0;
/// 3358: a stamp older than this when the signature is back is taken anew.
const SYNC_SIGN_FRESH_MS: f64 = 30_000.0;

/// Which silent wake-ups to the own devices may go out. The „seen" wake
/// (3495j) has a slot of its own beside the sync wake.
#[derive(Debug, Default)]
pub struct SyncWakes {
    last: HashMap<(String, bool), f64>,
    open: HashSet<(String, bool)>,
    /// 3471: devices whose request ran out while the app was hidden — a frozen
    /// web view still holds it; none follows until one came back or the app shows.
    stalled: HashSet<String>,
}

impl SyncWakes {
    /// May one go out now? It then counts as open until [`SyncWakes::done`].
    pub fn begin(&mut self, target: &str, seen: bool, hidden: bool, now: f64) -> bool {
        let slot = (target.to_string(), seen);
        if self.last.get(&slot).is_some_and(|at| now - at < SYNC_THROTTLE_MS)
            || self.open.contains(&slot)
            || (hidden && self.stalled.contains(target))
        {
            return false;
        }
        self.stalled.remove(target);
        self.last.insert(slot.clone(), now);
        self.open.insert(slot);
        true
    }

    /// `answered`: any answer came back; `timed_out`: the request ran into its limit.
    pub fn done(&mut self, target: &str, seen: bool, answered: bool, timed_out: bool, hidden: bool) {
        if answered {
            self.stalled.clear();
        } else if timed_out && hidden {
            self.stalled.insert(target.to_string());
        }
        self.open.remove(&(target.to_string(), seen));
    }
}

/// Is a stamp signed at `stamped` still good to send?
pub fn sync_stamp_fresh(stamped: f64, now: f64) -> bool {
    now - stamped <= SYNC_SIGN_FRESH_MS
}

const CALL_PUSH_RETRIES: u32 = 1;
const CALL_PUSH_PAUSE_MS: f64 = 1_000.0;
const CALL_PUSH_MIN_LEFT_MS: f64 = 3_000.0;

/// A call push the network did not carry: the pause before the next try, or
/// `None` when it stays at that. `left_ms`: what is left of the push's time.
pub fn call_push_again(attempt: u32, left_ms: f64) -> Option<f64> {
    (attempt < CALL_PUSH_RETRIES && left_ms - CALL_PUSH_PAUSE_MS >= CALL_PUSH_MIN_LEFT_MS).then_some(CALL_PUSH_PAUSE_MS)
}
