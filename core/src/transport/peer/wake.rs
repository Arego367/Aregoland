//! The wake series of the native line (card 0 App Module.md 0.135, „The
//! wake"; cover 6147, part 6147bq) — the web's `wakeTarget` with its series
//! (`push-wakeup.ts`: the 20 s rhythm 448s, the easing after the first five
//! minutes 1924/1924i, the catch-up of a held occasion 3495cd/3522am/5523ad,
//! the 429 retry, `clearMessageWakeupThrottle`) and the blinded chat tags
//! (`wake-chat-tag.ts`, `callRoomTag`), sans-IO, for every native app. The
//! signed `POST /push/wakeup` is the core's server line (route
//! `push-wakeup`); the platform sends and answers [`WakeBook::answered`].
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
//!
//! Not here: the house kinds' per-minute budget (`space`, houses are not on
//! the native line yet) and the wake over the line when the key will not sign.

use std::collections::HashMap;

use crate::crypto;

/// 448s: one wake-up per target in this rhythm.
pub const THROTTLE_MS: f64 = 20_000.0;
/// 1924: the first five minutes knock flat.
pub const FIRST_WINDOW_MS: f64 = 5.0 * 60_000.0;
pub const FIRST_PAUSE_MS: f64 = 60_000.0;
pub const PAUSE_GROWTH: f64 = 2.0;
pub const MAX_PAUSE_MS: f64 = 5.0 * 60_000.0;
/// A 429 knocks again after this.
pub const RATE_LIMIT_RETRY_MS: f64 = 60_000.0;
/// 3495cd: at most this many chats are named; more make the wake-up untagged.
pub const MAX_WAKE_CHATS: usize = 4;
const NONCE_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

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

/// `callRoomTag(nonce, "chat\0" + key)`: SHA-256, the first 16 bytes, base64url.
pub fn chat_tag(nonce: &str, key: &str) -> String {
    let d = crypto::sha256(&[nonce.as_bytes(), b"\0chat\0", key.as_bytes()]);
    crypto::b64url(&d[..TAG_BYTES])
}

/// `wakeChatFields`: a fresh nonce and the sorted tags, or none.
fn chat_fields(chats: &Chats) -> Option<(String, Vec<String>)> {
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
    catch_up_at: Option<f64>,
    /// 6469: [`WakeBook::flush`] handed the held catch-up out — it skips the pause.
    flushed: bool,
    prev: Option<Prev>,
}

impl Series {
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
        if !keep_file {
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

/// The series of every target.
#[derive(Debug, Default)]
pub struct WakeBook {
    series: HashMap<String, Series>,
}

impl WakeBook {
    pub fn new() -> WakeBook {
        WakeBook::default()
    }

    /// `wakeTarget`: may a wake-up of [kind] (naming [chats]) go to [target] now?
    pub fn ask(&mut self, target: &str, kind: &str, chats: Chats, catch_up: bool, now: f64) -> WakeDo {
        let s = self.series.entry(target.to_string()).or_insert_with(|| Series { first_at: now, ..Default::default() });
        let chats = if chat_kind(kind) { chats } else { None };
        // 6469: a flushed catch-up and an uncovered chat wake skip the pause.
        let skip_pause = (catch_up && s.flushed) || (chat_kind(kind) && !s.chat_covered(kind, &chats, now));
        if kind != "deliver" && !skip_pause {
            let until = s.paused_until(now);
            if now < until {
                if !catch_up {
                    s.held += 1;
                }
                s.hold(kind, &chats);
                s.catch_up_at = Some(until.max(s.last_any_at + THROTTLE_MS));
                return WakeDo::Held { why: "paused".into() };
            }
        }
        if let Some((until, keep)) = s.rhythm_hold(kind, &chats, now, catch_up && s.flushed) {
            if catch_up || keep {
                s.hold(kind, &chats);
                s.catch_up_at = Some(until);
            }
            return WakeDo::Held { why: "throttled".into() };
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
        s.last_sent = Some((kind.to_string(), chats.clone()));
        s.last_any_at = now;
        if !silent_kind(kind) {
            s.last_sound_at = now;
        }
        s.sent += 1;
        s.flushed = false;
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
        }
        let (chat_nonce, chat_tags) = match chat_fields(&chats) {
            Some((n, t)) => (Some(n), t),
            None => (None, Vec::new()),
        };
        WakeDo::Send { kind: kind.to_string(), chat_nonce, chat_tags }
    }

    /// The server's answer to a sent wake-up (`None`: no answer). A refusal
    /// takes the send back (`unsend`); a 429 knocks again in a minute.
    pub fn answered(&mut self, target: &str, kind: &str, chats: Chats, status: Option<u16>, now: f64) {
        let ok = status.is_some_and(|s| (200..300).contains(&s));
        if ok {
            return;
        }
        let Some(s) = self.series.get_mut(target) else { return };
        // 6469: a text may go out while a silent knock's answer is still open —
        // the older one's refusal does not take back what the newer recorded.
        let of_newest = s.last_sent.as_ref().is_some_and(|(k, c)| k == kind && (!chat_kind(kind) || *c == chats));
        if status == Some(429) {
            if kind != "deliver" {
                s.sent = s.sent.saturating_sub(1);
                // 6469: a refused call posted no notice — it covers no later occasion.
                if let Some(p) = s.prev.as_ref().filter(|_| of_newest) {
                    s.last_chats = p.last_chats.clone();
                    s.last_chat_kind = p.last_chat_kind.clone();
                    s.last_chat_at = p.last_chat_at;
                }
                s.hold(kind, &if chat_kind(kind) { chats } else { None });
                s.catch_up_at = Some(now + RATE_LIMIT_RETRY_MS);
            }
            return;
        }
        if !of_newest {
            s.sent = s.sent.saturating_sub(1);
            return;
        }
        let Some(p) = s.prev.take() else { return };
        s.last_at = p.last_at;
        s.last_any_at = p.last_any_at;
        s.paused = p.paused;
        s.sent = s.sent.saturating_sub(1);
        s.last_chats = p.last_chats;
        s.last_chat_kind = p.last_chat_kind;
        s.last_chat_at = p.last_chat_at;
        s.last_sound_at = p.last_sound_at;
        if p.held_kind.is_some() && kind != "deliver" {
            s.held_kind = p.held_kind;
            s.held_chats = p.held_chats;
            s.catch_up_at = Some(s.paused_until(now).max(s.last_any_at + THROTTLE_MS));
        }
        if s.sent == 0 {
            self.series.remove(target);
        }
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
        for (target, s) in self.series.iter_mut() {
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
