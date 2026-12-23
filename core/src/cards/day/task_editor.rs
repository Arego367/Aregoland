//! What the page „Neue Aufgabe" / „Aufgabe bearbeiten" reads and writes
//! (card 5 5.39, 5.45), moved from `task-reminder-rows.ts`, `DayView.tsx` and
//! `CalendarScreen.tsx` (4477qz), so the web and the native app save one task
//! from the same fields.
//!
//! **The reminder rows** (4894): one row of „Erinnerung" is `{choice,
//! minutes, customN, customUnit, date}` — `due`, `day1`, `week1`, `custom`
//! (n days or weeks before) or `date` (one fixed day). [`rule_row`] reads a
//! stored rule as its row, [`row_rule`] a row as the rule, [`saved_rules`]
//! what the task keeps of its rows.
//!
//! **The fields** ([`fields`]): the page hands in what it shows. A member it
//! does not name stays as stored, one named `undefined` goes. What only
//! stands with something else goes with it: the repetition and „Muss bis"
//! with the due date; the turns and „Wird wichtiger" with the repetition;
//! „Mehrmals am Tag" with the repetition or its count; the approval with the
//! members.
//!
//! **The switches** (5267, 4477sp): „Weitere Angaben" holds only switches.
//! [`switches`] says which stand on for a stored task and what lies under
//! each, [`switch_fields`] what they save: a switch turned off drops what
//! stands under it (the priority goes back to normal).
//!
//! What stays with the caller: who the members are and how they are named,
//! sending the task, its pictures, and the words.

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{self, def, get, iterate_or_empty, or_undef, to_num, truthy, undef};
use super::members::locked;
use super::reminders::minute_of_day;
use super::tasks::{clamp_priority, dependencies, is_invited, key_text, obj, parse_occ, position, priority, Answer, Session, PRIORITY_DEFAULT};

type R<T> = Result<T, CoreError>;

/// 09:00 — a new row's time.
const DEFAULT_MINUTES: f64 = 540.0;

/// Every member of a task the page may write; anything else handed in is not.
const FIELDS: [&str; 22] = [
    "title", "dueDate", "listId", "description", "photos", "color", "reminder", "reminders", "recurrence", "invitedMembers",
    "invitedBy", "groupId", "viewers", "dependsOn", "allowMultiTap", "timesPerDay", "dueTime", "turns", "timeBlockId",
    "priority", "priorityEscalation", "requiresApproval",
];

fn row(choice: &str, minutes: f64, n: f64, unit: &str, date: Jv) -> Jv {
    obj(vec![
        ("choice", Jv::s(choice)),
        ("minutes", Jv::Num(minutes)),
        ("customN", Jv::Num(n)),
        ("customUnit", Jv::s(unit)),
        ("date", date),
    ])
}

/// The row a new task starts with, and „Erinnerung hinzufügen" adds.
pub fn new_row() -> Jv {
    row("due", DEFAULT_MINUTES, 2.0, "days", Jv::s(""))
}

/// A stored rule as its row (an old single `reminder` reads as „Am Fälligkeitstag").
pub fn rule_row(rule: Option<&Jv>) -> R<Jv> {
    let minutes = minute_of_day(rule)?;
    let on = get(rule, "onDate")?;
    if truthy(on) {
        return Ok(row("date", minutes, 2.0, "days", or_undef(on.cloned())));
    }
    let lead = match def(get(rule, "leadDays")?) {
        Some(Jv::Num(n)) if n.is_finite() => js::max(0.0, n.floor()),
        _ => 0.0,
    };
    let none = Jv::s("");
    Ok(if lead == 0.0 {
        row("due", minutes, 2.0, "days", none)
    } else if lead == 1.0 {
        row("day1", minutes, 2.0, "days", none)
    } else if lead == 7.0 {
        row("week1", minutes, 2.0, "days", none)
    } else if lead % 7.0 == 0.0 {
        row("custom", minutes, lead / 7.0, "weeks", none)
    } else {
        row("custom", minutes, lead, "days", none)
    })
}

