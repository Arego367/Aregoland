//! The signed server API machine (3642l) through its whole protocol: the
//! catalogue holds together, every signed route's request passes the
//! server's check (mirror), the token paths (token alone, refused token →
//! signed way + relogin, session-only without a token), the one fresh-stamp
//! retry, the answer reader, and the token store.

mod api_common;
use api_common::*;

use aregoland_core::transport::api::verify::{self, ServerState};
use aregoland_core::transport::api::{self, routes::ROUTES, Answer, ApiCall, Auth, Canon, Carrier, KeySource, Part, Refusal, SessionTokens, Signer, Step};
use aregoland_core::transport::{HttpRequest, HttpResponse, Method};
use serde_json::json;

fn resp(status: u16, body: serde_json::Value) -> HttpResponse {
    HttpResponse { status, headers: vec![], body: serde_json::to_vec(&body).unwrap() }
}

fn tokens_for(id: &str, t: &str) -> SessionTokens {
    let mut s = SessionTokens::new();
    assert!(s.adopt(id, &json!({"type": "auth_identity_ok", "session_token": t}), NOW));
    s
}

fn header<'a>(r: &'a HttpRequest, n: &str) -> Option<&'a str> {
    r.headers.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str())
}

#[test]
fn the_catalogue_holds_together() {
    let mut names = std::collections::HashSet::new();
    let mut unnamed = vec![];
    assert!(ROUTES.len() > 120, "{} routes", ROUTES.len());
    for r in ROUTES {
        assert!(names.insert(r.name), "duplicate name {}", r.name);
        assert!(r.path.starts_with('/') && !r.path.contains('?'), "{}", r.name);
        let arity = r.path.matches("{}").count();
        if let Some(sig) = r.auth.sig() {
            if let Signer::Path(i) = sig.signer {
                assert!(i < arity, "{}: signer segment", r.name);
            }
            let parts: &[Part] = match sig.canon {
                Canon::Pipe(tag, p) => {
                    assert!(!tag.is_empty() || r.name.is_empty(), "{}: empty tag", r.name);
                    p
                }
                Canon::PushV2(_, p) | Canon::Concat(p) => p,
            };
            assert!(parts.contains(&Part::Ts) || sig.stamp == api::Stamp::None, "{}: the stamp is not signed", r.name);
            // The signer's id need not stand in the string: the key that
            // verifies IS the id (self-certifying). Listed for the report.
            if !parts.contains(&Part::Id) {
                unnamed.push(r.name);
            }
            for p in parts {
                if let Part::P(i) = p {
                    assert!(*i < arity, "{}: segment {i}", r.name);
                }
            }
            if matches!(sig.canon, Canon::PushV2(..)) {
                assert_eq!(sig.stamp, api::Stamp::Iso, "{}", r.name);
            }
            if matches!(sig.carrier, Carrier::Headers | Carrier::Query { .. }) {
                assert_eq!(r.method, Method::Get, "{}: proof outside the body on a non-GET", r.name);
            }
        }
    }
    eprintln!("signer id not in the signed string: {unnamed:?}");
    // The 2955br rule: no route takes its proof from the query (3642at moved
    // the last one, /fsk/status; 3999a dropped its old query form).
    let q: Vec<_> = ROUTES.iter().filter(|r| matches!(r.auth.sig().map(|s| s.carrier), Some(Carrier::Query { .. }))).map(|r| r.name).collect();
    assert!(q.is_empty(), "query proofs: {q:?}");
}

