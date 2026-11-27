//! The live line's chat fallback (4931j), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the last branch of `handleFrame`;
//! 507b/539a/1155d/1188/1758/1844/448ag). Asked as card App part `chatrx`,
//! question `fallback` — what a frame no envelope type took becomes:
//!
//! * text that is no JSON is shown as text, unless it looks like a control
//!   packet cut short (539a) — then nothing;
//! * a control packet that lost its envelope (507b) is never shown; a device
//!   roster with a sender, a device list and a stamp is lifted to its own
//!   handler (`roster`), every other one is dropped;
//! * an inline file (`_t: 'file'`) is shown with its text and kind as card
//!   App's file message (`file_rx.rs`, the buffered way); a mime that is no
//!   text is shown as the frame's text, as the web's thrown branch did;
//! * a group text with its id and group goes to the group history and is
//!   acknowledged once filed (1188/1758);
//! * a 1:1 text with its id is a message (a call-back only for `cb: 1`, a
//!   container comment for a container id; 1155d) and acknowledged once filed;
//! * anything else — and JSON that is no object with a type — is plain text.
//!
//! The fields the handlers get (the send time, the quote) are read by their
//! own readers on the web; the handlers and the receipts stay there.

use serde_json::{json, Value};

use crate::cards::app::file_rx::filed;
use crate::cards::app::wire_small::{is_internal, looks_internal};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("chatrx: {why}"))
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn truthy(p: &Jv, k: &str) -> bool {
    p.get(k).is_some_and(Jv::truthy)
}

/// What the frame becomes.
fn fallback(a: &Jv) -> Value {
    let raw = a.get("text");
    // The web's `catch`: a cut control packet is never shown, anything else is text.
    let thrown = || json!({ "v": if looks_internal(raw) { "drop" } else { "plain" } });
    let Some(Jv::Str(text)) = raw else { return thrown() };
    let Some(p) = Jv::parse(&lossy(text)) else { return thrown() };
    // `parsed?._t`: only an object has a type (a list or a value has none).
    let t = match &p {
        Jv::Obj(_) => p.get("_t"),
        _ => None,
    };
    if is_internal(t) {
        let roster = t.is_some_and(|t| t.is_str("device_roster")) && truthy(&p, "senderDeviceId") && matches!(p.get("devices"), Some(Jv::Arr(_))) && truthy(&p, "updatedAt");
        return json!({ "v": if roster { "roster" } else { "drop" } });
    }
    // `parsed._t` of `null` throws.
    if matches!(p, Jv::Null) {
        return thrown();
    }
    let is = |k: &str| t.is_some_and(|t| t.is_str(k));
    if is("file") {
        let mut f = Jv::obj();
        for k in ["fileName", "fileMime"] {
            if let Some(v) = p.get(k) {
                f.set(k, v.clone());
            }
        }
        f.set("room", Jv::s(""));
        let shape = filed(&Jv::Obj(f));
        if shape.get("throws").is_some() {
            return thrown();
        }
        return json!({ "v": "file", "text": shape["text"], "type": shape["type"] });
    }
    if is("group_msg") && truthy(&p, "id") && truthy(&p, "groupId") {
        return json!({ "v": "group" });
    }
    if is("msg") && truthy(&p, "id") {
        let callback = matches!(p.get("cb"), Some(Jv::Num(n)) if *n == 1.0);
        return json!({ "v": "msg", "callback": callback, "task": truthy(&p, "relatedTaskId") });
    }
    json!({ "v": "plain" })
}

/// `{"chatrx": {"q": "fallback", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "chat fallback question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    match q.as_str() {
        "fallback" => Ok(fallback(&a)),
        other => Err(bad(format!("no question `{other}`"))),
    }
}
