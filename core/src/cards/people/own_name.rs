//! My name on what I send (card 4, 3005e/ai, Aras 2943t #2, 4115t; 4458f),
//! moved into the core from `src/app/lib/own-name-gate.ts`. It reaches a
//! recipient only if he may see my „Persönliche Daten"; a packet that goes to
//! a list unchanged follows the strictest of them. Otherwise MY rows in it
//! lose their name (the wire copy only) and the receiver resolves me himself.
//!
//! * **The reach:** a further own identity's device (a profile, 3301) speaks
//!   under that profile's nickname — it passes; else every person the packet
//!   reaches must be allowed (asked of the web: `memberListMayCarryMyName`).
//! * **Who a packet reaches:** a task invitation — the recipients, the task's
//!   members and originator, the invitation's members; a task-list
//!   invitation — the recipients, the list's members and originator, each
//!   item's members and originator; a Kreis area's state — the group's
//!   members, else the recipients, and an item meant for some members (its
//!   audience) only those of them (or, with no member among them, the
//!   recipients in it).
//! * **Which rows lose the name:** mine (this device and the account's
//!   roster; a sent packet also its speaker) that carry a name — in a task,
//!   once one of my rows or call-offs has a name, ALL my rows or call-offs
//!   are blanked; nothing changes where no row of mine is named.
//! * **New contacts** (a Haus invite) see what a contact without a category
//!   sees; a Haus' members are a list like any other.
//!
//! Only facts cross (ids and whether a row carries a name) — a moment may
//! carry its photo inline. The core answers a plan (gate or not, which rows,
//! which fields); `own-name-gate.ts` builds the wire copy from it, keeping
//! every other member as it was. What stays on the web: who may see my
//! personal data (card 4's visibility and categories, the block list, the
//! account roster — asked with `{"need": "carry"}`), whether a device is a
//! further own identity's (`{"need": "further"}`), the copies.

use serde_json::{json, Value};

use super::js;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum Query {
    /// `ownNameMayReach(ids, speaker)`.
    Reach { ids: Vec<String>, speaker: Option<String>, answers: String },
    /// A task invitation's plan — `facts` JSON text.
    Task { facts: String, answers: String },
    /// A task-list invitation's plan.
    TaskList { facts: String, answers: String },
    /// Rows and fields over one people list (the areas, moments, a field).
    Rows { facts: String, answers: String },
    /// `groupAudience(members, recipients, audience)`.
    Audience { members: Vec<String>, recipients: Vec<String>, audience: Option<Vec<String>> },
    /// `ownNameToNewContacts(name, speaker)` — `named` whether a name is there.
    NewContacts { named: bool, speaker: Option<String>, answers: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    let opt_list = |m: &mut Members, k: &str| -> Result<Option<Vec<String>>, String> {
        match m.value(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => a.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("`{k}` holds a non-string"))).collect::<Result<_, _>>().map(Some),
            _ => Err(format!("`{k}` is no list")),
        }
    };
    Ok(match q {
        "reach" => Query::Reach { ids: m.strings("ids")?, speaker: m.opt_string("speaker")?, answers: m.string("answers")? },
        "task" => Query::Task { facts: m.string("facts")?, answers: m.string("answers")? },
        "taskList" => Query::TaskList { facts: m.string("facts")?, answers: m.string("answers")? },
        "rows" => Query::Rows { facts: m.string("facts")?, answers: m.string("answers")? },
        "audience" => Query::Audience { members: m.strings("members")?, recipients: m.strings("recipients")?, audience: opt_list(m, "audience")? },
        "newContacts" => Query::NewContacts { named: m.bool("named")?, speaker: m.opt_string("speaker")?, answers: m.string("answers")? },
        other => return Err(format!("people query: unknown variant `ownName.{other}`")),
    })
}

/// What the web answered so far: whether the speaker is a further identity's,
/// whether the people list may carry my name.
struct Answers(Jv);

impl Answers {
    fn flag(&self, k: &str) -> Option<bool> {
        match self.0.get(k) {
            Some(Jv::Bool(b)) => Some(*b),
            _ => None,
        }
    }
}

/// `ownNameMayReach(people, speaker)`: `Err(need)` until the web answered.
fn reach(people: &[String], speaker: Option<&str>, ans: &Answers) -> Result<bool, Value> {
    if speaker.is_some_and(|s| !s.is_empty()) {
        match ans.flag("further") {
            None => return Err(json!({ "need": "further", "speaker": speaker })),
            Some(true) => return Ok(true),
            Some(false) => {}
        }
    }
    match ans.flag("carry") {
        None => Err(json!({ "need": "carry", "ids": people })),
        Some(b) => Ok(b),
    }
}

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("own name: {what}"))
}

