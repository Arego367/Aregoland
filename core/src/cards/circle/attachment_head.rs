//! The head of a group attachment on the line and its sender binding (11.20,
//! 2944e #2, 2950q, 5.60; 4006), moved from `day-wire-guard.ts`
//! (`parseAttachmentStart`) and `use-p2p-handlers.ts`
//! (`attachmentSenderAdmitted`).
//!
//! It lives in the START module (card 0.134.5): the line reads every
//! `attachment_start` before it lays a single buffer for it, from the first
//! connection on — before the cards module stands.
//!
//! * The head (sent form): the attachment id in its form (`att-` and 20 hex
//!   digits), sender and container as wire ids (1–200 units, no control
//!   character), the mime as a mime, the kind `group` or `task` or none, the
//!   chunk count a whole number 1…600 (a count of four billion used to lay an
//!   array that froze the tab), the receipt id `_ob` dropped when malformed —
//!   the attachment then goes unacknowledged, not refused.
//! * The sender binding, at the head and again once the attachment is whole
//!   (the membership may change while it travels): the claimed sender is the
//!   line's peer by account, and a member of the container — the group's
//!   member list (card 11's groups, beside this part), or for `scope: 'task'`
//!   an invited member or the author of the shared task (5.60).
//!
//! What it asks the web (`ask.rs`): whether two ids are one account (card 4)
//! and a shared task's allowed ids (`taskAllowed`: the task store lives in
//! the cards module; `null` when the task is not here; then the shares that
//! wait for „Annehmen" are read, card 4 `consent`). The line's peer is
//! the web's (the pair room's other side).

use serde_json::Value;

use super::ask::{Ask, Halt, Run};
use super::groups;
use crate::cards::people::consent;
use crate::cards::cooking::jsx;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

/// Pieces of one attachment at most: 600 of 14 000 characters are some 8 MB.
pub const ATTACHMENT_MAX_CHUNKS: f64 = 600.0;
/// `WIRE_ID_MAX` of the wire guard.
pub const WIRE_ID_MAX: usize = 200;

#[derive(Debug, Clone)]
pub enum HeadQuery {
    /// `parseAttachmentStart(head)` — the head as JSON text; the read head
    /// as JSON text, or `"null"`.
    Read { head: String },
    /// `isAttachmentSenderAdmitted(info, peer)`.
    Admit { info: String, peer: Option<String>, answers: Option<Value> },
}

