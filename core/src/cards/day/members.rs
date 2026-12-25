//! A shared task's members and approvals in the task store (card 5 5.60,
//! 5.66, 1108d, 1967a/f, 2944 e4/e5/e6/e9, 11.24, audit P8-3), moved from
//! `src/app/lib/tasks.ts` (3897q). The writers run on the task store's session
//! (`tasks.rs`): the same overlay, effects and platform answers.
//!
//! * **Mine.** My entry is found account-wide: the entry under this device's
//!   id, else one of my own devices' (the adapter hands in `own`, the own
//!   device ids — card 2's identity, linked devices and profiles); it keeps the
//!   id it was invited under.
//! * **A member's day.** On a series with a date the member's own mark counts
//!   (missing = open); an older entry without marks answers task-wide.
//! * **What arrives** is the answering PERSON's: every entry whose device is
//!   the answering one or proven to be the same person on this line (card 4's
//!   index, asked with `{need}` kind `proven`); an unknown sender joins only as
//!   a member of the task's list. Last write wins per entry and per occurrence
//!   (`Date.parse` of the stamps — they come from other devices — asked with
//!   `{need}` kind `parse`); a foreign state never bumps the own master stamp.
//! * **Approvals** (5.60): reporting sets the pending state (per occurrence on
//!   a series); a report that arrives bumps the master only on the creator's
//!   account (so its own devices see it); the creator's decision is stamped
//!   after the member's clock (2944 e4); a decision that arrives counts only
//!   from the creator's ACCOUNT, read from the line (1967f).
//!
//! What stays on the web: `ownDeviceIds()` itself (card 2's identity and the
//! profiles registry; the group call's ring gate reads it at start).

use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::CoreError;

use super::js::{def, get, or_undef, same, same_value_zero, to_num, to_str, truthy, undef};
use super::task_together::{one_enough, opened, settled};
use super::tasks::{is_ymd_shape, key_text, obj, opt_index, parse_occ, position, set, spread_or_empty, Session};

type R<T> = Result<T, CoreError>;

pub(crate) fn has(own: &[Jv], id: Option<&Jv>) -> bool {
    let id = or_undef(id.cloned());
    own.iter().any(|o| same_value_zero(o, &id))
}

/// `(members ?? []).slice()` — only an array has `slice`'s list.
pub(crate) fn member_list(v: Option<&Jv>) -> R<Vec<Jv>> {
    match def(v) {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(_) => Err(type_error("members.findIndex is not a function")),
    }
}

