//! The in-call media changes of a 1:1 call (4932q), moved into the core from
//! `src/app/lib/call-manager.ts` (4893/5043). Asked as card App part
//! `callmedia`:
//!
//! * **the camera on and off** (`cameraGate`, `cameraDir`, `cameraTx`,
//!   4893): only while the call is active with a line and a stream; on — the
//!   camera's transceiver takes the track and sends (`sendrecv`), without one
//!   a new track is added; off — the track goes, `sendrecv` becomes
//!   `recvonly`, `sendonly` becomes `inactive`; the camera's transceiver is
//!   the video one that is not stopped and carries neither the own nor the
//!   other side's screen;
//! * **the own screen** (`screenGate`, `screenKeep`, 5043): only while the
//!   call is active with a line and nothing is shared yet, only where screen
//!   capture is supported (a capture handed in is), only from FSK 16; after
//!   the capture only with a video track, on the same line, still active and
//!   still not sharing;
//! * **the other side's screen** (`remoteScreen`): kept while its
//!   transceiver receives and its track is live, else dropped;
//! * **the offer for a media change** (`offerNow`, `waitStable`, `reoffer`,
//!   `reofferDelay`, `glare`): only on the same line and in `stable`, else it
//!   waits for `stable`; a video transceiver still open after a negotiation
//!   (no mid yet, or a track that does not match its direction) is offered
//!   again, at most 3 times, after 200–800 ms; when both sides offered at
//!   once ours steps back (`have-local-offer` → rollback) and theirs is
//!   answered.
//!
//! The peer connection, the tracks and the timers stay on the web: it hands
//! in what it sees and carries out what the core answers.

use serde_json::{json, Value};

use crate::jsv::jv::{num_value, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// 4893: how often one media change is offered again after a crossing offer.
pub const CAMERA_REOFFER_MAX: f64 = 3.0;
/// 4893: the re-offer waits this long at least (ms) …
pub const REOFFER_MIN_MS: f64 = 200.0;
/// … and up to this much more, drawn by the web (ms).
pub const REOFFER_SPAN_MS: f64 = 600.0;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callmedia: {why}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

fn list<'a>(a: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match a.get(k) {
        Some(Jv::Arr(l)) => Ok(l),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

/// `cameraTransceiver(pc)`: the place of the camera's transceiver.
pub fn camera_tx(txs: &[Jv]) -> Option<usize> {
    txs.iter().position(|t| is(t.get("kind"), "video") && !is(t.get("cur"), "stopped") && !truthy(t.get("ownScreen")) && !truthy(t.get("theirScreen")))
}

/// `checkMediaNegotiated()`'s test: a video transceiver still open.
pub fn open_video(txs: &[Jv]) -> bool {
    txs.iter().any(|t| {
        if !is(t.get("kind"), "video") || is(t.get("cur"), "stopped") {
            return false;
        }
        let sends = is(t.get("cur"), "sendrecv") || is(t.get("cur"), "sendonly");
        matches!(t.get("mid"), Some(Jv::Null)) || truthy(t.get("hasTrack")) != sends
    })
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"callmedia": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "callmedia question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let active = is(a.get("state"), "active");
    Ok(match q.as_str() {
        "cameraGate" => json!(truthy(a.get("pc")) && active && truthy(a.get("stream"))),
        "cameraDir" => {
            let dir = a.get("dir");
            if truthy(a.get("on")) {
                if truthy(a.get("tx")) {
                    json!({ "way": "replace", "dir": if is(dir, "sendrecv") { Value::Null } else { json!("sendrecv") } })
                } else {
                    json!({ "way": "add", "dir": Value::Null })
                }
            } else if truthy(a.get("tx")) {
                let next = if is(dir, "sendrecv") { json!("recvonly") } else if is(dir, "sendonly") { json!("inactive") } else { Value::Null };
                json!({ "way": "remove", "dir": next })
            } else {
                json!({ "way": "none", "dir": Value::Null })
            }
        }
        "cameraTx" => camera_tx(list(&a, "txs")?).map_or(Value::Null, |i| json!(i)),
        "screenGate" => {
            let supported = truthy(a.get("custom")) || truthy(a.get("supported"));
            json!(truthy(a.get("pc")) && active && !truthy(a.get("sharing")) && supported && num(a.get("fsk")) >= 16.0)
        }
        "screenKeep" => json!(truthy(a.get("track")) && truthy(a.get("samePc")) && active && !truthy(a.get("sharing"))),
        "remoteScreen" => {
            if !truthy(a.get("pc")) || !truthy(a.get("track")) {
                json!("none")
            } else {
                let receives = truthy(a.get("found")) && (is(a.get("cur"), "recvonly") || is(a.get("cur"), "sendrecv"));
                json!(if receives && truthy(a.get("live")) { "keep" } else { "drop" })
            }
        }
        "offerNow" => {
            if !truthy(a.get("samePc")) {
                json!("skip")
            } else if !is(a.get("signaling"), "stable") {
                json!("wait")
            } else {
                json!("offer")
            }
        }
        "waitStable" => {
            if !truthy(a.get("samePc")) {
                json!("drop")
            } else if !is(a.get("signaling"), "stable") {
                json!("wait")
            } else {
                json!("offer")
            }
        }
        "reoffer" => {
            let go = is(a.get("signaling"), "stable") && open_video(list(&a, "txs")?) && num(a.get("reoffers")) < CAMERA_REOFFER_MAX;
            json!(go)
        }
        "reofferDelay" => num_value(REOFFER_MIN_MS + (num(a.get("r")) * REOFFER_SPAN_MS).floor()),
        "glare" => json!(is(a.get("signaling"), "have-local-offer")),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