#[test]
fn every_signed_route_passes_the_server_check() {
    let w = who(7);
    let mut n = 0;
    for r in ROUTES {
        let Some(sig) = r.auth.sig() else { continue };
        let token = r.auth.needs_session().then_some("tok-a");
        // (a) with the self-certifying key in the request, server without a live key
        // (b) without a key, the device online.
        let modes: &[(bool, bool)] = match sig.key {
            KeySource::LiveOrSupplied => &[(true, false), (false, true)],
            KeySource::LiveOnly => &[(false, true)],
            KeySource::Node => &[(false, false)],
        };
        for &(with_key, live) in modes {
            if with_key && matches!(sig.carrier, Carrier::Body { key: None, .. }) && !matches!(sig.signer, Signer::Payload) {
                continue;
            }
            let call = sample(r, &w, with_key);
            let p = api::prepare(&call, NOW).unwrap();
            assert!(p.canonical.is_some(), "{}", r.name);
            let req = p.sign_with(&w.key, token);
            let server = server_for(&w, live, token);
            let got = verify::verify(r, &req, &server);
            assert_eq!(got, Ok(call.signer_id.clone()), "{} (key {with_key}, live {live}): {}", r.name, String::from_utf8_lossy(&req.body));
            n += 1;
        }
    }
    assert!(n > 100, "{n}");
}

#[test]
fn stamps_and_carriers_as_the_routes_want() {
    let w = who(8);
    // ISO stamp in the body (push v2) with sig_v 2.
    let p = api::prepare(&sample(api::route("push-sync-wakeup").unwrap(), &w, true), NOW).unwrap();
    let body: serde_json::Value = serde_json::from_slice(&p.clone().sign_with(&w.key, None).body).unwrap();
    assert_eq!(body["timestamp"], "2026-10-21T12:00:00.000Z");
    assert_eq!(body["sig_v"], 2);
    assert_eq!(p.canonical.as_deref(), Some(format!("aregoland/push-sync-wakeup/v2|{}|v-target_device_id|2026-10-21T12:00:00.000Z|seen", w.id).as_str()));
    // the optional `seen` joins the string only when it is JSON `true` (server 34927).
    let mut other = sample(api::route("push-sync-wakeup").unwrap(), &w, true);
    other.body.retain(|(k, _)| k != "seen");
    let other = other.field("seen", "true");
    assert!(api::prepare(&other, NOW).unwrap().canonical.unwrap().ends_with("2026-10-21T12:00:00.000Z"));
    // ms stamp as a JSON number.
    let req = api::prepare(&sample(api::route("invite-heartbeat").unwrap(), &w, true), NOW).unwrap().sign_with(&w.key, None);
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(body["timestamp"], NOW);
    assert_eq!(body["founderId"], w.id.as_str());
    assert_eq!(body["founder_public_key_jwk"], w.jwk);
    // whoami: its own field names.
    let req = api::prepare(&sample(api::route("whoami-proof").unwrap(), &w, true), NOW).unwrap().sign_with(&w.key, None);
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert!(body["sig"].is_string() && body["ts"] == NOW && body["pubkey"].is_object(), "{body}");
    assert_eq!(req.path, format!("/whoami/{}", w.id));
    // signed GET: no body, no content-type, proof in the headers.
    let req = api::prepare(&sample(api::route("join-requests").unwrap(), &w, true), NOW).unwrap().sign_with(&w.key, None);
    assert!(req.body.is_empty() && header(&req, "content-type").is_none());
    assert_eq!(header(&req, "x-aregoland-timestamp"), Some(NOW.to_string().as_str()));
    assert!(header(&req, "x-aregoland-signature").is_some() && header(&req, "x-aregoland-pubkey").is_some());
    // a path segment is encoded.
    let c = api::Call::new(api::route("invite-delete").unwrap(), &w.id).path("a b/c");
    assert_eq!(api::prepare(&c, NOW).unwrap().path, "/invite/a%20b%2Fc");
    // arity
    let c = api::Call::new(api::route("invite-delete").unwrap(), &w.id);
    assert_eq!(api::prepare(&c, NOW).unwrap_err(), api::BuildError::PathArity { want: 1, got: 0 });
}

