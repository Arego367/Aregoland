//! The outgoing call-signal queue of a 1:1 call (4932s), moved into the core
//! from `src/app/lib/call-manager.ts` (`enqueueSignal`, `flushOutgoing`,
//! `resendOfferNow`, `resendAnswerNow`, `resendOwnIceNow`, the own
//! candidates of `onicecandidate`; 538af/750/4880/4963). Asked as card App
//! part `callqueue`:
//!
//! * **the flush** (`flushGo`, `sent`, `retry`, 750): one flush at a time and
//!   only once the line can send; signals go in order — the head stays when
//!   the line refuses it (the channel says „open" before its encryption
//!   stands); while anything is left and the call is neither idle nor ended,
//!   the flush comes again after 400 ms;
//! * **the resends** (`resend`, 538af/4880/4963): the held offer (or answer)
//!   and the own candidates once more, each only when it is not queued yet;
//!   after the ring (`after`: the callee's answer resend, the caller's own
//!   candidates) a candidate goes again as a new signal (`fresh`, 6169): the
//!   far end burns a signal's nonce on the way in, so a copy with the same
//!   nonce never reaches its call again when the first one was lost behind
//!   the line (diagnosis #385/#386, 08.12: the callee had one of the
//!   caller's candidates, its path stayed „new"). A candidate twice is
//!   harmless; a ringing resend keeps its nonce (the offer's doubles);
//! * **which list keeps an own candidate** (`keepIce`): while ringing the
//!   ringing list (the offer's resend); afterwards the caller's still there,
//!   at most 64; the callee's in the answer's list, at most 64.
//!
//! The signals, the queue and the timer stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// 750: the flush comes again after this long while something is left (ms).
pub const FLUSH_RETRY_MS: u32 = 400;
/// 4880/4963: own candidates kept for a resend after the ring.
pub const ICE_KEEP_MAX: f64 = 64.0;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callqueue: {why}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn num(a: &Jv, k: &str) -> Result<f64, CoreError> {
    match a.get(k) {
        Some(Jv::Num(n)) => Ok(*n),
        _ => Err(bad(format!("`{k}` is no number"))),
    }
}

fn flags(a: &Jv, k: &str) -> Result<Vec<bool>, CoreError> {
    match a.get(k) {
        Some(Jv::Arr(l)) => Ok(l.iter().map(Jv::truthy).collect()),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"callqueue": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "callqueue question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "flushGo" => json!(!truthy(a.get("flushing")) && truthy(a.get("canSend"))),
        "sent" => json!(truthy(a.get("ok"))),
        "retry" => {
            let over = is(a.get("state"), "idle") || is(a.get("state"), "ended");
            if num(&a, "left")? > 0.0 && !over { json!(FLUSH_RETRY_MS) } else { Value::Null }
        }
        "resend" => {
            // `if (!held) return; if (!queued(held)) enqueue(held); for (ice) if (!queued(ice)) enqueue(ice)`
            let ice: Vec<usize> = flags(&a, "iceQueued")?.iter().enumerate().filter(|(_, q)| !**q).map(|(i, _)| i).collect();
            // 6169: after the ring each candidate goes as a new signal.
            let fresh = truthy(a.get("after"));
            match a.get("held") {
                Some(Jv::Bool(false)) => json!({ "held": false, "ice": [], "fresh": false }),
                Some(Jv::Bool(true)) => json!({ "held": !truthy(a.get("heldQueued")), "ice": ice, "fresh": fresh }),
                // the own candidates alone (`resendOwnIceNow`)
                _ => json!({ "held": false, "ice": ice, "fresh": fresh }),
            }
        }
        "keepIce" => {
            if is(a.get("state"), "ringing") {
                json!("ringing")
            } else if truthy(a.get("caller")) {
                json!(if num(&a, "ringing")? < ICE_KEEP_MAX { "ringing" } else { "none" })
            } else {
                json!(if num(&a, "answer")? < ICE_KEEP_MAX { "answer" } else { "none" })
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
