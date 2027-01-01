//! What the cards „Aufgaben" and „Listen" of the view „Tag" list (card 5
//! 5.37, 5.50, 5.57), moved from `DayView.tsx` (4477rk) so the web and the
//! native app read one answer: which tasks stand on a day and in which order
//! ([`day_rows`]), each one's own state, whether it is finished for the card
//! and whether a trigger still holds it back, and what a held-back one waits
//! for ([`waiting_on`]), and what a task's card says about it
//! ([`card_facts`], 4477qx). A list with its entries and what each row says
//! is one answer ([`list_rows`], 4477rl). Where a house's tasks stand is
//! [`house_rows`] (4477rd).
//!
//! **On a day** stands a one-off task without a list and without a parent:
//! done ones on the day they were done (the local day of the stamp; an old
//! one without a stamp on its due date), open ones on today when they have no
//! due date or it is reached, a put-off one on today once its day is reached,
//! on another day only by that due date. A series stands by its occurrences;
//! one taken in turns only for the one up, and for its creator (Q1141).
//! Open ones come first, the highest effective priority first; done ones
//! follow in the order of the store.
//!
//! **In a list** stand all its one-off tasks whatever the day, then its
//! series' occurrences of the day, both in the order of the store.
//!
//! What stays with the caller: the stage a group's tasks have in Alltag
//! (`aregoland_task_places` — `takesPart` answers „Nur meine"), the headings
//! and the words.

use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{self, def, get, or_undef, same, truthy};
use super::members::{has, locked, member_list, member_on, own_member_index, turn};
use super::task_together::{done_by, one_enough};
use super::tasks::{self, key_text, obj, opt_index, parse_occ, position, Session};

type R<T> = Result<T, CoreError>;

/// Whose view it is: this device and every id of the same person.
pub struct Me<'a> {
    pub id: Option<&'a Jv>,
    pub own: &'a [Jv],
}

