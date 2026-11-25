//! The live line's outbound receipts (4931e), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`acknowledgeDroppedStranger`,
//! `ackWhenFiled`, `issueReceipt`, `sendDeliveryAck`; 802/1816/1818/1844/
//! 2013o/2042/3404g/4220ba). Asked as card App part `rxack`:
//!
//! * **a dropped stranger's ids** (`strangerIds`, 3404g): only on a pair
//!   room; of a frame that parses to an object, the chat id of a `msg` or
//!   `group_msg`, a file's `chunkId` (each a text of 1–128 units) go as a
//!   message receipt, the `_ob` of a door frame as a packet receipt — never
//!   to be filed;
//! * **what a verdict lets out** (`plan`, 1844/2013o/2042): a stored yes
//!   vouches for exactly one id — only it is acknowledged, every other id of
//!   the packet is withheld as vouched elsewhere; else a due receipt
//!   acknowledges all ids; a `not-yet` is withheld with its reason; and
//!   whether the packet counts as filed for the Nest (4220ba);
//! * **which frame carries it** (`route`): a message receipt is a `msg_ack`,
//!   a door receipt a `pkt_ack`;
//! * **the `msg_ack` body** (`wantsSpread`, `ackBody`, 1818): the spread
//!   form `{ids, spreads}` only to a peer that announced it (exactly
//!   `true`), else the bare list an older sender reads.
//!
//! The verdict's own rules (`receiptIsDue`, the stored yes's id) are card
//! 0's part `delivery` already and are read before; the mirror's answer, the
//! memory of issued receipts, the sealing and the send stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("rxack: {why}"))
}

/// `idOf(v)`: a text of 1–128 units, else none.
fn id_of(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Str(u)) if !u.is_empty() && u.len() <= 128 => Some(Jv::Str(u.clone())),
        _ => None,
    }
}

fn stranger_ids(room: &[u16], text: &str) -> Value {
    if !room.contains(&(b':' as u16)) {
        return Value::Null;
    }
    let Some(p) = Jv::parse(text) else { return Value::Null };
    if !matches!(p, Jv::Obj(_) | Jv::Arr(_)) {
        return Value::Null;
    }
    let chat = p.get("_t").is_some_and(|t| t.is_str("msg") || t.is_str("group_msg"));
    let ids: Vec<Jv> = [if chat { id_of(p.get("id")) } else { None }, id_of(p.get("chunkId"))].into_iter().flatten().collect();
    let ob = id_of(p.get("_ob"));
    let mut o = Jv::obj();
    o.set("messageIds", Jv::Arr(ids));
    o.set("ob", ob.unwrap_or(Jv::Null));
    Value::String(Jv::Obj(o).text())
}

/// What a settled verdict lets out for `ids`: `issue` (the ids acknowledged, or none),
/// `withheld` (each with its reason: `vouched` elsewhere, or the verdict's own), `nest`.
fn plan(ids: &[Jv], vouched: Option<&Jv>, due: bool, not_yet: bool) -> Value {
    let mut issue: Option<Vec<Jv>> = None;
    let mut withheld: Vec<Value> = Vec::new();
    let vouched = vouched.filter(|v| !matches!(v, Jv::Null));
    let held = |ids: Vec<Jv>, why: &str| json!({ "ids": Jv::Arr(ids).text(), "why": why });
    if let Some(v) = vouched {
        let own: Vec<Jv> = ids.iter().filter(|id| id.strict_eq(v)).cloned().collect();
        if own.is_empty() {
            withheld.push(held(ids.to_vec(), "vouched"));
        } else {
            if own.len() < ids.len() {
                withheld.push(held(ids.iter().filter(|id| !id.strict_eq(v)).cloned().collect(), "vouched"));
            }
            issue = Some(own);
        }
    } else if due {
        issue = Some(ids.to_vec());
    } else if not_yet {
        withheld.push(held(ids.to_vec(), "verdict"));
    }
    json!({
        "issue": issue.map(|i| Jv::Arr(i).text()),
        "withheld": withheld,
        "nest": vouched.is_some() || due,
    })
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

/// `{"rxack": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "receipt question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let text_of = |k: &str| match a.get(k) {
        Some(Jv::Str(u)) => Some(u.clone()),
        _ => None,
    };
    Ok(match q.as_str() {
        "strangerIds" => stranger_ids(&text_of("room").unwrap_or_default(), &lossy(&text_of("text").unwrap_or_default())),
        "plan" => plan(&list(a.get("ids")), a.get("vouched"), a.get("due").is_some_and(Jv::truthy), a.get("filed").is_some_and(|f| f.is_str("not-yet"))),
        "route" => json!(if a.get("via").is_some_and(|v| v.is_str("message-ack")) { "msg_ack" } else { "pkt_ack" }),
        "wantsSpread" => json!(matches!(a.get("capable"), Some(Jv::Bool(true)))),
        "ackBody" => {
            let ids = Jv::Arr(list(a.get("ids")));
            match a.get("spread") {
                None | Some(Jv::Null) => Value::String(ids.text()),
                Some(s) => {
                    let mut o = Jv::obj();
                    o.set("ids", ids);
                    o.set("spreads", s.clone());
                    Value::String(Jv::Obj(o).text())
                }
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
