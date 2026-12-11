//! The test texts between test devices (3461g, card 0.130): what one test
//! device writes into a chat with a partner device and what the partner reads
//! out of it. Both platforms' test apps must write and read exactly these, or
//! a partner on the other platform never answers.
//!
//! * `[Testlauf] <scenario> <nonce>` asks the partner half to act; it answers
//!   `[Testlauf-Quittung] <nonce>`, once per nonce. A partner that cannot take
//!   an announced call now answers the busy receipt `<nonce>b` (3483).
//! * `[Testlauf-Spur] <nonce> <what it saw>` is the callee's side of a red test
//!   call (3489), asked for with the test text `calls.trail <nonce>`.
//! * A test picture travels as `testlauf-<scenario>-<nonce>.png` (3461bl).
//! * `[Testlauf-Haus] <nonce> <code>` invites the partner into the house
//!   scenario's test house (3511); the code is a short code or a children's
//!   house on-site token. Test houses are named `Testlauf-Haus <nonce>` — the
//!   partner half leaves and clears only houses named so.
//!
//! The readers take only the exact form (the whole message, after
//! JavaScript's `trim`): a test text quoted inside another message, a nonce of
//! the wrong length or with capitals is no test text — a person's message
//! must never be answered by a test device.
//!
//! Texts are UTF-16 code units, as JavaScript holds them: the error texts
//! below are cut by `slice`, which may end in half a surrogate pair.

use crate::jsv::jv::{u16s, U16};
use crate::jsv::text::trim;

pub const TEST_PREFIX: &str = "[Testlauf]";
pub const RECEIPT_PREFIX: &str = "[Testlauf-Quittung]";
pub const TRAIL_PREFIX: &str = "[Testlauf-Spur]";
pub const HOUSE_INVITE_PREFIX: &str = "[Testlauf-Haus]";
const HOUSE_NAME_PREFIX: &str = "Testlauf-Haus ";
const FILE_PREFIX: &str = "testlauf-";
const FILE_SUFFIX: &str = ".png";
/// 6251aq (card 4 P38): the test PDF — `media.picture` sends one beside the picture.
const DOC_SUFFIX: &str = ".pdf";

/// Concatenation of UTF-16 pieces.
fn cat(parts: &[&[u16]]) -> U16 {
    parts.iter().flat_map(|p| p.iter().copied()).collect()
}

fn lower(u: u16) -> bool {
    (b'a' as u16..=b'z' as u16).contains(&u)
}

fn digit(u: u16) -> bool {
    (b'0' as u16..=b'9' as u16).contains(&u)
}

/// `[a-z0-9]{4,16}` — a nonce (8 characters when this side makes one).
fn is_nonce(s: &[u16]) -> bool {
    (4..=16).contains(&s.len()) && s.iter().all(|&u| lower(u) || digit(u))
}

/// `[a-z]+\.[a-z0-9-]+` — a scenario id `<category>.<name>`.
fn is_scenario(s: &[u16]) -> bool {
    let Some(dot) = s.iter().position(|&u| u == b'.' as u16) else { return false };
    let (cat, name) = (&s[..dot], &s[dot + 1..]);
    !cat.is_empty() && cat.iter().all(|&u| lower(u)) && !name.is_empty() && name.iter().all(|&u| lower(u) || digit(u) || u == b'-' as u16)
}

/// `[A-Z2-9]` — the short code's alphabet (no 0/1, no lower case).
fn code_char(u: u16) -> bool {
    (b'A' as u16..=b'Z' as u16).contains(&u) || (b'2' as u16..=b'9' as u16).contains(&u)
}

/// `[A-Z2-9]{4,8}|QR[A-Z2-9]{26}` — a house short code or an on-site token.
fn is_house_code(s: &[u16]) -> bool {
    let short = (4..=8).contains(&s.len()) && s.iter().all(|&u| code_char(u));
    let token = s.len() == 28 && s.starts_with(&u16s("QR")) && s[2..].iter().all(|&u| code_char(u));
    short || token
}

/// `s` without `head` in front, when it starts so.
fn after<'a>(s: &'a [u16], head: &[u16]) -> Option<&'a [u16]> {
    s.starts_with(head).then(|| &s[head.len()..])
}

/// `a b` split at the first space: `(a, b)`.
fn split_space(s: &[u16]) -> Option<(&[u16], &[u16])> {
    let i = s.iter().position(|&u| u == b' ' as u16)?;
    Some((&s[..i], &s[i + 1..]))
}

/// `[Testlauf] <scenario> <nonce>`.
pub fn test_text(scenario: &[u16], nonce: &[u16]) -> U16 {
    cat(&[&u16s(TEST_PREFIX), &[0x20], scenario, &[0x20], nonce])
}

