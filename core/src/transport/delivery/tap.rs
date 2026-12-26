//! Where a tapped notification leads, page side (4454ay; card 0's part
//! `delivery`, card 0 0.134.8). TS counterparts: `src/app/lib/notification-tap.ts`
//! and `src/app/lib/notification-start.ts`.
//!
//! **The iron rule** stands as before: a target is resolved locally only — it
//! never travels in a push nor through the server. Everything here reads what
//! the platform hands in from this device's own store.
//!
//! * [`decode`] — a target from outside (a notification's data, a shell's
//!   intent extra as JSON text, a worker's message) cleaned: only the known
//!   screens, only non-empty text fields, a channel or wish only with its house,
//!   a date only as `YYYY-MM-DD`, the wake's chat tags only as base64url
//!   (a nonce and one to four tags, else the plain list), a Nest by its key
//!   (5561, the Wolke without one);
//! * [`for_space`], [`for_wish`], [`for_kreis`], [`for_chat`], [`for_nest`],
//!   [`for_cloud_folder`] — the exact
//!   targets a poster builds;
//! * [`Taps`] — the reservation a REAL tap leaves: redeemed once by the first
//!   fitting message within [`TAP_TTL_MS`] (a coarse „some message" tap within
//!   [`COARSE_TAP_TTL_MS`]), not by another chat's, cleared by a new target or
//!   by navigating; a coarse Kreis tap redeemed by the first news in the Kreis
//!   within [`TAP_TTL_MS`]. Each step names its diagnostic line ([`Probe`]);
//! * [`tap_verdict`] — a shell's tap by its running number: the settled one is a
//!   duplicate, an unreadable target is taken by nobody;
//! * [`target_chat`], [`fallback_screen`], [`screen_for`], [`start`] — the first
//!   screen and chat of a tapped target over this device's chat list: the named
//!   chat when it exists; for a coarse message tap the one chat its wake's tags
//!   name and nothing else (7100: the only unread chat may be another one, the
//!   reported message is often not here yet); without tags exactly one chat with
//!   unread messages from the last [`MESSAGE_TARGET_FRESH_MS`] that came with
//!   the notice (`at`, at most [`NOTICE_LEAD_MS`] before it) or, for a notice
//!   that does not say when it was posted, since `since`; else the list — the
//!   Kreis when every chat in question is a group.
//!
//! The buffer until the app listens, the events, the stored tap number and the
//! address's fragment are the platform's.

use super::json::{js, Json};
use crate::crypto;

/// A tap stays reserved this long — a cold start and the line's rebuilding.
pub const TAP_TTL_MS: f64 = 30_000.0;
/// 3495be: a coarse tap waits longer — the sender's app is woken to send again.
pub const COARSE_TAP_TTL_MS: f64 = 180_000.0;
/// How fresh a chat's last message must be for a coarse tap to mean it.
pub const MESSAGE_TARGET_FRESH_MS: f64 = 10.0 * 60_000.0;
/// So long before its notice a message may have arrived (over a line, while its wake-up was on the way).
pub const NOTICE_LEAD_MS: f64 = 15_000.0;

/// A wake's chat tag: 16 bytes of the hash.
const TAG_BYTES: usize = 16;

/// `wakeChatTag(nonce, key)` = `callRoomTag(nonce, "chat\0" + key)`: SHA-256, the
/// first 16 bytes, base64url.
pub fn chat_tag(nonce: &str, key: &str) -> String {
    let d = crypto::sha256(&[nonce.as_bytes(), b"\0chat\0", key.as_bytes()]);
    crypto::b64url(&d[..TAG_BYTES])
}

fn is_tag(s: &str) -> bool {
    (8..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// `typeof v === "string" && v` — a non-empty text.
fn text<'a>(t: &'a Json, key: &str) -> Option<&'a str> {
    t.field(key).and_then(Json::str).filter(|s| !s.is_empty())
}

