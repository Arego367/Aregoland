//! The contact sender outbox (card 4 4.36, 371c/1377f/1874)
//! `aregoland_contact_outbox` and the pairing's record rules, moved into the
//! core from `src/app/lib/contact-outbox.ts` and `src/app/lib/contact-pairing.ts`
//! (3882b).
//!
//! A contact frame (a pairing leg, a contact request, a recommendation) that
//! did not reach its target live is kept as a JOB — kind, target and what is
//! needed to sign and send it again, never the signed frame (its owner
//! signature holds five minutes). One job per kind, target and asking
//! identity (absent = the page; a profile asks as itself, 3301 H4d).
//!
//! **Seven days, and the entry stays (1874).** A job is tried until
//! `triesUntil`, stamped when it is first queued and never pushed out by a
//! later queueing (a deadline counted from now would never run out); a „no"
//! (the target blocked me) pulls it in at once. The person is told once
//! (`toldAt`) that it did not arrive, always at the end of the seven days
//! (6682q): after a „no" the first deadline is kept as `noticeAt`, because a
//! notice right then would say „after 7 days" minutes after the sending and
//! give the block away. The entry stays — what ends is the trying, not the job. The queue holds 50; what the cap pushes out is
//! reported, ended jobs first, then the oldest running ones.
//!
//! **What a post's answer does to its job (`contact-pairing.ts`):** 429 and
//! 408 are „later", not „no"; any other 4xx is final and ends the job;
//! `delivered: true` ends it; `false` (the target is away) or an answer
//! without information (`null`, the server knows no reason for the pair)
//! queues it — `null` is stamped (`ohneAuskunftAt`), and such a job goes out
//! at a connect at most once a day, unless it is a contact request or a
//! pairing leg of a software-key account.
//!
//! What stays on the web: the signing, sealing and posting, the timers (the
//! drain's hold, the timed resend, the ~22 s pairing burst), the presence
//! watch, and the events (the core answers what changed, what the cap pushed
//! out and which jobs just ended).

use serde_json::{json, Value};

use super::js::{self, Lit};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// The same seven days as the delivery table (`SEVEN_DAYS_MS`, card 0.57).
pub const MAX_AGE_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// At most one wake call per job in this gap; a job without information
/// waits as long before it goes out at a connect again.
pub const WAKE_GAP_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
pub const MAX_JOBS: usize = 50;

#[derive(Debug, Clone)]
pub enum OutboxAction {
    /// `addContactOutbox(item)` — JSON text with `Object.keys`.
    Add { item: String, keys: Option<Vec<String>>, now: f64 },
    /// `removeContactOutbox(kind, target, from)`.
    Remove { kind: String, target: String, from: Option<String>, now: f64 },
    /// `claimContactOutboxWake(kind, target, now, from)`.
    Wake { kind: String, target: String, from: Option<String>, now: f64 },
    /// `noteEndedContactOutbox(now)`.
    Ended { now: f64 },
    /// `setContactOutboxDeadlines(target, until, now)`.
    Deadlines { target: Option<String>, until: Option<f64>, now: f64 },
    /// `restartContactOutboxTries(kind, target, now, from)`.
    Restart { kind: String, target: String, from: Option<String>, now: f64 },
    /// `reconcileOutbox(result, item)` of `contact-pairing.ts`.
    Reconcile { ok: bool, status: f64, delivered: Option<bool>, item: String, keys: Option<Vec<String>>, now: f64 },
}

#[derive(Debug, Clone)]
pub enum OutboxQuery {
    /// `loadContactOutbox()` (JSON text).
    List {},
    /// `getContactOutboxForTarget(target, from)` (JSON text).
    ForTarget { target: String, from: Option<String> },
    /// `laufendeContactOutbox(now)` (JSON text).
    Running { now: f64 },
    /// `contactOutboxSpaces()` (JSON text).
    Spaces { now: f64 },
    /// `contactOutboxTargets()`.
    Targets { now: f64 },
    /// `contactOutboxJobKey(item)` (JSON text).
    JobKey { item: String },
    /// The jobs a connect sends (`flushContactOutbox`, after its deadline
    /// and ended passes): `touch` = the account signs with a touch.
    Drain { now: f64, touch: bool },
    /// The page's jobs a target that came online gets (`onContactTargetOnline`).
    Online { target: String, now: f64, touch: bool },
    /// `isFinalRejection(status)`.
    Final { status: f64 },
    /// The outbox's figures: seven days, a day between wakes, 50 jobs (4458aa).
    Tables {},
    /// `contactJobTravels(item)` (JSON text): may it travel to my other devices (4351d)?
    Travels { item: String },
    /// `travellingContactJobs()` (JSON text): the jobs that travel, as they travel.
    Travelling {},
    /// The pot's `idOf`/`updatedAtOf` for a travelling job (JSON text).
    SyncOf { item: String },
    /// `mirrorOutbox()`: from what was mirrored (`[id, text]` pairs), what goes out.
    Mirror { mirrored: Vec<(String, String)> },
    /// `adoptSiblingContactJob(item)`'s plan (JSON text).
    Adopt { item: String },
    /// `forgetSiblingContactJob(potId)`'s plan.
    Forget { pot_id: String },
}