/// A test text's scenario and nonce, or `None` — the whole (trimmed)
/// message must be the form.
pub fn read_test_text(text: &[u16]) -> Option<(U16, U16)> {
    let rest = after(trim(text), &cat(&[&u16s(TEST_PREFIX), &[0x20]]))?;
    let (scenario, nonce) = split_space(rest)?;
    (is_scenario(scenario) && is_nonce(nonce)).then(|| (scenario.to_vec(), nonce.to_vec()))
}

/// `[Testlauf-Quittung] <nonce>`.
pub fn receipt_text(nonce: &[u16]) -> U16 {
    cat(&[&u16s(RECEIPT_PREFIX), &[0x20], nonce])
}

/// The receipt that says „busy, ask again later“ carries `<nonce>b` (3483).
pub fn busy_nonce(nonce: &[u16]) -> U16 {
    cat(&[nonce, &u16s("b")])
}

/// 3779: sent before the busy receipt while this device's test run stands
/// paused, `<nonce>p` — the caller's red then names the pause.
pub fn paused_nonce(nonce: &[u16]) -> U16 {
    cat(&[nonce, &u16s("p")])
}

/// `[Testlauf-Spur] <nonce> <text>` — the callee's side of a red call (3489).
pub fn trail_text(nonce: &[u16], text: &[u16]) -> U16 {
    cat(&[&u16s(TRAIL_PREFIX), &[0x20], nonce, &[0x20], text])
}

/// What the partner saw, from its answer to `nonce` (untrimmed, as sent).
pub fn read_trail_text(text: &[u16], nonce: &[u16]) -> Option<U16> {
    after(text, &cat(&[&u16s(TRAIL_PREFIX), &[0x20], nonce, &[0x20]])).map(<[u16]>::to_vec)
}

/// JavaScript's `s.slice(start, end)` (indices as numbers: truncated,
/// negative from the end, clamped).
fn js_slice(s: &[u16], start: f64, end: Option<f64>) -> &[u16] {
    let len = s.len() as f64;
    let at = |x: f64| -> usize {
        let x = if x.is_nan() { 0.0 } else { x.trunc() };
        (if x < 0.0 { (len + x).max(0.0) } else { x.min(len) }) as usize
    };
    let (a, b) = (at(start), end.map_or(s.len(), at));
    if a < b { &s[a..b] } else { &[] }
}

const ELLIPSIS: u16 = 0x2026;

/// The end of `t` in `room` units: `…` and the last `room − 1`.
fn tail(t: &[u16], room: f64) -> U16 {
    if t.len() as f64 <= room {
        return t.to_vec();
    }
    cat(&[&[ELLIPSIS], js_slice(t, t.len() as f64 - (room - 1.0).max(0.0), None)])
}

/// The start of `t` in `room` units: the first `room − 1` and `…`.
fn head(t: &[u16], room: f64) -> U16 {
    if t.len() as f64 <= room {
        return t.to_vec();
    }
    cat(&[js_slice(t, 0.0, Some((room - 1.0).max(0.0))), &[ELLIPSIS]])
}

/// A red call's error (3489): what failed, the caller's own steps cut from
/// their START (where a call broke stands last), then the callee's side (when
/// it answered) cut from its END — its notes about this caller stand first
/// and are what says why nobody took the call. The callee gets up to 60 % of
/// the room left. Lengths are UTF-16 units, as the 500-character limit of a
/// result counts them.
pub fn call_error_text(failed: &[u16], caller: &[u16], callee: Option<&[u16]>, max: f64) -> U16 {
    let start = cat(&[failed, &u16s(" — Anrufer: ")]);
    let Some(callee) = callee else {
        return cat(&[&start, &tail(caller, max - start.len() as f64)]);
    };
    let mid = u16s(" — Angerufener: ");
    let room = max - start.len() as f64 - mid.len() as f64;
    let callee_room = (callee.len() as f64).min((room * 0.6).floor());
    cat(&[&start, &tail(caller, room - callee_room), &mid, &head(callee, callee_room)])
}

/// Why a call announcement waited, counted per try (3592).
#[derive(Debug, Clone, Copy, Default)]
pub struct AnnounceWaits {
    /// The partner answered „busy“ (`<nonce>b`).
    pub partner_busy: f64,
    /// 3779: of those, its test run stood paused (`<nonce>p` beside it) — a
    /// person or a step file drove it.
    pub partner_paused: f64,
    /// Another partner's call was due here.
    pub armed_here: f64,
    /// A call still ran here.
    pub in_call_here: f64,
    /// This page was in the background.
    pub hidden_here: f64,
    /// 3603: the partner answered nothing in 60 s — asked again, not red at once.
    pub unanswered: f64,
}

