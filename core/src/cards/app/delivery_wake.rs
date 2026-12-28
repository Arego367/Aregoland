//! Who is woken and how, part 1 — card 0's part `delivery` (4454f, start
//! module; card 0 0.134.8): the rules of `wake-target-chat.ts` and
//! `pair-knock.ts`.
//!
//! * `wakeKeys` — the keys a wake-up about one chat is tagged with: a group's
//!   id and its room; a 1:1 chat's pair room and the pair rooms with every
//!   device of the contact (the platform names those rooms once the core has
//!   named the peer: `{"needs": peer}`);
//! * `wakePick` — of the chats the tags hit, the one a tap opens: exactly one,
//!   and not a hidden conversation's;
//! * `knockRoom` — the pair room a server knock (`pair_knock`, card 4.12) is
//!   about, or none (no device id, no own id, myself);
//! * `knockKept` — whether this device keeps that room without the knock (a
//!   chat in it, a sender it knows, a vouched group co-member);
//! * `knockVerdict` — what one knock does: a blocked sender is ignored, a room
//!   held for a knock is held again, an open or kept room is refreshed, more
//!   than [`PAIR_KNOCK_MAX_OPEN`] knock-only rooms are refused, else the room is
//!   opened for [`PAIR_KNOCK_HOLD_MS`];
//! * `knockNames` — the two numbers, for the callers that name them;
//! * 5987f `wakeBackPeer` — the peer a wake-back goes to: the other side of a
//!   pair room, not empty, never myself;
//! * 5987f `wakeWay` — how a wake-up names its pair room: in clear (the web
//!   push), by the veiled token (`rn` with `rt`, the Google push), or not at all;
//! * 5987f `wakeNonceStep` — a wake-up's copies (the shell hands one on
//!   several times, in bursts): one whose nonce is handled is done, one whose
//!   nonce is being resolved waits for that and counts as handled when it
//!   found a room, one without a nonce is resolved plainly, else freshly.
//!
//! The tag hashing, the line, the timers and the readings of other cards
//! (chats, contacts, blocks, groups, hidden identities) stay the platform's and
//! come in as named inputs (card 0.134 „Rules of other cards"). Every answer is
//! JSON text.

use serde_json::Value;

use crate::formats::account::is_device_id;
use crate::js::{js_num, js_str};
use crate::transport::delivery::wake_series as ws;
use crate::transport::delivery::wake_back::{grace_ms, peer_of, should_wake_back, Arm, Request, Result_, Send, WakeBack};
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

pub const PAIR_KNOCK_HOLD_MS: i64 = 90_000;
pub const PAIR_KNOCK_MAX_OPEN: i64 = 8;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &O, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}

/// JavaScript's truthiness of a value the web holds.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `isGroupRoomId` (`room-id.ts`; card 4's `chats::is_group_room`, kept out of the start module): `group-…`, `fg-…`, `gb-…`.
fn is_group_room(room: &str) -> bool {
    room.starts_with("group-") || room.starts_with("fg-") || room.starts_with("gb-")
}

fn list(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| js_str(s)).collect::<Vec<_>>().join(","))
}

fn push(keys: &mut Vec<String>, k: &str) {
    if !keys.iter().any(|x| x == k) {
        keys.push(k.to_string());
    }
}

/// `wakeKeysOfChat(row, id, me)`; `peer_rooms`: the rooms of `resolveCallTargets(me, peer)`.
pub fn wake_keys(id: &str, row: Option<&O>, me: &str, peer_rooms: Option<&[String]>) -> Result<Vec<String>, String> {
    let room = row.and_then(|r| r.get("roomId")).and_then(Value::as_str).filter(|r| !r.is_empty());
    let mut keys = vec![];
    if is_group_room(id) || truthy(row.and_then(|r| r.get("isGroup"))) {
        push(&mut keys, id);
        if let Some(r) = room {
            push(&mut keys, r);
        }
        return Ok(keys);
    }
    if let Some(r) = room {
        push(&mut keys, r);
    }
    let peer = match row.and_then(|r| r.get("peerId")) {
        None | Some(Value::Null) => id.to_string(),
        Some(Value::String(p)) => p.clone(),
        Some(_) => String::new(),
    };
    if !me.is_empty() && !peer.is_empty() {
        let Some(rooms) = peer_rooms else { return Err(peer) };
        for r in rooms {
            push(&mut keys, r);
        }
    }
    Ok(keys)
}

