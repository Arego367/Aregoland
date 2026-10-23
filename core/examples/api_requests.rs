//! Requests for the node check (`$W/nodecheck/api-server.check.mjs`): for
//! every route of the catalogue, the core's own signed request and its attack
//! variants, as JSON on stdout. The node check sends them to a real
//! `signaling-server/server.js` and reads the server's verdict.
//!
//!   cargo run --release --example api_requests -- <now ms> <d b64url> <token A> <id B> <token B>
//!
//! Variants: `good` (the core's request), `badsig` (a signature over another
//! text), `stale` (signed 6 min ago: the replay of an old request), `swapped`
//! (a signed body/query field changed after signing), `path` (a signed path
//! segment changed after signing), `othertoken` (device B's token on a call
//! that names A, no signature), `nokey_offline` is not needed: A is online.

#[path = "../tests/api_common/mod.rs"]
mod api_common;

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::account;
use aregoland_core::transport::api::{self, routes::ROUTES, ApiCall, Auth, Call, Canon, Part, SessionTokens, Step};
use aregoland_core::transport::{HttpRequest, Method};
use serde_json::{json, Value};

fn out(route: &str, variant: &str, r: &HttpRequest) -> Value {
    json!({
        "route": route,
        "variant": variant,
        "method": match r.method { Method::Get => "GET", Method::Post => "POST", Method::Put => "PUT", Method::Delete => "DELETE" },
        "path": r.path,
        "headers": r.headers,
        "body": String::from_utf8_lossy(&r.body),
    })
}

fn parts(c: &Canon) -> &'static [Part] {
    match *c {
        Canon::Pipe(_, p) | Canon::PushV2(_, p) | Canon::Concat(p) => p,
    }
}

