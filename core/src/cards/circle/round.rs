//! The round rules of a group window (card 11 11.2; 4456b), moved into the
//! core from `src/app/lib/kreis-round.ts`: which shared entries a group shows
//! (3382aq: ALL its people other than mine are in the round; my own devices
//! count neither way; an entry of only mine is in no group), how many rows an
//! area gets (two, the rest behind „+N weitere"; 3336: an appointment set only
//! for the others keeps its own row and is not counted) and when a group task
//! is done (4220r: when every invited person is done; without invited people
//! my own status stands).
//!
//! **Start module** (card 0.134.5): the test device's scenario
//! `family.group-round` asks without waiting for the cards module, and the
//! group window builds its rows synchronously.
//!
//! 4699 (card 0.1.121): whether an appointment stands in Alltag by the stage
//! „Im Alltag anzeigen" of its group, and (4699n) whether a received item
//! keeps the group it names.
//!
//! 5192 (card 11.69): which items a member owes a newcomer who asks for what
//! the group already holds — made for the whole group (no audience), not
//! deleted, and made by this member.
//!
//! What stays on the web: which entries belong to a group by their mark
//! (`groupId`), the dates, the sorting, the rows themselves (the core answers
//! positions, the web keeps its items).

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum RoundQuery {
    /// TS `inRound(ids, round, mine)`.
    InRound { ids: Vec<String>, round: Vec<String>, mine: Vec<String> },
    /// TS `splitRoundRows(sorted)`, given each row's `onlyHere` (truthy):
    /// `{items, more, moreAt}` — `items` the positions shown, `moreAt` the
    /// position of the first counted hidden row (or null).
    Split { only_here: Vec<bool> },
    /// TS `circleTaskDone(task)`: `status` the task's own, `members` each
    /// invited person's status (null when none is set).
    TaskDone { status: Option<String>, members: Vec<Option<String>> },
    /// TS `eventShownInAlltag(ev, places)`: `grouped` the appointment names a
    /// group, `stage` the person's stage for it (absent = „none"), `attending`
    /// (`organizerAttending !== false`), `viewOnly` a received one only to look at.
    AlltagShown { grouped: bool, stage: Option<String>, attending: bool, view_only: bool },
    /// TS `receivedGroupId`: the group stands here (`known`), my membership
    /// ended (`ended`), its sender is one of its members (`member`).
    KeepGroup { known: bool, ended: bool, member: bool },
    /// TS `pickCatchUp(items, authorOf, mine)` (5192): each item's `author`
    /// (null = none), `audience` (its length; null = none) and `deleted`;
    /// `mine` the authors that are this member's account. Answers the
    /// positions to send.
    CatchUp { items: Vec<CatchUpItem>, mine: Vec<String> },
}

#[derive(Debug, Clone)]
pub struct CatchUpItem {
    pub author: Option<String>,
    pub audience: usize,
    pub deleted: bool,
}

