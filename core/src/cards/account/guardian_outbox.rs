//! The guardian's hold-and-pull outbox (card 2.5.8, 483h; 3642o guardian
//! side part 2a, 3900q), moved into the core from
//! `src/app/lib/guardian-delivery-outbox.ts`: the held packages
//! `aregoland_pending_guardian_deliveries` — one per child device and key, a
//! newer state replacing the older, superseded by time, cleared for a child,
//! refused for good (3356b) —; the questions the family tab asks (waiting
//! after the grace, refused, held); the package as it goes out
//! (`delivery_at`); the pull resend's gap and the timed rounds without an
//! answer (run memory); the child's signed receipt and signed refusal — the
//! strings, the sender's checks with its one-minute brake, and the guardian's
//! checks of both with what they leave held.
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! inbox listener and the backoff driver hold and pull from the start.
//!
//! What stays on the web: the relay and the own line (sending), the stale
//! check over the approval strings (part 2d's), re-signing and re-sealing,
//! the flush's order around them, the diagnosis words (part 2d), the
//! notices; and what other parts answer — one of my guardians, a claimed
//! guardian device, the server's confirmation.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::doors::keys;
use crate::formats::account::{key_self_certifies, public_from_jwk, verify_any_identity_signature};
use crate::js::{js_string, parse_iso};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The family tab counts a package as waiting only after this (1979c).
pub const WAIT_GRACE_MS: f64 = 15_000.0;
pub const PULL_RESEND_FIRST_GAP_MS: f64 = 60_000.0;
pub const PULL_RESEND_MAX_GAP_MS: f64 = 15.0 * 60_000.0;
/// Timed rounds a child may stay silent before the timer stops waking it.
const TIMED_ROUNDS_WITHOUT_ANSWER: u32 = 6;
const PULL_RESENDS_CAP: usize = 256;
const REFUSAL_REPEAT_MS: i64 = 60_000;
const ACK_ACTION: &str = "guardian_delivery_ack";
const REFUSAL_ACTION: &str = "guardian_delivery_refused";
pub const REFUSAL_REASONS: [&str; 3] = ["unsigned", "not_my_guardian", "unreadable"];
/// The kinds whose packages carry a guardian signature (`deliverySignedData`).
const SIGNED_KINDS: [&str; 5] = ["child_contact_approved", "child_group_create_approved", "child_group_join_approved", "child_space_join_approved", "child_settings_update"];
const RETIRED_KINDS: [&str; 2] = ["child_calendar_sub_approved", "child_calendar_sub_revoked"];

/// This run's memory: the pull resends, the timed rounds, the refusals sent.
#[derive(Debug, Default)]
pub struct Outbox {
    pull: Vec<(String, (u32, i64))>,
    rounds: HashMap<String, u32>,
    refusals: HashMap<String, i64>,
}

