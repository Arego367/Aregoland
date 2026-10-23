//! The server's half, mirrored: given a request as it arrives and what the
//! server holds (the live keys of the online devices, the granted node keys,
//! the issued session tokens), who is calling — or why not.
//!
//! This is `verifyIdentityOwnership` + `isTimestampFresh` +
//! `suppliedKeyAnchorError` + `callerIsDevice` + `provenCallerFromSession` +
//! `proofField` + `verifyPushRequest` of `signaling-server/server.js`, read
//! through the route catalogue. It serves the attack tests (every refusal
//! the server gives, proven against the same bytes the builder writes) and a
//! core that checks a peer's signed request (a house node). The server stays
//! the authority; the node check in `$W/nodecheck` holds this mirror and the
//! builder to the real `server.js`.

use serde_json::{Map, Value};

use super::{canonical_of, signer_in, stamp_ms, Auth, Carrier, KeySource, Route, Sig, Signer, View};
use crate::crypto::P256Public;
use crate::formats::account;
use crate::transport::{HttpRequest, Millis};

/// What the server holds at the time of the request.
#[derive(Debug, Clone, Default)]
pub struct ServerState {
    pub now: Millis,
    /// `onlineIdentityKeys` (the key a device proved on its live WS login)
    /// and `grantedNodeKey` — by device / node id.
    pub live_keys: Vec<(String, P256Public)>,
    /// The stored node rows (`/space-node/confirm`): by token.
    pub node_keys: Vec<(String, P256Public)>,
    /// `session_tokens`: (token, device id, expires at).
    pub sessions: Vec<(String, String, Millis)>,
}

impl ServerState {
    fn live_key(&self, id: &str) -> Option<&P256Public> {
        let id = account::normalized_id(id);
        self.live_keys.iter().find(|(d, _)| account::normalized_id(d) == id).map(|(_, k)| k)
    }
    /// `provenCallerFromSession`.
    pub fn session_caller(&self, token: Option<&str>) -> Option<&str> {
        let token = token?;
        self.sessions.iter().find(|(t, _, exp)| t == token && *exp >= self.now).map(|(_, d, _)| d.as_str())
    }
}

/// The server's error codes the mirror gives back.
pub const SIGNATURE_REQUIRED: &str = "signature_required";
pub const TIMESTAMP_SKEW: &str = "timestamp_skew";
pub const KEY_ID_MISMATCH: &str = "key_id_mismatch";
pub const INVALID_SIGNATURE: &str = "invalid_signature";
pub const SESSION_REQUIRED: &str = "session_token_required";
pub const NOT_THIS_ROUTE: &str = "not_found";
/// The `*_mismatch` family: the body's `…_by` is not the header's id.
pub const SIGNER_MISMATCH: &str = "signer_mismatch";

/// A request as the server parsed it.
#[derive(Debug, Clone)]
pub struct Parsed {
    pub path: Vec<String>,
    pub query: Vec<(String, String)>,
    pub body: Map<String, Value>,
    pub headers: Vec<(String, String)>,
}

impl Parsed {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

fn percent_decode(s: &str, plus_space: bool) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                let h = s.get(i + 1..i + 3)?;
                out.push(u8::from_str_radix(h, 16).ok()?);
                i += 3;
            }
            b'+' if plus_space => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

/// Match `req` against the route (method, path pattern) and parse it.
pub fn parse(route: &Route, req: &HttpRequest) -> Option<Parsed> {
    if req.method != route.method {
        return None;
    }
    let (path, qs) = match req.path.split_once('?') {
        Some((p, q)) => (p, q),
        None => (req.path.as_str(), ""),
    };
    let want: Vec<&str> = route.path.split('/').collect();
    let got: Vec<&str> = path.split('/').collect();
    if want.len() != got.len() {
        return None;
    }
    let mut segs = vec![];
    for (w, g) in want.iter().zip(got.iter()) {
        if *w == "{}" {
            if g.is_empty() {
                return None;
            }
            segs.push(percent_decode(g, false)?);
        } else if w != g {
            return None;
        }
    }
    let query = qs
        .split('&')
        .filter(|p| !p.is_empty())
        .filter_map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            Some((percent_decode(k, true)?, percent_decode(v, true)?))
        })
        .collect();
    let body = if req.body.is_empty() {
        Map::new()
    } else {
        match serde_json::from_slice::<Value>(&req.body) {
            Ok(Value::Object(m)) => m,
            _ => Map::new(),
        }
    };
    Some(Parsed { path: segs, query, body, headers: req.headers.clone() })
}

fn jwk_of(v: Option<&Value>) -> Option<Value> {
    match v? {
        Value::Object(_) => v.cloned(),
        // node announce: the key as JSON text; header/query proof: JSON text.
        Value::String(s) => serde_json::from_str::<Value>(s).ok().filter(Value::is_object),
        _ => None,
    }
}

