//! The guardian's inbox of contact requests for a child (card 2 2.5; 1021k,
//! 302, 2943 D13, 2958lw/ly; cover 4456, piece 4456i), moved into the core
//! from `src/app/lib/parent-inbox.ts`: the inbox `aregoland_parent_inbox`
//! (one card per child and sender, the newest wins; texts capped at 200; at
//! most 50 cards per child and 300 in all, the oldest go; a relay id answered
//! here adds nothing; an answered card whose yes still waits in the delivery
//! queue answers a repeat), accepting (the card stays, answered) and rejecting
//! (the card goes), the relay ids answered here
//! `aregoland_parent_inbox_answered` (at most 300, the oldest go), and the
//! answers that travel to the account's other guardian devices
//! `aregoland_parent_inbox_answers` (a newer one for the same pair, or one with
//! another relay id, replaces the older; the shape a received one must have;
//! the open cards an answer from another device clears).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! inbox listener and the sync pot ask from the start on.
//!
//! What stays on the web: the id a new card draws (asked, `rid`), whether a
//! child is mine (handed in), marking the contact approved (card 2's
//! `guardianLock`), the pot, the event, the other inboxes (pieces 4456aa–ae).

use serde_json::{json, Value};

use super::guardian_outbox;
use crate::cards::circle::ask::{Ask, Run};
use crate::cards::cooking::jsx::{prop, to_js_string, type_err};
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// `MAX_ID_LEN`: a relay id's bound.
const MAX_ID: usize = 64;
/// `RELAYED_TEXT_MAX`, `INBOX_PER_CHILD_MAX`, `INBOX_TOTAL_MAX` (2943 D13).
const TEXT_MAX: usize = 200;
const PER_CHILD: usize = 50;
const TOTAL: usize = 300;
/// `ANSWERED_RELAY_MAX`, `REQUEST_ANSWERS_MAX`.
const ANSWERED_MAX: usize = 300;
/// The relay's field bounds (812): `MAX_NAME_LEN`, `MAX_PROVIDER_LEN`.
const MAX_NAME: usize = 80;
const MAX_PROVIDER: usize = 32;
/// `CONNECT_FORWARD_GAP_MS`: one forwarded contact request per stranger a day.
const CONNECT_FORWARD_GAP_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// `SELF_DETERMINATION_FSK` (987): from this level the account decides itself.
const SELF_DETERMINATION_FSK: f64 = 12.0;

/// The run memory of the forwarding (4456aa): when a contact request per
/// stranger last went to the guardians — in memory, as on the web.
#[derive(Debug, Default)]
pub struct Forwards {
    marks: Vec<(Jv, f64)>,
}