/// Field values that pass the server's form checks ahead of the signature
/// check (the generic sample's `v-<field>` strings do not), so the verdict
/// reaches the signature. Unsigned fields the route needs are here too.
fn extras(route: &str, id: &str, id_b: &str, now: i64) -> Vec<(&'static str, Value)> {
    let fp = "ab".repeat(32);
    match route {
        "contact-share" => vec![("sealed", json!("c2VhbGVk"))],
        "contact-ban-set" => vec![("target_id", json!(id_b))],
        "soft-block-set" | "space-ban-set" => vec![("device_id", json!(id_b))],
        "register-space" => vec![("space_id", json!("space-n2kapi")), ("name", json!("N2"))],
        "space-founder-gone-action" => vec![("action", json!("transfer"))],
        "join-respond" => vec![("action", json!("approve")), ("user_id", json!(id_b))],
        "space-sync-request" => vec![("founder_id", json!(id_b))],
        "child-settings-update" => vec![("kategorie", json!("language")), ("aktion", json!("update"))],
        "child-device-holds" => vec![("action", json!("list"))],
        "child-device-hold-answer" => vec![("action", json!("answer")), ("approve", json!(true))],
        "identity-device-hold" => vec![("action", json!("status")), ("new_device_id", json!(id_b))],
        "space-fsk-set" => vec![("space_id", json!("space-n2kapi")), ("fsk_stufen", json!([18]))],
        "identity-suspend" => vec![("action", json!("suspend")), ("target_device_id", json!(id_b)), ("proof_fingerprint", json!(fp))],
        "identity-revoke" => vec![("action", json!("revoke")), ("target_device_id", json!(id_b))],
        "support-report-proof" => vec![("fingerprint", json!(fp))],
        "fsk-self-set" => vec![("fsk_level", json!(12))],
        "push-register" => vec![("provider", json!("fcm")), ("token", json!("fcm-token-n2k"))],
        "identity-cloud-device-mode" => vec![("mode", json!("storage"))],
        "space-member-continue-verify" => vec![(
            "statement",
            json!({ "space_id": "space-n2kapi", "old": { "device_id": id_b }, "next": { "device_id": id }, "at": now }),
        )],
        _ => vec![],
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let now: i64 = a[1].parse().unwrap();
    let key = P256Secret::from_jwk_d(&a[2]).unwrap();
    let (token_a, id_b, token_b) = (a[3].clone(), a[4].clone(), a[5].clone());
    let id = account::device_id(&key.public());
    let w = api_common::Who { jwk: account::public_jwk(&key.public()), id: id.clone(), key };
    let mut list = vec![];
    let tokens = {
        let mut t = SessionTokens::new();
        t.adopt(&id, &json!({"type": "auth_ok", "session_token": token_a}), now);
        t
    };
    for r in ROUTES {
        let mut call = api_common::sample(r, &w, true);
        for (k, v) in extras(r.name, &id, &id_b, now) {
            match call.body.iter_mut().find(|(n, _)| n == k) {
                Some((_, old)) => *old = v,
                None => call.body.push((k.into(), v)),
            }
        }
        // Session-only routes: the token request, and B's token.
        let Some(sig) = r.auth.sig() else {
            if let Step::Send(req) = ApiCall::new(call.clone()).start(now, &tokens) {
                list.push(out(r.name, "good", &req));
            }
            let mut other = SessionTokens::new();
            other.adopt(&id, &json!({"type": "auth_ok", "session_token": "0".repeat(64)}), now);
            if let Step::Send(req) = ApiCall::new(call).start(now, &other) {
                list.push(out(r.name, "forgedtoken", &req));
            }
            continue;
        };
        let token = r.auth.needs_session().then_some(token_a.as_str());
        let p = api::prepare(&call, now).unwrap();
        let canonical = p.canonical.clone().unwrap();
        let good_sig = account::sign_data(&w.key, &canonical);
        list.push(out(r.name, "good", &p.clone().finish(Some(&good_sig), token)));
        list.push(out(r.name, "badsig", &p.clone().finish(Some(&account::sign_data(&w.key, &format!("{canonical}x"))), token)));
        if !matches!(sig.stamp, api::Stamp::None) {
            let old = api::prepare(&call, now - 6 * 60_000).unwrap();
            list.push(out(r.name, "stale", &old.sign_with(&w.key, token)));
        }
        // swapped: the first signed body or query field changed, old signature kept.
        let mut swapped: Option<Call> = None;
        for part in parts(&sig.canon) {
            match part {
                Part::F(k) if call.body.iter().any(|(n, _)| n == k) => {
                    let mut c = call.clone();
                    for (n, v) in c.body.iter_mut() {
                        if n == k {
                            *v = json!("swapped");
                        }
                    }
                    swapped = Some(c);
                    break;
                }
                Part::Q(k) if call.query.iter().any(|(n, _)| n == k) => {
                    let mut c = call.clone();
                    for (n, v) in c.query.iter_mut() {
                        if n == k {
                            *v = "swapped".into();
                        }
                    }
                    swapped = Some(c);
                    break;
                }
                _ => {}
            }
        }
        if let Some(c) = swapped {
            let mut p2 = api::prepare(&c, now).unwrap();
            p2.stamp = p.stamp.clone();
            list.push(out(r.name, "swapped", &p2.finish(Some(&good_sig), token)));
        }
        // path: a signed segment changed (not the signer's own: that is the id).
        if let Some(Part::P(i)) = parts(&sig.canon).iter().find(|x| matches!(x, Part::P(_))) {
            if !matches!(sig.signer, api::Signer::Path(j) if j == *i) {
                let mut c = call.clone();
                c.path[*i] = "other-seg".into();
                let p2 = api::prepare(&c, now).unwrap();
                list.push(out(r.name, "path", &p2.finish(Some(&good_sig), token)));
            }
        }
        // othertoken: B's token on a call that names A, without a signature.
        if matches!(r.auth, Auth::SessionOrSigned(_)) {
            let mut tb = SessionTokens::new();
            tb.adopt(&id, &json!({"type": "auth_ok", "session_token": token_b}), now);
            if let Step::Send(req) = ApiCall::new(call.clone()).start(now, &tb) {
                list.push(out(r.name, "othertoken", &req));
            }
            if let Step::Send(req) = ApiCall::new(call.clone()).start(now, &tokens) {
                list.push(out(r.name, "owntoken", &req));
            }
        }
    }
    println!("{}", serde_json::to_string(&json!({ "id": id, "requests": list })).unwrap());
}
