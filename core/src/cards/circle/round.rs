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
    /// 5987d: TS `pickCatchUp` with the items as they stand — `author` a
    /// text (none when empty or no text), `audience` a list (its length;
    /// anything else none), `deleted` only when `true`.
    CatchUpOwed { items: Vec<Value>, mine: Vec<String> },
    /// 5987d: the reach of my moments, appointments and lists of the group
    /// (5192c–e): `members` the group's device ids, `askerId` the asking
    /// device, `mine` the ids of my account, `proven` the pairs one device
    /// proved of the other's account (card 4's), `today` as `YYYY-MM-DD`.
    CatchUpReach { kind: String, members: Vec<String>, asker_id: String, today: String, mine: Vec<String>, proven: Vec<(String, String)>, items: Vec<Value> },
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
            "catchUpOwed" => {
                let Value::Array(items) = m.required("items")? else { return Err("round question: `items` is no list".into()) };
                RoundQuery::CatchUpOwed { items, mine: m.strings("mine")? }
            }
            "catchUpReach" => {
                let kind = m.string("kind")?;
                if !matches!(kind.as_str(), "moment" | "event" | "list") {
                    return Err(format!("round question: unknown catch-up kind `{kind}`"));
                }
                let Value::Array(pairs) = m.required("proven")? else { return Err("round question: `proven` is no list".into()) };
                let mut proven = Vec::with_capacity(pairs.len());
                for p in pairs {
                    match p {
                        Value::Array(xy) if xy.len() == 2 => match (&xy[0], &xy[1]) {
                            (Value::String(x), Value::String(y)) => proven.push((x.clone(), y.clone())),
                            _ => return Err("round question: a proven pair holds a non-text".into()),
                        },
                        _ => return Err("round question: a proven pair is no pair".into()),
                    }
                }
                let Value::Array(items) = m.required("items")? else { return Err("round question: `items` is no list".into()) };
                RoundQuery::CatchUpReach { kind, members: m.strings("members")?, asker_id: m.string("askerId")?, today: m.string("today")?, mine: m.strings("mine")?, proven, items }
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

/// `!!v` of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(t)) => !t.is_empty(),
        Some(_) => true,
    }
}

/// 5987d: an item as `pickCatchUp` reads it.
fn owed_item(v: &Value) -> CatchUpItem {
    let author = match v.get("author") {
        Some(Value::String(a)) if !a.is_empty() => Some(a.clone()),
        _ => None,
    };
    let audience = match v.get("audience") {
        Some(Value::Array(a)) => a.len(),
        _ => 0,
    };
    CatchUpItem { author, audience, deleted: matches!(v.get("deleted"), Some(Value::Bool(true))) }
}

/// 5987d (5192c–e): which of my moments, appointments and lists of a group a
/// newcomer gets, and how it joins them. The asker is the first member of
/// its account; the others are the members neither mine nor the asker. An
/// item one of the others is not reached by (a recipient, an invitee, a
/// viewer, a list member — of the same account) was made for chosen people
/// and does not go; neither does a removed moment, a shielded or past
/// appointment (no series, its end or day before today), a withdrawn list or
/// one I only see. Without the asker among the members no appointment or
/// list goes. The newcomer is added to a moment's recipients; an appointment
/// or list that reaches it already goes as it is, else it joins as a viewer
/// where there are viewers, else as an invitee (appointment) or list member.
pub fn catch_up_reach(kind: &str, members: &[String], asker_id: &str, today: &str, mine: &[String], proven: &[(String, String)], items: &[Value]) -> Value {
    let same = |x: &str, y: &str| x == y || proven.iter().any(|(a, b)| (a == x && b == y) || (a == y && b == x));
    let is_mine: HashSet<&str> = mine.iter().map(String::as_str).collect();
    let asker = members.iter().position(|m| same(m, asker_id));
    if kind != "moment" && asker.is_none() {
        return json!({ "asker": Value::Null, "picks": [] });
    }
    let others: Vec<&str> = members.iter().enumerate().filter(|(i, m)| !is_mine.contains(m.as_str()) && Some(*i) != asker).map(|(_, m)| m.as_str()).collect();
    let reached = |it: &Value| -> Vec<String> {
        match it.get("reached") {
            Some(Value::Array(a)) => a.iter().filter_map(|r| r.as_str().map(str::to_string)).collect(),
            _ => Vec::new(),
        }
    };
    let deleted = |it: &Value| -> bool {
        match kind {
            "moment" => truthy(it.get("removed")),
            "event" => {
                let end = match it.get("endDate") {
                    None | Some(Value::Null) => it.get("date"),
                    e => e,
                };
                truthy(it.get("shielded")) || (!truthy(it.get("rrule")) && matches!(end, Some(Value::String(d)) if d.as_str() < today))
            }
            _ => truthy(it.get("revoked")) || truthy(it.get("viewer")),
        }
    };
    let owed: Vec<CatchUpItem> = items
        .iter()
        .map(|it| {
            let r = reached(it);
            let missing = others.iter().filter(|&&o| !r.iter().any(|x| same(o, x))).count();
            let author = match it.get("author") {
                Some(Value::String(a)) if !a.is_empty() => Some(a.clone()),
                _ => None,
            };
            CatchUpItem { author, audience: usize::from(missing > 0), deleted: deleted(it) }
        })
        .collect();
    let own: Vec<String> = owed.iter().filter_map(|o| o.author.clone()).filter(|a| is_mine.contains(a.as_str())).collect();
    let picks: Vec<Value> = catch_up(&owed, &own)
        .into_iter()
        .map(|i| {
            let it = &items[i];
            let join = if kind == "moment" {
                "add"
            } else if asker.is_some_and(|k| reached(it).iter().any(|r| same(&members[k], r))) {
                "none"
            } else if it.get("viewers").and_then(Value::as_f64).is_some_and(|v| v > 0.0) {
                "viewer"
            } else if kind == "event" {
                "invitee"
            } else {
                "member"
            };
            json!({ "i": i, "join": join })
        })
        .collect();
    json!({ "asker": asker, "picks": picks })
}

pub fn query(_cx: &Context, q: RoundQuery) -> Result<Value, CoreError> {
    Ok(match q {
        RoundQuery::InRound { ids, round, mine } => json!(in_round(&ids, &round, &mine)),
        RoundQuery::Split { only_here } => split(&only_here),
        RoundQuery::TaskDone { status, members } => json!(task_done(status.as_deref(), &members)),
        RoundQuery::AlltagShown { grouped, stage, attending, view_only } => json!(alltag_shown(grouped, stage.as_deref(), attending, view_only)),
        RoundQuery::KeepGroup { known, ended, member } => json!(keep_group(known, ended, member)),
        RoundQuery::CatchUp { items, mine } => json!(catch_up(&items, &mine)),
        RoundQuery::CatchUpOwed { items, mine } => json!(catch_up(&items.iter().map(owed_item).collect::<Vec<_>>(), &mine)),
        RoundQuery::CatchUpReach { kind, members, asker_id, today, mine, proven, items } => catch_up_reach(&kind, &members, &asker_id, &today, &mine, &proven, &items),
    })
}
