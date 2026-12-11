//! The line between my device and a CONTACT's Nest — its crypto (card 10
//! part `nestLine`, cover 6147 part 6147dr), for the native app, which has
//! no WebCrypto. The web keeps its own (`nest-contact-line.ts`, 4353d); the
//! strings and the derivations here are the same byte for byte, and the
//! Nest's half (`daemon/nest/nest-contact-line.js`) is the far end of both.
//!
//! * `channel` {lineKey} → the mesh's channel id (HKDF-SHA-256 of the line
//!   key, info `aregoland-nest-contact-line/v1|channel`, base64url, 32
//!   characters); the room per pair is the mesh's (`pair_room` with `ncl:`);
//! * `kid` {lineKey} → the key's id a v2 knock names (5146);
//! * `knock` {lineKey, to, from, at, kid?} → `{data, proof}`: the knock's
//!   string (v1, or v2 with the kid) and its HMAC proof under the knock key —
//!   the device signs `data|proof` itself;
//! * `checkKnock` {msg, ownId, now} → `{ok, nestId}` or `{ok:false, why}`: a
//!   knock in MY inbox from a Nest whose card I hold (`aregoland_contact_nests`),
//!   within 10 minutes, the card's key and kid, the proof, the Nest's key
//!   hashing to its id and its signature over `data|proof`. A door of a
//!   house member (4896) is not taken here (no houses on native yet);
//! * `openFrame` {lineKey, sender, receiver, raw} → the frame's JSON text,
//!   or null (AES-GCM under the seal key, AAD `aregoland/nest-line-frame/v1|S|R`);
//! * `receiptHolds` {id, sha, size, headSha, sender, receiver, at, sig, jwk}
//!   → whether the receiver's signature over the receipt string holds;
//! * the action `sealFrame` {lineKey, sender, receiver, obj} → base64 of IV ‖
//!   ciphertext (a fresh IV, hence an action).

use serde_json::{json, Value};

use super::nest_carry::{id_hex, same_device};
use super::Obj;
use crate::crypto;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// A knock older or newer than this is refused.
pub const KNOCK_SKEW_MS: f64 = 10.0 * 60_000.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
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

fn hkdf(line_key: &str, info: &str) -> Result<Vec<u8>, CoreError> {
    let bits = crypto::hkdf_sha256(line_key.as_bytes(), &[], format!("aregoland-nest-contact-line/v1|{info}").as_bytes(), 32)
        .map_err(|e| bad(format!("cloud nestLine: hkdf {e:?}")))?;
    Ok(bits.to_vec())
}

/// `deriveLine(..).channelId`.
pub fn channel_id(line_key: &str) -> Result<String, CoreError> {
    Ok(crypto::b64url(&hkdf(line_key, "channel")?).chars().take(32).collect())
}

/// `lineKid`.
pub fn line_kid(line_key: &str) -> String {
    crypto::b64url(&crypto::sha256(&[format!("aregoland/nest-line-kid/v1|{line_key}").as_bytes()])).chars().take(22).collect()
}

/// `knockSignedData`.
pub fn knock_data(to: &str, from: &str, at: &str, kid: Option<&str>) -> String {
    match kid {
        Some(k) => format!("aregoland/nest-line-knock/v2|{}|{}|{k}|{at}", id_hex(to), id_hex(from)),
        None => format!("aregoland/nest-line-knock/v1|{}|{}|{at}", id_hex(to), id_hex(from)),
    }
}

fn frame_aad(sender: &str, receiver: &str) -> String {
    format!("aregoland/nest-line-frame/v1|{}|{}", id_hex(sender), id_hex(receiver))
}