/// TS `cap(value, max)`: `String(value ?? "").slice(0, max)`.
fn relay_cap(v: Option<&Jv>, max: usize) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::s(""),
        v => cut(&to_js_string(v), max),
    }
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `loadPendingChildRequests`, as JSON text.
    Requests,
    /// TS `isChildRequestAnswered(relayId)`.
    Answered { relay_id: Value },
    /// The answers pot's state (TS `readRequestAnswers`), as JSON text.
    Answers,
    /// The answers pot's `accept` up to whether the child is mine.
    AnswerFits { raw: String },
    /// TS `guardianRelayWaits(sent)` (4456aa).
    Waits { sent: String },
    /// TS `guardianAskReasonKey(sent)` with the store's failure handed in.
    Reason { sent: String, failure: Option<String> },
    /// TS `sendGuardianRelay`'s first rule: does this report go at the tier? `false` = `silent`.
    Gate { payload: String, tier: String },
    /// TS `forwardStrangerRequestToGuardians`' stub and full form: `{stub, full}`.
    Stranger { req: String },
    /// TS `requestContactApproval`'s payload.
    Scan { req: String },
    /// TS `notifyGuardiansIfChildCloudService`: the payload, or `null` (silent).
    Cloud { provider: Value, label: Value, child: bool, fsk: f64 },
    /// TS `loadPendingChildSpaceJoinRequests`, as JSON text (4456ab).
    SpaceJoins,
    /// TS `requestSpaceJoinApproval`'s payload.
    SpaceJoinAsk { req: String },
    /// TS `loadPendingChildGroupJoinRequests`, as JSON text (4456ac).
    GroupJoins,
    /// TS `requestGroupJoinApproval`'s payload — as many names as fit the
    /// envelope — or `null` when nothing fits.
    GroupJoinAsk { req: String },
    /// TS `loadPendingChildGroupCreateRequests`, as JSON text (4456ad).
    GroupCreates,
    /// TS `buildGroupCreatePayload`: every member, never cut.
    GroupCreateAsk { req: String },
    /// TS `groupCreateWishFits`: does the wish fit the envelope?
    GroupCreateFits { req: String },
    /// TS `sendGroupCreateWithdrawal`'s notice.
    GroupCreateWithdrawal { id: String },
    /// TS `loadPendingChildCalendarInviteRequests`, as JSON text (4456ae).
    CalendarInvites,
    /// TS `requestCalendarInviteApproval`'s payload — the place and then the
    /// title give way to fit the envelope — or `null` when nothing fits.
    CalendarInviteAsk { inv: String },
    /// TS `sendCalendarInviteWithdrawal`'s notice.
    CalendarInviteWithdrawal { id: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `addPendingChildRequest(req)`: `{entry, saved}` (the id drawn via `rid`).
    Add { req: String, answers: Option<Value> },
    /// TS `acceptPendingChildRequest` / `rejectPendingChildRequest`: `{entry, answer, saved}`.
    Answer { id: String, now: f64, accept: bool, answers: Option<Value> },
    /// TS `dropRequestsAnsweredElsewhere(a)`: `{dropped}`.
    Elsewhere { answer: String, answers: Option<Value> },
    /// The answers pot's `applyUpsert`: `{stored, dropped}`.
    AnswerIn { raw: String, answers: Option<Value> },
    /// The once-a-day mark of a contact request per stranger (4456aa): `{go}`.
    Mark { from: Value, kind: Value, now: f64 },
    /// TS `forgetConnectForward`: the mark goes when it is still the one set `at`.
    Forget { from: Value, kind: Value, at: f64 },
    /// TS `addPendingChildSpaceJoinRequest(req)`: `{entry, saved}` (4456ab).
    SpaceJoinAdd { req: String, answers: Option<Value> },
    /// TS `markPendingChildSpaceJoinRequestAnswered`: `{saved}`.
    SpaceJoinMark { id: String, now: f64 },
    /// TS `removePendingChildSpaceJoinRequest`: `{saved}`.
    SpaceJoinRemove { id: String },
    /// TS `addPendingChildGroupJoinRequest(req)`: `{entry, saved}` (4456ac).
    GroupJoinAdd { req: String, answers: Option<Value> },
    /// TS `markPendingChildGroupJoinRequestAnswered`: `{saved}`.
    GroupJoinMark { id: String, now: f64 },
    /// TS `removePendingChildGroupJoinRequest`: `{saved}`.
    GroupJoinRemove { id: String },
    /// TS `addPendingChildGroupCreateRequest(req)`: `{entry, saved}`, `entry` null when the list is bent (4456ad).
    GroupCreateAdd { req: String, answers: Option<Value> },
    /// TS `markPendingChildGroupCreateRequestAnswered`: `{saved}`.
    GroupCreateMark { id: String, now: f64 },
    /// TS `removePendingChildGroupCreateRequest`: `{saved}`.
    GroupCreateRemove { id: String },
    /// TS `withdrawPendingChildGroupCreateRequest`: `{saved}`.
    GroupCreateWithdraw { child: String, request: String },
    /// TS `dropAnsweredChildRequests(devices)`: `{count, saved}` — the inboxes written.
    Sweep { devices: Vec<String> },
    /// TS `addPendingChildCalendarInviteRequest(childId, msg)`: `{entry, saved}`, `entry` null when it does not hold (4456ae).
    CalendarInviteAdd { child: String, msg: String, answers: Option<Value> },
    /// TS `markPendingChildCalendarInviteRequestAnswered`: `{saved}`.
    CalendarInviteMark { id: String, now: f64 },
    /// TS `removePendingChildCalendarInviteRequest`: `{saved}`.
    CalendarInviteRemove { id: String },
    /// TS `withdrawPendingChildCalendarInviteRequest`: `{saved}`.
    CalendarInviteWithdraw { child: String, event: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "parent inbox question")?;
        // The web's asking loop sends `answers` with every question.
        m.opt_value("answers")?;
        let out = match q.as_str() {
            "requests" => Query::Requests,
            "answered" => Query::Answered { relay_id: m.opt_value("relayId")?.unwrap_or(Value::Null) },
            "answers" => Query::Answers,
            "answerFits" => Query::AnswerFits { raw: m.string("raw")? },
            "waits" => Query::Waits { sent: m.string("sent")? },
            "reason" => Query::Reason { sent: m.string("sent")?, failure: m.opt_string("failure")? },
            "gate" => Query::Gate { payload: m.string("payload")?, tier: m.string("tier")? },
            "stranger" => Query::Stranger { req: m.string("req")? },
            "scan" => Query::Scan { req: m.string("req")? },
            "spaceJoins" => Query::SpaceJoins,
            "groupJoins" => Query::GroupJoins,
            "groupCreates" => Query::GroupCreates,
            "calendarInvites" => Query::CalendarInvites,
            "calendarInviteAsk" => Query::CalendarInviteAsk { inv: m.string("inv")? },
            "calendarInviteWithdrawal" => Query::CalendarInviteWithdrawal { id: m.string("id")? },
            "groupCreateAsk" => Query::GroupCreateAsk { req: m.string("req")? },
            "groupCreateFits" => Query::GroupCreateFits { req: m.string("req")? },
            "groupCreateWithdrawal" => Query::GroupCreateWithdrawal { id: m.string("id")? },
            "groupJoinAsk" => Query::GroupJoinAsk { req: m.string("req")? },
            "spaceJoinAsk" => Query::SpaceJoinAsk { req: m.string("req")? },
            "cloud" => Query::Cloud { provider: m.opt_value("provider")?.unwrap_or(Value::Null), label: m.opt_value("label")?.unwrap_or(Value::Null), child: m.bool("child")?, fsk: m.number("fsk")? },
            other => return Err(format!("parent inbox question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "parent inbox action")?;
        let out = match op.as_str() {
            "add" => Action::Add { req: m.string("req")?, answers: m.opt_value("answers")? },
            "answer" => Action::Answer { id: m.string("id")?, now: m.number("now")?, accept: m.bool("accept")?, answers: m.opt_value("answers")? },
            "elsewhere" => Action::Elsewhere { answer: m.string("answer")?, answers: m.opt_value("answers")? },
            "answerIn" => Action::AnswerIn { raw: m.string("raw")?, answers: m.opt_value("answers")? },
            // The web's asking loop sends `answers` with every action.
            "mark" => {
                m.opt_value("answers")?;
                Action::Mark { from: m.opt_value("from")?.unwrap_or(Value::Null), kind: m.opt_value("kind")?.unwrap_or(Value::Null), now: m.number("now")? }
            }
            "calendarInviteAdd" => Action::CalendarInviteAdd { child: m.string("child")?, msg: m.string("msg")?, answers: m.opt_value("answers")? },
            "calendarInviteMark" => {
                m.opt_value("answers")?;
                Action::CalendarInviteMark { id: m.string("id")?, now: m.number("now")? }
            }
            "calendarInviteRemove" => {
                m.opt_value("answers")?;
                Action::CalendarInviteRemove { id: m.string("id")? }
            }
            "calendarInviteWithdraw" => {
                m.opt_value("answers")?;
                Action::CalendarInviteWithdraw { child: m.string("child")?, event: m.string("event")? }
            }
            "groupCreateAdd" => Action::GroupCreateAdd { req: m.string("req")?, answers: m.opt_value("answers")? },
            "groupCreateMark" => {
                m.opt_value("answers")?;
                Action::GroupCreateMark { id: m.string("id")?, now: m.number("now")? }
            }
            "groupCreateRemove" => {
                m.opt_value("answers")?;
                Action::GroupCreateRemove { id: m.string("id")? }
            }
            "groupCreateWithdraw" => {
                m.opt_value("answers")?;
                Action::GroupCreateWithdraw { child: m.string("child")?, request: m.string("request")? }
            }
            "sweep" => {
                m.opt_value("answers")?;
                Action::Sweep { devices: m.strings("devices")? }
            }
            "groupJoinAdd" => Action::GroupJoinAdd { req: m.string("req")?, answers: m.opt_value("answers")? },
            "groupJoinMark" => {
                m.opt_value("answers")?;
                Action::GroupJoinMark { id: m.string("id")?, now: m.number("now")? }
            }
            "groupJoinRemove" => {
                m.opt_value("answers")?;
                Action::GroupJoinRemove { id: m.string("id")? }
            }
            "spaceJoinAdd" => Action::SpaceJoinAdd { req: m.string("req")?, answers: m.opt_value("answers")? },
            "spaceJoinMark" => {
                m.opt_value("answers")?;
                Action::SpaceJoinMark { id: m.string("id")?, now: m.number("now")? }
            }
            "spaceJoinRemove" => {
                m.opt_value("answers")?;
                Action::SpaceJoinRemove { id: m.string("id")? }
            }
            "forget" => {
                m.opt_value("answers")?;
                Action::Forget { from: m.opt_value("from")?.unwrap_or(Value::Null), kind: m.opt_value("kind")?.unwrap_or(Value::Null), at: m.number("at")? }
            }
            other => return Err(format!("parent inbox action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn parse(t: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format("parent inbox: not JSON".into()))
}

/// `readLocalList`: a list, else `[]`.
fn list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    match cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writeLocalList`: `true` only when stored (an empty list is dropped).
fn write_list(cx: &Context, key: &LocalKey, items: &[Jv]) -> bool {
    if items.is_empty() {
        let _ = cx.store.remove(key);
        return true;
    }
    cx.store.put(key, Jv::Arr(items.to_vec()).text().as_bytes()).is_ok()
}

/// `saveInbox`: `writeLocal`, its answer not read.
fn save_inbox(cx: &Context, items: &[Jv]) {
    let _ = cx.store.put(&keys::AREGOLAND_PARENT_INBOX, Jv::Arr(items.to_vec()).text().as_bytes());
}

/// `a === b` of two read members (`None` = `undefined`).
fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

fn is_text(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

/// `s.slice(0, n)` of a text.
fn cut(s: &[u16], n: usize) -> Jv {
    Jv::Str(s[..s.len().min(n)].to_vec())
}

/// `answeredRelayIds`: the texts of the list.
fn answered_ids(cx: &Context) -> Vec<Jv> {
    list(cx, &keys::AREGOLAND_PARENT_INBOX_ANSWERED).into_iter().filter(|x| matches!(x, Jv::Str(_))).collect()
}

/// `readRequestAnswers`: entries with a text id, child and sender.
fn request_answers(cx: &Context) -> Vec<Jv> {
    list(cx, &keys::AREGOLAND_PARENT_INBOX_ANSWERS)
        .into_iter()
        .filter(|a| a.truthy() && is_text(a.get("id")) && is_text(a.get("childId")) && is_text(a.get("fromDeviceId")))
        .collect()
}

/// TS `isChildRequestAnswered`.
fn is_answered(cx: &Context, relay: &Jv) -> bool {
    let Jv::Str(s) = relay else { return false };
    !s.is_empty() && (answered_ids(cx).iter().any(|x| x.strict_eq(relay)) || request_answers(cx).iter().any(|a| a.get("relayId").is_some_and(|r| r.strict_eq(relay))))
}

/// `Date.parse(String(v))`; `NaN` when it does not read.
fn date_ms(ask: &mut Ask, v: Option<&Jv>) -> f64 {
    ask.date_parse(&to_js_string(v)).unwrap_or(f64::NAN)
}

/// TS `storeRequestAnswer`: `true` when stored.
fn store_answer(cx: &Context, ask: &mut Ask, a: &Jv) -> Run<bool> {
    let list = request_answers(cx);
    let old = list.iter().find(|x| same(x.get("id"), a.get("id")));
    if let Some(old) = old {
        let (o, n) = (date_ms(ask, old.get("answeredAt")), date_ms(ask, a.get("answeredAt")));
        ask.check()?;
        if o >= n && same(old.get("relayId"), a.get("relayId")) {
            return Ok(false);
        }
    }
    let mut rest: Vec<Jv> = list.iter().filter(|x| !same(x.get("id"), a.get("id"))).cloned().collect();
    rest.push(a.clone());
    let from = rest.len().saturating_sub(ANSWERED_MAX);
    Ok(write_list(cx, &keys::AREGOLAND_PARENT_INBOX_ANSWERS, &rest[from..]))
}

/// TS `dropRequestsAnsweredElsewhere`: `true` when a card went.
fn drop_elsewhere(cx: &Context, ask: &mut Ask, a: &Jv) -> Run<bool> {
    let at = date_ms(ask, a.get("answeredAt"));
    ask.check()?;
    let cards = list(cx, &keys::AREGOLAND_PARENT_INBOX);
    let mut rest = Vec::new();
    for r in &cards {
        let keep = if prop(Some(r), "answeredAt")?.is_some_and(Jv::truthy) || !same(r.get("childId"), a.get("childId")) || !same(r.get("fromDeviceId"), a.get("fromDeviceId")) {
            true
        } else if r.get("relayId").is_some_and(Jv::truthy) && a.get("relayId").is_some_and(Jv::truthy) {
            !same(r.get("relayId"), a.get("relayId"))
        } else {
            !(at.is_finite() && at_or_before(r.get("receivedAt"), at))
        };
        if keep {
            rest.push(r.clone());
        }
    }
    if rest.len() == cards.len() {
        return Ok(false);
    }
    save_inbox(cx, &rest);
    Ok(true)
}

/// `v <= at` for a finite `at` (the values a card carries).
fn at_or_before(v: Option<&Jv>, at: f64) -> bool {
    let n = match v {
        Some(Jv::Num(n)) => *n,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => f64::from(u8::from(*b)),
        Some(Jv::Str(s)) => {
            let t = lossy(s);
            let t = t.trim();
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        _ => f64::NAN,
    };
    n <= at
}

/// TS `capInbox`: at most [`PER_CHILD`] per child and [`TOTAL`] in all, the newest kept.
fn cap_inbox(items: Vec<Jv>) -> Vec<Jv> {
    let mut seen: Vec<(Option<Jv>, usize)> = Vec::new();
    let mut kept = Vec::new();
    for (i, it) in items.iter().enumerate().rev() {
        // SameValueZero on the child id; two objects are never the same key.
        let key = match it.get("childId") {
            Some(Jv::Obj(_) | Jv::Arr(_)) => Some(Jv::s(&format!("\u{0}{i}"))),
            other => other.cloned(),
        };
        let slot = seen.iter().position(|(k, _)| same(k.as_ref(), key.as_ref()));
        let n = slot.map_or(0, |s| seen[s].1);
        if n >= PER_CHILD || kept.len() >= TOTAL {
            continue;
        }
        match slot {
            Some(s) => seen[s].1 += 1,
            None => seen.push((key, 1)),
        }
        kept.push(it.clone());
    }
    kept.reverse();
    kept
}

/// `typeof v === "string" ? v.slice(0, 200) : undefined`.
fn cap_text(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Str(s)) => Some(cut(s, TEXT_MAX)),
        _ => None,
    }
}

fn add(cx: &Context, ask: &mut Ask, req: &Jv) -> Run<Value> {
    let relay = match req.get("relayId") {
        Some(Jv::Str(s)) if !s.is_empty() => Some(cut(s, MAX_ID)),
        _ => None,
    };
    if relay.as_ref().is_some_and(|r| is_answered(cx, r)) {
        return Ok(json!({ "entry": null, "saved": false }));
    }
    let cards = list(cx, &keys::AREGOLAND_PARENT_INBOX);
    let (child, from) = (req.get("childId"), req.get("fromDeviceId"));
    for r in &cards {
        if same(prop(Some(r), "childId")?, child) && same(r.get("fromDeviceId"), from) && held(cx, r, "contact", "fromDeviceId")? {
            return Ok(json!({ "entry": r.text(), "saved": false }));
        }
    }
    let id = match req.get("id").filter(|v| !matches!(v, Jv::Null)) {
        Some(v) => v.clone(),
        None => {
            let drawn = ask.rid("req");
            ask.check()?;
            Jv::Str(drawn.ok_or_else(|| CoreError::Format("parent inbox: the drawn id is no text".into()))?)
        }
    };
    let received = match req.get("receivedAt").filter(|v| !matches!(v, Jv::Null)) {
        Some(v) => v.clone(),
        None => Jv::Num(cx.clock.now() as f64),
    };
    let mut rest = Vec::new();
    for r in &cards {
        if !(same(prop(Some(r), "childId")?, child) && same(r.get("fromDeviceId"), from)) {
            rest.push(r.clone());
        }
    }
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("receivedAt", received);
    for (k, v) in [
        ("childId", child.cloned()),
        ("fromDeviceId", from.cloned()),
        ("fromDisplayName", Some(cap_text(req.get("fromDisplayName")).unwrap_or(Jv::s("")))),
        ("fromAlId", req.get("fromAlId").filter(|v| matches!(v, Jv::Str(_)) && v.truthy()).map(|v| relay_cap(Some(v), MAX_ID))),
        ("fromPublicKeyJwk", req.get("fromPublicKeyJwk").cloned()),
        ("kind", req.get("kind").cloned()),
        ("preview", cap_text(req.get("preview"))),
        ("initiatedByChild", req.get("initiatedByChild").is_some_and(Jv::truthy).then_some(Jv::Bool(true))),
        ("fromGroup", req.get("fromGroup").is_some_and(Jv::truthy).then_some(Jv::Bool(true))),
        ("groupName", req.get("groupName").filter(|v| matches!(v, Jv::Str(_)) && v.truthy()).map(|v| relay_cap(Some(v), GROUP_NAME))),
        ("relayId", relay),
    ] {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    let entry = Jv::Obj(o);
    rest.push(entry.clone());
    save_inbox(cx, &cap_inbox(rest));
    Ok(json!({ "entry": entry.text(), "saved": true }))
}

/// TS `answerStillHeld(r, <tag>DeliveryKey(r[member]))`.
fn held(cx: &Context, r: &Jv, tag: &str, member: &str) -> Result<bool, CoreError> {
    if !r.get("answeredAt").is_some_and(Jv::truthy) {
        return Ok(false);
    }
    let child = lossy(&to_js_string(r.get("childId")));
    // The delivery key of the guardian's yes (`contactDeliveryKey`, `spaceJoinDeliveryKey`, …).
    let key = format!("{tag}:{}", lossy(&to_js_string(r.get(member))));
    let keys = guardian_outbox::query(cx, guardian_outbox::Query::Held { devices: vec![child], prefix: String::new() })?;
    Ok(keys.as_array().is_some_and(|a| a.iter().any(|k| k.as_str() == Some(key.as_str()))))
}

fn answer(cx: &Context, ask: &mut Ask, id: &str, now: f64, accept: bool) -> Run<Value> {
    let cards = list(cx, &keys::AREGOLAND_PARENT_INBOX);
    let mut entry = None;
    for r in &cards {
        if prop(Some(r), "id")?.is_some_and(|v| v.is_str(id)) {
            entry = Some(r.clone());
            break;
        }
    }
    let Some(entry) = entry else { return Ok(json!({ "entry": null, "answer": null, "saved": false })) };
    // `noteRequestAnswered`: the answer that travels.
    let pair = [to_js_string(entry.get("childId")), "|".encode_utf16().collect(), to_js_string(entry.get("fromDeviceId"))].concat();
    let mut a = Jv::obj();
    a.set("id", Jv::Str(pair));
    for k in ["childId", "fromDeviceId"] {
        if let Some(v) = entry.get(k) {
            a.set(k, v.clone());
        }
    }
    if let Some(r) = entry.get("relayId").filter(|r| r.truthy()) {
        a.set("relayId", r.clone());
    }
    // `new Date(at).toISOString()` (an invalid time throws there).
    if !now.is_finite() || now.abs() > 8.64e15 {
        return Err(type_err().into());
    }
    a.set("answeredAt", Jv::s(&crate::transport::sync::json::iso(now.trunc() as i64)));
    let a = Jv::Obj(a);
    // The comparison's `Date.parse` is asked before anything is written.
    let old = request_answers(cx).into_iter().find(|x| same(x.get("id"), a.get("id")));
    if let Some(o) = &old {
        date_ms(ask, o.get("answeredAt"));
        date_ms(ask, a.get("answeredAt"));
    }
    ask.check()?;
    // `rememberAnswered`.
    if let Some(r) = entry.get("relayId").filter(|r| r.truthy()) {
        let mut ids: Vec<Jv> = answered_ids(cx).into_iter().filter(|x| !x.strict_eq(r)).collect();
        ids.push(r.clone());
        let from = ids.len().saturating_sub(ANSWERED_MAX);
        write_list(cx, &keys::AREGOLAND_PARENT_INBOX_ANSWERED, &ids[from..]);
    }
    let stored = store_answer(cx, ask, &a)?;
    let saved = if accept {
        if entry.get("answeredAt").is_some_and(Jv::truthy) {
            false
        } else {
            let mut next = Vec::new();
            for r in &cards {
                if prop(Some(r), "id")?.is_some_and(|v| v.is_str(id)) {
                    let mut o = r.spread();
                    o.set("answeredAt", Jv::Num(now));
                    next.push(Jv::Obj(o));
                } else {
                    next.push(r.clone());
                }
            }
            save_inbox(cx, &next);
            true
        }
    } else {
        let mut rest = Vec::new();
        for r in list(cx, &keys::AREGOLAND_PARENT_INBOX) {
            if !prop(Some(&r), "id")?.is_some_and(|v| v.is_str(id)) {
                rest.push(r);
            }
        }
        save_inbox(cx, &rest);
        true
    };
    Ok(json!({ "entry": entry.text(), "answer": if stored { json!(a.text()) } else { Value::Null }, "saved": saved }))
}

/// The pot's `accept` without the web's `isMyChild`.
fn answer_fits(a: &Jv) -> bool {
    if !a.truthy() || !is_text(a.get("fromDeviceId")) || !is_text(a.get("childId")) {
        return false;
    }
    let pair = [to_js_string(a.get("childId")), "|".encode_utf16().collect(), to_js_string(a.get("fromDeviceId"))].concat();
    a.get("id").is_some_and(|id| id.strict_eq(&Jv::Str(pair)))
}

/// The pot's `applyUpsert`: the answer cleaned, stored, and the cards it clears.
fn answer_in(cx: &Context, ask: &mut Ask, a: &Jv) -> Run<Value> {
    let mut c = Jv::obj();
    for k in ["id", "childId", "fromDeviceId"] {
        if let Some(v) = a.get(k) {
            c.set(k, v.clone());
        }
    }
    if let Some(Jv::Str(s)) = a.get("relayId").filter(|r| r.truthy()) {
        c.set("relayId", cut(s, MAX_ID));
    }
    let stamp = match a.get("answeredAt") {
        None | Some(Jv::Null) => Jv::s(""),
        v => Jv::Str(to_js_string(v)),
    };
    c.set("answeredAt", stamp);
    let c = Jv::Obj(c);
    // Both `Date.parse` sets are asked before either write.
    let old = request_answers(cx).into_iter().find(|x| same(x.get("id"), c.get("id")));
    if let Some(o) = &old {
        date_ms(ask, o.get("answeredAt"));
    }
    date_ms(ask, c.get("answeredAt"));
    ask.check()?;
    let stored = store_answer(cx, ask, &c)?;
    let dropped = drop_elsewhere(cx, ask, &c)?;
    Ok(json!({ "stored": stored, "dropped": dropped }))
}

/// 6958: the AL-ID that came with the ask, for the guardian's card when the person has no name.
fn set_al_id(o: &mut crate::js::JsObject<Jv>, req: &Jv) {
    if let Some(v) = req.get("fromAlId").filter(|v| matches!(v, Jv::Str(_)) && v.truthy()) {
        o.set("from_al_id", relay_cap(Some(v), MAX_ID));
    }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Requests => json!(Jv::Arr(list(cx, &keys::AREGOLAND_PARENT_INBOX)).text()),
        Query::Answered { relay_id } => json!(is_answered(cx, &Jv::from_value(&relay_id))),
        Query::Answers => json!(Jv::Arr(request_answers(cx)).text()),
        Query::AnswerFits { raw } => json!(answer_fits(&parse(&raw)?)),
        Query::Waits { sent } => json!(sent == "stored" || sent == "shelved"),
        Query::Reason { sent, failure } => match sent.as_str() {
            "stored" | "shelved" | "silent" => Value::Null,
            "refused" => json!("childLock.askRefused"),
            _ if failure.as_deref() == Some("blocked") => json!("childLock.askNotStoredBlocked"),
            _ => json!("childLock.askNotStoredFull"),
        },
        Query::Gate { payload, tier } => {
            let p = parse(&payload)?;
            // 873s/3023: from FSK 12 nothing goes — but the stranger's request
            // and the child's own ask for a house above its level (2945ak).
            let own_ask = p.get("t").is_some_and(|t| t.is_str("space_join_request")) && matches!(p.get("above_level"), Some(Jv::Bool(true)));
            json!(p.get("t").is_some_and(|t| t.is_str("stranger_request")) || own_ask || tier != "none")
        }
        Query::Stranger { req } => {
            let r = parse(&req)?;
            let mut stub = Jv::obj();
            stub.set("t", Jv::s("stranger_request"));
            stub.set("from_device_id", relay_cap(r.get("fromDeviceId"), MAX_ID));
            if let Some(k) = r.get("kind") {
                stub.set("kind", k.clone());
            }
            stub.set("at", Jv::Num(cx.clock.now() as f64));
            let mut full = stub.clone();
            full.set("from_display_name", relay_cap(r.get("fromDisplayName"), MAX_NAME));
            full.set("from_public_key_jwk", r.get("fromPublicKeyJwk").cloned().unwrap_or(Jv::Null));
            set_al_id(&mut full, &r);
            if r.get("kind").is_some_and(|k| k.is_str("message")) {
                full.set("preview", relay_cap(r.get("preview"), MAX_NAME));
            }
            json!({ "stub": Jv::Obj(stub).text(), "full": Jv::Obj(full).text() })
        }
        Query::Scan { req } => {
            let r = parse(&req)?;
            let mut o = Jv::obj();
            o.set("t", Jv::s("contact_scan_request"));
            o.set("from_device_id", relay_cap(r.get("fromDeviceId"), MAX_ID));
            o.set("from_display_name", relay_cap(r.get("fromDisplayName"), MAX_NAME));
            o.set("from_public_key_jwk", r.get("fromPublicKeyJwk").cloned().unwrap_or(Jv::Null));
            set_al_id(&mut o, &r);
            // 6660: asked from a group chat, nothing was scanned — the guardian's card must not say so.
            if r.get("fromGroup").is_some_and(Jv::truthy) {
                o.set("from_group", Jv::Bool(true));
                // Its name for the guardian's card; an unnamed group sends none.
                if let Some(v) = r.get("groupName").filter(|v| matches!(v, Jv::Str(_)) && v.truthy()) {
                    o.set("group_name", relay_cap(Some(v), GROUP_NAME));
                }
            }
            json!(Jv::Obj(o).text())
        }
        Query::CalendarInvites => json!(Jv::Arr(inbox_list(cx, &keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX)).text()),
        Query::CalendarInviteAsk { inv } => calendar_invite_ask(&parse(&inv)?).map_or(Value::Null, |p| json!(p.text())),
        Query::CalendarInviteWithdrawal { id } => {
            let mut o = Jv::obj();
            o.set("t", Jv::s("calendar_invite_withdrawn"));
            o.set("event_id", relay_cap(Some(&Jv::s(&id)), MAX_ID));
            json!(Jv::Obj(o).text())
        }
        Query::GroupCreates => json!(Jv::Arr(list(cx, &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX)).text()),
        Query::GroupCreateAsk { req } => json!(group_create_ask(&parse(&req)?)?.text()),
        Query::GroupCreateFits { req } => json!(super::guardian_relay::fits(Some(&group_create_ask(&parse(&req)?)?.text()))),
        Query::GroupCreateWithdrawal { id } => {
            let mut o = Jv::obj();
            o.set("t", Jv::s("group_create_withdrawn"));
            o.set("request_id", relay_cap(Some(&Jv::s(&id)), MAX_ID));
            json!(Jv::Obj(o).text())
        }
        Query::GroupJoins => json!(Jv::Arr(list(cx, &keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX)).text()),
        Query::GroupJoinAsk { req } => group_join_ask(&parse(&req)?)?.map_or(Value::Null, |p| json!(p.text())),
        Query::SpaceJoins => json!(Jv::Arr(list(cx, &keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX)).text()),
        Query::SpaceJoinAsk { req } => json!(space_join_ask(&parse(&req)?).text()),
        Query::Cloud { provider, label, child, fsk } => {
            // 590b: only a child under 12 (`SELF_DETERMINATION_FSK`) reports a cloud service.
            if !(child && fsk < SELF_DETERMINATION_FSK) {
                return Ok(Value::Null);
            }
            let mut o = Jv::obj();
            o.set("t", Jv::s("child_cloud_service_added"));
            o.set("provider", relay_cap(Some(&Jv::from_value(&provider)), MAX_PROVIDER));
            o.set("label", relay_cap(Some(&Jv::from_value(&label)), MAX_NAME));
            json!(Jv::Obj(o).text())
        }
    })
}

pub fn act(fw: &mut Forwards, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let out = match a {
        Action::Add { req, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let req = parse(&req)?;
            let run = add(cx, &mut ask, &req);
            ask.finish(run)?
        }
        Action::Answer { id, now, accept, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let run = answer(cx, &mut ask, &id, now, accept);
            ask.finish(run)?
        }
        Action::Elsewhere { answer, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let a = parse(&answer)?;
            let run = drop_elsewhere(cx, &mut ask, &a).map(|d| json!({ "dropped": d }));
            ask.finish(run)?
        }
        Action::Mark { from, kind, now } => {
            // A contact request comes again at each of the sender's connects:
            // the guardian gets it once a day per stranger (1885).
            if !kind.as_str().is_some_and(|k| k == "connect") {
                json!({ "go": true })
            } else {
                let from = Jv::from_value(&from);
                let at = fw.marks.iter().position(|(k, _)| k.strict_eq(&from));
                if at.is_some_and(|i| now - fw.marks[i].1 < CONNECT_FORWARD_GAP_MS) {
                    json!({ "go": false })
                } else {
                    match at {
                        Some(i) => fw.marks[i].1 = now,
                        None => fw.marks.push((from, now)),
                    }
                    json!({ "go": true })
                }
            }
        }
        Action::CalendarInviteAdd { child, msg, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let msg = parse(&msg)?;
            let run = calendar_invite_add(cx, &mut ask, &child, &msg);
            ask.finish(run)?
        }
        Action::CalendarInviteMark { id, now } => json!({ "saved": mark_answered(cx, &keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX, &id, now)? }),
        Action::CalendarInviteRemove { id } => {
            remove_card(cx, &keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX, &id)?;
            json!({ "saved": true })
        }
        Action::CalendarInviteWithdraw { child, event } => {
            let key = &keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX;
            let cards = inbox_list(cx, key);
            let rest: Vec<Jv> = cards.iter().filter(|r| !(r.get("childId").is_some_and(|c| c.is_str(&child)) && r.get("eventId").is_some_and(|e| e.is_str(&event)))).cloned().collect();
            let saved = rest.len() != cards.len();
            if saved {
                let _ = cx.store.put(key, Jv::Arr(rest).text().as_bytes());
            }
            json!({ "saved": saved })
        }
        Action::GroupCreateAdd { req, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let req = parse(&req)?;
            let run = group_create_add(cx, &mut ask, &req);
            ask.finish(run)?
        }
        Action::GroupCreateMark { id, now } => json!({ "saved": mark_answered(cx, &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX, &id, now)? }),
        Action::GroupCreateRemove { id } => {
            remove_card(cx, &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX, &id)?;
            json!({ "saved": true })
        }
        Action::GroupCreateWithdraw { child, request } => {
            let key = &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX;
            let cards = list(cx, key);
            let mut rest = Vec::new();
            for r in &cards {
                if !(prop(Some(r), "childId")?.is_some_and(|c| c.is_str(&child)) && r.get("requestId").is_some_and(|q| q.is_str(&request))) {
                    rest.push(r.clone());
                }
            }
            let saved = rest.len() != cards.len();
            if saved {
                let _ = cx.store.put(key, Jv::Arr(rest).text().as_bytes());
            }
            json!({ "saved": saved })
        }
        Action::Sweep { devices } => sweep(cx, &devices)?,
        Action::GroupJoinAdd { req, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let req = parse(&req)?;
            let run = group_join_add(cx, &mut ask, &req);
            ask.finish(run)?
        }
        Action::GroupJoinMark { id, now } => json!({ "saved": mark_answered(cx, &keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX, &id, now)? }),
        Action::GroupJoinRemove { id } => {
            remove_card(cx, &keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX, &id)?;
            json!({ "saved": true })
        }
        Action::SpaceJoinAdd { req, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let req = parse(&req)?;
            let run = space_join_add(cx, &mut ask, &req);
            ask.finish(run)?
        }
        Action::SpaceJoinMark { id, now } => json!({ "saved": mark_answered(cx, &keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX, &id, now)? }),
        Action::SpaceJoinRemove { id } => {
            remove_card(cx, &keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX, &id)?;
            json!({ "saved": true })
        }
        Action::Forget { from, kind, at } => {
            let from = Jv::from_value(&from);
            if kind.as_str().is_some_and(|k| k == "connect") {
                if let Some(i) = fw.marks.iter().position(|(k, t)| k.strict_eq(&from) && *t == at) {
                    fw.marks.remove(i);
                }
            }
            json!({})
        }
        Action::AnswerIn { raw, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let a = parse(&raw)?;
            let run = answer_in(cx, &mut ask, &a);
            ask.finish(run)?
        }
    };
    Ok((out, false))
}

// ── A child's wish to join a house (1129a; 4456ab) ──────────────────────────

/// `MAX_SEALED_LEN` (1129a): the name blob sealed for the founder rides inside
/// the guardians' envelope; a longer one is dropped, never cut.
const MAX_SEALED: usize = 4096;
/// `MAX_RELAY_PLAIN_LEN` (1291): blob and pre-key bundle together.
const MAX_RELAY_PLAIN: usize = 5000;

/// `v.length` as the web reads it off a parsed value (`undefined` → `None`).
fn js_len(v: &Jv) -> Option<usize> {
    match v {
        Jv::Str(s) => Some(s.len()),
        Jv::Arr(a) => Some(a.len()),
        _ => None,
    }
}

/// TS `addPendingChildSpaceJoinRequest`: one per child and house, the newest wins.
fn space_join_add(cx: &Context, ask: &mut Ask, req: &Jv) -> Run<Value> {
    let key = &keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX;
    let cards = list(cx, key);
    // The id is drawn before the answered check, as the web drew it.
    let id = match req.get("id").filter(|v| !matches!(v, Jv::Null)) {
        Some(v) => v.clone(),
        None => {
            let drawn = ask.rid("joinreq");
            ask.check()?;
            Jv::Str(drawn.ok_or_else(|| CoreError::Format("parent inbox: the drawn id is no text".into()))?)
        }
    };
    let requested = match req.get("requestedAt").filter(|v| !matches!(v, Jv::Null)) {
        Some(v) => v.clone(),
        None => Jv::Num(cx.clock.now() as f64),
    };
    let (child, space) = (req.get("childId"), req.get("spaceId"));
    for r in &cards {
        if same(prop(Some(r), "childId")?, child) && same(r.get("spaceId"), space) && held(cx, r, "spacejoin", "spaceId")? {
            return Ok(json!({ "entry": r.text(), "saved": false }));
        }
    }
    let mut rest = Vec::new();
    for r in &cards {
        if !(same(prop(Some(r), "childId")?, child) && same(r.get("spaceId"), space)) {
            rest.push(r.clone());
        }
    }
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("requestedAt", requested);
    for (k, v) in [
        ("childId", child.cloned()),
        ("spaceId", space.cloned()),
        ("spaceName", Some(cap_text(req.get("spaceName")).unwrap_or(Jv::s("")))),
        ("gruenderId", req.get("gruenderId").cloned()),
        ("sealed", req.get("sealed").cloned()),
        ("bundle", req.get("bundle").filter(|b| b.truthy()).cloned()),
        ("aboveLevel", req.get("aboveLevel").is_some_and(Jv::truthy).then_some(Jv::Bool(true))),
    ] {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    let entry = Jv::Obj(o);
    rest.push(entry.clone());
    let _ = cx.store.put(key, Jv::Arr(cap_inbox(rest)).text().as_bytes());
    Ok(json!({ "entry": entry.text(), "saved": true }))
}

/// TS `markPending…Answered`: only an open card, stamped once; `true` when saved.
fn mark_answered(cx: &Context, key: &LocalKey, id: &str, now: f64) -> Result<bool, CoreError> {
    let cards = inbox_list(cx, key);
    let mut open = false;
    for r in &cards {
        if prop(Some(r), "id")?.is_some_and(|v| v.is_str(id)) && !r.get("answeredAt").is_some_and(Jv::truthy) {
            open = true;
            break;
        }
    }
    if !open {
        return Ok(false);
    }
    let mut next = Vec::new();
    for r in &cards {
        if prop(Some(r), "id")?.is_some_and(|v| v.is_str(id)) {
            let mut o = r.spread();
            o.set("answeredAt", Jv::Num(now));
            next.push(Jv::Obj(o));
        } else {
            next.push(r.clone());
        }
    }
    let _ = cx.store.put(key, Jv::Arr(next).text().as_bytes());
    Ok(true)
}

/// TS `removePending…`: the list without the card, written always.
fn remove_card(cx: &Context, key: &LocalKey, id: &str) -> Result<(), CoreError> {
    let mut rest = Vec::new();
    for r in inbox_list(cx, key) {
        if !prop(Some(&r), "id")?.is_some_and(|v| v.is_str(id)) {
            rest.push(r);
        }
    }
    let _ = cx.store.put(key, Jv::Arr(rest).text().as_bytes());
    Ok(())
}

/// TS `requestSpaceJoinApproval`'s payload: the blob dropped when too long,
/// the bundle only while both fit, ids and names capped.
fn space_join_ask(r: &Jv) -> Jv {
    let sealed = match r.get("sealed") {
        Some(s) if s.truthy() && js_len(s).is_some_and(|n| n <= MAX_SEALED) => s.clone(),
        _ => Jv::s(""),
    };
    let bundle = r.get("bundle").filter(|b| b.truthy()).and_then(|b| {
        let text = b.text();
        let room = js_len(&sealed).unwrap_or(0) + text.encode_utf16().count();
        (room <= MAX_RELAY_PLAIN).then(|| b.clone())
    });
    let mut o = Jv::obj();
    o.set("t", Jv::s("space_join_request"));
    o.set("space_id", relay_cap(r.get("spaceId"), MAX_ID));
    o.set("space_name", relay_cap(r.get("spaceName"), MAX_NAME));
    o.set("gruender_id", relay_cap(r.get("gruenderId"), MAX_ID));
    o.set("sealed", sealed);
    if let Some(b) = bundle {
        o.set("bundle", b);
    }
    if r.get("aboveLevel").is_some_and(Jv::truthy) {
        o.set("above_level", Jv::Bool(true));
    }
    Jv::Obj(o)
}

// ── A child under 12 invited into a group (1730; 4456ac) ────────────────────

/// `MAX_GROUP_MEMBERS_SHOWN`, `MAX_MEMBER_NAME_LEN`, `MAX_GROUP_NAME_LEN` (2950ah).
const MEMBERS_SHOWN: usize = 16;
const MEMBER_NAME: usize = 40;
const GROUP_NAME: usize = 200;

/// TS `capMembers`: the objects of a list, ids and names capped, those
/// without an id dropped, at most [`MEMBERS_SHOWN`].
fn cap_members(raw: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Arr(a)) = raw else { return Vec::new() };
    let mut out = Vec::new();
    for m in a.iter().filter(|m| matches!(m, Jv::Obj(_) | Jv::Arr(_))) {
        let id = relay_cap(m.get("device_id"), MAX_ID);
        if id.as_str().is_some_and(<[u16]>::is_empty) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("deviceId", id);
        o.set("displayName", relay_cap(m.get("display_name"), MEMBER_NAME));
        out.push(Jv::Obj(o));
        if out.len() == MEMBERS_SHOWN {
            break;
        }
    }
    out
}

/// `typeof v === "string" && /^[0-9a-f]{64}$/.test(v)`.
fn is_digest(v: Option<&Jv>) -> bool {
    v.and_then(Jv::as_str).is_some_and(|s| s.len() == 64 && s.iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u) || (u16::from(b'a')..=u16::from(b'f')).contains(&u)))
}

/// TS `addPendingChildGroupJoinRequest`: one per child and group, the newest wins.
fn group_join_add(cx: &Context, ask: &mut Ask, req: &Jv) -> Run<Value> {
    let key = &keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX;
    let cards = list(cx, key);
    let (child, group) = (req.get("childId"), req.get("groupId"));
    for r in &cards {
        if same(prop(Some(r), "childId")?, child) && same(r.get("groupId"), group) && held(cx, r, "groupjoin", "groupId")? {
            return Ok(json!({ "entry": r.text(), "saved": false }));
        }
    }
    // The id is drawn after the answered check, as the web drew it.
    let id = match req.get("id").filter(|v| !matches!(v, Jv::Null)) {
        Some(v) => v.clone(),
        None => {
            let drawn = ask.rid("groupreq");
            ask.check()?;
            Jv::Str(drawn.ok_or_else(|| CoreError::Format("parent inbox: the drawn id is no text".into()))?)
        }
    };
    let members = cap_members(req.get("members"));
    let named = members.len() as f64;
    let count = match req.get("memberCount") {
        Some(Jv::Num(n)) if n.is_finite() => named.max(*n),
        _ => named,
    };
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("requestedAt", req.get("requestedAt").filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::Num(cx.clock.now() as f64)));
    for (k, v) in [
        ("childId", child.cloned()),
        ("groupId", group.cloned()),
        ("rosterDigest", is_digest(req.get("rosterDigest")).then(|| req.get("rosterDigest").cloned()).flatten()),
        ("groupName", req.get("groupName").cloned()),
        ("inviterId", req.get("inviterId").cloned()),
        ("inviterName", req.get("inviterName").cloned()),
    ] {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    o.set("members", Jv::Arr(members));
    o.set("memberCount", Jv::Num(count));
    let entry = Jv::Obj(o);
    let mut rest = Vec::new();
    for r in &cards {
        if !(same(prop(Some(r), "childId")?, child) && same(r.get("groupId"), group)) {
            rest.push(r.clone());
        }
    }
    rest.push(entry.clone());
    let _ = cx.store.put(key, Jv::Arr(cap_inbox(rest)).text().as_bytes());
    Ok(json!({ "entry": entry.text(), "saved": true }))
}

/// TS `requestGroupJoinApproval`'s payload: the full member count, and as
/// many names as fit the envelope (2025) — names fall before the ask does.
fn group_join_ask(r: &Jv) -> Result<Option<Jv>, CoreError> {
    let Some(Jv::Arr(all)) = r.get("members") else { return Err(type_err()) };
    let mut members = Vec::new();
    for m in all.iter().take(MEMBERS_SHOWN) {
        let mut o = Jv::obj();
        o.set("device_id", relay_cap(prop(Some(m), "deviceId")?, MAX_ID));
        o.set("display_name", relay_cap(m.get("displayName"), MEMBER_NAME));
        members.push(Jv::Obj(o));
    }
    for n in (0..=members.len()).rev() {
        let mut o = Jv::obj();
        o.set("t", Jv::s("group_join_request"));
        o.set("group_id", relay_cap(r.get("groupId"), MAX_ID));
        o.set("group_name", relay_cap(r.get("groupName"), GROUP_NAME));
        o.set("inviter_id", relay_cap(r.get("inviterId"), MAX_ID));
        o.set("inviter_name", relay_cap(r.get("inviterName"), MAX_NAME));
        o.set("member_count", Jv::Num(all.len() as f64));
        o.set("members", Jv::Arr(members[..n].to_vec()));
        if let Some(d) = r.get("rosterDigest") {
            o.set("roster_digest", d.clone());
        }
        let payload = Jv::Obj(o);
        if super::guardian_relay::fits(Some(&payload.text())) {
            return Ok(Some(payload));
        }
    }
    Ok(None)
}

// ── A child under 12 who wants to create a group (1730o; 4456ad) ────────────

/// `MAX_GROUP_CREATE_MEMBERS`: the outer bound on the list a person builds;
/// ALL members travel — the guardian's yes is bound to exactly this list.
const CREATE_MEMBERS: usize = 30;

/// TS `addPendingChildGroupCreateRequest`: `null` when a member is not an
/// object with an id, or the list is longer than [`CREATE_MEMBERS`].
fn group_create_add(cx: &Context, ask: &mut Ask, req: &Jv) -> Run<Value> {
    let none = Ok(json!({ "entry": null, "saved": false }));
    let Some(Jv::Arr(raw)) = req.get("members") else { return none };
    if raw.len() > CREATE_MEMBERS {
        return none;
    }
    let mut members = Vec::new();
    for m in raw.iter().filter(|m| matches!(m, Jv::Obj(_) | Jv::Arr(_))) {
        let id = relay_cap(m.get("device_id"), MAX_ID);
        if id.as_str().is_some_and(<[u16]>::is_empty) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("deviceId", id);
        o.set("displayName", relay_cap(m.get("display_name"), MEMBER_NAME));
        members.push(Jv::Obj(o));
    }
    if members.len() != raw.len() {
        return none;
    }
    // The entry is built — its id drawn — before the inbox is read, as on the web.
    let id = match req.get("id").filter(|v| !matches!(v, Jv::Null)) {
        Some(v) => v.clone(),
        None => {
            let drawn = ask.rid("groupcreate");
            ask.check()?;
            Jv::Str(drawn.ok_or_else(|| CoreError::Format("parent inbox: the drawn id is no text".into()))?)
        }
    };
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("requestedAt", req.get("requestedAt").filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::Num(cx.clock.now() as f64)));
    for k in ["childId", "requestId", "groupName"] {
        if let Some(v) = req.get(k) {
            o.set(k, v.clone());
        }
    }
    o.set("members", Jv::Arr(members));
    let entry = Jv::Obj(o);
    let key = &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX;
    let cards = list(cx, key);
    let (child, request) = (req.get("childId"), req.get("requestId"));
    for r in &cards {
        if same(prop(Some(r), "childId")?, child) && same(r.get("requestId"), request) && held(cx, r, "groupcreate", "requestId")? {
            return Ok(json!({ "entry": r.text(), "saved": false }));
        }
    }
    let mut rest = Vec::new();
    for r in &cards {
        if !(same(r.get("childId"), child) && same(r.get("requestId"), request)) {
            rest.push(r.clone());
        }
    }
    rest.push(entry.clone());
    let _ = cx.store.put(key, Jv::Arr(cap_inbox(rest)).text().as_bytes());
    Ok(json!({ "entry": entry.text(), "saved": true }))
}

/// TS `buildGroupCreatePayload`: every member — never cut (`groupCreationDigest`).
fn group_create_ask(r: &Jv) -> Result<Jv, CoreError> {
    let Some(Jv::Arr(all)) = r.get("members") else { return Err(type_err()) };
    let mut members = Vec::new();
    for m in all {
        let mut o = Jv::obj();
        o.set("device_id", relay_cap(prop(Some(m), "deviceId")?, MAX_ID));
        o.set("display_name", relay_cap(m.get("displayName"), MEMBER_NAME));
        members.push(Jv::Obj(o));
    }
    let mut o = Jv::obj();
    o.set("t", Jv::s("group_create_request"));
    o.set("request_id", relay_cap(r.get("requestId"), MAX_ID));
    o.set("group_name", relay_cap(r.get("groupName"), GROUP_NAME));
    o.set("members", Jv::Arr(members));
    Ok(Jv::Obj(o))
}

/// TS `dropAnsweredChildRequests`: every answered card of the five inboxes
/// whose yes no longer waits in the delivery queue goes; without devices
/// nothing is read, and nothing goes (**P16**).
fn sweep(cx: &Context, devices: &[String]) -> Result<Value, CoreError> {
    if devices.is_empty() {
        return Ok(json!({ "count": 0, "saved": [] }));
    }
    let held_keys = guardian_outbox::query(cx, guardian_outbox::Query::Held { devices: devices.to_vec(), prefix: String::new() })?;
    let held: Vec<String> = held_keys.as_array().map(|a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default();
    let inboxes: [(&str, LocalKey, &str, &str); 5] = [
        ("contacts", keys::AREGOLAND_PARENT_INBOX, "contact", "fromDeviceId"),
        ("spaces", keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX, "spacejoin", "spaceId"),
        ("groups", keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX, "groupjoin", "groupId"),
        ("creates", keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX, "groupcreate", "requestId"),
        ("calendar", keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX, "calinvite", "eventId"),
    ];
    let (mut count, mut saved) = (0usize, Vec::new());
    for (name, key, tag, member) in inboxes {
        let cards = inbox_list(cx, &key);
        let mut rest = Vec::new();
        for r in &cards {
            let gone = prop(Some(r), "answeredAt")?.is_some_and(Jv::truthy) && !held.contains(&format!("{tag}:{}", lossy(&to_js_string(r.get(member)))));
            if !gone {
                rest.push(r.clone());
            }
        }
        if rest.len() == cards.len() {
            continue;
        }
        count += cards.len() - rest.len();
        let _ = cx.store.put(&key, Jv::Arr(rest).text().as_bytes());
        saved.push(name);
    }
    Ok(json!({ "count": count, "saved": saved }))
}

// ── An appointment invitation for a child under 12 (4175; 4456ae) ──────────

/// `MAX_TITLE_LEN`, `MAX_ADDRESS_LEN`; a custom duration at most 31 days.
const TITLE: usize = 120;
const ADDRESS: usize = 120;
const MAX_MINUTES: f64 = 60.0 * 24.0 * 31.0;

/// An inbox as the web reads it: the calendar invitations only as entries
/// with a text child and appointment id (`loadPendingChildCalendarInviteRequests`,
/// what the next write keeps), every other inbox as it lies.
fn inbox_list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    let all = list(cx, key);
    if key.name() != keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX.name() {
        return all;
    }
    all.into_iter().filter(|r| r.truthy() && is_text(r.get("childId")) && is_text(r.get("eventId"))).collect()
}

/// `typeof v === "string" && v ? v.slice(0, max) : undefined`.
fn opt_text(v: Option<&Jv>, max: usize) -> Option<Jv> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(cut(s, max)),
        _ => None,
    }
}

/// `Number(v)` for the values a message carries.
pub(crate) fn js_number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => f64::from(u8::from(*b)),
        Some(Jv::Num(n)) => *n,
        Some(Jv::Str(s)) => {
            let t = lossy(s);
            let t = t.trim();
            if t.is_empty() {
                0.0
            } else if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
                i64::from_str_radix(h, 16).map_or(f64::NAN, |n| n as f64)
            } else if t == "Infinity" || t == "+Infinity" {
                f64::INFINITY
            } else if t == "-Infinity" {
                f64::NEG_INFINITY
            } else if t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) {
                t.parse::<f64>().unwrap_or(f64::NAN)
            } else {
                f64::NAN
            }
        }
        Some(Jv::Arr(a)) => match a.as_slice() {
            [] => 0.0,
            [one] => js_number(Some(&Jv::Str(to_js_string(Some(one))))),
            _ => f64::NAN,
        },
        Some(Jv::Obj(_)) => f64::NAN,
    }
}

/// `/^\d{4}-\d{2}-\d{2}$/` on a text.
fn is_day(v: Option<&Jv>) -> bool {
    let Some(s) = v.and_then(Jv::as_str) else { return false };
    let d = |u: u16| (u16::from(b'0')..=u16::from(b'9')).contains(&u);
    s.len() == 10 && s.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == u16::from(b'-') } else { d(u) })
}

/// TS `addPendingChildCalendarInviteRequest`: the same version stays as it
/// is, a changed version replaces the card; `null` when it does not hold.
fn calendar_invite_add(cx: &Context, ask: &mut Ask, child: &str, msg: &Jv) -> Run<Value> {
    let none = Ok(json!({ "entry": null, "saved": false }));
    let event = relay_cap(msg.get("event_id"), MAX_ID);
    let inviter = relay_cap(msg.get("inviter_id"), MAX_ID);
    let digest = msg.get("invite_digest").filter(|d| is_digest(Some(d))).cloned();
    let date = msg.get("date").filter(|d| is_day(Some(d))).cloned();
    let empty = |v: &Jv| v.as_str().is_some_and(<[u16]>::is_empty);
    let (Some(digest), Some(date)) = (digest, date) else { return none };
    if child.is_empty() || empty(&event) || empty(&inviter) {
        return none;
    }
    let key = &keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX;
    let cards = inbox_list(cx, key);
    let pair = |r: &Jv| r.get("childId").is_some_and(|c| c.is_str(child)) && r.get("eventId").is_some_and(|e| e.strict_eq(&event));
    if let Some(same) = cards.iter().find(|r| pair(r)) {
        if same.get("inviteDigest").is_some_and(|d| d.strict_eq(&digest)) {
            return Ok(json!({ "entry": same.text(), "saved": false }));
        }
    }
    let minutes = js_number(msg.get("custom_duration_minutes"));
    let drawn = ask.rid("calreq");
    ask.check()?;
    let id = Jv::Str(drawn.ok_or_else(|| CoreError::Format("parent inbox: the drawn id is no text".into()))?);
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("childId", Jv::s(child));
    o.set("eventId", event.clone());
    o.set("title", relay_cap(msg.get("title"), TITLE));
    o.set("date", date);
    for (k, v) in [
        ("startTime", opt_text(msg.get("start_time"), 5)),
        ("duration", opt_text(msg.get("duration"), 16)),
        ("customDurationMinutes", (minutes.is_finite() && minutes > 0.0).then(|| Jv::Num(minutes.min(MAX_MINUTES)))),
        ("endDate", opt_text(msg.get("end_date"), 10)),
        ("address", opt_text(msg.get("address"), ADDRESS)),
    ] {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    o.set("inviterId", inviter);
    o.set("inviterName", relay_cap(msg.get("inviter_name"), MAX_NAME));
    if let Some(g) = opt_text(msg.get("group_name"), GROUP_NAME) {
        o.set("groupName", g);
    }
    o.set("inviteDigest", digest);
    o.set("requestedAt", Jv::Num(cx.clock.now() as f64));
    let entry = Jv::Obj(o);
    let mut rest: Vec<Jv> = cards.iter().filter(|r| !pair(r)).cloned().collect();
    rest.push(entry.clone());
    let _ = cx.store.put(key, Jv::Arr(cap_inbox(rest)).text().as_bytes());
    Ok(json!({ "entry": entry.text(), "saved": true }))
}

/// TS `requestCalendarInviteApproval`'s payload: the place and then the
/// title give way when the envelope is too small — the day, the time and
/// who invites never do.
fn calendar_invite_ask(inv: &Jv) -> Option<Jv> {
    let title = relay_cap(inv.get("title"), TITLE);
    let address = inv.get("address").filter(|a| a.truthy()).map(|a| relay_cap(Some(a), ADDRESS));
    let short = cut(title.as_str().unwrap_or(&[]), 40);
    let build = |title: &Jv, address: Option<&Jv>| {
        let mut o = Jv::obj();
        o.set("t", Jv::s("calendar_invite_request"));
        o.set("event_id", relay_cap(inv.get("eventId"), MAX_ID));
        o.set("title", title.clone());
        if let Some(d) = inv.get("date") {
            o.set("date", d.clone());
        }
        let truthy = |k: &str| inv.get(k).filter(|v| v.truthy());
        if let Some(v) = truthy("startTime") {
            o.set("start_time", relay_cap(Some(v), 5));
        }
        if let Some(v) = truthy("duration") {
            o.set("duration", relay_cap(Some(v), 16));
        }
        if let Some(v) = truthy("customDurationMinutes") {
            o.set("custom_duration_minutes", v.clone());
        }
        if let Some(v) = truthy("endDate") {
            o.set("end_date", relay_cap(Some(v), 10));
        }
        if let Some(a) = address.filter(|a| a.truthy()) {
            o.set("address", a.clone());
        }
        o.set("inviter_id", relay_cap(inv.get("organizerDeviceId"), MAX_ID));
        o.set("inviter_name", relay_cap(inv.get("organizerName"), MAX_NAME));
        if let Some(v) = truthy("groupName") {
            o.set("group_name", relay_cap(Some(v), GROUP_NAME));
        }
        if let Some(d) = inv.get("digest") {
            o.set("invite_digest", d.clone());
        }
        Jv::Obj(o)
    };
    [build(&title, address.as_ref()), build(&title, None), build(&short, None)].into_iter().find(|p| super::guardian_relay::fits(Some(&p.text())))
}