fn text(v: Option<&Jv>) -> Option<String> {
    v.and_then(Jv::as_str).map(String::from_utf16_lossy)
}

/// `[[id, named], …]`.
fn rows(v: Option<&Jv>) -> Result<Option<Vec<(String, bool)>>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Arr(a)) => a
            .iter()
            .map(|r| match r {
                Jv::Arr(p) if p.len() == 2 => Ok((text(Some(&p[0])).unwrap_or_default(), matches!(p[1], Jv::Bool(true)))),
                _ => Err(bad("a row is no [id, named]")),
            })
            .collect::<Result<_, _>>()
            .map(Some),
        _ => Err(bad("rows are no list")),
    }
}

fn strings(v: Option<&Jv>) -> Result<Vec<String>, CoreError> {
    match v {
        Some(Jv::Arr(a)) => a.iter().map(|x| text(Some(x)).ok_or_else(|| bad("an id is no text"))).collect(),
        _ => Err(bad("an id list is missing")),
    }
}

/// `blankRows`: the positions of my named rows — none when no row of mine is named.
fn blank_named(rows: &[(String, bool)], mine: &[String]) -> Option<Vec<usize>> {
    let hit: Vec<usize> = rows.iter().enumerate().filter(|(_, (id, named))| *named && mine.contains(id)).map(|(i, _)| i).collect();
    (!hit.is_empty()).then_some(hit)
}

struct TaskFacts {
    rows: Option<Vec<(String, bool)>>,
    invited_by: Option<String>,
    /// `[key, by, named]` of each call-off.
    marks: Option<Vec<(String, String, bool)>>,
}

fn task_facts(v: &Jv) -> Result<TaskFacts, CoreError> {
    let marks = match v.get("marks") {
        None | Some(Jv::Null) => None,
        Some(Jv::Arr(a)) => Some(
            a.iter()
                .map(|m| match m {
                    Jv::Arr(p) if p.len() == 3 => Ok((text(Some(&p[0])).unwrap_or_default(), text(Some(&p[1])).unwrap_or_default(), matches!(p[2], Jv::Bool(true)))),
                    _ => Err(bad("a call-off is no [key, by, named]")),
                })
                .collect::<Result<_, _>>()?,
        ),
        _ => return Err(bad("call-offs are no list")),
    };
    Ok(TaskFacts { rows: rows(v.get("rows"))?, invited_by: text(v.get("invitedBy")).filter(|s| !s.is_empty()), marks })
}

/// `taskPeople`: its members and its originator.
fn task_people(t: &TaskFacts) -> Vec<String> {
    let mut out: Vec<String> = t.rows.iter().flatten().map(|(id, _)| id.clone()).collect();
    out.extend(t.invited_by.clone());
    out
}

/// `blankMineInTask`: all my rows once one of them is named; all my call-offs once one is.
fn task_plan(t: &TaskFacts, mine: &[String]) -> Value {
    let rows_hit = t.rows.as_ref().is_some_and(|r| r.iter().any(|(id, named)| *named && mine.contains(id)));
    let marks_hit = t.marks.as_ref().is_some_and(|m| m.iter().any(|(_, by, named)| *named && mine.contains(by)));
    let rows: Option<Vec<usize>> = rows_hit.then(|| t.rows.iter().flatten().enumerate().filter(|(_, (id, _))| mine.contains(id)).map(|(i, _)| i).collect());
    let marks: Option<Vec<String>> = marks_hit.then(|| t.marks.iter().flatten().filter(|(_, by, _)| mine.contains(by)).map(|(k, ..)| k.clone()).collect());
    json!({ "rows": rows, "marks": marks })
}

/// `mineSet(speaker)`.
fn mine_of(f: &Jv) -> Result<Vec<String>, CoreError> {
    let mut own = strings(f.get("own"))?;
    if let Some(s) = text(f.get("speaker")).filter(|s| !s.is_empty()) {
        own.push(s);
    }
    Ok(own)
}

