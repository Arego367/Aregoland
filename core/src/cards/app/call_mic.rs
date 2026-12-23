//! The microphone watch of a 1:1 call (4932r), moved into the core from
//! `src/app/lib/call-manager.ts` (today `call-mic.ts`, one for all calls, 6831; 5219, as the
//! house call's 5204). Asked as card App part `callmic`:
//!
//! * **when a muted microphone is replaced** (`graceMs`, `look`): a track
//!   that went mute is looked at again after 1.5 s; it is replaced only for
//!   the same call (its setup token), while the call is neither idle nor
//!   ended, while the track is still muted and live — or ended (6062: iOS
//!   ended the capture after a CallKit report) — and still the call's
//!   microphone; a hidden page may lose the microphone by rule, so it is
//!   looked at again when the page shows;
//! * **how often** (`again`): at most 3 fresh microphones per call;
//! * **which sender takes the new track** (`sender`): the one that sent the
//!   old track, else the first transceiver whose track (sent, else
//!   received) is audio.
//!
//! The tracks, the timers and the page events stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::{num_value, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// 5219: how long a muted microphone may stay so before the call takes a fresh one (ms).
pub const MIC_MUTE_GRACE_MS: u32 = 1_500;
/// 5219: fresh microphones per call at most.
pub const MIC_AGAIN_MAX: f64 = 3.0;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callmic: {why}"))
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

/// `{"callmic": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "callmic question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "graceMs" => json!(MIC_MUTE_GRACE_MS),
        "look" => {
            let over = is(a.get("state"), "idle") || is(a.get("state"), "ended");
            // 6062: lost = muted while live, or ended (iOS ended the capture after a CallKit report).
            let ended = is(a.get("ready"), "ended");
            let lost = ended || (truthy(a.get("muted")) && is(a.get("ready"), "live"));
            if !truthy(a.get("sameCall")) || over || !lost || !truthy(a.get("current")) {
                json!("stop")
            } else if truthy(a.get("hidden")) {
                json!("waitVisible")
            } else {
                json!("take")
            }
        }
        "again" => {
            let tries = match a.get("tries") {
                Some(Jv::Num(n)) => *n,
                _ => return Err(bad("`tries` is no number".into())),
            };
            json!(!(tries >= MIC_AGAIN_MAX))
        }
        "sender" => {
            if let Some(Jv::Num(i)) = a.get("oldSender") {
                json!({ "sender": num_value(*i) })
            } else {
                let kinds = match a.get("kinds") {
                    Some(Jv::Arr(l)) => l,
                    _ => return Err(bad("`kinds` is no list".into())),
                };
                // `(t.sender.track?.kind ?? t.receiver.track?.kind) === 'audio'`
                let kind = |k: &Jv| match k.get("sent") {
                    None | Some(Jv::Null) => k.get("recv").is_some_and(|r| r.is_str("audio")),
                    Some(s) => s.is_str("audio"),
                };
                kinds.iter().position(kind).map_or(Value::Null, |i| json!({ "tx": i }))
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
