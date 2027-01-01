//! How a change of a house is heard at once, for the native apps (4478gy;
//! card 6 6.23 „Native"). On the web `SpacesScreen.tsx` (`ensureSpaceMetaWs`)
//! carries this while a house is open; here every house whose line is open
//! sits in its meta room, since Alltag shows a house's appointments, names and
//! colours without its page.
//!
//! * [`AppCore::house_version_heard`] — the line came open (no frame): into the
//!   room. `joined`: says which version this device holds, so whoever holds a
//!   newer one answers, the house's node too. `space-version-probe` of a device
//!   of the house with a newer version: ask in a moment.
//!   `space-version-sync-request`: only the change this device made itself is
//!   its to hand out; anybody else's the others and the node hold as well.
//! * [`AppCore::house_version_ask`] — asks the room for the house, if what
//!   arrived meanwhile has not brought the version already; a second time when
//!   the first stayed without an answer (the node answers a device once in 30 s).
//!
//! * [`AppCore::house_version_say`] — a change made here was stored: names its
//!   version to the room, so everybody there asks for it at once.
//!
//! What leaves, on the house's own line to its room and nowhere else: the
//! house's id, this device's id, the version's number, who made it, in which
//! role and when. Nothing of it is stored; the house itself comes sealed.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Value};

use crate::cards::house::rights;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{untext, Host};
use crate::ffi_house_line::{host, last, note, state_for, text, HouseSide};
use crate::ffi_house_node::HouseNodeLines;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

/// Several changes in a row are one ask, and not every phone of a house asks in the same moment.
const ASK_AFTER_MS: i64 = 500;
const ASK_SPREAD_MS: i64 = 1_500;
/// The node answers the same device again after 30 s (`PROBE_ANSWER_GAP_MS`).
const ASK_AGAIN_MS: i64 = 35_000;
const ASKS: u8 = 2;
/// One requester gets the house at most this often (`BACKFILL_COOLDOWN_MS`).
const ANSWER_GAP_MS: f64 = 5_000.0;

/// House → the newest version somebody named, and how often it was asked for.
static HEARD: Mutex<Option<HashMap<String, (Value, u8)>>> = Mutex::new(None);

fn heard() -> MutexGuard<'static, Option<HashMap<String, (Value, u8)>>> {
    HEARD.lock().unwrap_or_else(|p| p.into_inner())
}

pub(crate) fn meta_room(space: &str) -> String {
    format!("space-meta:{space}")
}

/// A version somebody named, as the web reads it; `None` = no sane number.
fn named(frame: &Value) -> Option<Value> {
    let version = frame.get("version").map_or(Some(0), Value::as_u64).filter(|v| *v <= 9_007_199_254_740_991)?;
    let word = |k: &str, or: &str| frame[k].as_str().unwrap_or(or).to_string();
    Some(json!({ "version": version, "lastChangedBy": word("lastChangedBy", ""), "lastChangedRole": word("lastChangedRole", "guest"), "lastChangedAt": word("lastChangedAt", "") }))
}

/// Names the version `mine` in the house's meta room; false = no line.
fn probe(space: &str, me: &str, mine: &Value, lines: &HouseNodeLines) -> bool {
    let mut out = mine.as_object().cloned().unwrap_or_default();
    out.extend([("type".into(), json!("space-version-probe")), ("spaceId".into(), json!(space)), ("responderId".into(), json!(me)), ("room".into(), json!(meta_room(space)))]);
    lines.send(space, None, Value::Object(out).to_string())
}

