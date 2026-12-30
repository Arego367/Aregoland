//! Who did a shared task, and „Eine Person reicht" (card 5 5.39, 5.41, 5.50;
//! 6659l): one rule for the web and the native apps.
//!
//! * [`done_by`]: the others who did a group task, or one day of its series —
//!   the note „… hat erledigt" on its card. Never the reader; never on a task
//!   taken in turns, which names the one who is up instead.
//! * [`one_enough`]: the task's switch `oneEnough`. The first done finishes it
//!   for everybody, of a series that day alone. Each person's own mark stays
//!   what it is — it says WHO did it — and every device draws the same end
//!   from the marks it holds ([`settled`]): the task's own state and done day
//!   follow them, so whatever reads those reads „done for all". Two who finish
//!   at once, both offline, simply both did it.
//! * Opening it again ([`Session::open_for_all`]) opens it for everybody: every
//!   entry gets „open" at one stamp, later than each done it takes back. The
//!   newest mark of an entry wins as always, so a done from before that comes
//!   in late changes nothing and one after it counts. It travels as the
//!   person's own state with `everyone`; an app that does not know the field
//!   reads that one person's „open".
//! * Where the creator confirms (5.60) only the confirmed done counts, for the
//!   note and for the end.
//!
//! Stamps are compared as text: every app writes them with `toISOString`.

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{self, def, get, or_undef, same, truthy, undef};
use super::members::{has, member_list, member_on, own_member_index, turn_order};
use super::tasks::{key_text, obj, opt_index, position, set, spread_or_empty, Session};

type R<T> = Result<T, CoreError>;

/// Is one person's done enough? Not while the task is taken in turns; never of
/// no task (7053: a task shared with me for the first time has no older state,
/// and reading one refused every new invitation).
pub fn one_enough(task: Option<&Jv>) -> R<bool> {
    let Some(task) = def(task) else { return Ok(false) };
    let task = Some(task);
    Ok(matches!(get(task, "oneEnough")?, Some(Jv::Bool(true))) && !member_list(get(task, "invitedMembers")?)?.is_empty() && turn_order(task)?.is_empty())
}

/// A day's state on the member's entry.
fn mark_on(member: &Jv, day: &Jv) -> R<Option<Jv>> {
    let mark = opt_index(get(Some(member), "occurrences")?, &key_text(Some(day)))?;
    Ok(mark.filter(|m| matches!(m, Jv::Obj(_))))
}

/// When this member did the task, or `day` of its series; `None` = not, or
/// not confirmed yet. A confirmation taken back by a later „open" is none.
pub(super) fn done_at(task: &Jv, member: &Jv, day: Option<&Jv>) -> R<Option<Jv>> {
    let m = Some(member);
    let Some(d) = day else {
        let done = get(m, "status")?.is_some_and(|s| s.is_str("done"));
        return Ok(if done { Some(or_undef(get(m, "updatedAt")?.cloned())) } else { None });
    };
    if truthy(get(Some(task), "requiresApproval")?) && !same(get(m, "deviceId")?, get(Some(task), "invitedBy")?) {
        let ok = opt_index(get(m, "approvedDates")?, &key_text(Some(d)))?.filter(|v| truthy(Some(v)));
        let opened = match mark_on(member, d)? {
            Some(k) if get(Some(&k), "status")?.is_some_and(|s| s.is_str("open")) => get(Some(&k), "updatedAt")?.cloned(),
            _ => None,
        };
        return Ok(ok.filter(|at| !opened.as_ref().is_some_and(|o| js::ge(Some(o), Some(at)))));
    }
    if !member_on(m, Some(d))?.is_some_and(|s| s.is_str("done")) {
        return Ok(None);
    }
    Ok(Some(match mark_on(member, d)? {
        Some(k) => or_undef(get(Some(&k), "updatedAt")?.cloned()),
        None => or_undef(get(m, "updatedAt")?.cloned()),
    }))
}

/// The first done of the task, or of `day` of its series.
pub fn first_done(task: &Jv, day: Option<&Jv>) -> R<Option<Jv>> {
    let mut first: Option<Jv> = None;
    for m in member_list(get(Some(task), "invitedMembers")?)? {
        if let Some(at) = done_at(task, &m, day)? {
            if first.as_ref().is_none_or(|f| js::gt(Some(f), Some(&at))) {
                first = Some(at);
            }
        }
    }
    Ok(first)
}

