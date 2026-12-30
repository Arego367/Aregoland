//! The live line's chat and house signals (4931ad), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the special branches of `handleFrame`;
//! 380a/1039b/3300g/4349/4354m). Asked as card App part `signalrx`, question
//! `signal` — for an envelope type of these:
//!
//! * 7140: `group_msg_edit` and `group_msg_delete` are the same for a message in a
//!   group and need its `groupId` too (`group` in the answer);
//! * `msg_edit` needs a text message id and a text, `msg_delete` a text
//!   message id; malformed, they are acknowledged as never filed (the sender
//!   stops), the receipt id a text that is set (4349);
//! * `chat_clear` counts even with an old sender's body; its receipt id
//!   likewise;
//! * `slot_request`, `slot_response`, `slot_withdraw` (3300g) and
//!   `family_reward` (6791bb) are gone: any text receipt id is acknowledged
//!   as never filed, so an older sender stops;
//! * `mls_welcome` (380a) needs version 1, a welcome text and a house id;
//!   from a Nest it counts as filed only once the house took it (4354m);
//! * `profile_share` needs its sender and a profile, a deletion or an avatar
//!   chunk; `device_roster` its sender, a device list and a stamp.
//!
//! * **a roster's key-succession chain** (question `lineage`, 1843/1843s,
//!   4931ai): taken only from a line with a peer, only as a non-empty list,
//!   and only from a peer this device has a relation to — a list partner
//!   (asked first) or else a device in a contact's device list; filed under
//!   that peer.
//!
//! Like the web's branches, edits, deletions and clears do not look at the
//! inner type. Any other envelope type is `other`. The handlers, the receipt
//! and the never-filed reasons stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("signalrx: {why}"))
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn text_set(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

fn truthy(p: &Jv, k: &str) -> bool {
    p.get(k).is_some_and(Jv::truthy)
}

/// A text receipt id that is set, as JSON text.
fn ob(p: Option<&Jv>) -> Value {
    match p.and_then(|p| p.get("_ob")) {
        Some(o @ Jv::Str(s)) if !s.is_empty() => json!(o.text()),
        _ => Value::Null,
    }
}

fn signal(a: &Jv) -> Value {
    let t = a.get("t");
    let is = |k: &str| t.is_some_and(|t| t.is_str(k));
    let ignore = json!({ "v": "ignore" });
    let parsed = match a.get("text") {
        Some(Jv::Str(s)) => Jv::parse(&lossy(s)),
        _ => None,
    };
    // `edit?._ob`: null and any value have none; only an object has fields.
    let obj = parsed.as_ref().filter(|p| matches!(p, Jv::Obj(_)));
    let group = is("group_msg_edit") || is("group_msg_delete");
    let edit = is("msg_edit") || is("group_msg_edit");
    if edit || group || is("msg_delete") {
        // Text that is no JSON throws on the web: nothing, not even a receipt.
        if parsed.is_none() {
            return ignore;
        }
        let id = obj.is_some_and(|o| text_set(o.get("msgId")));
        let valid = id && (!edit || obj.is_some_and(|o| text_set(o.get("text")))) && (!group || obj.is_some_and(|o| text_set(o.get("groupId"))));
        return json!({ "v": if edit { "edit" } else { "delete" }, "valid": valid, "group": group, "ob": ob(obj) });
    }
    if is("chat_clear") {
        // An old sender's body (no JSON) still counts as a clear.
        return json!({ "v": "clear", "ob": ob(obj) });
    }
    if is("slot_request") || is("slot_response") || is("slot_withdraw") || is("family_reward") {
        // `packet._ob` of null throws; any text receipt id, even an empty one, is answered.
        let Some(p) = parsed.as_ref().filter(|p| !matches!(p, Jv::Null)) else { return ignore };
        return match p.get("_ob") {
            Some(o @ Jv::Str(_)) if matches!(p, Jv::Obj(_)) => json!({ "v": "gone", "ob": o.text() }),
            _ => ignore,
        };
    }
    if is("mls_welcome") {
        let ok = obj.is_some_and(|o| {
            matches!(o.get("v"), Some(Jv::Num(n)) if *n == 1.0) && matches!(o.get("welcome"), Some(Jv::Str(_))) && truthy(o, "spaceId")
        });
        return json!({ "v": if ok { "welcome" } else { "ignore" } });
    }
    if is("profile_share") {
        let ok = obj.is_some_and(|o| {
            o.get("_t").is_some_and(|x| x.is_str("profile_share")) && truthy(o, "senderDeviceId") && (truthy(o, "profile") || truthy(o, "deleted") || truthy(o, "avatarChunk"))
        });
        return json!({ "v": if ok { "profile" } else { "ignore" } });
    }
    if is("device_roster") {
        let ok = obj.is_some_and(|o| {
            o.get("_t").is_some_and(|x| x.is_str("device_roster")) && truthy(o, "senderDeviceId") && matches!(o.get("devices"), Some(Jv::Arr(_))) && truthy(o, "updatedAt")
        });
        return json!({ "v": if ok { "roster" } else { "ignore" } });
    }
    json!({ "v": "other" })
}

/// 1843s: whether a roster's key-succession chain is taken from this line's peer.
fn lineage(a: &Jv) -> Value {
    if !a.get("peer").is_some_and(Jv::truthy) || !matches!(a.get("lineage"), Some(Jv::Arr(l)) if !l.is_empty()) {
        return json!({ "v": "skip" });
    }
    let f = a.get("f");
    let fact = |k: &str| f.and_then(|f| f.get(k));
    match fact("rosterPeer") {
        None => return json!({ "need": ["rosterPeer"] }),
        Some(v) if v.truthy() => return json!({ "v": "absorb" }),
        _ => {}
    }
    match fact("contactDevice") {
        None => json!({ "need": ["contactDevice"] }),
        Some(v) => json!({ "v": if v.truthy() { "absorb" } else { "stranger" } }),
    }
}

/// `{"signalrx": {"q": "signal" | "lineage", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "signal question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    match q.as_str() {
        "signal" => Ok(signal(&a)),
        "lineage" => Ok(lineage(&a)),
        other => Err(bad(format!("no question `{other}`"))),
    }
}
