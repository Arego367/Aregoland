//! What a person's own tap on a task does, and who has to hear of it (card 5
//! 5.37, 5.41, 5.49, 5.60; 4477uq) — moved from `useTaskCardActions`
//! (`DayView.tsx`), so the web and the native app act by one rule.
//!
//! [`Session::answer`] is one act on one task, sub-task, list entry or
//! occurrence: `tick`, `putOff`, `callOff`, `reopen`, `report`, `approve` or
//! `reject`. It answers `{state, task?, day?, send}`:
//!
//! * an **own** task moves as it always did (`tick`, `put_off`, `cancel`,
//!   `reopen`) and nobody hears of it — but a one-off „Muss bis …" its creator
//!   moves is moved for everybody, as an edit (`invite`, 5267w);
//! * on a **shared** one my state is my member entry (`my_status`), sent as
//!   `status` to the other members and the creator, and, for an entry of a
//!   shared list, as `itemStatus` to that list's people (5.41);
//! * a **call-off** of a shared one, and lifting it, counts for everybody
//!   (3300n): the mark travels with my unchanged state;
//! * where the creator **confirms** (5.60) a member's tick only asks for the
//!   report (`report`); a tap on a waiting report takes it back. The act
//!   `report` gives it, with a photo or without (4477rc): it waits on my
//!   entry (`reported`) and goes as `report` to the others and the creator;
//! * its creator **checks** a waiting report (4477wx): `approve` makes the
//!   member's done count, `reject` opens it again (`approved`, `rejected`),
//!   sent as `decision`; where none waits any more, `nothing`.
//!   [`waiting_reports`] names the ones to check;
//! * where **one person is enough** (6659l, `task_together.rs`) a tap on the
//!   finished task, and „Wieder öffnen", opens it for everybody: my `status`
//!   „open" goes out with `everyone` — also from its creator who only set it;
//! * on a task **taken in turns** the creator's tick counts for the one who is
//!   up (Q1142, `approved`), sent as `decision`.
//!
//! Nothing happens on a task I only look at (`viewer`, 4115t), one I only set
//! (`nothing`, 5.66), or one that is gone (`gone`).
//!
//! `send` holds `{way, to, msg}`. The caller adds who speaks and under which
//! name, and sends. My own devices are never among `to`: they get the change
//! over the account's sync (2944 e5).

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::day_rows::Me;
use super::js::{def, get, or_undef, same, truthy};
use super::members::{locked, member_list, member_on, own_member_index, turn};
use super::task_invitations::{view_only, viewer_ids};
use super::task_together::{first_done, one_enough};
use super::tasks::{day_done, is_invited, key_text, obj, opt_index, parse_occ, position, Session, CANCEL_MARK_ONE_OFF};

type R<T> = Result<T, CoreError>;

/// One act: `what` on `id`; `until` for „Verschieben", `at` = the stamp a
/// call-off or a report carries, `name` = mine as it may stand on my entry,
/// `photo` = a report's proof, `{attachmentId, mime}`, `member` = whose report
/// `approve` and `reject` decide.
pub struct Act<'a> {
    pub what: &'a str,
    pub id: Option<&'a Jv>,
    pub until: Option<&'a Jv>,
    pub me: Option<&'a Jv>,
    pub name: Option<&'a Jv>,
    pub at: Option<&'a Jv>,
    pub photo: Option<&'a Jv>,
    pub member: Option<&'a Jv>,
    pub own: &'a [Jv],
}

fn said(state: &str) -> Jv {
    result(state, None, Vec::new())
}

fn result(state: &str, task: Option<Jv>, send: Vec<Jv>) -> Jv {
    let mut o = vec![("state", Jv::s(state))];
    if let Some(t) = task {
        o.push(("task", t));
    }
    o.push(("send", Jv::Arr(send)));
    obj(o)
}

fn packet(way: &str, to: Vec<Jv>, msg: Jv) -> Jv {
    obj(vec![("way", Jv::s(way)), ("to", Jv::Arr(to)), ("msg", msg)])
}

/// A member of my entry; nothing where I have none.
fn of(mine: Option<&Jv>, k: &str) -> R<Option<Jv>> {
    Ok(match mine {
        Some(_) => get(mine, k)?.cloned(),
        None => None,
    })
}