fn obj(members: Vec<(&str, Json)>) -> Json {
    Json::Obj(members.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn screen(s: &str) -> Json {
    obj(vec![("screen", Json::Str(s.to_string()))])
}

fn with(mut t: Json, key: &str, value: Option<&str>) -> Json {
    if let (Json::Obj(o), Some(v)) = (&mut t, value) {
        o.push((key.to_string(), Json::Str(v.to_string())));
    }
    t
}

/// 7100: when the shell posted a coarse notice — only what came with it can be meant.
fn with_at(mut target: Json, raw: &Json) -> Json {
    if let (Json::Obj(o), Some(Json::Num(at))) = (&mut target, raw.field("at")) {
        if at.is_finite() && *at > 0.0 {
            o.push(("at".to_string(), Json::Num(*at)));
        }
    }
    target
}

/// `decodeNotificationTarget`: `raw` as the platform got it; `text` — whether it
/// came as a text (the intent extra), which is parsed once.
pub fn decode(raw: &Json, text_form: bool) -> Option<Json> {
    let parsed;
    let t = match raw {
        Json::Str(s) if text_form => {
            parsed = js::parse(s)?;
            &parsed
        }
        other => other,
    };
    if !matches!(t, Json::Obj(_) | Json::Arr(_)) {
        return None;
    }
    let s = t.field("screen").and_then(Json::str)?;
    Some(match s {
        "messages" => {
            let cn = text(t, "cn");
            // The shells write the tags as one text `t1.t2`, the service worker as a list.
            let tags: Vec<&str> = match t.field("ct") {
                Some(Json::Arr(a)) => a.iter().filter_map(Json::str).filter(|x| is_tag(x)).collect(),
                _ => text(t, "ct").unwrap_or("").split('.').filter(|x| is_tag(x)).collect(),
            };
            match cn {
                Some(cn) if is_tag(cn) && !tags.is_empty() && tags.len() <= 4 => obj(vec![
                    ("screen", Json::Str("messages".into())),
                    ("cn", Json::Str(cn.to_string())),
                    ("ct", Json::Arr(tags.iter().map(|x| Json::Str(x.to_string())).collect())),
                ]),
                _ => with_at(screen("messages"), t),
            }
        }
        "chat" => for_chat(text(t, "chatId").unwrap_or("")),
        "contacts" => with(screen("contacts"), "requestId", text(t, "requestId")),
        "calendar" => {
            let c = with(screen("calendar"), "date", text(t, "date").filter(|d| is_date(d)));
            let c = with(c, "eventId", text(t, "eventId"));
            // 6176 (Regel 201): a reminder's tap opens what it is about — the
            // task, the birthday, the time block, the lesson.
            let c = with(c, "taskId", text(t, "taskId"));
            let c = with(c, "birthdayId", text(t, "birthdayId"));
            let c = with(c, "blockId", text(t, "blockId"));
            with(c, "lessonId", text(t, "lessonId"))
        }
        "family" => screen("family"),
        "spaces" => {
            let space = text(t, "spaceId");
            let channel = text(t, "channelId");
            let c = with(screen("spaces"), "spaceId", space);
            let c = with(c, "channelId", space.and(channel));
            with(c, "wishId", if space.is_some() && channel.is_none() { text(t, "wishId") } else { None })
        }
        "kreis" => match text(t, "groupId") {
            Some(g) => with(screen("kreis"), "groupId", Some(g)),
            None if t.field("kids") == Some(&Json::Bool(true)) => obj(vec![("screen", Json::Str("kreis".into())), ("kids", Json::Bool(true))]),
            None => with_at(screen("kreis"), t),
        },
        "notifications" => screen("notifications"),
        // 5561: a Nest's „Braucht deine Aufmerksamkeit" — that Nest's page, or the Wolke without an id.
        "nest" => for_nest(text(t, "nestId").unwrap_or("")),
        // 6878: the answer to a delete request — the folder of the own cloud that holds the file.
        "cloud" => for_cloud_folder(text(t, "folderId").unwrap_or("")),
        _ => return None,
    })
}

/// `targetForNest` (5561): a Nest's page by its key (device id, or `url:<address>`);
/// without a key the Wolke.
pub fn for_nest(nest: &str) -> Json {
    with(screen("nest"), "nestId", (!nest.is_empty()).then_some(nest))
}

/// `targetForCloudFolder` (6878): a folder of the own cloud, or the Wolke without an id.
pub fn for_cloud_folder(folder: &str) -> Json {
    with(screen("cloud"), "folderId", (!folder.is_empty()).then_some(folder))
}

/// `targetForSpace`: a house with its channel; without a house only the overview.
pub fn for_space(space: Option<&str>, channel: Option<&str>) -> Json {
    let space = space.filter(|s| !s.is_empty());
    let c = with(screen("spaces"), "spaceId", space);
    with(c, "channelId", space.and(channel.filter(|c| !c.is_empty())))
}

/// `targetForWish` (2702): a wish in a house's Wünsche tab, as given.
pub fn for_wish(space: &str, wish: &str) -> Json {
    with(with(screen("spaces"), "spaceId", Some(space)), "wishId", Some(wish))
}

/// `targetForKreis` (3454): the children window, a group, or the Kreis.
pub fn for_kreis(group: Option<&str>, kids: bool) -> Json {
    if kids {
        return obj(vec![("screen", Json::Str("kreis".into())), ("kids", Json::Bool(true))]);
    }
    match group.filter(|g| !g.is_empty()) {
        Some(g) => with(screen("kreis"), "groupId", Some(g)),
        None => screen("kreis"),
    }
}

/// `targetForChat`: the chat, or the list without an id.
pub fn for_chat(chat: &str) -> Json {
    if chat.is_empty() {
        screen("messages")
    } else {
        with(screen("chat"), "chatId", Some(chat))
    }
}

/// JavaScript's truthiness of a member.
fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) | Some(Json::Bool(false)) => false,
        Some(Json::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(Json::Str(s)) => !s.is_empty(),
        _ => true,
    }
}

