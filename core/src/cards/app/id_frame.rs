//! The live line's id frame (4931h), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`processIdFrame`, `sendIdHandshake`,
//! `idNameVisibleTo`, the `id_relay` hold, `reintroduceOverOlmWedge` and the
//! Olm restart throttle; 374-A/379e/381/454ax/538/550y/802/2943/3207/3301/
//! 3309/4703p/4703s). Asked as card App part `idframe`:
//!
//! * **what an introduction may change** (`take`): nothing before its key
//!   proves its id (self-certifying, asked as a fact — only when it carries
//!   an id and a key); it reaches the contact store only from the pair
//!   room's own peer and with a name or the word that the name is withheld
//!   (a withheld name stands as none, 2943 K MED 2); the key is learned, the
//!   capabilities and the live bundle are taken, the MLS key packages are
//!   stored only when the claimed id is the room's peer (or the room names
//!   none); a withheld name drops the cached one;
//! * **how an introduction leaves** (`send`, 538/550y/3207/4703p): over
//!   exactly one way — the open data channel, else the room's relay —, never
//!   without a line key or the own introduction; the name only sealed on the
//!   proven (Olm) line, asked per recipient (`nameVisible`) unless it goes
//!   as a further identity; over ECDH to a peer stuck outside Olm as a first
//!   contact (no name, the line's own name debt left alone);
//! * **whether the peer may see my name** (`nameVisible`, 2943 K MED 2): my
//!   own account's devices always; a pair room's peer as a contact, a room
//!   without one as a new contact (the „personal" field); fails closed;
//! * **a relayed introduction without a key** (`relayHold`, 3309): held, at
//!   most 4 per line, until the key is there;
//! * **ICE candidates before the answer** (`iceHold`, 538/5399): held until
//!   the remote description stands, at most 64 per line; a further one
//!   pushes out the oldest — the peer's own candidates, so a peer that sends
//!   more only loses its own first ones, and the end-of-candidates mark and
//!   the late TURN relay candidates (538) stay;
//! * **the Olm reintroduction** (`reintro`, `restart`, 4703p/4703s): at most
//!   once a minute per line;
//! * **the Olm message type the peer chose** (`olmType`, `olmFailed`,
//!   `olmRead`, 1852/5034c/4703s/4931aj): a pre-key message (type 0) grants
//!   the peer's first use before it is read and notes that the peer opened
//!   a session once it was; of the frames that are not read, a stale key
//!   sends the introduction again, a normal message (type 1) no session of
//!   ours opens may start the repair, and both a missing session and an
//!   untrusted sender are logged; a read frame flushes what waited the first
//!   time on the line or when the peer started over;
//! * **a verified bundle with Olm keys** (`bundleOlm`, 3534e): moves a line
//!   that is not on Olm yet to Olm;
//! * **the receive care** (5984f, `src/app/lib/rx-care.ts`): its numbers
//!   (`rxNumbers`); an Olm frame whose mark the line knows is a twin before
//!   the decryption, after a failed one only when no session opened it
//!   (`olmTwin`, 5464c), and the oldest marks past the kept count go
//!   (`olmMarks`); a frame of the page's identity waits for its store
//!   (`storeWait`, 1852); the store is asked for a line's session only when
//!   none stands, a store does and no lookup missed moments ago
//!   (`sessionLookup`); the introduction goes again on an open channel still
//!   unchecked, or with the owed name once the line is Olm (`idAgain`,
//!   502a/3207); a frame is taken only on a standing line with a key or
//!   opened already (`rxEnter`), and its readers go in their order
//!   (`rxBranch`, 4931aa/ae/ad).

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("idframe: {why}"))
}

/// 3309: relayed introductions held per line while its key is missing.
pub const RELAY_HOLD_MAX: f64 = 4.0;
/// 538/5399: ICE candidates held per line before the remote description.
/// A real peer sends some ten to thirty per handshake (host per interface,
/// server-reflexive, TURN over UDP/TCP/TLS); 64 leaves room for that twice
/// and keeps a peer from growing this device's memory without limit.
pub const ICE_HOLD_MAX: f64 = 64.0;
/// 4703p/4703s: one Olm reintroduction per line in this window (ms).
pub const REINTRO_EVERY_MS: f64 = 60_000.0;