/// 4351d: a contact request and a recommendation travel to the own devices;
/// a pairing's reverse leg (this device's pair room) and a further identity's
/// job (its keys live here only) stay.
pub fn travels(i: &Jv) -> bool {
    (js::is_text(i.get("kind"), "contact-request") || js::is_text(i.get("kind"), "contact-share")) && !js::truthy(i.get("fromIdentityId"))
}

/// What travels of a job: what it IS, never this device's wake and answer stamps.
pub fn travelling_copy(i: &Jv) -> Jv {
    let mut o = crate::js::JsObject::new();
    for k in ["kind", "targetDeviceId", "queuedAt"] {
        if let Some(v) = i.get(k) {
            o.set(k, v.clone());
        }
    }
    for k in ["targetDisplayName", "recommended", "spaceId", "triesUntil", "noticeAt"] {
        if let Some(v) = i.get(k) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

fn travelling(cx: &Context) -> Vec<Jv> {
    load(cx).iter().filter(|i| travels(i)).map(travelling_copy).collect()
}

fn finite(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

/// `kind|target` of a travelling job, "" for anything else.
fn pot_id(i: &Jv) -> String {
    if !i.truthy() || js::as_str(i.get("targetDeviceId")).is_none() || !travels(i) {
        return String::new();
    }
    format!("{}|{}", js::key_of(i.get("kind")), js::key_of(i.get("targetDeviceId")))
}

/// `tryingEnded(triesUntil, now)`.
pub fn ended(t: Option<&Jv>, now: f64) -> bool {
    matches!(t, Some(Jv::Num(u)) if u.is_finite() && now >= *u)
}

/// Is the notice of an ended job due? A job a „no" ended waits for the
/// deadline it had before (`noticeAt`).
fn notice_due(i: &Jv, now: f64) -> bool {
    ended(i.get("triesUntil"), now) && finite(i.get("noticeAt")).is_none_or(|at| now >= at)
}

pub fn final_rejection(status: f64) -> bool {
    (400.0..500.0).contains(&status) && status != 429.0 && status != 408.0
}

/// What an attempt's answer does to its job (4351k; `reconcileOutcome`):
/// `Keep` the rate was full (429), the target away, no information, no
/// network; `End` a final refusal or a live hand-off; `None` neither.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    End,
    Keep,
    None,
}

pub fn outcome(ok: bool, status: f64, delivered: Option<bool>) -> Outcome {
    if status == 429.0 {
        return Outcome::Keep;
    }
    if final_rejection(status) || delivered == Some(true) {
        return Outcome::End;
    }
    if delivered == Some(false) || (ok && delivered.is_none()) || (!ok && (status == 0.0 || status == 408.0)) {
        return Outcome::Keep;
    }
    Outcome::None
}

/// The stored jobs: entries with a string target and a string kind.
fn load(cx: &Context) -> Vec<Jv> {
    let Some(raw) = js::read(cx, &keys::AREGOLAND_CONTACT_OUTBOX).filter(|r| !r.is_empty()) else { return Vec::new() };
    match js::parse_stored(&raw) {
        Some(Jv::Arr(items)) => items
            .into_iter()
            .filter(|i| i.truthy() && js::as_str(i.get("targetDeviceId")).is_some() && js::as_str(i.get("kind")).is_some())
            .collect(),
        _ => Vec::new(),
    }
}

/// Stores the jobs under the cap; answers what the cap pushed out (ended
/// ones first, then the oldest running ones), in their stored order.
fn save(cx: &Context, items: Vec<Jv>, now: f64) -> Vec<Jv> {
    let mut items = items;
    let mut out: Vec<usize> = Vec::new();
    if items.len() > MAX_JOBS {
        let over = items.len() - MAX_JOBS;
        out = (0..items.len()).filter(|&i| ended(items[i].get("triesUntil"), now)).take(over).collect();
        let more: Vec<usize> = (0..items.len()).filter(|i| !out.contains(i)).take(over - out.len()).collect();
        out.extend(more);
    }
    let mut dropped: Vec<(usize, Jv)> = Vec::new();
    let mut kept = Vec::new();
    for (i, it) in items.drain(..).enumerate() {
        if out.contains(&i) { dropped.push((i, it)) } else { kept.push(it) }
    }
    js::write(cx, &keys::AREGOLAND_CONTACT_OUTBOX, &Jv::Arr(kept).text());
    // In the order the pushing chose them (ended first, then the oldest).
    out.iter().filter_map(|i| dropped.iter().find(|(j, _)| j == i).map(|(_, v)| v.clone())).collect()
}

fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => x.clone(),
    }
}

