//! Card 2, the soft blocks and the age-level actions (cover 4455 piece s, N2
//! 3642o): the rules of the web app's `soft-blocks.ts` (card 6.65) and
//! `fsk-actions.ts` (card 2 2.5) before they ran on the core.
//!
//! * **Soft blocks** (`softBlocks`): the three signed strings the server
//!   checks word for word (`soft-block-set:v3|…`, `soft-blocks-list|…`,
//!   `soft-block-revoke|…`), the active block of a scope and target (an
//!   expiry that is no time counts as standing, as `NaN <= now` did), the rule
//!   that nobody blocks himself (4012x), and the blocks this device set from
//!   reports (`aregoland_soft_blocks_set_from_reports`): only active, not on
//!   oneself, not expired — read and written through that filter.
//! * **Age-level actions** (`fskActions`): whether a self-chosen level is one
//!   of the five, the string the self-set signs
//!   (`<id>fsk_self_set<level><timestamp>`), the error code of a refused
//!   answer (the body's `error`, else `http_<status>`), whom a guardian link
//!   request asks for consent (every other guardian already on the account),
//!   and what a child account's anchor needs (none from level 12, a check of a
//!   hash that lies here, else a new one).
//!
//! The web keeps the requests, signing, sealing and opening the reason, the
//! German expiry display (the device's zone) and the calls into the other
//! parts. `Date.parse` reads the ISO forms server and app write.

use serde_json::{json, Value};

use crate::cards::app::fsk::OWN_FSK_LEVELS;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::sync::json::{parse_iso, JsObject};
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum Query {
    /// `soft-block-set:v3|…`.
    CanonSet { caller: String, device: String, scope: String, target: String, days: Value, sealed: String, ts: f64 },
    /// `soft-blocks-list|…`.
    CanonList { caller: String, device: String, ts: f64 },
    /// `soft-block-revoke|…`.
    CanonRevoke { caller: String, id: String, ts: f64 },
    /// TS `isSelfBlockTarget`.
    SelfTarget { target: Option<String>, set_by: Option<String>, caller: Option<String> },
    /// TS `findActiveBlock`: the block as JSON text, or null.
    Active { blocks: Jv, scope: String, target: String, now: f64 },
    /// TS `loadBlocksSetFromReports`: the live map as JSON text.
    SetFromReports { now: f64 },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `saveBlocksSetFromReports`.
    SaveSetFromReports { map: Jv, now: f64 },
}

#[derive(Debug, Clone)]
pub enum FskQuery {
    /// TS `setOwnFskLevel`'s first half: `{invalid: true}` or `{data}`.
    SelfSet { device: String, level: Value, timestamp: String },
    /// The error code of a refused self-set answer.
    HttpError { status: f64, body: Option<Jv> },
    /// The guardians a link request asks for consent (JSON text of the list).
    ConsentTargets { guardians: Jv, parent: String },
    /// TS `ensureChildAccountAnchor`'s decision: `none`, `check` or `create`.
    Anchor { child: bool, level: Option<f64>, has_hash: bool },
}