#[test]
fn legacy_forms_still_accepted_are_read_but_never_written() {
    let w = who(9);
    let r = api::route("soft-block-set").unwrap();
    let call = sample(r, &w, true).field("reason", "Spam & so");
    let p = api::prepare(&call, NOW).unwrap();
    assert!(p.canonical.as_deref().unwrap().starts_with("soft-block-set:v3|"));
    // A v2 signature (older app) still passes, as on the server.
    let Some(sig) = r.auth.sig() else { panic!() };
    let parsed = verify::parse(r, &p.clone().finish(Some("x"), None)).unwrap();
    let view_text = {
        // the v2 string, built by hand as the old app did
        format!("soft-block-set:v2|{}|v-device_id|v-scope|v-scope_target|v-duration_days|Spam%20%26%20so|{NOW}", w.id)
    };
    let sig_v2 = aregoland_core::formats::account::sign_data(&w.key, &view_text);
    let mut req = p.finish(Some(&sig_v2), None);
    req.headers.retain(|(k, _)| k != "content-type");
    let server = server_for(&w, false, None);
    assert_eq!(verify::check_signature(sig, &parsed, &server).err(), Some(verify::INVALID_SIGNATURE), "the placeholder signature");
    assert_eq!(verify::verify(r, &req, &server), Ok(w.id.clone()));
}

#[test]
fn session_route_without_and_with_token() {
    let w = who(10);
    let r = api::route("support-message").unwrap();
    let call = api::Call::new(r, &w.id).field("text", "hallo");
    let mut m = ApiCall::new(call.clone());
    assert_eq!(m.start(NOW, &SessionTokens::new()), Step::Done(Answer::Refused(Refusal::NoSession)));
    let mut tokens = tokens_for(&w.id, "tok-a");
    let mut m = ApiCall::new(call);
    let Step::Send(req) = m.start(NOW, &tokens) else { panic!() };
    assert_eq!(header(&req, "x-session-token"), Some("tok-a"));
    assert!(header(&req, "x-aregoland-signature").is_none());
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, Some("tok-a"))), Ok(w.id.clone()));
    // a 401: token dropped, line logs in again, the call ends.
    assert_eq!(m.on_response(&resp(401, json!({"error": "unauthorized"})), NOW, &mut tokens), Step::Done(Answer::Refused(Refusal::NoSession)));
    assert!(m.effects.relogin);
    assert_eq!(tokens.token_for(&w.id, NOW), None);
}

#[test]
fn caller_is_device_token_first_then_signed() {
    let w = who(11);
    let r = api::route("identity-revocation-check").unwrap();
    let mut tokens = tokens_for(&w.id, "tok-a");
    let mut m = ApiCall::new(sample(r, &w, true));
    let Step::Send(req) = m.start(NOW, &tokens) else { panic!() };
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(body["device_id"], w.id.as_str(), "the id the token is matched against");
    assert!(body.get("signature").is_none());
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, Some("tok-a"))), Ok(w.id.clone()));
    // The server forgot the token (restart past TTL): 401 → signed way.
    let Step::Sign { canonical } = m.on_response(&resp(401, json!({"error": "auth_required"})), NOW + 5, &mut tokens) else { panic!() };
    assert!(m.effects.relogin);
    assert_eq!(canonical, format!("{}device-revocation-check{}", w.id, api::iso_from_ms(NOW + 5)));
    let sig = aregoland_core::formats::account::sign_data(&w.key, &canonical);
    let Step::Send(req) = m.signed(&sig, NOW + 5, &tokens) else { panic!() };
    assert!(header(&req, "x-session-token").is_none());
    let mut server = server_for(&w, false, None);
    server.now = NOW + 5;
    assert_eq!(verify::verify(r, &req, &server), Ok(w.id.clone()));
    assert_eq!(m.on_response(&resp(200, json!({"revoked": false})), NOW + 6, &mut tokens), Step::Done(Answer::Ok { status: 200, body: json!({"revoked": false}) }));
}