/// The pair room `deriveRoomId(me, peer)` of a knock, when the knock counts.
pub fn knock_room(me: &str, peer: &Value) -> Option<String> {
    let Value::String(peer) = peer else { return None };
    if !is_device_id(peer) || me.is_empty() || peer == me {
        return None;
    }
    let (a, b) = if me <= peer.as_str() { (me, peer.as_str()) } else { (peer.as_str(), me) };
    Some(format!("{a}:{b}"))
}

/// What one knock does, from what the platform holds of the room.
pub fn knock_verdict(blocked: bool, held: bool, connected: bool, kept: bool, open: i64) -> &'static str {
    if blocked {
        "ignored"
    } else if held {
        "held"
    } else if connected || kept {
        "refreshed"
    } else if open >= PAIR_KNOCK_MAX_OPEN {
        "full"
    } else {
        "opened"
    }
}

pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "wakeKeys" => {
            only(o, &["q", "id", "row", "me", "peerRooms"], "wakeKeys")?;
            let row = match o.get("row") {
                None | Some(Value::Null) => None,
                Some(Value::Object(r)) => Some(r),
                _ => return Err(bad("row")),
            };
            let rooms: Option<Vec<String>> = match o.get("peerRooms") {
                None | Some(Value::Null) => None,
                Some(Value::Array(a)) => Some(a.iter().map(|r| r.as_str().map(str::to_string).ok_or_else(|| bad("peerRooms"))).collect::<Result<_, _>>()?),
                _ => return Err(bad("peerRooms")),
            };
            match wake_keys(&text(o, "id")?, row, &text(o, "me")?, rooms.as_deref()) {
                Ok(keys) => format!("{{\"keys\":{}}}", list(&keys)),
                Err(peer) => format!("{{\"needs\":{}}}", js_str(&peer)),
            }
        }
        "wakePick" => {
            only(o, &["q", "hidden"], "wakePick")?;
            let hidden = o.get("hidden").and_then(Value::as_array).ok_or_else(|| bad("hidden"))?;
            let hidden: Vec<bool> = hidden.iter().map(|h| h.as_bool().ok_or_else(|| bad("hidden"))).collect::<Result<_, _>>()?;
            match hidden.as_slice() {
                [false] => "0".to_string(),
                _ => "null".to_string(),
            }
        }
        "knockRoom" => {
            only(o, &["q", "me", "peer"], "knockRoom")?;
            match knock_room(&text(o, "me")?, o.get("peer").unwrap_or(&Value::Null)) {
                Some(r) => js_str(&r),
                None => "null".to_string(),
            }
        }
        "knockKept" => {
            only(o, &["q", "chatRoom", "unknown", "vouched"], "knockKept")?;
            // All three read first: a question missing one is refused, not decided early.
            let (chat, unknown, vouched) = (flag(o, "chatRoom")?, flag(o, "unknown")?, flag(o, "vouched")?);
            let kept = chat || !unknown || vouched;
            kept.to_string()
        }
        "knockVerdict" => {
            only(o, &["q", "blocked", "held", "connected", "kept", "open"], "knockVerdict")?;
            let open = o.get("open").and_then(Value::as_i64).filter(|n| *n >= 0).ok_or_else(|| bad("open"))?;
            js_str(knock_verdict(flag(o, "blocked")?, flag(o, "held")?, flag(o, "connected")?, flag(o, "kept")?, open))
        }
        "wakePeerOf" => {
            only(o, &["q", "room", "me"], "wakePeerOf")?;
            match peer_of(&text(o, "room")?, &text(o, "me")?) {
                Some(p) => js_str(&p),
                None => "null".to_string(),
            }
        }
        "wakeCandidates" => {
            // The rooms a wake-up may name: each once, a pair room only, never a blocked peer's.
            only(o, &["q", "rooms", "named"], "wakeCandidates")?;
            let rows = o.get("rooms").and_then(Value::as_array).ok_or_else(|| bad("rooms"))?;
            let mut out: Vec<String> = vec![];
            for r in rows {
                let r = r.as_object().ok_or_else(|| bad("rooms"))?;
                only(r, &["room", "blocked"], "a wake room")?;
                let blocked = flag(r, "blocked")?;
                let room = match r.get("room") {
                    None | Some(Value::Null) => continue,
                    Some(Value::String(s)) => s.clone(),
                    _ => return Err(bad("room")),
                };
                if room.is_empty() || !room.contains(':') || blocked {
                    continue;
                }
                if !out.contains(&room) {
                    out.push(room);
                }
            }
            let named = match o.get("named") {
                None | Some(Value::Null) => String::new(),
                Some(Value::String(s)) => s.clone(),
                _ => return Err(bad("named")),
            };
            let room = if !named.is_empty() && out.contains(&named) { named } else { String::new() };
            format!("{{\"candidates\":{},\"room\":{}}}", list(&out), js_str(&room))
        }
        "wakeRouting" => {
            only(o, &["q", "kind", "replayed"], "wakeRouting")?;
            let kind = match o.get("kind") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s.as_str()),
                _ => return Err(bad("kind")),
            };
            format!("{{\"wakeBack\":{},\"delivery\":{},\"graceMs\":{}}}", should_wake_back(kind), kind == Some("deliver"), js_num(grace_ms(flag(o, "replayed")?)))
        }
        "wakeBackPeer" => {
            // 5987f: the peer a wake-back goes to — a pair room's other side, not empty, never myself.
            only(o, &["q", "room", "me"], "wakeBackPeer")?;
            let me = text(o, "me")?;
            match peer_of(&text(o, "room")?, &me).filter(|p| !p.is_empty() && *p != me) {
                Some(p) => js_str(&p),
                None => "null".to_string(),
            }
        }
        "wakeWay" => {
            only(o, &["q", "room", "rn", "rt"], "wakeWay")?;
            let way = if truthy(o.get("room")) {
                "named"
            } else if truthy(o.get("rn")) && truthy(o.get("rt")) {
                "token"
            } else {
                "none"
            };
            js_str(way)
        }
        "wakeNonceStep" => {
            // `waited`: what the resolving copy found, once it is done (`null`: still at the door).
            only(o, &["q", "nonce", "seen", "running", "waited"], "wakeNonceStep")?;
            let step = match o.get("waited") {
                Some(Value::String(room)) => if room.is_empty() { "again" } else { "handled" },
                None | Some(Value::Null) => {
                    if truthy(o.get("nonce")) && flag(o, "seen")? {
                        "handled"
                    } else if truthy(o.get("nonce")) && flag(o, "running")? {
                        "wait"
                    } else if !truthy(o.get("nonce")) {
                        "plain"
                    } else {
                        "fresh"
                    }
                }
                _ => return Err(bad("waited")),
            };
            js_str(step)
        }
        "rwNames" => {
            only(o, &["q"], "rwNames")?;
            use crate::transport::delivery::resend_wake::{RESEND_COUNT_KEEP_MS, RESEND_KNOCKS_PER_ABSENCE, RESEND_SWEEP_MS, RESEND_WAKE_PER_MINUTE};
            format!("{{\"perMinute\":{RESEND_WAKE_PER_MINUTE},\"perAbsence\":{},\"keepMs\":{},\"sweepMs\":{}}}", js_num(RESEND_KNOCKS_PER_ABSENCE), js_num(RESEND_COUNT_KEEP_MS), js_num(RESEND_SWEEP_MS))
        }
        "knockNames" => {
            only(o, &["q"], "knockNames")?;
            format!("{{\"holdMs\":{PAIR_KNOCK_HOLD_MS},\"maxOpen\":{PAIR_KNOCK_MAX_OPEN}}}")
        }
        _ => return Ok(None),
    }))
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).ok_or_else(|| bad(k))
}

