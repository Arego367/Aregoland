//! The lines of the row above the group list (4393, 4454bl; card 0's part
//! `delivery`, card 0 0.1.68, 0.134.8). TS counterpart: `src/app/lib/sending-read.ts`.
//!
//! Under „Nicht zugestellt" one line per not-delivered Sendung of mine into
//! the group, „‹what› · an ‹first names›":
//!
//! * which Sendungen: the group's waiting entries per Sendung, folded (device
//!   → person) — a Sendung stands here exactly when it makes the row's X;
//! * whom: the persons whose devices did not acknowledge it — a person counts
//!   once ALL of its entries' trying ended; by first name: a known sender's,
//!   else the group's member list's, never an AL-ID (3336), else the word for
//!   a member (the platform's — `None` here); each name once;
//! * what: which field of a waiting entry is its title, whitespace folded and
//!   cut at [`TITLE_MAX`] with „…".
//!
//! The words, the local date of a moment and the list grammar of the names
//! are the screen's. The entries, the known names (card 4), the members
//! (card 11) and which devices are one person (card 4) come in.

use super::json::Json;
use super::rule::trying_ended;
use super::state::{fold, FoldInput, SendingOrder, SendingState};
use crate::transport::Millis;

/// The longest title a line shows (UTF-16 units, as the screen counts).
pub const TITLE_MAX: usize = 40;

/// ECMAScript's WhiteSpace and LineTerminator (`\s`, `trim`).
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// `text(v, max)`: a text with its whitespace runs folded to one space,
/// trimmed; `None` when empty; past `max` UTF-16 units cut to `max − 1`,
/// trimmed at its end, with „…".
pub fn title(v: Option<&Json>, max: usize) -> Option<String> {
    let s = v?.str()?;
    let mut folded = String::new();
    let mut in_space = false;
    for c in s.chars() {
        if js_space(c) {
            if !in_space {
                folded.push(' ');
            }
            in_space = true;
        } else {
            folded.push(c);
            in_space = false;
        }
    }
    let t = folded.trim_matches(js_space);
    if t.is_empty() {
        return None;
    }
    let units: Vec<u16> = t.encode_utf16().collect();
    if units.len() <= max {
        return Some(t.to_string());
    }
    let cut = String::from_utf16_lossy(&units[..max - 1]);
    Some(format!("{}…", cut.trim_end_matches(js_space)))
}

/// What a waiting entry is, before the words: its queue's title (if any), and
/// for a moment the stamps its day may come from, for an attachment the
/// attachment whose pinboard entry names it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct What {
    pub title: Option<String>,
    /// A moment: its own `createdAt`.
    pub stamp: Option<String>,
    /// A moment (heart, comment): the moment it belongs to.
    pub moment: Option<String>,
    /// An attachment: its id.
    pub attachment: Option<String>,
}

fn text_field(o: &Json, k: &str) -> Option<String> {
    o.field(k).and_then(Json::str).map(str::to_string)
}

/// `circleSendingWhat`, the part before the words.
pub fn what(queue: &str, item: &Json) -> What {
    let t = |k: &str| title(item.field(k), TITLE_MAX);
    match queue {
        "moment" => What {
            stamp: item.field("moment").and_then(|m| text_field(m, "createdAt")),
            moment: text_field(item, "momentId"),
            ..What::default()
        },
        "pinboard" => What { title: t("text").or_else(|| t("link")), ..What::default() },
        "attachment" => What { attachment: text_field(item, "attachmentId"), ..What::default() },
        "bring" | "food" => What { title: t("title"), ..What::default() },
        "meal" => {
            let first = match item.field("meals") {
                Some(Json::Arr(a)) => a.first(),
                _ => None,
            };
            What { title: first.and_then(|m| title(m.field("name"), TITLE_MAX)), ..What::default() }
        }
        "poll" => What { title: t("question"), ..What::default() },
        "cost" => {
            let inner = item.field("item").filter(|v| !matches!(v, Json::Null));
            What { title: inner.and_then(|i| title(i.field("note"), TITLE_MAX).or_else(|| title(i.field("title"), TITLE_MAX))), ..What::default() }
        }
        _ => What::default(),
    }
}