impl Host<'_> {
    fn gossip(&self, op: &str, mut a: Value, space: &str) -> Result<Value, CoreFault> {
        a["s"] = json!(space);
        Ok(untext(self.tell(Card::App, "gossip", json!({ "op": op, "a": a.to_string() }))?))
    }

    fn newer(&self, space: &str, theirs: &Value) -> Result<bool, CoreFault> {
        Ok(self.gossip("versionAccept", json!({ "i": theirs }), space)? == json!(true))
    }

    /// The device stands in the house's list, as a member or a member's further device.
    fn of_house(&self, house: &Jv, device: &str) -> bool {
        rights::device_ids(house.get("members")).is_ok_and(|all| all.iter().any(|d| d.to_value() == json!(device)))
    }

    fn version_heard(&mut self, space: &str, me: &str, frame: Option<&Value>, lines: &HouseNodeLines) -> Result<Value, CoreFault> {
        let nothing = json!({});
        let Some(house) = self.house(&json!(space))? else { return Ok(nothing) };
        if self.dead(&text(&json!(space)))? {
            return Ok(nothing);
        }
        let room = meta_room(space);
        let Some(frame) = frame else {
            lines.send(space, None, json!({ "type": "room_join", "room": room }).to_string());
            return Ok(nothing);
        };
        if frame["room"] != json!(room) {
            return Ok(nothing);
        }
        let kind = frame["type"].as_str().unwrap_or_default();
        let mine = self.gossip("versionGet", json!({}), space)?;
        let probe = |mine: &Value| {
            probe(space, me, mine, lines);
        };
        if kind == "joined" {
            probe(&mine);
            return Ok(nothing);
        }
        if frame["spaceId"] != json!(space) {
            return Ok(nothing);
        }
        let by_me = mine["lastChangedBy"] == json!(me);
        let number = |v: &Value| v["version"].as_f64().unwrap_or(0.0);
        match kind {
            "space-version-probe" => {
                let Some(from) = frame["responderId"].as_str().filter(|d| *d != me && self.of_house(&house, d)) else { return Ok(nothing) };
                let Some(theirs) = named(frame) else { return Ok(nothing) };
                if by_me && number(&mine) > number(&theirs) {
                    probe(&mine);
                }
                if !self.newer(space, &theirs)? {
                    return Ok(nothing);
                }
                let mut all = heard();
                let kept = all.get_or_insert_with(HashMap::new).entry(space.into()).or_insert_with(|| (Value::Null, ASKS));
                // An older word, or the same again, asks nothing more.
                if !kept.0.is_null() && number(&kept.0) > number(&theirs) || kept.0 == theirs {
                    return Ok(nothing);
                }
                *kept = (theirs, 0);
                drop(all);
                note(&format!("heard|{space}"), self.now() as f64);
                // 2957dd: my own last change may be missing in theirs; it goes out once per asker and while.
                let send = if by_me && number(&mine) > 0.0 { self.hand_out(space, from) } else { Vec::new() };
                Ok(json!({ "ask": ASK_AFTER_MS + self.now().rem_euclid(ASK_SPREAD_MS), "send": send }))
            }
            "space-version-sync-request" => {
                let Some(asker) = frame["requesterId"].as_str().filter(|d| *d != me && self.of_house(&house, d)) else { return Ok(nothing) };
                if !by_me || frame["myVersion"].as_f64().unwrap_or(-1.0) > number(&mine) {
                    return Ok(nothing);
                }
                Ok(json!({ "send": self.hand_out(space, asker) }))
            }
            _ => Ok(nothing),
        }
    }

    /// The house as it is when it goes, to one asker.
    fn hand_out(&self, space: &str, to: &str) -> Vec<Value> {
        let (key, now) = (format!("handed|{space}|{to}"), self.now() as f64);
        if last(&key).is_some_and(|at| now - at < ANSWER_GAP_MS) {
            return Vec::new();
        }
        note(&key, now);
        vec![state_for(&json!(to), space)]
    }

    fn version_ask(&mut self, space: &str, me: &str, lines: &HouseNodeLines) -> Result<Value, CoreFault> {
        let Some((theirs, asked)) = heard().as_ref().and_then(|all| all.get(space).cloned()) else { return Ok(json!({ "asked": false })) };
        if asked >= ASKS || self.house(&json!(space))?.is_none() || !self.newer(space, &theirs)? {
            return Ok(json!({ "asked": false }));
        }
        let mine = self.gossip("versionGet", json!({}), space)?;
        // It came meanwhile; who sent it may stand lower than who changed it, which reads as an older word.
        let since = last(&format!("heard|{space}"));
        let came = last(&format!("arrived|{space}")).is_some_and(|at| since.is_none_or(|s| at >= s));
        if came && mine["version"].as_f64() >= theirs["version"].as_f64() {
            return Ok(json!({ "asked": false }));
        }
        let went = lines.send(space, None, json!({
            "type": "space-version-sync-request", "spaceId": space, "requesterId": me, "myVersion": mine["version"].as_f64().unwrap_or(0.0) as i64, "room": meta_room(space),
        }).to_string());
        // Without the line nothing is asked: its next opening says this device's version anew.
        if !went {
            heard().as_mut().and_then(|all| all.remove(space));
            return Ok(json!({ "asked": false }));
        }
        if let Some(kept) = heard().as_mut().and_then(|all| all.get_mut(space)).filter(|k| k.0 == theirs) {
            kept.1 = asked + 1;
        }
        Ok(json!({ "asked": true, "next": (asked + 1 < ASKS).then_some(ASK_AGAIN_MS) }))
    }
}

#[uniffi::export]
impl AppCore {
    /// The house's line came open (`frame` none), or a frame of its meta room
    /// came in: `{ask?, send?}` — after `ask` milliseconds call
    /// [`Self::house_version_ask`]; `send` is a list for [`AppCore::house_send`].
    pub fn house_version_heard(&self, space_id: String, me: String, frame: Option<String>, lines: Arc<HouseNodeLines>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let frame = frame.map(|t| serde_json::from_str::<Value>(&t).unwrap_or(Value::Null));
        Ok(host(self, None, side.as_ref()).version_heard(&space_id, &me, frame.as_ref(), &lines)?.to_string())
    }

    /// Asks the house's room for the version heard of, when it has not arrived
    /// meanwhile: `{asked, next?}`, call again after `next` milliseconds.
    pub fn house_version_ask(&self, space_id: String, me: String, lines: Arc<HouseNodeLines>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).version_ask(&space_id, &me, &lines)?.to_string())
    }

    /// A change of this device is stored: its version is named in the house's
    /// room. False without an open line; its next opening says it.
    pub fn house_version_say(&self, space_id: String, me: String, lines: Arc<HouseNodeLines>, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        if h.dead(&text(&json!(space_id)))? {
            return Ok(false);
        }
        let mine = h.gossip("versionGet", json!({}), &space_id)?;
        Ok(probe(&space_id, &me, &mine, &lines))
    }
}
