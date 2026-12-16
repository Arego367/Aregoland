//! The delivery door's face, card 0's part `delivery` (4454af, start module;
//! card 0 0.134.8). The door is `transport::delivery::door` — a step machine
//! of one delivery (`Door`) and of each spread hold it starts (`Hold`); this
//! hands its steps to the web's `delivery-pipeline.ts`, which does the bytes
//! and the storage on its wire and answers each step:
//!
//! * `doorStart` — one delivery to the targets the platform resolved (with
//!   which of them are one person, and which acknowledge — card 4's and the
//!   line's answers); `doorNext` — the answer to the last step, the next one.
//!   A `mint` step asks for a door id right where the web drew one (before
//!   the park or send that first needs it): the draw is the platform's, its
//!   answer is the id;
//! * `holdNext` — the same for a hold, which runs beside the delivery;
//! * `doorDrop` — a wire that threw ends the delivery (or the hold) here too;
//! * 5987f `doorKind` — before any Ausweis is issued: whether a kind does not
//!   go through this door at all (`server-relay`: the web throws) and whether
//!   it is the one kind that fans out live without it (the group call's ring);
//! * 5987f `doorPairs` — the pairs card 4 is asked about for the spread hold
//!   (1818): only where the row holds at all (its spread stops at the first
//!   filed copy and the wire can wait for it and unpark), every anchor with
//!   every target that is no anchor.
//!
//! Every answer is `{step, holds?, outcome?}` as JSON text: the step to do
//! (`do`: mirror, ensure, park, note, send, unpark, wake, awaitSpread, parkMany (5309) — and
//! the probe's reports sent and released — or finished), the holds this step
//! started (each to run at once), and at the end the outcome. The door keeps
//! its state per page in the part; its send records are the part's spacing.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::{js_num, js_str};
use crate::transport::delivery::door::{Answer, Door, DoorError, DoorStep, Hold, Phase, WireHas};
use crate::transport::delivery::resend::ResendSpacing;
use crate::transport::delivery::rule::{waits_for_receipt, Row, Spread, TargetHow, TargetInfo, WakeInstruction};
use crate::transport::Millis;
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

/// The deliveries and holds running on this page.
#[derive(Default)]
pub struct Doors {
    next: u32,
    doors: BTreeMap<u32, (Door, DeliveryKind, Option<String>)>,
    holds: BTreeMap<u32, (Hold, DeliveryKind, Option<String>)>,
}

impl std::fmt::Debug for Doors {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Doors").field("doors", &self.doors.len()).field("holds", &self.holds.len()).finish()
    }
}

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &O, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn obj(v: &Value) -> Result<&O, CoreError> {
    v.as_object().ok_or_else(|| bad("not an object"))
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(bad(k)),
    }
}

fn now(o: &O) -> Result<Millis, CoreError> {
    o.get("now").and_then(Value::as_f64).map(|n| n as Millis).ok_or_else(|| bad("now"))
}

fn id(o: &O, k: &str) -> Result<u32, CoreError> {
    o.get(k).and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).ok_or_else(|| bad(k))
}

/// 5309: the answer to a `parkMany` — one yes or no per target, in order.
fn parked_list(o: &O) -> Result<Option<Vec<bool>>, CoreError> {
    match o.get("answer") {
        Some(Value::Array(a)) => a.iter().map(|v| v.as_bool().ok_or_else(|| bad("answer"))).collect::<Result<Vec<_>, _>>().map(Some),
        _ => Ok(None),
    }
}

/// The answer to the last step: `null`, a yes or no — or the door id drawn for a `mint`.
fn answer(o: &O) -> Result<(Answer, Option<String>), CoreError> {
    match o.get("answer") {
        Some(Value::Array(_)) => Ok((Answer::Done, None)),
        None | Some(Value::Null) => Ok((Answer::Done, None)),
        Some(Value::Bool(b)) => Ok((Answer::Ok(*b), None)),
        Some(Value::String(id)) if !id.is_empty() => Ok((Answer::Done, Some(id.clone()))),
        _ => Err(bad("answer")),
    }
}

fn target_of(v: &Value) -> Result<TargetInfo, CoreError> {
    let t = obj(v)?;
    only(t, &["deviceId", "roomId", "isMain", "isAnchor"], "a target")?;
    Ok(TargetInfo { device_id: text(t, "deviceId")?, room_id: text(t, "roomId")?, is_main: flag(t, "isMain")?, is_anchor: flag(t, "isAnchor")? })
}

