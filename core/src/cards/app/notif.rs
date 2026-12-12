//! Notifications of card 0: the switches, what a notification shows, the
//! quiet hours and the foreground gate — moved into the core from
//! `src/app/lib/notif-settings.ts`, `lib/notif-content.ts`, `lib/notif-gate.ts`
//! and `lib/quiet-hours.ts` (3642bh). The web's files are adapters over this
//! since; their comments keep the reasons, this file keeps the rules.
//!
//! What stays on the web: the mirrors into the background paths (the native
//! shell's bridge and the service worker's `postMessage`), the
//! `aregoland-quiet-hours-changed` event, and the readings the platform and
//! other cards own — whether this is a child account (card 2's identity, the
//! session's „child status unsaved" latch), the chat mute and the calendar
//! block DND (`block-dnd.ts`, card 4/5), and the local wall clock (weekday and
//! minute of the day: the core has no time-zone rules yet). They come in as
//! named inputs of the question (card 0.134 „Rules of other cards").
//!
//! Every stored record is written as its writer built it (the caller's
//! `JSON.stringify`), and every reader answers the text `JSON.stringify` gives
//! of what the web's reader returned — member order included, because a
//! caller spreads it and saves it back.
//!
//! **A refused save (3642bt item 4, card 0.134.4).** All four records — the
//! switches, what a notification shows, the own and the guardian's quiet
//! hours — are settings, not permissions: each is read through the shelf
//! (`get`, the web's `readLocal`). A save the store refuses but the shelf
//! caught takes effect at once, as the person (or the guardian) chose it, and
//! the settings page says the store is full (`StorageFailureNotice` over these
//! four keys). Until 3642bt only the switches did; content and quiet hours read
//! committed, so a refused „caller name off" or „quiet hours on" stayed
//! without effect while the page showed it set. The permission next to them —
//! the age level the FSK-18 preview needs — stays read past the shelf
//! (`fsk.rs`): a refused age raise opens nothing.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::fsk::{Fsk, SELF_DETERMINATION_FSK};
use crate::doors::keys;
use crate::js::{self, js_members, js_num, js_str, member, raw_elements, truthy, JsObject};
use crate::viewmodel::{Context, CoreError};

// ── defaults (Aras decisions; reasons in `notif-settings.ts`) ───────────────

/// `NOTIF_SETTINGS_DEFAULTS`, in its member order. `taskNudges`,
/// `widgetTitles` and `requestActions` start OFF (Aras: a daily flood of
/// nudges, names on the open widget, answering a request from a toast are
/// each switched on knowingly). `reminderTitle` here is an adult's default
/// (ON since 6176, Aras Q1539: a reminder that does not say what it reminds
/// of is useless); the reader sets it by the account's age — see
/// [`reminder_title_default`] and `REMINDER_TITLE_CHOSEN`.
const SETTINGS_DEFAULTS: &[(&str, bool)] = &[
    ("push", true),
    ("messages", true),
    ("calls", true),
    ("sounds", true),
    ("contact", true),
    ("calendar", true),
    ("task", true),
    ("list", true),
    ("files", true),
    ("moments", true),
    ("family", true),
    ("spaces", true),
    ("reminders", true),
    // 5561: a Nest's „Braucht deine Aufmerksamkeit", ON like the other kinds.
    ("nest", true),
    ("reminderTitle", true),
    ("taskNudges", false),
    ("widgetTitles", false),
    ("requestActions", false),
    (REMINDER_TITLE_CHOSEN, false),
];

/// 6176: the mark of a record saved under the ON default. Before 6176 the
/// default was OFF and every save wrote the whole record, so a stored `false`
/// without it is the old default, not a choice. Since 6242 no longer written:
/// it rode in the defaults, so every save after 6176 carried it, and a stored
/// `true` with it is as likely the default seen as a choice. Only its `false`
/// is read as a choice (switched off after 6176, or the child's safe set);
/// the reader turns that into [`REMINDER_TITLE_CHOSEN`] and drops this mark.
pub const REMINDER_TITLE_KEPT: &str = "reminderTitleKept";