/// The signature check of one scheme over a parsed request; Ok(signer id).
pub fn check_signature(sig: &Sig, p: &Parsed, server: &ServerState) -> Result<String, &'static str> {
    let header_id = p.header("x-aregoland-id").unwrap_or("").to_string();
    let signer = match sig.signer {
        Signer::Header => header_id,
        _ => signer_in(&sig.signer, "", &p.path, &p.query, &p.body),
    };
    let (signature, stamp, jwk) = match sig.carrier {
        Carrier::Body { sig: sf, ts, key } => (
            p.body.get(sf).and_then(Value::as_str).map(String::from),
            p.body.get(ts).filter(|v| v.is_number() || v.is_string()).map(super::js_string),
            match sig.signer {
                Signer::Payload => super::payload_of(&p.body).and_then(|x| jwk_of(x.get("publicKeyJwk"))),
                _ => key.and_then(|k| jwk_of(p.body.get(k))),
            },
        ),
        Carrier::Headers => (
            p.header("x-aregoland-signature").filter(|s| !s.is_empty() && s.len() <= 4096).map(String::from),
            p.header("x-aregoland-timestamp").map(String::from),
            jwk_of(p.header("x-aregoland-pubkey").map(|s| Value::String(s.into())).as_ref()),
        ),
        Carrier::Query { sig: sf, ts, key } => {
            let q = |k: &str| p.query.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
            (q(sf), q(ts), key.and_then(|k| jwk_of(q(k).map(Value::String).as_ref())))
        }
        Carrier::HeadersLegacyQuery { sig: sf, ts, key } => {
            let q = |k: &str| p.query.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
            let h = |n: &str| p.header(n).filter(|s| !s.is_empty() && s.len() <= 4096).map(String::from);
            let jwk = h("x-aregoland-pubkey").or_else(|| key.and_then(q));
            (h("x-aregoland-signature").or_else(|| q(sf)), h("x-aregoland-timestamp").or_else(|| q(ts)), jwk_of(jwk.map(Value::String).as_ref()))
        }
    };
    let unstamped = matches!(sig.stamp, super::Stamp::None);
    let stamp = if unstamped { Some(String::new()) } else { stamp };
    if let Some(f) = sig.echo {
        if p.body.get(f).map(super::js_string).as_deref() != Some(signer.as_str()) {
            return Err(SIGNER_MISMATCH);
        }
    }
    let (Some(signature), Some(stamp)) = (signature, stamp) else { return Err(SIGNATURE_REQUIRED) };
    if signer.is_empty() || signature.is_empty() {
        return Err(SIGNATURE_REQUIRED);
    }
    if !unstamped {
        match stamp_ms(&stamp) {
            Some(ms) if (server.now - ms).abs() <= sig.window_ms => {}
            _ => return Err(TIMESTAMP_SKEW),
        }
    }
    let supplied = jwk.as_ref().and_then(account::public_from_jwk);
    let keys: Vec<P256Public> = match sig.key {
        KeySource::LiveOnly => server.live_key(&signer).cloned().into_iter().collect(),
        KeySource::LiveOrSupplied => {
            // suppliedKeyAnchorError: a supplied key must hash to the id.
            if jwk.is_some() && !supplied.as_ref().is_some_and(|k| account::key_self_certifies(&signer, k)) {
                return Err(KEY_ID_MISMATCH);
            }
            server.live_key(&signer).cloned().into_iter().chain(supplied).collect()
        }
        KeySource::Node => {
            let from_body = jwk_of(p.body.get("public_key")).as_ref().and_then(account::public_from_jwk);
            from_body
                .or_else(|| server.node_keys.iter().find(|(t, _)| *t == signer).map(|(_, k)| k.clone()))
                .into_iter()
                .collect()
        }
    };
    let view = View { path: &p.path, query: &p.query, body: &p.body, signer_id: &signer, stamp: &stamp };
    let canons = std::iter::once(&sig.canon).chain(sig.accepted.iter());
    for canon in canons {
        let text = canonical_of(canon, &view);
        if keys.iter().any(|k| account::verify_any_identity_signature(k, &signature, &text)) {
            return Ok(signer);
        }
    }
    Err(INVALID_SIGNATURE)
}

/// The whole check of one route: Ok(the proven caller's id).
pub fn verify(route: &Route, req: &HttpRequest, server: &ServerState) -> Result<String, &'static str> {
    let p = parse(route, req).ok_or(NOT_THIS_ROUTE)?;
    let token_caller = server.session_caller(p.header("x-session-token")).map(String::from);
    match &route.auth {
        Auth::Session => token_caller.ok_or(SESSION_REQUIRED),
        // SignedWithToken: the token only lifts the body cap (server 24108).
        Auth::Signed(sig) | Auth::NodeKey(sig) | Auth::SignedWithToken(sig) => check_signature(sig, &p, server),
        Auth::SessionOrSigned(sig) => {
            // callerIsDevice: the token of exactly the id the request names.
            let named = match sig.signer {
                Signer::Header => p.header("x-aregoland-id").unwrap_or("").to_string(),
                _ => signer_in(&sig.signer, "", &p.path, &p.query, &p.body),
            };
            if !named.is_empty() && token_caller.as_deref() == Some(named.as_str()) {
                return Ok(named);
            }
            check_signature(sig, &p, server)
        }
        Auth::SessionElseSigned(sig) => match token_caller {
            Some(c) => Ok(c),
            None => check_signature(sig, &p, server),
        },
        Auth::SessionAndSigned(sig) => {
            let caller = token_caller.ok_or(SESSION_REQUIRED)?;
            let signer = check_signature(sig, &p, server)?;
            if caller != signer {
                return Err(SESSION_REQUIRED);
            }
            Ok(signer)
        }
    }
}
