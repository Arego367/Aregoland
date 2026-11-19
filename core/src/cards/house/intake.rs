//! A node frame at the founder's device (4457ag; card 0.1.104, 3400), moved
//! from `src/app/lib/page-reports.ts`: which frame counts at all, whether
//! this device is the house founder's (the house's own member lookup,
//! `findSpaceMember`), and what the opened payload is — the node asking for
//! the public site, or a report for this house. The web opens the frame,
//! reads and stores the report (card 0 reports) and publishes the site.

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;



fn intake_bad(what: &str) -> CoreError {
    CoreError::Format(format!("page intake: {what}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

/// Which frame counts at all: a house id and a node id, both texts and not
/// empty — `{spaceId, nodeId}`, or `null`.
fn intake_frame(i: &Jv) -> serde_json::Value {
    let frame = i.get("frame");
    let text = |k: &str| match frame.and_then(|f| f.get(k)) {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    };
    match (text("space_id"), text("node_id")) {
        (Some(space), Some(node)) => serde_json::json!({ "spaceId": space, "nodeId": node }),
        _ => serde_json::Value::Null,
    }
}

/// Is this device the founder's? The founder's own id, or the member entry
/// `findSpaceMember` finds for this device (a member's own id first, then a
/// listed device — the house's shared lookup) is the founder's.
fn intake_founder(i: &Jv) -> Result<bool, CoreError> {
    let space = i.get("space");
    let founder = space.and_then(|s| s.get("founderId"));
    let me = i.get("me");
    if !founder.is_some_and(Jv::truthy) || !me.is_some_and(Jv::truthy) {
        return Ok(false);
    }
    if founder == me && matches!(me, Some(Jv::Str(_))) {
        return Ok(true);
    }
    let m = super::sync::members::find(space.and_then(|s| s.get("members")), me)?;
    Ok(m.is_some_and(|m| m.get("deviceId").is_some_and(|d| Some(d) == founder && matches!(d, Jv::Str(_)))))
}

/// What the opened payload is: the node asking for the public site
/// (`"site"`), a report for this house (`"report"`), or nothing (`null`).
fn intake_payload(i: &Jv) -> serde_json::Value {
    let p = i.get("payload");
    let space = i.get("spaceId");
    let same_space = match (p.and_then(|p| p.get("space_id")), space) {
        (Some(a @ Jv::Str(_)), Some(b @ Jv::Str(_))) => a == b,
        _ => false,
    };
    let kind = p.and_then(|p| p.get("kind"));
    let op = p.and_then(|p| p.get("op"));
    if is(kind, "public-site") && is(op, "request") && same_space {
        return serde_json::json!("site");
    }
    if is(kind, "public-report") && is(op, "report") && same_space {
        return serde_json::json!("report");
    }
    serde_json::Value::Null
}

/// The founder's intake of a node frame, one question each (`input` as JSON text).
pub fn query(op: &str, m: &mut Members) -> Result<serde_json::Value, CoreError> {
    let input = super::js::string(m, "input")?;
    let i = Jv::parse(&input).ok_or_else(|| intake_bad("`input` is no JSON text"))?;
    Ok(match op {
        "frame" => intake_frame(&i),
        "founder" => serde_json::json!(intake_founder(&i)?),
        "payload" => intake_payload(&i),
        other => return Err(intake_bad(&format!("unknown question `{other}`"))),
    })
}