/// 6242: the stored `reminderTitle` is the person's (or the guardian's)
/// choice — set by the switch itself and by the child's safe set, never by
/// the defaults. A record without it reads `reminderTitle` from the account's
/// age ([`reminder_title_default`]), so the default follows the account when
/// its age changes, and an incidental save of another switch freezes nothing.
pub const REMINDER_TITLE_CHOSEN: &str = "reminderTitleChosen";

/// From this age the reminder names its subject by default (6242, Aras on
/// 6232j): below FSK 18 a reminder on the lock screen stays generic
/// („Erinnerung"), so a child's appointment is not readable for anyone who
/// sees the phone (GDPR Art. 25(2), DSA Art. 28 — the push default follows
/// the same guideline). The person or the guardian may switch it on.
pub const REMINDER_TITLE_FSK: f64 = 18.0;

/// 6242: the default of `reminderTitle` for an account at this age level.
pub fn reminder_title_default(level: f64) -> bool {
    level >= REMINDER_TITLE_FSK
}

/// `NOTIF_CONTENT_DEFAULTS`: reliably anonymous (459f) — no chat preview, and
/// since 1605q no caller name either (Aras: „Als Standard soll es bewusst
/// immer aus sein."). It carries the case of an unreadable store; the reader
/// below carries the untouched one — two halves, both needed (1605t).
const CONTENT_DEFAULTS: &str = r#"{"caller_name":false,"chat_preview":"none"}"#;

/// `QUIET_HOURS_DEFAULTS`.
const QUIET_DEFAULTS: &str = r#"{"enabled":false,"windows":[]}"#;

/// The preview levels, from „tells least" to „tells most" (448aq).
const CHAT_PREVIEW_LEVELS: [&str; 3] = ["none", "sender", "full"];

// ── JSON as JavaScript writes it ────────────────────────────────────────────

/// `JSON.stringify(JSON.parse(text))` for text serde_json accepted: objects
/// in JavaScript's member order, numbers and strings as JavaScript prints them.
fn restringify(text: &str) -> String {
    let t = text.trim();
    match t.as_bytes().first() {
        Some(b'{') => js_members(t).map(|o| o.to_json(|v| restringify(v))).unwrap_or_else(|| "null".into()),
        Some(b'[') => format!("[{}]", raw_elements(t).unwrap_or_default().iter().map(|e| restringify(e)).collect::<Vec<_>>().join(",")),
        Some(b'"') => serde_json::from_str::<String>(t).map(|s| js_str(&s)).unwrap_or_else(|_| "null".into()),
        Some(b't' | b'f' | b'n') => t.to_string(),
        _ => t.parse::<f64>().map(js_num).unwrap_or_else(|_| "null".into()),
    }
}

/// `{...value}`: the own enumerable members a spread copies, as raw value
/// text. An object gives its members, a string its UTF-16 units by index, an
/// array its elements by index; `null`, numbers and booleans give nothing.
fn spread(text: &str) -> Vec<(String, String)> {
    let t = text.trim();
    match t.as_bytes().first() {
        Some(b'{') => js_members(t).map(|o| o.iter().map(|(k, v)| (k.to_string(), restringify(v))).collect()).unwrap_or_default(),
        Some(b'[') => raw_elements(t).unwrap_or_default().iter().enumerate().map(|(i, e)| (i.to_string(), restringify(e))).collect(),
        Some(b'"') => {
            let s: String = serde_json::from_str(t).unwrap_or_default();
            s.encode_utf16()
                .enumerate()
                .map(|(i, u)| {
                    // A lone surrogate half, as JSON.stringify escapes it.
                    let v = if (0xD800..0xE000).contains(&u) {
                        format!("\"\\u{u:04x}\"")
                    } else {
                        js_str(&String::from_utf16_lossy(&[u]))
                    };
                    (i.to_string(), v)
                })
                .collect()
        }
        _ => Vec::new(),
    }
}

/// A store value as text (`getItem`/`readLocal`): `None` when absent.
fn text(b: Option<Vec<u8>>) -> Option<String> {
    b.and_then(|b| String::from_utf8(b).ok())
}

/// `JSON.parse(raw ?? "{}")` succeeds?
fn parses(raw: &str) -> bool {
    js::parse(raw).is_some()
}

// ── the local wall clock (a platform reading) ───────────────────────────────

