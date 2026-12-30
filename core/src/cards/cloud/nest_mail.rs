//! Handing a packet to a contact's Nest (4459f; card 10, 4220bn/4220bo/
//! 4353d), moved into the core from `nest-mail-send.ts`: when my line to a
//! contact device is down, the packet goes to that person's Nest (its card
//! from the contact roster), sealed to the Nest and signed by this device,
//! and the Nest's signed receipt clears it like the device's own.
//!
//! * the signed strings of a mail and its receipt (`mailSigned`,
//!   `ackSigned`; device ids as bare upper-case hex);
//! * option C (5975, Aras: the Nest keeps a mail and receipts it only when
//!   one of its owner's devices took it): a mail of a sender who knows C
//!   carries `hold: 1` inside its seal (the signed string stays v1, so a
//!   Nest from before still takes it); the Nest's two further signed answers `held` (kept,
//!   not yet taken) and `undeliverable` (nobody took it within
//!   `NEST_MAIL_HOLD_MS`, deleted) — `answerSigned`; which of the three
//!   answers a frame is (`answerKind`); and the light question a sender
//!   sends instead of the whole mail once it is held (`askFrame`);
//! * how a deleted message is taken back from the Nest that holds it (7218:
//!   `withdrawKey`, a hash of the packet, and `withdrawFrame`);
//! * which Nest a peer's packet goes to (`nestForPeer`: the contact whose
//!   anchor or attested device the peer is);
//! * what its receipt clears (`receiptIds`: a packet's `_ob`, else the
//!   message id of a text or group message; `offerIds`: the caller's own
//!   receipt when it names one);
//! * whether this device may hand it over (`offerMay`: an identity that
//!   signs without a touch, a Nest that is not me, a line of my own
//!   identity);
//! * the open mails (`pendingSweep`: a mail not on the line forgotten after
//!   10 minutes; `resendHold`: the same mail not sent again within 60 s, or
//!   while its line transfer runs);
//! * the mail id (`mailId`, the carry's: base64url of SHA-256 of
//!   `<room>|<inner>`, 32 characters);
//! * the way (`way`: over the contact line when the Nest has one and the
//!   packet fits its 512 Ki-character head and it is open or a body goes
//!   with it; a body never goes through the server; else the inbox) and the
//!   inbox cap (`inboxFits`);
//! * a receipt's frame before its signature is checked (`ackHead`,
//!   `ackBody`).
//!
//! What stays on the web: the signaling rooms and their idle timers, the
//! contact line, WebCrypto (the seal, the signature and its check, a key's
//! fingerprint), the stores the Nest cards and rosters are read from.

use serde_json::{json, Value};

use super::nest_carry::{carry_id, id_hex, same_device};
use super::Obj;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::CoreError;

/// The Nest's own cap on a sealed mail (`MAIL_MAX_SEALED_CHARS`).
pub const NEST_MAIL_MAX_SEALED_CHARS: f64 = 14_913_081.0 + 131_072.0;
/// A mail whose receipt is out is not sent again within this.
pub const NEST_MAIL_RESEND_MS: f64 = 60_000.0;
/// A mail not on the line is forgotten after this.
pub const NEST_MAIL_PENDING_MS: f64 = 10.0 * 60_000.0;
/// Option C (5975, Aras 5975y): a held mail nobody took is deleted and answered `undeliverable` after this.
pub const NEST_MAIL_HOLD_MS: f64 = 7.0 * 24.0 * 60.0 * 60_000.0;
/// Option C: a held mail is asked after at most this often (the ask, not the bytes).
pub const NEST_MAIL_ASK_MS: f64 = 10.0 * 60_000.0;
/// The largest packet that goes in the head of a contact-line transfer.
pub const LINE_INNER_MAX_CHARS: f64 = 512.0 * 1024.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud nestMail: `{k}` is no JSON"))),
    }
}

fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match v {
        Some(Jv::Obj(o)) => o.get(k),
        _ => None,
    }
}

fn text(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestMail: `{k}` is no number"))),
    }
}

fn flag(m: &mut Obj, k: &str) -> bool {
    matches!(m.value(k), Some(Jv::Bool(true)))
}

fn ids(msg: Vec<Jv>, packet: Vec<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("msgIds", Jv::Arr(msg));
    o.set("packetIds", Jv::Arr(packet));
    Jv::Obj(o)
}