/// The rows of a stored task: its `reminders`, else the one `reminder` of before.
pub fn rows_of(task: Option<&Jv>) -> R<Vec<Jv>> {
    let many = iterate_or_empty(get(task, "reminders")?)?;
    let one = get(task, "reminder")?;
    let rules = if !many.is_empty() {
        many
    } else if truthy(one) {
        one.cloned().into_iter().collect()
    } else {
        Vec::new()
    };
    rules.iter().filter(|r| truthy(Some(r))).map(|r| rule_row(Some(r))).collect()
}

fn choice_is(r: &Jv, choice: &str) -> R<bool> {
    Ok(get(Some(r), "choice")?.is_some_and(|c| c.is_str(choice)))
}

/// A row as the rule the task keeps.
pub fn row_rule(r: &Jv) -> R<Jv> {
    let mut rule = JsObject::new();
    rule.set("atMinutes", or_undef(get(Some(r), "minutes")?.cloned()));
    rule.set("channel", Jv::s("push"));
    if choice_is(r, "date")? {
        rule.set("onDate", or_undef(get(Some(r), "date")?.cloned()));
    } else if choice_is(r, "day1")? {
        rule.set("leadDays", Jv::Num(1.0));
    } else if choice_is(r, "week1")? {
        rule.set("leadDays", Jv::Num(7.0));
    } else if choice_is(r, "custom")? {
        let n = to_num(get(Some(r), "customN")?).floor();
        let n = if n >= 1.0 { n } else { 1.0 };
        let weeks = get(Some(r), "customUnit")?.is_some_and(|u| u.is_str("weeks"));
        rule.set("leadDays", Jv::Num(if weeks { n * 7.0 } else { n }));
    }
    Ok(Jv::Obj(rule))
}

/// What the task saves of its rows, `{reminders?, reminder?}`: a row that
/// counts from the due date only with one, a row on its own day only with its
/// date; `reminder` is the first plain due-date row, for devices that read
/// only one.
pub fn saved_rules(rows: Option<&Jv>, has_due: bool) -> R<Jv> {
    let mut rules = Vec::new();
    for r in iterate_or_empty(rows)? {
        let counts = if choice_is(&r, "date")? { truthy(get(Some(&r), "date")?) } else { has_due };
        if counts {
            rules.push(row_rule(&r)?);
        }
    }
    let mut plain = undef();
    for r in &rules {
        if !truthy(get(Some(r), "leadDays")?) && !truthy(get(Some(r), "onDate")?) {
            plain = r.clone();
            break;
        }
    }
    Ok(obj(vec![("reminders", if rules.is_empty() { undef() } else { Jv::Arr(rules) }), ("reminder", plain)]))
}

/// 18:00 — what „Muss bis" starts with.
const DUE_TIME: &str = "18:00";

/// „Mehrmals am Tag" counts from two.
fn times(n: Option<&Jv>) -> f64 {
    match def(n) {
        Some(Jv::Num(n)) if n.is_finite() => js::max(2.0, js::round(*n)),
        _ => 2.0,
    }
}

fn text(v: Option<&Jv>) -> Jv {
    if truthy(v) { or_undef(v.cloned()) } else { Jv::s("") }
}