/// The others a task or list reaches: its members and its creator, each once.
fn others(item: &Jv, me: &Me) -> R<Vec<Jv>> {
    let mut ids: Vec<Option<Jv>> = Vec::new();
    for m in member_list(get(Some(item), "invitedMembers")?)? {
        ids.push(get(Some(&m), "deviceId")?.cloned());
    }
    ids.push(get(Some(item), "invitedBy")?.cloned());
    let mut out: Vec<Jv> = Vec::new();
    for id in ids.into_iter().flatten() {
        let known = out.iter().any(|o| same(Some(o), Some(&id)));
        if truthy(Some(&id)) && !me.is(Some(&id)) && !known {
            out.push(id);
        }
    }
    Ok(out)
}

/// Does this person's „done" on `task` go through its creator? A member of an
/// approval task reports it (5.60).
pub(super) fn reports(task: Option<&Jv>, me: &Me) -> R<bool> {
    let by = get(task, "invitedBy")?;
    Ok(is_invited(task)? && truthy(get(task, "requiresApproval")?) && truthy(by) && !me.is(by))
}

/// The reports on `task` that wait for this person, its creator (5.60) —
/// `{id, name, at, attachmentId}` per member, of a series those of `day`.
pub fn waiting_reports(task: Option<&Jv>, day: Option<&Jv>, me: &Me) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    if !truthy(get(task, "requiresApproval")?) || !me.is(get(task, "invitedBy")?) {
        return Ok(out);
    }
    let series = truthy(get(task, "recurrence")?);
    for m in member_list(get(task, "invitedMembers")?)? {
        let id = get(Some(&m), "deviceId")?;
        if me.is(id) {
            continue;
        }
        let report = if series { opt_index(get(Some(&m), "pendingApprovals")?, &key_text(day))? } else { get(Some(&m), "pendingApproval")?.cloned() };
        if !truthy(report.as_ref()) {
            continue;
        }
        out.push(obj(vec![
            ("id", or_undef(id.cloned())),
            ("name", or_undef(get(Some(&m), "name")?.cloned())),
            ("at", or_undef(get(report.as_ref(), "reportedAt")?.cloned())),
            ("attachmentId", or_undef(get(report.as_ref(), "attachmentId")?.cloned())),
        ]));
    }
    Ok(out)
}

