//! The live line's last deciding branches (4931ae), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`handleFrame`; 802/1039b/1490af/1758l/3005x).
//! Asked as card App part `restrx`, question `frame`:
//!
//! * `delivery_state_request` (802): the `since` the sender names, a number,
//!   else none; `delivery_state`: only a numeric `maxSeq`;
//! * `moment_start`: an id and a safe whole chunk count from 0; without
//!   chunks the moment is filed at once; with chunks whose medium this device
//!   holds back (asked as a fact) it is filed without it, acknowledged, and
//!   the hold goes back to the sender when the head named its send (1490af);
//!   with chunks otherwise its buffer takes it (3005x); the receipt id as it
//!   came whenever it is set (1758l);
//! * `moment_media_hold`: only a send of mine with a text id that runs on
//!   this very line (asked as a fact) is held;
//! * `moment_media_request`: a text moment id;
//! * `family_group`: retired (1039b), dropped — never shown as chat.
//!
//! Any other envelope type is `other`. The handlers, the held media, my sends
//! and the receipt stay on the web.
//!
//! The room's signal frames (4931ak, `handleSignal`; 538/550y/680/2912w/
//! 3309/448bs), one question each:
//!
//! * `presence`: a frame of the room says the other side is there — an
//!   offer, a reoffer, a candidate, and an answer only while a connection
//!   stands — even when its contents are refused;
//! * `reoffer`: answered only by the pair's initiator and not while its own
//!   fresh build runs (glare, and a bound on reoffer spam);
//! * `answer`: taken only to an offer of ours still open (`have-local-offer`);
//! * `relayOpen`: a relayed call signal is opened only with a line key or
//!   session;
//! * `relayInner`: a relayed call is taken only as a call frame, a relayed
//!   introduction only as an introduction.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("restrx: {why}"))
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `isChunkCount(n, true)`: a safe whole number from 0.
fn chunk_count(v: Option<&Jv>) -> Option<f64> {
    num(v).filter(|n| n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 && *n >= 0.0)
}

fn frame(a: &Jv) -> Value {
    let t = a.get("t");
    let is = |k: &str| t.is_some_and(|t| t.is_str(k));
    let ignore = json!({ "v": "ignore" });
    let known = ["delivery_state_request", "delivery_state", "moment_start", "moment_media_hold", "moment_media_request", "family_group"];
    if !known.iter().any(|k| is(k)) {
        return json!({ "v": "other" });
    }
    if is("family_group") {
        return json!({ "v": "drop" });
    }
    let p = match a.get("text") {
        Some(Jv::Str(s)) => Jv::parse(&lossy(s)),
        _ => None,
    };
    // Not JSON, or `null` (destructured or read, it throws): nothing.
    let Some(p) = p.filter(|p| !matches!(p, Jv::Null)) else { return ignore };
    // Only an object has fields; a list or a value has none.
    let field = |k: &str| match &p {
        Jv::Obj(_) => p.get(k),
        _ => None,
    };
    let typed = |k: &str| field("_t").is_some_and(|x| x.is_str(k));
    if is("delivery_state_request") {
        return json!({ "v": "stateRequest", "since": num(field("since")) });
    }
    if is("delivery_state") {
        return match num(field("maxSeq")) {
            Some(n) => json!({ "v": "state", "maxSeq": n }),
            None => ignore,
        };
    }
    if is("moment_media_request") {
        return json!({ "v": if typed("moment_media_request") && matches!(field("momentId"), Some(Jv::Str(s)) if !s.is_empty()) { "mediaRequest" } else { "ignore" } });
    }
    let f = a.get("f");
    if is("moment_media_hold") {
        let Some(send @ Jv::Str(_)) = field("sendId").filter(|_| typed("moment_media_hold")) else { return ignore };
        // `momentSends.get(sendId) === roomId`: the line this send of mine runs on.
        return match f.and_then(|f| f.get("sendRoom")) {
            None => json!({ "need": ["sendRoom"], "sendId": send.text() }),
            Some(r) => json!({ "v": if a.get("room").is_some_and(|room| r.strict_eq(room)) { "hold" } else { "ignore" } }),
        };
    }
    // moment_start
    let id = field("momentId").filter(|i| i.truthy());
    let (Some(id), Some(total)) = (id, chunk_count(field("totalChunks")).filter(|_| typed("moment_start"))) else { return ignore };
    let ob = field("_ob").filter(|o| o.truthy()).map(Jv::text);
    if total <= 0.0 {
        return json!({ "v": "post", "ob": ob });
    }
    let held = match f.and_then(|f| f.get("held")) {
        None => {
            let mut k = crate::cards::app::gossip::to_str(a.get("room"));
            k.push(b'|' as u16);
            k.extend(crate::cards::app::gossip::to_str(Some(id)));
            return json!({ "need": ["held"], "key": Jv::Str(k).text() });
        }
        Some(h) => h,
    };
    if !held.truthy() {
        return json!({ "v": "buffered" });
    }
    json!({ "v": "held", "ob": ob, "hold": held.get("sendId").is_some_and(Jv::truthy) })
}

fn is(a: &Jv, k: &str, v: &str) -> bool {
    a.get(k).is_some_and(|x| x.is_str(v))
}

fn on(a: &Jv, k: &str) -> bool {
    a.get(k).is_some_and(Jv::truthy)
}

/// `{"restrx": {"q": "frame" | "presence" | "reoffer" | "answer" | "relayOpen" | "relayInner", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "line frame question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    match q.as_str() {
        "frame" => Ok(frame(&a)),
        "presence" => Ok(json!(["offer", "reoffer", "ice"].iter().any(|k| is(&a, "kind", k)) || (is(&a, "kind", "answer") && on(&a, "hasPc")))),
        "reoffer" => Ok(json!(on(&a, "initiator") && !on(&a, "fresh"))),
        "answer" => Ok(json!(is(&a, "state", "have-local-offer"))),
        "relayOpen" => Ok(json!(on(&a, "hasKey") || on(&a, "hasSession"))),
        "relayInner" => Ok(json!(match a.get("via") {
            Some(Jv::Str(v)) => a.get("t").is_some_and(|t| matches!(t, Jv::Str(x) if x == v)),
            _ => false,
        })),
        other => Err(bad(format!("no question `{other}`"))),
    }
}
