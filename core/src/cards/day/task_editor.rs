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
//! What stays with the caller: who the members are and how they are named,
//! sending the task, its pictures, and the words.

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{self, def, get, iterate_or_empty, or_undef, to_num, truthy, undef};
use super::members::locked;
use super::reminders::minute_of_day;
use super::tasks::{is_invited, obj, parse_occ, position, Answer, Session};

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

    /// A new task from the page's fields.
    pub fn make(&mut self, patch: Option<&Jv>, new_id: Option<&Jv>) -> R<Answer> {
        let input = Jv::Obj(fields(patch, None)?);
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
