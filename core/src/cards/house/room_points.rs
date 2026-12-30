//! Which tasks of a house gave a member points (6791g, card 6 6.142): the
//! house's side of the points (`cards/circle/points.rs` `settle`).
//!
//! A house task has ONE state for everybody and names its people
//! (`assignedTo`); each of them gets the points, booked by their own device.
//! `finished` names what stands finished for me; a sub-task gives none, as in
//! a group.
//!
//! A SERIES leaves no trace of a finished day: `completeRoomTaskOccurrence`
//! moves the task on to the next one. So whoever finishes an occurrence tells
//! the others who have the task (`occurrence`, asked on both sides): the
//! receiver takes it only for a series that stands here, that is theirs, and
//! from somebody who may finish it — its creator, one of its people, the
//! founder or an admin.
//!
//! Times leave as they are stored: which LOCAL day one falls on is the web's.

use super::js;
use super::roles::{Run, S};
use super::room_tasks::{hidden, list, space, standing, tasks_key, Standing};
use super::sync::members::{dot, has_device, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 2] = ["housePointsFinished", "housePointsOccurrence"];
/// The furthest an occurrence id may reach (a day, `YYYY-MM-DD…`).
const MAX_DAY_LEN: usize = 64;

/// The member a device id stands for (its own id when nobody has it).
fn member_of(members: &[Jv], device: &Jv) -> S<Jv> {
    for m in members {
        if truthy(Some(m)) && has_device(m, Some(device))? {
            return Ok(dot(Some(m), "deviceId")?.unwrap_or_else(|| device.clone()));
        }
    }
    Ok(device.clone())
}

fn named(task: &Jv) -> S<Vec<Jv>> {
    Ok(match dot(Some(task), "assignedTo")? {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    })
}

fn has_task(who: &Standing, task: &Jv) -> S<bool> {
    for id in named(task)? {
        if who.owns(Some(&id))? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The task's part of a row: `{task, points?, note, people}`. `people`: who
/// may see the task, as members — without the manager among them the title
/// stays with me.
fn row(members: &[Jv], task: &Jv) -> S<Lit> {
    let mut people = Vec::new();
    if hidden(Some(task))? {
        let mut ids = named(task)?;
        ids.extend(dot(Some(task), "createdBy")?);
        for id in &ids {
            people.push(member_of(members, id)?);
        }
    } else {
        for m in members {
            people.extend(dot(Some(m), "deviceId")?);
        }
    }
    let text = |v: Option<Jv>| v.filter(|x| matches!(x, Jv::Str(_)));
    let mut o = Lit::new();
    o.set("task", dot(Some(task), "id")?)
        .set("note", text(dot(Some(task), "title")?))
        .set("points", dot(Some(task), "rewardPoints")?.filter(|p| matches!(p, Jv::Num(n) if n.is_finite())))
        .set("people", Some(Jv::Arr(people)));
    Ok(o)
}

fn repeats(task: &Jv) -> S<bool> {
    Ok(truthy(dot(Some(task), "recurrence")?.as_ref()) && truthy(dot(Some(task), "dueDate")?.as_ref()))
}

/// `{finished: [{task, occurrence?, at, points?, note, people}], standing: [{task, at}]}`
fn finished(r: &Run, space_id: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let (mut done, mut stands) = (Vec::new(), Vec::new());
    if let Some(house) = space(r, space_id)? {
        let mine = standing(&house, me)?;
        let members = match dot(Some(&house), "members")? {
            Some(v @ Jv::Arr(_)) => js::iterate(&v)?,
            _ => Vec::new(),
        };
        for t in list(r, &tasks_key(space_id)) {
            if truthy(dot(Some(&t), "parentTaskId")?.as_ref()) || !truthy(dot(Some(&t), "id")?.as_ref()) {
                continue;
            }
            let series = repeats(&t)?;
            let at = dot(Some(&t), "updatedAt")?;
            // The days a series has behind it stay given.
            if !series {
                let mut o = Lit::new();
                o.set("task", dot(Some(&t), "id")?).set("at", at.clone());
                stands.push(o.done());
            }
            if !dot(Some(&t), "status")?.is_some_and(|x| x.is_str("done")) || !has_task(&mine, &t)? {
                continue;
            }
            // `rewardedAt` is when it was finished first; an app before 6791g
            // sets it only on a task with points of its own.
            let first = dot(Some(&t), "rewardedAt")?.filter(|x| truthy(Some(x)));
            let mut o = row(&members, &t)?;
            o.set("at", first.or(at));
            if series {
                o.set("occurrence", dot(Some(&t), "dueDate")?);
            }
            done.push(o.done());
        }
    }
    let mut out = Lit::new();
    out.set("finished", Some(Jv::Arr(done))).set("standing", Some(Jv::Arr(stands)));
    Ok(out.done())
}

/// An occurrence `day` of the series `taskId` was finished: `{row: the row
/// for me or null, others: the other members who have the task}`, or `null`
/// when it does not count — `sender` (absent: I finished it myself) may not
/// finish it, or no such series stands here.
fn occurrence(r: &Run, space_id: Option<&Jv>, task: Option<&Jv>, day: Option<&Jv>, me: Option<&Jv>, sender: Option<&Jv>) -> S<Option<Jv>> {
    let Some(house) = space(r, space_id)? else { return Ok(None) };
    if !matches!(day, Some(Jv::Str(d)) if d.len() >= 10 && d.len() <= MAX_DAY_LEN) {
        return Ok(None);
    }
    let mut found = None;
    for t in list(r, &tasks_key(space_id)) {
        if same(dot(Some(&t), "id")?.as_ref(), task) {
            found = Some(t);
            break;
        }
    }
    let Some(t) = found else { return Ok(None) };
    if !truthy(dot(Some(&t), "recurrence")?.as_ref()) || truthy(dot(Some(&t), "parentTaskId")?.as_ref()) {
        return Ok(None);
    }
    if let Some(from) = sender {
        let theirs = standing(&house, Some(from))?;
        if !(theirs.may_all() || theirs.owns(dot(Some(&t), "createdBy")?.as_ref())? || has_task(&theirs, &t)?) {
            return Ok(None);
        }
    }
    let members = match dot(Some(&house), "members")? {
        Some(v @ Jv::Arr(_)) => js::iterate(&v)?,
        _ => Vec::new(),
    };
    let mine = standing(&house, me)?;
    let mut others: Vec<Jv> = Vec::new();
    for id in named(&t)? {
        let member = member_of(&members, &id)?;
        if !mine.owns(Some(&id))? && !others.iter().any(|x| same(Some(x), Some(&member))) {
            others.push(member);
        }
    }
    let row = if has_task(&mine, &t)? {
        let mut o = row(&members, &t)?;
        o.set("occurrence", day.cloned());
        o.done()
    } else {
        Jv::Null
    };
    let mut out = Lit::new();
    out.set("row", Some(row)).set("others", Some(Jv::Arr(others)));
    Ok(Some(out.done()))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let (sp, me) = (a("spaceId")?, a("me")?);
    match op {
        "housePointsFinished" => Ok(Some(finished(r, sp.as_ref(), me.as_ref())?)),
        "housePointsOccurrence" => {
            let (task, day, sender) = (a("taskId")?, a("day")?, a("sender")?);
            occurrence(r, sp.as_ref(), task.as_ref(), day.as_ref(), me.as_ref(), sender.as_ref())
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