/// The local time a quiet-hours question is asked at, as the platform's
/// `Date` gives it: `day` is `getDay()` (0 = Sunday), `minute` is
/// `getHours() * 60 + getMinutes()`. `null` stands for NaN (an invalid date).
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LocalTime {
    pub day: Option<f64>,
    pub minute: Option<f64>,
}

impl LocalTime {
    fn day(&self) -> f64 {
        self.day.unwrap_or(f64::NAN)
    }
    fn minute(&self) -> f64 {
        self.minute.unwrap_or(f64::NAN)
    }
}

// ── quiet windows ───────────────────────────────────────────────────────────

/// One quiet window as `parse` in `quiet-hours.ts` makes it.
#[derive(Debug, Clone)]
struct QuietWindow {
    id: String,
    label: String,
    start: String,
    end: String,
    days: Vec<f64>,
}

impl QuietWindow {
    fn to_json(&self) -> String {
        format!(
            "{{\"id\":{},\"label\":{},\"start\":{},\"end\":{},\"days\":{}}}",
            js_str(&self.id),
            js_str(&self.label),
            js_str(&self.start),
            js_str(&self.end),
            days_json(&self.days)
        )
    }

    /// As a value for [`window_active`].
    fn value(&self) -> Value {
        json!({ "start": self.start, "end": self.end, "days": self.days })
    }
}

fn days_json(days: &[f64]) -> String {
    format!("[{}]", days.iter().map(|d| js_num(*d)).collect::<Vec<_>>().join(","))
}

#[derive(Debug, Clone)]
struct QuietHours {
    enabled: bool,
    windows: Vec<QuietWindow>,
}

impl QuietHours {
    fn none() -> QuietHours {
        QuietHours { enabled: false, windows: Vec::new() }
    }

    fn to_json(&self) -> String {
        format!("{{\"enabled\":{},\"windows\":[{}]}}", self.enabled, self.windows.iter().map(QuietWindow::to_json).collect::<Vec<_>>().join(","))
    }

    /// `parse(raw)`: anything unreadable or not an object is the default; a
    /// window is any object (arrays too), its fields read with fallbacks; the
    /// days keep only the integers 0..=6 (0 = Monday).
    fn parse(raw: Option<&str>) -> QuietHours {
        let Some(o) = js::parse(raw.unwrap_or("{}")) else {
            return QuietHours::none();
        };
        if !matches!(o, Value::Object(_) | Value::Array(_)) {
            return QuietHours::none();
        }
        let windows = match member(Some(&o), "windows") {
            Some(Value::Array(ws)) => ws
                .iter()
                .filter(|w| matches!(w, Value::Object(_) | Value::Array(_)))
                .map(|w| {
                    let w = Some(w);
                    let str_or = |k: &str, d: &str| match member(w, k) {
                        Some(Value::String(s)) => s.clone(),
                        _ => d.to_string(),
                    };
                    QuietWindow {
                        // String(w.id ?? "")
                        id: match member(w, "id") {
                            None | Some(Value::Null) => String::new(),
                            Some(v) => js::js_string(v),
                        },
                        label: str_or("label", ""),
                        start: str_or("start", "22:00"),
                        end: str_or("end", "07:00"),
                        days: match member(w, "days") {
                            Some(Value::Array(ds)) => ds.iter().filter_map(Value::as_f64).filter(|d| d.fract() == 0.0 && *d >= 0.0 && *d <= 6.0).collect(),
                            _ => Vec::new(),
                        },
                    }
                })
                .collect(),
            _ => Vec::new(),
        };
        QuietHours { enabled: truthy(member(Some(&o), "enabled")), windows }
    }