fn id(o: &O) -> Result<u64, CoreError> {
    o.get("id").and_then(Value::as_u64).ok_or_else(|| bad("id"))
}

fn arm_text(a: Option<Arm>) -> String {
    match a {
        Some(a) => format!("{{\"at\":{},\"ms\":{}}}", js_num(a.at), js_num(a.ms)),
        None => "null".to_string(),
    }
}

/// The wake-back's actions (`wb…`, 4454aw): its state lives in the part, one per page.
pub fn act(wb: &mut WakeBack, what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "wbRequest" => {
            only(o, &["op", "peer", "room", "blocked", "now", "delayMs"], "wbRequest")?;
            let delay = match o.get("delayMs") {
                None | Some(Value::Null) => 0.0,
                Some(_) => num(o, "delayMs")?,
            };
            match wb.request(&text(o, "peer")?, &text(o, "room")?, flag(o, "blocked")?, num(o, "now")?, delay) {
                Request::None => r#"{"go":"none"}"#.to_string(),
                Request::Now(id) => format!("{{\"go\":\"now\",\"id\":{id}}}"),
                Request::Later(id, ms) => format!("{{\"go\":\"later\",\"id\":{id},\"ms\":{}}}", js_num(ms)),
            }
        }
        "wbSend" => {
            only(o, &["op", "peer", "id", "now", "me", "reached"], "wbSend")?;
            let now = num(o, "now")?;
            let out = wb.send(&text(o, "peer")?, id(o)?, now, flag(o, "me")?, flag(o, "reached")?);
            match out {
                Send::None => r#"{"do":"none"}"#.to_string(),
                Send::Reached { room } => format!("{{\"do\":\"reached\",\"room\":{},\"arm\":{}}}", js_str(&room), arm_text(wb.arm(now))),
                Send::Drop { room, why, attempts } => format!("{{\"do\":\"drop\",\"room\":{},\"why\":{},\"attempts\":{attempts},\"arm\":{}}}", js_str(&room), js_str(why), arm_text(wb.arm(now))),
                // The platform makes the call, then asks `wbArm` (or `wbResult` when the call threw).
                Send::Send { room, attempt, unanswered } => format!(
                    "{{\"do\":\"send\",\"room\":{},\"attempt\":{attempt},\"unanswered\":{}}}",
                    js_str(&room),
                    unanswered.map_or("null".to_string(), |n| n.to_string())
                ),
            }
        }
        "wbResult" => {
            only(o, &["op", "peer", "id", "attempt", "result", "now"], "wbResult")?;
            let now = num(o, "now")?;
            let attempt = o.get("attempt").and_then(Value::as_u64).ok_or_else(|| bad("attempt"))? as u32;
            match wb.result(&text(o, "peer")?, id(o)?, attempt, &text(o, "result")?, now) {
                Result_::None => r#"{"do":"none"}"#.to_string(),
                Result_::Arrived => format!("{{\"do\":\"arrived\",\"arm\":{}}}", arm_text(wb.arm(now))),
                Result_::Drop { room, attempts } => format!("{{\"do\":\"drop\",\"room\":{},\"attempts\":{attempts},\"arm\":{}}}", js_str(&room), arm_text(wb.arm(now))),
                Result_::Retry { room, attempts } => format!("{{\"do\":\"retry\",\"room\":{},\"attempts\":{attempts},\"arm\":{}}}", js_str(&room), arm_text(wb.arm(now))),
            }
        }
        "wbDrain" => {
            only(o, &["op", "now"], "wbDrain")?;
            let now = num(o, "now")?;
            match wb.drain(now) {
                Some((peer, id)) => format!("{{\"peer\":{},\"id\":{id}}}", js_str(&peer)),
                None => format!("{{\"arm\":{}}}", arm_text(wb.arm(now))),
            }
        }
        "wbArm" => {
            only(o, &["op", "now"], "wbArm")?;
            format!("{{\"arm\":{}}}", arm_text(wb.arm(num(o, "now")?)))
        }
        "wbPace" => {
            only(o, &["op", "spacing", "perPeer", "block", "grace"], "wbPace")?;
            let opt = |k: &str| -> Result<Option<f64>, CoreError> {
                match o.get(k) {
                    None | Some(Value::Null) => Ok(None),
                    Some(_) => num(o, k).map(Some),
                }
            };
            wb.pace(num(o, "spacing")?, num(o, "perPeer")?, opt("block")?, opt("grace")?);
            "null".to_string()
        }
        "wbReset" => {
            only(o, &["op"], "wbReset")?;
            wb.reset();
            "null".to_string()
        }
        "wbNonce" => {
            only(o, &["op", "nonce"], "wbNonce")?;
            wb.nonce_handled(&text(o, "nonce")?).to_string()
        }
        "wbNonceDone" => {
            only(o, &["op", "nonce"], "wbNonceDone")?;
            wb.nonce_done(&text(o, "nonce")?);
            "null".to_string()
        }
        _ => return Ok(None),
    }))
}

