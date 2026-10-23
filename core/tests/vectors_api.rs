//! The signed server API against the web app's own requests (api.json,
//! 3642l): for every case the core builds the same canonical string from the
//! same call, puts the web's signature into the same request, and the core's
//! server mirror accepts the web's request.

use aregoland_core::crypto::P256Public;
use aregoland_core::transport::api::verify::{self, ServerState};
use aregoland_core::transport::api::{self, ApiCall, Call, SessionTokens, Step};
use aregoland_core::transport::{HttpRequest, Method};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/api.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn public(jwk: &Value) -> P256Public {
    P256Public::from_jwk(jwk["x"].as_str().unwrap(), jwk["y"].as_str().unwrap()).unwrap()
}

fn call_of(c: &Value) -> Call {
    let route = api::route(c["route"].as_str().unwrap()).unwrap_or_else(|| panic!("no route {}", c["route"]));
    let k = &c["call"];
    let mut call = Call::new(route, k["signerId"].as_str().unwrap());
    for p in k["path"].as_array().unwrap() {
        call = call.path(p.as_str().unwrap());
    }
    for q in k["query"].as_array().unwrap() {
        call = call.query(q[0].as_str().unwrap(), q[1].as_str().unwrap());
    }
    for f in k["fields"].as_array().unwrap() {
        call = call.field(f[0].as_str().unwrap(), f[1].clone());
    }
    if k["publicJwk"].is_object() {
        call = call.key(k["publicJwk"].clone());
    }
    call
}

fn decode(s: &str) -> String {
    let s = s.replace('+', " ");
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap());
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap()
}

/// JSON-valued proof fields compare as JSON values, everything else as text.
fn same_value(name: &str, a: &str, b: &str) -> bool {
    if name.ends_with("pubkey") {
        return serde_json::from_str::<Value>(a).ok() == serde_json::from_str::<Value>(b).ok();
    }
    a == b
}

fn assert_same(name: &str, core: &HttpRequest, web: &Value) {
    let method = match core.method {
        Method::Get => "GET",
        Method::Post => "POST",
        Method::Put => "PUT",
        Method::Delete => "DELETE",
    };
    assert_eq!(method, web["method"], "{name}: method");
    let (cp, cq) = core.path.split_once('?').unwrap_or((&core.path, ""));
    let wpath = web["path"].as_str().unwrap();
    let (wp, wq) = wpath.split_once('?').unwrap_or((wpath, ""));
    assert_eq!(cp, wp, "{name}: path");
    let pairs = |q: &str| q.split('&').filter(|x| !x.is_empty()).map(|x| { let (k, v) = x.split_once('=').unwrap(); (decode(k), decode(v)) }).collect::<Vec<_>>();
    let (cqs, wqs) = (pairs(cq), pairs(wq));
    assert_eq!(cqs.len(), wqs.len(), "{name}: query {cq} vs {wq}");
    for ((ck, cv), (wk, wv)) in cqs.iter().zip(wqs.iter()) {
        assert_eq!(ck, wk, "{name}: query order");
        assert!(same_value(ck, cv, wv), "{name}: query {ck}: {cv} vs {wv}");
    }
    let wh: Vec<(String, String)> = web["headers"].as_array().unwrap().iter().map(|h| (h[0].as_str().unwrap().into(), h[1].as_str().unwrap().into())).collect();
    assert_eq!(core.headers.len(), wh.len(), "{name}: headers {:?} vs {:?}", core.headers, wh);
    for ((cn, cv), (wn, wv)) in core.headers.iter().zip(wh.iter()) {
        assert_eq!(cn, wn, "{name}: header order");
        assert!(same_value(cn, cv, wv), "{name}: header {cn}: {cv} vs {wv}");
    }
    let wb = web["body"].as_str().unwrap();
    if wb.is_empty() {
        assert!(core.body.is_empty(), "{name}: body");
    } else {
        let c: Value = serde_json::from_slice(&core.body).unwrap();
        let w: Value = serde_json::from_str(wb).unwrap();
        assert_eq!(c, w, "{name}: body");
    }
}

#[test]
fn core_builds_the_webs_requests() {
    let doc = vectors();
    let key = public(&doc["identity"]["publicJwk"]);
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 10);
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_i64().unwrap();
        let call = call_of(c);
        let req = match c["signed"].as_str() {
            Some(signed) => {
                let p = api::prepare(&call, now).unwrap();
                assert_eq!(p.canonical.as_deref(), Some(signed), "{name}: canonical");
                let sig = c["signature"].as_str().unwrap();
                assert!(aregoland_core::formats::account::verify_data(&key, sig, signed), "{name}: web signature");
                p.finish(Some(sig), c["call"]["token"].as_str())
            }
            None => {
                let mut tokens = SessionTokens::new();
                let t = c["call"]["token"].as_str().unwrap();
                assert!(tokens.adopt(&call.signer_id, &serde_json::json!({"type": "auth_identity_ok", "session_token": t}), now));
                match ApiCall::new(call.clone()).start(now, &tokens) {
                    Step::Send(r) => r,
                    s => panic!("{name}: token-only call wants {s:?}"),
                }
            }
        };
        assert_same(name, &req, &c["request"]);
    }
}

#[test]
fn the_mirror_accepts_the_webs_requests() {
    let doc = vectors();
    let me = doc["identity"]["deviceId"].as_str().unwrap().to_string();
    for c in doc["cases"].as_array().unwrap() {
        let name = c["name"].as_str().unwrap();
        let w = &c["request"];
        let method = match w["method"].as_str().unwrap() {
            "GET" => Method::Get,
            "POST" => Method::Post,
            "PUT" => Method::Put,
            _ => Method::Delete,
        };
        let req = HttpRequest {
            method,
            path: w["path"].as_str().unwrap().into(),
            headers: w["headers"].as_array().unwrap().iter().map(|h| (h[0].as_str().unwrap().into(), h[1].as_str().unwrap().into())).collect(),
            body: w["body"].as_str().unwrap().as_bytes().to_vec(),
        };
        let route = api::route(c["route"].as_str().unwrap()).unwrap();
        let mut server = ServerState { now: c["now"].as_i64().unwrap(), ..Default::default() };
        if let Some(t) = c["call"]["token"].as_str() {
            server.sessions.push((t.into(), me.clone(), server.now + api::SESSION_TTL_MS));
        }
        assert_eq!(verify::verify(route, &req, &server), Ok(me.clone()), "{name}");
    }
}
