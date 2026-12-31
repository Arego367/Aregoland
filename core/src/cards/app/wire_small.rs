//! Small rules of the live line's receive side (4931b), moved into the core
//! from `src/app/lib/internal-control-types.ts` (507b/539a) and
//! `src/app/lib/reply-quote.ts` (3382y). Asked as card App part `wire`:
//!
//! * **internal packets** (`internal`, 507b/539a): a `_t` of the list is a
//!   packet the receiver handles silently and never shows as chat text — the
//!   rendered chat types (`file`, `group_msg`, `msg`) are not on it;
//!   `looksInternal`: a raw text carrying the `_t` marker of such a type
//!   (`"_t"\s*:\s*"…"`, its first match) is one too, even when it does not
//!   parse;
//! * **the quote of a reply** (3382y): `forWire` — the quoted message's id,
//!   its text cut to 400 units, whose it is (`mine`) and, in a circle, the
//!   author's device (`by`); `read` — a usable `re` from the wire or `null`
//!   (an id of 1–200 units, a text, a boolean `mine`; a `by` of 1–200 units
//!   kept); `fromWire` — how the receiver labels it: from its own history
//!   first („Du" for an own message, else the stored label, the member's
//!   name or the sender's name), without it from `mine`/`by`; `ofStored` —
//!   the `re` of a message in the history for a resend.
//!
//! The history lookup by id and the two name lookups (`isMe`, `nameOf`) stay
//! on the web: the core gets the found message and says which lookup the
//! label takes. Answers that carry texts cross as JSON texts written with
//! JavaScript's bytes (a cut may leave half a surrogate pair).

use serde_json::{json, Value};

use crate::jsv::jv::{type_error, u16s, Jv};
use crate::jsv::text::js_space;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The longest quote text that travels (`REPLY_TEXT_MAX`).
pub const REPLY_TEXT_MAX: usize = 400;

/// The `_t` types never shown as chat (`INTERNAL_CONTROL_TYPES`).
pub const INTERNAL_CONTROL_TYPES: &[&str] = &[
    "device_roster", "profile_share",
    "calendar_invite", "calendar_invite_cancel", "calendar_rsvp",
    "calendar_proposal", "calendar_proposal_response",
    // 3300g: an older client may still send the appointment request's packets.
    "slot_request", "slot_response", "slot_withdraw", "event_alternative_proposal",
    // 2944e #23: the history restore.
    "history_restore_request", "history_restore_chunk", "calendar_resync_offer",
    "booking_relay", "absence_relay",
    "task_invite", "task_status_update", "task_list_invite", "task_list_item_status",
    "task_list_invite_revoke", "task_invite_revoke", "task_invite_decline",
    "task_approval_report", "task_approval_decision",
    "moment_start", "moment_chunk", "moment_revoke", "moment_react", "moment_comment",
    "moment_media_hold", "moment_media_request",
    "group_call_ring", "group_call_cancel", "group_call_key", "group_call_live",
    "pocket_money_config", "pocket_money_entry", "pocket_money_request",
    // 6791bb: an older client may still send the former family point.
    "family_reward",
    "family_round",
    // 5737: a place on a Nest offered to a contact, and the contact's answer.
    "nest_invite", "nest_invite_answer",
    "house_points",
    "house_chat",
    // Retired kind (Aras 1039b): no longer sent, still in the net.
    "family_group",
    "group_areas",
    "pinboard_post",
    "bring_list_post",
    "food_offer_post",
    "meal_suggestion_post",
    "shopping_list_post",
    "poll_post",
    "timetable_plan",
    "cost_item",
    "budget_item",
    "points_item",
    "attachment_start", "attachment_chunk",
    "room_task_upsert", "room_task_remove", "room_task_comment",
    "group_event", "mls_welcome",
    "group_file_start", "group_file_chunk", "file_start", "file_chunk", "file_resume",
    // 802 (4.77): the packet receipt and the delta ask.
    "pkt_ack", "delivery_state_request", "delivery_state",
    // 1816 (card 0.69): the ask before a resend and its answer.
    "delivery_have_request", "delivery_have",
];

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("wire: {why}"))
}

