//! Consent when something is shared with me (card 4, 864; 2943, 2950d,
//! 3212j, 3329, 3356c, 4175, 2076bf; 4458e), moved into the core from
//! `src/app/lib/share-consent.ts`. What someone shares WITH ME (a list, a
//! task, „Wer bringt was", a poll, the pinboard, costs, a budget, an
//! appointment …) appears only after „Annehmen"; until then it is parked on
//! this device (`aregoland_pending_shares`).
//!
//! **The gate**, in this order:
//! 1. a known object (an update to something accepted) from a PROVEN sender
//!    (the claimed id proven to be the authenticated line peer) → `apply`;
//!    1b. withdrawn by this very sender before it came (4477adi) → `dropped`,
//!    and noted as declined, so nothing after the gate asks for it either;
//! 2. the own account on the line (the authenticated peer, never the claimed
//!    id) → `apply`;
//! 3. the own guardian (anchored, proven) → `apply` — before the decline note;
//! 4. a decline note → `dropped` (a hit refreshes an old note, 2950d);
//! 5. the child lock (under 12) → `dropped`;
//! 6. a group area (pinboard, poll, bring list, food, timetable, cost,
//!    budget) from a member of that group, proven sender → `apply` (3212j);
//!    an appointment from a member still asks (4175);
//! 7. a piece of a series this person took up, proven sender → `apply`;
//! 8. a question already parked for the same thing: only its own sender
//!    adds to it (content merged by the feature, the first identity kept),
//!    anyone else → `dropped`;
//! 9. at most 10 parked per sender and 100 in all, else `full` (7128): no
//!    room yet is no refusal, so its sender keeps it and tries again;
//! 10. parked with the sender's name (the snapshot without my nickname) and
//!     the time → `held`; the first from a sender asks for a toast.
//!
//! **The decline notes** (`aregoland_declined_shares`): the newest 500; a hit
//! in the older part moves the note to the end, a hit among the newest 50 is
//! not rewritten. **The guardian doors:** my guardian is a guardian id that
//! is anchored and proven to be the sender (`isSenderMyGuardian`), a guardian
//! device signs as an anchored guardian id or a proven device of one
//! (`isMyGuardianDevice`), a device a guardian's roster names is „claimed"
//! (`isClaimedGuardianDevice`, never a permission). A child under 12's
//! appointment invitation goes to its guardian when one is linked and it was
//! not declined here. A withdrawal is filed only from the sharer's proven
//! account. **A withdrawal of what never came** (4477adi: made and deleted
//! while this device was away — the sender's queue keeps only the withdrawal)
//! is filed too, or it stays with its sender for good. A deleted thing leaves
//! a note bound to the line it came over (`aregoland_withdrawn_shares`, the
//! newest 200, 20 of one sender): the thing itself, should it still arrive
//! from that person, is dropped. Being taken out (`removed`) leaves none —
//! that person may be invited again. The held shares of one person: its own and its bound account's,
//! oldest first.
//!
//! **What comes before „Annehmen" (7128).** A shared task's photo travels
//! beside the task. While the task waits here, the photo is taken in when a
//! waiting share names it (`held_photo_senders`, asked by card 11's sender
//! binding); `photos` lists them, so they go with a declined or withdrawn
//! share and the orphan run leaves them. `carrier` names the share an answer
//! of another member waits behind.
//!
//! The gate asks the web for what other cards know at the moment it needs
//! it (`{"need": …}`; the web answers and asks again), so every check runs
//! exactly where it did: the sender's proof (`task-invitations.ts`), whether
//! the feature knows the object and how it merges (the feature's handler),
//! the own account, the guardian answer, the child lock, the group's members
//! with their proofs, the sender's name. What stays on the web: the feature
//! handlers and their calls (apply, accept, decline, reconcile's loop), the
//! events, the text of the question (i18n).

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const DECLINED_CAP: usize = 500;
const DECLINED_REFRESH_TAIL: usize = 50;
const WITHDRAWN_CAP: usize = 200;
const WITHDRAWN_PER_SENDER: usize = 20;
const MAX_PENDING_PER_SENDER: usize = 10;
const MAX_PENDING_TOTAL: usize = 100;
/// 3212j: the group areas — joining the group was the consent.
const GROUP_AREA_KINDS: [&str; 8] = ["pinboard", "poll", "bring_list", "food_offer", "timetable", "cost", "budget", "points"];

