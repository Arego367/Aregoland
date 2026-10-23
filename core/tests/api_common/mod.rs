//! Shared by transport_api.rs and attack_api.rs: a filled-in call for any
//! route of the catalogue, and a server that knows the caller.
#![allow(dead_code)]

use aregoland_core::crypto::{b64, P256Secret};
use aregoland_core::formats::account;
use aregoland_core::transport::api::verify::ServerState;
use aregoland_core::transport::api::{Call, Canon, Part, Route, Signer};
use serde_json::{json, Value};

pub const NOW: i64 = 1_792_584_000_000;

pub struct Who {
    pub key: P256Secret,
    pub id: String,
    pub jwk: Value,
}

pub fn who(seed: u8) -> Who {
    let key = P256Secret::from_bytes(&[seed; 32]).unwrap();
    let id = account::device_id(&key.public());
    let jwk = account::public_jwk(&key.public());
    Who { key, id, jwk }
}

fn put(call: &mut Call, name: &str, v: Value) {
    if !call.body.iter().any(|(k, _)| k == name) {
        call.body.push((name.into(), v));
    }
}

fn fill_parts(call: &mut Call, parts: &[Part]) {
    for p in parts {
        match p {
            // the server wants a JSON number for `version` (space-channel-acl 24118).
            Part::F("version") => put(call, "version", json!(3)),
            Part::F(k) | Part::E(k) | Part::Opt(k) => put(call, k, json!(format!("v-{k}"))),
            Part::B(k) | Part::B2(k, _) | Part::YesNo(k) | Part::True(k) => {
                if let Part::B2(a, b) = p {
                    put(call, a, json!({ *b: true, "issued_at": 1 }));
                } else {
                    put(call, k, json!(true));
                }
            }
            Part::J(k) => put(call, k, json!([0, 12])),
            Part::FskSet(k) => put(call, k, json!([12, 16, 18])),
            Part::IsTrue(k, _, _) | Part::OptTrue(k, _) => put(call, k, json!(true)),
            Part::IsStr(k, want, _, _) => put(call, k, json!(want)),
            Part::Int(k) => put(call, k, json!(1500)),
            Part::OptEq(k, v) => put(call, k, json!(v)),
            Part::AclsHash(k) => put(call, k, json!([{ "channel_id": "c1", "reader_ids": ["b", "a"] }])),
            Part::D(path) => {
                // Nest: {a: {b: {c: "v-…"}}}
                let mut v = json!(format!("v-{}", path.join(".")));
                for k in path.iter().skip(1).rev() {
                    v = json!({ *k: v });
                }
                if let Some((_, existing)) = call.body.iter_mut().find(|(k, _)| k == path[0]) {
                    merge(existing, v);
                } else {
                    call.body.push((path[0].into(), v));
                }
            }
            Part::Switches => {
                put(call, "nickname_self_edit", json!(true));
                put(call, "calls_enabled", json!(false));
                put(call, "max_call_participants", json!(4));
            }
            Part::Q(k) => {
                if !call.query.iter().any(|(n, _)| n == k) {
                    call.query.push(((*k).into(), format!("q-{k}")));
                }
            }
            Part::L(_) | Part::Ts | Part::Id | Part::P(_) | Part::PUp(_) => {}
        }
    }
}

fn merge(into: &mut Value, from: Value) {
    if let (Value::Object(a), Value::Object(b)) = (into, from) {
        for (k, v) in b {
            match a.get_mut(&k) {
                Some(x) => merge(x, v),
                None => {
                    a.insert(k, v);
                }
            }
        }
    }
}

/// A call for `route` signed by `w`, every signed part filled.
pub fn sample(route: &'static Route, w: &Who, with_key: bool) -> Call {
    let arity = route.path.matches("{}").count();
    let mut call = Call::new(route, &w.id);
    for i in 0..arity {
        call = call.path(&format!("seg{i}"));
    }
    if let Some(sig) = route.auth.sig() {
        if let Signer::Path(i) = sig.signer {
            call.path[i] = w.id.clone();
        }
        if let Signer::Query(q) = sig.signer {
            call.query.push((q.into(), w.id.clone()));
        }
        if let Signer::Payload = sig.signer {
            let p = json!({ "deviceId": w.id, "publicKeyJwk": w.jwk });
            call.body.push(("payload".into(), json!(b64(serde_json::to_string(&p).unwrap().as_bytes()))));
        }
        if let Signer::Body("token") = sig.signer {
            // Node routes: the signer is the node's token.
            call.signer_id = format!("tok-{}", route.name);
            call.body.push(("token".into(), json!(call.signer_id.clone())));
        }
        match sig.canon {
            Canon::Pipe(_, parts) | Canon::PushV2(_, parts) | Canon::Concat(parts) => fill_parts(&mut call, parts),
        }
        if matches!(sig.key, aregoland_core::transport::api::KeySource::Node) && route.name == "space-node-announce" {
            put(&mut call, "public_key", w.jwk.clone());
        }
        if with_key {
            call = call.key(w.jwk.clone());
        }
    }
    call
}

/// A server where `w` is online (live key), holds `token`, and owns the node rows.
pub fn server_for(w: &Who, live: bool, token: Option<&str>) -> ServerState {
    let mut s = ServerState { now: NOW, ..Default::default() };
    if live {
        s.live_keys.push((w.id.clone(), w.key.public()));
    }
    if let Some(t) = token {
        s.sessions.push((t.into(), w.id.clone(), NOW + 3_600_000));
    }
    for r in aregoland_core::transport::api::routes::ROUTES {
        s.node_keys.push((format!("tok-{}", r.name), w.key.public()));
    }
    s
}
