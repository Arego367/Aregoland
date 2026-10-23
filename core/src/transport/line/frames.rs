//! The frames of the signaling line, byte for byte as the web writes them
//! (`JSON.stringify` key order; vector `signaling-line.json`).
//!
//! ```text
//! client → server
//!   {"type":"auth_challenge_request"}
//!   {"type":"auth","deviceId":…,<before_key…>,"publicKeyJwk":{…},<after_key…>,"signature":…,"timestamp":"<ms>",
//!        "auth_v":3,"session_jwk":{"kty":"EC","crv":"P-256","x":…,"y":…},"binding":…,<tail…>,"frame_key":"<64 hex>"[,"client_type":…]}
//!   {"type":"join","roomId":…}                     (login line: plain, the auth proved it)
//!   {"type":"join","roomId":…,"selfId":"<uuid>","mux":true[,"deviceId":…,"publicKeyJwk":{…},
//!        "signature":…,"timestamp":…,"auth_v":3,"session_jwk":{…},"binding":…]}
//!   {"type":"auth_identity",<proof of a further own identity, purpose auth-identity>}
//!   {"type":"leave","roomId":…}
//!   {"type":"ping"}
//!   {<caller's frame>,"room":…}                    (sendToRoom: `{...frame, room}`)
//! server → client
//!   {"type":"auth_challenge","nonce":"<base64url, 1..64>"}
//!   {"type":"auth_ok","device_id":…,"proven":true|false,…}   {"type":"auth_error","error":…}
//!   {"type":"joined","room":…[,"peers":n][,"gegenseite":b][,"abgewiesen":true]}
//!   {"type":"peer_joined","room":…,"peers":n[,"gegenseite":b]}   {"type":"peer_left","room":…,"peers":n}
//!   {"type":"join_rejected","room":…,"reason":"proof_required|not_a_member|full|replaced|too_many_rooms|room_id_too_long|…"}
//!   {"type":"pong"}
//!   anything else: a room frame (offer/answer/ice/…/_dsrelay), tagged with "room"
//!   a frame the server built for a proven login line ends in ,"srv":"<HMAC hex>"}
//! ```

use serde_json::Value;

use super::proof::{jwk_text, ProofFields};

fn s(v: &str) -> String {
    Value::String(v.to_string()).to_string()
}

pub const CHALLENGE_REQUEST: &str = "{\"type\":\"auth_challenge_request\"}";
pub const PING: &str = "{\"type\":\"ping\"}";

/// The proof fields in the order `getLineProof` returns them (after a spread,
/// a key already in the object keeps its place — the frames below put none
/// of these before the proof).
fn proof_fields(p: &ProofFields) -> String {
    format!(
        "\"deviceId\":{},\"publicKeyJwk\":{},\"signature\":{},\"timestamp\":{},\"auth_v\":3,\"session_jwk\":{},\"binding\":{}",
        s(&p.device_id),
        p.public_jwk_text,
        s(&p.signature),
        s(&p.timestamp),
        jwk_text(&p.session_key),
        s(&p.binding)
    )
}

/// signaling-mux.ts `sendJoin`: `{type:'join', roomId, selfId, mux:true, ...(proof ?? {})}`.
pub fn join(room: &str, self_id: &str, proof: Option<&ProofFields>) -> String {
    match proof {
        Some(p) => format!("{{\"type\":\"join\",\"roomId\":{},\"selfId\":{},\"mux\":true,{}}}", s(room), s(self_id), proof_fields(p)),
        None => format!("{{\"type\":\"join\",\"roomId\":{},\"selfId\":{},\"mux\":true}}", s(room), s(self_id)),
    }
}

/// `JSON.stringify(getLineProof(…))`: the proof object alone, in its own order.
pub fn proof_json(proof: &ProofFields) -> String {
    format!("{{{}}}", proof_fields(proof))
}

/// inbox-identities.ts `proveOne`: `{type:'auth_identity', ...proof}`.
pub fn auth_identity(proof: &ProofFields) -> String {
    format!("{{\"type\":\"auth_identity\",{}}}", proof_fields(proof))
}

/// signaling-mux.ts `leaveRoom`.
pub fn leave(room: &str) -> String {
    format!("{{\"type\":\"leave\",\"roomId\":{}}}", s(room))
}

