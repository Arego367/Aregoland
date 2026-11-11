//! A further device of a child under 12, held until the guardian says yes
//! (card 2.7.10, 1951b; cover 4456, piece 4456d), moved into the core from
//! `src/app/lib/device-hold.ts`: the signed strings of the hold requests, of a
//! device's claim of its old id and of the guardian's list and answer; which
//! server answer counts as a status; the targets the reading device sent
//! (`aregoland_device_holds_sent`: one per device id, the newest last); what
//! the waiting device remembers (`aregoland_device_hold_waiting`: only for this
//! device's own id, names only as texts); the guardian names a notice may
//! carry (`v: 1`, texts with something in them, 80 characters each, at most
//! two); what a status the server gives changes on the waiting device (`none`
//! = not released: the notice goes); the gap of three seconds between two runs
//! of a server nudge (2943 C12); the waiting devices the guardian's list reads.
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! pairing, the inbox listener and the nudge from the server ask from the
//! start on.
//!
//! What stays on the web: the requests, signing and sealing, the guardian
//! names by card 4's rules, the times, the timers, the events.

use serde_json::{json, Value};

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// 2943 C12: a wire nudge flood must not become a request flood.
const NUDGE_MIN_GAP_MS: f64 = 3_000.0;
const MAX_NAME: usize = 80;
const MAX_NAMES: usize = 2;
const STATUSES: [&str; 5] = ["free", "pending", "approved", "linked", "none"];
/// 4616b: how long a sent target and the waiting note are kept — 14 days from
/// the request. The server keeps a hold 7 days from its request and, once
/// approved, 7 days from the yes (`CHILD_DEVICE_HOLD_TTL_MS`), so after 14 days
/// no hold either note speaks of can stand; swept on reading (R6).
const KEEP_MS: f64 = 14.0 * 24.0 * 60.0 * 60_000.0;