/// The resend wakers of this page (`createResendWaker`, 4454ax), by id.
#[derive(Debug, Default)]
pub struct ResendWakers {
    next: u64,
    list: Vec<(u64, crate::transport::delivery::resend_wake::ResendWaker)>,
}

fn saves_text(saves: &[String]) -> String {
    format!("[{}]", saves.join(","))
}

fn flags(o: &O, k: &str) -> Result<Vec<bool>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_bool().ok_or_else(|| bad(k))).collect()
}

/// The resend wake's actions (`rw…`).
pub fn resend_act(ws: &mut ResendWakers, what: &str, o: &O) -> Result<Option<String>, CoreError> {
    use crate::transport::delivery::resend_wake::{Look, ResendWaker};
    if what == "rwNew" {
        only(o, &["op", "kept", "now"], "rwNew")?;
        let kept = match o.get("kept") {
            None | Some(Value::Null) => None,
            Some(Value::String(t)) => Some(crate::transport::delivery::json::js::parse(t).ok_or_else(|| bad("kept"))?),
            _ => return Err(bad("kept")),
        };
        ws.next += 1;
        ws.list.push((ws.next, ResendWaker::new(kept.as_ref(), num(o, "now")?)));
        return Ok(Some(format!("{{\"id\":{}}}", ws.next)));
    }
    if !what.starts_with("rw") || !["rwConsider", "rwTick", "rwLive", "rwKnocked", "rwSweepRooms", "rwSweepDone", "rwDrop"].contains(&what) {
        return Ok(None);
    }
    let wid = o.get("id").and_then(Value::as_u64).ok_or_else(|| bad("id"))?;
    if what == "rwDrop" {
        only(o, &["op", "id"], "rwDrop")?;
        ws.list.retain(|(i, _)| *i != wid);
        return Ok(Some("null".to_string()));
    }
    let w = &mut ws.list.iter_mut().find(|(i, _)| *i == wid).ok_or_else(|| bad("no such waker"))?.1;
    let mut saves = vec![];
    Ok(Some(match what {
        "rwConsider" => {
            only(o, &["op", "id", "rooms"], "rwConsider")?;
            let mut rows = vec![];
            for r in o.get("rooms").and_then(Value::as_array).ok_or_else(|| bad("rooms"))? {
                let r = r.as_object().ok_or_else(|| bad("rooms"))?;
                only(r, &["room", "target", "busy", "absent"], "a waiting room")?;
                let target = match r.get("target") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(t)) => Some(t.clone()),
                    _ => return Err(bad("target")),
                };
                rows.push((text(r, "room")?, target, flag(r, "busy")?, flag(r, "absent")?));
            }
            let looks: Vec<String> = w.consider(&rows).iter().map(|(t, r)| format!("[{},{}]", js_str(t), js_str(r))).collect();
            format!("[{}]", looks.join(","))
        }
        "rwTick" => {
            only(o, &["op", "id", "target", "now", "connected", "absent"], "rwTick")?;
            let look = w.tick(&text(o, "target")?, num(o, "now")?, flag(o, "connected")?, flag(o, "absent")?, &mut saves);
            format!("{{\"do\":\"{}\",\"saves\":{}}}", if look == Look::AskLive { "live" } else { "stop" }, saves_text(&saves))
        }
        "rwLive" => {
            only(o, &["op", "id", "target", "room", "now", "live", "nextDue"], "rwLive")?;
            match w.live(&text(o, "target")?, &text(o, "room")?, num(o, "now")?, flag(o, "live")?, num(o, "nextDue")?, &mut saves) {
                Look::Again(ms) => format!("{{\"do\":\"again\",\"ms\":{},\"saves\":{}}}", js_num(ms), saves_text(&saves)),
                Look::Knock(nth) => format!("{{\"do\":\"knock\",\"nth\":{},\"saves\":{}}}", js_num(nth), saves_text(&saves)),
                _ => format!("{{\"do\":\"stop\",\"saves\":{}}}", saves_text(&saves)),
            }
        }
        "rwKnocked" => {
            only(o, &["op", "id", "target", "nth", "answer", "after", "gap", "nextDue"], "rwKnocked")?;
            let ms = w.knocked(&text(o, "target")?, num(o, "nth")?, &text(o, "answer")?, num(o, "after")?, num(o, "gap")?, num(o, "nextDue")?, &mut saves);
            format!("{{\"ms\":{},\"saves\":{}}}", js_num(ms), saves_text(&saves))
        }
        "rwSweepRooms" => {
            only(o, &["op", "id", "now"], "rwSweepRooms")?;
            list(&w.sweep_rooms(num(o, "now")?))
        }
        "rwSweepDone" => {
            only(o, &["op", "id", "connected"], "rwSweepDone")?;
            match w.sweep_done(&flags(o, "connected")?) {
                Some(t) => format!("{{\"save\":{t}}}"),
                None => r#"{"save":null}"#.to_string(),
            }
        }
        _ => return Ok(None),
    }))
}