/// The switches of „Weitere Angaben" for `task` (none = a new one, in the list
/// `list_id`): each with what lies under it; `raised` is the priority missed
/// days lifted it to on `today`, nothing when it is not above the chosen one;
/// `waits` = it waits for a task or an appointment.
pub fn switches(task: Option<&Jv>, list_id: Option<&Jv>, today: Option<&Jv>) -> R<Jv> {
    let task = def(task).filter(|t| !matches!(t, Jv::Null));
    let of = |k: &str| -> R<Option<Jv>> {
        Ok(match task {
            Some(_) => def(get(task, k)?).filter(|v| !matches!(v, Jv::Null)).cloned(),
            None => None,
        })
    };
    let on = |v: &Option<Jv>| truthy(v.as_ref());
    let (due_time, block, rises) = (of("dueTime")?, of("timeBlockId")?, of("priorityEscalation")?);
    let list = of("listId")?.or_else(|| def(list_id).cloned());
    let base = clamp_priority(of("priority")?.as_ref());
    let raised = match task {
        Some(_) => priority(task, today)?,
        None => base,
    };
    let waits = match task {
        Some(_) => !dependencies(task)?.is_empty(),
        None => false,
    };
    Ok(obj(vec![
        ("dueTimeOn", Jv::Bool(on(&due_time))),
        ("dueTime", if on(&due_time) { or_undef(due_time) } else { Jv::s(DUE_TIME) }),
        ("priorityOn", Jv::Bool(base != PRIORITY_DEFAULT || on(&rises))),
        ("priority", Jv::Num(base)),
        ("rises", Jv::Bool(on(&rises))),
        ("raised", if raised > base { Jv::Num(raised) } else { undef() }),
        ("multiOn", Jv::Bool(on(&of("allowMultiTap")?))),
        ("timesPerDay", Jv::Num(times(of("timesPerDay")?.as_ref()))),
        ("timeBlockOn", Jv::Bool(on(&block))),
        ("timeBlockId", text(block.as_ref())),
        ("waits", Jv::Bool(waits)),
        ("listOn", Jv::Bool(on(&list))),
        ("listId", text(list.as_ref())),
    ]))
}

/// `HH:MM`, as the time field hands it in.
fn clock(v: Option<&Jv>) -> Option<Jv> {
    let v = def(v)?;
    let ok = match v {
        Jv::Str(_) => {
            let t = key_text(Some(v));
            let b = t.as_bytes();
            b.len() == 5 && b[2] == b':' && [0, 1, 3, 4].iter().all(|i| b[*i].is_ascii_digit())
        }
        _ => false,
    };
    ok.then(|| v.clone())
}

/// What the switches save, as members of the page's patch: every one is
/// named, `undefined` for what its switch turned off. `has_due` and `repeats`
/// = the task has a due date and a repetition.
pub fn switch_fields(sw: Option<&Jv>, has_due: bool, repeats: bool) -> R<Jv> {
    let on = |k: &str| -> R<bool> { Ok(truthy(get(sw, k)?)) };
    let under = |switch: &str, k: &str| -> R<Jv> {
        let v = get(sw, k)?;
        Ok(if on(switch)? && truthy(v) { or_undef(v.cloned()) } else { undef() })
    };
    let (multi, prio) = (on("multiOn")?, on("priorityOn")?);
    Ok(obj(vec![
        ("dueTime", if has_due && on("dueTimeOn")? { or_undef(clock(get(sw, "dueTime")?)) } else { undef() }),
        ("priority", Jv::Num(if prio { clamp_priority(get(sw, "priority")?) } else { PRIORITY_DEFAULT })),
        ("priorityEscalation", if repeats && prio && on("rises")? { Jv::Bool(true) } else { undef() }),
        // 5267: with and without repeat; without one only with its count.
        ("allowMultiTap", if repeats || multi { Jv::Bool(multi) } else { undef() }),
        ("timesPerDay", if multi { Jv::Num(times(get(sw, "timesPerDay")?)) } else { undef() }),
        ("timeBlockId", under("timeBlockOn", "timeBlockId")?),
        ("listId", under("listOn", "listId")?),
    ]))
}