pub fn group_audience(members: &[String], recipients: &[String], audience: Option<&[String]>) -> Vec<String> {
    match audience {
        Some(keep) if !keep.is_empty() => {
            let m: Vec<String> = members.iter().filter(|x| keep.contains(x)).cloned().collect();
            if m.is_empty() {
                recipients.iter().filter(|x| keep.contains(x)).cloned().collect()
            } else {
                m
            }
        }
        _ => {
            if members.is_empty() {
                recipients.to_vec()
            } else {
                members.to_vec()
            }
        }
    }
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    macro_rules! reach_or_need {
        ($people:expr, $speaker:expr, $ans:expr) => {
            match reach($people, $speaker, $ans) {
                Ok(b) => b,
                Err(need) => return Ok(need),
            }
        };
    }
    Ok(match q {
        Query::Reach { ids, speaker, answers } => json!(reach_or_need!(&ids, speaker.as_deref(), &Answers(js::parse(&answers)?))),
        Query::Task { facts, answers } => {
            let f = js::parse(&facts)?;
            let ans = Answers(js::parse(&answers)?);
            let task = task_facts(f.get("task").ok_or_else(|| bad("no task"))?)?;
            let members = rows(f.get("members"))?.unwrap_or_default();
            let mut people = strings(f.get("recipients"))?;
            people.extend(task_people(&task));
            people.extend(members.iter().map(|(id, _)| id.clone()));
            let speaker = text(f.get("speaker"));
            if reach_or_need!(&people, speaker.as_deref(), &ans) {
                return Ok(json!({ "gate": false }));
            }
            let mine = mine_of(&f)?;
            let m: Vec<usize> = members.iter().enumerate().filter(|(_, (id, named))| *named && mine.contains(id)).map(|(i, _)| i).collect();
            json!({ "gate": true, "task": task_plan(&task, &mine), "members": m })
        }
        Query::TaskList { facts, answers } => {
            let f = js::parse(&facts)?;
            let ans = Answers(js::parse(&answers)?);
            let invited = rows(f.get("invitedMembers"))?;
            let items: Option<Vec<TaskFacts>> = match f.get("items") {
                None | Some(Jv::Null) => None,
                Some(Jv::Arr(a)) => Some(a.iter().map(task_facts).collect::<Result<_, _>>()?),
                _ => return Err(bad("items are no list")),
            };
            let mut people = strings(f.get("recipients"))?;
            people.extend(invited.iter().flatten().map(|(id, _)| id.clone()));
            people.extend(text(f.get("invitedBy")).filter(|s| !s.is_empty()));
            for t in items.iter().flatten() {
                people.extend(task_people(t));
            }
            let speaker = text(f.get("speaker"));
            if reach_or_need!(&people, speaker.as_deref(), &ans) {
                return Ok(json!({ "gate": false }));
            }
            let mine = mine_of(&f)?;
            let members: Option<Vec<usize>> = invited.map(|r| r.iter().enumerate().filter(|(_, (id, named))| *named && mine.contains(id)).map(|(i, _)| i).collect());
            let items: Option<Vec<Value>> = items.map(|ts| ts.iter().map(|t| task_plan(t, &mine)).collect());
            json!({ "gate": true, "members": members, "items": items })
        }
        Query::Rows { facts, answers } => {
            let f = js::parse(&facts)?;
            let ans = Answers(js::parse(&answers)?);
            let people = strings(f.get("people"))?;
            let speaker = text(f.get("speaker"));
            if reach_or_need!(&people, speaker.as_deref(), &ans) {
                return Ok(json!({ "gate": false }));
            }
            let mine = mine_of(&f)?;
            let mut sets = serde_json::Map::new();
            if let Some(Jv::Obj(o)) = f.get("sets") {
                for (k, v) in o.iter() {
                    sets.insert(k.to_string(), json!(rows(Some(v))?.and_then(|r| blank_named(&r, &mine))));
                }
            }
            let mut fields = serde_json::Map::new();
            if let Some(Jv::Obj(o)) = f.get("fields") {
                for (k, v) in o.iter() {
                    // `[id, named, mineOnly]`: a named field of mine — or, when not
                    // asked about mine (a comment's own author, a remover), any named one.
                    let Jv::Arr(p) = v else { return Err(bad("a field is no [id, named, mineOnly]")) };
                    let named = matches!(p.get(1), Some(Jv::Bool(true)));
                    let mine_only = !matches!(p.get(2), Some(Jv::Bool(false)));
                    let id = text(p.first()).unwrap_or_default();
                    fields.insert(k.to_string(), json!(named && (!mine_only || mine.contains(&id))));
                }
            }
            json!({ "gate": true, "sets": sets, "fields": fields })
        }
        Query::Audience { members, recipients, audience } => json!(group_audience(&members, &recipients, audience.as_deref())),
        Query::NewContacts { named, speaker, answers } => {
            if !named {
                return Ok(json!(false));
            }
            let ans = Answers(js::parse(&answers)?);
            if speaker.as_deref().is_some_and(|s| !s.is_empty()) {
                match ans.flag("further") {
                    None => return Ok(json!({ "need": "further", "speaker": speaker })),
                    Some(true) => return Ok(json!(true)),
                    Some(false) => {}
                }
            }
            match ans.flag("personalNew") {
                None => json!({ "need": "personalNew" }),
                Some(b) => json!(b),
            }
        }
    })
}