/// The wake series and the own devices' silent wakes of this page (3998f).
#[derive(Debug, Default)]
pub struct WakeSeries {
    book: ws::WakeBook,
    sync: ws::SyncWakes,
}

/// `null` = not known: the wake-up goes untagged.
fn chats(o: &O, k: &str) -> Result<ws::Chats, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => a.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect::<Result<_, _>>().map(Some),
        _ => Err(bad(k)),
    }
}

fn chats_text(c: &ws::Chats) -> String {
    c.as_ref().map_or("null".to_string(), |c| list(c))
}

fn catch_up_text(c: &ws::CatchUp) -> String {
    format!("{{\"target\":{},\"kind\":{},\"chats\":{}}}", js_str(&c.target), js_str(&c.kind), chats_text(&c.chats))
}

fn timer_text(t: ws::Timer) -> String {
    match t {
        ws::Timer::Keep => "\"keep\"".to_string(),
        ws::Timer::Clear => "\"clear\"".to_string(),
        ws::Timer::At(at) => js_num(at),
    }
}

fn snapshot_text(s: Option<ws::Snapshot>) -> String {
    s.map_or("null".to_string(), |s| {
        format!("{{\"sent\":{},\"held\":{},\"sinceFirstMs\":{},\"pauseNo\":{},\"inPause\":{}}}", s.sent, s.held, js_num(s.since_first_ms), s.pause_no, s.in_pause)
    })
}