/// `isJob`: one job per kind, target and asking identity.
fn is_job(i: &Jv, kind: &Jv, target: &Jv, from: Option<&Jv>) -> bool {
    js::same(i.get("kind"), Some(kind)) && js::same(i.get("targetDeviceId"), Some(target)) && or_empty(i.get("fromIdentityId")).strict_eq(&or_empty(from))
}

fn job_key(i: &Jv) -> Jv {
    let target = i.get("targetDeviceId");
    let from = i.get("fromIdentityId");
    if js::truthy(from) {
        Jv::s(&format!("{}@{}", js::key_of(target), js::key_of(from)))
    } else {
        target.cloned().unwrap_or(Jv::Null)
    }
}

/// What a writer answers: whether the change event fires, and what the cap
/// pushed out (JSON text, `null` for nothing).
fn done(changed: bool, dropped: Vec<Jv>) -> Value {
    json!({ "changed": changed, "dropped": if dropped.is_empty() { Value::Null } else { json!(Jv::Arr(dropped).text()) } })
}

fn add(cx: &Context, item: Lit, now: f64) -> Value {
    let kind = js::lit_get(&item, "kind").cloned().unwrap_or(Jv::Null);
    let target = js::lit_get(&item, "targetDeviceId").cloned().unwrap_or(Jv::Null);
    let from = js::lit_get(&item, "fromIdentityId").cloned();
    let all = load(cx);
    let at = all.iter().position(|i| is_job(i, &kind, &target, from.as_ref()));
    let mut items: Vec<Jv> = all.iter().enumerate().filter(|(i, _)| Some(*i) != at).map(|(_, v)| v.clone()).collect();
    let merged = match at {
        Some(i) => {
            let existing = js::lit_from(&all[i], None);
            let mut m = Lit::new();
            js::lit_spread(&mut m, &existing);
            js::lit_spread(&mut m, &item);
            // The first queueing's stamps stay (a deadline pushed out by a
            // later one would never run out).
            m.set("queuedAt", js::lit_get(&existing, "queuedAt").cloned());
            if let Some(w) = js::lit_get(&existing, "wokeAt").filter(|w| w.truthy()) {
                m.set("wokeAt", Some(w.clone()));
            }
            for k in ["triesUntil", "toldAt"] {
                if let Some(v) = js::lit_get(&existing, k) {
                    m.set(k, Some(v.clone()));
                }
            }
            m
        }
        None => {
            let mut m = item.clone();
            let tries = match js::lit_get(&item, "triesUntil") {
                Some(t) if !matches!(t, Jv::Null) => t.clone(),
                _ => {
                    let q = js::lit_get(&item, "queuedAt").filter(|q| q.truthy()).cloned().unwrap_or(Jv::Num(now));
                    js::plus_num(Some(&q), MAX_AGE_MS)
                }
            };
            m.set("triesUntil", Some(tries));
            m
        }
    };
    items.push(js::lit_jv(&merged));
    let dropped = save(cx, items, now);
    done(at.is_none(), dropped)
}

