//! Abstimmungen (11.21, block 0.1.23), moved from `src/app/lib/poll.ts`: one
//! poll per group — question and options, single or multiple choice, an
//! optional deadline. Travels only P2P to the group's members (like the
//! Pinnwand and „Wer bringt was"), lies locally, never on the server — no
//! index (iron rule).
//!
//! Merge: ONE packet carries the whole poll. Question, options, deadline and
//! removal carry the poll's stamps `updatedAt` / `deletedAt` (LWW, creator
//! authority). The VOTES merge PER VOTER by LWW over their `updatedAt`
//! (union by `voterDeviceId`) — every voter is the only authority over their
//! own vote; two votes of different voters at the same time both survive,
//! the same person overwrites their old vote with the newer one.
//!
//! What lives here: the record `aregoland_polls` (read through the shelf,
//! written whole with the cap of 2950c), the readers, the own writers
//! (create, vote, remove), whether a poll is closed, the merge with the
//! creator and voter rules, and the receipt's questions (refused / waits for
//! the creator).
//!
//! What stays on the web (`poll.ts`): the events, the ids
//! (`crypto.getRandomValues`), the tallies the poll card shows over a record
//! it already holds (votes per option, voters, who voted — the names go
//! through the screen's own resolver, a function), the distributor's pot
//! with its stamp (`pollStamp`), the outgoing wire form (own-name gate) and
//! its send event, who is a member of the group (`isPollSenderMember`, group
//! store + account proof), the pending queues per line (the receipt queue
//! layer).

use serde_json::{json, Value};

use super::area::{self, AreaStore};
use super::ask::{Ask, Run};
use super::stamp;
use crate::cards::cooking::jsx::{self, Lit};
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The cap; trimmed first are removed polls (2950c).
const CAP: usize = 200;
/// Wire limits (2950c).
const QUESTION_MAX: usize = 500;
const OPTION_MAX: usize = 200;
const OPTIONS_MAX: usize = 50;

fn store() -> AreaStore {
    AreaStore { key: keys::AREGOLAND_POLLS, cap: CAP, mark_stamp: "deletedAt" }
}