fn target_text(t: &TargetInfo) -> String {
    format!("{{\"deviceId\":{},\"roomId\":{},\"isMain\":{},\"isAnchor\":{}}}", js_str(&t.device_id), js_str(&t.room_id), t.is_main, t.is_anchor)
}

fn opt_text(s: Option<&str>) -> String {
    s.map_or_else(|| "null".to_string(), js_str)
}

fn how_text(h: &WakeInstruction) -> String {
    match h {
        WakeInstruction::Wakeup(k) => format!("{{\"via\":\"wakeup\",\"kind\":{}}}", js_str(k)),
        WakeInstruction::CallPush => "{\"via\":\"call-push\"}".into(),
        WakeInstruction::CallPushWakeup(k) => format!("{{\"via\":\"call-push+wakeup\",\"kind\":{}}}", js_str(k)),
    }
}

/// One step as the driver reads it; a send carries what the probe reports
/// (the receipt it names, whether a receipt is expected).
fn step_text(s: &DoorStep, kind: DeliveryKind, receipt_id: Option<&str>) -> String {
    match s {
        DoorStep::Mirror => "{\"do\":\"mirror\"}".into(),
        DoorStep::Ensure { target } => format!("{{\"do\":\"ensure\",\"target\":{}}}", target_text(target)),
        DoorStep::Park { target, ack } => format!("{{\"do\":\"park\",\"target\":{},\"ack\":{}}}", target_text(target), opt_text(ack.as_deref())),
        DoorStep::ParkMany { targets } => format!(
            "{{\"do\":\"parkMany\",\"targets\":[{}]}}",
            targets.iter().map(|(t, ack)| format!("{{\"target\":{},\"ack\":{}}}", target_text(t), opt_text(ack.as_deref()))).collect::<Vec<_>>().join(",")
        ),
        DoorStep::Note { target, phase } => format!(
            "{{\"do\":\"note\",\"target\":{},\"phase\":{}}}",
            target_text(target),
            js_str(if *phase == Phase::Sent { "sent" } else { "queued" })
        ),
        DoorStep::Send { target, ack } => {
            let expect = if !waits_for_receipt(kind) {
                "sort-no"
            } else if ack.is_some() {
                "yes"
            } else {
                "peer-no"
            };
            let receipt = receipt_id.map(str::to_string).or_else(|| ack.clone());
            format!(
                "{{\"do\":\"send\",\"target\":{},\"ack\":{},\"receipt\":{},\"expect\":{}}}",
                target_text(target),
                opt_text(ack.as_deref()),
                opt_text(receipt.as_deref()),
                js_str(expect)
            )
        }
        DoorStep::Unpark { target, ack } => format!("{{\"do\":\"unpark\",\"target\":{},\"ack\":{}}}", target_text(target), opt_text(ack.as_deref())),
        DoorStep::Wake { target, how } => format!("{{\"do\":\"wake\",\"target\":{},\"how\":{}}}", target_text(target), how_text(how)),
        DoorStep::AwaitSpread { anchor, ack } => format!("{{\"do\":\"awaitSpread\",\"target\":{},\"ack\":{}}}", target_text(anchor), opt_text(ack.as_deref())),
        DoorStep::Sent { target, ok, parked, due_in } => format!(
            "{{\"do\":\"sent\",\"target\":{},\"ok\":{ok},\"parked\":{parked},\"dueIn\":{}}}",
            target_text(target),
            due_in.map_or_else(|| "null".to_string(), |d| js_num(d as f64))
        ),
        DoorStep::Released { target, filed, ok } => format!(
            "{{\"do\":\"released\",\"target\":{},\"filed\":{filed},\"ok\":{}}}",
            target_text(target),
            ok.map_or_else(|| "null".to_string(), |b| b.to_string())
        ),
        DoorStep::Finished => "{\"do\":\"finished\"}".into(),
        DoorStep::Mint { target } => format!("{{\"do\":\"mint\",\"target\":{}}}", target_text(target)),
    }
}

fn ids_text(ids: &[String]) -> String {
    format!("[{}]", ids.iter().map(|i| js_str(i)).collect::<Vec<_>>().join(","))
}