fn screen_of(t: &Json) -> Option<&str> {
    t.field("screen").and_then(Json::str)
}

/// One diagnostic line of the reservation (`aregoland-notification-tap-claim`).
#[derive(Debug, Clone, PartialEq)]
pub struct Probe {
    pub outcome: String,
    /// `Math.round(age / 1000)`.
    pub age_s: f64,
    pub coarse: bool,
}

fn probe(outcome: String, age: f64, coarse: bool) -> Probe {
    Probe { outcome, age_s: (age / 1000.0 + 0.5).floor(), coarse }
}

/// The open reservations of this page.
#[derive(Debug, Default)]
pub struct Taps {
    /// When, and for which chat (`None`: a coarse tap for any message).
    open: Option<(f64, Option<String>)>,
    /// 7100: the chat tags of the open coarse tap (nonce, tags) — only a chat they name redeems it.
    tags: Option<(String, Vec<String>)>,
    circle: Option<f64>,
}

impl Taps {
    /// `noteNotificationTap`: a real tap on a notification; `None` target — nothing.
    pub fn note(&mut self, target: Option<&Json>, now: f64) -> Option<Probe> {
        let t = target?;
        let s = screen_of(t);
        self.circle = (s == Some("kreis") && !truthy(t.field("groupId")) && !truthy(t.field("kids"))).then_some(now);
        self.open = match s {
            Some("chat") => Some((now, Some(t.field("chatId").and_then(Json::str).unwrap_or("").to_string()))),
            Some("messages") => Some((now, None)),
            _ => None,
        };
        self.tags = if s == Some("messages") { tags_of(t).map(|(n, l)| (n.to_string(), l.iter().map(|x| x.to_string()).collect())) } else { None };
        self.open.as_ref().map(|(_, c)| probe("noted".into(), 0.0, c.is_none()))
    }

    /// `noteTapNotRedeemed`: a file head came while a tap waited, but could not redeem it.
    pub fn not_here(&self, reason: &str, now: f64) -> Option<Probe> {
        self.open.as_ref().map(|(at, c)| probe(format!("not-here:{reason}"), now - at, c.is_none()))
    }

