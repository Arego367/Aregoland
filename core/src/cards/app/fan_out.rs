//! The call fan-out over a contact's devices (4932f), moved into the core
//! from `src/app/lib/call-orchestrator.ts` (506/568/666/739ae/2943/2958kl/
//! 3006a/3795). The orchestrator keeps one call manager (one WebRTC line)
//! per target device and shows them as ONE call; what that one call is and
//! what follows is decided here. Asked as card App part `fanout`:
//!
//! * **a start** (`start`, `media`, `cancelLeft`): never while a call runs,
//!   never without both device ids; the known device's room is shown until a
//!   winner stands; with more than one target the microphone (and camera) is
//!   asked ONCE — the first target takes the stream, the others clones; a
//!   target gone before its offer leaves the first stream to be stopped; a
//!   start cancelled during the prompt sets the sound route back only when no
//!   newer call's managers are left;
//! * **an incoming signal for a room without manager** (`opens`): a hangup,
//!   an answer, a ring confirmation or an acceptance never opens a call; the
//!   first room that rings is shown (`keepOr`);
//! * **the one state** (`recompute`): no manager — ended, idle; a winner —
//!   its state, the whole call cleared when it is idle (its media-drop moment
//!   kept for the call log); else the first target that left the ring
//!   (`connecting`/`active`) wins — first answer wins, the others get a
//!   hangup (`others`); else an incoming one is the call; else ringing while
//!   any target rings; else, all ended, ended and idle;
//! * **what the UI hears** (`surface`, `effective`, `rooms`, `ringing`): a
//!   state only when it changes, streams and screens cleared at idle and
//!   ended; the winner's room, until then the shown one; the rooms the call
//!   runs over (only the winner's once it stands); ringing as soon as ANY
//!   target confirms it rings;
//! * **the trail** (`ownEnd`, 3795): a line when this side ends a call that
//!   runs, none for an idle chat; `pendingRooms` (666): an acceptance on a
//!   locked device lengthens the ring of that room, without a room of all.
//!
//! The managers, the media, the timers and the callbacks stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("fanout: {why}"))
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
        _ => 0.0,
    }
}

fn list<'a>(a: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match a.get(k) {
        Some(Jv::Arr(l)) => Ok(l),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

fn val(v: Option<&Jv>) -> Value {
    v.map_or(Value::Null, Jv::to_value)
}

/// `this.primaryRoom ?? this.provisionalRoom`.
fn effective<'a>(primary: Option<&'a Jv>, provisional: Option<&'a Jv>) -> Option<&'a Jv> {
    match primary {
        None | Some(Jv::Null) => provisional.filter(|p| !matches!(p, Jv::Null)),
        p => p,
    }
}

/// `recompute()`'s plan over the managers' rooms and states in their order.
pub fn recompute(primary: Option<&Jv>, rows: &[Jv], last: Option<&Jv>) -> Value {
    let not_idle = !is(last, "idle");
    if rows.is_empty() {
        return json!({ "v": "empty", "endFirst": not_idle });
    }
    if let Some(p) = primary.filter(|p| p.truthy()) {
        let row = rows.iter().find(|r| r.get("room").is_some_and(|x| x.strict_eq(p)));
        let state = row.and_then(|r| r.get("state")).cloned().unwrap_or(Jv::s("idle"));
        let idle = state.is_str("idle");
        return json!({ "v": "primary", "state": state.to_value(), "own": row.is_none(), "idle": idle });
    }
    if let Some(r) = rows.iter().find(|r| is(r.get("state"), "connecting") || is(r.get("state"), "active")) {
        return json!({ "v": "promote", "room": val(r.get("room")) });
    }
    if let Some(r) = rows.iter().find(|r| is(r.get("state"), "incoming")) {
        return json!({ "v": "incoming", "room": val(r.get("room")) });
    }
    let ringing = rows.iter().any(|r| is(r.get("state"), "ringing"));
    let alive = rows.iter().any(|r| !is(r.get("state"), "idle") && !is(r.get("state"), "ended"));
    if ringing {
        json!({ "v": "ringing" })
    } else if !alive {
        json!({ "v": "over", "endFirst": not_idle })
    } else {
        json!({ "v": "wait" })
    }
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"fanout": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "fanout question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "start" => {
            if num(a.get("count")) > 0.0 {
                json!({ "v": "running" })
            } else if !truthy(a.get("local")) || !truthy(a.get("peer")) {
                json!({ "v": "noIds" })
            } else {
                let rooms = list(&a, "rooms")?;
                json!({ "v": "go", "shown": val(rooms.first()), "share": rooms.len() > 1 })
            }
        }
        "media" => {
            let first = num(a.get("index")) == 0.0;
            if !truthy(a.get("present")) {
                json!(if first && truthy(a.get("shared")) { "stopOriginal" } else { "none" })
            } else if !truthy(a.get("shared")) {
                json!("none")
            } else {
                json!(if first { "original" } else { "clone" })
            }
        }
        "cancelLeft" => json!({ "routeOff": num(a.get("count")) == 0.0 }),
        "opens" => {
            let act = a.get("action");
            json!(!(is(act, "hangup") || is(act, "answer") || is(act, "ringing") || is(act, "accepted")))
        }
        "keepOr" => {
            let cur = a.get("current");
            if truthy(cur) { val(cur) } else { val(a.get("room")) }
        }
        "effective" => val(effective(a.get("primary"), a.get("provisional"))),
        "recompute" => recompute(a.get("primary"), list(&a, "rows")?, a.get("last")),
        "others" => {
            let winner = a.get("winner").cloned().unwrap_or(Jv::Null);
            Value::Array(list(&a, "rooms")?.iter().filter(|r| !r.strict_eq(&winner)).map(Jv::to_value).collect())
        }
        "surface" => {
            let same = match (a.get("state"), a.get("last")) {
                (Some(s), Some(l)) => s.strict_eq(l),
                (None, None) => true,
                _ => false,
            };
            let clear = is(a.get("state"), "idle") || is(a.get("state"), "ended");
            json!({ "emit": !same, "clear": !same && clear })
        }
        "rooms" => {
            let p = a.get("primary");
            if truthy(p) { json!([val(p)]) } else { Value::Array(list(&a, "rooms")?.iter().map(Jv::to_value).collect()) }
        }
        "ringing" => {
            let ringing = list(&a, "flags")?.iter().any(Jv::truthy);
            let last = matches!(a.get("last"), Some(Jv::Bool(true)));
            json!({ "ringing": ringing, "emit": ringing != last })
        }
        "ownEnd" => json!(!(is(a.get("last"), "idle") && num(a.get("count")) == 0.0)),
        "pendingRooms" => {
            let rooms = list(&a, "rooms")?;
            match a.get("room").filter(|r| r.truthy()) {
                Some(r) => Value::Array(rooms.iter().filter(|x| x.strict_eq(r)).map(Jv::to_value).collect()),
                None => Value::Array(rooms.iter().map(Jv::to_value).collect()),
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
