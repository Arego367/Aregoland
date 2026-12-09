//! The line states and incoming tracks of a 1:1 call (4932t), moved into the
//! core from `src/app/lib/call-manager.ts` (`setupPcCallbacks`,
//! `lineSecured`; 454d/5043/5285). Asked as card App part `callline`:
//!
//! * **a connection state** (`conn`): `connected` — the media stands and the
//!   direct way is looked for; `failed` — the media failed; `disconnected` —
//!   the media dropped (the machine gives it its reconnect time); anything
//!   else nothing;
//! * **the secured line** (`secured`, `ice`, 5285): on an engine with
//!   `connectionState` only `connected` counts (DTLS over the chosen pair:
//!   the media flows); without one the ICE path `connected` or `completed`;
//!   an ICE state lifts the call only to `connected`/`completed` on a
//!   secured line — never alone, so neither side shows the call running
//!   before both can hear (the teardown is the connection state's);
//! * **an incoming track** (`track`, 5043): the microphone's stream is the
//!   other side's main one (its camera comes on it too); a video track on
//!   another stream is its screen share, kept out of the call's stream.
//!
//! * **the call's own gates** (5984h, `src/app/lib/call-care.ts`): a call
//!   runs while neither idle nor ended (`live`); the caller's own candidate
//!   before its offer waits and goes right behind it (`iceOwn`, 5950); the
//!   other side's is held while the connection or its remote description is
//!   missing (`iceTheirs`, 538) and the held ones go once a connection
//!   stands (`iceFlush`); on WebKitGTK a relay-only line stays on the relay,
//!   `setConfiguration` would rebuild it (`directPin`, 5479); a call starts
//!   only from idle (`startGo`); an accept before the connection waits for
//!   it and goes only on an incoming call with one (`acceptWait`,
//!   `acceptGo`); and on which states each of the call's notes is written
//!   (`note`).
//!
//! The peer connection, the streams and the events stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callline: {why}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

/// `lineSecured(pc)`.
pub fn secured(conn: Option<&Jv>, ice: Option<&Jv>) -> bool {
    match conn {
        Some(Jv::Str(_)) => is(conn, "connected"),
        _ => is(ice, "connected") || is(ice, "completed"),
    }
}

/// Neither idle nor ended.
fn live(state: Option<&Jv>) -> bool {
    !is(state, "idle") && !is(state, "ended")
}

fn flag(a: &Jv, k: &str) -> bool {
    a.get(k).is_some_and(Jv::truthy)
}

/// On which states each of the call's notes is written.
fn note(a: &Jv) -> bool {
    let state = a.get("state");
    let what = a.get("what");
    if is(what, "ring") {
        is(state, "ringing") || is(state, "incoming")
    } else if is(what, "connect") {
        is(state, "connecting")
    } else if is(what, "restartOffer") {
        flag(a, "restart") && !(flag(a, "pc") && (is(state, "active") || is(state, "connecting")))
    } else if is(what, "hangupHeard") {
        !is(state, "idle")
    } else if is(what, "hangupSent") {
        live(state)
    } else if is(what, "reject") {
        is(state, "incoming")
    } else if is(what, "dropped") {
        live(state) && !flag(a, "reconnecting")
    } else {
        false
    }
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"callline": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "callline question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "conn" => {
            let s = a.get("conn");
            if is(s, "connected") {
                json!({ "event": "mediaConnected", "lookDirect": true })
            } else if is(s, "failed") {
                json!({ "event": "mediaFailed", "lookDirect": false })
            } else if is(s, "disconnected") {
                json!({ "event": "mediaDisconnected", "lookDirect": false })
            } else {
                json!({ "event": null, "lookDirect": false })
            }
        }
        "secured" => json!(secured(a.get("conn"), a.get("ice"))),
        "ice" => {
            let ice = a.get("ice");
            json!((is(ice, "connected") || is(ice, "completed")) && secured(a.get("conn"), ice))
        }
        "track" => {
            let stream = a.get("stream").filter(|s| s.truthy());
            let main = if is(a.get("kind"), "audio") && stream.is_some() { stream.cloned() } else { a.get("main").filter(|m| !matches!(m, Jv::Null)).cloned() };
            let screen = is(a.get("kind"), "video")
                && stream.is_some()
                && main.as_ref().is_some_and(Jv::truthy)
                && !stream.zip(main.as_ref()).is_some_and(|(s, m)| s.strict_eq(m));
            json!({ "main": main.map_or(Value::Null, |m| m.to_value()), "screen": screen })
        }
        // 5984h: the call's own gates.
        "live" => json!(live(a.get("state"))),
        "iceOwn" => json!(if flag(&a, "caller") && !flag(&a, "offer") { "hold" } else { "send" }),
        "iceTheirs" => json!(if !flag(&a, "pc") || !flag(&a, "remote") { "hold" } else { "add" }),
        "iceFlush" => json!(flag(&a, "pc") && matches!(a.get("held"), Some(Jv::Num(n)) if *n > 0.0)),
        "directPin" => json!(if flag(&a, "gtk") { "stay" } else { "open" }),
        "startGo" => json!(is(a.get("state"), "idle")),
        "acceptWait" => json!(is(a.get("state"), "incoming") && !flag(&a, "pc") && flag(&a, "ready")),
        "acceptGo" => json!(is(a.get("state"), "incoming") && flag(&a, "pc")),
        "note" => json!(note(&a)),
        // 5984k: the caller's cap on waiting for a callee that accepted but is still coming (666).
        "ringAcceptMaxMs" => json!(crate::calls::one_to_one::RING_ACCEPT_MAX_TOTAL_MS),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
