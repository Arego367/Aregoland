//! `syncLeavesGatedFieldsOpen` (3004, `space-sync-gated-hold.ts`): does a
//! STRICTLY NEWER `space_sync` carry a value for a field its sender may not
//! change (`spaceSyncSenderMay`) that differs from the one held here? Then
//! the listener keeps the local value — and must not take the sync's house
//! version either, or the founder's own later edit with the same counter
//! would be refused as „not newer".
//!
//! Only the plain fields the listener compares one to one are read
//! (identity, tags, visibility, features, reactions, join identity,
//! founder-gone action); a field missing from the payload (a guest payload)
//! says nothing. Both sides are compared as `JSON.stringify` of their
//! normalized value. `may(field)` is the caller's own rule: the core asks it
//! (`{fn: "may", args: [field]}`), field by field in the web's order.

use serde_json::Value;

use super::super::js::{self, R};
use super::super::store;
use super::super::sync::ask::{Ask, Run};
use super::super::sync::members::{dot, truthy};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub fn run(ask: &mut Ask, m: &mut Members) -> Run<Value> {
    let args = js::arg(m, "args")?;
    Ok(Value::Bool(leaves_open(ask, args.as_ref())?))
}

/// The caller's `may(field)`; a missing answer counts as „may" until the web
/// has answered (the run is asked again).
fn may(ask: &mut Ask, field: &str) -> bool {
    match ask.rule("may", vec![Value::String(Jv::s(field).text())]) {
        Some(v) => truthy_value(&v),
        None => true,
    }
}

/// `!!v` of a JSON answer.
fn truthy_value(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn text_or(fallback: &str) -> impl Fn(Option<&Jv>) -> Jv + '_ {
    move |v| match v {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(fallback),
    }
}

fn list_or_empty(v: Option<&Jv>) -> Jv {
    match v {
        Some(a @ Jv::Arr(_)) => a.clone(),
        _ => Jv::Arr(Vec::new()),
    }
}

fn features(v: Option<&Jv>) -> Jv {
    store::features(v)
}

fn is_true(v: Option<&Jv>) -> Jv {
    Jv::Bool(matches!(v, Some(Jv::Bool(true))))
}

/// `normalizeFounderGoneAction` (`space-founder-gone.ts`).
pub fn founder_gone_action(v: Option<&Jv>) -> Jv {
    Jv::s(if matches!(v, Some(s) if s.is_str("dissolve")) { "dissolve" } else { "transfer" })
}

/// The whole rule on `args = {local, incoming, may, strictlyNewer}`.
pub fn leaves_open(ask: &mut Ask, args: Option<&Jv>) -> R<bool> {
    let local = dot(args, "local")?;
    let incoming = dot(args, "incoming")?;
    if !truthy(dot(args, "strictlyNewer")?.as_ref()) || !truthy(local.as_ref()) {
        return Ok(false);
    }
    let has = |k: &str| -> R<bool> { Ok(!matches!(dot(incoming.as_ref(), k)?, None | Some(Jv::Null))) };
    let differs = |k: &str, norm: &dyn Fn(Option<&Jv>) -> Jv| -> R<bool> {
        if !has(k)? {
            return Ok(false);
        }
        let a = norm(dot(incoming.as_ref(), k)?.as_ref()).text();
        let b = norm(dot(local.as_ref(), k)?.as_ref()).text();
        Ok(a != b)
    };
    let s = text_or;
    if !may(ask, "identity")
        && (differs("name", &s(""))? || differs("description", &s(""))? || differs("template", &s("community"))? || differs("color", &s(""))?)
    {
        return Ok(true);
    }
    if !may(ask, "tags") && differs("tags", &list_or_empty)? {
        return Ok(true);
    }
    if !may(ask, "visibility") && differs("visibility", &s("private"))? {
        return Ok(true);
    }
    if !may(ask, "features") && differs("features", &features)? {
        return Ok(true);
    }
    if !may(ask, "restrictReactions") && differs("restrictReactions", &is_true)? {
        return Ok(true);
    }
    if !may(ask, "joinIdentity") && differs("joinIdentityRequirement", &s("displayName"))? {
        return Ok(true);
    }
    if !may(ask, "founderGoneAction") && differs("founderGoneAction", &founder_gone_action)? {
        return Ok(true);
    }
    Ok(false)
}
