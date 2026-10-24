//! Reports about a house's public page, at the FOUNDER (3400, card 0.1.104 ⑧),
//! moved from `src/app/lib/page-reports.ts` (3642bi): reading one report as
//! the node sent it, keeping it per house (once per id, newest first,
//! bounded), and the pause between two page hand-overs a node asks for.
//!
//! Opening the frame (the house identity's key, card 6) and the founder check
//! (card 6's spaces) stay with the web's glue; it asks here for the rest.

use std::collections::BTreeMap;

use super::canonical::{clean, js_space};
use crate::jsv::jv::{lossy, Jv, U16};
pub use crate::jsv::text::collate;
use crate::js::{self, JsObject};
use crate::viewmodel::CoreError;

/// The reasons a page report may carry (`PAGE_REPORT_REASONS`, page-report.ts).
pub const PAGE_REPORT_REASONS: [&str; 7] = ["insult", "spam", "inappropriate", "threat", "mobbing", "copyright", "other"];
/// `PAGE_REPORT_CONTACT_MAX`.
const CONTACT_MAX: usize = 200;
/// A house keeps this many page reports.
pub const KEEP_MAX: usize = 500;
/// A node's ask for the page is answered at most this often per house.
pub const ASK_PAUSE_MS: i64 = 5 * 60_000;

/// `/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/` on UTF-16 units.
fn is_email(c: &[u16]) -> bool {
    let at = u16::from(b'@');
    if c.iter().any(|&u| js_space(u)) || c.iter().filter(|&&u| u == at).count() != 1 {
        return false;
    }
    let p = c.iter().position(|&u| u == at).expect("one @");
    let (local, rest) = (&c[..p], &c[p + 1..]);
    if local.is_empty() || local.len() > 64 {
        return false;
    }
    // Some dot with 1..=190 units before it and at least 2 after it.
    rest.iter().enumerate().any(|(i, &u)| u == u16::from(b'.') && (1..=190).contains(&i) && rest.len() - i > 2)
}

/// `cleanContact`: an e-mail as the node and our server take it, or "".
fn clean_contact(v: Option<&Jv>) -> U16 {
    let c = clean(v.and_then(Jv::as_str), CONTACT_MAX);
    if is_email(&c) {
        c
    } else {
        Vec::new()
    }
}

fn text_or_null(t: U16) -> Jv {
    if t.is_empty() {
        Jv::Null
    } else {
        Jv::Str(t)
    }
}

/// `readFounderPageReport`: one report as the node sent it; `None` when it
/// has no form.
pub fn read_report(space_id: &str, node_id: &str, raw: &Jv) -> Option<Jv> {
    if !raw.truthy() || !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let id = match raw.get("id") {
        // /^[0-9a-f-]{36}$/
        Some(Jv::Str(s)) if s.len() == 36 && s.iter().all(|&u| matches!(u, 0x30..=0x39 | 0x61..=0x66 | 0x2D)) => s.clone(),
        _ => return None,
    };
    let received_at = match raw.get("received_at") {
        Some(Jv::Str(s)) if js::parse_iso(&lossy(s)).is_some() => s.clone(),
        _ => return None,
    };
    let empty = Jv::Obj(JsObject::new());
    let t = match raw.get("target") {
        Some(t @ (Jv::Obj(_) | Jv::Arr(_))) => t,
        _ => &empty,
    };
    let kind = match t.get("kind").and_then(Jv::as_str).map(lossy).as_deref() {
        Some(k @ ("block" | "file" | "event")) => k.to_string(),
        _ => "house".to_string(),
    };
    let house = kind == "house";
    let mut target = JsObject::new();
    target.set("kind", Jv::s(&kind));
    target.set("id", if house { Jv::Null } else { text_or_null(clean(t.get("id").and_then(Jv::as_str), 128)) });
    target.set("title", if house { Jv::Null } else { text_or_null(clean(t.get("title").and_then(Jv::as_str), 120)) });
    let reasons = match raw.get("reasons") {
        Some(Jv::Arr(list)) => PAGE_REPORT_REASONS.iter().filter(|r| list.iter().any(|x| x.is_str(r))).map(|r| Jv::s(r)).collect(),
        _ => Vec::new(),
    };
    let mut o = JsObject::new();
    o.set("id", Jv::Str(id));
    o.set("spaceId", Jv::s(space_id));
    o.set("nodeId", Jv::s(node_id));
    o.set("receivedAt", Jv::Str(received_at));
    o.set("target", Jv::Obj(target));
    o.set("quote", Jv::Str(clean(raw.get("quote").and_then(Jv::as_str), 500)));
    o.set("reasons", Jv::Arr(reasons));
    o.set("note", Jv::Str(clean(raw.get("note").and_then(Jv::as_str), 4000)));
    o.set("contact", text_or_null(clean_contact(raw.get("contact"))));
    o.set("name", text_or_null(clean(raw.get("name").and_then(Jv::as_str), 200)));
    o.set("goodFaith", Jv::Bool(matches!(raw.get("good_faith"), Some(Jv::Bool(true)))));
    Some(Jv::Obj(o))
}