/// `INTERNAL_CONTROL_TYPES.has(t)`: only a text of the list.
pub fn is_internal(t: Option<&Jv>) -> bool {
    match t {
        Some(Jv::Str(u)) => INTERNAL_CONTROL_TYPES.iter().any(|k| u16s(k) == *u),
        _ => false,
    }
}

/// `looksLikeInternalControlText(raw)`.
pub fn looks_internal(raw: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = raw else { return false };
    let marker = u16s("\"_t\"");
    // `raw.match(/"_t"\s*:\s*"([^"]+)"/)`: the first place the whole pattern holds.
    let q = b'"' as u16;
    let mut at = 0;
    while at + marker.len() <= s.len() {
        if s[at..at + marker.len()] == marker[..] {
            let mut i = at + marker.len();
            while i < s.len() && js_space(s[i]) {
                i += 1;
            }
            if i < s.len() && s[i] == b':' as u16 {
                i += 1;
                while i < s.len() && js_space(s[i]) {
                    i += 1;
                }
                if i < s.len() && s[i] == q {
                    let start = i + 1;
                    if let Some(len) = s[start..].iter().position(|&u| u == q) {
                        if len > 0 {
                            return is_internal(Some(&Jv::Str(s[start..start + len].to_vec())));
                        }
                    }
                }
            }
        }
        at += 1;
    }
    false
}

/// `v.slice(0, REPLY_TEXT_MAX)` on a text (or an array); anything else has no `slice`.
fn cut(v: &Jv) -> Result<Jv, CoreError> {
    match v {
        Jv::Str(u) => Ok(Jv::Str(u[..u.len().min(REPLY_TEXT_MAX)].to_vec())),
        Jv::Arr(l) => Ok(Jv::Arr(l[..l.len().min(REPLY_TEXT_MAX)].to_vec())),
        _ => Err(type_error("text.slice is not a function")),
    }
}

/// `(v ?? "").slice(0, REPLY_TEXT_MAX)`.
fn cut_or_empty(v: Option<&Jv>) -> Result<Jv, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Jv::s("")),
        Some(v) => cut(v),
    }
}

fn put(o: &mut crate::js::JsObject<Jv>, k: &str, v: Option<&Jv>) {
    // JSON.stringify drops an `undefined` member; it never crossed.
    if let Some(v) = v {
        o.set(k, v.clone());
    }
}

/// `replyForWire(quoted, authorDeviceId)`.
fn for_wire(quoted: &Jv, author: Option<&Jv>) -> Result<Jv, CoreError> {
    let mut re = Jv::obj();
    put(&mut re, "id", quoted.get("id"));
    re.set("text", cut_or_empty(quoted.get("text"))?);
    let mine = quoted.get("sender").is_some_and(|s| s.is_str("me"));
    re.set("mine", Jv::Bool(mine));
    let by = if mine { author } else { quoted.get("senderDeviceId") };
    if let Some(by) = by.filter(|b| b.truthy()) {
        re.set("by", by.clone());
    }
    Ok(Jv::Obj(re))
}

fn short_id(v: Option<&Jv>) -> Option<&[u16]> {
    match v {
        Some(Jv::Str(u)) if !u.is_empty() && u.len() <= 200 => Some(u),
        _ => None,
    }
}

/// `readWireReply(raw)`.
fn read(raw: Option<&Jv>) -> Result<Jv, CoreError> {
    let Some(r @ (Jv::Obj(_) | Jv::Arr(_))) = raw else { return Ok(Jv::Null) };
    let Some(id) = short_id(r.get("id")) else { return Ok(Jv::Null) };
    let (Some(text @ Jv::Str(_)), Some(Jv::Bool(mine))) = (r.get("text"), r.get("mine")) else { return Ok(Jv::Null) };
    let mut re = Jv::obj();
    re.set("id", Jv::Str(id.to_vec()));
    re.set("text", cut(text)?);
    re.set("mine", Jv::Bool(*mine));
    if let Some(by) = short_id(r.get("by")) {
        re.set("by", Jv::Str(by.to_vec()));
    }
    Ok(Jv::Obj(re))
}