impl Me<'_> {
    /// `isMineId(id)`.
    pub(super) fn is(&self, id: Option<&Jv>) -> bool {
        truthy(id) && (same(id, self.id) || has(self.own, id))
    }

    /// `ownerNotParticipating(task)`: the creator who only set the task.
    pub(super) fn only_set(&self, task: Option<&Jv>, members: &[Jv]) -> R<bool> {
        if members.is_empty() || !self.is(get(task, "invitedBy")?) {
            return Ok(false);
        }
        for m in members {
            if self.is(get(Some(m), "deviceId")?) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// `effectiveStatus(item)`: my own state on it — of a shared one my
    /// entry's (an occurrence carries its day's), of one I only set „done"
    /// once every member is done.
    pub(super) fn status(&self, item: &Jv) -> R<Option<Jv>> {
        let own_status = || -> R<Option<Jv>> { Ok(get(Some(item), "status")?.cloned()) };
        let members = member_list(get(Some(item), "invitedMembers")?)?;
        // Where one person is enough (6659l) the task's own state is everybody's.
        if members.is_empty() || one_enough(Some(item))? {
            return own_status();
        }
        let date = parse_occ(get(Some(item), "id")?)?.map(|(_, d)| Jv::Str(d));
        if let Some(i) = own_member_index(&members, self.id, self.own)? {
            let mine = Some(&members[i]);
            let Some(date) = &date else { return Ok(get(mine, "status")?.cloned()) };
            // Only a member's done waits for the creator (5.60, audit P8-1).
            if truthy(get(Some(item), "requiresApproval")?) && !self.is(get(Some(item), "invitedBy")?) {
                let ok = opt_index(get(mine, "approvedDates")?, &key_text(Some(date)))?;
                return Ok(Some(Jv::s(if truthy(ok.as_ref()) { "done" } else { "open" })));
            }
            return own_status();
        }
        for m in &members {
            if !member_on(Some(m), date.as_ref())?.is_some_and(|s| s.is_str("done")) {
                return Ok(Some(Jv::s("open")));
            }
        }
        Ok(Some(Jv::s("done")))
    }

    /// Are the buttons of this task, or of the `day` of its series, this
    /// person's (4477qy; `acts` of [`Session::card_facts`])?
    pub(super) fn acts(&self, master: &Jv, day: Option<&Jv>) -> R<bool> {
        let m = Some(master);
        let up = match day {
            Some(d) if truthy(get(m, "turns")?) => turn(m, Some(d))?,
            _ => None,
        };
        let viewer = matches!(get(m, "viewer")?, Some(Jv::Bool(true)));
        if viewer || truthy(get(m, "revoked")?) {
            return Ok(false);
        }
        let mine = !locked(m, self.id, self.own)?;
        let only_set = self.only_set(m, &member_list(get(m, "invitedMembers")?)?)?;
        let up_is_me = match &up {
            Some(t) => self.is(get(Some(t), "up")?),
            None => true,
        };
        Ok((!only_set || (up.is_some() && mine)) && (up_is_me || mine))
    }

    /// `isFinishedForCard(item)`: done or called off — but a habit counted
    /// without a „Wie oft am Tag" stays and counts on, and a day taken in
    /// turns is finished when the one up did it.
    fn finished(&self, item: &Jv, master: &Jv) -> R<bool> {
        if truthy(get(Some(item), "cancelledAt")?) {
            return Ok(true);
        }
        if multi_tap(master)? && tasks::ticks_needed(Some(master))? <= 1.0 {
            return Ok(false);
        }
        if let (Some((_, date)), true) = (parse_occ(get(Some(item), "id")?)?, truthy(get(Some(master), "turns")?)) {
            if let Some(t) = turn(Some(master), Some(&Jv::Str(date)))? {
                return Ok(truthy(get(Some(&t), "done")?));
            }
        }
        Ok(self.status(item)?.is_some_and(|s| s.is_str("done")))
    }
}

/// `isMultiTapTask(master)`: the card counts taps.
fn multi_tap(master: &Jv) -> R<bool> {
    if !matches!(get(Some(master), "allowMultiTap")?, Some(Jv::Bool(true))) || !member_list(get(Some(master), "invitedMembers")?)?.is_empty() {
        return Ok(false);
    }
    Ok(truthy(get(Some(master), "recurrence")?) || tasks::ticks_needed(Some(master))? > 1.0)
}

/// `ownEntryOf(master)?.pendingApproval` of an approval task, of the shown
/// day for a series: my own report still waiting for its creator.
fn waits_for_approval(master: &Jv, members: &[Jv], day: &Jv, me: &Me) -> R<bool> {
    if !truthy(get(Some(master), "requiresApproval")?) || members.is_empty() {
        return Ok(false);
    }
    let Some(i) = own_member_index(members, me.id, me.own)? else { return Ok(false) };
    let mine = Some(&members[i]);
    if truthy(get(Some(master), "recurrence")?) {
        return Ok(truthy(opt_index(get(mine, "pendingApprovals")?, &key_text(Some(day)))?.as_ref()));
    }
    Ok(truthy(get(mine, "pendingApproval")?))
}

/// `taskDeadlinePassed(task)` (5267w): a one-off task not done by those who
/// do it, once its due day (moved with „Verschieben": the new one) + „Bis"
/// is reached; `now` is this device's wall clock as `YYYY-MM-DDTHH:MM`.
fn deadline_passed(task: &Jv, members: &[Jv], now: &Jv) -> R<bool> {
    let task = Some(task);
    let (due, bis) = (get(task, "dueDate")?, get(task, "dueTime")?);
    if !truthy(due) || truthy(get(task, "recurrence")?) || truthy(get(task, "cancelledAt")?) {
        return Ok(false);
    }
    let Some(Jv::Str(bis)) = def(bis) else { return Ok(false) };
    let hhmm = String::from_utf16_lossy(bis);
    let valid = hhmm.len() == 5
        && hhmm.split_once(':').is_some_and(|(h, m)| {
            let digits = |t: &str| t.len() == 2 && t.bytes().all(|b| b.is_ascii_digit());
            digits(h) && digits(m) && h < "24" && m < "60"
        });
    if !valid {
        return Ok(false);
    }
    let is = |v: Option<&Jv>, s: &str| v.is_some_and(|x| x.is_str(s));
    let one = one_enough(task)?;
    let mut done = !members.is_empty() && !one;
    for m in members {
        done = done && is(get(Some(m), "status")?, "done");
    }
    if done || ((members.is_empty() || one) && is(get(task, "status")?, "done")) {
        return Ok(false);
    }
    let mut at = tasks::slice10(due)?;
    let until = get(task, "snoozedUntil")?;
    if is(get(task, "status")?, "snoozed") && truthy(until) {
        let moved = tasks::slice10(until)?;
        if js::gt(Some(&moved), Some(&at)) {
            at = moved;
        }
    }
    let mut at = js::to_str(Some(&at));
    at.push(u16::from(b'T'));
    at.extend_from_slice(bis);
    Ok(js::ge(Some(now), Some(&Jv::Str(at))))
}

/// The task an item stands for: a series' master, else itself.
fn master_of<'b>(item: &'b Jv, all: &'b [Jv]) -> R<&'b Jv> {
    let id = get(Some(item), "id")?.cloned();
    let id = match parse_occ(id.as_ref())? {
        Some((m, _)) => Some(Jv::Str(m)),
        None => id,
    };
    Ok(position(all, id.as_ref())?.map_or(item, |i| &all[i]))
}

/// The state a list's row shows (`ItemRow`): of a shared task my own entry's,
/// of one I only set or only look at „done" once everybody is. A series with
/// approval is done on its day when the creator said so (5.60, 11.24); its
/// creator who takes part reads it like any shared series (P8-1).
pub(super) fn row_status(item: &Jv, master: &Jv, members: &[Jv], me: &Me) -> R<Option<Jv>> {
    let (it, m) = (Some(item), Some(master));
    if members.is_empty() || one_enough(m)? {
        return Ok(get(it, "status")?.cloned());
    }
    let state = |done: bool| -> R<Option<Jv>> { Ok(Some(Jv::s(if done { "done" } else { "open" }))) };
    let occ = parse_occ(get(it, "id")?)?.map(|(_, d)| Jv::Str(d));
    let by = get(m, "invitedBy")?;
    let watching = me.only_set(m, members)? || matches!(get(m, "viewer")?, Some(Jv::Bool(true)));
    let approved = |member: &Jv, date: &Jv| -> R<bool> {
        Ok(truthy(opt_index(get(Some(member), "approvedDates")?, &key_text(Some(date)))?.as_ref()))
    };
    if let (Some(date), true) = (&occ, truthy(get(m, "requiresApproval")?)) {
        if watching {
            let (mut asked, mut done) = (false, true);
            for x in members {
                if !same(get(Some(x), "deviceId")?, by) {
                    asked = true;
                    done = done && approved(x, date)?;
                }
            }
            return state(asked && done);
        }
        if !me.is(by) {
            return state(match own_member_index(members, me.id, me.own)? {
                Some(i) => approved(&members[i], date)?,
                None => false,
            });
        }
    }
    if watching {
        let mut done = true;
        for x in members {
            done = done && member_on(Some(x), occ.as_ref())?.is_some_and(|s| s.is_str("done"));
        }
        return state(done);
    }
    if occ.is_some() {
        return Ok(get(it, "status")?.cloned());
    }
    let mine = match own_member_index(members, me.id, me.own)? {
        Some(i) => def(get(Some(&members[i]), "status")?).filter(|s| !matches!(s, Jv::Null)).cloned(),
        None => None,
    };
    Ok(match mine {
        Some(s) => Some(s),
        None => get(m, "status")?.cloned(),
    })
}

/// What I may do to a house's task where it stands in Alltag (card 6 6.34b),
/// the first one as the main button — as on its card in the house: nothing to
/// one that is not mine to do or is over. An open one is accepted or declined;
/// one in progress is done, where its creator confirms that (4894) it is
/// reported or the report is taken back, and one that asks for a proof is
/// finished in the house only.
fn house_presses(task: &Jv, me: &[Jv]) -> R<Vec<&'static str>> {
    let task = Some(task);
    let mine = js::iterate_or_empty(get(task, "assignedTo")?)?.iter().any(|id| has(me, Some(id)));
    let status = get(task, "status")?;
    let is = |s: &str| status.is_some_and(|v| v.is_str(s));
    Ok(if !mine {
        vec![]
    } else if is("open") {
        vec!["accept", "decline"]
    } else if !is("in_progress") || truthy(get(task, "proofRequired")?) {
        vec![]
    } else if !truthy(get(task, "requiresApproval")?) || has(me, get(task, "createdBy")?) {
        vec!["done"]
    } else if truthy(get(task, "reportedAt")?) {
        vec!["withdraw"]
    } else {
        vec!["report"]
    })
}