impl Session<'_> {
    pub fn answer(&mut self, a: &Act) -> R<Jv> {
        let me = Me { id: a.me, own: a.own };
        let occ = parse_occ(a.id)?;
        let master_id = match &occ {
            Some((m, _)) => Jv::Str(m.clone()),
            None => or_undef(a.id.cloned()),
        };
        let all = self.load()?;
        let Some(i) = position(&all, Some(&master_id))? else { return Ok(said("gone")) };
        let master = &all[i];
        let m = Some(master);
        let series = truthy(get(m, "recurrence")?);
        // An occurrence's day; of a one-off, or a series as a whole, none.
        let day = occ.filter(|_| series).map(|(_, d)| Jv::Str(d));
        match a.what {
            "tick" => self.answer_tick(a, &me, master, day.as_ref()),
            "putOff" => self.answer_put_off(a, &me, master, day.as_ref()),
            "report" => self.answer_report(a, &me, master, day.as_ref()),
            "approve" | "reject" => {
                // Only what waits is decided: not twice, and not one taken back meanwhile.
                let mut waits = false;
                for w in waiting_reports(m, day.as_ref(), &me)? {
                    waits = waits || same(get(Some(&w), "id")?, a.member);
                }
                if !waits {
                    return Ok(said("nothing"));
                }
                let word = if a.what == "approve" { "approved" } else { "rejected" };
                self.answer_decide(a, &me, a.member, word, get(m, "id")?, day.as_ref())
            }
            "callOff" | "reopen" => {
                if view_only(m) {
                    return Ok(said("viewer"));
                }
                let reopen = a.what == "reopen";
                if !is_invited(m)? {
                    if reopen {
                        self.reopen(a.id)?;
                    } else {
                        self.cancel(a.id)?;
                    }
                    return Ok(said(if reopen { "open" } else { "calledOff" }));
                }
                if !reopen {
                    return self.answer_mark(a, &me, master, day.as_ref(), false);
                }
                let off = match &day {
                    Some(d) => opt_index(get(m, "cancelledDates")?, &key_text(Some(d)))?,
                    None => get(m, "cancelledAt")?.cloned(),
                };
                if truthy(off.as_ref()) {
                    return self.answer_mark(a, &me, master, day.as_ref(), true);
                }
                // Finished by my own done: the same way back as the tick.
                self.answer_tick(a, &me, master, day.as_ref())
            }
            other => Err(CoreError::Format(format!("day tasks answer: unknown act `{other}`"))),
        }
    }

    fn answer_tick(&mut self, a: &Act, me: &Me, master: &Jv, day: Option<&Jv>) -> R<Jv> {
        let m = Some(master);
        let members = member_list(get(m, "invitedMembers")?)?;
        if let (Some(d), true) = (day, truthy(get(m, "turns")?)) {
            if let Some(t) = turn(m, Some(d))? {
                let up = get(Some(&t), "up")?.cloned();
                if !me.is(up.as_ref()) && !locked(m, a.me, a.own)? {
                    if truthy(get(Some(&t), "done")?) {
                        return Ok(said("nothing"));
                    }
                    return self.answer_decide(a, me, up.as_ref(), "approved", get(m, "id")?, Some(d));
                }
            }
        }
        if view_only(m) {
            return Ok(said("viewer"));
        }
        if truthy(a.me) && one_enough(m)? && first_done(master, day)?.is_some() {
            return self.answer_open_for_all(me, master, day);
        }
        if me.only_set(m, &members)? {
            return Ok(said("nothing"));
        }
        if members.is_empty() || !truthy(a.me) {
            let state = self.tick(a.id)?;
            return Ok(said(state));
        }
        let mine = match own_member_index(&members, a.me, a.own)? {
            Some(i) => Some(&members[i]),
            None => None,
        };
        let done = match day {
            Some(d) => day_done(m, opt_index(get(m, "completedDates")?, &key_text(Some(d)))?.as_ref())?,
            None => of(mine, "status")?.is_some_and(|s| s.is_str("done")),
        };
        if reports(m, me)? && (day.is_some() || !truthy(get(m, "recurrence")?)) {
            let on = |n: &str, d: &Jv| -> R<bool> { Ok(truthy(opt_index(of(mine, n)?.as_ref(), &key_text(Some(d)))?.as_ref())) };
            let waits = match day {
                Some(d) => {
                    if on("approvedDates", d)? {
                        return Ok(said("nothing"));
                    }
                    on("pendingApprovals", d)?
                }
                None => truthy(of(mine, "pendingApproval")?.as_ref()),
            };
            if !waits && (day.is_some() || !done) {
                let mut o = said("report").spread();
                o.set("task", master.clone());
                if let Some(d) = day {
                    o.set("day", d.clone());
                }
                return Ok(Jv::Obj(o));
            }
            return self.answer_status(a, me, "open", day);
        }
        self.answer_status(a, me, if done { "open" } else { "done" }, day)
    }

    /// What one person's done finished, opened again for everybody (6659l).
    fn answer_open_for_all(&mut self, me: &Me, master: &Jv, day: Option<&Jv>) -> R<Jv> {
        let id = get(Some(master), "id")?.cloned();
        let Some((task, at)) = self.open_for_all(id.as_ref(), day)? else { return Ok(said("nothing")) };
        let mut msg = self.status_fields(&task, me, "open", day, None)?;
        msg.set("updatedAt", at);
        msg.set("everyone", Jv::Bool(true));
        let to = others(&task, me)?;
        self.tell_viewers(&task);
        let send = if to.is_empty() { Vec::new() } else { vec![packet("status", to, Jv::Obj(msg))] };
        Ok(result("open", Some(task), send))
    }

    /// „Erledigung melden": my done waits on my entry until the creator decided.
    fn answer_report(&mut self, a: &Act, me: &Me, master: &Jv, day: Option<&Jv>) -> R<Jv> {
        let m = Some(master);
        if view_only(m) {
            return Ok(said("viewer"));
        }
        // Not mine to report — or the creator let the approval go while the page was open.
        if !truthy(a.me) || !reports(m, me)? {
            return Ok(said("nothing"));
        }
        let at = match a.at {
            Some(t) if truthy(a.at) => t.clone(),
            _ => self.now_iso(),
        };
        let mut report = JsObject::new();
        report.set("reportedAt", at.clone());
        let proof = get(a.photo.filter(|p| matches!(p, Jv::Obj(_))), "attachmentId").ok().flatten().filter(|i| truthy(Some(i))).cloned();
        if let Some(id) = proof {
            report.set("attachmentId", id);
            report.set("attachmentMime", or_undef(get(a.photo, "mime")?.cloned()));
        }
        let id = get(m, "id")?.cloned();
        let Some(task) = self.report(id.as_ref(), a.me, a.name, Some(&Jv::Obj(report.clone())), day, a.own)? else { return Ok(said("nothing")) };
        let to = others(&task, me)?;
        let mut msg = report;
        msg.set("taskId", or_undef(id));
        msg.set("updatedAt", at);
        if let Some(d) = day {
            msg.set("date", d.clone());
        }
        let send = if to.is_empty() { Vec::new() } else { vec![packet("report", to, Jv::Obj(msg))] };
        Ok(result("reported", Some(task), send))
    }

    /// The creator's word on `who`'s done — a checked report, or the tick for the one who is up.
    fn answer_decide(&mut self, a: &Act, me: &Me, who: Option<&Jv>, word: &str, id: Option<&Jv>, day: Option<&Jv>) -> R<Jv> {
        let decision = Jv::s(word);
        let Some(task) = self.decide(id, who, Some(&decision), day, a.own)? else { return Ok(said("nothing")) };
        let mut stamp = None;
        for x in member_list(get(Some(&task), "invitedMembers")?)? {
            if same(get(Some(&x), "deviceId")?, who) {
                stamp = get(Some(&x), "updatedAt")?.cloned();
                break;
            }
        }
        let mut msg = vec![
            ("taskId", or_undef(id.cloned())),
            ("memberDeviceId", or_undef(who.cloned())),
            ("decision", decision),
            ("updatedAt", stamp.unwrap_or_else(|| self.now_iso())),
        ];
        if let Some(d) = day {
            msg.push(("date", d.clone()));
        }
        let to = others(&task, me)?;
        let send = if to.is_empty() { Vec::new() } else { vec![packet("decision", to, obj(msg))] };
        Ok(result(word, Some(task), send))
    }

    fn answer_put_off(&mut self, a: &Act, me: &Me, master: &Jv, day: Option<&Jv>) -> R<Jv> {
        let put = self.put_off(a.id, a.until, a.me, a.own)?;
        let state = get(Some(&put), "state")?.cloned();
        let is = |s: &str| state.as_ref().is_some_and(|x| x.is_str(s));
        if is("moved") {
            let Some(task) = def(get(Some(&put), "task")?).cloned() else { return Ok(said("moved")) };
            let mut to = others(&task, me)?;
            for v in viewer_ids(Some(&task), a.me, a.own) {
                if !to.iter().any(|o| same(Some(o), Some(&v))) {
                    to.push(v);
                }
            }
            let msg = obj(vec![("taskId", or_undef(get(Some(&task), "id")?.cloned()))]);
            let send = if to.is_empty() { Vec::new() } else { vec![packet("invite", to, msg)] };
            return Ok(result("moved", Some(task), send));
        }
        if !is("shared") {
            return Ok(obj(vec![("state", or_undef(state)), ("send", Jv::Arr(Vec::new()))]));
        }
        let members = member_list(get(Some(master), "invitedMembers")?)?;
        // The creator who only set it has no state of their own to put off (P8-2).
        if !truthy(a.me) || me.only_set(Some(master), &members)? {
            return Ok(said("nothing"));
        }
        self.answer_status(a, me, "snoozed", day)
    }

    /// My member entry set to `status`, and the packets that say so.
    fn answer_status(&mut self, a: &Act, me: &Me, status: &str, day: Option<&Jv>) -> R<Jv> {
        let until = if status == "snoozed" { a.until } else { None };
        let word = Jv::s(status);
        let Some(task) = self.my_status(a.id, a.me, a.name, Some(&word), until, a.own)? else { return Ok(said("gone")) };
        self.tell_viewers(&task);
        let mut send = Vec::new();
        let msg = self.status_fields(&task, me, status, day, until)?;
        let to = others(&task, me)?;
        if !to.is_empty() {
            send.push(packet("status", to, Jv::Obj(msg.clone())));
        }
        let list_id = get(Some(&task), "listId")?.cloned();
        if truthy(list_id.as_ref()) {
            let lists = self.load_lists();
            if let Some(i) = position(&lists, list_id.as_ref())? {
                let to = if is_invited(Some(&lists[i]))? { others(&lists[i], me)? } else { Vec::new() };
                if !to.is_empty() {
                    let mut item = msg;
                    item.set("listId", or_undef(list_id));
                    send.push(packet("itemStatus", to, Jv::Obj(item)));
                }
            }
        }
        Ok(result(status, Some(task), send))
    }

    /// A shared task, or one day of it, called off for everybody, or that lifted.
    fn answer_mark(&mut self, a: &Act, me: &Me, master: &Jv, day: Option<&Jv>, lift: bool) -> R<Jv> {
        // A series is only called off by the day.
        if !truthy(a.me) || (day.is_none() && truthy(get(Some(master), "recurrence")?)) {
            return Ok(said("nothing"));
        }
        let key = day.cloned().unwrap_or_else(|| Jv::s(CANCEL_MARK_ONE_OFF));
        let at = or_undef(a.at.cloned());
        let mut mark = JsObject::new();
        mark.set("by", or_undef(a.me.cloned()));
        mark.set("name", or_undef(a.name.cloned()));
        mark.set("at", at.clone());
        if lift {
            mark.set("lifted", Jv::Bool(true));
        }
        let id = get(Some(master), "id")?.cloned();
        let Some(task) = self.cancel_mark(id.as_ref(), Some(&key), Some(&Jv::Obj(mark)))? else { return Ok(said("nothing")) };
        // My own state stays as it is; it goes along because the packet carries one.
        let members = member_list(get(Some(&task), "invitedMembers")?)?;
        let state = match own_member_index(&members, a.me, a.own)? {
            Some(i) => member_on(Some(&members[i]), day)?,
            None => None,
        };
        let word = match &state {
            Some(Jv::Str(s)) => String::from_utf16_lossy(s),
            _ => "open".into(),
        };
        let mut msg = self.status_fields(&task, me, &word, day, None)?;
        msg.set("cancel", Jv::s(if lift { "lift" } else { "set" }));
        msg.set("cancelAt", at);
        let to = others(&task, me)?;
        let send = if to.is_empty() { Vec::new() } else { vec![packet("status", to, Jv::Obj(msg))] };
        Ok(result(if lift { "lifted" } else { "calledOff" }, Some(task), send))
    }

    /// `{taskId, status, updatedAt, date?, snoozedUntil?}` — stamped as my entry (of that day) is, so both sides order alike.
    fn status_fields(&mut self, task: &Jv, me: &Me, status: &str, day: Option<&Jv>, until: Option<&Jv>) -> R<JsObject<Jv>> {
        let members = member_list(get(Some(task), "invitedMembers")?)?;
        let mine = match own_member_index(&members, me.id, me.own)? {
            Some(i) => Some(&members[i]),
            None => None,
        };
        let stamp = match day {
            Some(d) => {
                let on = opt_index(of(mine, "occurrences")?.as_ref(), &key_text(Some(d)))?;
                match def(on.as_ref()) {
                    None | Some(Jv::Null) => None,
                    Some(o) => get(Some(o), "updatedAt")?.cloned(),
                }
            }
            None => of(mine, "updatedAt")?,
        };
        let mut o = JsObject::new();
        o.set("taskId", or_undef(get(Some(task), "id")?.cloned()));
        o.set("status", Jv::s(status));
        o.set("updatedAt", stamp.filter(|s| truthy(Some(s))).unwrap_or_else(|| self.now_iso()));
        if let Some(d) = day {
            o.set("date", d.clone());
        }
        if status == "snoozed" && truthy(until) {
            o.set("snoozedUntil", or_undef(until.cloned()));
        }
        Ok(o)
    }
}