/// `receiptIdsOf(tag, payload)`: a packet's `_ob`, else the id of a text or
/// group message; `None` when the receipt would clear nothing.
fn receipt_ids(tag: &str, payload: &str) -> Option<Jv> {
    let p = Jv::parse(payload)?;
    if !matches!(p, Jv::Obj(_)) {
        return None;
    }
    if let Some(ob) = text(get(Some(&p), "_ob")).filter(|s| !s.is_empty()) {
        return Some(ids(Vec::new(), vec![Jv::s(&ob)]));
    }
    if matches!(tag, "untagged:message" | "untagged:group-message") {
        if let Some(id) = text(get(Some(&p), "id")).filter(|s| !s.is_empty()) {
            return Some(ids(vec![Jv::s(&id)], Vec::new()));
        }
    }
    None
}

fn len_of(v: Option<&Jv>) -> usize {
    match v {
        Some(Jv::Arr(a)) => a.len(),
        _ => 0,
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    Ok(match q {
        "mailSigned" => {
            let (nest, from, id, sha) = (s(m, "nestId")?, s(m, "from")?, s(m, "id")?, s(m, "sha")?);
            Value::String(mail_signed(&nest, &from, &id, &sha))
        }
        "answerSigned" => {
            // 5975: the Nest's `held` and `undeliverable` answers, in the receipt's shape.
            let (kind, id, from, nest, at) = (s(m, "kind")?, s(m, "id")?, s(m, "from")?, s(m, "nest")?, s(m, "at")?);
            let word = match kind.as_str() {
                "held" => "nest-mail-held",
                "undeliverable" => "nest-mail-undeliverable",
                "ack" => "nest-mail-ack",
                other => return Err(bad(format!("cloud nestMail: unknown answer `{other}`"))),
            };
            Value::String(format!("aregoland/{word}/v1|{id}|{}|{}|{at}", id_hex(&from), id_hex(&nest)))
        }
        "answerKind" => {
            // 5975: which of the Nest's three answers a frame is (`ack`, `held`,
            // `undeliverable`), or null — the head only, its signature is checked after.
            let msg = arg(m, "msg")?;
            let kind = match text(get(msg.as_ref(), "type")).as_deref() {
                Some("nest_mail_ack") => Some("ack"),
                Some("nest_mail_held") => Some("held"),
                Some("nest_mail_undeliverable") => Some("undeliverable"),
                _ => None,
            };
            let ok = matches!(get(msg.as_ref(), "v"), Some(Jv::Num(n)) if *n == 1.0) && text(get(msg.as_ref(), "id")).is_some();
            match kind {
                Some(k) if ok => Value::String(k.into()),
                _ => Value::Null,
            }
        }
        "askFrame" => {
            // 5975: the question for a held mail — its id, its sender and the
            // proof (the packet's sha256 hex, which only sender and Nest know), no body.
            let (id, from, proof) = (s(m, "id")?, s(m, "from")?, s(m, "proof")?);
            Value::String(json!({ "type": "nest_mail_ask", "v": 1, "id": id, "from": from, "proof": proof }).to_string())
        }
        "withdrawKey" => {
            // 7218: what takes a packet back from whoever keeps it sealed (a
            // contact's Nest, the relay mailbox) — a hash of the packet, so
            // the sender's devices and nobody on the way know it.
            let text = format!("aregoland/mail-withdraw/v1|{}", s(m, "inner")?);
            Value::String(crate::crypto::hex(&crate::crypto::sha256(&[text.as_bytes()])))
        }
        "withdrawFrame" => {
            let (id, from, key) = (s(m, "id")?, s(m, "from")?, s(m, "key")?);
            Value::String(json!({ "type": "nest_mail_withdraw", "v": 1, "id": id, "from": from, "key": key }).to_string())
        }
        "ackSigned" => {
            let (id, from, nest, at) = (s(m, "id")?, s(m, "from")?, s(m, "nest")?, s(m, "at")?);
            Value::String(format!("aregoland/nest-mail-ack/v1|{id}|{}|{}|{at}", id_hex(&from), id_hex(&nest)))
        }
        "nestForPeer" => {
            // The first contact whose anchor is the peer, or whose attested
            // devices hold it; `-1` for none (and for no peer).
            let peer = s(m, "peer")?;
            let nests = arg(m, "nests")?;
            let mut at = -1.0;
            if !peer.is_empty() {
                if let Some(Jv::Arr(list)) = &nests {
                    for (i, n) in list.iter().enumerate() {
                        let anchor = text(get(Some(n), "anchor"));
                        let attested = matches!(get(Some(n), "attested"), Some(Jv::Arr(a)) if a.iter().any(|d| text(Some(d)).as_deref() == Some(&peer)));
                        if anchor.as_deref() == Some(&peer) || attested {
                            at = i as f64;
                            break;
                        }
                    }
                }
            }
            json!(at)
        }
        "receiptIds" => {
            let (tag, payload) = (s(m, "tag")?, s(m, "payload")?);
            match receipt_ids(&tag, &payload) {
                Some(v) => answer(v),
                None => Value::Null,
            }
        }
        "offerIds" => {
            // The caller's receipt when it names something, else the packet's.
            let receipt = arg(m, "receipt")?;
            let (tag, payload) = (s(m, "tag")?, s(m, "payload")?);
            let named = receipt.as_ref().filter(|r| len_of(get(Some(r), "msgIds")) > 0 || len_of(get(Some(r), "packetIds")) > 0);
            match named {
                Some(r) => answer(ids(
                    match get(Some(r), "msgIds") { Some(Jv::Arr(a)) => a.clone(), _ => Vec::new() },
                    match get(Some(r), "packetIds") { Some(Jv::Arr(a)) => a.clone(), _ => Vec::new() },
                )),
                None => match receipt_ids(&tag, &payload) {
                    Some(v) => answer(v),
                    None => Value::Null,
                },
            }
        }
        "offerMay" => {
            let me = arg(m, "me")?;
            let nest = s(m, "nestId")?;
            let room = s(m, "roomId")?;
            let touch = flag(m, "touch");
            let ok = match text(me.as_ref()) {
                Some(me) if !touch && !me.is_empty() => !same_device(Some(&nest), Some(&me)) && room.split(':').any(|p| p == me),
                _ => false,
            };
            Value::Bool(ok)
        }
        "pendingSweep" => {
            // The ids of open mails not on the line and older than 10 minutes.
            let now = num(m, "now")?;
            let pending = arg(m, "pending")?;
            let mut out = Vec::new();
            if let Some(Jv::Arr(list)) = &pending {
                for p in list {
                    let running = matches!(get(Some(p), "running"), Some(Jv::Bool(true)));
                    let at = match get(Some(p), "at") { Some(Jv::Num(n)) => *n, _ => f64::NAN };
                    if !running && now - at > NEST_MAIL_PENDING_MS {
                        out.push(get(Some(p), "id").cloned().unwrap_or(Jv::Null));
                    }
                }
            }
            answer(Jv::Arr(out))
        }
        "resendHold" => {
            // The same mail again: held while its transfer runs or within 60 s.
            let now = num(m, "now")?;
            let had = arg(m, "had")?;
            let hold = match &had {
                Some(h @ Jv::Obj(_)) => {
                    let running = matches!(get(Some(h), "running"), Some(Jv::Bool(true)));
                    let at = match get(Some(h), "at") { Some(Jv::Num(n)) => *n, _ => f64::NAN };
                    running || now - at < NEST_MAIL_RESEND_MS
                }
                _ => false,
            };
            Value::Bool(hold)
        }
        "mailId" => Value::String(carry_id(&s(m, "roomId")?, &s(m, "inner")?)),
        "lineFits" => {
            let has_line = flag(m, "hasLine");
            let inner = num(m, "innerLen")?;
            Value::Bool(has_line && inner <= LINE_INNER_MAX_CHARS)
        }
        "way" => {
            // `line` when a line stands and is open or carries a body; a body
            // never through the server; else the inbox.
            let (line, open, body) = (flag(m, "line"), flag(m, "open"), flag(m, "body"));
            let way = if line && (body || open) { "line" } else if body { "none" } else { "inbox" };
            Value::String(way.into())
        }
        "inboxFits" => Value::Bool(num(m, "sealed")? <= NEST_MAIL_MAX_SEALED_CHARS),
        "ackHead" => {
            let msg = arg(m, "msg")?;
            let ok = text(get(msg.as_ref(), "type")).as_deref() == Some("nest_mail_ack")
                && matches!(get(msg.as_ref(), "v"), Some(Jv::Num(n)) if *n == 1.0)
                && text(get(msg.as_ref(), "id")).is_some();
            Value::Bool(ok)
        }
        "ackBody" => {
            let msg = arg(m, "msg")?;
            let nest = s(m, "nestId")?;
            let ok = text(get(msg.as_ref(), "nest")).is_some_and(|n| same_device(Some(&n), Some(&nest)))
                && text(get(msg.as_ref(), "at")).is_some()
                && text(get(msg.as_ref(), "sig")).is_some()
                && get(msg.as_ref(), "jwk").is_some_and(Jv::truthy);
            Value::Bool(ok)
        }
        "answerHolds" => {
            // 6147df: one of the Nest's three answers, checked whole — its head,
            // the Nest it names, the key it carries hashing to that Nest's id
            // and its signature over the answer's string. The kind, or null.
            let msg = arg(m, "msg")?;
            let (me, nest) = (s(m, "me")?, s(m, "nestId")?);
            Value::from(answer_holds(msg.as_ref(), &me, &nest))
        }
        "limits" => json!({
            "sealedMax": NEST_MAIL_MAX_SEALED_CHARS, "resendMs": NEST_MAIL_RESEND_MS, "pendingMs": NEST_MAIL_PENDING_MS, "lineInnerMax": LINE_INNER_MAX_CHARS,
            "holdMs": NEST_MAIL_HOLD_MS, "askMs": NEST_MAIL_ASK_MS,
        }),
        other => return Err(bad(format!("cloud nestMail: unknown question `{other}`"))),
    })
}

// ── the native route's crypto (6147df) ─────────────────────────────────────

/// A JWK's point as the core's key, or `None`.
fn key_of(jwk: Option<&Jv>) -> Option<crate::crypto::P256Public> {
    let (x, y) = (text(get(jwk, "x"))?, text(get(jwk, "y"))?);
    crate::crypto::P256Public::from_jwk(&x, &y).ok()
}

/// `onAck`'s checks in one: the kind when the answer holds for `nest`.
fn answer_holds(msg: Option<&Jv>, me: &str, nest: &str) -> Option<&'static str> {
    let kind = match text(get(msg, "type")).as_deref() {
        Some("nest_mail_ack") => "ack",
        Some("nest_mail_held") => "held",
        Some("nest_mail_undeliverable") => "undeliverable",
        _ => return None,
    };
    if !matches!(get(msg, "v"), Some(Jv::Num(n)) if *n == 1.0) {
        return None;
    }
    let (id, at, sig, named) = (text(get(msg, "id"))?, text(get(msg, "at"))?, text(get(msg, "sig"))?, text(get(msg, "nest"))?);
    if !same_device(Some(&named), Some(nest)) {
        return None;
    }
    let key = key_of(get(msg, "jwk"))?;
    if !same_device(Some(&crate::formats::account::device_id(&key)), Some(nest)) {
        return None;
    }
    let word = match kind {
        "held" => "nest-mail-held",
        "undeliverable" => "nest-mail-undeliverable",
        _ => "nest-mail-ack",
    };
    let data = format!("aregoland/{word}/v1|{id}|{}|{}|{at}", id_hex(me), id_hex(nest));
    let raw = crate::js::atob(&sig)?;
    key.verify(data.as_bytes(), &raw).then_some(kind)
}