    fn active(&self, at: LocalTime) -> Result<bool, CoreError> {
        if !self.enabled {
            return Ok(false);
        }
        for w in &self.windows {
            if window_active(&w.value(), at)? {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// `parseInt(s, 10)`: leading whitespace, a sign, the digits; NaN when none.
fn parse_int(s: &str) -> f64 {
    let t = s.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return f64::NAN;
    }
    let n: f64 = digits.parse().unwrap_or(f64::NAN);
    if neg {
        -n
    } else {
        n
    }
}

/// `timeToMinutes`: „HH:mm" → minutes; a missing or unreadable part is 0.
fn time_to_minutes(t: Option<&Value>) -> Result<f64, CoreError> {
    let s = match t {
        None | Some(Value::Null) => "",
        Some(Value::String(s)) => s.as_str(),
        // `t.split` is not a function: the web throws.
        Some(_) => return Err(CoreError::Format("quiet window: a time is no text".into())),
    };
    let mut parts = s.split(':');
    let h = parse_int(parts.next().unwrap_or(""));
    let m = parts.next().map(parse_int).unwrap_or(f64::NAN);
    Ok((if h.is_finite() { h } else { 0.0 }) * 60.0 + if m.is_finite() { m } else { 0.0 })
}

/// `days.includes(d)` (SameValueZero) — on an array; on a string the
/// string's own `includes` of `String(d)`; anything else has no `includes`
/// and the web throws.
fn days_include(days: &Value, d: f64) -> Result<bool, CoreError> {
    match days {
        Value::Array(ds) => Ok(ds.iter().any(|x| x.as_f64().is_some_and(|x| x == d || (x.is_nan() && d.is_nan())))),
        Value::String(s) => Ok(s.contains(&js_num_or_nan(d))),
        _ => Err(CoreError::Format("quiet window: days is no list".into())),
    }
}

fn js_num_or_nan(d: f64) -> String {
    if d.is_nan() {
        "NaN".into()
    } else {
        js_num(d)
    }
}

/// `isWindowActive(w, now)`: is the window running at that local time? A
/// window over midnight (start ≥ end) belongs to its START day: 22:00–07:00
/// on Monday runs Monday 22:00 to Tuesday 07:00. Days: 0 = Monday … 6 = Sunday.
fn window_active(w: &Value, at: LocalTime) -> Result<bool, CoreError> {
    let days = member(Some(w), "days");
    // `!w.days || w.days.length === 0`
    let days = match days {
        None => return Ok(false),
        Some(d) if !truthy(Some(d)) => return Ok(false),
        Some(Value::Array(a)) if a.is_empty() => return Ok(false),
        Some(d) => d,
    };
    let start = time_to_minutes(member(Some(w), "start"))?;
    let end = time_to_minutes(member(Some(w), "end"))?;
    let mins = at.minute();
    // getDay(): 0 = Sunday … 6 = Saturday → ours: 0 = Monday … 6 = Sunday.
    let js_day = at.day();
    let today = if js_day == 0.0 { 6.0 } else { js_day - 1.0 };
    let yesterday = (today + 6.0) % 7.0;
    if start == end {
        return Ok(false); // an empty window
    }
    if start < end {
        return Ok(days_include(days, today)? && mins >= start && mins < end);
    }
    // Over midnight: today after the start, or yesterday's still running.
    Ok((days_include(days, today)? && mins >= start) || (days_include(days, yesterday)? && mins < end))
}

// ── the gate ────────────────────────────────────────────────────────────────

/// What `decideNotif` answers, in its member order (the adapter rebuilds it so).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct NotifDecision {
    pub enabled: bool,
    pub dnd: &'static str,
    pub show: bool,
    pub sound: bool,
    pub vibrate: bool,
}

// ── the part ────────────────────────────────────────────────────────────────

/// The notification part of card 0's module. It holds nothing at runtime:
/// everything it knows lies in the store.
#[derive(Debug, Default)]
pub struct Notif;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum NotifAction {
    /// `saveNotifSettings` with the record the caller built (its JSON text).
    SaveSettings { record: String },
    /// `saveNotifContentSettings`.
    SaveContent { record: String },
    /// `saveQuietHours`.
    SaveQuiet { record: String },
    /// `saveGuardianQuietHours` (from the guardian channel).
    SaveGuardianQuiet { record: String },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "q", rename_all = "camelCase", deny_unknown_fields)]
pub enum NotifQuery {
    /// The three default records as text: `settings` (push as for an adult),
    /// `content`, `quiet`; and `chatPreviewOrder`.
    Defaults {},
    /// `defaultPushEnabled`: a child account starts with push OFF.
    DefaultPush { child: bool },
    /// `loadNotifSettings` — its text. `child`: `isChildAccount()` (card 2).
    Settings { child: bool },
    /// 6242: does a reminder name its subject by default at this age level
    /// (none: this account's level)?
    ReminderTitleDefault { level: Option<f64> },
    /// `loadNotifContentSettings` — its text.
    Content {},
    /// `showCallerName`.
    CallerName {},
    /// `chatPreviewOptInAllowed`: FSK 18 only (459h).
    PreviewOptIn {},
    /// `effectiveChatPreviewLevel`.
    EffectivePreview {},
    /// `loadQuietHours` — its text.
    Quiet {},
    /// `loadGuardianQuietHours` — its text.
    GuardianQuiet {},
    /// `armedQuietWindows` — its text.
    Armed {},
    /// `isQuietHoursActive(now)` at the local time `at`.
    QuietActive { at: LocalTime },
    /// `isWindowActive(window, now)` — the caller's window as it is.
    WindowActive { window: Value, at: LocalTime },
    /// `decideNotif(category, opts)`. `muted`: the caller's own silencing
    /// (`!!opts.muted`); `dnd`: `getEffectiveDndForSender(…)` (chat mute,
    /// quiet hours, block DND — cards 4 and 5), asked only when not muted.
    Gate { category: String, child: bool, muted: bool, dnd: Option<String> },
    /// The push triggers' table (4460c, [`super::push_triggers`]): the keys a
    /// child's safe defaults name are read at any time, the rest of the
    /// triggers' rules are card 5's part `triggers` (cards module).
    TriggerTable {},
}

/// Everything the notification part shows (no child input: the master
/// switch's default depends on card 2, so the switches are a question).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifRead {
    pub content: Value,
    pub effective_preview: &'static str,
    pub preview_opt_in: bool,
    pub quiet: Value,
    pub guardian_quiet: Value,
    pub armed: Value,
}