fn remove(cx: &Context, kind: &str, target: &str, from: Option<&str>, now: f64) -> Value {
    let items = load(cx);
    let (k, t, f) = (Jv::s(kind), Jv::s(target), from.map(Jv::s));
    let n = items.len();
    let next: Vec<Jv> = items.into_iter().filter(|i| !is_job(i, &k, &t, f.as_ref())).collect();
    if next.len() == n {
        return done(false, Vec::new());
    }
    let dropped = save(cx, next, now);
    done(true, dropped)
}

fn running(cx: &Context, now: f64) -> Vec<Jv> {
    load(cx).into_iter().filter(|i| !ended(i.get("triesUntil"), now)).collect()
}

fn set_num(i: &mut Jv, k: &str, v: f64) {
    if let Jv::Obj(o) = i {
        o.set(k, Jv::Num(v));
    }
}

pub fn act(cx: &Context, a: OutboxAction) -> Result<Value, CoreError> {
    Ok(match a {
        OutboxAction::Add { item, keys, now } => add(cx, js::lit_of(&item, keys.as_deref())?, now),
        OutboxAction::Remove { kind, target, from, now } => remove(cx, &kind, &target, from.as_deref(), now),
        OutboxAction::Wake { kind, target, from, now } => {
            let mut items = load(cx);
            let (k, t, f) = (Jv::s(&kind), Jv::s(&target), from.map(|x| Jv::s(&x)));
            let Some(i) = items.iter().position(|x| is_job(x, &k, &t, f.as_ref())) else { return Ok(json!({ "wake": true, "dropped": null })) };
            // A job whose trying ended never wakes again (waking is trying).
            if ended(items[i].get("triesUntil"), now) {
                return Ok(json!({ "wake": false, "dropped": null }));
            }
            let woke = items[i].get("wokeAt");
            if js::truthy(woke) && now - js::number(woke) < WAKE_GAP_MS {
                return Ok(json!({ "wake": false, "dropped": null }));
            }
            set_num(&mut items[i], "wokeAt", now);
            let dropped = save(cx, items, now);
            json!({ "wake": true, "dropped": done(false, dropped)["dropped"] })
        }
        OutboxAction::Ended { now } => {
            let mut items = load(cx);
            let idx: Vec<usize> = (0..items.len()).filter(|&i| notice_due(&items[i], now) && items[i].get("toldAt").is_none()).collect();
            if idx.is_empty() {
                return Ok(json!({ "ended": "[]", "changed": false, "dropped": null }));
            }
            for &i in &idx {
                set_num(&mut items[i], "toldAt", now);
            }
            let told: Vec<Jv> = idx.iter().map(|&i| items[i].clone()).collect();
            let dropped = save(cx, items, now);
            json!({ "ended": Jv::Arr(told).text(), "changed": true, "dropped": done(true, dropped)["dropped"] })
        }
        OutboxAction::Deadlines { target, until, now } => {
            let mut items = load(cx);
            let mut changed = false;
            for i in items.iter_mut() {
                if let Some(t) = &target {
                    if !js::is_text(i.get("targetDeviceId"), t) {
                        continue;
                    }
                }
                let cur = i.get("triesUntil").cloned();
                let wanted: Jv = match until {
                    None => match &cur {
                        None => Jv::Num(now + MAX_AGE_MS),
                        Some(c) => c.clone(),
                    },
                    Some(u) => {
                        // `Math.min(triesUntil ?? Infinity, until)`.
                        let c = match &cur {
                            None | Some(Jv::Null) => f64::INFINITY,
                            Some(c) => js::number(Some(c)),
                        };
                        Jv::Num(if c.is_nan() || u.is_nan() { f64::NAN } else { c.min(u) })
                    }
                };
                let same = match &cur {
                    Some(c) => wanted.strict_eq(c),
                    None => false,
                };
                // `Number.isFinite`: only a number counts.
                let is_finite = matches!(wanted, Jv::Num(n) if n.is_finite());
                if same || !is_finite {
                    continue;
                }
                if let Jv::Obj(o) = i {
                    if until.is_some() && finite(o.get("noticeAt")).is_none() {
                        o.set("noticeAt", Jv::Num(finite(cur.as_ref()).unwrap_or(now + MAX_AGE_MS)));
                    }
                    o.set("triesUntil", wanted);
                }
                changed = true;
            }
            if !changed {
                return Ok(done(false, Vec::new()));
            }
            let dropped = save(cx, items, now);
            // No change event (the web fired none).
            done(false, dropped)
        }
        OutboxAction::Restart { kind, target, from, now } => {
            let mut items = load(cx);
            let (k, t, f) = (Jv::s(&kind), Jv::s(&target), from.map(|x| Jv::s(&x)));
            let Some(i) = items.iter().position(|x| is_job(x, &k, &t, f.as_ref())) else { return Ok(done(false, Vec::new())) };
            if let Jv::Obj(o) = &mut items[i] {
                o.set("triesUntil", Jv::Num(now + MAX_AGE_MS));
                o.remove("toldAt");
                o.remove("noticeAt");
                o.remove("ohneAuskunftAt");
                o.remove("wokeAt");
            }
            let dropped = save(cx, items, now);
            done(true, dropped)
        }
        OutboxAction::Reconcile { ok, status, delivered, item, keys, now } => {
            let item = js::lit_of(&item, keys.as_deref())?;
            let kind = js::key_of(js::lit_get(&item, "kind"));
            let target = js::key_of(js::lit_get(&item, "targetDeviceId"));
            let from = js::lit_get(&item, "fromIdentityId").map(|f| js::key_of(Some(f)));
            if status == 429.0 {
                // The rate is full: queued once, nothing else.
                let (t, f) = (Jv::s(&target), from.as_deref().map(Jv::s));
                let queued = load(cx).iter().any(|i| js::same(i.get("targetDeviceId"), Some(&t)) && or_empty(i.get("fromIdentityId")).strict_eq(&or_empty(f.as_ref())) && js::is_text(i.get("kind"), &kind));
                return Ok(if queued { done(false, Vec::new()) } else { add(cx, item, now) });
            }
            let o = outcome(ok, status, delivered);
            if o == Outcome::End {
                return Ok(remove(cx, &kind, &target, from.as_deref(), now));
            }
            if o == Outcome::Keep {
                // Without information it is stamped; with a reason (`false`) the target is just away.
                let mut it = item;
                it.set("ohneAuskunftAt", if ok && delivered.is_none() { Some(Jv::Num(now)) } else { None });
                return Ok(add(cx, it, now));
            }
            done(false, Vec::new())
        }
    })
}

