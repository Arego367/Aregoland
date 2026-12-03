//! The local reminder runner's round as the web still decided it until
//! 4460bq (cover 4460; card 5 5.7, 2944d #10/#11/#17, 1029), questions of
//! part `reminders`:
//!
//! * `tickPlan` — what a round does with what is due (`show`) and what leaves
//!   the plan (`drop`, from `due`): nothing when nothing leaves; with push or
//!   reminders switched off everything leaves unshown (else it would fire
//!   late when switched on again); in quiet hours what is shown moves to the
//!   end of the quiet period (Aras' decision) and the rest leaves; otherwise
//!   everything leaves and what is shown fires;
//! * `shownText` — the words of a fired reminder: its own title and text only
//!   where the person lets reminders name the appointment, else the generic
//!   title alone; the in-app notice joins them with a dash.

use std::collections::HashSet;

use crate::js::JsObject;
use crate::jsv::jv::Jv;

use super::js::{def, get, iterate, or_undef, to_str, truthy, R};

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn ids(list: &[Jv]) -> R<Vec<Jv>> {
    list.iter().map(|r| Ok(or_undef(get(Some(r), "eventId")?.cloned()))).collect()
}

fn key(v: &Jv) -> Vec<u16> {
    to_str(Some(v))
}

/// The round's plan (`show`, `drop`, `push`, `reminders`, `quietEnd`).
pub fn tick_plan(a: &Jv) -> R<Jv> {
    let g = |n: &str| def(a.get(n));
    let drop = iterate(g("drop"))?;
    if drop.is_empty() {
        return Ok(obj(vec![("do", Jv::s("none"))]));
    }
    let drop_ids = ids(&drop)?;
    if !(truthy(g("push")) && truthy(g("reminders"))) {
        return Ok(obj(vec![("do", Jv::s("drop")), ("remove", Jv::Arr(drop_ids))]));
    }
    let show = iterate(g("show"))?;
    // `quietEnd !== null`: only a missing end (`null`) lets the round fire.
    if !matches!(a.get("quietEnd"), Some(Jv::Null)) {
        let shown: HashSet<Vec<u16>> = ids(&show)?.iter().filter(|i| matches!(i, Jv::Str(_))).map(key).collect();
        let shown_other: Vec<Jv> = ids(&show)?.into_iter().filter(|i| !matches!(i, Jv::Str(_))).collect();
        let remove: Vec<Jv> = drop_ids
            .into_iter()
            .filter(|i| match i {
                Jv::Str(s) => !shown.contains(s),
                other => !shown_other.iter().any(|o| super::js::same_value_zero(o, other)),
            })
            .collect();
        return Ok(obj(vec![
            ("do", Jv::s("defer")),
            ("remove", Jv::Arr(remove)),
            ("until", or_undef(g("quietEnd").cloned())),
            ("changed", Jv::Bool(!show.is_empty())),
        ]));
    }
    Ok(obj(vec![("do", Jv::s(if show.is_empty() { "drop" } else { "fire" })), ("remove", Jv::Arr(drop_ids))]))
}

/// A fired reminder's words (`text`, `named`, `generic`).
pub fn shown_text(a: &Jv) -> R<Jv> {
    let g = |n: &str| def(a.get(n));
    let named = truthy(g("named"));
    let text = g("text");
    let title = if named { or_undef(get(text, "title")?.cloned()) } else { or_undef(g("generic").cloned()) };
    let body = if named { or_undef(get(text, "body")?.cloned()) } else { Jv::s("") };
    let toast = if body.truthy() {
        let mut t = to_str(Some(&title));
        t.extend(" — ".encode_utf16());
        t.extend(to_str(Some(&body)));
        Jv::Str(t)
    } else {
        title.clone()
    };
    Ok(obj(vec![("title", title), ("body", body), ("toast", toast)]))
}