fn text_jv(m: &mut Members, k: &str) -> Result<Jv, String> {
    let t = m.string(k)?;
    Jv::parse(&t).ok_or_else(|| format!("soft blocks: `{k}` is no JSON text"))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "soft blocks question")?;
        let out = match q.as_str() {
            "canonSet" => Query::CanonSet {
                caller: m.string("caller")?, device: m.string("device")?, scope: m.string("scope")?, target: m.string("target")?,
                days: m.required("days")?, sealed: m.string("sealed")?, ts: m.number("ts")?,
            },
            "canonList" => Query::CanonList { caller: m.string("caller")?, device: m.string("device")?, ts: m.number("ts")? },
            "canonRevoke" => Query::CanonRevoke { caller: m.string("caller")?, id: m.string("id")?, ts: m.number("ts")? },
            "selfTarget" => Query::SelfTarget { target: m.opt_string("target")?, set_by: m.opt_string("setBy")?, caller: m.opt_string("caller")? },
            "active" => Query::Active { blocks: text_jv(&mut m, "blocks")?, scope: m.string("scope")?, target: m.string("target")?, now: m.number("now")? },
            "setFromReports" => Query::SetFromReports { now: m.number("now")? },
            other => return Err(format!("soft blocks question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "soft blocks action")?;
        let out = match op.as_str() {
            "saveSetFromReports" => Action::SaveSetFromReports { map: text_jv(&mut m, "map")?, now: m.number("now")? },
            other => return Err(format!("soft blocks action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl FskQuery {
    pub fn from_value(v: Value) -> Result<FskQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "fsk actions question")?;
        let out = match q.as_str() {
            "selfSet" => FskQuery::SelfSet { device: m.string("device")?, level: m.required("level")?, timestamp: m.string("timestamp")? },
            "httpError" => FskQuery::HttpError {
                status: m.number("status")?,
                body: match m.opt_string("body")? {
                    Some(t) => Some(Jv::parse(&t).ok_or("fsk actions: `body` is no JSON text")?),
                    None => None,
                },
            },
            "consentTargets" => FskQuery::ConsentTargets { guardians: text_jv(&mut m, "guardians")?, parent: m.string("parent")? },
            "anchor" => FskQuery::Anchor { child: m.bool("child")?, level: m.opt_number("level")?, has_hash: m.bool("hasHash")? },
            other => return Err(format!("fsk actions question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// `${v}` of a template literal.
fn js_str(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => crate::js::js_string(other),
    }
}

fn num(n: f64) -> String {
    crate::js::js_num(n)
}

/// TS `isSelfBlockTarget`.
fn self_target(target: Option<&str>, set_by: Option<&str>, caller: Option<&str>) -> bool {
    let Some(t) = target.filter(|t| !t.is_empty()) else { return false };
    set_by == Some(t) || caller.is_some_and(|c| !c.is_empty() && c == t)
}

fn text_of(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(crate::jsv::jv::lossy(s)),
        _ => None,
    }
}

/// TS `findActiveBlock` — `b.scope` of `null` throws.
fn active(blocks: &Jv, scope: &str, target: &str, now: f64) -> Result<Value, CoreError> {
    let list = blocks.iterate()?;
    for b in &list {
        let s = b.prop("scope")?;
        if !s.is_some_and(|v| v.is_str(scope)) || !b.get("scope_target").is_some_and(|v| v.is_str(target)) {
            continue;
        }
        if !b.get("status").is_some_and(|v| v.is_str("active")) {
            continue;
        }
        // `new Date(b.expires_at).getTime() <= now`: NaN never is.
        let until = text_of(b.get("expires_at")).and_then(|t| parse_iso(&t)).map_or(f64::NAN, |ms| ms as f64);
        if until <= now {
            continue;
        }
        return Ok(json!(b.text()));
    }
    Ok(Value::Null)
}

/// TS `liveBlocks`.
fn live(map: &Jv, now: f64) -> Jv {
    let mut out = JsObject::new();
    let Jv::Obj(o) = map else { return Jv::Obj(out) };
    for (report, b) in o.iter() {
        if !b.truthy() || !matches!(b.get("id"), Some(Jv::Str(_))) || !b.get("status").is_some_and(|s| s.is_str("active")) {
            continue;
        }
        if self_target(text_of(b.get("device_id")).as_deref(), text_of(b.get("set_by")).as_deref(), None) {
            continue;
        }
        let until = text_of(b.get("expires_at")).and_then(|t| parse_iso(&t)).map_or(f64::NAN, |ms| ms as f64);
        if !until.is_finite() || until <= now {
            continue;
        }
        out.set(report, b.clone());
    }
    Jv::Obj(out)
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::CanonSet { caller, device, scope, target, days, sealed, ts } => json!(format!("soft-block-set:v3|{caller}|{device}|{scope}|{target}|{}|{sealed}|{}", js_str(&days), num(ts))),
        Query::CanonList { caller, device, ts } => json!(format!("soft-blocks-list|{caller}|{device}|{}", num(ts))),
        Query::CanonRevoke { caller, id, ts } => json!(format!("soft-block-revoke|{caller}|{id}|{}", num(ts))),
        Query::SelfTarget { target, set_by, caller } => json!(self_target(target.as_deref(), set_by.as_deref(), caller.as_deref())),
        Query::Active { blocks, scope, target, now } => active(&blocks, &scope, &target, now)?,
        Query::SetFromReports { now } => {
            // `JSON.parse(readLocal(KEY) ?? '{}')`, a broken text = empty.
            let raw = cx.store.get(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS).ok().flatten().and_then(|b| String::from_utf8(b).ok());
            let map = match raw {
                None => Jv::Obj(JsObject::new()),
                Some(t) => Jv::parse(&t).unwrap_or(Jv::Obj(JsObject::new())),
            };
            json!(live(&map, now).text())
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::SaveSetFromReports { map, now } => {
            let stored = cx.store.put(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS, live(&map, now).text().as_bytes()).is_ok();
            (json!(stored), true)
        }
    })
}

pub fn fsk_query(q: FskQuery) -> Result<Value, CoreError> {
    Ok(match q {
        FskQuery::SelfSet { device, level, timestamp } => {
            // `FSK_LEVELS.includes(level)`: only a number that is one of the
            // own choice (5685: 0 is none).
            let ok = level.as_f64().is_some_and(|l| OWN_FSK_LEVELS.iter().any(|f| *f as f64 == l));
            if !ok {
                json!({ "invalid": true })
            } else {
                json!({ "data": format!("{device}fsk_self_set{}{timestamp}", js_str(&level)) })
            }
        }
        FskQuery::HttpError { status, body } => {
            let fallback = json!(format!("http_{}", num(status)));
            // `(await resp.json())?.error ?? code` — null and undefined fall back, any other value stays.
            match body.as_ref().and_then(|b| b.get("error")) {
                None | Some(Jv::Null) => fallback,
                Some(v) => v.to_value(),
            }
        }
        FskQuery::ConsentTargets { guardians, parent } => {
            let list = guardians.iterate()?;
            let p = Jv::s(&parent);
            let out: Vec<Jv> = list.into_iter().filter(|g| g.truthy() && !g.strict_eq(&p)).collect();
            json!(Jv::Arr(out).text())
        }
        FskQuery::Anchor { child, level, has_hash } => json!(if !child || level.unwrap_or(0.0) >= 12.0 {
            "none"
        } else if has_hash {
            "check"
        } else {
            "create"
        }),
    })
}