impl Notif {
    // ── the switches ────────────────────────────────────────────────────────

    /// `loadNotifSettings` as members (raw value text, JavaScript order):
    /// the defaults, the account's push default and reminder-name default,
    /// then the stored record spread over them. Read through the shelf
    /// (`readLocal`): a refused write of one's own switches still counts in
    /// this session.
    ///
    /// `reminderTitle` (6242): a stored choice (`REMINDER_TITLE_CHOSEN`, or
    /// the 6176 mark on an OFF) wins; anything else is the account's default
    /// by age. The 6176 mark is dropped from what is read, so the next save
    /// carries only the 6242 mark.
    fn settings(&self, cx: &Context, fsk: &Fsk, child: bool) -> JsObject<String> {
        let named = reminder_title_default(fsk.level(cx));
        let mut out = JsObject::new();
        for (k, v) in SETTINGS_DEFAULTS {
            out.set(k, v.to_string());
        }
        out.set("push", (!child).to_string());
        out.set("reminderTitle", named.to_string());
        let raw = text(cx.store.get(&keys::AREGOLAND_NOTIFICATIONS).ok().flatten()).unwrap_or_else(|| "{}".into());
        if parses(&raw) {
            let stored = spread(&raw);
            let has = |key: &str, val: &str| stored.iter().any(|(k, v)| k == key && v == val);
            let chosen = has(REMINDER_TITLE_CHOSEN, "true");
            let kept_off = has(REMINDER_TITLE_KEPT, "true") && has("reminderTitle", "false");
            for (k, v) in stored {
                out.set(&k, v);
            }
            out.remove(REMINDER_TITLE_KEPT);
            if chosen {
                // The stored value stands as it is.
            } else if kept_off {
                out.set("reminderTitle", "false".to_string());
                out.set(REMINDER_TITLE_CHOSEN, "true".to_string());
            } else {
                out.set("reminderTitle", named.to_string());
                out.set(REMINDER_TITLE_CHOSEN, "false".to_string());
            }
        }
        out
    }

    // ── what a notification shows ───────────────────────────────────────────