#[test]
fn session_else_signed_takes_any_token_and_names_nobody() {
    let w = who(12);
    let r = api::route("identity-list").unwrap();
    let tokens = tokens_for(&w.id, "tok-a");
    let mut m = ApiCall::new(api::Call::new(r, &w.id).field("eudi_hash", "h"));
    let Step::Send(req) = m.start(NOW, &tokens) else { panic!() };
    assert_eq!(String::from_utf8(req.body.clone()).unwrap(), r#"{"eudi_hash":"h"}"#);
    // without a token: the signed form with device_id.
    let mut m = ApiCall::new(sample(r, &w, true));
    let Step::Sign { canonical } = m.start(NOW, &SessionTokens::new()) else { panic!() };
    assert_eq!(canonical, format!("{}identity_listv-eudi_hash{}", w.id, api::iso_from_ms(NOW)));
}

#[test]
fn session_and_signed_carries_both() {
    let w = who(13);
    let r = api::route("support-report-proof").unwrap();
    let tokens = tokens_for(&w.id, "tok-a");
    let mut m = ApiCall::new(sample(r, &w, true));
    let Step::Sign { canonical } = m.start(NOW, &tokens) else { panic!() };
    assert_eq!(canonical, format!("aregoland/report-proof/v1|{}|v-fingerprint", w.id));
    let Step::Send(req) = m.signed(&aregoland_core::formats::account::sign_data(&w.key, &canonical), NOW, &tokens) else { panic!() };
    assert_eq!(header(&req, "x-session-token"), Some("tok-a"));
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, Some("tok-a"))), Ok(w.id.clone()));
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, None)), Err(verify::SESSION_REQUIRED));
    // no token at all: nothing goes out.
    assert_eq!(ApiCall::new(sample(r, &w, true)).start(NOW, &SessionTokens::new()), Step::Done(Answer::Refused(Refusal::NoSession)));
}

#[test]
fn signed_with_token_signs_and_takes_the_token_along_when_held() {
    let w = who(16);
    let r = api::route("space-channel-acl").unwrap();
    // with a token: signed, and the token rides along (it lifts the body cap).
    let tokens = tokens_for(&w.id, "tok-c");
    let mut m = ApiCall::new(sample(r, &w, true));
    let Step::Sign { canonical } = m.start(NOW, &tokens) else { panic!() };
    let Step::Send(req) = m.signed(&aregoland_core::formats::account::sign_data(&w.key, &canonical), NOW, &tokens) else { panic!() };
    assert_eq!(header(&req, "x-session-token"), Some("tok-c"));
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, None)), Ok(w.id.clone()), "the token is not needed to pass");
    // without one: still signed and sent.
    let none = SessionTokens::new();
    let mut m = ApiCall::new(sample(r, &w, true));
    let Step::Sign { canonical } = m.start(NOW, &none) else { panic!() };
    let Step::Send(req) = m.signed(&aregoland_core::formats::account::sign_data(&w.key, &canonical), NOW, &none) else { panic!() };
    assert_eq!(header(&req, "x-session-token"), None);
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, None)), Ok(w.id.clone()));
}

#[test]
fn one_fresh_stamp_retry_after_a_stale_refusal() {
    let w = who(14);
    let r = api::route("invite-heartbeat").unwrap();
    let mut tokens = SessionTokens::new();
    let mut m = ApiCall::new(sample(r, &w, true));
    let Step::Sign { canonical } = m.start(NOW, &tokens) else { panic!() };
    assert!(canonical.ends_with(&NOW.to_string()));
    let Step::Send(_) = m.signed("s", NOW, &tokens) else { panic!() };
    let Step::Sign { canonical } = m.on_response(&resp(401, json!({"error": "timestamp_skew"})), NOW + 9000, &mut tokens) else { panic!() };
    assert!(canonical.ends_with(&(NOW + 9000).to_string()), "a fresh stamp");
    let Step::Send(_) = m.signed("s", NOW + 9000, &tokens) else { panic!() };
    assert_eq!(m.on_response(&resp(401, json!({"error": "stale_timestamp"})), NOW + 9001, &mut tokens), Step::Done(Answer::Refused(Refusal::Stale)));
    // out of order: a response with nothing sent, a signature with nothing to sign.
    assert!(matches!(m.on_response(&resp(200, json!({})), NOW, &mut tokens), Step::Done(Answer::Refused(Refusal::Invalid(_)))));
    assert!(matches!(m.signed("s", NOW, &tokens), Step::Done(Answer::Refused(Refusal::Invalid(_)))));
    assert_eq!(ApiCall::new(sample(r, &w, true)).on_unreachable(), Step::Done(Answer::Refused(Refusal::Server(0))));
}

