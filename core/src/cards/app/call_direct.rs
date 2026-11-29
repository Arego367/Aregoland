//! The direct way of a 1:1 call (4932u), moved into the core from
//! `src/app/lib/call-manager.ts` (`callConfig`, `probeChatLine`,
//! `openAllPaths`, `lookForDirect`; 5285). A call starts over the relay
//! where it can and looks for the direct way once the line stands. Asked as
//! card App part `calldirect`:
//!
//! * **the start** (`probeMs`, `config`): the chat line to the device is
//!   asked whether it runs direct, given at most 300 ms (else it counts as
//!   not direct); a relay-only start is marked so its paths are opened
//!   later; the callee gathers one candidate ahead (`iceCandidatePoolSize`
//!   1);
//! * **opening the paths** (`open`): only a relay-only line needs it;
//! * **the look** (`look`, `afterOpen`, `route`): once per call, on the same
//!   line; after opening the paths only the caller looks on, and only when
//!   the paths opened; on the same line and call, still active: a direct
//!   route needs nothing, no statistics at all tell nothing, a relayed route
//!   or statistics without a chosen pair are searched;
//! * **the restart** (`restartWhen`, `waitDone`, `restartGo`, `reportMs`,
//!   `after`): in `stable` at once, else once the line settled or another
//!   line took over; on the same line and call; 8 s later: the restart's own
//!   offer still unanswered — step back (rollback), the media runs on over
//!   the relay; else the route is read again for the trail.
//!
//! The peer connection, its statistics and the timers stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// 5285: how long the chat-line probe may take before the call starts over the relay (ms).
pub const CHAT_LINE_PROBE_MS: u32 = 300;
/// 5285: how long after the direct-way restart the media path is read again (ms).
pub const DIRECT_REPORT_MS: u32 = 8_000;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("calldirect: {why}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"calldirect": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "calldirect question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let same = truthy(a.get("samePc")) && a.get("sameGen").is_none_or(Jv::truthy);
    Ok(match q.as_str() {
        "probeMs" => json!(CHAT_LINE_PROBE_MS),
        "reportMs" => json!(DIRECT_REPORT_MS),
        "config" => json!({
            "relayStart": is(a.get("policy"), "relay"),
            "pool": if truthy(a.get("callee")) { json!(1) } else { Value::Null },
        }),
        "open" => json!(if truthy(a.get("relayStart")) { "open" } else { "already" }),
        "look" => json!(truthy(a.get("samePc")) && !truthy(a.get("looked"))),
        "afterOpen" => json!(truthy(a.get("caller")) && truthy(a.get("opened"))),
        "route" => {
            if !same || !is(a.get("state"), "active") {
                json!("stop")
            } else {
                match a.get("route") {
                    Some(r @ Jv::Obj(_)) if !truthy(r.get("relayed")) => json!("direct"),
                    Some(Jv::Obj(_)) => json!("search"),
                    _ if !truthy(a.get("stats")) => json!("nothing"),
                    _ => json!("search"),
                }
            }
        }
        "restartWhen" => json!(if is(a.get("signaling"), "stable") { "now" } else { "wait" }),
        "waitDone" => json!(is(a.get("signaling"), "stable") || !truthy(a.get("samePc"))),
        "restartGo" => json!(same),
        "ours" => json!(is(a.get("signaling"), "have-local-offer")),
        "after" => {
            if !same {
                json!("stop")
            } else if truthy(a.get("ours")) && is(a.get("signaling"), "have-local-offer") && truthy(a.get("sameSdp")) {
                json!("rollback")
            } else {
                json!("read")
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