impl Doors {
    /// Run the delivery `n` one step on and answer what the driver needs.
    fn door_step(&mut self, n: u32, a: (Answer, Option<String>), parked: Option<Vec<bool>>, at: Millis, spacing: &mut ResendSpacing) -> Result<String, CoreError> {
        let (door, kind, receipt) = self.doors.get_mut(&n).ok_or_else(|| bad("no such delivery"))?;
        let (kind, receipt) = (*kind, receipt.clone());
        if let Some(list) = parked {
            if !door.give_parked(list) {
                return Err(bad("a park list nobody asked for"));
            }
        }
        if let Some(id) = &a.1 {
            if !door.give_id(id) {
                return Err(bad("an id nobody asked for"));
            }
        }
        let a = a.0;
        let step = door.next(a, at, spacing);
        let new_holds = door.take_holds();
        let mut out = format!("{{\"step\":{}", step_text(&step, kind, receipt.as_deref()));
        if !new_holds.is_empty() {
            let mut parts = Vec::new();
            for h in new_holds {
                self.next += 1;
                let hid = self.next;
                parts.push(format!(
                    "{{\"hold\":{hid},\"anchor\":{},\"held\":[{}]}}",
                    target_text(h.anchor()),
                    h.held().iter().map(target_text).collect::<Vec<_>>().join(",")
                ));
                self.holds.insert(hid, (h, kind, receipt.clone()));
            }
            out.push_str(&format!(",\"holds\":[{}]", parts.join(",")));
        }
        if step == DoorStep::Finished {
            let (door, _, _) = self.doors.remove(&n).expect("the delivery runs");
            let o = door.outcome();
            out.push_str(&format!(
                ",\"outcome\":{{\"delivered\":{},\"pendingDeviceIds\":{},\"parkedDeviceIds\":{},\"wokenDeviceIds\":{},\"heldDeviceIds\":{},\"mirrored\":{},\"wakeAudience\":{}}}",
                o.delivered,
                ids_text(&o.pending_device_ids),
                ids_text(&o.parked_device_ids),
                ids_text(&o.woken_device_ids),
                ids_text(&o.held_device_ids),
                o.mirrored,
                o.wake_audience
            ));
        }
        out.push('}');
        Ok(out)
    }
}

/// An action of the door, or `None` when it is not one of its.
/// The kinds that fan out live without the door (`DIRECT_FANOUT_KINDS`): the group call's ring.
const DIRECT_FANOUT: [&str; 1] = ["group-call"];

/// 5987f: the door's questions that hold no state.
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    let kind_of = |o: &O| o.get("kind").and_then(Value::as_str).and_then(DeliveryKind::from_wire).ok_or_else(|| bad("kind not in DELIVERY_RULES"));
    Ok(Some(match what {
        "doorKind" => {
            only(o, &["q", "kind"], "doorKind")?;
            let kind = kind_of(o)?;
            format!("{{\"serverRelay\":{},\"directFanout\":{}}}", Row::of(kind).targets == TargetHow::ServerRelay, DIRECT_FANOUT.contains(&kind.as_str()))
        }
        "doorPairs" => {
            only(o, &["q", "kind", "awaitSpread", "unpark", "targets"], "doorPairs")?;
            let kind = kind_of(o)?;
            let holds = Row::of(kind).spread == Spread::AtFirstFiled && flag(o, "awaitSpread")? && flag(o, "unpark")?;
            let mut pairs = Vec::new();
            if holds {
                let targets = o.get("targets").and_then(Value::as_array).ok_or_else(|| bad("targets"))?;
                let mut ts = Vec::with_capacity(targets.len());
                for t in targets {
                    let t = obj(t)?;
                    only(t, &["deviceId", "isAnchor"], "a door target")?;
                    ts.push((text(t, "deviceId")?, flag(t, "isAnchor")?));
                }
                for (a, anchor) in &ts {
                    if !*anchor {
                        continue;
                    }
                    for (t, other) in &ts {
                        if !*other {
                            pairs.push(format!("[{},{}]", js_str(a), js_str(t)));
                        }
                    }
                }
            }
            format!("[{}]", pairs.join(","))
        }
        _ => return Ok(None),
    }))
}