/// A kept report the list can hold: an object with its time as text. What
/// else stands in a stored list (`null`, a number, a `receivedAt` that is no
/// string — a broken or foreign write) is skipped when the list is read and
/// falls out at the next store (CEO 3642bt item 1, card 0.134.4): it never
/// makes a later report of the house throw.
pub fn kept_form(v: &Jv) -> bool {
    matches!(v, Jv::Obj(_)) && matches!(v.get("receivedAt"), Some(Jv::Str(_)))
}

/// `readLocalList`: anything but an array is an empty list; entries not of
/// [`kept_form`] are skipped.
pub fn read_list(raw: Option<&str>) -> Vec<Jv> {
    match raw.filter(|r| !r.is_empty()).map(Jv::parse) {
        Some(Some(Jv::Arr(a))) => a.into_iter().filter(kept_form).collect(),
        _ => Vec::new(),
    }
}

/// The house a report belongs to, as the key's runtime part (`${spaceId}`).
pub fn space_of(rep: &Jv) -> String {
    match rep.get("spaceId") {
        Some(Jv::Str(s)) => lossy(s),
        Some(v) => js::js_string(&v.to_value()),
        None => "undefined".into(),
    }
}

/// `storePageReport`'s list: `None` when the id is kept already, or when the
/// report is not of [`kept_form`] (it would break the list's order).
pub fn store(list: Vec<Jv>, rep: Jv) -> Result<Option<Vec<Jv>>, CoreError> {
    if !kept_form(&rep) {
        return Ok(None);
    }
    let list: Vec<Jv> = list.into_iter().filter(kept_form).collect();
    let id = rep.get("id").cloned();
    for x in &list {
        let xid = x.get("id");
        let same = match (xid, &id) {
            (None, None) => true,
            (Some(a), Some(b)) => a.strict_eq(b),
            _ => false,
        };
        if same {
            return Ok(None);
        }
    }
    let mut next = Vec::with_capacity(list.len() + 1);
    next.push(rep);
    next.extend(list);
    if next.len() > 1 {
        // `b.receivedAt.localeCompare(a.receivedAt)`; every entry is of
        // `kept_form` here, so each has its time as text.
        let mut keyed = Vec::with_capacity(next.len());
        for v in next {
            if let Some(Jv::Str(k)) = v.get("receivedAt") {
                keyed.push((k.clone(), v));
            }
        }
        // Newest first; stable, as Array.prototype.sort.
        keyed.sort_by(|(a, _), (b, _)| collate(b, a));
        next = keyed.into_iter().map(|(_, v)| v).collect();
    }
    next.truncate(KEEP_MAX);
    Ok(Some(next))
}

/// The pause between two hand-overs of the page a node asked for (3400u).
#[derive(Debug, Default)]
pub struct AskPause {
    asked_at: BTreeMap<String, i64>,
}

impl AskPause {
    /// Should the page go out now? Marks the time when it should.
    pub fn ask(&mut self, space: &str, now: i64) -> bool {
        let last = self.asked_at.get(space).copied().unwrap_or(0);
        if now - last > ASK_PAUSE_MS {
            self.asked_at.insert(space.to_string(), now);
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cmp::Ordering;
    use crate::jsv::jv::u16s;
    use super::*;

    #[test]
    fn mail_form() {
        for (c, ok) in [("a@b.de", true), ("a@b.c.d", true), ("a@b.c", false), ("a b@c.de", false), ("a@@c.de", false), ("@b.de", false), ("a@.de", false)] {
            assert_eq!(is_email(&u16s(c)), ok, "{c}");
        }
    }

    #[test]
    fn times_collate() {
        assert_eq!(collate(&u16s("2026-10-21T12:00:00.000Z"), &u16s("2026-10-22T00:00:00.000Z")), Ordering::Less);
        assert_eq!(collate(&u16s("a"), &u16s("A")), Ordering::Less);
        assert_eq!(collate(&u16s("A"), &u16s("b")), Ordering::Less);
        assert_eq!(collate(&u16s("."), &u16s("+")), Ordering::Less);
    }
}