#[test]
fn the_reader_names_every_refusal() {
    let signed = api::route("invite-heartbeat").unwrap();
    let session = api::route("support-message").unwrap();
    let read = |r, s, e: &str| api::read(r, &resp(s, json!({"error": e})));
    assert_eq!(read(signed, 401, "invalid_signature"), Answer::Refused(Refusal::BadSignature("invalid_signature".into())));
    assert_eq!(read(signed, 403, "signature_required"), Answer::Refused(Refusal::BadSignature("signature_required".into())));
    assert_eq!(read(signed, 401, "timestamp_expired"), Answer::Refused(Refusal::Stale));
    assert_eq!(read(signed, 403, "key_id_mismatch"), Answer::Refused(Refusal::KeyMismatch));
    assert_eq!(read(signed, 401, ""), Answer::Refused(Refusal::BadSignature("".into())));
    assert_eq!(read(session, 401, ""), Answer::Refused(Refusal::NoSession));
    assert_eq!(read(session, 403, "session_token_required"), Answer::Refused(Refusal::NoSession));
    assert_eq!(read(signed, 403, "not_founder"), Answer::Refused(Refusal::Forbidden("not_founder".into())));
    assert_eq!(read(signed, 404, ""), Answer::Refused(Refusal::NotFound));
    assert_eq!(read(signed, 410, "gone"), Answer::Refused(Refusal::Gone("gone".into())));
    assert_eq!(read(signed, 400, "bad"), Answer::Refused(Refusal::Invalid("bad".into())));
    assert_eq!(read(signed, 503, ""), Answer::Refused(Refusal::Server(503)));
    assert_eq!(read(signed, 409, "c"), Answer::Refused(Refusal::Other(409, "c".into())));
    let limited = HttpResponse { status: 429, headers: vec![("retry-after".into(), "60".into())], body: vec![] };
    assert_eq!(api::read(signed, &limited), Answer::Refused(Refusal::RateLimited { retry_after_s: Some(60) }));
    assert_eq!(api::read(signed, &HttpResponse { status: 204, headers: vec![], body: vec![] }), Answer::Ok { status: 204, body: serde_json::Value::Null });
}

#[test]
fn the_token_store() {
    let a = who(15);
    let b = who(16);
    let mut t = SessionTokens::new();
    assert!(!t.adopt(&a.id, &json!({"type": "joined", "session_token": "x"}), NOW));
    assert!(!t.adopt(&a.id, &json!({"type": "auth_ok", "session_token": ""}), NOW));
    assert!(!t.adopt(&a.id, &json!({"type": "auth_ok", "session_token": "x".repeat(257)}), NOW));
    assert!(!t.adopt("", &json!({"type": "auth_ok", "session_token": "x"}), NOW));
    assert!(t.adopt(&a.id, &json!({"type": "auth_ok", "session_token": "ta"}), NOW));
    assert!(t.adopt(&b.id, &json!({"type": "auth_identity_ok", "session_token": "tb"}), NOW));
    assert_eq!(t.token_for(&a.id.to_uppercase(), NOW), Some("ta"), "id forms normalize");
    assert_eq!(t.token_for(&b.id, NOW), Some("tb"), "one per device");
    assert_eq!(t.token_for(&a.id, NOW + api::SESSION_TTL_MS), None, "12 h absolute");
    // a newer token replaces; a refusal of the old one changes nothing.
    assert!(t.adopt(&a.id, &json!({"type": "auth_ok", "session_token": "ta2"}), NOW + 1));
    assert!(!t.refused("ta"));
    assert_eq!(t.token_for(&a.id, NOW + 2), Some("ta2"));
    assert!(t.refused("ta2"));
    t.forget(&b.id);
    assert_eq!(t.token_for(&b.id, NOW), None);
}