impl RoundQuery {
    pub fn parse(v: Value) -> Result<RoundQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "round question")?;
        let out = match q.as_str() {
            "inRound" => RoundQuery::InRound { ids: m.strings("ids")?, round: m.strings("round")?, mine: m.strings("mine")? },
            "split" => {
                let list = m.required("onlyHere")?;
                let Value::Array(a) = list else { return Err("round question: `onlyHere` is no list".into()) };
                let mut only_here = Vec::with_capacity(a.len());
                for x in a {
                    let Value::Bool(b) = x else { return Err("round question: `onlyHere` holds a non-boolean".into()) };
                    only_here.push(b);
                }
                RoundQuery::Split { only_here }
            }
            "taskDone" => {
                let status = m.opt_string("status")?;
                let list = m.required("members")?;
                let Value::Array(a) = list else { return Err("round question: `members` is no list".into()) };
                let mut members = Vec::with_capacity(a.len());
                for x in a {
                    members.push(match x {
                        Value::Null => None,
                        Value::String(s) => Some(s),
                        _ => return Err("round question: a member's status is no text".into()),
                    });
                }
                RoundQuery::TaskDone { status, members }
            }
            "alltagShown" => RoundQuery::AlltagShown {
                grouped: m.bool("grouped")?,
                stage: m.opt_string("stage")?,
                attending: m.bool("attending")?,
                view_only: m.bool("viewOnly")?,
            },
            "catchUp" => {
                let list = m.required("items")?;
                let Value::Array(a) = list else { return Err("round question: `items` is no list".into()) };
                let mut items = Vec::with_capacity(a.len());
                for x in a {
                    let Value::Object(o) = x else { return Err("round question: a catch-up item is no object".into()) };
                    let author = match o.get("author") {
                        None | Some(Value::Null) => None,
                        Some(Value::String(t)) => Some(t.clone()),
                        _ => return Err("round question: a catch-up author is no text".into()),
                    };
                    let audience = match o.get("audience") {
                        None | Some(Value::Null) => 0,
                        Some(Value::Number(n)) => n.as_u64().ok_or("round question: a catch-up audience is no count")? as usize,
                        _ => return Err("round question: a catch-up audience is no count".into()),
                    };
                    let deleted = matches!(o.get("deleted"), Some(Value::Bool(true)));
                    items.push(CatchUpItem { author, audience, deleted });
                }
                RoundQuery::CatchUp { items, mine: m.strings("mine")? }
            }
            "keepGroup" => RoundQuery::KeepGroup { known: m.bool("known")?, ended: m.bool("ended")?, member: m.bool("member")? },
            other => return Err(format!("round question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// 3382aq: every person other than mine is in the round, and there is one.
pub fn in_round(ids: &[String], round: &[String], mine: &[String]) -> bool {
    let round: HashSet<&str> = round.iter().map(String::as_str).collect();
    let mine: HashSet<&str> = mine.iter().map(String::as_str).collect();
    let mut others = ids.iter().map(String::as_str).filter(|id| !mine.contains(id)).peekable();
    others.peek().is_some() && others.all(|id| round.contains(id))
}

/// Two rows, then the rows set only for the others (3336), then „more".
pub fn split(only_here: &[bool]) -> Value {
    let mut items: Vec<usize> = (0..only_here.len().min(2)).collect();
    let mut more = 0usize;
    let mut more_at: Option<usize> = None;
    for (i, &here) in only_here.iter().enumerate().skip(2) {
        if here {
            items.push(i);
        } else {
            more += 1;
            more_at.get_or_insert(i);
        }
    }
    json!({ "items": items, "more": more, "moreAt": more_at })
}

/// 4220r: done when every invited person is done; else my own status.
pub fn task_done(status: Option<&str>, members: &[Option<String>]) -> bool {
    if members.is_empty() {
        return status == Some("done");
    }
    members.iter().all(|m| m.as_deref() == Some("done"))
}

/// 4699: without a group as `inMyCalendar` (I attend it); with one by the
/// stage — „none" never, „mine" when I attend it and am not only a viewer
/// (4699n), „all" every one. An unknown stage reads as „none".
pub fn alltag_shown(grouped: bool, stage: Option<&str>, attending: bool, view_only: bool) -> bool {
    if !grouped {
        return attending;
    }
    match stage {
        Some("mine") => attending && !view_only,
        Some("all") => true,
        _ => false,
    }
}

/// 4699n: a received item keeps its group only where the group stands here,
/// I am still in it, and its sender is one of its members.
pub fn keep_group(known: bool, ended: bool, member: bool) -> bool {
    known && !ended && member
}

/// 5192: the items a member owes a newcomer — no audience (the whole group,
/// 11.13), not deleted, and its own (an author of this member's account).
pub fn catch_up(items: &[CatchUpItem], mine: &[String]) -> Vec<usize> {
    let mine: HashSet<&str> = mine.iter().map(String::as_str).collect();
    items
        .iter()
        .enumerate()
        .filter(|(_, it)| !it.deleted && it.audience == 0 && it.author.as_deref().is_some_and(|a| !a.is_empty() && mine.contains(a)))
        .map(|(i, _)| i)
        .collect()
}

pub fn query(_cx: &Context, q: RoundQuery) -> Result<Value, CoreError> {
    Ok(match q {
        RoundQuery::InRound { ids, round, mine } => json!(in_round(&ids, &round, &mine)),
        RoundQuery::Split { only_here } => split(&only_here),
        RoundQuery::TaskDone { status, members } => json!(task_done(status.as_deref(), &members)),
        RoundQuery::AlltagShown { grouped, stage, attending, view_only } => json!(alltag_shown(grouped, stage.as_deref(), attending, view_only)),
        RoundQuery::KeepGroup { known, ended, member } => json!(keep_group(known, ended, member)),
        RoundQuery::CatchUp { items, mine } => json!(catch_up(&items, &mine)),
    })
}