impl HeadQuery {
    pub fn parse(v: Value) -> Result<HeadQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "attachment head question")?;
        // The adapter's `circleAsk` hands answers on; only the binding asks.
        let answers = m.value("answers");
        let q = match q.as_str() {
            "read" => HeadQuery::Read { head: m.string("head")? },
            "admit" => HeadQuery::Admit { info: m.string("info")?, peer: m.opt_string("peer")?, answers },
            other => return Err(format!("attachment head question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

/// `ATTACHMENT_ID_RE`: `/^att-[0-9a-f]{20}$/`.
pub fn is_attachment_id(s: &[u16]) -> bool {
    s.len() == 24 && s[..4] == u16s("att-")[..] && s[4..].iter().all(|&u| (0x30..=0x39).contains(&u) || (0x61..=0x66).contains(&u))
}

/// `isWireId`: 1–200 units, none a control character (`/^[^\u0000-\u001f\u007f]+$/`).
pub fn is_wire_id(v: Option<&Jv>) -> bool {
    match v {
        Some(Jv::Str(s)) => !s.is_empty() && s.len() <= WIRE_ID_MAX && s.iter().all(|&u| u > 0x1f && u != 0x7f),
        _ => false,
    }
}

/// One side of a mime: `[a-z0-9][a-z0-9!#$&^_.+-]{0,63}`, letters in either
/// case (the expression is case-blind without `u`: ASCII letters only).
fn mime_side(s: &[u16]) -> bool {
    let alnum = |u: u16| u < 0x80 && (u as u8).is_ascii_alphanumeric();
    let rest = |u: u16| alnum(u) || u16s("!#$&^_.+-").contains(&u);
    !s.is_empty() && s.len() <= 64 && alnum(s[0]) && s[1..].iter().all(|&u| rest(u))
}

/// `MIME_RE`: two sides around one `/`.
pub fn is_mime(s: &[u16]) -> bool {
    let mut parts = s.split(|&u| u == b'/' as u16);
    match (parts.next(), parts.next(), parts.next()) {
        (Some(a), Some(b), None) => mime_side(a) && mime_side(b),
        _ => false,
    }
}

/// `parseAttachmentStart(raw)`: the head as the line may lay a buffer for it,
/// or `None`.
pub fn read_head(raw: &Jv) -> Option<Jv> {
    // `obj(raw)`: an object that is no array.
    let Jv::Obj(o) = raw else { return None };
    let id = match o.get("attachmentId") {
        Some(Jv::Str(s)) if is_attachment_id(s) => s.clone(),
        _ => return None,
    };
    if !is_wire_id(o.get("senderDeviceId")) || !is_wire_id(o.get("groupId")) {
        return None;
    }
    let mime = match o.get("mime") {
        Some(Jv::Str(s)) if is_mime(s) => s.clone(),
        _ => return None,
    };
    let scope = match o.get("scope") {
        None => None,
        Some(s) if s.is_str("group") || s.is_str("task") => Some(s.clone()),
        Some(_) => return None,
    };
    let n = match o.get("totalChunks") {
        Some(Jv::Num(n)) if n.fract() == 0.0 && n.is_finite() && *n > 0.0 && *n <= ATTACHMENT_MAX_CHUNKS => *n,
        _ => return None,
    };
    let mut out = JsObject::new();
    out.set("senderDeviceId", o.get("senderDeviceId").cloned().unwrap_or(Jv::Null));
    out.set("attachmentId", Jv::Str(id));
    out.set("mime", Jv::Str(mime));
    out.set("groupId", o.get("groupId").cloned().unwrap_or(Jv::Null));
    // `...(o.scope ? { scope } : {})` — both kinds are truthy.
    if let Some(s) = scope {
        out.set("scope", s);
    }
    out.set("totalChunks", Jv::Num(n));
    if is_wire_id(o.get("_ob")) {
        out.set("ob", o.get("_ob").cloned().unwrap_or(Jv::Null));
    }
    Some(Jv::Obj(out))
}

/// `isAttachmentSenderAdmitted(info, peerId)`.
fn admit(cx: &Context, ask: &mut Ask, info: &Jv, peer: Option<&Jv>) -> Run<bool> {
    let sender = info.prop("senderDeviceId").map_err(|_| jsx::type_err())?;
    if !peer.is_some_and(Jv::truthy) || !proven(ask, sender, peer) {
        return Ok(false);
    }
    let group = info.get("groupId");
    if info.get("scope").is_some_and(|s| s.is_str("task")) {
        // The task store's answer: its invited members' ids and its author.
        // 7128: a task not here yet may wait for „Annehmen" — a photo it names
        // comes in now, or it would be missing until the sender tries again.
        let held = || group.zip(info.get("attachmentId")).and_then(|(task, photo)| consent::held_photo_senders(cx, task, photo));
        let Some(allowed) = ask.task_allowed(group)?.or_else(held) else { return Ok(false) };
        let mut any = false;
        for id in &allowed {
            any = any || same(id, sender) || proven(ask, Some(id), sender);
        }
        return Ok(any);
    }
    let id = String::from_utf16_lossy(&jsx::to_js_string(group));
    let members = groups::load_members(cx, &id).map_err(Halt::Err)?;
    let mut any = false;
    for m in &members {
        let device = m.prop("deviceId").map_err(|_| jsx::type_err())?;
        any = any || device.zip(sender).is_some_and(|(a, b)| a.strict_eq(b)) || (device.is_none() && sender.is_none()) || proven(ask, device, sender);
    }
    Ok(any)
}

/// `a === b` of two values that may be `undefined`.
fn same(a: &Jv, b: Option<&Jv>) -> bool {
    b.is_some_and(|b| a.strict_eq(b))
}

/// `isSenderAccountProven(a, b)`: no answer is asked for a side that is not
/// set — the web's rule says `false` there at once.
fn proven(ask: &mut Ask, a: Option<&Jv>, b: Option<&Jv>) -> bool {
    if !a.is_some_and(Jv::truthy) || !b.is_some_and(Jv::truthy) {
        return false;
    }
    ask.account_proven(a, b)
}

pub fn query(cx: &Context, q: HeadQuery) -> Result<Value, CoreError> {
    Ok(match q {
        HeadQuery::Read { head } => {
            let read = Jv::parse(&head).as_ref().and_then(read_head);
            Value::String(read.map_or_else(|| "null".to_string(), |h| h.text()))
        }
        HeadQuery::Admit { info, peer, answers } => {
            let info = Jv::parse(&info).ok_or_else(|| CoreError::Format("attachment head: info is no JSON".into()))?;
            let peer = peer.as_deref().map(Jv::s);
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = admit(cx, &mut ask, &info, peer.as_ref()).map(Value::Bool);
            ask.finish(r)?
        }
    })
}
