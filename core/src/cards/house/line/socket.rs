//! The house line's login (1273, `space-socket-auth.ts`): `space-chat:` and
//! `space-meta:` join their room only after a PROVEN session — first `auth`
//! with the ownership proof bound to this line, then `join`, and only after
//! `auth_ok` with `proven: true`. The socket, its timer and the proof's
//! signing stay on the web; what each frame means is here.
//!
//! * `spaceLineAuthFrame` — `{type: "auth", ...proof, watchIds: []}`: the
//!   house line watches nobody and says nothing about presence
//!   (`hideOnlineStatus` stays out, 1659). No proof, no frame — the line is
//!   closed (S10: no answer is a no).
//! * `spaceLineAuthReply` — one frame from the server:
//!   `none` (not the login's), `challenge` (the line's nonce, read by the
//!   proof), `refused` (`auth_ok` without `proven: true` — `auth_ok` does not
//!   mean „proof accepted", 1247; drop the kept proof, close), `error`
//!   (`auth_error`: drop the proof, close), or `ready` with the session token
//!   the server handed out (`token`, `ttl` as sent; kept for the identity the
//!   line logged in as, 3301).

use serde_json::{json, Value};

use super::super::js::{self, answer, R};
use super::super::sync::members::{opt, truthy};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub fn query(op: &str, m: &mut Members) -> Option<R<Value>> {
    match op {
        "spaceLineAuthFrame" => Some((|| Ok(answer(auth_frame(js::arg(m, "proof")?.as_ref()))))()),
        "spaceLineAuthReply" => Some((|| reply(js::arg(m, "data")?.as_ref()))()),
        _ => None,
    }
}

/// The `auth` frame over a line proof, or `undefined` without one.
pub fn auth_frame(proof: Option<&Jv>) -> Option<Jv> {
    if !truthy(proof) {
        return None;
    }
    let mut o = Jv::obj();
    o.set("type", Jv::s("auth"));
    for (k, v) in proof.map(Jv::spread).unwrap_or_default().iter() {
        o.set(k, v.clone());
    }
    o.set("watchIds", Jv::Arr(Vec::new()));
    Some(Jv::Obj(o))
}

/// What one frame of the server means for the login.
pub fn reply(data: Option<&Jv>) -> R<Value> {
    if !truthy(data) {
        return Ok(json!({ "kind": "none" }));
    }
    let ty = opt(data, "type")?;
    let Some(Jv::Str(_)) = ty else { return Ok(json!({ "kind": "none" })) };
    let ty = ty.unwrap();
    if ty.is_str("auth_challenge") {
        return Ok(json!({ "kind": "challenge" }));
    }
    if ty.is_str("auth_ok") {
        if !matches!(opt(data, "proven")?, Some(Jv::Bool(true))) {
            return Ok(json!({ "kind": "refused" }));
        }
        let token = opt(data, "session_token")?;
        let mut out = json!({ "kind": "ready" });
        if matches!(&token, Some(Jv::Str(t)) if !t.is_empty()) {
            out["token"] = answer(token);
            // `session_token_ttl_ms` as the server sent it (`null` = absent).
            out["ttl"] = answer(opt(data, "session_token_ttl_ms")?);
        }
        return Ok(out);
    }
    if ty.is_str("auth_error") {
        return Ok(json!({ "kind": "error" }));
    }
    Ok(json!({ "kind": "none" }))
}