pub fn query(cx: &Context, q: OutboxQuery) -> Result<Value, CoreError> {
    Ok(match q {
        OutboxQuery::List {} => json!(Jv::Arr(load(cx)).text()),
        OutboxQuery::ForTarget { target, from } => {
            let (t, f) = (Jv::s(&target), from.map(|x| Jv::s(&x)));
            let out: Vec<Jv> = load(cx).into_iter().filter(|i| js::same(i.get("targetDeviceId"), Some(&t)) && or_empty(i.get("fromIdentityId")).strict_eq(&or_empty(f.as_ref()))).collect();
            json!(Jv::Arr(out).text())
        }
        OutboxQuery::Running { now } => json!(Jv::Arr(running(cx, now)).text()),
        OutboxQuery::Spaces { now } => {
            let mut out = crate::js::JsObject::new();
            for i in running(cx, now) {
                if js::truthy(i.get("fromIdentityId")) || !js::truthy(i.get("spaceId")) {
                    continue;
                }
                let t = js::key_of(i.get("targetDeviceId"));
                if !js::truthy(out.get(&t)) {
                    out.set(&t, i.get("spaceId").cloned().unwrap_or(Jv::Null));
                }
            }
            json!(Jv::Obj(out).text())
        }
        OutboxQuery::Targets { now } => {
            let mut out: Vec<String> = Vec::new();
            for i in running(cx, now) {
                if js::truthy(i.get("fromIdentityId")) {
                    continue;
                }
                let t = js::key_of(i.get("targetDeviceId"));
                if !out.contains(&t) {
                    out.push(t);
                }
            }
            json!(out)
        }
        OutboxQuery::JobKey { item } => json!(job_key(&js::parse(&item)?).text()),
        OutboxQuery::Drain { now, touch } => {
            let out: Vec<Jv> = running(cx, now)
                .into_iter()
                .filter(|i| {
                    let resent = js::is_text(i.get("kind"), "contact-request") || js::is_text(i.get("kind"), "sym-pairing");
                    let quiet = matches!(i.get("ohneAuskunftAt"), Some(Jv::Num(t)) if now - t < WAKE_GAP_MS);
                    (resent && !touch) || !quiet
                })
                .collect();
            json!(Jv::Arr(out).text())
        }
        OutboxQuery::Online { target, now, touch } => {
            let out: Vec<Jv> = running(cx, now)
                .into_iter()
                .filter(|i| js::is_text(i.get("targetDeviceId"), &target) && !js::truthy(i.get("fromIdentityId")) && (!touch || js::is_text(i.get("kind"), "contact-request")))
                .collect();
            json!(Jv::Arr(out).text())
        }
        OutboxQuery::Final { status } => json!(final_rejection(status)),
        OutboxQuery::Tables {} => json!({ "maxAgeMs": MAX_AGE_MS, "wakeGapMs": WAKE_GAP_MS, "max": MAX_JOBS }),
        OutboxQuery::Travels { item } => json!(travels(&js::parse(&item)?)),
        OutboxQuery::Travelling {} => json!(Jv::Arr(travelling(cx)).text()),
        OutboxQuery::SyncOf { item } => {
            let i = js::parse(&item)?;
            let at = finite(i.get("queuedAt")).map(|q| crate::transport::sync::json::iso(q as i64)).unwrap_or_default();
            json!({ "id": pot_id(&i), "at": at })
        }
        OutboxQuery::Mirror { mirrored } => {
            // `new Map(travelling.map(i => [id, i]))`: a later job of the same id wins its first place.
            let mut now: Vec<(String, String)> = Vec::new();
            for i in travelling(cx) {
                let id = pot_id(&i);
                let t = i.text();
                match now.iter_mut().find(|(k, _)| *k == id) {
                    Some(e) => e.1 = t,
                    None => now.push((id, t)),
                }
            }
            let mut entries = mirrored;
            let mut upsert = Vec::new();
            for (id, t) in &now {
                match entries.iter_mut().find(|(k, _)| k == id) {
                    Some(e) if e.1 == *t => continue,
                    Some(e) => e.1 = t.clone(),
                    None => entries.push((id.clone(), t.clone())),
                }
                upsert.push(t.clone());
            }
            let remove: Vec<String> = entries.iter().filter(|(k, _)| !now.iter().any(|(n, _)| n == k)).map(|(k, _)| k.clone()).collect();
            entries.retain(|(k, _)| !remove.contains(k));
            json!({ "entries": entries, "upsert": upsert, "remove": remove })
        }
        OutboxQuery::Adopt { item } => {
            let i = js::parse(&item)?;
            let target_ok = matches!(i.get("targetDeviceId"), Some(Jv::Str(t)) if !t.is_empty());
            if !i.truthy() || !travels(&i) || !target_ok || finite(i.get("queuedAt")).is_none() {
                return Ok(json!({ "do": "none" }));
            }
            let (k, t) = (i.get("kind").cloned().unwrap_or(Jv::Null), i.get("targetDeviceId").cloned().unwrap_or(Jv::Null));
            let here = load(cx).into_iter().find(|x| js::same(x.get("targetDeviceId"), Some(&t)) && or_empty(x.get("fromIdentityId")).strict_eq(&Jv::s("")) && js::same(x.get("kind"), Some(&k)));
            match here {
                None => json!({ "do": "add" }),
                // A later deadline there: it was sent again — the trying restarts here too (1874).
                Some(h) => match finite(i.get("triesUntil")) {
                    Some(u) if finite(h.get("triesUntil")).is_none_or(|hu| u > hu) => json!({ "do": "restart", "at": u - MAX_AGE_MS }),
                    _ => json!({ "do": "none" }),
                },
            }
        }
        OutboxQuery::Forget { pot_id } => {
            let units = crate::jsv::jv::u16s(&pot_id);
            let Some(cut) = units.iter().position(|u| *u == b'|' as u16).filter(|c| *c > 0) else { return Ok(Value::Null) };
            let (kind, target) = (String::from_utf16_lossy(&units[..cut]), String::from_utf16_lossy(&units[cut + 1..]));
            let (k, t) = (Jv::s(&kind), Jv::s(&target));
            let present = load(cx).iter().any(|x| js::same(x.get("targetDeviceId"), Some(&t)) && or_empty(x.get("fromIdentityId")).strict_eq(&Jv::s("")) && js::same(x.get("kind"), Some(&k)));
            json!({ "kind": kind, "target": target, "present": present })
        }
    })
}