/// A task or list whose sendings are mine to follow (0.1.68, 4477vi): others
/// are on it, its content is mine and nobody withdrew it — `{id, members}`
/// with the members' device ids, else null.
pub fn shared_by_me(item: Option<&Jv>, me: &Me) -> R<Jv> {
    let members = member_list(get(item, "invitedMembers")?)?;
    if members.is_empty() || truthy(get(item, "revoked")?) || locked(item, me.id, me.own)? {
        return Ok(Jv::Null);
    }
    let mut ids = Vec::with_capacity(members.len());
    for m in &members {
        ids.extend(get(Some(m), "deviceId")?.filter(|d| truthy(Some(d))).cloned());
    }
    Ok(obj(vec![("id", or_undef(get(item, "id")?.cloned())), ("members", Jv::Arr(ids))]))
}

impl Session<'_> {
    /// Does a one-off task stand on `day`?
    fn on_day(&mut self, t: &Jv, day: &Jv, is_today: bool, me: &Me) -> R<bool> {
        let members = member_list(get(Some(t), "invitedMembers")?)?;
        // The creator who takes no part never gets the master's state: done is
        // when all members are, on the last one's stamp (5.66, audit P8-4).
        let only_set = me.only_set(Some(t), &members)? && !one_enough(Some(t))?;
        let status = if only_set { me.status(t)? } else { get(Some(t), "status")?.cloned() };
        let is = |s: &str| status.as_ref().is_some_and(|x| x.is_str(s));
        let due = get(Some(t), "dueDate")?.cloned();
        if is("done") {
            let stamp = if only_set {
                let mut last: Option<(f64, Option<Jv>)> = None;
                for m in &members {
                    let s = get(Some(m), "updatedAt")?.cloned();
                    let at = self.clock.parse(&js::to_str(s.as_ref()));
                    if last.as_ref().is_none_or(|(l, _)| at > *l) {
                        last = Some((at, s));
                    }
                }
                last.and_then(|(_, s)| s)
            } else {
                tasks::stamp_of(Some(t))?
            };
            if !truthy(stamp.as_ref()) {
                return Ok(same(due.as_ref(), Some(day)));
            }
            return Ok(self.clock.day(&js::to_str(stamp.as_ref())).is_some_and(|d| same(Some(&d), Some(day))));
        }
        if !is_today {
            return Ok(same(due.as_ref(), Some(day)));
        }
        if is("open") {
            return Ok(!truthy(due.as_ref()) || js::le(due.as_ref(), Some(day)));
        }
        let until = get(Some(t), "snoozedUntil")?;
        Ok(is("snoozed") && truthy(until) && js::le(Some(&tasks::slice10(until)?), Some(day)))
    }

    /// The rows of the card „Aufgaben" on `day`, or of the list `list_id`:
    /// `[{item, status, finished, visible, takesPart}]`.
    pub fn day_rows(&mut self, all: &[Jv], day: &Jv, today: &Jv, list_id: Option<&Jv>, events: Option<&Jv>, me: &Me) -> R<Vec<Jv>> {
        let is_today = same(Some(day), Some(today));
        let in_list = truthy(list_id);
        let mut items: Vec<Jv> = Vec::new();
        let mut series: Vec<Jv> = Vec::new();
        for t in all {
            let list = get(Some(t), "listId")?;
            let here = if in_list { same(list, list_id) } else { !truthy(list) };
            if !here || truthy(get(Some(t), "parentTaskId")?) {
                continue;
            }
            if truthy(get(Some(t), "recurrence")?) {
                series.push(t.clone());
            } else if in_list || self.on_day(t, day, is_today, me)? {
                items.push(t.clone());
            }
        }
        for occ in tasks::expand(Some(&Jv::Arr(series)), Some(day), Some(day))? {
            if !in_list {
                let master = master_of(&occ, all)?;
                if truthy(get(Some(master), "turns")?) && locked(Some(master), me.id, me.own)? {
                    if let Some(t) = turn(Some(master), Some(day))? {
                        if !me.is(get(Some(&t), "up")?) {
                            continue;
                        }
                    }
                }
            }
            items.push(occ);
        }
        if !in_list {
            let mut open: Vec<(f64, Jv)> = Vec::new();
            let mut done: Vec<Jv> = Vec::new();
            for item in items {
                if me.status(&item)?.is_some_and(|s| s.is_str("done")) {
                    done.push(item);
                } else {
                    open.push((tasks::priority(Some(master_of(&item, all)?), Some(today))?, item));
                }
            }
            // Stable: equal priorities keep the order they came in.
            open.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
            items = open.into_iter().map(|(_, i)| i).chain(done).collect();
        }
        let mut rows = Vec::with_capacity(items.len());
        for item in items {
            let master = master_of(&item, all)?.clone();
            let members = member_list(get(Some(&master), "invitedMembers")?)?;
            let takes_part = members.is_empty() || own_member_index(&members, me.id, me.own)?.is_some();
            let status = or_undef(me.status(&item)?);
            let finished = me.finished(&item, &master)?;
            let visible = self.visible(Some(&master), all, day, events)?;
            rows.push(obj(vec![
                ("item", item),
                ("status", status),
                ("finished", Jv::Bool(finished)),
                ("visible", Jv::Bool(visible)),
                ("takesPart", Jv::Bool(takes_part)),
            ]));
        }
        Ok(rows)
    }

    /// Where the tasks of the person's houses stand (4698, 4894u): each of
    /// `houses` is `{id, stage, me, mine, all, own}` — the stage set for it in
    /// Alltag, my ids in it, its tasks assigned to me and all of them, and this
    /// device's own choices per task id (`{listId, timeBlockId, dependsOn}`). „Nur meine"
    /// (`mine`) shows those assigned to me, „Alle" (`all`) every one, without
    /// a stage none; done ones stand in the house only. One whose own „Wartet
    /// auf …" is not met on `day` is left out, whatever day it is due. The
    /// answer in the given order: `[{house, id, listId, timeBlockId, presses}]`,
    /// with a `listId` only while that list exists — then it stands in its card;
    /// `presses` = what I may do to it there ([`house_presses`]).
    pub fn house_rows(&mut self, houses: &[Jv], all: &[Jv], lists: &[Jv], day: &Jv, events: Option<&Jv>) -> R<Vec<Jv>> {
        let mut rows = Vec::new();
        for h in houses {
            let h = Some(h);
            let stage = get(h, "stage")?;
            let from = if stage.is_some_and(|s| s.is_str("mine")) {
                "mine"
            } else if stage.is_some_and(|s| s.is_str("all")) {
                "all"
            } else {
                continue;
            };
            let (house, own) = (or_undef(get(h, "id")?.cloned()), get(h, "own")?);
            let me = js::iterate_or_empty(get(h, "me")?)?;
            for t in js::iterate(get(h, from)?)? {
                if get(Some(&t), "status")?.is_some_and(|s| s.is_str("done")) {
                    continue;
                }
                let id = get(Some(&t), "id")?.cloned();
                let choice = opt_index(own, &key_text(id.as_ref()))?;
                let choice = choice.as_ref().filter(|c| truthy(Some(c)));
                let waits = match choice {
                    Some(_) => get(choice, "dependsOn")?.filter(|d| truthy(Some(d))),
                    None => None,
                };
                if let Some(deps) = waits {
                    let task = obj(vec![("id", or_undef(id.clone())), ("dependsOn", deps.clone())]);
                    if !self.visible(Some(&task), all, day, events)? {
                        continue;
                    }
                }
                let (list, block) = match choice {
                    Some(_) => (get(choice, "listId")?, get(choice, "timeBlockId")?),
                    None => (None, None),
                };
                let list = if truthy(list) && position(lists, list)?.is_some() { list } else { None };
                rows.push(obj(vec![
                    ("house", house.clone()),
                    ("id", or_undef(id)),
                    ("listId", or_undef(list.cloned())),
                    ("timeBlockId", or_undef(block.cloned())),
                    ("presses", Jv::Arr(house_presses(&t, &me)?.into_iter().map(Jv::s).collect())),
                ]));
            }
        }
        Ok(rows)
    }

    /// What a held-back task still waits for (805), in the order of its
    /// triggers: `{k: "event", title, date}`, `{k: "days", title, count}`
    /// (days left), `{k: "times", title, count}` (completions left, from 2)
    /// or `{k: "task", title}`. A source that is gone is left out.
    pub fn waiting_on(&mut self, task: Option<&Jv>, all: &[Jv], today: &Jv, events: &[Jv]) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        for dep in tasks::dependencies(task)? {
            if self.dep_met(&dep, all, today, events)? {
                continue;
            }
            let ev_id = get(Some(&dep), "sourceEventId")?;
            if truthy(ev_id) {
                let Some(i) = position(events, ev_id)? else { continue };
                let ev = Some(&events[i]);
                let date = match def(get(Some(&dep), "sourceEventDate")?) {
                    None | Some(Jv::Null) => get(ev, "date")?.cloned(),
                    Some(d) => Some(d.clone()),
                };
                out.push(obj(vec![("k", Jv::s("event")), ("title", or_undef(get(ev, "title")?.cloned())), ("date", or_undef(date))]));
                continue;
            }
            let Some(i) = position(all, get(Some(&dep), "sourceTaskId")?)? else { continue };
            let source = &all[i];
            let title = or_undef(get(Some(source), "title")?.cloned());
            let part = |k: &str, count: f64| obj(vec![("k", Jv::s(k)), ("title", title.clone()), ("count", Jv::Num(count))]);
            let alone = || obj(vec![("k", Jv::s("task")), ("title", title.clone())]);
            let above_zero = |v: Option<&Jv>| !matches!(def(v), None | Some(Jv::Null)) && js::gt(v, Some(&Jv::Num(0.0)));
            if above_zero(get(Some(&dep), "intervalDays")?) {
                let from = tasks::dep_visible_date(&dep, source)?;
                let left = match from {
                    Some(d) => tasks::parse_midnight(&js::to_str(Some(&d))) - tasks::parse_midnight(&js::to_str(Some(today))),
                    None => f64::NAN,
                };
                out.push(if left.is_nan() { alone() } else { part("days", (left / tasks::DAY_MS).ceil().max(1.0)) });
                continue;
            }
            let threshold = get(Some(&dep), "threshold")?;
            let wanted = if above_zero(threshold) { js::to_num(threshold) } else { 1.0 };
            let since = get(Some(&dep), "lastResolvedAt")?;
            let since = if truthy(since) { Some(tasks::slice10(since)?) } else { None };
            let counted = get(Some(source), "completedDates")?;
            let mut have = 0.0;
            if truthy(counted) {
                for (date, count) in tasks::entries(counted) {
                    if since.as_ref().is_some_and(|a| js::le(Some(&Jv::s(&date)), Some(a))) {
                        continue;
                    }
                    have += js::to_num(Some(&count));
                }
            } else if get(Some(source), "status")?.is_some_and(|s| s.is_str("done")) {
                have = 1.0;
            }
            let missing = (wanted - have).max(1.0);
            out.push(if missing > 1.0 { part("times", missing) } else { alone() });
        }
        Ok(out)
    }

    /// What the card of `item` says beside its title on `day` (4477qx):
    /// `{series, count, locked, onlySet, viewOnly, shared, acts, byApproval, withdrawn, pending, reports, isNew, turn, late,
    /// stamp, calledOffBy, subs, subsDone}` — a series' occurrence, the taps of a counted habit (0 = not counted),
    /// content that is somebody else's, a task I only set, one I only look
    /// at, my report waiting for its creator, a trigger that let it go today,
    /// who is up (`{up, next}`), its „Bis" missed (told to its creator only),
    /// when it was finished, who else called it off (`{id, name}`), its open
    /// sub-tasks and how many are done. `shared`: others are on it; `acts`:
    /// its buttons are this person's (4477qy) — not of a task I only set or
    /// only look at, of a withdrawn one, nor while somebody else is up; the
    /// creator of one taken in turns always has them. `byApproval`: a done
    /// goes through the approval — I report it to its creator, or as its
    /// creator tick for the one who is up (4477uq). `withdrawn`: its creator
    /// deleted it or took me out and I have not decided yet — `{id, origin}`,
    /// `id` the stored task's, a series' occurrence names its series (4477ur).
    /// `sends`: [`shared_by_me`] of the stored task. `reports`: what I have to
    /// check on `day` as its creator (`own_answer.rs` `waiting_reports`).
    /// `doneBy`: who else of a group did it, of a series on the item's day —
    /// `[{id, name}]`, the first one first; none on one called off.
    /// `oneEnough`: the first done finishes it for everybody (6659l).
    #[allow(clippy::too_many_arguments)]
    pub fn card_facts(&mut self, item: &Jv, all: &[Jv], day: &Jv, today: &Jv, now: &Jv, events: Option<&Jv>, me: &Me) -> R<Jv> {
        let master = master_of(item, all)?.clone();
        let m = Some(&master);
        let members = member_list(get(m, "invitedMembers")?)?;
        let occ = parse_occ(get(Some(item), "id")?)?.map(|(_, d)| Jv::Str(d));
        let count = if multi_tap(&master)? {
            js::to_num(opt_index(get(m, "completedDates")?, &key_text(Some(day)))?.or(Some(Jv::Num(0.0))).as_ref())
        } else {
            0.0
        };
        let locked = locked(m, me.id, me.own)?;
        let is_new = same(Some(day), Some(today))
            && !tasks::dependencies(m)?.is_empty()
            && same(self.became_visible(m, all, events)?.as_ref(), Some(today));
        let turn = match (&occ, truthy(get(m, "turns")?)) {
            (Some(date), true) => turn(m, Some(date))?,
            _ => None,
        };
        let only_set = me.only_set(m, &members)?;
        let viewer = matches!(get(m, "viewer")?, Some(Jv::Bool(true)));
        let up_is_me = match &turn {
            Some(t) => me.is(get(Some(t), "up")?),
            None => true,
        };
        let acts = me.acts(&master, occ.as_ref())?;
        let by_approval = super::own_answer::reports(m, me)? || (turn.is_some() && !up_is_me && !locked);
        let called_off = get(Some(item), "cancelledAt")?;
        let stamp = match &occ {
            _ if truthy(called_off) => called_off.cloned(),
            Some(date) => opt_index(get(m, "occStamps")?, &key_text(Some(date)))?,
            None => get(Some(item), "completedAt")?.cloned(),
        };
        let id = or_undef(get(m, "id")?.cloned());
        let withdrawn = match get(m, "revoked")? {
            Some(r) if truthy(Some(r)) => obj(vec![("id", id.clone()), ("origin", or_undef(get(Some(r), "origin")?.cloned()))]),
            _ => Jv::Null,
        };
        let sends = shared_by_me(m, me)?;
        let (mut subs, mut subs_done) = (Vec::new(), 0.0);
        for t in all {
            if !same(get(Some(t), "parentTaskId")?, Some(&id)) {
                continue;
            }
            if get(Some(t), "status")?.is_some_and(|s| s.is_str("done")) {
                subs_done += 1.0;
            } else {
                subs.push(t.clone());
            }
        }
        let mark_key = occ.as_ref().map_or(tasks::CANCEL_MARK_ONE_OFF.to_string(), |d| key_text(Some(d)));
        let mark = if truthy(called_off) { opt_index(get(m, "cancelMarks")?, &mark_key)? } else { None };
        let by = match &mark {
            Some(k) if truthy(mark.as_ref()) && !truthy(get(Some(k), "lifted")?) && !me.is(get(Some(k), "by")?) => obj(vec![
                ("id", or_undef(get(Some(k), "by")?.cloned())),
                ("name", or_undef(get(Some(k), "name")?.cloned())),
            ]),
            _ => Jv::Null,
        };
        Ok(obj(vec![
            ("series", Jv::Bool(occ.is_some())),
            ("count", Jv::Num(count)),
            ("locked", Jv::Bool(locked)),
            ("onlySet", Jv::Bool(only_set)),
            ("viewOnly", Jv::Bool(viewer)),
            ("shared", Jv::Bool(!members.is_empty())),
            ("acts", Jv::Bool(acts)),
            ("byApproval", Jv::Bool(by_approval)),
            ("withdrawn", withdrawn),
            ("sends", sends),
            ("pending", Jv::Bool(waits_for_approval(&master, &members, day, me)?)),
            ("reports", Jv::Arr(super::own_answer::waiting_reports(m, Some(day), me)?)),
            ("oneEnough", Jv::Bool(one_enough(m)?)),
            ("doneBy", Jv::Arr(if truthy(called_off) { Vec::new() } else { done_by(&master, occ.as_ref(), me.id, me.own)? })),
            ("isNew", Jv::Bool(is_new)),
            ("turn", turn.unwrap_or(Jv::Null)),
            ("late", Jv::Bool(!locked && deadline_passed(&master, &members, now)?)),
            ("stamp", or_undef(stamp)),
            ("calledOffBy", by),
            ("subs", Jv::Arr(subs)),
            ("subsDone", Jv::Num(subs_done)),
        ]))
    }

    /// The list `list_id` with what each row says (4477rl): the rows of
    /// [`Self::day_rows`], each with `entry` and its sub-entries `subs`, done
    /// ones too, in the order of the store. An entry is [`Self::card_facts`]
    /// with `item`, `state` (the row's own, [`row_status`]), `until` (put off
    /// to) and `members` (`{id, name, status}` on that day).
    #[allow(clippy::too_many_arguments)]
    pub fn list_rows(&mut self, all: &[Jv], day: &Jv, today: &Jv, now: &Jv, list_id: Option<&Jv>, events: Option<&Jv>, me: &Me) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        for mut row in self.day_rows(all, day, today, list_id, events, me)? {
            let Some(item) = get(Some(&row), "item")?.cloned() else { continue };
            let master_id = or_undef(get(Some(master_of(&item, all)?), "id")?.cloned());
            let mut subs = Vec::new();
            for t in all {
                if same(get(Some(t), "parentTaskId")?, Some(&master_id)) {
                    subs.push(self.list_entry(t, all, day, today, now, events, me)?);
                }
            }
            let entry = self.list_entry(&item, all, day, today, now, events, me)?;
            if let Jv::Obj(o) = &mut row {
                o.set("entry", entry);
                o.set("subs", Jv::Arr(subs));
            }
            out.push(row);
        }
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    fn list_entry(&mut self, item: &Jv, all: &[Jv], day: &Jv, today: &Jv, now: &Jv, events: Option<&Jv>, me: &Me) -> R<Jv> {
        let master = master_of(item, all)?;
        let members = member_list(get(Some(master), "invitedMembers")?)?;
        let occ = parse_occ(get(Some(item), "id")?)?.map(|(_, d)| Jv::Str(d));
        let state = row_status(item, master, &members, me)?;
        let until = if state.as_ref().is_some_and(|s| s.is_str("snoozed")) {
            let own = get(Some(item), "snoozedUntil")?;
            if truthy(own) { own.cloned() } else { get(Some(master), "snoozedUntil")?.cloned() }
        } else {
            None
        };
        let mut people = Vec::with_capacity(members.len());
        for m in &members {
            people.push(obj(vec![
                ("id", or_undef(get(Some(m), "deviceId")?.cloned())),
                ("name", or_undef(get(Some(m), "name")?.cloned())),
                ("status", or_undef(member_on(Some(m), occ.as_ref())?)),
            ]));
        }
        let mut entry = self.card_facts(item, all, day, today, now, events, me)?;
        if let Jv::Obj(o) = &mut entry {
            o.set("item", item.clone());
            o.set("state", or_undef(state));
            o.set("until", or_undef(until));
            o.set("members", Jv::Arr(people));
        }
        Ok(entry)
    }
}