fn device_ok(s: &str) -> bool {
    (8..=80).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn kid_ok(s: &str) -> bool {
    s.len() == 22 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn verify_ec(jwk: Option<&Jv>, sig: &str, data: &str) -> bool {
    let (Some(x), Some(y)) = (text(get(jwk, "x")), text(get(jwk, "y"))) else { return false };
    let Ok(key) = crypto::P256Public::from_jwk(&x, &y) else { return false };
    crate::js::atob(sig).is_some_and(|raw| key.verify(data.as_bytes(), &raw))
}

/// `checkNestKnock` without the house door: the card's Nest or the reason.
fn check_knock(cx: &Context, msg: Option<&Jv>, own: &str, now: f64) -> Result<String, &'static str> {
    let v = match get(msg, "v") {
        Some(Jv::Num(n)) if *n == 1.0 || *n == 2.0 => *n,
        _ => return Err("form"),
    };
    if text(get(msg, "type")).as_deref() != Some("nest_line_knock") {
        return Err("form");
    }
    let kid = text(get(msg, "kid"));
    if v == 2.0 && !kid.as_deref().is_some_and(kid_ok) {
        return Err("form");
    }
    let from = text(get(msg, "from")).filter(|f| device_ok(f)).ok_or("to")?;
    let to = text(get(msg, "to")).filter(|t| same_device(Some(t), Some(own))).ok_or("to")?;
    let at = text(get(msg, "at")).ok_or("time")?;
    let when = crate::js::parse_iso(&at).ok_or("time")? as f64;
    if (now - when).abs() > KNOCK_SKEW_MS {
        return Err("time");
    }
    let (Some(proof), Some(sig)) = (text(get(msg, "proof")), text(get(msg, "sig"))) else { return Err("form") };
    let jwk = get(msg, "jwk").filter(|j| j.truthy()).ok_or("form")?;
    let raw = cx.store.get(&crate::doors::keys::AREGOLAND_CONTACT_NESTS).ok().flatten().and_then(|b| String::from_utf8(b).ok());
    let all = raw.as_deref().and_then(Jv::parse);
    let nest = match &all {
        Some(Jv::Obj(o)) => o.keys().filter_map(|k| o.get(k)).find(|n| {
            text(get(Some(n), "nestId")).is_some_and(|id| same_device(Some(&id), Some(&from))) && text(get(get(Some(n), "line"), "key")).is_some()
        }),
        _ => None,
    };
    let nest = nest.ok_or(if get(msg, "door").is_some() { "door" } else { "no-card" })?;
    let nest_id = text(get(Some(nest), "nestId")).unwrap_or_default();
    let line_key = text(get(get(Some(nest), "line"), "key")).unwrap_or_default();
    let card_jwk = get(Some(nest), "jwk");
    if text(get(Some(jwk), "x")) != text(get(card_jwk, "x")) || text(get(Some(jwk), "y")) != text(get(card_jwk, "y")) {
        return Err("jwk");
    }
    if v == 2.0 && kid.as_deref() != Some(line_kid(&line_key).as_str()) {
        return Err("kid");
    }
    let data = knock_data(&to, &from, &at, if v == 2.0 { kid.as_deref() } else { None });
    let knock_key = hkdf(&line_key, "knock").map_err(|_| "proof")?;
    let proven = crate::js::atob(&proof).is_some_and(|tag| crypto::hmac_sha256_verify(&knock_key, &[data.as_bytes()], &tag));
    if !proven {
        return Err("proof");
    }
    let key = match (text(get(card_jwk, "x")), text(get(card_jwk, "y"))) {
        (Some(x), Some(y)) => crypto::P256Public::from_jwk(&x, &y).map_err(|_| "jwk")?,
        _ => return Err("jwk"),
    };
    if !same_device(Some(&crate::formats::account::device_id(&key)), Some(&nest_id)) {
        return Err("jwk");
    }
    if !verify_ec(card_jwk, &sig, &format!("{data}|{proof}")) {
        return Err("signature");
    }
    Ok(nest_id)
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    Ok(match q {
        "channel" => Value::String(channel_id(&s(m, "lineKey")?)?),
        "kid" => Value::String(line_kid(&s(m, "lineKey")?)),
        "knock" => {
            let (key, to, from, at) = (s(m, "lineKey")?, s(m, "to")?, s(m, "from")?, s(m, "at")?);
            let kid = m.opt_string("kid").map_err(bad)?;
            let data = knock_data(&to, &from, &at, kid.as_deref());
            let proof = crypto::b64(&crypto::hmac_sha256(&hkdf(&key, "knock")?, &[data.as_bytes()]));
            json!({ "data": data, "proof": proof })
        }
        "checkKnock" => {
            let msg = m.opt_string("msg").map_err(bad)?.and_then(|t| Jv::parse(&t));
            let own = s(m, "ownId")?;
            let now = match m.value("now") {
                Some(Jv::Num(n)) => n,
                _ => return Err(bad("cloud nestLine: `now` is no number".into())),
            };
            match check_knock(cx, msg.as_ref(), &own, now) {
                Ok(nest) => json!({ "ok": true, "nestId": nest }),
                Err(why) => json!({ "ok": false, "why": why }),
            }
        }
        "openFrame" => {
            let (key, sender, receiver, raw) = (s(m, "lineKey")?, s(m, "sender")?, s(m, "receiver")?, s(m, "raw")?);
            let seal = hkdf(&key, "seal")?;
            let opened = crate::js::atob(&raw)
                .filter(|b| b.len() >= 29)
                .and_then(|b| crypto::aes_gcm_decrypt(&seal, &b[..12], frame_aad(&sender, &receiver).as_bytes(), &b[12..]).ok())
                .and_then(|p| String::from_utf8(p.to_vec()).ok())
                .filter(|t| matches!(Jv::parse(t), Some(Jv::Obj(_))));
            opened.map(Value::String).unwrap_or(Value::Null)
        }
        "receiptHolds" => {
            let (id, sha, head_sha, sender, receiver, at, sig) = (s(m, "id")?, s(m, "sha")?, s(m, "headSha")?, s(m, "sender")?, s(m, "receiver")?, s(m, "at")?, s(m, "sig")?);
            let size = match m.value("size") {
                Some(Jv::Num(n)) => n,
                _ => return Err(bad("cloud nestLine: `size` is no number".into())),
            };
            let jwk = m.opt_string("jwk").map_err(bad)?.and_then(|t| Jv::parse(&t));
            let data = format!(
                "aregoland/nest-line-receipt/v1|{id}|{sha}|{}|{head_sha}|{}|{}|{at}",
                crate::js::js_num(size),
                id_hex(&sender),
                id_hex(&receiver)
            );
            Value::Bool(verify_ec(jwk.as_ref(), &sig, &data))
        }
        other => return Err(bad(format!("cloud nestLine: unknown question `{other}`"))),
    })
}

/// The action `sealFrame`: base64 of IV ‖ AES-GCM(seal key, AAD, the object's JSON).
pub(super) fn seal_frame(m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    let (key, sender, receiver, obj) = (s(m, "lineKey")?, s(m, "sender")?, s(m, "receiver")?, s(m, "obj")?);
    if !matches!(Jv::parse(&obj), Some(Jv::Obj(_))) {
        return Err(bad("cloud nestLine: `obj` is no JSON object".into()));
    }
    let iv = crypto::random::<12>().map_err(|e| bad(format!("cloud nestLine: iv {e:?}")))?;
    let ct = crypto::aes_gcm_encrypt(&hkdf(&key, "seal")?, &iv, frame_aad(&sender, &receiver).as_bytes(), obj.as_bytes())
        .map_err(|e| bad(format!("cloud nestLine: seal {e:?}")))?;
    let mut out = iv.to_vec();
    out.extend_from_slice(&ct);
    Ok(Value::String(crypto::b64(&out)))
}