#[derive(Debug, Clone)]
pub enum Query {
    Id { kind: String, object: String },
    List {},
    Get { id: String },
    FromPerson { person: String, bound: Vec<bool> },
    MemberAnswer { kind: String, member: bool },
    /// 7128: the photos the waiting shares name, `[{share, task, photo}]`.
    Photos {},
    /// 7128: the id of the waiting share that carries this task, or `null` —
    /// the task itself, else a list that brings it or is named beside it.
    Carrier { task: String, list: Option<String> },
    /// `isSenderMyGuardian` — `guardians` JSON text `[{id, anchored, proven}]`.
    Guardian { child: bool, guardians: String },
    /// `isMyGuardianDevice(signer)` — proofs against the signer; `signer`
    /// JSON text (a caller may hand in any value).
    Device { signer: String, child: bool, guardians: String },
    /// `isClaimedGuardianDevice(id)` — `id` JSON text, `rosters` JSON text
    /// `[[guardian, [device ids]]]`.
    Claimed { id: String, rosters: String },
    /// One share of `reconcilePendingShares`: apply it?
    ReconcileOne { share: String, handled: bool, locked: bool, answers: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    Remove { id: String },
    Decline { id: String },
    /// `gateIncomingShare(input)` — `input` and `answers` JSON text, `now` the clock.
    Gate { input: String, answers: String, now: f64 },
    ToGuardian { kind: String, object: String, locked: bool, guardians: f64 },
    /// `origin`: `removed` (taken out) or `deleted`, which is also what an unnamed one means.
    Withdraw { kind: String, object: String, peer: Option<String>, origin: Option<String>, answers: String },
    /// The reconcile's kept list, written whole.
    Save { list: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "id" => Query::Id { kind: m.string("kind")?, object: m.string("objectId")? },
        "list" => Query::List {},
        "get" => Query::Get { id: m.string("id")? },
        "fromPerson" => Query::FromPerson {
            person: m.string("person")?,
            bound: m.list("bound")?.into_iter().map(|b| b.as_bool().ok_or("`bound` holds a non-boolean")).collect::<Result<_, _>>()?,
        },
        "memberAnswer" => Query::MemberAnswer { kind: m.string("kind")?, member: m.bool("member")? },
        "photos" => Query::Photos {},
        "carrier" => Query::Carrier { task: m.string("taskId")?, list: m.opt_string("listId")? },
        "guardian" => Query::Guardian { child: m.bool("child")?, guardians: m.string("guardians")? },
        "device" => Query::Device { signer: m.string("signer")?, child: m.bool("child")?, guardians: m.string("guardians")? },
        "claimed" => Query::Claimed { id: m.string("id")?, rosters: m.string("rosters")? },
        "reconcileOne" => Query::ReconcileOne { share: m.string("share")?, handled: m.bool("handled")?, locked: m.bool("locked")?, answers: m.string("answers")? },
        other => return Err(format!("people query: unknown variant `consent.{other}`")),
    })
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "remove" => Action::Remove { id: m.string("id")? },
        "decline" => Action::Decline { id: m.string("id")? },
        "gate" => Action::Gate { input: m.string("input")?, answers: m.string("answers")?, now: m.number("now")? },
        "toGuardian" => Action::ToGuardian { kind: m.string("kind")?, object: m.string("objectId")?, locked: m.bool("locked")?, guardians: m.number("guardians")? },
        "withdraw" => Action::Withdraw { kind: m.string("kind")?, object: m.string("objectId")?, peer: m.opt_string("peer")?, origin: m.opt_string("origin")?, answers: m.string("answers")? },
        "save" => Action::Save { list: m.string("list")? },
        other => return Err(format!("people action: unknown variant `consent.{other}`")),
    })
}

// ── what a waiting share carries (7128) ─────────────────────────────────────