/// The title of a pinboard entry (its text, else its link) — what an attachment's line names.
pub fn pinboard_title(text: Option<&Json>, link: Option<&Json>) -> Option<String> {
    title(text, TITLE_MAX).or_else(|| title(link, TITLE_MAX))
}

/// `firstName`: the first word of a trimmed name.
fn first_name(name: &str) -> Option<String> {
    name.trim_matches(js_space).split(js_space).next().filter(|w| !w.is_empty()).map(str::to_string)
}

fn is_al_id(s: &str) -> bool {
    let up = s.to_ascii_uppercase();
    up.strip_prefix("AL-").is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase() || b == b'-'))
}

/// `asName`: an AL-ID is never a name, and a device id never shows.
fn as_name(n: Option<&str>) -> Option<String> {
    let n = n.filter(|n| !n.is_empty())?;
    if is_al_id(n.trim_matches(js_space)) {
        return None;
    }
    first_name(n)
}

/// One waiting entry of the group.
#[derive(Debug, Clone)]
pub struct Entry {
    pub key: String,
    pub target: String,
    pub tries_until: Option<f64>,
}

/// One line: the Sendung, the place of its first entry (its what), the names
/// (`None`: the word for a member).
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub key: String,
    pub first: usize,
    pub names: Vec<Option<String>>,
}

/// `readCircleGroupLines` without the words. `known` a device's known sender
/// name (card 4); `members` the group's member list (device, display name).
pub fn lines(entries: &[Entry], same: &dyn Fn(&str, &str) -> bool, known: &dyn Fn(&str) -> Option<String>, members: &[(String, Option<String>)], now: Millis) -> Vec<Line> {
    let mut by: Vec<(String, Vec<usize>)> = vec![];
    for (i, e) in entries.iter().enumerate() {
        match by.iter_mut().find(|(k, _)| *k == e.key) {
            Some((_, l)) => l.push(i),
            None => by.push((e.key.clone(), vec![i])),
        }
    }
    let name_of = |device: &str| -> Option<String> {
        if let Some(n) = as_name(known(device).as_deref()) {
            return Some(n);
        }
        let member = members.iter().find(|(d, _)| d == device || same(d, device));
        as_name(member.and_then(|(_, n)| n.as_deref()))
    };
    let mut out = vec![];
    for (key, idx) in by {
        let orders: Vec<SendingOrder> = idx.iter().map(|&i| SendingOrder { target: entries[i].target.clone(), tries_until: entries[i].tries_until }).collect();
        let f = fold(&FoldInput { recipients: &[], parked: &[], reached: &[], ended: &[], done: false, orders: &orders, same_person: same, now });
        if f.state != Some(SendingState::NotDelivered) {
            continue;
        }
        let mut persons: Vec<Vec<String>> = vec![];
        for &i in &idx {
            let t = &entries[i].target;
            match persons.iter_mut().find(|g| g.iter().any(|d| same(d, t))) {
                Some(g) => {
                    if !g.contains(t) {
                        g.push(t.clone());
                    }
                }
                None => persons.push(vec![t.clone()]),
            }
        }
        let mut names: Vec<Option<String>> = vec![];
        for group in &persons {
            let mine: Vec<usize> = idx.iter().copied().filter(|&i| group.contains(&entries[i].target)).collect();
            if mine.is_empty() || !mine.iter().all(|&i| trying_ended(entries[i].tries_until, now)) {
                continue;
            }
            let n = name_of(&group[0]);
            if !names.contains(&n) {
                names.push(n);
            }
        }
        out.push(Line { key, first: idx[0], names });
    }
    out
}