/// The line's own fields: the caller's `head`/`tail` never set them.
const OWN_FIELDS: &[&str] = &["type", "deviceId", "publicKeyJwk", "signature", "timestamp", "auth_v", "session_jwk", "binding", "frame_key", "client_type"];

fn push_fields(out: &mut String, fields: &[(String, Value)]) {
    for (k, v) in fields {
        if OWN_FIELDS.contains(&k.as_str()) {
            continue;
        }
        out.push(',');
        out.push_str(&s(k));
        out.push(':');
        out.push_str(&v.to_string());
    }
}

/// The app's own fields of a login frame, in the places the web puts them
/// (use-inbox-listener.ts `handleOpen`): `before_key` between `deviceId` and
/// `publicKeyJwk` (`displayName`), `after_key` after `publicKeyJwk`
/// (`fsk_stufe`, the watch lists, `hideOnlineStatus`), `tail` after the proof
/// (`sealCert`). Fields the line writes itself are skipped if given.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LoginFields {
    pub before_key: Vec<(String, Value)>,
    pub after_key: Vec<(String, Value)>,
    pub tail: Vec<(String, Value)>,
    /// `client_type` after `frame_key` (`'aregoland-desktop'` on desktop shells).
    pub client_type: Option<String>,
}

/// The login of a line (use-inbox-listener.ts `handleOpen`):
/// `{type:'auth', deviceId, <before_key>, publicKeyJwk, <after_key>, ...proof, <tail>, frame_key, client_type?}`.
/// The proof's `deviceId`/`publicKeyJwk` keep the places they already have
/// (a spread does not move a key). Without a proof the frame still goes out —
/// the server answers `proven:false` (P14), it is not swallowed.
pub fn auth(device_id: &str, public_jwk_text: &str, fields: &LoginFields, proof: Option<&ProofFields>, frame_key: Option<&str>) -> String {
    let mut out = format!("{{\"type\":\"auth\",\"deviceId\":{}", s(device_id));
    push_fields(&mut out, &fields.before_key);
    out.push_str(&format!(",\"publicKeyJwk\":{}", public_jwk_text));
    push_fields(&mut out, &fields.after_key);
    if let Some(p) = proof {
        out.push_str(&format!(
            ",\"signature\":{},\"timestamp\":{},\"auth_v\":3,\"session_jwk\":{},\"binding\":{}",
            s(&p.signature),
            s(&p.timestamp),
            jwk_text(&p.session_key),
            s(&p.binding)
        ));
    }
    push_fields(&mut out, &fields.tail);
    if let Some(fk) = frame_key {
        out.push_str(&format!(",\"frame_key\":{}", s(fk)));
    }
    if let Some(ct) = &fields.client_type {
        out.push_str(&format!(",\"client_type\":{}", s(ct)));
    }
    out.push('}');
    out
}

/// The plain join of a login line (use-inbox-listener.ts): `{type:'join', roomId}` —
/// the line proved itself in its `auth`, the server reads the session.
pub fn join_plain(room: &str) -> String {
    format!("{{\"type\":\"join\",\"roomId\":{}}}", s(room))
}

/// signaling-mux.ts `sendToRoom`: `JSON.stringify({...frame, room})` over
/// the caller's object TEXT. Without a `room` key the text keeps its bytes
/// and gets `,"room":…` before its closing brace (what the spread gives);
/// with one, the object is written again with `room` replaced (same fields,
/// serde's key order). `None` for anything that is not a JSON object.
pub fn to_room(frame_text: &str, room: &str) -> Option<String> {
    let v: Value = serde_json::from_str(frame_text).ok()?;
    let obj = v.as_object()?;
    if obj.contains_key("room") {
        let mut obj = obj.clone();
        obj.insert("room".into(), Value::String(room.to_string()));
        return Some(Value::Object(obj).to_string());
    }
    let t = frame_text.trim();
    let body = t.strip_suffix('}')?.trim_end();
    if obj.is_empty() {
        return Some(format!("{{\"room\":{}}}", s(room)));
    }
    Some(format!("{body},\"room\":{}}}", s(room)))
}