/// `replyFromWire(re, history, senderName, isMe, nameOf)` with the history's
/// message of the same id handed in (`own`). The answer is the stored quote;
/// where its label is a lookup the web makes, `nameOf` names the device to
/// look up, and with `isMe` the label is „Du" when that device is the
/// person's own, else that lookup.
fn from_wire(re: &Jv, own: Option<&Jv>, sender_name: Option<&Jv>) -> Result<Jv, CoreError> {
    let mut out = Jv::obj();
    let mut ask_name: Option<Jv> = None;
    let mut ask_me = false;
    let id = re.get("id").cloned();
    let (text, sender) = if let Some(own) = own.filter(|o| !matches!(o, Jv::Null)) {
        let sender = if own.get("sender").is_some_and(|s| s.is_str("me")) {
            Some(Jv::s("Du"))
        } else if let Some(label) = own.get("senderLabel").filter(|l| l.truthy()) {
            Some(label.clone())
        } else if let Some(dev) = own.get("senderDeviceId").filter(|d| d.truthy()) {
            ask_name = Some(dev.clone());
            None
        } else {
            sender_name.cloned()
        };
        let mine = match own.get("text") {
            Some(t) => cut(t)?,
            None => return Err(type_error("Cannot read properties of undefined (reading 'slice')")),
        };
        let text = if mine.truthy() { Some(mine) } else { re.get("text").cloned() };
        (text, sender)
    } else {
        let sender = if re.get("mine").is_some_and(Jv::truthy) {
            sender_name.cloned()
        } else {
            match re.get("by").filter(|b| b.truthy()) {
                None => Some(Jv::s("Du")),
                Some(by) => {
                    ask_name = Some(by.clone());
                    ask_me = true;
                    None
                }
            }
        };
        (re.get("text").cloned(), sender)
    };
    put(&mut out, "id", id.as_ref());
    put(&mut out, "text", text.as_ref());
    put(&mut out, "sender", sender.as_ref());
    let mut answer = Jv::obj();
    answer.set("reply", Jv::Obj(out));
    if let Some(dev) = ask_name {
        answer.set(if ask_me { "isMe" } else { "nameOf" }, dev);
    }
    Ok(Jv::Obj(answer))
}

/// `replyOfStored(msg, history, authorDeviceId)` with the history's message
/// of the quoted id handed in (`quoted`); `null` for no quote.
fn of_stored(msg: &Jv, quoted: Option<&Jv>, author: Option<&Jv>) -> Result<Jv, CoreError> {
    let Some(q) = msg.get("replyTo").filter(|q| !matches!(q, Jv::Null)) else { return Ok(Jv::Null) };
    let Some(qid) = q.get("id").filter(|i| i.truthy()) else { return Ok(Jv::Null) };
    if let Some(quoted) = quoted.filter(|v| !matches!(v, Jv::Null)) {
        return for_wire(quoted, author);
    }
    let mut re = Jv::obj();
    re.set("id", qid.clone());
    re.set("text", cut_or_empty(q.get("text"))?);
    re.set("mine", Jv::Bool(q.get("sender").is_some_and(|s| s.is_str("Du"))));
    Ok(Jv::Obj(re))
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"wire": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "wire question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "internal" => json!(is_internal(a.get("t"))),
        "looksInternal" => json!(looks_internal(a.get("raw"))),
        "types" => json!(INTERNAL_CONTROL_TYPES),
        "forWire" => {
            let quoted = a.get("quoted").cloned().unwrap_or(Jv::Null);
            if matches!(quoted, Jv::Null) {
                return Err(type_error("Cannot read properties of null (reading 'id')"));
            }
            Value::String(for_wire(&quoted, a.get("author"))?.text())
        }
        "read" => Value::String(read(a.get("raw"))?.text()),
        "fromWire" => {
            let re = a.get("re").cloned().unwrap_or(Jv::Null);
            Value::String(from_wire(&re, a.get("own"), a.get("senderName"))?.text())
        }
        "ofStored" => {
            let msg = a.get("msg").cloned().unwrap_or(Jv::Null);
            Value::String(of_stored(&msg, a.get("quoted"), a.get("author"))?.text())
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