/// A made-up series; a member left out is as in a fresh one.
fn made_up(o: &O) -> Result<ws::MadeUp, CoreError> {
    let s = o.get("series").and_then(Value::as_object).ok_or_else(|| bad("series"))?;
    only(s, &["firstAt", "lastAt", "lastAnyAt", "lastSoundAt", "paused", "lastChats", "lastChatKind", "lastChatAt"], "a series")?;
    let at = |k: &str| if s.contains_key(k) { num(s, k) } else { Ok(0.0) };
    Ok(ws::MadeUp {
        first_at: at("firstAt")?,
        last_at: at("lastAt")?,
        last_any_at: at("lastAnyAt")?,
        last_sound_at: at("lastSoundAt")?,
        paused: at("paused")? as u32,
        last_chats: if s.contains_key("lastChats") { Some(chats(s, "lastChats")?) } else { None },
        last_chat_kind: if s.contains_key("lastChatKind") { Some(text(s, "lastChatKind")?) } else { None },
        last_chat_at: at("lastChatAt")?,
    })
}

impl WakeSeries {
    pub fn query(&self, what: &str, o: &O) -> Result<Option<String>, CoreError> {
        Ok(Some(match what {
            "wsSeries" => {
                only(o, &["q", "target", "now"], "wsSeries")?;
                snapshot_text(self.book.snapshot(&text(o, "target")?, num(o, "now")?))
            }
            "wsNext" => {
                only(o, &["q", "target", "now"], "wsNext")?;
                js_num(self.book.next_for(&text(o, "target")?, num(o, "now")?))
            }
            "wsSpaceFree" => {
                only(o, &["q", "now"], "wsSpaceFree")?;
                self.book.space_free(num(o, "now")?).to_string()
            }
            "wsFields" => {
                only(o, &["q", "chats"], "wsFields")?;
                fields_text(ws::chat_fields(&chats(o, "chats")?))
            }
            "wsPauseHold" => {
                only(o, &["q", "series", "kind", "chats", "now", "flushed"], "wsPauseHold")?;
                js_num(made_up(o)?.pause_hold(&text(o, "kind")?, &chats(o, "chats")?, num(o, "now")?, flag(o, "flushed")?))
            }
            "wsRhythmHold" => {
                only(o, &["q", "series", "kind", "chats", "now", "leaving"], "wsRhythmHold")?;
                let (until, keep) = made_up(o)?.rhythm_hold(&text(o, "kind")?, &chats(o, "chats")?, num(o, "now")?, flag(o, "leaving")?);
                format!("{{\"until\":{},\"keep\":{keep}}}", js_num(until))
            }
            "wsSyncFresh" => {
                only(o, &["q", "stampedAt", "now"], "wsSyncFresh")?;
                ws::sync_stamp_fresh(num(o, "stampedAt")?, num(o, "now")?).to_string()
            }
            "wsCallAgain" => {
                only(o, &["q", "attempt", "leftMs"], "wsCallAgain")?;
                ws::call_push_again(num(o, "attempt")? as u32, num(o, "leftMs")?).map_or("null".to_string(), js_num)
            }
            _ => return Ok(None),
        }))
    }