#[test]
fn auth_kinds_of_known_routes() {
    let auth = |n: &str| api::route(n).unwrap().auth;
    assert!(matches!(auth("support-report"), Auth::Session));
    assert!(matches!(auth("identity-revocation-check"), Auth::SessionOrSigned(_)));
    assert!(matches!(auth("identity-list"), Auth::SessionElseSigned(_)));
    assert!(matches!(auth("space-channel-acl"), Auth::SignedWithToken(_)));
    assert!(matches!(auth("support-report-proof"), Auth::SessionAndSigned(_)));
    assert!(matches!(auth("identity-redeem-al-id-voucher"), Auth::Signed(_)));
    assert!(matches!(auth("space-node-announce"), Auth::NodeKey(_)));
    assert!(matches!(auth("push-register"), Auth::Signed(_)));
    let _ = ServerState::default();
}

/// 3642at: `space-fsk-set` signs the SET of levels, so the core's signature
/// holds whatever order and repeats the levels are sent in (both orders).
#[test]
fn space_fsk_set_signs_the_set_not_the_order() {
    use aregoland_core::transport::api::{fsk_levels, routes::ROUTES};
    use serde_json::json;
    assert_eq!(fsk_levels(&json!([16, 12, 18, 12])), Some(vec![12, 16, 18]));
    assert_eq!(fsk_levels(&json!([18, 16, 12])), Some(vec![12, 16, 18]));
    assert_eq!(fsk_levels(&json!(12)), Some(vec![12, 16, 18]));
    assert_eq!(fsk_levels(&json!([7])), None);
    assert_eq!(fsk_levels(&json!("12")), None);
    let r = ROUTES.iter().find(|r| r.name == "space-fsk-set").unwrap();
    let mut texts = Vec::new();
    for sent in [json!([16, 12, 18, 12]), json!([12, 16, 18]), json!([18, 16, 12])] {
        let mut call = api_common::sample(r, &api_common::who(2), true);
        match call.body.iter_mut().find(|(k, _)| k == "fsk_stufen") {
            Some((_, v)) => *v = sent,
            None => call.body.push(("fsk_stufen".into(), sent)),
        }
        texts.push(aregoland_core::transport::api::prepare(&call, api_common::NOW).unwrap().canonical.unwrap());
    }
    assert!(texts.windows(2).all(|w| w[0] == w[1]), "the signed string depends on the order: {texts:?}");
    assert!(texts[0].ends_with("|[12,16,18]"), "{}", texts[0]);
}

/// 4476x: an open route carries no proof — no signature, stamp, key or
/// token, whatever the caller holds — and the server answers anyone. Only
/// the attestation nonce is open.
#[test]
fn open_routes_carry_no_proof() {
    let open: Vec<_> = ROUTES.iter().filter(|r| matches!(r.auth, Auth::Open)).map(|r| r.name).collect();
    assert_eq!(open, ["attestation-challenge"]);
    let r = ROUTES.iter().find(|r| r.name == "attestation-challenge").unwrap();
    assert!(r.auth.sig().is_none() && !r.auth.takes_session() && !r.auth.needs_session());
    let w = who(40);
    let p = api::prepare(&api::Call::new(r, &w.id), 1_700_000_000_000).unwrap();
    assert_eq!(p.canonical, None);
    let req = p.finish(None, Some("tok-a"));
    assert_eq!(req.path, "/attestation/challenge");
    assert!(req.headers.iter().all(|(n, _)| !n.starts_with("x-")), "{:?}", req.headers);
    let body = String::from_utf8(req.body.clone()).unwrap();
    assert!(!body.contains("signature") && !body.contains("timestamp") && !body.contains(&w.id), "{body}");
    assert_eq!(verify::verify(r, &req, &server_for(&w, false, None)), Ok(String::new()), "the server answers anyone");
    // The state machine sends it at once, never asking for a signature.
    let mut tokens = SessionTokens::new();
    assert!(tokens.adopt(&w.id, &json!({"type": "auth_ok", "session_token": "tok-a"}), 1_700_000_000_000));
    let mut call = ApiCall::new(api::Call::new(r, &w.id));
    match call.start(1_700_000_000_000, &tokens) {
        Step::Send(req) => assert!(req.headers.iter().all(|(n, _)| n != "x-session-token"), "{:?}", req.headers),
        other => panic!("{other:?}"),
    }
}