    /// Does the open tap carry chat tags — then a claim needs the chat's wake keys.
    pub fn tagged(&self) -> bool {
        self.open.is_some() && self.tags.is_some()
    }

    /// `claimNotificationTapFor`: does a message in this chat redeem the tap? Once.
    /// `keys`: the chat's wake keys — a tagged tap waits for a chat its tags name
    /// (7100: another chat's message arriving first opened that one).
    pub fn claim(&mut self, chat: &str, keys: &[String], now: f64) -> (bool, Option<Probe>) {
        let Some((at, want)) = self.open.clone() else { return (false, None) };
        let coarse = want.is_none();
        let age = now - at;
        if age > if coarse { COARSE_TAP_TTL_MS } else { TAP_TTL_MS } {
            self.open = None;
            return (false, Some(probe("expired".into(), age, coarse)));
        }
        let foreign = match (&want, &self.tags) {
            (Some(w), _) => w != chat,
            (None, Some((nonce, tags))) => !names(nonce, tags, keys),
            (None, None) => false,
        };
        if foreign {
            return (false, Some(probe("other-chat".into(), age, coarse)));
        }
        self.open = None;
        (true, Some(probe("claimed".into(), age, coarse)))
    }

    /// `dropNotificationTap`: the person went on by themselves.
    pub fn drop_tap(&mut self, reason: &str, now: f64) -> Option<Probe> {
        let line = self.open.as_ref().map(|(at, c)| probe(format!("dropped:{reason}"), now - at, c.is_none()));
        self.open = None;
        self.circle = None;
        line
    }

    /// `claimCircleTap`: news in the Kreis redeems a coarse Kreis tap within the window. Once.
    pub fn circle(&mut self, now: f64) -> bool {
        match self.circle.take() {
            Some(at) => now - at <= TAP_TTL_MS,
            None => false,
        }
    }
}

/// What a shell's tap is: `duplicate` (its number was settled already),
/// `undecodable` (nothing this page can read) or `take`.
pub fn tap_verdict(decoded: bool, tid: Option<f64>, last: Option<f64>) -> &'static str {
    if tid.is_some() && tid == last {
        "duplicate"
    } else if !decoded {
        "undecodable"
    } else {
        "take"
    }
}

/// One row of this device's chat list, as far as a tap reads it.
#[derive(Debug, Clone)]
pub struct ChatRow {
    pub id: String,
    pub group: bool,
    /// `unreadCount` (NaN when not a number).
    pub unread: f64,
    /// `sortKey`, the time of the last message (NaN when not a number).
    pub sort_key: f64,
    /// The keys a wake-up about this chat is tagged with (`wakeKeys`); empty when not read.
    pub keys: Vec<String>,
    /// A hidden conversation.
    pub hidden: bool,
}

/// The wake's chat tags of a message target: the nonce and the tags.
fn tags_of(target: &Json) -> Option<(&str, Vec<&str>)> {
    match (text(target, "cn"), target.field("ct")) {
        (Some(cn), Some(Json::Arr(tags))) => Some((cn, tags.iter().filter_map(Json::str).collect())),
        _ => None,
    }
}

/// Does one of the tags stand for one of the chat's keys?
fn names<T: AsRef<str>>(nonce: &str, tags: &[T], keys: &[String]) -> bool {
    keys.iter().any(|k| {
        let tag = chat_tag(nonce, k);
        tags.iter().any(|t| t.as_ref() == tag)
    })
}

/// The chats a coarse message target can mean, by their places: with the wake's
/// tags every chat one of them names (nothing is guessed beside them, 7100);
/// without tags the unread ones that arrived within the freshness window and
/// not before the notice (`at`; none said: `since`).
fn meant(target: &Json, chats: &[ChatRow], now: f64, since: f64) -> Vec<usize> {
    if let Some((nonce, tags)) = tags_of(target) {
        return (0..chats.len()).filter(|&i| names(nonce, &tags, &chats[i].keys)).collect();
    }
    let from = match target.field("at") {
        Some(Json::Num(at)) => at - NOTICE_LEAD_MS,
        _ => since,
    };
    (0..chats.len())
        .filter(|&i| {
            let c = &chats[i];
            c.unread > 0.0 && now - c.sort_key <= MESSAGE_TARGET_FRESH_MS && c.sort_key >= from
        })
        .collect()
}