/// `[{id, name}]`: who else did it, the first one first. Only of a group's
/// task at least two people got.
pub fn done_by(task: &Jv, day: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Vec<Jv>> {
    let members = member_list(get(Some(task), "invitedMembers")?)?;
    if !truthy(get(Some(task), "groupId")?) || members.len() < 2 || !turn_order(Some(task))?.is_empty() {
        return Ok(Vec::new());
    }
    let mut rows: Vec<(Jv, Jv)> = Vec::new();
    for m in &members {
        let id = get(Some(m), "deviceId")?;
        if !truthy(id) || same(id, me) || has(own, id) {
            continue;
        }
        if let Some(at) = done_at(task, m, day)? {
            rows.push((at, obj(vec![("id", or_undef(id.cloned())), ("name", or_undef(get(Some(m), "name")?.cloned()))])));
        }
    }
    // Stable: at one stamp they keep the task's order.
    rows.sort_by(|a, b| {
        if js::gt(Some(&a.0), Some(&b.0)) {
            std::cmp::Ordering::Greater
        } else if js::gt(Some(&b.0), Some(&a.0)) {
            std::cmp::Ordering::Less
        } else {
            std::cmp::Ordering::Equal
        }
    });
    Ok(rows.into_iter().map(|(_, r)| r).collect())
}

/// Every day some member's entry says something about.
pub(super) fn said_days(members: &[Jv]) -> R<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |k: String| {
        if !out.contains(&k) {
            out.push(k);
        }
    };
    for m in members {
        for field in ["occurrences", "approvedDates"] {
            if let Some(Jv::Obj(o)) = def(get(Some(m), field)?) {
                for (k, _) in o.iter() {
                    add(k.to_string());
                }
            }
        }
        // Done before it became a series: that day (6659).
        if get(Some(m), "status")?.is_some_and(|s| s.is_str("done")) {
            if let Some(Jv::Str(at)) = get(Some(m), "updatedAt")? {
                if at.len() >= 10 {
                    add(String::from_utf16_lossy(&at[..10]));
                }
            }
        }
    }
    Ok(out)
}

/// The newest word of the entries on `day`: orders the day between my devices.
fn newest_on(members: &[Jv], day: &Jv) -> R<Option<Jv>> {
    let mut newest: Option<Jv> = None;
    for m in members {
        let ok = opt_index(get(Some(m), "approvedDates")?, &key_text(Some(day)))?;
        let mark = match mark_on(m, day)? {
            Some(k) => get(Some(&k), "updatedAt")?.cloned(),
            None => None,
        };
        for at in [ok, mark].into_iter().flatten() {
            if truthy(Some(&at)) && newest.as_ref().is_none_or(|n| js::gt(Some(&at), Some(n))) {
                newest = Some(at);
            }
        }
    }
    Ok(newest)
}

fn put_map(o: &mut JsObject<Jv>, k: &str, m: JsObject<Jv>) {
    o.set(k, if m.is_empty() { undef() } else { Jv::Obj(m) });
}

/// The task with its own state drawn from the marks of its people, when one of
/// them is enough; any other task as it is.
pub fn settled(task: &Jv) -> R<Jv> {
    if !one_enough(Some(task))? {
        return Ok(task.clone());
    }
    let mut o = task.spread();
    if !truthy(get(Some(task), "recurrence")?) {
        let was = get(Some(task), "status")?.is_some_and(|s| s.is_str("done"));
        match first_done(task, None)? {
            Some(at) if !was => {
                o.set("status", Jv::s("done"));
                o.set("completedAt", at);
                o.set("snoozedUntil", undef());
            }
            None if was => {
                o.set("status", Jv::s("open"));
                o.set("completedAt", undef());
            }
            _ => {}
        }
        return Ok(Jv::Obj(o));
    }
    let members = member_list(get(Some(task), "invitedMembers")?)?;
    let mut completed = spread_or_empty(get(Some(task), "completedDates")?);
    let mut snoozed = spread_or_empty(get(Some(task), "snoozedDates")?);
    let mut stamps = spread_or_empty(get(Some(task), "occStamps")?);
    let mut moved = false;
    for k in said_days(&members)? {
        let day = Jv::s(&k);
        let was = truthy(completed.get(&k));
        let at = match first_done(task, Some(&day))? {
            Some(at) if !was => {
                completed.set(&k, Jv::Num(1.0));
                snoozed.remove(&k);
                Some(at)
            }
            None if was => {
                completed.remove(&k);
                newest_on(&members, &day)?
            }
            _ => continue,
        };
        moved = true;
        if let Some(at) = at.filter(|a| truthy(Some(a))) {
            if !js::ge(stamps.get(&k), Some(&at)) {
                stamps.set(&k, at);
            }
        }
    }
    if moved {
        put_map(&mut o, "completedDates", completed);
        put_map(&mut o, "snoozedDates", snoozed);
        put_map(&mut o, "occStamps", stamps);
    }
    Ok(Jv::Obj(o))
}