#[derive(Debug, Clone)]
pub enum PollQuery {
    /// `readAll()` (JSON text) — the distributor's state and backfill.
    List,
    /// `loadPolls(groupId)` (JSON text).
    Load { group_id: String },
    /// `pollCount(groupId)`.
    Count { group_id: String },
    /// `isPollClosed(poll)`.
    Closed { poll: Option<String>, answers: Option<Value> },
    /// `isPollRefused(incoming, sender)`.
    Refused { incoming: Option<String> },
    /// `pollWaitsForCreator(incoming, sender)`.
    Waits { incoming: Option<String>, sender: String, answers: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum PollAction {
    /// `createPoll` with the adapter's ids: the poll's, then one per option
    /// that is not empty once trimmed. `multi` is `!!input.multi`;
    /// `device_id` is `me.deviceId` as JSON text; `audience` the members
    /// ticked in „… zuweisen" (4115t, JSON text, absent = the whole group).
    Create { group_id: String, question: String, options: Vec<String>, multi: bool, deadline: Option<String>, id: String, option_ids: Vec<String>, device_id: Option<String>, audience: Option<String>, answers: Option<Value> },
    /// `castVote(pollId, optionIds, me)`: `me.deviceId` / `me.name` as JSON text.
    Vote { poll_id: String, option_ids: Vec<String>, device_id: Option<String>, name: Option<String>, answers: Option<Value> },
    /// `removePoll(pollId)`.
    Remove { poll_id: String, answers: Option<Value> },
    /// `applyReceivedPoll(incoming, sender)` (`sender` set) and
    /// `applySyncedPoll(incoming)` (absent).
    Merge { incoming: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// The record half of `removeGroupPollsLocal(groupId)`.
    RemoveGroup { group_id: String, answers: Option<Value> },
    /// The record half of `moveGroupPollsLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropPollLocal(id)` — a removal note from my own device.
    Drop { id: Option<String>, answers: Option<Value> },
}

impl PollQuery {
    pub fn parse(v: Value) -> Result<PollQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "poll question")?;
        let q = match q.as_str() {
            "list" => PollQuery::List,
            "load" => PollQuery::Load { group_id: m.string("groupId")? },
            "count" => PollQuery::Count { group_id: m.string("groupId")? },
            "closed" => PollQuery::Closed { poll: m.opt_string("poll")?, answers: m.value("answers") },
            "refused" => PollQuery::Refused { incoming: m.opt_string("incoming")? },
            "waits" => PollQuery::Waits { incoming: m.opt_string("incoming")?, sender: m.string("sender")?, answers: m.value("answers") },
            other => return Err(format!("poll question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl PollAction {
    pub fn parse(v: Value) -> Result<PollAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "poll action")?;
        let a = match op.as_str() {
            "create" => PollAction::Create {
                group_id: m.string("groupId")?,
                question: m.string("question")?,
                options: m.strings("options")?,
                multi: m.bool("multi")?,
                deadline: m.opt_string("deadline")?,
                id: m.string("id")?,
                option_ids: m.strings("optionIds")?,
                device_id: m.opt_string("deviceId")?,
                audience: m.opt_string("audience")?,
                answers: m.value("answers"),
            },
            "vote" => PollAction::Vote {
                poll_id: m.string("pollId")?,
                option_ids: m.strings("optionIds")?,
                device_id: m.opt_string("deviceId")?,
                name: m.opt_string("name")?,
                answers: m.value("answers"),
            },
            "remove" => PollAction::Remove { poll_id: m.string("pollId")?, answers: m.value("answers") },
            "merge" => PollAction::Merge { incoming: m.opt_string("incoming")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "removeGroup" => PollAction::RemoveGroup { group_id: m.string("groupId")?, answers: m.value("answers") },
            "move" => PollAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "drop" => PollAction::Drop { id: m.opt_string("id")?, answers: m.value("answers") },
            other => return Err(format!("poll action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn now_of(cx: &Context) -> f64 {
    cx.clock.now() as f64
}

fn iso_now(now: f64) -> Jv {
    Jv::s(&crate::js::iso(now as i64))
}

/// `x.<method>` of a member that must be an array (`options`, `votes`,
/// `optionIds`): the array, else the `TypeError` of calling `map` / `filter`
/// / iterating what is there.
fn arr<'a>(v: Option<&'a Jv>, k: &str) -> Result<&'a [Jv], CoreError> {
    match jsx::prop(v, k)? {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

/// `new Set(xs).has(x)` (SameValueZero; the values here come from JSON, so
/// it is `===`).
fn has(set: &[Jv], x: Option<&Jv>) -> bool {
    x.is_some_and(|x| set.iter().any(|s| s.strict_eq(x)))
}

/// `poll.options.map((o) => o.id)` — throws on a missing list or a `null`.
fn option_ids(poll: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for o in arr(Some(poll), "options")? {
        out.push(jsx::prop(Some(o), "id")?.cloned().unwrap_or(Jv::Null));
    }
    Ok(out)
}

/// `!!poll.deadline && new Date(poll.deadline).getTime() <= Date.now()`.
fn closed(ask: &mut Ask, poll: Option<&Jv>, now: f64) -> Result<bool, CoreError> {
    let d = jsx::prop(poll, "deadline")?;
    if !jsx::truthy(d) {
        return Ok(false);
    }
    // `new Date(x)`: a number is a time value (TimeClip), a boolean its
    // number, anything else its string, parsed.
    let ms = match d {
        Some(Jv::Num(n)) => time_clip(*n),
        Some(Jv::Bool(b)) => time_clip(if *b { 1.0 } else { 0.0 }),
        other => ask.date_parse(&jsx::to_js_string(other)).unwrap_or(f64::NAN),
    };
    Ok(ms <= now)
}

/// ECMAScript `TimeClip`.
fn time_clip(n: f64) -> f64 {
    if !n.is_finite() || n.abs() > 8.64e15 { f64::NAN } else { n.trunc() + 0.0 }
}

/// `loadPolls(groupId)`: visible polls of a group (not removed), newest first.
fn load(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let g = Jv::s(group_id);
    let mut out = Vec::new();
    for p in list {
        if area::in_group(p, &g)? && !jsx::truthy(jsx::get(Some(p), "deleted")) {
            out.push(p.clone());
        }
    }
    // `(a, b) => (a.createdAt < b.createdAt ? 1 : -1)`
    jsx::v8_sort(&mut out, &mut |a, b| !jsx::lt(jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt")));
    Ok(out)
}

fn count(list: &[Jv], group_id: &str) -> Result<usize, CoreError> {
    let g = Jv::s(group_id);
    let mut n = 0;
    for p in list {
        if area::in_group(p, &g)? && !jsx::truthy(jsx::get(Some(p), "deleted")) {
            n += 1;
        }
    }
    Ok(n)
}

pub fn query(cx: &Context, q: PollQuery) -> Result<Value, CoreError> {
    let s = store();
    let now = now_of(cx);
    match q {
        PollQuery::List => Ok(Value::String(Jv::Arr(s.read(cx)).text())),
        PollQuery::Load { group_id } => Ok(Value::String(Jv::Arr(load(&s.read(cx), &group_id)?).text())),
        PollQuery::Count { group_id } => Ok(json!(count(&s.read(cx), &group_id)?)),
        PollQuery::Closed { poll, answers } => {
            let poll = area::value(poll)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = closed(&mut ask, poll.as_ref(), now).map(Value::Bool).map_err(Into::into);
            ask.finish(r)
        }
        PollQuery::Refused { incoming } => {
            // `isPollRefused` (2950c): a known id from another group. Sending
            // it again changes nothing; the receipt says so.
            let incoming = area::value(incoming)?;
            let list = s.read(cx);
            let Some(i) = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))? else { return Ok(Value::Bool(false)) };
            let local = &list[i];
            if !local.truthy() {
                return Ok(Value::Bool(false));
            }
            let theirs = jsx::prop(incoming.as_ref(), "groupId")?;
            Ok(Value::Bool(!jsx::same(jsx::get(Some(local), "groupId"), theirs)))
        }
        PollQuery::Waits { incoming, sender, answers } => {
            // `pollWaitsForCreator` (2950x): a poll this device does not hold
            // yet, sent by someone who is not its creator — a vote that
            // overtook the poll, or the poll still waits for „Annehmen" here.
            // Not taken now, but NOT refused: once the creator's poll is
            // stored, the same packet places.
            let incoming = area::value(incoming)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = (|| -> Run<Value> {
                let list = s.read(cx);
                if area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.is_some() {
                    return Ok(Value::Bool(false));
                }
                let by = match jsx::get(incoming.as_ref(), "createdBy") {
                    Some(c @ Jv::Str(_)) => c.clone(),
                    _ => Jv::s(""),
                };
                Ok(Value::Bool(!ask.same_account(Some(&by), Some(&Jv::s(&sender)))))
            })();
            ask.finish(r)
        }
    }
}

pub fn act(cx: &Context, a: PollAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        PollAction::Create { answers, .. }
        | PollAction::Vote { answers, .. }
        | PollAction::Remove { answers, .. }
        | PollAction::Merge { answers, .. }
        | PollAction::RemoveGroup { answers, .. }
        | PollAction::Move { answers, .. }
        | PollAction::Drop { answers, .. } => answers.clone(),
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let ask = &mut ask;
    let r = (|| -> Run<Value> {
        match a {
            PollAction::Create { group_id, question, options, multi, deadline, id, option_ids, device_id, audience, .. } => {
                let (device_id, audience) = (area::value(device_id)?, area::value(audience)?);
                create(cx, ask, &group_id, &question, &options, multi, deadline.as_deref(), id, option_ids, device_id, audience.as_ref(), now)
            }
            PollAction::Vote { poll_id, option_ids, device_id, name, .. } => {
                let (device_id, name) = (area::value(device_id)?, area::value(name)?);
                vote(cx, ask, &poll_id, &option_ids, device_id, name, now)
            }
            PollAction::Remove { poll_id, .. } => mutate(cx, ask, &poll_id, now, |_, p| {
                let mut o = Lit::new();
                o.spread(Some(p));
                o.set("deleted", Some(Jv::Bool(true)));
                o.set("deletedAt", Some(iso_now(now)));
                Ok(o.done())
            }),
            PollAction::Merge { incoming, sender, .. } => {
                let incoming = area::value(incoming)?;
                match sender {
                    Some(sender) => {
                        if sender.is_empty() {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        if !merge(cx, ask, incoming.as_ref(), Some(&Jv::s(&sender)), now)? {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        // A FOREIGN poll goes on to my other devices too — the
                        // merged state, not the packet: else the second device
                        // would lose my own vote.
                        let list = store().read(cx);
                        let placed = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.map(|i| list[i].text());
                        Ok(json!({ "ok": true, "placed": placed }))
                    }
                    None => Ok(json!({ "ok": merge(cx, ask, incoming.as_ref(), None, now)?, "placed": Value::Null })),
                }
            }
            PollAction::RemoveGroup { group_id, .. } => remove_group(cx, ask, &group_id, now),
            PollAction::Move { from, to, .. } => move_group(cx, ask, &from, &to, now),
            PollAction::Drop { id, .. } => {
                let id = area::value(id)?;
                let s = store();
                let all = s.read(cx);
                let mut rest = Vec::new();
                for p in &all {
                    if !jsx::same(jsx::prop(Some(p), "id")?, id.as_ref()) {
                        rest.push(p.clone());
                    }
                }
                if rest.len() == all.len() {
                    return Ok(Value::Bool(false));
                }
                Ok(Value::Bool(s.write(cx, ask, rest, now)?))
            }
        }
    })();
    std::mem::take(ask).finish(r)
}

/// `createPoll` — the wire form for the fan-out, `null` when not stored (an
/// audience that is no list of member ids stores nothing, 4115t).
#[allow(clippy::too_many_arguments)]
fn create(cx: &Context, ask: &mut Ask, group_id: &str, question: &str, labels: &[String], multi: bool, deadline: Option<&str>, id: String, option_ids: Vec<String>, device_id: Option<Jv>, audience: Option<&Jv>, now: f64) -> Run<Value> {
    let Ok(audience) = area::audience(audience) else { return Ok(Value::Null) };
    let s = store();
    let at = iso_now(now);
    let question = text::trim(&u16s(question)).to_vec();
    let mut ids = option_ids.into_iter();
    let mut options = Vec::new();
    for label in labels {
        let label = text::trim(&u16s(label)).to_vec();
        if label.is_empty() {
            continue;
        }
        let mut o = Lit::new();
        o.set("id", Some(Jv::s(&ids.next().ok_or_else(|| CoreError::Format("poll: an option id is missing".into()))?)));
        o.set("label", Some(Jv::Str(label)));
        options.push(o.done());
    }
    // `input.deadline?.trim() || undefined`
    let deadline = deadline.map(|d| text::trim(&u16s(d)).to_vec()).filter(|d| !d.is_empty()).map(Jv::Str);
    let mut p = Lit::new();
    p.set("id", Some(Jv::s(&id)));
    p.set("groupId", Some(Jv::s(group_id)));
    p.set("question", Some(if question.is_empty() { Jv::s("—") } else { Jv::Str(question) }));
    p.set("options", Some(Jv::Arr(options)));
    p.set("multi", Some(Jv::Bool(multi)));
    p.set("deadline", deadline);
    p.set("votes", Some(Jv::Arr(Vec::new())));
    p.set("createdBy", device_id);
    p.set("createdAt", Some(at.clone()));
    p.set("updatedAt", Some(at));
    p.set("audience", audience);
    let poll = p.done();
    let mut all = s.read(cx);
    // Above the cap nothing is pushed out silently (2950c).
    if all.iter().filter(|p| !area::marked(p)).count() >= CAP {
        return Ok(Value::Null);
    }
    all.push(poll.clone());
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(poll.text()))
}

/// `mutatePoll(pollId, fn)`: write, then the new poll (stored first, then
/// announced, 1409g); `null` when there is no such poll or it was not stored.
fn mutate(cx: &Context, ask: &mut Ask, poll_id: &str, now: f64, f: impl FnOnce(&mut Ask, &Jv) -> Run<Jv>) -> Run<Value> {
    let s = store();
    let mut all = s.read(cx);
    let Some(i) = area::find_index(&all, Some(&Jv::s(poll_id)))? else { return Ok(Value::Null) };
    let next = f(ask, &all[i])?;
    all[i] = next.clone();
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// `castVote(pollId, optionIds, me)`: my vote set or changed (it replaces my
/// previous one, LWW stamp now). `optionIds` is the new, WHOLE choice (empty
/// = vote withdrawn); single choice keeps at most one. A closed poll stays
/// as it is — and is written and announced as it is, as the web did.
fn vote(cx: &Context, ask: &mut Ask, poll_id: &str, chosen: &[String], device_id: Option<Jv>, name: Option<Jv>, now: f64) -> Run<Value> {
    mutate(cx, ask, poll_id, now, |ask, p| {
        if closed(ask, Some(p), now)? {
            return Ok(p.clone());
        }
        let valid = option_ids(p)?;
        let mut picks: Vec<Jv> = chosen.iter().map(|id| Jv::s(id)).filter(|id| has(&valid, Some(id))).collect();
        if !jsx::truthy(jsx::get(Some(p), "multi")) {
            picks.truncate(1);
        }
        let mut rest = Vec::new();
        for v in arr(Some(p), "votes")? {
            if !jsx::same(jsx::prop(Some(v), "voterDeviceId")?, device_id.as_ref()) {
                rest.push(v.clone());
            }
        }
        let mut v = Lit::new();
        v.set("voterDeviceId", device_id.clone());
        v.set("voterName", name.clone());
        v.set("optionIds", Some(Jv::Arr(picks)));
        v.set("updatedAt", Some(iso_now(now)));
        rest.push(v.done());
        let mut o = Lit::new();
        o.spread(Some(p));
        o.set("votes", Some(Jv::Arr(rest)));
        Ok(o.done())
    })
}

/// `sanitizeOptions(options)`: unique, bounded option ids (2950c) — a
/// doubled id would count a vote twice.
fn sanitize_options(options: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Arr(options)) = options else { return Vec::new() };
    let mut out = Vec::new();
    let mut seen: Vec<Vec<u16>> = Vec::new();
    for o in options {
        if !o.truthy() {
            continue;
        }
        let f = |k: &str| jsx::get(Some(o), k);
        let Some(Jv::Str(id)) = f("id") else { continue };
        if id.is_empty() || id.len() > area::ID_MAX || seen.contains(id) {
            continue;
        }
        let Some(Jv::Str(label)) = f("label") else { continue };
        seen.push(id.clone());
        let mut x = Lit::new();
        x.set("id", Some(Jv::Str(id.clone())));
        x.set("label", Some(area::cut(label, OPTION_MAX)));
        out.push(x.done());
        if out.len() >= OPTIONS_MAX {
            break;
        }
    }
    out
}

/// `sanitizeVotes(votes)`: only votes with a voter, a valid stamp and a list
/// of choices; the name bounded, the choices only strings.
fn sanitize_votes(ask: &mut Ask, votes: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(votes)) = votes else { return Vec::new() };
    let mut out = Vec::new();
    for v in votes {
        if !v.truthy() {
            continue;
        }
        let f = |k: &str| jsx::get(Some(v), k);
        let Some(Jv::Str(voter)) = f("voterDeviceId") else { continue };
        if voter.is_empty() || !stamp::acceptable(ask, f("updatedAt"), now) {
            continue;
        }
        let Some(Jv::Arr(ids)) = f("optionIds") else { continue };
        let mut x = Lit::new();
        x.set("voterDeviceId", Some(Jv::Str(voter.clone())));
        x.set("voterName", Some(match f("voterName") {
            Some(Jv::Str(n)) => area::cut(n, area::NAME_MAX),
            _ => Jv::s(""),
        }));
        x.set("optionIds", Some(Jv::Arr(ids.iter().filter(|i| matches!(i, Jv::Str(_))).cloned().collect())));
        x.set("updatedAt", f("updatedAt").cloned());
        out.push(x.done());
    }
    out
}

/// `fitVote(v, poll)` (2950c): a vote brought into THIS poll's rules — only
/// option ids that exist, each once, single choice at most one. `None` = the
/// vote came after the deadline and does not count.
fn fit_vote(ask: &mut Ask, v: &Jv, options: Option<&Jv>, multi: Option<&Jv>, deadline: Option<&Jv>, now: f64) -> Result<Option<Jv>, CoreError> {
    // `poll.deadline ? Date.parse(poll.deadline) : NaN`
    let at = if jsx::truthy(deadline) { ask.date_parse(&jsx::to_js_string(deadline)).unwrap_or(f64::NAN) } else { f64::NAN };
    if at.is_finite() && stamp::ms(ask, jsx::get(Some(v), "updatedAt"), now) > at {
        return Ok(None);
    }
    // `new Set(poll.options.map((o) => o.id))`
    let mut valid = Vec::new();
    match options {
        Some(Jv::Arr(os)) => {
            for o in os {
                valid.push(jsx::prop(Some(o), "id")?.cloned().unwrap_or(Jv::Null));
            }
        }
        _ => return Err(jsx::type_err()),
    }
    // `[...new Set(v.optionIds.filter((id) => valid.has(id)))]`
    let mut picks: Vec<Jv> = Vec::new();
    for id in arr(Some(v), "optionIds")? {
        if has(&valid, Some(id)) && !has(&picks, Some(id)) {
            picks.push(id.clone());
        }
    }
    if !jsx::truthy(multi) {
        picks.truncate(1);
    }
    let mut o = Lit::new();
    o.spread(Some(v));
    o.set("optionIds", Some(Jv::Arr(picks)));
    Ok(Some(o.done()))
}

/// A `Map` keyed by SameValueZero, in insertion order (`byVoter`).
struct ByVoter(Vec<(Option<Jv>, Jv)>);

impl ByVoter {
    fn pos(&self, k: Option<&Jv>) -> Option<usize> {
        self.0.iter().position(|(x, _)| match (x.as_ref(), k) {
            (None, None) => true,
            (Some(a), Some(b)) => a.strict_eq(b),
            _ => false,
        })
    }
    fn get(&self, k: Option<&Jv>) -> Option<&Jv> {
        self.pos(k).map(|i| &self.0[i].1)
    }
    fn set(&mut self, k: Option<&Jv>, v: Jv) {
        match self.pos(k) {
            Some(i) => self.0[i].1 = v,
            None => self.0.push((k.cloned(), v)),
        }
    }
}

/// The pure MERGE — meta by LWW (creator authority), votes PER VOTER by LWW
/// (union). One for both ways in (1655): a „newest stamp wins" over the whole
/// poll would throw away a VOTE when two devices merge; the union by
/// `voterDeviceId` does not.
///
/// `sender` (2950c) is the proven sender when the state comes from a MEMBER
/// (`None` = from my own device through the distributor). Then:
///  * a NEW poll only when the sender is its creator (account);
///  * question/options/deadline/removal only from the creator (account);
///  * only the sender's own vote — the others' votes that travelled along
///    each voter brings themselves, else they could be forged;
///  * no poll changes its group by its id.
/// For every way: stamps valid and not too far ahead, votes after the
/// deadline do not count, single choice has at most one option, only known
/// option ids, an audience (4115t) a list of member ids or absent — and the
/// one stored first stays.
fn merge(cx: &Context, ask: &mut Ask, raw: Option<&Jv>, sender: Option<&Jv>, now: f64) -> Run<bool> {
    let s = store();
    let inc = match raw {
        Some(x) if x.truthy() => x,
        _ => return Ok(false),
    };
    let f = |k: &str| jsx::get(Some(inc), k);
    let (Some(Jv::Str(id)), Some(Jv::Str(group))) = (f("id"), f("groupId")) else { return Ok(false) };
    if id.is_empty() || id.len() > area::ID_MAX || group.is_empty() {
        return Ok(false);
    }
    if !stamp::acceptable(ask, f("updatedAt"), now) {
        return Ok(false);
    }
    let Ok(audience) = area::audience(f("audience")) else { return Ok(false) };
    let mut clean = Lit::new();
    clean.set("id", Some(Jv::Str(id.clone())));
    clean.set("groupId", Some(Jv::Str(group.clone())));
    clean.set("question", Some(match f("question") {
        Some(Jv::Str(q)) => area::cut(q, QUESTION_MAX),
        _ => Jv::s("—"),
    }));
    clean.set("options", Some(Jv::Arr(sanitize_options(f("options")))));
    clean.set("multi", Some(Jv::Bool(matches!(f("multi"), Some(Jv::Bool(true))))));
    let deadline = match f("deadline") {
        Some(d @ Jv::Str(t)) if ask.date_parse(t).is_some_and(f64::is_finite) => Some(d.clone()),
        _ => None,
    };
    clean.set("deadline", deadline);
    clean.set("votes", Some(Jv::Arr(sanitize_votes(ask, f("votes"), now))));
    clean.set("createdBy", Some(match f("createdBy") {
        Some(c @ Jv::Str(_)) => c.clone(),
        _ => Jv::s(""),
    }));
    clean.set("createdAt", if stamp::acceptable(ask, f("createdAt"), now) { f("createdAt").cloned() } else { f("updatedAt").cloned() });
    clean.set("updatedAt", f("updatedAt").cloned());
    let deleted_ok = matches!(f("deleted"), Some(Jv::Bool(true))) && stamp::acceptable(ask, f("deletedAt"), now);
    clean.set("deleted", deleted_ok.then_some(Jv::Bool(true)));
    clean.set("deletedAt", if deleted_ok { f("deletedAt").cloned() } else { None });
    clean.set("audience", audience);
    let cl = clean.done();
    let cf = |k: &str| jsx::get(Some(&cl), k);
    let clean_votes: Vec<Jv> = match cf("votes") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    // A member brings only their OWN vote (2950c).
    let own_vote = |ask: &mut Ask, v: &Jv| sender.is_none_or(|s| ask.same_account(jsx::get(Some(v), "voterDeviceId"), Some(s)));
    let mut all = s.read(cx);
    let Some(idx) = area::find_index(&all, cf("id"))? else {
        if let Some(sender) = sender {
            if !ask.same_account(cf("createdBy"), Some(sender)) {
                return Ok(false);
            }
        }
        let mut votes = Vec::new();
        for v in &clean_votes {
            if !own_vote(ask, v) {
                continue;
            }
            if let Some(v) = fit_vote(ask, v, cf("options"), cf("multi"), cf("deadline"), now)? {
                votes.push(v);
            }
        }
        let mut o = clean.clone();
        o.set("votes", Some(Jv::Arr(votes)));
        all.push(o.done());
        return s.write(cx, ask, all, now); // not stored ⇒ not taken
    };
    let local = all[idx].clone();
    let lf = |k: &str| jsx::get(Some(&local), k);
    if sender.is_some() && !jsx::same(lf("groupId"), cf("groupId")) {
        return Ok(false);
    }
    // Creator authority (2950c): meta and removal only from the creator's account.
    let by_creator = match sender {
        None => true,
        Some(sender) => ask.same_account(lf("createdBy"), Some(sender)) && ask.same_account(lf("createdBy"), cf("createdBy")),
    };
    // Meta (question/options/deadline/multiple choice) by LWW over updatedAt.
    let meta_newer = by_creator && stamp::newer(ask, cf("updatedAt"), lf("updatedAt"), now);
    let pick = |k: &str| if meta_newer { cf(k) } else { lf(k) };
    let (question, options, multi, deadline, updated_at) = (pick("question"), pick("options"), pick("multi"), pick("deadline"), pick("updatedAt"));
    // Removal by LWW over deletedAt.
    let del_newer = by_creator && stamp::newer(ask, cf("deletedAt"), lf("deletedAt"), now);
    let (deleted, deleted_at) = if del_newer { (cf("deleted"), cf("deletedAt")) } else { (lf("deleted"), lf("deletedAt")) };
    // Votes: union by voterDeviceId, per voter LWW over updatedAt.
    let mut by_voter = ByVoter(Vec::new());
    let local_votes = jsx::prop(Some(&local), "votes")?.ok_or_else(jsx::type_err)?.iterate().map_err(|_| jsx::type_err())?;
    for v in &local_votes {
        by_voter.set(jsx::prop(Some(v), "voterDeviceId")?, v.clone());
    }
    for v in &clean_votes {
        if !own_vote(ask, v) {
            continue;
        }
        let key = jsx::get(Some(v), "voterDeviceId");
        let cur = by_voter.get(key).cloned();
        if !cur.as_ref().is_some_and(Jv::truthy) || stamp::newer(ask, jsx::get(Some(v), "updatedAt"), jsx::get(cur.as_ref(), "updatedAt"), now) {
            by_voter.set(key, v.clone());
        }
    }
    let mut votes = Vec::new();
    for (_, v) in &by_voter.0 {
        if let Some(v) = fit_vote(ask, v, options, multi, deadline, now)? {
            votes.push(v);
        }
    }
    // The audience stays the one stored first (4115t): it comes with `local`.
    let mut o = Lit::new();
    o.spread(Some(&local));
    o.set("question", question.cloned());
    o.set("options", options.cloned());
    o.set("multi", multi.cloned());
    o.set("deadline", deadline.cloned());
    o.set("updatedAt", updated_at.cloned());
    o.set("deleted", deleted.cloned());
    o.set("deletedAt", deleted_at.cloned());
    o.set("votes", Some(Jv::Arr(votes)));
    all[idx] = o.done();
    s.write(cx, ask, all, now)
}

/// The record half of `removeGroupPollsLocal(groupId)` — hard, without a
/// fan-out and without a `deleted` mark: the clean-up at my own leaving
/// (11.26), not „remove for everyone". `gone`: the polls that went (`[]`
/// when nothing was stored — then they still stand, no removal note).
fn remove_group(cx: &Context, ask: &mut Ask, group_id: &str, now: f64) -> Run<Value> {
    let s = store();
    let all = s.read(cx);
    let g = Jv::s(group_id);
    let mut gone = Vec::new();
    for p in &all {
        if area::in_group(p, &g)? {
            gone.push(p.clone());
        }
    }
    let mut rest = Vec::new();
    for p in &all {
        if !area::in_group(p, &g)? {
            rest.push(p.clone());
        }
    }
    if rest.len() == all.len() || !s.write(cx, ask, rest, now)? {
        gone.clear();
    }
    Ok(json!({ "gone": Jv::Arr(gone).text() }))
}

/// The record half of `moveGroupPollsLocal(from, to)` (1414): the same polls
/// under the new id. `moved`: every poll of `to` afterwards, for the mirror
/// to my other devices.
fn move_group(cx: &Context, ask: &mut Ask, from: &str, to: &str, now: f64) -> Run<Value> {
    let zero = || Ok(json!({ "n": 0, "moved": "[]" }));
    if from.is_empty() || to.is_empty() || from == to {
        return zero();
    }
    let s = store();
    let (f, t) = (Jv::s(from), Jv::s(to));
    let mut n = 0;
    let next: Vec<Jv> = s
        .read(cx)
        .into_iter()
        .map(|p| {
            if jsx::same(jsx::get(Some(&p), "groupId"), Some(&f)) {
                n += 1;
                let mut o = Lit::new();
                o.spread(Some(&p));
                o.set("groupId", Some(t.clone()));
                o.done()
            } else {
                p
            }
        })
        .collect();
    if n == 0 {
        return zero();
    }
    let moved: Vec<Jv> = next.iter().filter(|p| jsx::same(jsx::get(Some(p), "groupId"), Some(&t))).cloned().collect();
    if !s.write(cx, ask, next, now)? {
        return zero(); // not stored ⇒ not moved (2950c)
    }
    Ok(json!({ "n": n, "moved": Jv::Arr(moved).text() }))
}
