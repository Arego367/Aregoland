//! What the own-device sync takes from the line, and how it answers with a
//! receipt (483g, 1530, 2943, 3642l; 5985e): the admission rules of the web's
//! `handleIncomingFrame` and `sendAck`, for the web (account card part `sync`,
//! questions `frameAdmit` / `receiptPlan`, behind `device-sync-receive.ts`).
//!
//! A frame from the line's peer `from`:
//! * not JSON, not an object → dropped;
//! * `{_dsrot}` (text) → the account-secret rotation's own module (685);
//! * the sealed receipt `{_dsack2: 1}` → to be opened only when its `sender`
//!   is the line's peer and not this device, with `iv` and `ciphertext` as
//!   text, this device's id and a sync key (1530 S17, 2943);
//! * the clear receipt `{_dsack}` (text) → only from the line's peer, and only
//!   while that peer has never shown the sealed form (downgrade guard);
//! * an envelope → only with `id`, `iv`, `ciphertext` and `sender` set, from
//!   the line's peer, not this device, the id as text. An id already opened is
//!   a repeat: the receipt again only for the `ob` the first copy was bound
//!   to, in that copy's form. Else it is opened — with a key, and not while
//!   the same id is being opened.
//!
//! The receipt for `ob`: none without this device's id or a line; the clear
//! form `{_dsack, sender}` to a sender that did not bind its envelope; the
//! sealed form otherwise, or „no sync key" said instead (3642l).

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};

#[derive(Debug, Clone, PartialEq)]
pub enum Admit {
    Drop,
    Rotation,
    SealedAck,
    ClearAck { ob: String },
    /// A repeat; the receipt to send again (`ob`, sealed), if any.
    Repeat { ack: Option<(String, bool)> },
    Open { id: String },
}

impl Admit {
    pub fn to_value(&self) -> Value {
        match self {
            Admit::Drop => json!({ "take": "drop" }),
            Admit::Rotation => json!({ "take": "rotation" }),
            Admit::SealedAck => json!({ "take": "sealedAck" }),
            Admit::ClearAck { ob } => json!({ "take": "clearAck", "ob": ob }),
            Admit::Repeat { ack } => json!({ "take": "repeat", "ack": ack.as_ref().map(|(ob, sealed)| json!({ "ob": ob, "sealed": sealed })) }),
            Admit::Open { id } => json!({ "take": "open", "id": id }),
        }
    }
}

fn text(v: Option<&Jv>) -> Option<String> {
    v.and_then(Jv::as_str).map(lossy)
}

/// `p.sender === own` (own `None`: the web's `null`).
fn is_own(sender: Option<&Jv>, own: Option<&str>) -> bool {
    match own {
        Some(o) => sender.is_some_and(|s| s.is_str(o)),
        None => matches!(sender, Some(Jv::Null)),
    }
}

fn is_from(sender: Option<&Jv>, from: &str) -> bool {
    sender.is_some_and(|s| s.is_str(from))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// One frame. `seen`: the replay memory's entry for an id (`ob`, sealed);
/// `sealed_peer`: has this peer shown the sealed form.
pub fn admit(
    raw: &str,
    from: &str,
    own: Option<&str>,
    has_key: bool,
    inflight: &[String],
    seen: impl FnOnce(&str) -> Option<(Option<String>, bool)>,
    sealed_peer: impl FnOnce(&str) -> bool,
) -> Admit {
    let Some(p) = Jv::parse(raw) else { return Admit::Drop };
    if !matches!(p, Jv::Obj(_) | Jv::Arr(_)) {
        return Admit::Drop;
    }
    let sender = p.get("sender");
    if matches!(p.get("_dsrot"), Some(Jv::Str(_))) {
        return Admit::Rotation;
    }
    if matches!(p.get("_dsack2"), Some(Jv::Num(n)) if *n == 1.0) {
        if is_own(sender, own) || !is_from(sender, from) {
            return Admit::Drop;
        }
        let own_set = own.is_some_and(|o| !o.is_empty());
        if !matches!(p.get("iv"), Some(Jv::Str(_))) || !matches!(p.get("ciphertext"), Some(Jv::Str(_))) || !has_key || !own_set {
            return Admit::Drop;
        }
        return Admit::SealedAck;
    }
    if let Some(ob) = text(p.get("_dsack")) {
        if is_own(sender, own) || !is_from(sender, from) || sealed_peer(from) {
            return Admit::Drop;
        }
        return Admit::ClearAck { ob };
    }
    if !truthy(p.get("id")) || !truthy(p.get("iv")) || !truthy(p.get("ciphertext")) || !truthy(sender) {
        return Admit::Drop;
    }
    if is_own(sender, own) || !is_from(sender, from) {
        return Admit::Drop;
    }
    let Some(id) = text(p.get("id")) else { return Admit::Drop };
    if let Some((first_ob, sealed)) = seen(&id) {
        let ob = p.get("ob");
        let ack = match first_ob {
            Some(f) if truthy(ob) && ob.is_some_and(|o| o.is_str(&f)) => Some((f, sealed)),
            _ => None,
        };
        return Admit::Repeat { ack };
    }
    if !has_key || inflight.iter().any(|i| *i == id) {
        return Admit::Drop;
    }
    Admit::Open { id }
}

/// The receipt for `ob`: `{how: "none" | "clear" (+ wire) | "seal" | "unsent" (+ why)}`.
pub fn receipt_plan(own: Option<&str>, line: bool, ob: &str, sealed: bool, has_key: bool) -> Value {
    let own = match own {
        Some(o) if !o.is_empty() && line => o,
        _ => return json!({ "how": "none" }),
    };
    if !sealed {
        let wire = format!("{{\"_dsack\":{},\"sender\":{}}}", super::json::js_str(ob), super::json::js_str(own));
        return json!({ "how": "clear", "wire": wire });
    }
    if !has_key {
        return json!({ "how": "unsent", "why": "no sync key" });
    }
    json!({ "how": "seal" })
}