/// 1852: how long an Olm frame that came before the identity store waits for it (ms).
pub const STORE_WAIT_MS: u64 = 30_000;
/// 2943 (G MED 1): upper bound for one frame handler before the next frame is taken (ms).
pub const RX_STEP_MAX_MS: u64 = 15_000;
/// 5464c: Olm frames' marks kept per line — a handshake's twenty-odd ICE candidates twice over.
pub const OLM_OPENED_KEPT: f64 = 64.0;
/// Call quick start: a session lookup that found nothing is not asked again this soon (ms).
pub const SESSION_MISS_MS: f64 = 3_000.0;

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn truthy(a: &Jv, k: &str) -> bool {
    a.get(k).is_some_and(Jv::truthy)
}

fn num(a: &Jv, k: &str) -> Option<f64> {
    match a.get(k) {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `peerForRoom(room) || deviceId` compared with the claimed id.
fn is_peer(a: &Jv, device: &Jv) -> bool {
    let peer = a.get("peer").filter(|p| p.truthy()).unwrap_or(device);
    peer.strict_eq(device)
}

/// What an introduction may change.
fn take(a: &Jv) -> Value {
    let device = a.get("deviceId").cloned().unwrap_or(Jv::Null);
    let has_device = device.truthy();
    let has_key = truthy(a, "hasKey");
    // 454ax: the proof, only for an introduction that carries an id and a key.
    let certified = if has_device && has_key {
        match a.get("f").and_then(|f| f.get("selfCert")) {
            None => return json!({ "need": ["selfCert"] }),
            Some(c) => c.truthy(),
        }
    } else {
        false
    };
    let withheld = truthy(a, "nameWithheld");
    // 2943 (C MED 11): the contact only from the pair room's own peer.
    let intro_peer = a.get("peer").filter(|p| !matches!(p, Jv::Null));
    let contact = certified && has_device && (truthy(a, "hasName") || withheld) && has_key && intro_peer.is_some_and(|p| p.strict_eq(&device));
    let own_peer = has_device && is_peer(a, &device);
    json!({
        "contact": contact,
        "noName": contact && withheld,
        "learnKey": certified && has_device && has_key && own_peer,
        "dropName": withheld,
        "caps": certified && has_device && own_peer,
        "bundle": truthy(a, "hasBundle") && has_device && has_key && truthy(a, "hasStore") && own_peer,
        "keyPackages": num(a, "keyPackages").is_some_and(|n| n > 0.0) && has_device && own_peer,
    })
}

/// How an introduction leaves.
fn send(a: &Jv) -> Value {
    let channel = truthy(a, "channelOpen");
    let relay = truthy(a, "wsOpen");
    if !channel && !relay {
        return json!({ "go": false });
    }
    if (!truthy(a, "hasKey") && !truthy(a, "hasSession")) || !truthy(a, "hasPayload") {
        return json!({ "go": false });
    }
    let ecdh = a.get("via").is_some_and(|v| v.is_str("ecdh"));
    let over_signal = truthy(a, "hasSession") && !ecdh;
    let via_given = a.get("via").is_some_and(|v| !matches!(v, Jv::Null));
    json!({
        "go": true,
        "overSignal": over_signal,
        // 3207: the line's own introduction owes the name when it does not go sealed on Olm.
        "owed": if via_given { Value::Null } else { json!(!over_signal) },
        "askName": over_signal && !truthy(a, "own"),
        "seal": if ecdh { "ecdh" } else { "line" },
        "path": if channel { "channel" } else { "relay" },
    })
}

/// Whether the peer may see my name: asks for the facts it needs.
fn name_visible(a: &Jv) -> Value {
    let f = a.get("f");
    let fact = |k: &str| f.and_then(|f| f.get(k));
    if fact("threw").is_some_and(Jv::truthy) {
        return json!({ "v": false });
    }
    let Some(peer) = fact("peer") else { return json!({ "need": ["peer"] }) };
    if !peer.truthy() {
        return match fact("newPersonal") {
            None => json!({ "need": ["newPersonal"] }),
            Some(v) => json!({ "v": v.truthy() }),
        };
    }
    match fact("ownDevice") {
        None => return json!({ "need": ["ownDevice"] }),
        Some(v) if v.truthy() => return json!({ "v": true }),
        _ => {}
    }
    match fact("contactPersonal") {
        None => json!({ "need": ["contactPersonal"], "peer": lossy(peer.as_str().unwrap_or(&[])) }),
        Some(v) => json!({ "v": v.truthy() }),
    }
}

/// `{"idframe": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "id frame question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "take" => take(&a),
        "send" => send(&a),
        "nameVisible" => name_visible(&a),
        "relayHold" => {
            if truthy(&a, "hasKey") || truthy(&a, "hasSession") {
                json!("process")
            } else if num(&a, "held").unwrap_or(0.0) < RELAY_HOLD_MAX {
                json!("hold")
            } else {
                json!("drop")
            }
        }
        // 5399: how many of the oldest held candidates go before the next is held.
        "iceHold" => {
            let held = num(&a, "held").filter(|n| n.is_finite() && *n > 0.0).unwrap_or(0.0).floor();
            json!((held + 1.0 - ICE_HOLD_MAX).max(0.0) as u64)
        }
        "reintro" => {
            if !truthy(&a, "olmLine") || !truthy(&a, "hasKey") {
                return Ok(json!(false));
            }
            let at = num(&a, "at").filter(|t| *t != 0.0);
            json!(at.is_none_or(|t| num(&a, "now").unwrap_or(0.0) - t >= REINTRO_EVERY_MS))
        }
        "olmType" => json!({ "preKey": matches!(a.get("type"), Some(Jv::Num(n)) if *n == 0.0) }),
        "olmFailed" => {
            let e = |k: &str| a.get("error").is_some_and(|x| x.is_str(k));
            let normal = matches!(a.get("type"), Some(Jv::Num(n)) if *n == 1.0);
            json!({ "reintroduce": e("stale"), "repair": e("noSession") && normal, "log": e("noSession") || e("untrusted") })
        }
        "olmRead" => json!({ "flush": truthy(&a, "converged") || truthy(&a, "restarted") }),
        "bundleOlm" => json!({ "choose": truthy(&a, "verifiedOlm") && !truthy(&a, "onOlm") }),
        "restart" => {
            let at = num(&a, "at").filter(|t| *t != 0.0);
            json!(at.is_none_or(|t| num(&a, "now").unwrap_or(0.0) - t >= REINTRO_EVERY_MS))
        }
        // 5984f: the receive care.
        "rxNumbers" => json!({ "storeWaitMs": STORE_WAIT_MS, "rxStepMaxMs": RX_STEP_MAX_MS, "olmOpenedKept": OLM_OPENED_KEPT as u64, "sessionMissMs": SESSION_MISS_MS as u64 }),
        "olmTwin" => {
            let failed = a.get("failed").filter(|f| !matches!(f, Jv::Null));
            json!(truthy(&a, "seen") && failed.is_none_or(|f| f.is_str("noSession")))
        }
        "olmMarks" => json!((num(&a, "kept").unwrap_or(0.0) - OLM_OPENED_KEPT).max(0.0) as u64),
        "storeWait" => json!(!truthy(&a, "own") && !truthy(&a, "store")),
        "sessionLookup" => {
            if truthy(&a, "session") || !truthy(&a, "store") {
                return Ok(json!(false));
            }
            json!(!num(&a, "missAgoMs").is_some_and(|ms| ms < SESSION_MISS_MS))
        }
        "idAgain" => {
            if a.get("why").is_some_and(|w| w.is_str("name")) {
                json!(truthy(&a, "nameOwed") && truthy(&a, "session"))
            } else {
                json!(truthy(&a, "channelOpen") && !truthy(&a, "session"))
            }
        }
        "rxEnter" => json!(!truthy(&a, "destroyed") && (truthy(&a, "opened") || truthy(&a, "key") || truthy(&a, "session"))),
        "rxBranch" => json!(if truthy(&a, "packet") {
            "packet"
        } else if truthy(&a, "rest") {
            "rest"
        } else if truthy(&a, "signal") {
            "signal"
        } else {
            "type"
        }),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
