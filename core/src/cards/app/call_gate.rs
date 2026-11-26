//! The live line's call gate and its dedupe (4931g), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`dispatchCallSignal`, `isNewCallSignal`,
//! `noteCallFrameOpened`, `noteCallFrameUnopened`, `noteCallSendHeld`,
//! `sendCallSignal`; 448bs/454ar/454cn/538x/666d/3721/4881). Asked as card
//! App part `callgate`:
//!
//! * **an incoming call signal** (`inbound`): from a pair room's peer the
//!   calls rule may drop it (`shouldDropIncomingFrom`, asked as a fact; a
//!   lookup that throws lets it pass); an offer before the proven session
//!   stands is dropped without burning its nonce (666d) — the caller
//!   resends it; a nonce seen on the room is a twin (448bs) — a signal
//!   without one (an old client) always passes; the nonce window holds 128
//!   per room, the oldest giving way; a new offer that is no restart stops
//!   our echo of an earlier decline (4881);
//! * **a relay copy's twin** (`opened`, `unopened`, `unopenedLog`, 3721):
//!   a sealed frame is known by its last 48 units; 64 are kept per room; a
//!   relay copy that did not open waits 3 s for its data-channel twin; still
//!   unopened, the first three are said in full, then every tenth;
//! * **an outgoing call signal** (`sendWay`, `sendDone`, 454cn/538x): only
//!   over the proven session, never over the unproven ECDH line (fail
//!   closed); sent when at least one way took it; without the relay it is
//!   said why;
//! * **the send-held note** (`held`, 3721): once per room, action and reason
//!   in 10 s, 64 kept.
//!
//! The maps, timers, the session load, the sealing, the sends and the call
//! trail stay on the web; the core answers from what the web holds.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callgate: {why}"))
}

/// 3721: how much of a sealed call frame tells it from another (its random tail).
pub const FRAME_TAIL: usize = 48;
/// 3721: the opened frames kept per room.
pub const OPENED_MAX: usize = 64;
/// 3721: how long a relay copy waits for its data-channel twin (ms).
pub const TWIN_MS: u64 = 3_000;
/// 448bs: the nonces kept per room (a call carries ~15 signals).
pub const NONCES_MAX: usize = 128;
/// 3721: one send-held note per room, action and reason in this window (ms).
pub const HELD_WINDOW_MS: f64 = 10_000.0;
/// 3721: the send-held notes kept.
pub const HELD_MAX: usize = 64;

/// `raw.slice(-48)`.
fn tail(u: &[u16]) -> U16 {
    u[u.len().saturating_sub(FRAME_TAIL)..].to_vec()
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn text(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(u)) => Some(u.clone()),
        _ => None,
    }
}

fn truthy(a: &Jv, k: &str) -> bool {
    a.get(k).is_some_and(Jv::truthy)
}

/// What becomes of an incoming call signal.
fn inbound(a: &Jv) -> Value {
    let f = a.get("f");
    let fact = |k: &str| f.and_then(|f| f.get(k));
    // 454ar: the calls rule for a pair room's peer.
    let me = text(a.get("me")).unwrap_or_default();
    let room = text(a.get("room")).unwrap_or_default();
    let peer = if !me.is_empty() && room.contains(&(b':' as u16)) {
        room.split(|&u| u == b':' as u16).find(|p| *p != &me[..]).filter(|p| !p.is_empty()).map(<[u16]>::to_vec)
    } else {
        None
    };
    if let Some(peer) = peer {
        if !fact("threw").is_some_and(Jv::truthy) {
            match fact("dropFrom") {
                None => return json!({ "need": ["dropFrom"], "peer": lossy(&peer) }),
                Some(d) if d.truthy() => return json!({ "v": "drop" }),
                _ => {}
            }
        }
    }
    let offer = a.get("action").is_some_and(|x| x.is_str("offer"));
    // 666d: an offer before the proven session is dropped, its nonce not burnt.
    if offer && !truthy(a, "session") {
        return json!({ "v": "unproven" });
    }
    // 448bs: the dedupe, only for what is delivered.
    let nonce = a.get("nonce").filter(|n| n.truthy());
    let (add, evict) = match nonce {
        None => (false, false),
        Some(_) => {
            let Some(seen) = fact("seen") else { return json!({ "need": ["seen", "size"] }) };
            if seen.truthy() {
                return json!({ "v": "twin" });
            }
            let size = match fact("size") {
                Some(Jv::Num(n)) => *n,
                _ => 0.0,
            };
            (true, size + 1.0 > NONCES_MAX as f64)
        }
    };
    json!({ "v": "deliver", "add": add, "evict": evict, "stopEcho": offer && !truthy(a, "restart") })
}

/// `{"callgate": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "call gate question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "inbound" => inbound(&a),
        "opened" => match text(a.get("raw")) {
            // `typeof raw !== 'string'`: nothing is kept.
            None => Value::Null,
            Some(raw) => {
                let count = match a.get("count") {
                    Some(Jv::Num(n)) => *n,
                    _ => 0.0,
                };
                json!({ "tail": Jv::Str(tail(&raw)).text(), "shift": count + 1.0 > OPENED_MAX as f64 })
            }
        },
        "unopened" => {
            let raw = text(a.get("raw")).unwrap_or_default();
            // `err instanceof Error ? (err.name !== 'Error' ? err.name : err.message) : String(err)`, cut to 60.
            let why = match (a.get("isError").is_some_and(Jv::truthy), text(a.get("name")), text(a.get("message")), text(a.get("text"))) {
                (true, Some(n), _, _) if n != crate::jsv::jv::u16s("Error") => n,
                (true, _, Some(msg), _) => msg,
                (_, _, _, Some(t)) => t,
                _ => Vec::new(),
            };
            json!({ "tail": Jv::Str(tail(&raw)).text(), "why": Jv::Str(why[..why.len().min(60)].to_vec()).text(), "waitMs": TWIN_MS })
        }
        "unopenedLog" => {
            let n = match a.get("n") {
                Some(Jv::Num(n)) => *n,
                _ => 0.0,
            };
            json!(n <= 3.0 || n % 10.0 == 0.0)
        }
        "sendWay" => json!(if truthy(&a, "session") { "signal" } else if truthy(&a, "key") { "ecdh" } else { "none" }),
        "sendDone" => {
            let (relayed, direct) = (truthy(&a, "relayed"), truthy(&a, "direct"));
            let held = if relayed { Value::Null } else if direct { json!("nur direkt, Notweg-Raum nicht verbunden") } else { json!("kein Weg offen") };
            json!({ "ok": relayed || direct, "held": held })
        }
        "held" => {
            let now = match a.get("now") {
                Some(Jv::Num(n)) => *n,
                _ => 0.0,
            };
            let last = match a.get("last") {
                Some(Jv::Num(n)) => *n,
                _ => 0.0,
            };
            if now - last < HELD_WINDOW_MS {
                return Ok(json!({ "note": false }));
            }
            let size = match a.get("size") {
                Some(Jv::Num(n)) => *n,
                _ => 0.0,
            };
            // The size after setting the key: a new key adds one.
            let after = if a.get("known").is_some_and(Jv::truthy) { size } else { size + 1.0 };
            json!({ "note": true, "evict": after > HELD_MAX as f64 })
        }
        "heldKey" => {
            let mut k = text(a.get("room")).unwrap_or_default();
            for part in ["action", "why"] {
                k.push(b'|' as u16);
                k.extend(crate::cards::app::gossip::to_str(a.get(part)));
            }
            Value::String(Jv::Str(k).text())
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