    /// `loadNotifContentSettings`, read through the shelf (a refused save
    /// counts, see the file head). 1605q: only an
    /// explicit `true` shows the caller name — what an untouched person
    /// inherits is decided by THIS line, not by the default above. The old
    /// two-switch form (446e) migrates to the three levels (448aq).
    fn content(&self, cx: &Context) -> (bool, &'static str) {
        let raw = text(cx.store.get(&keys::AREGOLAND_NOTIF_CONTENT).ok().flatten()).unwrap_or_else(|| "{}".into());
        // A parse failure or `null` (whose members throw) is the default.
        let Some(v) = js::parse(&raw).filter(|v| !v.is_null()) else {
            return (false, "none");
        };
        let raw = Some(&v);
        let caller_name = member(raw, "caller_name") == Some(&Value::Bool(true));
        let preview = match member(raw, "chat_preview").and_then(Value::as_str) {
            Some(p) if CHAT_PREVIEW_LEVELS.contains(&p) => CHAT_PREVIEW_LEVELS.iter().find(|l| **l == p).copied().unwrap_or("none"),
            _ if member(raw, "chat_content") == Some(&Value::Bool(true)) => "full",
            _ if member(raw, "chat_sender") == Some(&Value::Bool(true)) => "sender",
            // 459f: untouched → „none" (reliably anonymous).
            _ => "none",
        };
        (caller_name, preview)
    }

    fn content_json(&self, cx: &Context) -> String {
        let (caller, preview) = self.content(cx);
        format!("{{\"caller_name\":{caller},\"chat_preview\":{}}}", js_str(preview))
    }

    /// 459h: only an account from 18 may raise the preview (the stricter of
    /// the stored level and the last server answer, 2943cx).
    fn preview_opt_in(&self, cx: &Context, fsk: &Fsk) -> bool {
        fsk.level(cx) >= 18.0
    }

