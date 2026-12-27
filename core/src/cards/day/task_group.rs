//! What the task page has more of when the task was made in a Kreis group
//! (card 5 5.45, 5.66; 4115t, 4894, 5267x; 4477vv) — moved from
//! `TaskEditorModal.tsx`, so the web and the native app follow one rule.
//!
//! * [`visible_start`]: whether „Für alle in der Gruppe sichtbar" opens on.
//! * [`turns_for`]: „Abwechselnd erledigen" — whether it is offered, who
//!   starts and in which order it goes round.
//!
//! What stays with the caller: who is in the group, which device ids are one
//! person (card 4 `persons`), and the names.

use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{def, get, iterate_or_empty, or_undef, same, truthy, undef};
use super::members::has;
use super::tasks::obj;

type R<T> = Result<T, CoreError>;

/// A new task (none) is seen by everyone in the group; a stored one when it
/// has viewers, or when `left` — the group's people who do not get it — names
/// nobody, so there was nobody to leave out.
///
/// `setter` = who made the task's list without taking part (6894): they see it
/// either way and say nothing of the group.
pub fn visible_start(task: Option<&Jv>, left: Option<&Jv>, setter: Option<&Jv>) -> R<bool> {
    let some = |v: Option<&Jv>| matches!(v, Some(Jv::Arr(a)) if a.iter().any(|x| setter.is_none() || !same(Some(x), setter)));
    Ok(match def(task).filter(|t| !matches!(t, Jv::Null)) {
        Some(t) => some(get(Some(t), "viewers")?) || !some(left),
        None => true,
    })
}

/// `{offered, first, people, order}`: `people` = those of the task (`me` among
/// them only when I do it too), each once; the `order` goes round from
/// `first`, or from the first of them when that one is not in it any more.
/// Offered from two people on.
pub fn turns_for(me: Option<&Jv>, takes_part: bool, people: Option<&Jv>, first: Option<&Jv>) -> R<Jv> {
    let mut all: Vec<Jv> = Vec::new();
    if takes_part && truthy(me) {
        all.push(or_undef(me.cloned()));
    }
    for id in iterate_or_empty(people)? {
        if truthy(Some(&id)) && !has(&all, Some(&id)) {
            all.push(id);
        }
    }
    let listed = all.clone();
    let at = all.iter().position(|id| same(Some(id), first)).unwrap_or(0);
    all.rotate_left(at);
    Ok(obj(vec![
        ("offered", Jv::Bool(all.len() >= 2)),
        ("first", all.first().cloned().unwrap_or_else(undef)),
        ("people", Jv::Arr(listed)),
        ("order", Jv::Arr(all)),
    ]))
}