/// `ownMemberIndex(members, myDeviceId, own)`.
pub fn own_member_index(members: &[Jv], me: Option<&Jv>, own: &[Jv]) -> R<Option<usize>> {
    for (i, m) in members.iter().enumerate() {
        if same(get(Some(m), "deviceId")?, me) {
            return Ok(Some(i));
        }
    }
    for (i, m) in members.iter().enumerate() {
        let id = get(Some(m), "deviceId")?;
        if truthy(id) && has(own, id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// 5267x „Abwechselnd erledigen" (card 0.1.119, Aras Q1097/Q1141/Q1142): the
/// order of the people who take turns — `turns.order`, device ids of the
/// task's members, the first one starts. Fewer than two: no turns.
pub fn turn_order(task: Option<&Jv>) -> R<Vec<Jv>> {
    let turns = get(task, "turns")?;
    if !matches!(def(turns), Some(Jv::Obj(_))) {
        return Ok(Vec::new());
    }
    let Some(Jv::Arr(order)) = def(get(turns, "order")?) else { return Ok(Vec::new()) };
    let mut out: Vec<Jv> = Vec::new();
    for id in order {
        if matches!(id, Jv::Str(s) if !s.is_empty()) && !out.iter().any(|o| same_value_zero(o, id)) {
            out.push(id.clone());
        }
    }
    Ok(if out.len() >= 2 { out } else { Vec::new() })
}

/// 5267x: did `who` do the occurrence on `date` — their own done mark, or
/// the creator's tick for them (an approval mark on their entry, Q1142)?
fn turn_done(task: Option<&Jv>, who: &Jv, date: &Jv) -> R<bool> {
    for m in member_list(get(task, "invitedMembers")?)? {
        if !same(get(Some(&m), "deviceId")?, Some(who)) {
            continue;
        }
        if member_on(Some(&m), Some(date))?.is_some_and(|s| s.is_str("done")) {
            return Ok(true);
        }
        return Ok(truthy(opt_index(get(Some(&m), "approvedDates")?, &key_text(Some(date)))?.as_ref()));
    }
    Ok(false)
}

/// 5267x: who is up on `date` and who comes after — the turn passes on only
/// when the one up did their occurrence (Q1097: „Erst wenn die Aufgabe
/// erledigt ist, ist die nächste dran"), so a missed day keeps it with them.
/// Every device computes it from the done marks it already holds; nothing
/// is sent for it. `None` without turns, without a series or without a due
/// date. A date between occurrences answers for the next one; `done` says
/// whether the one up did the occurrence on `date` itself.
pub fn turn(task: Option<&Jv>, date: Option<&Jv>) -> R<Option<Jv>> {
    let order = turn_order(task)?;
    let (rule, due) = (get(task, "recurrence")?, get(task, "dueDate")?);
    if order.is_empty() || !truthy(rule) || !truthy(due) || !truthy(date) {
        return Ok(None);
    }
    let n = order.len();
    let mut i = 0usize;
    let mut done = false;
    let dates = super::rrule::expand(due, rule, due, date, None)?;
    for d in dates.iter().take(5000) {
        let up = &order[i % n];
        if same_value_zero(d, date.unwrap_or(&Jv::Null)) {
            // The day itself: is it done by the one up (the card shows it done)?
            done = turn_done(task, up, d)?;
            break;
        }
        if turn_done(task, up, d)? {
            i += 1;
        }
    }
    Ok(Some(obj(vec![("up", order[i % n].clone()), ("next", order[(i + 1) % n].clone()), ("done", Jv::Bool(done))])))
}

/// `memberStatusOn(member, date)`.
pub fn member_on(member: Option<&Jv>, date: Option<&Jv>) -> R<Option<Jv>> {
    let occ = get(member, "occurrences")?;
    if truthy(date) && truthy(occ) {
        let mark = opt_index(occ, &key_text(date))?;
        let status = match def(mark.as_ref()) {
            None | Some(Jv::Null) => None,
            Some(m) => get(Some(m), "status")?.cloned(),
        };
        return Ok(Some(status.filter(|s| !matches!(s, Jv::Null)).unwrap_or(Jv::s("open"))));
    }
    // 6659: without a map the state was said about the task as a whole — before
    // it became a series, or by an old version. It holds for the day it was
    // said on, never for the later occurrences: those vanished with it.
    if truthy(date) {
        let said = to_str(get(member, "updatedAt")?);
        if said.get(..10) != Some(to_str(date).as_slice()) {
            return Ok(Some(Jv::s("open")));
        }
    }
    Ok(get(member, "status")?.cloned())
}

/// `isContentLockedFor(item, myDeviceId)`.
pub fn locked(item: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<bool> {
    let by = get(item, "invitedBy")?;
    Ok(truthy(by) && !same(by, me) && !has(own, by))
}

fn ms(s: &mut Session, v: Option<&Jv>) -> f64 {
    let t = to_str(v);
    s.clock.parse(&t)
}

impl<'a> Session<'a> {
    /// `answererEntries(members, answeringDeviceId, line)`.
    pub(crate) fn answerers(&mut self, members: &[Jv], answering: Option<&Jv>) -> R<Vec<usize>> {
        let mut hits = Vec::new();
        for (i, m) in members.iter().enumerate() {
            let id = get(Some(m), "deviceId")?.cloned();
            if !truthy(id.as_ref()) {
                continue;
            }
            if same(id.as_ref(), answering) || self.clock.proven(&to_str(id.as_ref())) {
                hits.push(i);
            }
        }
        Ok(hits)
    }

    /// `mayJoinFromList(task, deviceId, line)`.
    fn may_join(&mut self, task: &Jv, device: Option<&Jv>) -> R<bool> {
        let list_id = get(Some(task), "listId")?.cloned();
        if !truthy(list_id.as_ref()) {
            return Ok(false);
        }
        let lists = self.load_lists();
        let Some(li) = position(&lists, list_id.as_ref())? else { return Ok(false) };
        let list = &lists[li];
        let mut ids = Vec::new();
        for m in super::js::array_or_empty(get(Some(list), "invitedMembers")?, "invitedMembers.map")?.iter() {
            ids.push(get(Some(m), "deviceId")?.cloned());
        }
        let by = get(Some(list), "invitedBy")?.cloned();
        if truthy(by.as_ref()) {
            ids.push(by);
        }
        for id in ids {
            if truthy(id.as_ref()) && (same(id.as_ref(), device) || self.clock.proven(&to_str(id.as_ref()))) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `setLocalMemberStatus(taskId, deviceId, name, status, snoozedUntil)`.
    pub fn my_status(&mut self, task_id: Option<&Jv>, device: Option<&Jv>, name: Option<&Jv>, status: Option<&Jv>, until: Option<&Jv>, own: &[Jv]) -> R<Option<Jv>> {
        let occ = parse_occ(task_id)?;
        let master_id = match &occ {
            Some((m, _)) => Jv::Str(m.clone()),
            None => or_undef(task_id.cloned()),
        };
        let mut all = self.load()?;
        let Some(idx) = position(&all, Some(&master_id))? else { return Ok(None) };
        let master = all[idx].clone();
        let stamp = self.now_iso();
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        let mi = own_member_index(&members, device, own)?;
        let prev = mi.map(|i| members[i].clone());
        let series = truthy(get(Some(&master), "recurrence")?);
        let per_occ = occ.is_some() && series;
        let is = |s: &str| status.is_some_and(|x| x.is_str(s));
        let prev_id = match &prev {
            Some(p) => get(Some(p), "deviceId")?.filter(|v| !matches!(v, Jv::Null)).cloned(),
            None => None,
        };
        let entry_id = prev_id.or_else(|| device.cloned());
        let entry = if per_occ {
            let date = key_text(Some(&Jv::Str(occ.as_ref().unwrap().1.clone())));
            let mut mark = JsObject::new();
            set(&mut mark, "status", status.cloned());
            mark.set("updatedAt", stamp.clone());
            if is("snoozed") && truthy(until) {
                mark.set("snoozedUntil", until.cloned().unwrap());
            }
            let mut e = match &prev {
                Some(p) => p.spread(),
                None => obj(vec![("deviceId", or_undef(device.cloned())), ("name", or_undef(name.cloned())), ("status", Jv::s("open"))]).spread(),
            };
            set(&mut e, "deviceId", entry_id.clone());
            set(&mut e, "name", name.cloned());
            let mut occs = spread_or_empty(match &prev {
                Some(p) => get(Some(p), "occurrences")?,
                None => None,
            });
            occs.set(&date, Jv::Obj(mark));
            e.set("occurrences", Jv::Obj(occs));
            e.set("updatedAt", stamp.clone());
            if truthy(get(Some(&master), "requiresApproval")?) && is("open") {
                if let Some(p) = &prev {
                    let pend = get(Some(p), "pendingApprovals")?;
                    if truthy(opt_index(pend, &date)?.as_ref()) {
                        let mut pending = spread_or_empty(pend);
                        pending.remove(&date);
                        e.set("pendingApprovals", if pending.is_empty() { undef() } else { Jv::Obj(pending) });
                    }
                }
            }
            Jv::Obj(e)
        } else {
            let mut e = JsObject::new();
            set(&mut e, "deviceId", entry_id.clone());
            set(&mut e, "name", name.cloned());
            set(&mut e, "status", status.cloned());
            e.set("updatedAt", stamp.clone());
            if let Some(p) = &prev {
                let o = get(Some(p), "occurrences")?;
                if truthy(o) {
                    e.set("occurrences", o.cloned().unwrap());
                }
            }
            Jv::Obj(e)
        };
        match mi {
            Some(i) => members[i] = entry,
            None => members.push(entry),
        }
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        next.set("updatedAt", stamp.clone());
        if !series {
            set(&mut next, "status", status.cloned());
            next.set("snoozedUntil", if is("snoozed") { or_undef(until.cloned()) } else { undef() });
            let done_at = match get(Some(&master), "completedAt")? {
                None | Some(Jv::Null) => stamp.clone(),
                Some(c) => c.clone(),
            };
            next.set("completedAt", if is("done") { done_at } else { undef() });
        }
        if per_occ {
            let date = String::from_utf16_lossy(&occ.as_ref().unwrap().1);
            let mut completed = spread_or_empty(get(Some(&master), "completedDates")?);
            let mut snoozed = spread_or_empty(get(Some(&master), "snoozedDates")?);
            if is("done") {
                let cur = def(completed.get(&date)).filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::Num(0.0));
                completed.set(&date, Jv::Num(super::js::max(1.0, to_num(Some(&cur)))));
                snoozed.remove(&date);
            } else if is("snoozed") {
                completed.remove(&date);
                if truthy(until) {
                    snoozed.set(&date, until.cloned().unwrap());
                }
            } else {
                completed.remove(&date);
                snoozed.remove(&date);
            }
            next.set("completedDates", if completed.is_empty() { undef() } else { Jv::Obj(completed) });
            next.set("snoozedDates", if snoozed.is_empty() { undef() } else { Jv::Obj(snoozed) });
            let mut stamps = spread_or_empty(get(Some(&master), "occStamps")?);
            stamps.set(&date, stamp);
            next.set("occStamps", Jv::Obj(stamps));
        }
        // 6659l: where one is enough, what the others did stays done.
        let next = settled(&Jv::Obj(next))?;
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.schedule(&next);
        Ok(Some(next))
    }

    /// `applyRemoteMemberStatus(taskId, member, line, occDate, snoozedUntil)`.
    /// `everyone` (6659l): this person opened a task one person's done had
    /// finished — every entry opens at their stamp. Its creator may do so too
    /// without being one of its people. On any other task the mark says nothing.
    pub fn remote_status(&mut self, task_id: Option<&Jv>, member: Option<&Jv>, occ_date: Option<&Jv>, until: Option<&Jv>, everyone: bool) -> R<bool> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(false) };
        let master = all[idx].clone();
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        let mdev = get(member, "deviceId")?.cloned();
        let hits = self.answerers(&members, mdev.as_ref())?;
        let occ_ok = truthy(occ_date) && matches!(def(occ_date), Some(Jv::Str(s)) if is_ymd_shape(s));
        let per_occ = occ_ok && truthy(get(Some(&master), "recurrence")?);
        let mstatus = get(member, "status")?.cloned();
        let mstamp = get(member, "updatedAt")?.cloned();
        let mname = get(member, "name")?.cloned();
        let date = key_text(occ_date);
        let mark = if per_occ {
            let mut m = JsObject::new();
            set(&mut m, "status", mstatus.clone());
            set(&mut m, "updatedAt", mstamp.clone());
            if mstatus.as_ref().is_some_and(|s| s.is_str("snoozed")) {
                if let Some(Jv::Str(u)) = def(until) {
                    let d = |x: u16| (b'0' as u16..=b'9' as u16).contains(&x);
                    if u.len() >= 10 && u[..4].iter().all(|x| d(*x)) && u[4] == b'-' as u16 && d(u[5]) && d(u[6]) && u[7] == b'-' as u16 && d(u[8]) && d(u[9]) {
                        m.set("snoozedUntil", Jv::Str(u[..10].to_vec()));
                    }
                }
            }
            Some(Jv::Obj(m))
        } else {
            None
        };
        let one = one_enough(Some(&master))?;
        let opens = everyone && one && mstatus.as_ref().is_some_and(|s| s.is_str("open")) && self.clock.parse(&to_str(mstamp.as_ref())).is_finite();
        let by = get(Some(&master), "invitedBy")?.cloned();
        let owner = opens && hits.is_empty() && truthy(by.as_ref()) && self.clock.proven(&to_str(by.as_ref()));
        if opens && (owner || !hits.is_empty()) {
            let day = if per_occ { occ_date } else { None };
            let at = or_undef(mstamp.clone());
            for m in members.iter_mut() {
                *m = opened(m, day, &at)?;
            }
        } else if hits.is_empty() {
            if !self.may_join(&master, mdev.as_ref())? {
                return Ok(false);
            }
            let entry = match &mark {
                Some(mk) => {
                    let mut occs = JsObject::new();
                    occs.set(&date, mk.clone());
                    obj(vec![("deviceId", or_undef(mdev.clone())), ("name", or_undef(mname.clone())), ("status", Jv::s("open")), ("updatedAt", or_undef(mstamp.clone())), ("occurrences", Jv::Obj(occs))])
                }
                None => obj(vec![("deviceId", or_undef(mdev.clone())), ("name", or_undef(mname.clone())), ("status", or_undef(mstatus.clone())), ("updatedAt", or_undef(mstamp.clone()))]),
            };
            members.push(entry);
        } else {
            let mut changed = false;
            let approval = truthy(get(Some(&master), "requiresApproval")?);
            for i in hits {
                let existing = members[i].clone();
                if let Some(mk) = &mark {
                    let prev_mark = opt_index(get(Some(&existing), "occurrences")?, &date)?;
                    if truthy(prev_mark.as_ref()) {
                        let a = ms(self, get(prev_mark.as_ref(), "updatedAt")?);
                        let b = ms(self, mk.get("updatedAt"));
                        if a >= b {
                            continue;
                        }
                    }
                    let mut e = existing.spread();
                    set(&mut e, "name", mname.clone());
                    let mut occs = spread_or_empty(get(Some(&existing), "occurrences")?);
                    occs.set(&date, mk.clone());
                    e.set("occurrences", Jv::Obj(occs));
                    let newer = ms(self, mstamp.as_ref()) > ms(self, get(Some(&existing), "updatedAt")?);
                    set(&mut e, "updatedAt", if newer { mstamp.clone() } else { get(Some(&existing), "updatedAt")?.cloned() });
                    let report = opt_index(get(Some(&existing), "pendingApprovals")?, &date)?;
                    if approval && mstatus.as_ref().is_some_and(|s| s.is_str("open")) && truthy(report.as_ref()) {
                        let a = ms(self, get(report.as_ref(), "reportedAt")?);
                        let b = ms(self, mk.get("updatedAt"));
                        if a < b {
                            let mut pending = spread_or_empty(get(Some(&existing), "pendingApprovals")?);
                            pending.remove(&date);
                            e.set("pendingApprovals", if pending.is_empty() { undef() } else { Jv::Obj(pending) });
                        }
                    }
                    members[i] = Jv::Obj(e);
                    changed = true;
                    continue;
                }
                if ms(self, get(Some(&existing), "updatedAt")?) >= ms(self, mstamp.as_ref()) {
                    continue;
                }
                let mut e = def(member).map(Jv::spread).unwrap_or_default();
                set(&mut e, "deviceId", get(Some(&existing), "deviceId")?.cloned());
                let o = get(Some(&existing), "occurrences")?;
                if truthy(o) {
                    e.set("occurrences", o.cloned().unwrap());
                }
                members[i] = Jv::Obj(e);
                changed = true;
            }
            if !changed {
                return Ok(false);
            }
        }
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        let next = settled(&Jv::Obj(next))?;
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        if one {
            self.schedule(&next);
        }
        self.tell_viewers(&next);
        Ok(true)
    }

    /// `reportLocalApproval(taskId, deviceId, name, report, occDate)`.
    pub fn report(&mut self, task_id: Option<&Jv>, device: Option<&Jv>, name: Option<&Jv>, report: Option<&Jv>, occ_date: Option<&Jv>, own: &[Jv]) -> R<Option<Jv>> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(None) };
        let master = all[idx].clone();
        if !truthy(get(Some(&master), "requiresApproval")?) {
            return Ok(None);
        }
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        let mi = own_member_index(&members, device, own)?;
        let entry_id = match mi {
            Some(i) => get(Some(&members[i]), "deviceId")?.cloned(),
            None => device.cloned(),
        };
        let reported = get(report, "reportedAt")?.cloned();
        if truthy(get(Some(&master), "recurrence")?) {
            let Some(Jv::Str(d)) = def(occ_date).filter(|_| truthy(occ_date)) else { return Ok(None) };
            if !is_ymd_shape(d) {
                return Ok(None);
            }
            let date = String::from_utf16_lossy(d);
            let prev = match mi {
                Some(i) => members[i].clone(),
                None => obj(vec![("deviceId", or_undef(device.cloned())), ("name", or_undef(name.cloned())), ("status", Jv::s("open")), ("updatedAt", or_undef(reported.clone()))]),
            };
            let mut e = prev.spread();
            set(&mut e, "deviceId", entry_id);
            set(&mut e, "name", name.cloned());
            let mut pend = spread_or_empty(get(Some(&prev), "pendingApprovals")?);
            pend.set(&date, or_undef(report.cloned()));
            e.set("pendingApprovals", Jv::Obj(pend));
            set(&mut e, "updatedAt", reported.clone());
            match mi {
                Some(i) => members[i] = Jv::Obj(e),
                None => members.push(Jv::Obj(e)),
            }
            let mut next = master.spread();
            next.set("invitedMembers", Jv::Arr(members));
            set(&mut next, "updatedAt", reported);
            let next = Jv::Obj(next);
            all[idx] = next.clone();
            self.save(&all);
            self.upsert(&next, "update");
            self.schedule(&next);
            return Ok(Some(next));
        }
        let entry = obj(vec![
            ("deviceId", or_undef(entry_id)),
            ("name", or_undef(name.cloned())),
            ("status", Jv::s("open")),
            ("updatedAt", or_undef(reported.clone())),
            ("pendingApproval", or_undef(report.cloned())),
        ]);
        match mi {
            Some(i) => members[i] = entry,
            None => members.push(entry),
        }
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        next.set("status", Jv::s("open"));
        next.set("snoozedUntil", undef());
        next.set("completedAt", undef());
        set(&mut next, "updatedAt", reported);
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.schedule(&next);
        Ok(Some(next))
    }

    /// `applyRemoteApprovalReport(taskId, member, report, line, occDate)`.
    pub fn remote_report(&mut self, task_id: Option<&Jv>, member: Option<&Jv>, report: Option<&Jv>, occ_date: Option<&Jv>, own: &[Jv]) -> R<bool> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(false) };
        let master = all[idx].clone();
        if !truthy(get(Some(&master), "requiresApproval")?) {
            return Ok(false);
        }
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        let mdev = get(member, "deviceId")?.cloned();
        let mname = get(member, "name")?.cloned();
        let mstamp = get(member, "updatedAt")?.cloned();
        let hits = self.answerers(&members, mdev.as_ref())?;
        let reported = get(report, "reportedAt")?.cloned();
        let series = truthy(get(Some(&master), "recurrence")?);
        if series {
            let Some(Jv::Str(d)) = def(occ_date).filter(|_| truthy(occ_date)) else { return Ok(false) };
            if !is_ymd_shape(d) {
                return Ok(false);
            }
            let date = String::from_utf16_lossy(d);
            let mut changed = false;
            if hits.is_empty() {
                let mut pend = JsObject::new();
                pend.set(&date, or_undef(report.cloned()));
                members.push(obj(vec![("deviceId", or_undef(mdev.clone())), ("name", or_undef(mname.clone())), ("status", Jv::s("open")), ("updatedAt", or_undef(mstamp.clone())), ("pendingApprovals", Jv::Obj(pend))]));
                changed = true;
            } else {
                for i in hits {
                    let prev = members[i].clone();
                    let existing = opt_index(get(Some(&prev), "pendingApprovals")?, &date)?;
                    if truthy(existing.as_ref()) && ms(self, get(existing.as_ref(), "reportedAt")?) >= ms(self, reported.as_ref()) {
                        continue;
                    }
                    let withdrawn = opt_index(get(Some(&prev), "occurrences")?, &date)?;
                    let w_open = match def(withdrawn.as_ref()) {
                        None | Some(Jv::Null) => false,
                        Some(w) => get(Some(w), "status")?.is_some_and(|s| s.is_str("open")),
                    };
                    if w_open && ms(self, get(withdrawn.as_ref(), "updatedAt")?) > ms(self, reported.as_ref()) {
                        continue;
                    }
                    let mut e = prev.spread();
                    set(&mut e, "name", mname.clone());
                    let mut pend = spread_or_empty(get(Some(&prev), "pendingApprovals")?);
                    pend.set(&date, or_undef(report.cloned()));
                    e.set("pendingApprovals", Jv::Obj(pend));
                    members[i] = Jv::Obj(e);
                    changed = true;
                }
            }
            if !changed {
                return Ok(false);
            }
        } else {
            let incoming = obj(vec![("deviceId", or_undef(mdev.clone())), ("name", or_undef(mname.clone())), ("status", Jv::s("open")), ("updatedAt", or_undef(mstamp.clone())), ("pendingApproval", or_undef(report.cloned()))]);
            if hits.is_empty() {
                members.push(incoming);
            } else {
                let mut changed = false;
                for i in hits {
                    let existing = members[i].clone();
                    if ms(self, get(Some(&existing), "updatedAt")?) >= ms(self, mstamp.as_ref()) {
                        continue;
                    }
                    let mut e = incoming.spread();
                    set(&mut e, "deviceId", get(Some(&existing), "deviceId")?.cloned());
                    members[i] = Jv::Obj(e);
                    changed = true;
                }
                if !changed {
                    return Ok(false);
                }
            }
        }
        let by = get(Some(&master), "invitedBy")?;
        let owner = truthy(by) && has(own, by);
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        if owner {
            next.set("updatedAt", self.now_iso());
        }
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        Ok(true)
    }

    /// `stampAfter(...after)`.
    pub(super) fn stamp_after(&mut self, after: &[Option<Jv>]) -> R<Jv> {
        let mut t = self.now_ms();
        for a in after {
            if !truthy(a.as_ref()) {
                continue;
            }
            let p = ms(self, a.as_ref());
            if !p.is_nan() && p >= t {
                t = p + 1.0;
            }
        }
        if !t.is_finite() || t.abs() > 8.64e15 {
            return Err(CoreError::Format("RangeError: Invalid time value".into()));
        }
        Ok(Jv::s(&crate::js::iso(t as i64)))
    }

    /// `decideLocalApproval(taskId, memberDeviceId, decision, occDate)`.
    pub fn decide(&mut self, task_id: Option<&Jv>, who: Option<&Jv>, decision: Option<&Jv>, occ_date: Option<&Jv>, own: &[Jv]) -> R<Option<Jv>> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(None) };
        let master = all[idx].clone();
        let by = get(Some(&master), "invitedBy")?;
        if !truthy(by) || !has(own, by) {
            return Ok(None);
        }
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        let mut mi = None;
        for (i, m) in members.iter().enumerate() {
            if same(get(Some(m), "deviceId")?, who) {
                mi = Some(i);
                break;
            }
        }
        let Some(mi) = mi else { return Ok(None) };
        let decided = members[mi].clone();
        let occ_key = key_text(occ_date);
        let occ_report = if truthy(occ_date) {
            match def(opt_index(get(Some(&decided), "pendingApprovals")?, &occ_key)?.as_ref()) {
                None | Some(Jv::Null) => None,
                Some(r) => get(Some(r), "reportedAt")?.cloned(),
            }
        } else {
            None
        };
        let one_report = match def(get(Some(&decided), "pendingApproval")?) {
            None | Some(Jv::Null) => None,
            Some(r) => get(Some(r), "reportedAt")?.cloned(),
        };
        let stamp = self.stamp_after(&[get(Some(&decided), "updatedAt")?.cloned(), get(Some(&master), "updatedAt")?.cloned(), one_report, occ_report])?;
        let approved = decision.is_some_and(|d| d.is_str("approved"));
        if truthy(get(Some(&master), "recurrence")?) {
            let prev = decided;
            // 5267x: on a task taken in turns the creator's tick counts for the
            // one up (Q1142) — an approval without a report before it.
            let turns = !turn_order(Some(&master))?.is_empty();
            if !truthy(occ_date) || (!turns && !truthy(opt_index(get(Some(&prev), "pendingApprovals")?, &occ_key)?.as_ref())) {
                return Ok(None);
            }
            let mut pending = spread_or_empty(get(Some(&prev), "pendingApprovals")?);
            pending.remove(&occ_key);
            let mut appr = spread_or_empty(get(Some(&prev), "approvedDates")?);
            if approved {
                appr.set(&occ_key, stamp.clone());
            }
            let mut e = prev.spread();
            e.set("pendingApprovals", if pending.is_empty() { undef() } else { Jv::Obj(pending) });
            e.set("approvedDates", if appr.is_empty() { undef() } else { Jv::Obj(appr) });
            e.set("updatedAt", stamp.clone());
            members[mi] = Jv::Obj(e);
            let mut next = master.spread();
            next.set("invitedMembers", Jv::Arr(members));
            next.set("updatedAt", stamp);
            let next = settled(&Jv::Obj(next))?;
            all[idx] = next.clone();
            self.save(&all);
            self.upsert(&next, "update");
            self.tell_viewers(&next);
            return Ok(Some(next));
        }
        if !truthy(get(Some(&members[mi]), "pendingApproval")?) {
            return Ok(None);
        }
        let name = get(Some(&members[mi]), "name")?.cloned();
        members[mi] = obj(vec![("deviceId", or_undef(who.cloned())), ("name", or_undef(name)), ("status", Jv::s(if approved { "done" } else { "open" })), ("updatedAt", stamp.clone())]);
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        next.set("updatedAt", stamp);
        let next = settled(&Jv::Obj(next))?;
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.tell_viewers(&next);
        Ok(Some(next))
    }

    /// `applyRemoteApprovalDecision(taskId, line, memberDeviceId, decision, updatedAt, occDate)`.
    pub fn remote_decision(&mut self, task_id: Option<&Jv>, who: Option<&Jv>, decision: Option<&Jv>, at: Option<&Jv>, occ_date: Option<&Jv>, own: &[Jv]) -> R<bool> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(false) };
        let master = all[idx].clone();
        // 5267x: the creator's tick on a task taken in turns travels the same way.
        if !truthy(get(Some(&master), "requiresApproval")?) && turn_order(Some(&master))?.is_empty() {
            return Ok(false);
        }
        let by = get(Some(&master), "invitedBy")?.cloned();
        if !truthy(by.as_ref()) || !self.clock.proven(&to_str(by.as_ref())) {
            return Ok(false);
        }
        let mut members = member_list(get(Some(&master), "invitedMembers")?)?;
        let mut mi = None;
        for (i, m) in members.iter().enumerate() {
            if same(get(Some(m), "deviceId")?, who) {
                mi = Some(i);
                break;
            }
        }
        let Some(mi) = mi else { return Ok(false) };
        let approved = decision.is_some_and(|d| d.is_str("approved"));
        if truthy(get(Some(&master), "recurrence")?) {
            let Some(Jv::Str(d)) = def(occ_date).filter(|_| truthy(occ_date)) else { return Ok(false) };
            if !is_ymd_shape(d) {
                return Ok(false);
            }
            let date = String::from_utf16_lossy(d);
            let prev = members[mi].clone();
            let mut pending = spread_or_empty(get(Some(&prev), "pendingApprovals")?);
            pending.remove(&date);
            let mut appr = spread_or_empty(get(Some(&prev), "approvedDates")?);
            if approved {
                appr.set(&date, or_undef(at.cloned()));
            }
            let newer = ms(self, at) > ms(self, get(Some(&prev), "updatedAt")?);
            let mut e = prev.spread();
            e.set("pendingApprovals", if pending.is_empty() { undef() } else { Jv::Obj(pending) });
            e.set("approvedDates", if appr.is_empty() { undef() } else { Jv::Obj(appr) });
            set(&mut e, "updatedAt", if newer { at.cloned() } else { get(Some(&prev), "updatedAt")?.cloned() });
            members[mi] = Jv::Obj(e);
            let mut next = master.spread();
            next.set("invitedMembers", Jv::Arr(members));
            let next = settled(&Jv::Obj(next))?;
            all[idx] = next.clone();
            self.save(&all);
            self.upsert(&next, "update");
            if one_enough(Some(&next))? {
                self.schedule(&next);
            }
            return Ok(true);
        }
        let existing = members[mi].clone();
        if ms(self, get(Some(&existing), "updatedAt")?) >= ms(self, at) {
            return Ok(false);
        }
        let status = Jv::s(if approved { "done" } else { "open" });
        members[mi] = obj(vec![("deviceId", or_undef(who.cloned())), ("name", or_undef(get(Some(&existing), "name")?.cloned())), ("status", status.clone()), ("updatedAt", or_undef(at.cloned()))]);
        let mut next = master.spread();
        next.set("invitedMembers", Jv::Arr(members));
        let mine = has(own, who);
        if mine {
            next.set("status", status);
            next.set("snoozedUntil", undef());
            let done_at = match get(Some(&master), "completedAt")? {
                None | Some(Jv::Null) => or_undef(at.cloned()),
                Some(c) => c.clone(),
            };
            next.set("completedAt", if approved { done_at } else { undef() });
            set(&mut next, "updatedAt", at.cloned());
        }
        let next = settled(&Jv::Obj(next))?;
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        if mine || one_enough(Some(&next))? {
            self.schedule(&next);
        }
        Ok(true)
    }
}

/// The own device ids handed in (`own`).
pub fn own_of(v: Option<&Jv>) -> Vec<Jv> {
    match def(v) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