/// The page's `patch` as the members a task takes, over the `stored` one
/// (none = a new task). `reminderRows` stands for `reminder` and `reminders`.
fn fields(patch: Option<&Jv>, stored: Option<&Jv>) -> R<JsObject<Jv>> {
    let mut out = JsObject::new();
    if let Some(Jv::Obj(o)) = def(patch) {
        for k in FIELDS {
            if o.contains(k) {
                // `dependsOn: null` = none any more.
                let v = def(o.get(k)).filter(|v| !matches!(v, Jv::Null)).cloned();
                out.set(k, or_undef(v));
            }
        }
    }
    let stands = |out: &JsObject<Jv>, k: &str| -> R<bool> {
        if out.contains(k) {
            return Ok(truthy(def(out.get(k))));
        }
        Ok(truthy(match stored {
            Some(_) => get(stored, k)?,
            None => None,
        }))
    };
    let due = stands(&out, "dueDate")?;
    if let Some(rows) = def(get(patch, "reminderRows")?) {
        let saved = saved_rules(Some(rows), due)?;
        out.set("reminder", or_undef(get(Some(&saved), "reminder")?.cloned()));
        out.set("reminders", or_undef(get(Some(&saved), "reminders")?.cloned()));
    }
    let leave = |out: &mut JsObject<Jv>, k: &str| -> R<()> {
        if stands(out, k)? {
            out.set(k, undef());
        }
        Ok(())
    };
    if !due {
        leave(&mut out, "recurrence")?;
        leave(&mut out, "dueTime")?;
    }
    if !stands(&out, "recurrence")? {
        leave(&mut out, "turns")?;
        leave(&mut out, "priorityEscalation")?;
        if !stands(&out, "timesPerDay")? {
            leave(&mut out, "allowMultiTap")?;
        }
    }
    if !stands(&out, "invitedMembers")? {
        leave(&mut out, "requiresApproval")?;
    }
    Ok(out)
}

impl Session<'_> {
    /// What the page opens with: `{rows}` for a new task; for the task `id`
    /// (an occurrence opens its series) also `task`, `locked` (its content is
    /// somebody else's) and `shared` (others get it). Nothing when it is gone.
    pub fn editing(&mut self, id: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Option<Jv>> {
        if !truthy(id) {
            return Ok(Some(obj(vec![("rows", Jv::Arr(vec![new_row()]))])));
        }
        let all = self.load()?;
        let Some(i) = position(&all, Some(&master_id(id)?))? else { return Ok(None) };
        let task = Some(&all[i]);
        let viewers = matches!(get(task, "viewers")?, Some(Jv::Arr(a)) if !a.is_empty());
        Ok(Some(obj(vec![
            ("task", all[i].clone()),
            ("rows", Jv::Arr(rows_of(task)?)),
            ("locked", Jv::Bool(locked(task, me, own)?)),
            ("shared", Jv::Bool(viewers || is_invited(task)?)),
        ])))
    }

    /// A new task from the page's fields. Without a group of its own it takes
    /// the one its list was made in (4115t).
    pub fn make(&mut self, patch: Option<&Jv>, new_id: Option<&Jv>) -> R<Answer> {
        let mut input = fields(patch, None)?;
        if !truthy(def(input.get("groupId"))) && truthy(def(input.get("listId"))) {
            let lists = self.load_lists();
            if let Some(i) = position(&lists, def(input.get("listId")))? {
                let group = get(Some(&lists[i]), "groupId")?.filter(|g| truthy(Some(g))).cloned();
                if let Some(group) = group {
                    input.set("groupId", group);
                }
            }
        }
        let input = Jv::Obj(input);
        self.add(Some(&input), new_id)
    }

    /// The page's fields onto the task `id` (an occurrence writes its series):
    /// `{state: "saved", task}`; `locked` (somebody else's content, 163b) and
    /// `gone` write nothing.
    pub fn change(&mut self, id: Option<&Jv>, patch: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Jv> {
        let say = |state: &str| obj(vec![("state", Jv::s(state))]);
        let id = master_id(id)?;
        let all = self.load()?;
        let Some(i) = position(&all, Some(&id))? else { return Ok(say("gone")) };
        if locked(Some(&all[i]), me, own)? {
            return Ok(say("locked"));
        }
        let next = Jv::Obj(fields(patch, Some(&all[i]))?);
        match self.update(Some(&id), Some(&next))? {
            Answer::Ret(Some(task)) => Ok(obj(vec![("state", Jv::s("saved")), ("task", task)])),
            _ => Ok(say("gone")),
        }
    }
}

fn master_id(id: Option<&Jv>) -> R<Jv> {
    Ok(match parse_occ(id)? {
        Some((m, _)) => Jv::Str(m),
        None => or_undef(id.cloned()),
    })
}