#[derive(Debug, Clone)]
pub enum Query {
    Items,
    Waiting { devices: Vec<String>, prefix: String, keys_only: bool, now: Option<f64> },
    /// TS `heldPackageIsSigned`.
    PackageSigned { message: Value },
    Refused { devices: Vec<String>, prefix: String },
    Held { devices: Vec<String>, prefix: String },
    Has,
    Count { key: String },
    Stamped { child: String, key: String },
    Gap { n: f64 },
    AckData { child: String, key: String, timestamp: String, delivery_at: String },
    RefusalData { child: String, key: String, timestamp: String, delivery_at: String, reason: String },
    DeliveryAt { value: Option<Value> },
    Retired { kind: String },
    NeedsSignature { message: Value },
    Resealed { key: String },
    /// 4456an — the pure rules the web kept: a package's pot id (`""` for an entry that is none).
    PotId { item: Value },
    /// A pot id `child/key/createdAt` read back, or `null`.
    PotParse { id: String },
    /// The held packages that travel to the own devices, as JSON text.
    Travelling,
    /// The pot's stamp of an entry: the later of built and refused, ISO, or `""`.
    UpdatedAt { item: Value },
    /// TS `isTrying`: a refused package waits for a person.
    Trying { item: Value },
    /// TS `withVia`: a package another device of mine signed goes out with `via`.
    Via { message: String, me: String },
    /// TS `stampDelivery`: the queue's stamped form, else `delivery_at` from the build time.
    Stamp { item: String },
    /// TS `deliverySignedData`: what the guardian signed for this kind, or `null`.
    Signed { child: String, message: String },
    /// The delivery key formats both sides compute (`settingDeliveryKey` …).
    Key { kind: String, id: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    Enqueue { child: String, key: String, message: Jv },
    Remove { child: String, key: String, created_at: Option<f64> },
    Supersede { child: String, key: String, at: String },
    Clear { child: String },
    MarkRefused { child: String, key: String, created_at: f64 },
    Replace { child: String, key: String, created_at: f64, message: Jv },
    Answered { child: String },
    FlushPlan { child: Option<String> },
    TakePull { child: String, key: String, created_at: Value },
    ResetPull,
    Ack { message: Value },
    Refusal { message: Value },
    MayRefuse { guardian_id: Option<Value>, key: String, delivery_at: Option<Value>, reason: String, my_guardian: bool, claimed: bool, confirmed: bool, proof: Option<Value> },
    RefusalSent { once: String },
    /// 4351b: a package a sister device of the guardian holds (pot
    /// `guardian_delivery_pending`). The same package (child, key, createdAt)
    /// takes the sister's refusal mark; a newer one of the same child and key
    /// replaces it; an older one is not taken. Answers `{taken, stored?, text?}`.
    Adopt { entry: Jv },
    /// 4351b: a sister device ended exactly this package (acked, dropped, cleared).
    Forget { child: String, key: String, created_at: f64 },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian outbox question")?;
        let out = match q.as_str() {
            "items" => Query::Items,
            "waiting" => Query::Waiting { devices: m.strings("devices")?, prefix: m.string("prefix")?, keys_only: m.bool("keysOnly")?, now: m.opt_number("now")? },
            "packageSigned" => Query::PackageSigned { message: m.required("message")? },
            "refused" => Query::Refused { devices: m.strings("devices")?, prefix: m.string("prefix")? },
            "held" => Query::Held { devices: m.strings("devices")?, prefix: m.string("prefix")? },
            "has" => Query::Has,
            "count" => Query::Count { key: m.string("key")? },
            "stamped" => Query::Stamped { child: m.string("child")?, key: m.string("key")? },
            "gap" => Query::Gap { n: m.number("n")? },
            "ackData" => Query::AckData { child: m.string("child")?, key: m.string("key")?, timestamp: m.string("timestamp")?, delivery_at: m.string("deliveryAt")? },
            "refusalData" => Query::RefusalData { child: m.string("child")?, key: m.string("key")?, timestamp: m.string("timestamp")?, delivery_at: m.string("deliveryAt")?, reason: m.string("reason")? },
            "deliveryAt" => Query::DeliveryAt { value: m.opt_value("value")? },
            "retired" => Query::Retired { kind: m.string("kind")? },
            "needsSignature" => Query::NeedsSignature { message: m.required("message")? },
            "resealed" => Query::Resealed { key: m.string("key")? },
            "potId" => Query::PotId { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "potParse" => Query::PotParse { id: m.string("id")? },
            "travelling" => Query::Travelling,
            "updatedAt" => Query::UpdatedAt { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "trying" => Query::Trying { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            // As JSON text: an object's members keep their order (serde's map does not).
            "via" => Query::Via { message: m.string("message")?, me: m.string("me")? },
            "stamp" => Query::Stamp { item: m.string("item")? },
            "signed" => Query::Signed { child: m.string("child")?, message: m.string("message")? },
            "key" => Query::Key { kind: m.string("kind")?, id: m.string("id")? },
            other => return Err(format!("guardian outbox question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn jv(m: &mut Members, k: &str) -> Result<Jv, String> {
    Jv::parse(&m.string(k)?).ok_or_else(|| format!("guardian outbox: `{k}` is no JSON text"))
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian outbox action")?;
        let out = match op.as_str() {
            "enqueue" => Action::Enqueue { child: m.string("child")?, key: m.string("key")?, message: jv(&mut m, "message")? },
            "remove" => Action::Remove { child: m.string("child")?, key: m.string("key")?, created_at: m.opt_number("createdAt")? },
            "supersede" => Action::Supersede { child: m.string("child")?, key: m.string("key")?, at: m.string("at")? },
            "clear" => Action::Clear { child: m.string("child")? },
            "markRefused" => Action::MarkRefused { child: m.string("child")?, key: m.string("key")?, created_at: m.number("createdAt")? },
            "replace" => Action::Replace { child: m.string("child")?, key: m.string("key")?, created_at: m.number("createdAt")?, message: jv(&mut m, "message")? },
            "answered" => Action::Answered { child: m.string("child")? },
            "flushPlan" => Action::FlushPlan { child: m.opt_string("child")? },
            "takePull" => Action::TakePull { child: m.string("child")?, key: m.string("key")?, created_at: m.required("createdAt")? },
            "resetPull" => Action::ResetPull,
            "ack" => Action::Ack { message: m.required("message")? },
            "refusal" => Action::Refusal { message: m.required("message")? },
            "mayRefuse" => Action::MayRefuse {
                guardian_id: m.opt_value("guardianId")?,
                key: m.string("key")?,
                delivery_at: m.opt_value("deliveryAt")?,
                reason: m.string("reason")?,
                my_guardian: m.bool("myGuardian")?,
                claimed: m.bool("claimed")?,
                confirmed: m.bool("confirmed")?,
                proof: m.opt_value("proof")?,
            },
            "refusalSent" => Action::RefusalSent { once: m.string("once")? },
            "adopt" => Action::Adopt { entry: jv(&mut m, "entry")? },
            "forget" => Action::Forget { child: m.string("child")?, key: m.string("key")?, created_at: m.number("createdAt")? },
            other => return Err(format!("guardian outbox action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the stored list ─────────────────────────────────────────────────────────

fn text(e: &Jv, k: &str) -> Option<String> {
    e.get(k).and_then(Jv::as_str).map(lossy)
}

fn is(e: &Jv, k: &str, s: &str) -> bool {
    e.get(k).is_some_and(|v| v.is_str(s))
}

/// TS `loadGuardianDeliveries` (`readLocalList` filtered).
pub(crate) fn load(cx: &Context) -> Vec<Jv> {
    let Some(raw) = cx.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).ok().flatten().and_then(|b| String::from_utf8(b).ok()).filter(|r| !r.is_empty()) else { return Vec::new() };
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a
            .into_iter()
            .filter(|i| i.truthy() && matches!(i.get("childId"), Some(Jv::Str(_))) && matches!(i.get("key"), Some(Jv::Str(_))) && i.get("message").is_some_and(Jv::truthy))
            .collect(),
        _ => Vec::new(),
    }
}

/// TS `save` (`placeLocalList`: an empty list drops the key). The web asks its
/// shelf for `text` when `stored` is false (`placeLocal`).
fn save(cx: &Context, list: &[Jv], notices: &mut u32) -> Value {
    *notices += 1;
    if list.is_empty() {
        let _ = cx.store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES);
        return json!({ "stored": true, "text": Value::Null });
    }
    let t = Jv::Arr(list.to_vec()).text();
    let stored = cx.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, t.as_bytes()).is_ok();
    json!({ "stored": stored, "text": t })
}

fn trying(i: &Jv) -> bool {
    !i.get("refusedAt").is_some_and(Jv::truthy)
}

fn created(i: &Jv) -> f64 {
    match i.get("createdAt") {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

fn mine(i: &Jv, child: &str, key: &str) -> bool {
    is(i, "childId", child) && is(i, "key", key)
}

fn starts(i: &Jv, prefix: &str) -> bool {
    text(i, "key").is_some_and(|k| k.starts_with(prefix))
}

fn count(list: &[Jv], key: &str) -> usize {
    let mut d: Vec<String> = Vec::new();
    for i in list.iter().filter(|i| is(i, "key", key)) {
        let c = text(i, "childId").unwrap_or_default();
        if !d.contains(&c) {
            d.push(c);
        }
    }
    d.len()
}

fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    v.dedup();
    v
}

/// `{...message, delivery_at: String(createdAt)}`.
fn stamped(i: &Jv) -> Jv {
    let mut o = i.get("message").map(Jv::spread).unwrap_or_default();
    o.set("delivery_at", Jv::s(&js_string(&i.get("createdAt").map_or(Value::Null, Jv::to_value))));
    Jv::Obj(o)
}

/// TS `DELIVERY_AT_RE`: `^\d{1,16}$` of a string, else "".
fn delivery_at(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) if (1..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) => s.clone(),
        _ => String::new(),
    }
}

fn ack_data(child: &str, key: &str, ts: &str, at: &str) -> String {
    if at.is_empty() { format!("{child}{ACK_ACTION}{key}{ts}") } else { format!("{child}{ACK_ACTION}{key}{ts}|{at}") }
}

fn refusal_data(child: &str, key: &str, ts: &str, at: &str, reason: &str) -> String {
    format!("{child}{REFUSAL_ACTION}{key}{ts}|{at}|{reason}")
}

/// TS `heldPackageIsSigned`.
fn package_signed(message: &Jv) -> bool {
    let has = |k: &str| matches!(message.get(k), Some(Jv::Str(s)) if !s.is_empty());
    has("signature") && has("timestamp") && (has("parent_id") || has("guardian_id"))
}

fn resealed(key: &str) -> bool {
    key.starts_with("setting:") || key.starts_with("childprofile:")
}

/// The sender's key: an object that self-certifies the claimed child id.
fn checks(child: &str, jwk: Option<&Value>, signature: &str, data: &str) -> Result<(), &'static str> {
    let key = jwk.filter(|j| j.is_object()).and_then(public_from_jwk);
    match key {
        Some(k) if key_self_certifies(child, &k) => {
            if verify_any_identity_signature(&k, signature, data) { Ok(()) } else { Err("bad_signature") }
        }
        _ => Err("foreign_key"),
    }
}

fn str_of(m: &Value, k: &str) -> Option<String> {
    m.get(k).and_then(Value::as_str).map(str::to_string)
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    let list = load(cx);
    let now = cx.clock.now() as f64;
    Ok(match q {
        Query::Items => json!(Jv::Arr(list).text()),
        Query::PotId { item } => json!(pot_id_of(&Jv::from_value(&item))),
        // As text: the web's object holds its members in this order.
        Query::PotParse { id } => pot_parse(&id).map_or(Value::Null, |(child, key, at)| {
            let mut o = Jv::obj();
            o.set("child", Jv::s(&child));
            o.set("key", Jv::s(&key));
            o.set("createdAt", Jv::Num(at));
            json!(Jv::Obj(o).text())
        }),
        Query::Travelling => json!(Jv::Arr(list.into_iter().filter(|i| matches!(i.get("createdAt"), Some(Jv::Num(n)) if n.is_finite())).collect()).text()),
        Query::UpdatedAt { item } => {
            let i = Jv::from_value(&item);
            let n = |k: &str| { let v = super::parent_inbox::js_number(i.get(k)); if v.is_nan() { 0.0 } else { v } };
            let at = n("createdAt").max(n("refusedAt"));
            json!(if at > 0.0 && at <= 8.64e15 { crate::transport::sync::json::iso(at.trunc() as i64) } else { String::new() })
        }
        Query::Trying { item } => json!(!Jv::from_value(&item).get("refusedAt").is_some_and(Jv::truthy)),
        Query::Via { message, me } => {
            let m = Jv::parse(&message).ok_or_else(|| CoreError::Format("guardian outbox: the message is no JSON".into()))?;
            let text_of = |k: &str| m.get(k).and_then(Jv::as_str).map(lossy).unwrap_or_default();
            let signer = ["parent_id", "guardian_id", "from"].iter().map(|k| text_of(k)).find(|s| !s.is_empty()).unwrap_or_default();
            if me.is_empty() || signer.is_empty() || signer == me {
                json!(m.text())
            } else {
                let mut o = m.spread();
                o.set("via", Jv::s(&me));
                json!(Jv::Obj(o).text())
            }
        }
        Query::Stamp { item } => {
            let i = Jv::parse(&item).ok_or_else(|| CoreError::Format("guardian outbox: the package is no JSON".into()))?;
            let s = |k: &str| js_string(&i.get(k).map_or(Value::Null, Jv::to_value));
            let (child, key) = (if i.get("childId").is_some() { s("childId") } else { "undefined".into() }, if i.get("key").is_some() { s("key") } else { "undefined".into() });
            match list.iter().find(|h| mine(h, &child, &key)) {
                Some(h) => json!(stamped(h).text()),
                None => {
                    let mut o = i.get("message").map(Jv::spread).unwrap_or_default();
                    o.set("delivery_at", Jv::s(&match i.get("createdAt") { None => "undefined".into(), Some(v) => js_string(&v.to_value()) }));
                    json!(Jv::Obj(o).text())
                }
            }
        }
        Query::Signed { child, message } => {
            let m = Jv::parse(&message).ok_or_else(|| CoreError::Format("guardian outbox: the message is no JSON".into()))?;
            signed_data(cx, &child, &m)?.map_or(Value::Null, |t| json!(t))
        }
        Query::Key { kind, id } => {
            let tag = match kind.as_str() {
                "setting" => "setting",
                "contact" => "contact",
                "spaceJoin" => "spacejoin",
                "groupJoin" => "groupjoin",
                "calendarInvite" => "calinvite",
                "groupCreate" => "groupcreate",
                "childProfile" => "childprofile",
                "childProfileReport" => "childprofilereport",
                other => return Err(CoreError::Format(format!("guardian outbox: no delivery key `{other}`"))),
            };
            json!(format!("{tag}:{id}"))
        }
        Query::PackageSigned { message } => json!(package_signed(&Jv::from_value(&message))),
        Query::Waiting { devices, prefix, keys_only, now: at } => {
            let now = at.unwrap_or(now);
            let mut found: Vec<String> = Vec::new();
            let mut next: Option<f64> = None;
            for i in list.iter().filter(|i| text(i, "childId").is_some_and(|c| devices.contains(&c)) && starts(i, &prefix) && trying(i)) {
                let age = now - created(i);
                if age >= WAIT_GRACE_MS {
                    found.push(text(i, if keys_only { "key" } else { "childId" }).unwrap_or_default());
                } else {
                    let rest = WAIT_GRACE_MS - age;
                    next = Some(next.map_or(rest, |n| n.min(rest)));
                }
            }
            if keys_only { json!(sorted(found)) } else { json!({ "devices": sorted(found), "nextChangeInMs": next.map(crate::jsv::jv::num_value) }) }
        }
        Query::Refused { devices, prefix } => json!(sorted(list.iter().filter(|i| text(i, "childId").is_some_and(|c| devices.contains(&c)) && starts(i, &prefix) && !trying(i)).filter_map(|i| text(i, "key")).collect())),
        Query::Held { devices, prefix } => json!(sorted(list.iter().filter(|i| text(i, "childId").is_some_and(|c| devices.contains(&c)) && starts(i, &prefix)).filter_map(|i| text(i, "key")).collect())),
        Query::Has => json!(list.iter().any(trying)),
        Query::Count { key } => json!(count(&list, &key)),
        Query::Stamped { child, key } => list.iter().find(|i| mine(i, &child, &key)).map_or(Value::Null, |i| json!({ "message": stamped(i).text(), "createdAt": i.get("createdAt").map_or(Value::Null, Jv::to_value) })),
        // 60 s, doubling, at most 15 min.
        Query::Gap { n } => json!(crate::jsv::jv::num_value((PULL_RESEND_FIRST_GAP_MS * 2f64.powf((n - 1.0).max(0.0))).min(PULL_RESEND_MAX_GAP_MS))),
        Query::AckData { child, key, timestamp, delivery_at } => json!(ack_data(&child, &key, &timestamp, &delivery_at)),
        Query::RefusalData { child, key, timestamp, delivery_at, reason } => json!(refusal_data(&child, &key, &timestamp, &delivery_at, &reason)),
        Query::DeliveryAt { value } => json!(delivery_at(value.as_ref())),
        Query::Retired { kind } => json!(RETIRED_KINDS.contains(&kind.as_str())),
        // A signed kind held without its signature (`unsigned_held`).
        Query::NeedsSignature { message } => {
            let m = Jv::from_value(&message);
            let kind = text(&m, "type").unwrap_or_default();
            json!(kind != "child_settings_update" && SIGNED_KINDS.contains(&kind.as_str()) && !package_signed(&m))
        }
        Query::Resealed { key } => json!(resealed(&key)),
    })
}

pub fn act(ob: &mut Outbox, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let now = cx.clock.now();
    let mut notices = 0u32;
    let answer: Value = match a {
        Action::Enqueue { child, key, message } => {
            if child.is_empty() || key.is_empty() {
                Value::Null
            } else {
                let mut list: Vec<Jv> = load(cx).into_iter().filter(|i| !mine(i, &child, &key)).collect();
                let mut e = Jv::obj();
                e.set("childId", Jv::s(&child));
                e.set("key", Jv::s(&key));
                e.set("message", message);
                e.set("createdAt", Jv::Num(now as f64));
                list.push(Jv::Obj(e));
                ob.rounds.remove(&child);
                let mut placed = save(cx, &list, &mut notices);
                placed["count"] = json!(count(&list, &key));
                placed
            }
        }
        Action::Remove { child, key, created_at } => {
            let list = load(cx);
            let n = list.len();
            let next: Vec<Jv> = list.into_iter().filter(|i| !(mine(i, &child, &key) && created_at.is_none_or(|c| matches!(i.get("createdAt"), Some(Jv::Num(x)) if *x == c)))).collect();
            if next.len() != n { save(cx, &next, &mut notices) } else { Value::Null }
        }
        Action::Supersede { child, key, at } => {
            let at = parse_iso(&at);
            match at {
                Some(at) if !child.is_empty() && !key.is_empty() => {
                    let list = load(cx);
                    let n = list.len();
                    let mut gone: Vec<String> = Vec::new();
                    let next: Vec<Jv> = list
                        .into_iter()
                        .filter(|i| {
                            if !mine(i, &child, &key) {
                                return true;
                            }
                            let held = i.get("message").and_then(|m| m.get("timestamp")).and_then(Jv::as_str).and_then(|s| parse_iso(&lossy(s)));
                            if held.is_some_and(|h| h <= at) {
                                gone.push(i.get("message").map(Jv::text).unwrap_or_default());
                                return false;
                            }
                            true
                        })
                        .collect();
                    if next.len() == n {
                        json!({ "dropped": false })
                    } else {
                        let placed = save(cx, &next, &mut notices);
                        json!({ "dropped": placed["stored"], "gone": gone })
                    }
                }
                _ => json!({ "dropped": false }),
            }
        }
        Action::Clear { child } => {
            if child.is_empty() {
                json!({ "gone": [] })
            } else {
                let list = load(cx);
                let gone: Vec<String> = list.iter().filter(|i| is(i, "childId", &child)).map(|i| i.get("message").map(Jv::text).unwrap_or_default()).collect();
                if !gone.is_empty() {
                    let next: Vec<Jv> = list.into_iter().filter(|i| !is(i, "childId", &child)).collect();
                    save(cx, &next, &mut notices);
                }
                json!({ "gone": gone })
            }
        }
        Action::MarkRefused { child, key, created_at } => json!(mark_refused(cx, &child, &key, created_at, now, &mut notices)),
        Action::Replace { child, key, created_at, message } => {
            let mut list = load(cx);
            match list.iter().position(|i| mine(i, &child, &key) && matches!(i.get("createdAt"), Some(Jv::Num(x)) if *x == created_at)) {
                None => Value::Null,
                Some(at) => {
                    let mut e = Jv::obj();
                    e.set("childId", Jv::s(&child));
                    e.set("key", Jv::s(&key));
                    e.set("message", message);
                    e.set("createdAt", Jv::Num(now as f64));
                    let fresh = Jv::Obj(e);
                    list[at] = fresh.clone();
                    save(cx, &list, &mut notices);
                    json!({ "stamped": stamped(&fresh).text(), "count": count(&list, &key) })
                }
            }
        }
        Action::Answered { child } => {
            ob.rounds.remove(&child);
            Value::Null
        }
        // TS `flushGuardianDeliveries`' pending list and its timed rounds.
        Action::FlushPlan { child } => {
            if let Some(c) = &child {
                ob.rounds.remove(c);
            }
            let list = load(cx);
            let pending: Vec<Jv> = list
                .into_iter()
                .filter(|i| trying(i))
                .filter(|i| match &child {
                    Some(c) => is(i, "childId", c),
                    None => ob.rounds.get(&text(i, "childId").unwrap_or_default()).copied().unwrap_or(0) < TIMED_ROUNDS_WITHOUT_ANSWER,
                })
                .collect();
            let mut paused: Vec<String> = Vec::new();
            if child.is_none() {
                let mut seen: Vec<String> = Vec::new();
                for i in &pending {
                    let c = text(i, "childId").unwrap_or_default();
                    if seen.contains(&c) {
                        continue;
                    }
                    seen.push(c.clone());
                    let r = ob.rounds.get(&c).copied().unwrap_or(0) + 1;
                    ob.rounds.insert(c.clone(), r);
                    if r == TIMED_ROUNDS_WITHOUT_ANSWER {
                        paused.push(c);
                    }
                }
            }
            json!({ "pending": Jv::Arr(pending).text(), "paused": paused })
        }
        Action::TakePull { child, key, created_at } => {
            let id = format!("{child}|{key}|{}", js_string(&created_at));
            let last = ob.pull.iter().position(|(k, _)| *k == id);
            let gap = |n: u32| (PULL_RESEND_FIRST_GAP_MS * 2f64.powf((n as f64 - 1.0).max(0.0))).min(PULL_RESEND_MAX_GAP_MS);
            if let Some(p) = last {
                let (n, at) = ob.pull[p].1;
                if ((now - at) as f64) < gap(n) {
                    return Ok((json!({ "answer": false, "notices": 0 }), false));
                }
                ob.pull[p].1 = (n + 1, now);
            } else {
                ob.pull.push((id, (1, now)));
                if ob.pull.len() > PULL_RESENDS_CAP {
                    ob.pull.remove(0);
                }
            }
            json!(true)
        }
        Action::ResetPull => {
            ob.pull.clear();
            Value::Null
        }
        Action::Ack { message } => ack(ob, cx, &message, &mut notices),
        Action::Refusal { message } => refusal(cx, &message, now, &mut notices),
        Action::MayRefuse { guardian_id, key, delivery_at: at, reason, my_guardian, claimed, confirmed, proof } => {
            let guardian = guardian_id.as_ref().and_then(Value::as_str).unwrap_or("").to_string();
            let at = delivery_at(at.as_ref());
            let allowed = !guardian.is_empty() && !key.is_empty() && !at.is_empty() && REFUSAL_REASONS.contains(&reason.as_str()) && if reason != "not_my_guardian" {
                my_guardian || claimed
            } else {
                // Not one of mine: only with the sender's own proof, and only when confirmed.
                confirmed && proof.as_ref().is_some_and(|p| {
                    let sig = p.get("signature").and_then(Value::as_str).unwrap_or("");
                    let data = p.get("signedData").and_then(Value::as_str).unwrap_or("");
                    !sig.is_empty() && checks(&guardian, p.get("jwk"), sig, data).is_ok()
                })
            };
            let once = format!("{guardian}|{key}|{at}|{reason}");
            let braked = ob.refusals.get(&once).is_some_and(|t| now - t < REFUSAL_REPEAT_MS);
            if allowed && !braked { json!({ "once": once, "deliveryAt": at }) } else { Value::Null }
        }
        Action::RefusalSent { once } => {
            ob.refusals.insert(once, now);
            Value::Null
        }
        Action::Adopt { entry } => adopt(ob, cx, &entry, &mut notices),
        Action::Forget { child, key, created_at } => {
            let list = load(cx);
            let n = list.len();
            let next: Vec<Jv> = list.into_iter().filter(|i| !(mine(i, &child, &key) && matches!(i.get("createdAt"), Some(Jv::Num(x)) if *x == created_at))).collect();
            if next.len() == n {
                json!({ "taken": false })
            } else {
                let mut placed = save(cx, &next, &mut notices);
                placed["taken"] = json!(true);
                placed
            }
        }
    };
    Ok((json!({ "answer": answer, "notices": notices }), notices > 0))
}

/// 4351b: take a sister device's package. Only the members a held package has
/// travel (`childId`, `key`, `message`, `createdAt`, `refusedAt`).
fn adopt(ob: &mut Outbox, cx: &Context, entry: &Jv, notices: &mut u32) -> Value {
    let not_taken = || json!({ "taken": false });
    let (Some(child), Some(key)) = (text(entry, "childId").filter(|c| !c.is_empty()), text(entry, "key").filter(|k| !k.is_empty())) else { return not_taken() };
    let Some(message) = entry.get("message").filter(|m| m.is_obj()) else { return not_taken() };
    let Some(Jv::Num(at)) = entry.get("createdAt").filter(|a| matches!(a, Jv::Num(n) if n.is_finite() && *n > 0.0)) else { return not_taken() };
    let at = *at;
    let refused = match entry.get("refusedAt") {
        Some(Jv::Num(r)) if r.is_finite() && *r > 0.0 => Some(*r),
        _ => None,
    };
    let mut copy = Jv::obj();
    copy.set("childId", Jv::s(&child));
    copy.set("key", Jv::s(&key));
    copy.set("message", message.clone());
    copy.set("createdAt", Jv::Num(at));
    if let Some(r) = refused {
        copy.set("refusedAt", Jv::Num(r));
    }
    let mut list = load(cx);
    match list.iter().position(|i| mine(i, &child, &key)) {
        Some(n) if created(&list[n]) == at => {
            // The same package: only a refusal the sister learned is added.
            if refused.is_none() || !trying(&list[n]) {
                return not_taken();
            }
            list[n] = Jv::Obj(copy);
        }
        Some(n) => {
            if at <= created(&list[n]) {
                return not_taken();
            }
            list[n] = Jv::Obj(copy);
            ob.rounds.remove(&child);
        }
        None => {
            list.push(Jv::Obj(copy));
            ob.rounds.remove(&child);
        }
    }
    let mut placed = save(cx, &list, notices);
    placed["taken"] = json!(true);
    placed
}

fn mark_refused(cx: &Context, child: &str, key: &str, created_at: f64, now: i64, notices: &mut u32) -> bool {
    let list = load(cx);
    let mut marked = false;
    let next: Vec<Jv> = list
        .into_iter()
        .map(|i| {
            if !mine(&i, child, key) || !matches!(i.get("createdAt"), Some(Jv::Num(x)) if *x == created_at) || !trying(&i) {
                return i;
            }
            marked = true;
            let mut o = i.spread();
            o.set("refusedAt", Jv::Num(now as f64));
            Jv::Obj(o)
        })
        .collect();
    if marked {
        save(cx, &next, notices);
    }
    marked
}

/// TS `handleGuardianDeliveryAck`: `{outcome, kind}` (`kind` = the held
/// package's message, for the diagnosis word on the web).
fn ack(ob: &mut Outbox, cx: &Context, m: &Value, notices: &mut u32) -> Value {
    let at = delivery_at(m.get("delivery_at"));
    let (Some(child), Some(key)) = (str_of(m, "child_id"), str_of(m, "key")) else { return json!({ "outcome": "ignored" }) };
    let list = load(cx);
    let held = list.iter().find(|i| mine(i, &child, &key)).cloned();
    let kind = held.as_ref().and_then(|h| h.get("message")).map_or(Value::Null, |x| json!(x.text()));
    let out = |o: &str| json!({ "outcome": o, "kind": kind, "count": count(&list, &key) });
    let jwk = m.get("child_public_key_jwk").filter(|j| j.is_object());
    let (Some(signature), Some(ts)) = (str_of(m, "signature"), str_of(m, "timestamp")) else { return out("ack_unsigned") };
    if jwk.is_none() {
        return out("ack_unsigned");
    }
    let Some(held) = held else { return out("ack_unknown") };
    if let Err(e) = checks(&child, jwk, &signature, &ack_data(&child, &key, &ts, &at)) {
        return out(if e == "foreign_key" { "ack_foreign_key" } else { "ack_bad_signature" });
    }
    let created_at = held.get("createdAt").map_or(Value::Null, Jv::to_value);
    if !at.is_empty() {
        if at != js_string(&created_at) {
            return out("ack_other_package");
        }
    } else if let Some(t) = parse_iso(&ts) {
        if (t as f64) < created(&held) && matches!(held.get("createdAt"), Some(Jv::Num(_))) {
            return out("ack_replay");
        }
    }
    let answer = out("acked");
    ob.rounds.remove(&child);
    let next: Vec<Jv> = list.into_iter().filter(|i| !mine(i, &child, &key)).collect();
    save(cx, &next, notices);
    answer
}

/// TS `handleGuardianDeliveryRefusal`: `{outcome, marked, kind}`.
fn refusal(cx: &Context, m: &Value, now: i64, notices: &mut u32) -> Value {
    let (Some(child), Some(key)) = (str_of(m, "child_id"), str_of(m, "key")) else { return json!({ "outcome": "ignored", "marked": false }) };
    let at = delivery_at(m.get("delivery_at"));
    let list = load(cx);
    let held = list.iter().find(|i| mine(i, &child, &key)).cloned();
    let kind = held.as_ref().and_then(|h| h.get("message")).map_or(Value::Null, |x| json!(x.text()));
    let out = |o: String, marked: bool| json!({ "outcome": o, "marked": marked, "kind": kind, "count": count(&list, &key) });
    let reason = str_of(m, "reason").filter(|r| REFUSAL_REASONS.contains(&r.as_str()));
    let jwk = m.get("child_public_key_jwk").filter(|j| j.is_object());
    let (Some(reason), Some(_), Some(signature), Some(ts)) = (reason, jwk, str_of(m, "signature"), str_of(m, "timestamp")) else { return out("refusal_malformed".into(), false) };
    if at.is_empty() {
        return out("refusal_malformed".into(), false);
    }
    let Some(held) = held else { return out("refusal_unknown".into(), false) };
    let created_at = held.get("createdAt").map_or(Value::Null, Jv::to_value);
    if at != js_string(&created_at) {
        return out("refusal_other_package".into(), false);
    }
    if let Err(e) = checks(&child, jwk, &signature, &refusal_data(&child, &key, &ts, &at, &reason)) {
        return out(if e == "foreign_key" { "refusal_foreign_key".into() } else { "refusal_bad_signature".into() }, false);
    }
    let message = held.get("message").cloned().unwrap_or(Jv::Null);
    if (reason == "unsigned" && package_signed(&message)) || (reason == "unreadable" && !resealed(&key)) {
        return out(format!("refusal_contradicted · {reason}"), false);
    }
    let created = match held.get("createdAt") {
        Some(Jv::Num(n)) => *n,
        _ => return out(format!("refused · {reason}"), false),
    };
    let marked = mark_refused(cx, &child, &key, created, now, notices);
    out(format!("refused · {reason}"), marked)
}

// ── 4456an: the pure rules the web kept ─────────────────────────────────────

/// TS `guardianDeliveryPotId` behind the pot's `idOf`: `child/key/createdAt`
/// for a held package (text child and key, a finite number stamp), else `""`.
fn pot_id_of(i: &Jv) -> String {
    let (Some(Jv::Str(c)), Some(Jv::Str(k)), Some(Jv::Num(at))) = (i.get("childId"), i.get("key"), i.get("createdAt")) else { return String::new() };
    if !at.is_finite() {
        return String::new();
    }
    format!("{}/{}/{}", lossy(c), lossy(k), js_string(&crate::jsv::jv::num_value(*at)))
}

/// `/^([^/]*)\/(.*)\/(\d+)$/`: the child up to the first slash, the key up
/// to the last, the stamp's digits after it.
fn pot_parse(id: &str) -> Option<(String, String, f64)> {
    let first = id.find('/')?;
    let last = id.rfind('/')?;
    if first == last {
        return None;
    }
    let at = &id[last + 1..];
    if at.is_empty() || !at.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((id[..first].to_string(), id[first + 1..last].to_string(), at.parse::<f64>().ok()?))
}

/// TS `deliverySignedData`: the string the guardian signed for each kind of
/// package, built where the receiver builds it (card 2's `guardianNotes` and
/// `guardianAdmission`); `None` for a kind that carries no signature.
fn signed_data(cx: &Context, child: &str, msg: &Jv) -> Result<Option<String>, CoreError> {
    let s = |k: &str| msg.get(k).and_then(Jv::as_str).map(lossy).unwrap_or_default();
    let notes = |kind: &str, rest: &[&str]| -> Result<Option<String>, CoreError> {
        let mut args = vec![child.to_string()];
        args.extend(rest.iter().map(|k| s(k)));
        let v = super::guardian_notes::query(cx, super::guardian_notes::Query::Signed { kind: kind.to_string(), args })?;
        Ok(v.as_str().map(String::from))
    };
    match s("type").as_str() {
        "child_contact_approved" => notes("contactApproval", &["contact_device_id", "timestamp", "display_name_encrypted"]),
        "child_group_create_approved" => notes("groupCreateApproval", &["request_id", "content_digest", "timestamp"]),
        "child_calendar_invite_approved" => notes("calendarInviteApproval", &["event_id", "invite_digest", "timestamp"]),
        "child_group_join_approved" => notes("groupJoinApproval", &["group_id", "roster_digest", "timestamp"]),
        "child_space_join_approved" => notes("spaceJoinApproval", &["space_id", "gruender_id", "timestamp", "sealed", "space_name_encrypted"]),
        "child_settings_update" => {
            let fsk = super::guardian_admission::fsk_field(msg.get("fsk_level").map(Jv::to_value).as_ref());
            Ok(Some(super::guardian_admission::setting_signed_data(child, &s("kategorie"), &s("timestamp"), &fsk, &s("payload_encrypted"))))
        }
        _ => Ok(None),
    }
}