/// `resolveTargetChat`: the chat a target means, by its place in `chats`; for
/// a coarse message target also the diagnostic `{fresh, to}`. A hidden
/// conversation is never opened by a coarse tap (3301).
pub fn target_chat(target: &Json, chats: &[ChatRow], now: f64, since: f64) -> (Option<usize>, Option<(usize, &'static str)>) {
    match screen_of(target) {
        Some("chat") => {
            let want = target.field("chatId").and_then(Json::str);
            (want.and_then(|w| chats.iter().position(|c| c.id == w)), None)
        }
        Some("messages") => {
            let f = meant(target, chats, now, since);
            let one = (f.len() == 1 && !chats[f[0]].hidden).then(|| f[0]);
            (one, Some((f.len(), if one.is_some() { "chat" } else { "list" })))
        }
        _ => (None, None),
    }
}

/// `messageFallbackScreen`: the Kreis when every chat the target can mean is a group, else the Menschen.
pub fn fallback_screen(target: &Json, chats: &[ChatRow], now: f64, since: f64) -> &'static str {
    let f = meant(target, chats, now, since);
    if !f.is_empty() && f.iter().all(|&i| chats[i].group) {
        "kreis"
    } else {
        "menschen"
    }
}

/// `screenForTarget`: the screen a target lands on at the coarsest.
pub fn screen_for(target: &Json, chats: &[ChatRow], now: f64, since: f64) -> Option<&'static str> {
    Some(match screen_of(target)? {
        "messages" => fallback_screen(target, chats, now, since),
        "contacts" => "menschen",
        "chat" => "chatConversation",
        "calendar" => "calendar",
        "family" => "family",
        "spaces" => "spaces",
        "kreis" => "kreis",
        "notifications" => "settings",
        "nest" | "cloud" => "cloud",
        _ => return None,
    })
}

/// `notificationStartState` for a buffered target: the first screen, the chat
/// (by its place) and the coarse tap's diagnostic.
pub fn start(target: &Json, chats: &[ChatRow], now: f64, since: f64) -> (Option<&'static str>, Option<usize>, Option<(usize, &'static str)>) {
    let (chat, resolved) = target_chat(target, chats, now, since);
    if chat.is_some() {
        return (Some("chatConversation"), chat, resolved);
    }
    let s = match screen_for(target, chats, now, since) {
        Some("chatConversation") => Some(fallback_screen(target, chats, now, since)),
        other => other,
    };
    (s, None, resolved)
}

/// The longest text a notification receiver accepts — a line, not a document
/// (2958). Counted as JavaScript counts a string (UTF-16 units).
pub const NOTIF_TEXT_MAX: usize = 300;

/// `mergeNotifTexts` (2958, 4454bd): the texts the page pushed laid over the
/// German defaults — only known keys, only non-empty texts within
/// [`NOTIF_TEXT_MAX`]; a text whose German carries `%1$s` only if it carries it
/// too (else the name or type would silently drop out of the line). Anything
/// else keeps its German. `defaults` in the table's order; `pushed` as parsed.
pub fn merge_texts(defaults: &[(String, String)], pushed: Option<&Json>) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = defaults.to_vec();
    let Some(p @ (Json::Obj(_) | Json::Arr(_))) = pushed else { return out };
    for (key, de) in out.iter_mut() {
        let Some(v) = p.field(key).and_then(Json::str) else { continue };
        if js_trim(v).is_empty() || v.encode_utf16().count() > NOTIF_TEXT_MAX {
            continue;
        }
        if de.contains("%1$s") && !v.contains("%1$s") {
            continue;
        }
        *de = v.to_string();
    }
    out
}

/// `String.prototype.trim` (ECMAScript's WhiteSpace and LineTerminator).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| {
        matches!(
            c,
            '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
        )
    })
}