/// 6147df: `viaInbox`'s frame — `{inner, sig, to, kind, at, hold: 1}` sealed
/// (PWv1) to the Nest's key, base64, in `{type:'nest_mail', v:1, id, from,
/// jwk, sealed}`; null when the Nest's key does not read or the seal is over
/// the inbox cap. An action: the seal draws a fresh key and IV.
/// The string a mail's sender signs (`mailSigned`); the relay mailbox (6607b)
/// signs it with the recipient device in the Nest's place.
pub(super) fn mail_signed(nest: &str, from: &str, id: &str, sha: &str) -> String {
    format!("aregoland/nest-mail/v1|{}|{}|{id}|{sha}", id_hex(nest), id_hex(from))
}

pub(super) fn inbox_frame(m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    let (nest, id, from, inner, sig, to, kind, at) =
        (s(m, "nestId")?, s(m, "id")?, s(m, "from")?, s(m, "inner")?, s(m, "sig")?, s(m, "to")?, s(m, "kind")?, s(m, "at")?);
    let nest_jwk = arg(m, "nestJwk")?;
    let jwk = arg(m, "jwk")?;
    let Some(key) = key_of(nest_jwk.as_ref()) else { return Ok(Value::Null) };
    let body = json!({ "inner": inner, "sig": sig, "to": to, "kind": kind, "at": at, "hold": 1 }).to_string();
    let Ok(blob) = crate::formats::cross_owner::seal(&nest, &key, body.as_bytes()) else { return Ok(Value::Null) };
    use base64::Engine as _;
    let sealed = base64::engine::general_purpose::STANDARD.encode(blob);
    if sealed.len() as f64 > NEST_MAIL_MAX_SEALED_CHARS {
        return Ok(Value::Null);
    }
    let jwk: Value = jwk.map(|j| serde_json::from_str(&j.text()).unwrap_or(Value::Null)).unwrap_or(Value::Null);
    Ok(Value::String(json!({ "type": "nest_mail", "v": 1, "id": id, "from": from, "jwk": jwk, "sealed": sealed }).to_string()))
}