/// JavaScript's truthiness of a number.
fn yes(n: f64) -> bool {
    n != 0.0 && !n.is_nan()
}

/// `${n}` of a number.
fn num(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else {
        crate::js::js_num(n)
    }
}

/// The red announce step's error: whose side kept the call back, so a red
/// names the busy side instead of „the partner or this device“ (3592).
pub fn announce_gave_up_text(role: &[u16], minutes: f64, w: &AnnounceWaits) -> U16 {
    // 3603: only silence, nobody busy — the announcement never came through.
    if yes(w.unanswered) && !yes(w.partner_busy) && !yes(w.armed_here) && !yes(w.in_call_here) && !yes(w.hidden_here) {
        return cat(&[
            role,
            &u16s(&format!(" hat den Anruf-Hinweis {} min lang nicht bestätigt ({}× gefragt, je 60 s gewartet)", num(minutes), num(w.unanswered))),
        ]);
    }
    let mut out = cat(&[
        role,
        &u16s(&format!(" oder dieses Gerät war {} min lang selbst im Anruf oder im Hintergrund (", num(minutes))),
        role,
        &u16s(&format!(" besetzt {}×", num(w.partner_busy))),
    ]);
    if yes(w.partner_paused) {
        out = cat(&[&out, &u16s(", davon "), role, &u16s(&format!(" angehalten {}×", num(w.partner_paused)))]);
    }
    out = cat(&[
        &out,
        &u16s(&format!(
            "; hier: Anruf erwartet {}×, im Anruf {}×, im Hintergrund {}×)",
            num(w.armed_here),
            num(w.in_call_here),
            num(w.hidden_here)
        )),
    ]);
    if yes(w.unanswered) {
        out = cat(&[&out, &u16s("; "), role, &u16s(&format!(" unbeantwortet {}×", num(w.unanswered)))]);
    }
    out
}

/// The file name a test picture carries: `testlauf-<scenario>-<nonce>.png`.
pub fn test_file_name(scenario: &[u16], nonce: &[u16]) -> U16 {
    cat(&[&u16s(FILE_PREFIX), scenario, &[b'-' as u16], nonce, &u16s(FILE_SUFFIX)])
}

/// The file name a test PDF carries: `testlauf-<scenario>-<nonce>.pdf` (6251aq).
pub fn test_document_name(scenario: &[u16], nonce: &[u16]) -> U16 {
    cat(&[&u16s(FILE_PREFIX), scenario, &[b'-' as u16], nonce, &u16s(DOC_SUFFIX)])
}

/// A test picture's or test PDF's scenario and nonce, or `None` (no name
/// reads as `""`). The scenario's name may hold `-`, so the nonce is what
/// follows the LAST `-` (a nonce has none) — the split the web's greedy
/// pattern finds.
pub fn read_test_file_name(name: Option<&[u16]>) -> Option<(U16, U16)> {
    let name = name.unwrap_or(&[]);
    let body = after(name, &u16s(FILE_PREFIX))?;
    let body = body
        .strip_suffix(u16s(FILE_SUFFIX).as_slice())
        .or_else(|| body.strip_suffix(u16s(DOC_SUFFIX).as_slice()))?;
    let dash = body.iter().rposition(|&u| u == b'-' as u16)?;
    let (scenario, nonce) = (&body[..dash], &body[dash + 1..]);
    (is_scenario(scenario) && is_nonce(nonce)).then(|| (scenario.to_vec(), nonce.to_vec()))
}

/// `[Testlauf-Haus] <nonce> <code>` (3511).
pub fn house_invite_text(nonce: &[u16], code: &[u16]) -> U16 {
    cat(&[&u16s(HOUSE_INVITE_PREFIX), &[0x20], nonce, &[0x20], code])
}

/// A house invitation's nonce and code, or `None`.
pub fn read_house_invite_text(text: &[u16]) -> Option<(U16, U16)> {
    let rest = after(trim(text), &cat(&[&u16s(HOUSE_INVITE_PREFIX), &[0x20]]))?;
    let (nonce, code) = split_space(rest)?;
    (is_nonce(nonce) && is_house_code(code)).then(|| (nonce.to_vec(), code.to_vec()))
}

/// The name of a test house.
pub fn test_house_name(nonce: &[u16]) -> U16 {
    cat(&[&u16s(HOUSE_NAME_PREFIX), nonce])
}

/// Is this a test house (no name is none)? The partner half leaves and clears
/// only these — never a house of a person.
pub fn is_test_house_name(name: Option<&[u16]>) -> bool {
    after(name.unwrap_or(&[]), &u16s(HOUSE_NAME_PREFIX)).is_some_and(is_nonce)
}