/// The tasks a waiting share brings: its own, or a list's entries. A payload
/// that does not read brings none.
fn tasks_of(share: &Jv) -> Vec<&Jv> {
    let Some(msg) = share.get("payload").and_then(|p| p.get("msg")) else { return Vec::new() };
    match share.get("kind") {
        Some(k) if k.is_str("task") => msg.get("task").into_iter().collect(),
        Some(k) if k.is_str("task_list") => match msg.get("list").and_then(|l| l.get("items")) {
            Some(Jv::Arr(items)) => items.iter().collect(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

fn list_at<'a>(o: &'a Jv, k: &str) -> &'a [Jv] {
    match o.get(k) {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

fn names_photo(task: &Jv, photo: &Jv) -> bool {
    list_at(task, "photos").iter().any(|p| p.get("attachmentId").is_some_and(|id| id.strict_eq(photo)))
}

/// 7128: whose photo `photo` a task that still waits for „Annehmen" takes in:
/// who shared it, its creator and its members. `None` when no waiting share
/// brings that task with exactly this photo, so nothing else gets a buffer.
pub fn held_photo_senders(cx: &Context, task: &Jv, photo: &Jv) -> Option<Vec<Jv>> {
    for share in &read_list(cx, &keys::AREGOLAND_PENDING_SHARES) {
        for t in tasks_of(share) {
            if !t.get("id").is_some_and(|id| id.strict_eq(task)) || !names_photo(t, photo) {
                continue;
            }
            let members = list_at(t, "invitedMembers").iter().filter_map(|m| m.get("deviceId"));
            return Some(share.get("fromDeviceId").into_iter().chain(t.get("invitedBy")).chain(members).filter(|d| d.truthy()).cloned().collect());
        }
    }
    None
}

fn held_photos(cx: &Context) -> Vec<Jv> {
    let mut out = Vec::new();
    for share in &read_list(cx, &keys::AREGOLAND_PENDING_SHARES) {
        for t in tasks_of(share) {
            for photo in list_at(t, "photos").iter().filter_map(|p| p.get("attachmentId")).filter(|p| p.truthy()) {
                let mut r = Jv::obj();
                for (k, v) in [("share", share.get("id")), ("task", t.get("id")), ("photo", Some(photo))] {
                    r.set(k, v.cloned().unwrap_or(Jv::Null));
                }
                out.push(Jv::Obj(r));
            }
        }
    }
    out
}

fn carrier(cx: &Context, task: &str, list: Option<&str>) -> Result<Option<String>, CoreError> {
    let held = read_list(cx, &keys::AREGOLAND_PENDING_SHARES);
    for id in std::iter::once(share_id("task", task)).chain(list.map(|l| share_id("task_list", l))) {
        if find(&held, &id)?.is_some() {
            return Ok(Some(id));
        }
    }
    let brings = held.iter().find(|s| tasks_of(s).iter().any(|t| t.get("id").is_some_and(|id| id.is_str(task))));
    Ok(brings.map(|s| kind_text(s.get("id"))))
}

// ── the stores (`readLocalList` / `writeLocalList`) ─────────────────────────

fn read_list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    match js::read(cx, key).filter(|r| !r.is_empty()).as_deref().map(js::parse_stored) {
        Some(Some(Jv::Arr(a))) => a,
        _ => Vec::new(),
    }
}

fn write_list(cx: &Context, key: &LocalKey, list: Vec<Jv>) {
    if list.is_empty() {
        js::drop(cx, key);
    } else {
        js::write(cx, key, &Jv::Arr(list).text());
    }
}

pub fn share_id(kind: &str, object: &str) -> String {
    format!("{kind}:{object}")
}

/// `list.findIndex((s) => s.id === id)` — a `null` entry throws.
fn find(list: &[Jv], id: &str) -> Result<Option<usize>, CoreError> {
    let id = Jv::s(id);
    for (i, s) in list.iter().enumerate() {
        if prop(Some(s), "id")?.is_some_and(|v| v.strict_eq(&id)) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `removePendingShare(id)`: `true` when the list was written.
fn remove(cx: &Context, id: &str) -> Result<bool, CoreError> {
    let before = read_list(cx, &keys::AREGOLAND_PENDING_SHARES);
    let target = Jv::s(id);
    let mut after = Vec::new();
    for s in &before {
        if !prop(Some(s), "id")?.is_some_and(|v| v.strict_eq(&target)) {
            after.push(s.clone());
        }
    }
    if after.len() == before.len() {
        return Ok(false);
    }
    write_list(cx, &keys::AREGOLAND_PENDING_SHARES, after);
    Ok(true)
}

fn add_declined(cx: &Context, id: &str) {
    let me = Jv::s(id);
    let mut list: Vec<Jv> = read_list(cx, &keys::AREGOLAND_DECLINED_SHARES).into_iter().filter(|x| !x.strict_eq(&me)).collect();
    list.push(me);
    if list.len() > DECLINED_CAP {
        list.drain(..list.len() - DECLINED_CAP);
    }
    write_list(cx, &keys::AREGOLAND_DECLINED_SHARES, list);
}

/// `hasDeclined(id)` — a hit in the older part refreshes the note.
fn has_declined(cx: &Context, id: &str) -> bool {
    let list = read_list(cx, &keys::AREGOLAND_DECLINED_SHARES);
    let me = Jv::s(id);
    let Some(at) = list.iter().position(|x| x.strict_eq(&me)) else { return false };
    if (at as i64) < list.len() as i64 - DECLINED_REFRESH_TAIL as i64 {
        add_declined(cx, id);
    }
    true
}

/// A thing its sender deleted before it came: `{id, from}`, `from` the line's device.
fn add_withdrawn(cx: &Context, id: &str, from: &str) {
    let (me, by) = (Jv::s(id), Jv::s(from));
    let is = |x: &Jv, k: &str, v: &Jv| x.get(k).is_some_and(|y| y.strict_eq(v));
    let mut list: Vec<Jv> =
        read_list(cx, &keys::AREGOLAND_WITHDRAWN_SHARES).into_iter().filter(|x| !(is(x, "id", &me) && is(x, "from", &by))).collect();
    let mut o = Jv::obj();
    o.set("id", me);
    o.set("from", by.clone());
    list.push(Jv::Obj(o));
    // One sender never pushes out the notes about the others.
    let mut over = list.iter().filter(|x| is(x, "from", &by)).count().saturating_sub(WITHDRAWN_PER_SENDER);
    list.retain(|x| {
        let drop = over > 0 && is(x, "from", &by);
        if drop {
            over -= 1;
        }
        !drop
    });
    if list.len() > WITHDRAWN_CAP {
        list.drain(..list.len() - WITHDRAWN_CAP);
    }
    write_list(cx, &keys::AREGOLAND_WITHDRAWN_SHARES, list);
}

/// The devices that withdrew this before it came.
fn withdrawn_by(cx: &Context, id: &str) -> Vec<String> {
    read_list(cx, &keys::AREGOLAND_WITHDRAWN_SHARES)
        .iter()
        .filter(|x| x.get("id").is_some_and(|v| v.is_str(id)))
        .filter_map(|x| match x.get("from") {
            Some(Jv::Str(f)) => Some(String::from_utf16_lossy(f)),
            _ => None,
        })
        .collect()
}

// ── the guardian doors ─────────────────────────────────────────────────────

fn guardians(text: &str) -> Result<Vec<(String, bool, bool)>, CoreError> {
    let bad = || CoreError::Format("consent: `guardians` is no list of {id, anchored, proven}".into());
    let Jv::Arr(a) = js::parse(text)? else { return Err(bad()) };
    a.iter()
        .map(|g| match (g.get("id"), g.get("anchored"), g.get("proven")) {
            (Some(Jv::Str(id)), Some(Jv::Bool(an)), Some(Jv::Bool(pr))) => Ok((String::from_utf16_lossy(id), *an, *pr)),
            _ => Err(bad()),
        })
        .collect()
}

pub fn is_my_guardian(child: bool, gs: &[(String, bool, bool)]) -> bool {
    child && gs.iter().any(|(_, anchored, proven)| *anchored && *proven)
}

pub fn group_member_answer(kind: &str, member: bool) -> &'static str {
    if member && GROUP_AREA_KINDS.contains(&kind) {
        "apply"
    } else {
        "ask"
    }
}

/// The group a group-area payload belongs to.
fn group_of(kind: &str, payload: Option<&Jv>) -> Result<Option<String>, CoreError> {
    let Some(p) = payload.filter(|p| p.truthy()) else { return Ok(None) };
    let first_item = |k: &str| -> Result<Option<Jv>, CoreError> {
        let items = prop(Some(p), "items")?;
        let Some(items) = items.filter(|v| !matches!(v, Jv::Null)) else { return Ok(None) };
        let first = js::index(Some(items), "0")?;
        match first {
            None | Some(Jv::Null) => Ok(None),
            Some(f) => match prop(Some(&f), k)? {
                None | Some(Jv::Null) => Ok(None),
                Some(x) => Ok(prop(Some(x), "groupId")?.cloned()),
            },
        }
    };
    let member = |k: &str| -> Result<Option<Jv>, CoreError> {
        match prop(Some(p), k)? {
            None | Some(Jv::Null) => Ok(None),
            Some(x) => Ok(prop(Some(x), "groupId")?.cloned()),
        }
    };
    let gid = match kind {
        "pinboard" => first_item("entry")?,
        "cost" | "budget" => first_item("item")?,
        // One record at a time, its group beside it (6791f).
        "points" => prop(Some(p), "groupId")?.cloned(),
        "bring_list" => member("list")?,
        "food_offer" => member("offer")?,
        "poll" => member("poll")?,
        "timetable" => member("plan")?,
        _ => None,
    };
    Ok(match gid {
        Some(Jv::Str(s)) if !s.is_empty() => Some(String::from_utf16_lossy(&s)),
        _ => None,
    })
}

/// The answers the web gave so far, and the question to ask when one is missing.
struct Answers(Jv);

enum Ask {
    Need(Value),
}

impl Answers {
    fn flag(&self, k: &str) -> Result<bool, Ask> {
        match self.0.get(k) {
            Some(Jv::Bool(b)) => Ok(*b),
            _ => Err(Ask::Need(json!({ "need": k }))),
        }
    }
    /// Whether the line's person is the one of device `from`.
    fn withdrew(&self, from: &str) -> Result<bool, Ask> {
        let said = match self.0.get("withdrew") {
            Some(Jv::Obj(o)) => match o.get(from) {
                Some(Jv::Bool(b)) => Some(*b),
                _ => None,
            },
            _ => None,
        };
        said.ok_or_else(|| Ask::Need(json!({ "need": "withdrew", "from": from })))
    }
    /// The members of `gid` as the web listed them: `[{deviceId, proven}]`.
    fn members(&self, gid: &str, from: &Jv) -> Result<bool, Ask> {
        match self.0.get("members") {
            Some(Jv::Obj(o)) if o.get("gid").is_some_and(|g| g.is_str(gid)) => {
                let Some(Jv::Arr(list)) = o.get("list") else { return Ok(false) };
                Ok(list.iter().any(|m| m.get("deviceId").is_some_and(|d| d.strict_eq(from)) || matches!(m.get("proven"), Some(Jv::Bool(true)))))
            }
            _ => Err(Ask::Need(json!({ "need": "members", "gid": gid }))),
        }
    }
}

fn kind_text(v: Option<&Jv>) -> String {
    js::key_of(v)
}

/// The gate; `Err(Ask)` = the web must answer first, nothing written yet.
fn gate(cx: &Context, input: &Jv, ans: &Answers, now: f64) -> Result<Result<Value, Ask>, CoreError> {
    macro_rules! ask {
        ($e:expr) => {
            match $e {
                Ok(v) => v,
                Err(a) => return Ok(Err(a)),
            }
        };
    }
    let kind = kind_text(input.get("kind"));
    let id = share_id(&kind, &kind_text(input.get("objectId")));
    let from = input.get("fromDeviceId").cloned().unwrap_or(Jv::Null);
    let peer = input.get("peerId");
    let done = |result: &str, saved: bool, added: Option<Jv>| -> Value { json!({ "result": result, "saved": saved, "added": added.map(|a| a.text()) }) };

    let proven = js::truthy(peer) && ask!(ans.flag("proven"));
    if proven && ask!(ans.flag("known")) {
        return Ok(Ok(done("apply", false, None)));
    }
    if js::truthy(peer) {
        // At most a few: one note per device that ever withdrew this very id.
        for by in withdrawn_by(cx, &id).iter().take(4) {
            if ask!(ans.withdrew(by)) {
                add_declined(cx, &id);
                return Ok(Ok(done("dropped", false, None)));
            }
        }
    }
    if ask!(ans.flag("own")) {
        return Ok(Ok(done("apply", false, None)));
    }
    if ask!(ans.flag("guardian")) {
        return Ok(Ok(done("apply", false, None)));
    }
    if has_declined(cx, &id) {
        return Ok(Ok(done("dropped", false, None)));
    }
    if ask!(ans.flag("locked")) {
        return Ok(Ok(done("dropped", false, None)));
    }
    if proven && group_member_answer(&kind, true) == "apply" {
        if let Some(gid) = group_of(&kind, input.get("payload"))? {
            if ask!(ans.members(&gid, &from)) {
                return Ok(Ok(done("apply", false, None)));
            }
        }
    }
    if proven && js::truthy(input.get("seriesPiece")) && kind == "calendar" {
        return Ok(Ok(done("apply", false, None)));
    }

    let mut list = read_list(cx, &keys::AREGOLAND_PENDING_SHARES);
    if let Some(idx) = find(&list, &id)? {
        let prev = list[idx].clone();
        if !prop(Some(&prev), "fromDeviceId")?.is_some_and(|f| f.strict_eq(&from)) {
            return Ok(Ok(done("dropped", false, None)));
        }
        let merged = match ans.0.get("merge") {
            None => return Ok(Err(Ask::Need(json!({ "need": "merge", "prev": prev.get("payload").map_or("null".to_string(), Jv::text) })))),
            Some(Jv::Null) => input.get("payload").cloned(),
            Some(Jv::Str(t)) => Some(js::parse(&String::from_utf16_lossy(t))?),
            Some(_) => return Err(CoreError::Format("consent: `merge` is no JSON text".into())),
        };
        let mut o = prev.spread();
        match merged {
            Some(v) => o.set("payload", v),
            None => {
                // `{...prev, payload: undefined}`: the member keeps its place, JSON leaves it out.
                o.remove("payload");
            }
        }
        list[idx] = Jv::Obj(o);
        write_list(cx, &keys::AREGOLAND_PENDING_SHARES, list);
        return Ok(Ok(done("held", true, None)));
    }

    let mut from_sender = 0usize;
    for s in &list {
        if prop(Some(s), "fromDeviceId")?.is_some_and(|f| f.strict_eq(&from)) {
            from_sender += 1;
        }
    }
    if from_sender >= MAX_PENDING_PER_SENDER || list.len() >= MAX_PENDING_TOTAL {
        // 7128: no room yet is no refusal — its sender keeps it until something here is answered.
        return Ok(Ok(done("full", false, None)));
    }
    let name = match ans.0.get("name") {
        Some(Jv::Str(n)) => Jv::Str(n.clone()),
        _ => return Ok(Err(Ask::Need(json!({ "need": "name" })))),
    };
    let mut r = Jv::obj();
    r.set("id", Jv::s(&id));
    for (k, v) in [("kind", input.get("kind")), ("objectId", input.get("objectId")), ("fromDeviceId", input.get("fromDeviceId"))] {
        if let Some(v) = v {
            r.set(k, v.clone());
        }
    }
    r.set("fromName", name);
    if let Some(t) = input.get("title") {
        r.set("title", t.clone());
    }
    r.set("receivedAt", Jv::Num(now));
    if let Some(p) = input.get("payload") {
        r.set("payload", p.clone());
    }
    let record = Jv::Obj(r);
    list.push(record.clone());
    write_list(cx, &keys::AREGOLAND_PENDING_SHARES, list);
    Ok(Ok(done("held", true, (from_sender == 0).then_some(record))))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Id { kind, object } => json!(share_id(&kind, &object)),
        Query::List {} => json!(Jv::Arr(read_list(cx, &keys::AREGOLAND_PENDING_SHARES)).text()),
        Query::Get { id } => {
            let list = read_list(cx, &keys::AREGOLAND_PENDING_SHARES);
            json!(match find(&list, &id)? {
                Some(i) => list[i].text(),
                None => "null".to_string(),
            })
        }
        Query::FromPerson { person, bound } => {
            let list = read_list(cx, &keys::AREGOLAND_PENDING_SHARES);
            if bound.len() != list.len() {
                return Err(CoreError::Format("consent: one answer per held share".into()));
            }
            let me = Jv::s(&person);
            let mut out: Vec<Jv> = Vec::new();
            for (s, b) in list.iter().zip(&bound) {
                if prop(Some(s), "fromDeviceId")?.is_some_and(|f| f.strict_eq(&me)) || *b {
                    out.push(s.clone());
                }
            }
            let at = |s: &Jv| js::number(s.get("receivedAt"));
            out.sort_by(|a, b| at(a).partial_cmp(&at(b)).unwrap_or(std::cmp::Ordering::Equal));
            json!(Jv::Arr(out).text())
        }
        Query::Photos {} => json!(Jv::Arr(held_photos(cx)).text()),
        Query::Carrier { task, list } => json!(carrier(cx, &task, list.as_deref())?),
        Query::MemberAnswer { kind, member } => json!(group_member_answer(&kind, member)),
        Query::Guardian { child, guardians: g } => json!(is_my_guardian(child, &guardians(&g)?)),
        Query::Device { signer, child, guardians: g } => {
            // `!signer` then `getVerwalter().includes(signer)`: a value that is no
            // text is truthy but no guardian id.
            let signer = js::parse(&signer)?;
            if !signer.truthy() {
                return Ok(json!(false));
            }
            let gs = guardians(&g)?;
            json!(gs.iter().any(|(id, ..)| signer.is_str(id)) || is_my_guardian(child, &gs))
        }
        Query::Claimed { id, rosters } => {
            let me = js::parse(&id)?;
            if !me.truthy() {
                return Ok(json!(false));
            }
            let Jv::Arr(rs) = js::parse(&rosters)? else { return Err(CoreError::Format("consent: `rosters` is no list".into())) };
            json!(rs.iter().any(|r| match r {
                Jv::Arr(p) if p.len() == 2 => p[0].strict_eq(&me) || matches!(&p[1], Jv::Arr(ds) if ds.iter().any(|d| d.strict_eq(&me))),
                _ => false,
            }))
        }
        Query::ReconcileOne { share, handled, locked, answers } => {
            if !handled {
                return Ok(json!({ "apply": false }));
            }
            let s = js::parse(&share)?;
            let ans = Answers(js::parse(&answers)?);
            match ans.flag("known") {
                Err(Ask::Need(n)) => return Ok(n),
                Ok(true) => return Ok(json!({ "apply": true })),
                Ok(false) => {}
            }
            if locked {
                return Ok(json!({ "apply": false }));
            }
            let kind = kind_text(s.get("kind"));
            if group_member_answer(&kind, true) != "apply" {
                return Ok(json!({ "apply": false }));
            }
            let Some(gid) = group_of(&kind, s.get("payload"))? else { return Ok(json!({ "apply": false })) };
            let from = s.get("fromDeviceId").cloned().unwrap_or(Jv::Null);
            match ans.members(&gid, &from) {
                Err(Ask::Need(n)) => n,
                Ok(b) => json!({ "apply": b }),
            }
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<Value, CoreError> {
    Ok(match a {
        Action::Remove { id } => json!({ "saved": remove(cx, &id)? }),
        Action::Decline { id } => {
            add_declined(cx, &id);
            json!({ "saved": remove(cx, &id)? })
        }
        Action::Gate { input, answers, now } => match gate(cx, &js::parse(&input)?, &Answers(js::parse(&answers)?), now)? {
            Ok(v) => v,
            Err(Ask::Need(n)) => n,
        },
        Action::ToGuardian { kind, object, locked, guardians } => json!(kind == "calendar" && locked && !has_declined(cx, &share_id(&kind, &object)) && guardians > 0.0),
        Action::Withdraw { kind, object, peer, origin, answers } => {
            let Some(peer) = peer.filter(|p| !p.is_empty()) else { return Ok(json!({ "done": false, "saved": false })) };
            let id = share_id(&kind, &object);
            let list = read_list(cx, &keys::AREGOLAND_PENDING_SHARES);
            let Some(i) = find(&list, &id)? else {
                // 4477adi: nothing of it is here — it never came, or it went by my own hand.
                if origin.as_deref() != Some("removed") {
                    add_withdrawn(cx, &id, &peer);
                }
                return Ok(json!({ "done": true, "saved": false }));
            };
            let ans = Answers(js::parse(&answers)?);
            match ans.flag("proven") {
                Err(_) => json!({ "need": "proven", "from": list[i].get("fromDeviceId").map_or(Value::Null, Jv::to_value) }),
                Ok(false) => json!({ "done": false, "saved": false }),
                Ok(true) => json!({ "done": true, "saved": remove(cx, &id)? }),
            }
        }
        Action::Save { list } => {
            let Jv::Arr(l) = js::parse(&list)? else { return Err(CoreError::Format("consent: the kept list is no list".into())) };
            write_list(cx, &keys::AREGOLAND_PENDING_SHARES, l);
            json!({ "saved": true })
        }
    })
}