    pub fn act(&mut self, what: &str, o: &O) -> Result<Option<String>, CoreError> {
        Ok(Some(match what {
            "wsAsk" => {
                only(o, &["op", "target", "kind", "chats", "catchUp", "hidden", "now"], "wsAsk")?;
                let a = self.book.ask_as(&text(o, "target")?, &text(o, "kind")?, chats(o, "chats")?, flag(o, "catchUp")?, flag(o, "hidden")?, num(o, "now")?);
                let timer = timer_text(a.timer);
                match a.what {
                    ws::WakeDo::Send { chat_nonce, chat_tags, .. } => {
                        format!("{{\"do\":\"send\",\"no\":{},\"fields\":{},\"timer\":{timer}}}", a.no, fields_text(chat_nonce.map(|n| (n, chat_tags))))
                    }
                    ws::WakeDo::Held { why } => format!("{{\"do\":\"held\",\"why\":{},\"timer\":{timer}}}", js_str(&why)),
                }
            }
            "wsAnswered" => {
                only(o, &["op", "target", "kind", "chats", "no", "status", "now"], "wsAnswered")?;
                let no = o.get("no").and_then(Value::as_u64).ok_or_else(|| bad("no"))?;
                let status = match o.get("status") {
                    None | Some(Value::Null) => None,
                    Some(v) => Some(v.as_u64().and_then(|n| u16::try_from(n).ok()).ok_or_else(|| bad("status"))?),
                };
                timer_text(self.book.answered(&text(o, "target")?, &text(o, "kind")?, chats(o, "chats")?, Some(no), status, num(o, "now")?))
            }
            "wsTake" => {
                only(o, &["op", "target"], "wsTake")?;
                self.book.take(&text(o, "target")?).map_or("null".to_string(), |c| catch_up_text(&c))
            }
            "wsFlush" => {
                only(o, &["op"], "wsFlush")?;
                format!("[{}]", self.book.flush().iter().map(catch_up_text).collect::<Vec<_>>().join(","))
            }
            "wsAlive" => {
                only(o, &["op", "target", "wakeHeld", "now"], "wsAlive")?;
                let target = text(o, "target")?;
                // A series that never sent has no end to tell.
                let ended = self.book.snapshot(&target, num(o, "now")?).filter(|s| s.sent > 0);
                let c = self.book.alive(&target, flag(o, "wakeHeld")?);
                format!("{{\"catchUp\":{},\"ended\":{}}}", c.map_or("null".to_string(), |c| catch_up_text(&c)), snapshot_text(ended))
            }
            "wsSync" => {
                only(o, &["op", "target", "seen", "hidden", "now"], "wsSync")?;
                self.sync.begin(&text(o, "target")?, flag(o, "seen")?, flag(o, "hidden")?, num(o, "now")?).to_string()
            }
            "wsSyncDone" => {
                only(o, &["op", "target", "seen", "answered", "timedOut", "hidden"], "wsSyncDone")?;
                self.sync.done(&text(o, "target")?, flag(o, "seen")?, flag(o, "answered")?, flag(o, "timedOut")?, flag(o, "hidden")?);
                "null".to_string()
            }
            _ => return Ok(None),
        }))
    }
}

/// The request's chat fields, or none.
fn fields_text(f: Option<(String, Vec<String>)>) -> String {
    f.map_or("{}".to_string(), |(nonce, tags)| format!("{{\"chat_nonce\":{},\"chat_tags\":{}}}", js_str(&nonce), list(&tags)))
}