pub fn act(doors: &mut Doors, spacing: &mut ResendSpacing, what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "doorStart" => {
            only(o, &["op", "kind", "targets", "same", "acknowledges", "receiptId", "revoke", "has", "now"], "doorStart")?;
            let kind = o.get("kind").and_then(Value::as_str).and_then(DeliveryKind::from_wire).ok_or_else(|| bad("kind not in DELIVERY_RULES"))?;
            let targets = o.get("targets").and_then(Value::as_array).ok_or_else(|| bad("targets"))?.iter().map(target_of).collect::<Result<Vec<_>, _>>()?;
            let same: Vec<(String, String)> = match o.get("same") {
                None | Some(Value::Null) => vec![],
                Some(Value::Array(a)) => a
                    .iter()
                    .map(|p| match p.as_array().map(Vec::as_slice) {
                        Some([Value::String(x), Value::String(y)]) => Ok((x.clone(), y.clone())),
                        _ => Err(bad("same")),
                    })
                    .collect::<Result<_, _>>()?,
                _ => return Err(bad("same")),
            };
            let acks: Vec<String> = match o.get("acknowledges") {
                None | Some(Value::Null) => vec![],
                Some(Value::Array(a)) => a.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad("acknowledges"))).collect::<Result<_, _>>()?,
                _ => return Err(bad("acknowledges")),
            };
            let receipt = match o.get("receiptId") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s.clone()),
                _ => return Err(bad("receiptId")),
            };
            let h = obj(o.get("has").ok_or_else(|| bad("has"))?)?;
            only(h, &["ensure", "park", "unpark", "awaitSpread", "note", "wake", "mirror", "parkMany"], "has")?;
            let has = WireHas {
                ensure: flag(h, "ensure")?,
                park: flag(h, "park")?,
                unpark: flag(h, "unpark")?,
                await_spread: flag(h, "awaitSpread")?,
                note: flag(h, "note")?,
                wake: flag(h, "wake")?,
                mirror: flag(h, "mirror")?,
                // 5309: optional — a caller without it parks one by one.
                park_many: h.get("parkMany").and_then(Value::as_bool).unwrap_or(false),
            };
            let at = now(o)?;
            let is_same = |a: &str, b: &str| same.iter().any(|(x, y)| (x == a && y == b) || (x == b && y == a));
            // The ids are the platform's to draw (`makeAckId`): a `mint` step asks for each.
            let door = Door::start_given(kind, targets, &is_same, receipt.as_deref(), flag(o, "revoke")?, has, &|t| acks.contains(&t.device_id), &mut String::new)
            .map_err(|e| match e {
                DoorError::ServerRelay(k) => bad(&format!("'{}' does not go through this door (server-relay)", k.as_str())),
            })?;
            doors.next += 1;
            let n = doors.next;
            doors.doors.insert(n, (door, kind, receipt));
            let first = doors.door_step(n, (Answer::Done, None), None, at, spacing)?;
            // `{"door":n,` in front of the first step's answer.
            format!("{{\"door\":{n},{}", &first[1..])
        }
        "doorNext" => {
            only(o, &["op", "door", "answer", "now"], "doorNext")?;
            doors.door_step(id(o, "door")?, answer(o)?, parked_list(o)?, now(o)?, spacing)?
        }
        "holdNext" => {
            only(o, &["op", "hold", "answer", "now"], "holdNext")?;
            let n = id(o, "hold")?;
            let (hold, kind, receipt) = doors.holds.get_mut(&n).ok_or_else(|| bad("no such hold"))?;
            let (kind, receipt) = (*kind, receipt.clone());
            let (a, id) = answer(o)?;
            if let Some(id) = &id {
                if !hold.give_id(id) {
                    return Err(bad("an id nobody asked for"));
                }
            }
            let step = hold.next(a, now(o)?, spacing);
            if step == DoorStep::Finished {
                doors.holds.remove(&n);
            }
            format!("{{\"step\":{}}}", step_text(&step, kind, receipt.as_deref()))
        }
        "doorDrop" => {
            only(o, &["op", "door", "hold"], "doorDrop")?;
            if o.contains_key("door") {
                doors.doors.remove(&id(o, "door")?);
            }
            if o.contains_key("hold") {
                doors.holds.remove(&id(o, "hold")?);
            }
            "null".into()
        }
        _ => return Ok(None),
    }))
}
