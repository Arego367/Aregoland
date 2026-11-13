//! The send room's face and the table of the wire's sends, card 0's part
//! `delivery` (4454al, start module; card 0 0.134.8). The rules are
//! `transport::delivery::send_room` (the Ausweis) and
//! `transport::delivery::outbound` (`OUTBOUND_P2P`); this hands them to the
//! web's `send-room.ts` and `outbound-p2p.ts`.
//!
//! The Ausweis is the platform's object; the platform holds which object is
//! which token and gives a token up when its object is gone (`roomForget`),
//! and which module holds which origin (claimed while the modules load).
//! Every answer is JSON text.

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::js_str;
use crate::transport::delivery::outbound::{outbound_row, OUTBOUND};
use crate::transport::delivery::send_room::{Refusal, SendRooms};
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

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

fn token(o: &O) -> Result<u64, CoreError> {
    o.get("token").and_then(Value::as_u64).ok_or_else(|| bad("token"))
}

fn kind_of(v: &Value) -> Result<DeliveryKind, CoreError> {
    v.as_str().and_then(DeliveryKind::from_wire).ok_or_else(|| bad("kind not in DELIVERY_RULES"))
}

/// A question of the wire's table, or `None`.
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "outboundRow" => {
            only(o, &["q", "tag"], "outboundRow")?;
            outbound_row(&text(o, "tag")?).unwrap_or("null").to_string()
        }
        "outboundRows" => {
            only(o, &["q"], "outboundRows")?;
            format!("{{{}}}", OUTBOUND.iter().map(|(k, r)| format!("{}:{r}", js_str(k))).collect::<Vec<_>>().join(","))
        }
        _ => return Ok(None),
    }))
}

/// An action of the send room, or `None`.
pub fn act(rooms: &mut SendRooms, what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "roomIssue" => {
            only(o, &["op", "origin", "room", "kind"], "roomIssue")?;
            let origin = text(o, "origin")?;
            let Some(o_static) = crate::transport::delivery::send_room::ORIGINS.iter().copied().find(|x| *x == origin) else {
                return Err(bad("origin"));
            };
            let k = kind_of(o.get("kind").ok_or_else(|| bad("kind"))?)?;
            rooms.issue(o_static, &text(o, "room")?, k).to_string()
        }
        "roomRevoke" => {
            only(o, &["op", "origin", "token"], "roomRevoke")?;
            rooms.revoke(&text(o, "origin")?, token(o)?);
            "null".into()
        }
        "roomAdmit" => {
            only(o, &["op", "token", "kinds"], "roomAdmit")?;
            let t = match o.get("token") {
                None | Some(Value::Null) => None,
                Some(_) => Some(token(o)?),
            };
            let kinds = o.get("kinds").and_then(Value::as_array).ok_or_else(|| bad("kinds"))?.iter().map(kind_of).collect::<Result<Vec<_>, _>>()?;
            match rooms.admit(t, &kinds) {
                Ok(room) => format!("{{\"room\":{}}}", js_str(&room)),
                Err((why, k)) => format!(
                    "{{\"room\":null,\"why\":{},\"kind\":{}}}",
                    js_str(match why {
                        Refusal::Kind => "kind",
                        Refusal::Revoked => "revoked",
                        Refusal::None => "none",
                    }),
                    k.map_or_else(|| "null".to_string(), |k| js_str(k.as_str()))
                ),
            }
        }
        "roomKind" => {
            only(o, &["op", "token"], "roomKind")?;
            rooms.kind(token(o)?).map_or_else(|| "null".to_string(), |k| js_str(k.as_str()))
        }
        "roomUsed" => {
            only(o, &["op", "token"], "roomUsed")?;
            rooms.used(token(o)?).to_string()
        }
        "roomRejections" => {
            only(o, &["op"], "roomRejections")?;
            rooms.rejections().to_string()
        }
        "roomRefused" => {
            only(o, &["op", "token", "before"], "roomRefused")?;
            let before = o.get("before").and_then(Value::as_f64).ok_or_else(|| bad("before"))?;
            rooms.refused(token(o)?, if before > 0.0 { before as u64 } else { 0 }).to_string()
        }
        "roomForget" => {
            only(o, &["op", "token"], "roomForget")?;
            rooms.forget(token(o)?);
            "null".into()
        }
        _ => return Ok(None),
    }))
}