    /// 459h: below 18 the preview is hard „none", whatever is stored.
    fn effective_preview(&self, cx: &Context, fsk: &Fsk) -> &'static str {
        if self.preview_opt_in(cx, fsk) {
            self.content(cx).1
        } else {
            "none"
        }
    }

    // ── quiet hours ─────────────────────────────────────────────────────────

    /// Read through the shelf, as the switches (see the file head).
    fn quiet(&self, cx: &Context) -> QuietHours {
        QuietHours::parse(text(cx.store.get(&keys::AREGOLAND_QUIET_HOURS).ok().flatten()).as_deref())
    }

    /// 987: from FSK 12 there are no guardian quiet hours — the child could
    /// not switch them off, and the guardian may no longer change them. The
    /// stored value stays and applies again should the level drop below 12.
    /// Read through the shelf: what the guardian's channel delivered counts
    /// even when the store refused it (tightening or lifting alike — it is the
    /// guardian's decision); the level beside it is read past the shelf.
    fn guardian_quiet(&self, cx: &Context, fsk: &Fsk) -> QuietHours {
        if fsk.level(cx) >= SELF_DETERMINATION_FSK as f64 {
            return QuietHours::none();
        }
        QuietHours::parse(text(cx.store.get(&keys::AREGOLAND_QUIET_HOURS_GUARDIAN).ok().flatten()).as_deref())
    }

    fn quiet_active(&self, cx: &Context, fsk: &Fsk, at: LocalTime) -> Result<bool, CoreError> {
        Ok(self.quiet(cx).active(at)? || self.guardian_quiet(cx, fsk).active(at)?)
    }

    /// `armedQuietWindows`: own then guardian windows, each only when enabled.
    fn armed_json(&self, cx: &Context, fsk: &Fsk) -> String {
        let mut out = Vec::new();
        for q in [self.quiet(cx), self.guardian_quiet(cx, fsk)] {
            if q.enabled {
                for w in &q.windows {
                    out.push(format!("{{\"start\":{},\"end\":{},\"days\":{}}}", js_str(&w.start), js_str(&w.end), days_json(&w.days)));
                }
            }
        }
        format!("[{}]", out.join(","))
    }

    // ── the gate ────────────────────────────────────────────────────────────

    /// `decideNotif`, strongest block first: master `push` off → nothing
    /// (except `calls`: a call is not a notification, 905x/2943); the
    /// category switch off → nothing; the quiet mode: `silent` → nothing,
    /// `vibration` → shown, vibrating only; else full.
    fn gate(&self, cx: &Context, fsk: &Fsk, category: &str, child: bool, muted: bool, dnd: Option<&str>) -> NotifDecision {
        let ns = self.settings(cx, fsk, child);
        let is_false = |k: &str| ns.get(k).is_some_and(|v| v == "false");
        let master_ok = category == "calls" || !is_false("push");
        let enabled = master_ok && !is_false(category);
        let raw = if muted { Some("silent") } else { dnd };
        let dnd = match raw {
            Some("silent") => "silent",
            Some("vibration") => "vibration",
            _ => "normal",
        };
        let sounds_on = !is_false("sounds");
        NotifDecision { enabled, dnd, show: enabled && dnd != "silent", sound: enabled && dnd == "normal" && sounds_on, vibrate: enabled && dnd == "vibration" }
    }

    // ── the face ────────────────────────────────────────────────────────────

    pub fn read(&self, cx: &Context, fsk: &Fsk) -> NotifRead {
        let parsed = |t: String| js::parse(&t).unwrap_or(Value::Null);
        NotifRead {
            content: parsed(self.content_json(cx)),
            effective_preview: self.effective_preview(cx, fsk),
            preview_opt_in: self.preview_opt_in(cx, fsk),
            quiet: parsed(self.quiet(cx).to_json()),
            guardian_quiet: parsed(self.guardian_quiet(cx, fsk).to_json()),
            armed: parsed(self.armed_json(cx, fsk)),
        }
    }

    pub fn query(&self, cx: &Context, fsk: &Fsk, q: NotifQuery) -> Result<Value, CoreError> {
        Ok(match q {
            NotifQuery::Defaults {} => {
                let mut s = JsObject::new();
                for (k, v) in SETTINGS_DEFAULTS {
                    s.set(k, v.to_string());
                }
                json!({
                    "settings": s.to_json(|v| v.clone()),
                    "content": CONTENT_DEFAULTS,
                    "quiet": QUIET_DEFAULTS,
                    "chatPreviewOrder": CHAT_PREVIEW_LEVELS,
                })
            }
            NotifQuery::DefaultPush { child } => json!(!child),
            NotifQuery::Settings { child } => json!(self.settings(cx, fsk, child).to_json(|v| v.clone())),
            NotifQuery::ReminderTitleDefault { level } => json!(match level {
                Some(l) => reminder_title_default(l),
                None => reminder_title_default(fsk.level(cx)),
            }),
            NotifQuery::Content {} => json!(self.content_json(cx)),
            NotifQuery::CallerName {} => json!(self.content(cx).0),
            NotifQuery::PreviewOptIn {} => json!(self.preview_opt_in(cx, fsk)),
            NotifQuery::EffectivePreview {} => json!(self.effective_preview(cx, fsk)),
            NotifQuery::Quiet {} => json!(self.quiet(cx).to_json()),
            NotifQuery::GuardianQuiet {} => json!(self.guardian_quiet(cx, fsk).to_json()),
            NotifQuery::Armed {} => json!(self.armed_json(cx, fsk)),
            NotifQuery::QuietActive { at } => json!(self.quiet_active(cx, fsk, at)?),
            NotifQuery::WindowActive { window, at } => json!(window_active(&window, at)?),
            NotifQuery::Gate { category, child, muted, dnd } => {
                serde_json::to_value(self.gate(cx, fsk, &category, child, muted, dnd.as_deref())).map_err(|e| CoreError::Format(e.to_string()))?
            }
            NotifQuery::TriggerTable {} => super::push_triggers::table(),
        })
    }

    /// Each save writes the caller's record as it built it. A store that
    /// refuses keeps it on its shelf (the web's door); all four readers read
    /// it from there (see the file head).
    pub fn act(&mut self, cx: &Context, action: NotifAction) -> Result<Value, CoreError> {
        let (key, record) = match &action {
            NotifAction::SaveSettings { record } => (&keys::AREGOLAND_NOTIFICATIONS, record),
            NotifAction::SaveContent { record } => (&keys::AREGOLAND_NOTIF_CONTENT, record),
            NotifAction::SaveQuiet { record } => (&keys::AREGOLAND_QUIET_HOURS, record),
            NotifAction::SaveGuardianQuiet { record } => (&keys::AREGOLAND_QUIET_HOURS_GUARDIAN, record),
        };
        Ok(json!(cx.store.put(key, record.as_bytes()).is_ok()))
    }
}