/// `next` after its content changed from `prev`: [`settled`]; and when one
/// person was enough before and is not any more, what others finished is mine
/// again, in the state of my own entry.
pub fn switched(prev: Option<&Jv>, next: &Jv, me: Option<&Jv>, own: &[Jv], now: &Jv) -> R<Jv> {
    if one_enough(Some(next))? || !one_enough(prev)? {
        return settled(next);
    }
    let members = member_list(get(Some(next), "invitedMembers")?)?;
    let mine = own_member_index(&members, me, own)?.map(|i| &members[i]);
    let mut o = next.spread();
    if !truthy(get(Some(next), "recurrence")?) {
        let my = match mine {
            Some(m) => get(Some(m), "status")?.cloned(),
            None => None,
        };
        if get(Some(next), "status")?.is_some_and(|s| s.is_str("done")) && !my.as_ref().is_some_and(|s| s.is_str("done")) {
            o.set("status", my.unwrap_or(Jv::s("open")));
            o.set("completedAt", undef());
        }
        return Ok(Jv::Obj(o));
    }
    let mut completed = spread_or_empty(get(Some(next), "completedDates")?);
    let mut stamps = spread_or_empty(get(Some(next), "occStamps")?);
    let days: Vec<String> = completed.iter().map(|(k, _)| k.to_string()).collect();
    for k in days {
        let my = match mine {
            Some(m) => member_on(Some(m), Some(&Jv::s(&k)))?,
            None => None,
        };
        if !my.is_some_and(|s| s.is_str("done")) {
            completed.remove(&k);
            stamps.set(&k, now.clone());
        }
    }
    put_map(&mut o, "completedDates", completed);
    put_map(&mut o, "occStamps", stamps);
    Ok(Jv::Obj(o))
}

/// The entry opened at `at`, unless it already says something later.
pub(super) fn opened(entry: &Jv, day: Option<&Jv>, at: &Jv) -> R<Jv> {
    let said = match day {
        Some(d) => match mark_on(entry, d)? {
            Some(k) => get(Some(&k), "updatedAt")?.cloned(),
            None => None,
        },
        None => get(Some(entry), "updatedAt")?.cloned(),
    };
    if truthy(said.as_ref()) && js::ge(said.as_ref(), Some(at)) {
        return Ok(entry.clone());
    }
    let mut e = entry.spread();
    match day {
        Some(d) => {
            let mut occs = spread_or_empty(get(Some(entry), "occurrences")?);
            occs.set(&key_text(Some(d)), obj(vec![("status", Jv::s("open")), ("updatedAt", at.clone())]));
            e.set("occurrences", Jv::Obj(occs));
            // An entry without days read its whole state for this one (6659).
            if !js::ge(get(Some(entry), "updatedAt")?, Some(at)) {
                e.set("updatedAt", at.clone());
            }
        }
        None => {
            e.set("status", Jv::s("open"));
            e.set("updatedAt", at.clone());
        }
    }
    Ok(Jv::Obj(e))
}

impl Session<'_> {
    /// Opens a task one person's done finished again, for everybody: the task
    /// as stored and the stamp it was opened at. Nothing where it stands open.
    pub(super) fn open_for_all(&mut self, id: Option<&Jv>, day: Option<&Jv>) -> R<Option<(Jv, Jv)>> {
        let mut all = self.load()?;
        let Some(i) = position(&all, id)? else { return Ok(None) };
        let master = all[i].clone();
        if !one_enough(Some(&master))? || first_done(&master, day)?.is_none() {
            return Ok(None);
        }
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        // Later than every done it takes back, also one of a clock that runs ahead.
        let mut said = Vec::new();
        for m in &members {
            said.push(done_at(&master, m, day)?);
        }
        let at = self.stamp_after(&said)?;
        for m in members.iter_mut() {
            *m = opened(m, day, &at)?;
        }
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        set(&mut next, "updatedAt", Some(at.clone()));
        let next = settled(&Jv::Obj(next))?;
        all[i] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.schedule(&next);
        Ok(Some((next, at)))
    }

    /// Who may only look at the task hears from its creator what became of it:
    /// the members do not know them (4115t). Asked of the web and the native
    /// app as the effect `viewers`; nobody else holds their names.
    pub(super) fn tell_viewers(&mut self, task: &Jv) {
        let to = super::task_invitations::viewer_ids(Some(task), None, &[]);
        if !to.is_empty() {
            self.effect("viewers", vec![("task", task.clone()), ("to", Jv::Arr(to))]);
        }
    }
}
