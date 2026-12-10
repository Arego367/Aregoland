//! A pot's own rules in the device sync (5985g; TS `sync-pot-rules.ts`,
//! asked by `sync-engine.ts`, card 0 0.134.8): what is decided about one
//! entry beside the history and the incoming checks.
//!
//! * [`keeps_own`] — a pot without its own merge keeps the entry it holds
//!   when that one is as new as the incoming one or newer (the stamps as the
//!   platform's `Date.parse` read them, 0 without one): newer wins, a tie
//!   keeps what is here.
//! * [`announce_mark`] — an own entry (the account device, the Nest
//!   placement) goes to the siblings only when it changed since this device
//!   last announced it (5289e): FNV-1a 32-bit over the UTF-16 units of its
//!   text, as 8 hex digits, against the kept mark.
//! * [`seen_usable`] / [`own_is_newer`] — what a Nest at a child's place
//!   handed back (5706): a seen stamp counts only as a number, and the own
//!   copy goes again only when its stamp is strictly newer (the same stamp
//!   never loops; a stamp that does not read is never newer).

use serde_json::Value;

/// Does the pot keep the entry it holds (`have`) over the incoming one (`came`)?
pub fn keeps_own(have: f64, came: f64) -> bool {
    have >= came
}

/// The change mark of an own entry's text.
pub fn change_mark(text: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for unit in text.encode_utf16() {
        h ^= u32::from(unit);
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

/// `(send, mark)`: is the own entry new against the `kept` mark, and the mark to keep.
pub fn announce_mark(text: &str, kept: Option<&str>) -> (bool, String) {
    let mark = change_mark(text);
    (kept != Some(mark.as_str()), mark)
}

/// Does a seen stamp from the Nest count (a finite number; JSON carries no other)?
pub fn seen_usable(at: Option<&Value>) -> bool {
    matches!(at, Some(Value::Number(n)) if n.as_f64().is_some_and(f64::is_finite))
}

/// Is the own copy's stamp (`None`: it does not read) strictly newer than `at`?
pub fn own_is_newer(mine: Option<f64>, at: f64) -> bool {
    mine.is_some_and(|m| m > at)
}