#[derive(Debug, Clone)]
pub enum Query {
    /// The signed string of a request (`kind` and its texts, see [`signed`]).
    Signed { kind: String, args: Vec<String> },
    /// TS `postDeviceHold`'s answer check: the status, or null (the web throws).
    Status { answer: Value },
    /// TS `loadSentDeviceHolds()`, as JSON text.
    Sent,
    /// TS `loadDeviceHoldWaiting()` (`me` = this device's id, `now` for a missing `since`).
    Waiting { me: Option<String>, now: f64 },
    /// TS `acceptDeviceHoldNotice`'s reading of the opened notice: the names, or null.
    NoticeNames { plain: String },
    /// TS `onDeviceHoldChanged`'s gap: `{go: true}` or `{wait: ms}`.
    Nudge { now: f64, last: f64 },
    /// TS `fetchChildDeviceHolds`' reading of the answer body: the list, or null.
    ChildHolds { data: Value },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `rememberSentHold(target)` (`target` as JSON text).
    RememberSent { target: String, at: f64 },
    /// TS `forgetSentDeviceHold(id)`: `{changed}`.
    ForgetSent { id: String },
    /// TS `clearDeviceHoldWaiting()`: `{changed}`.
    ClearWaiting,
    /// TS `markOwnDeviceHeld()`: `{changed}`.
    MarkOwnHeld { me: Option<String>, now: f64 },
    /// TS `acceptDeviceHoldNotice` after the server's status: `{changed}`.
    AcceptNotice { me: String, names: Vec<String>, status: String, now: f64 },
    /// TS `refreshOwnDeviceHold` with the server's status: `{declined, changed}`.
    Refresh { me: Option<String>, status: String, now: f64 },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "device hold question")?;
        let out = match q.as_str() {
            "signed" => Query::Signed { kind: m.string("kind")?, args: m.strings("args")? },
            "status" => Query::Status { answer: m.opt_value("answer")?.unwrap_or(Value::Null) },
            "sent" => Query::Sent,
            "waiting" => Query::Waiting { me: m.opt_string("me")?, now: m.number("now")? },
            "noticeNames" => Query::NoticeNames { plain: m.string("plain")? },
            "nudge" => Query::Nudge { now: m.number("now")?, last: m.number("last")? },
            "childHolds" => Query::ChildHolds { data: m.opt_value("data")?.unwrap_or(Value::Null) },
            other => return Err(format!("device hold question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "device hold action")?;
        let out = match op.as_str() {
            "rememberSent" => Action::RememberSent { target: m.string("target")?, at: m.number("at")? },
            "forgetSent" => Action::ForgetSent { id: m.string("id")? },
            "clearWaiting" => Action::ClearWaiting,
            "markOwnHeld" => Action::MarkOwnHeld { me: m.opt_string("me")?, now: m.number("now")? },
            "acceptNotice" => Action::AcceptNotice { me: m.string("me")?, names: m.strings("names")?, status: m.string("status")?, now: m.number("now")? },
            "refresh" => Action::Refresh { me: m.opt_string("me")?, status: m.string("status")?, now: m.number("now")? },
            other => return Err(format!("device hold action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// The signed strings: `request|status|withdraw` (me, new, ts),
/// `claim` (previous, new, eudiHash, ts), `list` (guardian, ts),
/// `answer` (guardian, child, device, yes|no, ts).
fn signed(kind: &str, a: &[String]) -> Result<String, CoreError> {
    let n = |k: usize| -> Result<(), CoreError> {
        if a.len() == k { Ok(()) } else { Err(CoreError::Format(format!("device hold: `{kind}` signs {k} texts"))) }
    };
    Ok(match kind {
        "request" | "status" | "withdraw" => {
            n(3)?;
            format!("{}device_hold_{kind}{}{}", a[0], a[1], a[2])
        }
        "claim" => {
            n(4)?;
            format!("{}device_hold_claim{}{}{}", a[0], a[1], a[2], a[3])
        }
        "list" => {
            n(2)?;
            format!("{}child_device_holds{}", a[0], a[1])
        }
        "answer" => {
            n(5)?;
            if a[3] != "yes" && a[3] != "no" {
                return Err(CoreError::Format("device hold: an answer is yes or no".into()));
            }
            format!("{}child_device_hold_answer{}{}{}{}", a[0], a[1], a[2], a[3], a[4])
        }
        other => return Err(CoreError::Format(format!("device hold: no signed string `{other}`"))),
    })
}

/// `readLocalList` (the store with its shelf).
fn list(cx: &Context, key: &crate::doors::LocalKey) -> Vec<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writeLocalList`: an empty list is dropped.
fn save(cx: &Context, key: &crate::doors::LocalKey, items: &[Jv]) {
    if items.is_empty() {
        let _ = cx.store.remove(key);
    } else {
        let _ = cx.store.put(key, Jv::Arr(items.to_vec()).text().as_bytes());
    }
}

fn target_id(h: &Jv) -> Option<&Jv> {
    h.get("target").and_then(|t| t.get("deviceId"))
}

/// TS `loadSentDeviceHolds`: objects with a target that names a device id.
fn sent(cx: &Context) -> Vec<Jv> {
    list(cx, &keys::AREGOLAND_DEVICE_HOLDS_SENT)
        .into_iter()
        .filter(|h| h.is_obj() && h.get("target").is_some_and(Jv::truthy) && target_id(h).is_some_and(|d| d.as_str().is_some()))
        .collect()
}

/// 4616b: `loadSentDeviceHolds` sweeps what is older than [`KEEP_MS`]
/// (a `requestedAt` that is no number counts as fresh: nothing guessed away).
fn read_sent(cx: &Context) -> Vec<Jv> {
    let all = sent(cx);
    let cutoff = cx.clock.now() as f64 - KEEP_MS;
    let kept: Vec<Jv> = all.iter().filter(|h| !matches!(h.get("requestedAt"), Some(Jv::Num(at)) if *at < cutoff)).cloned().collect();
    if kept.len() != all.len() {
        save(cx, &keys::AREGOLAND_DEVICE_HOLDS_SENT, &kept);
    }
    kept
}

/// 4616b: the waiting note goes on reading when it is another identity's
/// (this device paired or started anew — it waits for nothing of that id) or
/// older than [`KEEP_MS`] (the hold it speaks of is gone on the server).
fn sweep_waiting(cx: &Context, me: Option<&str>, now: f64) {
    let Some(entry) = list(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING).into_iter().next() else { return };
    let other = match me {
        Some(me) => !entry.truthy() || !entry.get("deviceId").is_some_and(|d| d.is_str(me)),
        None => false,
    };
    let old = matches!(entry.get("since"), Some(Jv::Num(at)) if *at < now - KEEP_MS);
    if other || old {
        save(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING, &[]);
    }
}

fn not_target(h: &Jv, id: &Jv) -> bool {
    !target_id(h).is_some_and(|d| d.strict_eq(id))
}

/// TS `loadDeviceHoldWaiting`: only the entry of this device's own id, its
/// names only as texts, `since` a number or now, `approved` only `true`.
fn waiting(cx: &Context, me: Option<&str>, now: f64) -> Option<Jv> {
    let entry = list(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING).into_iter().next()?;
    let me = me?;
    if !entry.truthy() || !entry.get("deviceId").is_some_and(|d| d.is_str(me)) {
        return None;
    }
    let names = match entry.get("guardianNames") {
        Some(Jv::Arr(a)) => a.iter().filter(|n| n.as_str().is_some()).cloned().collect(),
        _ => Vec::new(),
    };
    let since = match entry.get("since") {
        Some(Jv::Num(n)) => *n,
        _ => now,
    };
    let mut o = Jv::obj();
    o.set("deviceId", Jv::s(me));
    o.set("guardianNames", Jv::Arr(names));
    o.set("since", Jv::Num(since));
    o.set("approved", Jv::Bool(matches!(entry.get("approved"), Some(Jv::Bool(true)))));
    Some(Jv::Obj(o))
}

fn waiting_entry(me: &str, names: Vec<Jv>, since: f64, approved: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("deviceId", Jv::s(me));
    o.set("guardianNames", Jv::Arr(names));
    o.set("since", Jv::Num(since));
    o.set("approved", Jv::Bool(approved));
    Jv::Obj(o)
}

/// JavaScript's `trim()` is not needed beyond „has something": the names are
/// kept as they came, only cut to 80 UTF-16 units.
fn notice_names(plain: &str) -> Value {
    let Some(v) = Jv::parse(plain) else { return Value::Null };
    if !v.get("v").is_some_and(|x| matches!(x, Jv::Num(n) if *n == 1.0)) {
        return Value::Null;
    }
    let Some(Jv::Arr(a)) = v.get("guardian_names") else { return Value::Null };
    let names: Vec<Value> = a
        .iter()
        .filter_map(Jv::as_str)
        .filter(|s| !crate::formats::pins::js_trim(&crate::jsv::jv::lossy(s)).is_empty())
        .map(|s| Jv::Str(s[..s.len().min(MAX_NAME)].to_vec()).to_value())
        .take(MAX_NAMES)
        .collect();
    Value::Array(names)
}

/// TS `fetchChildDeviceHolds`' map over `data.holds`, as JSON text in the
/// web's member order (or null when `holds` is no list).
fn child_holds(data: &Value) -> Value {
    let Some(holds) = data.get("holds").and_then(Value::as_array) else { return Value::Null };
    let out: Vec<Jv> = holds
        .iter()
        .filter(|h| h.is_object())
        .filter(|h| h["device_id"].is_string() && h["child_id"].is_string())
        .map(|h| {
            let mut o = Jv::obj();
            o.set("deviceId", Jv::from_value(&h["device_id"]));
            o.set("childId", Jv::from_value(&h["child_id"]));
            o.set("deviceName", match h["device_name"].as_str() {
                Some(n) if !crate::formats::pins::js_trim(n).is_empty() => Jv::s(n),
                _ => Jv::Null,
            });
            o.set("requestedAt", Jv::s(h["requested_at"].as_str().unwrap_or("")));
            o.set("state", Jv::s(if h["state"] == json!("unconfirmed") { "unconfirmed" } else { "pending" }));
            Jv::Obj(o)
        })
        .collect();
    json!(Jv::Arr(out).text())
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Signed { kind, args } => json!(signed(&kind, &args)?),
        Query::Status { answer } => match answer.as_str() {
            Some(s) if STATUSES.contains(&s) => json!(s),
            _ => Value::Null,
        },
        Query::Sent => json!(Jv::Arr(read_sent(cx)).text()),
        Query::Waiting { me, now } => {
            sweep_waiting(cx, me.as_deref(), now);
            waiting(cx, me.as_deref(), now).map_or(Value::Null, |w| json!(w.text()))
        }
        Query::NoticeNames { plain } => notice_names(&plain),
        Query::Nudge { now, last } => {
            if now - last < NUDGE_MIN_GAP_MS { json!({ "wait": crate::jsv::jv::num_value(NUDGE_MIN_GAP_MS - (now - last)) }) } else { json!({ "go": true }) }
        }
        Query::ChildHolds { data } => child_holds(&data),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::RememberSent { target, at } => {
            let target = Jv::parse(&target).ok_or_else(|| CoreError::Format("device hold: `target` is no JSON".into()))?;
            let id = target.get("deviceId").cloned().unwrap_or(Jv::Null);
            let mut next: Vec<Jv> = sent(cx).into_iter().filter(|h| not_target(h, &id)).collect();
            let mut o = Jv::obj();
            o.set("target", target);
            o.set("requestedAt", Jv::Num(at));
            next.push(Jv::Obj(o));
            save(cx, &keys::AREGOLAND_DEVICE_HOLDS_SENT, &next);
            Value::Null
        }
        Action::ForgetSent { id } => {
            let all = sent(cx);
            let next: Vec<Jv> = all.iter().filter(|h| not_target(h, &Jv::s(&id))).cloned().collect();
            let changed = next.len() != all.len();
            if changed {
                save(cx, &keys::AREGOLAND_DEVICE_HOLDS_SENT, &next);
            }
            json!({ "changed": changed })
        }
        Action::ClearWaiting => {
            let changed = !list(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING).is_empty();
            if changed {
                save(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING, &[]);
            }
            json!({ "changed": changed })
        }
        Action::MarkOwnHeld { me, now } => {
            let changed = match me.as_deref() {
                Some(me) if waiting(cx, Some(me), now).is_none() => {
                    save(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING, &[waiting_entry(me, Vec::new(), now, false)]);
                    true
                }
                _ => false,
            };
            json!({ "changed": changed })
        }
        Action::AcceptNotice { me, names, status, now } => {
            let changed = status == "pending" || status == "approved";
            if changed {
                let names = names.iter().map(|n| Jv::s(n)).collect();
                save(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING, &[waiting_entry(&me, names, now, status == "approved")]);
            }
            json!({ "changed": changed })
        }
        Action::Refresh { me, status, now } => {
            let Some(w) = waiting(cx, me.as_deref(), now) else { return Ok((json!({ "declined": false, "changed": false }), false)) };
            if status == "none" {
                let changed = !list(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING).is_empty();
                if changed {
                    save(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING, &[]);
                }
                json!({ "declined": true, "changed": changed })
            } else {
                let approved = status == "approved";
                let was = matches!(w.get("approved"), Some(Jv::Bool(true)));
                if approved != was {
                    let mut o = w.spread();
                    o.set("approved", Jv::Bool(approved));
                    save(cx, &keys::AREGOLAND_DEVICE_HOLD_WAITING, &[Jv::Obj(o)]);
                }
                json!({ "declined": false, "changed": approved != was })
            }
        }
    };
    Ok((answer, false))
}
