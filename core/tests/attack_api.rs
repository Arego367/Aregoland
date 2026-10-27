//! Attacks on the signed server API (3642l), against the server's check as
//! the core mirrors it (`transport::api::verify`, held to the real server.js
//! by `$W/nodecheck/api-server.check.mjs`). Every signed route of the
//! catalogue is attacked, not a hand-picked few:
//!
//! - replay: an old request (stamp outside the route's window, both sides)
//!   is refused; a signature for one route replayed on its twin route (same
//!   fields, other tag) is refused. Inside the window the same request passes
//!   again — the server keeps no nonce (stated, tested as such).
//! - swapped body: a signed body or query field changed after signing.
//! - another device's token: B's token on a call that names A (token-or-
//!   signature routes, token-and-signature routes), an expired token, a
//!   session route never yields A for B's token.
//! - changed path: a signed path segment changed after signing, and the
//!   signer's own path id swapped for another device's.
//! - forged: another key's signature, a supplied key that is not the id's,
//!   a truncated signature, the `…_by` echo naming someone else.
//!
//! Mutants (each made red once, then restored; see PROGRESS.md):
//!   M1 verify.rs  stamp window check dropped          → replay tests red
//!   M2 mod.rs     Part::F reads nothing               → swapped-body test red
//!   M3 verify.rs  any token stands for the named id   → other-token test red
//!   M4 mod.rs     Part::P reads nothing               → changed-path test red

mod api_common;
use api_common::*;

use aregoland_core::formats::account;
use aregoland_core::transport::api::verify::{self, ServerState};
use aregoland_core::transport::api::{self, routes::ROUTES, Auth, Call, Canon, Carrier, KeySource, Part, Route, Signer, Stamp};
use aregoland_core::transport::HttpRequest;
use serde_json::Value;

fn parts(c: &Canon) -> &'static [Part] {
    match *c {
        Canon::Pipe(_, p) | Canon::PushV2(_, p) | Canon::Concat(p) => p,
    }
}

/// The request `w` sends on `r` (signed, token if the route needs one), and a
/// server that would take it (live key and token known).
fn good(r: &'static Route, w: &Who) -> (Call, HttpRequest, ServerState) {
    let sig = r.auth.sig().unwrap();
    let with_key = !(matches!(sig.carrier, Carrier::Body { key: None, .. }) && !matches!(sig.signer, Signer::Payload));
    let call = sample(r, w, with_key);
    let token = r.auth.needs_session().then_some("tok-a");
    let req = api::prepare(&call, NOW).unwrap().sign_with(&w.key, token);
    let server = server_for(w, true, token);
    assert_eq!(verify::verify(r, &req, &server), Ok(call.signer_id.clone()), "{} good", r.name);
    (call, req, server)
}

fn signed_routes() -> impl Iterator<Item = &'static Route> {
    ROUTES.iter().filter(|r| r.auth.sig().is_some())
}

fn set_body(req: &HttpRequest, k: &str, v: Value) -> HttpRequest {
    let mut body: serde_json::Map<String, Value> = serde_json::from_slice(&req.body).unwrap();
    body.insert(k.into(), v);
    HttpRequest { body: serde_json::to_vec(&body).unwrap(), ..req.clone() }
}

#[test]
fn replay_outside_the_window_is_refused_on_every_route() {
    let w = who(31);
    let mut n = 0;
    for r in signed_routes() {
        let sig = r.auth.sig().unwrap();
        if matches!(sig.stamp, Stamp::None) {
            continue;
        }
        let (_, req, server) = good(r, &w);
        for now in [NOW + sig.window_ms + 1, NOW - sig.window_ms - 1] {
            let later = ServerState { now, ..server.clone() };
            assert_eq!(verify::verify(r, &req, &later), Err(verify::TIMESTAMP_SKEW), "{} replayed at {now}", r.name);
        }
        // the edge still passes (|now − stamp| ≤ window, as isTimestampFresh)
        let edge = ServerState { now: NOW + sig.window_ms, ..server.clone() };
        assert!(verify::verify(r, &req, &edge).is_ok(), "{} at the edge", r.name);
        n += 1;
    }
    // 100 since the old calendar routes left the catalogue (3791q).
    assert!(n > 90, "{n}");
}

#[test]
fn replay_inside_the_window_passes_again_there_is_no_nonce() {
    // Stated, not hidden: the server keeps no nonce; the window is the guard.
    let w = who(32);
    let r = api::route("join-requests-mine").unwrap();
    let (_, req, server) = good(r, &w);
    assert!(verify::verify(r, &req, &server).is_ok());
    assert!(verify::verify(r, &req, &ServerState { now: NOW + 59_000, ..server }).is_ok());
}

#[test]
fn replay_on_the_twin_route_is_refused() {
    // Same fields, same carrier, another route tag: the tag is the guard.
    let w = who(33);
    for (from, to) in [
        ("push-cancel", "push-reject"),
        ("push-reject", "push-accept"),
        ("contact-ban-set", "contact-ban-revoke"),
        ("child-remove-device", "child-unlink"),
        ("identity-link-vault", "identity-unlink-vault"),
    ] {
        let (a, b) = (api::route(from).unwrap(), api::route(to).unwrap());
        let (_, req, server) = good(a, &w);
        let moved = HttpRequest { method: b.method, path: api::prepare(&sample(b, &w, true), NOW).unwrap().path, ..req.clone() };
        assert_eq!(verify::verify(b, &moved, &server), Err(verify::INVALID_SIGNATURE), "{from} → {to}");
    }
}

#[test]
fn a_swapped_signed_field_is_refused_on_every_route() {
    let w = who(34);
    let mut n = 0;
    for r in signed_routes() {
        let sig = r.auth.sig().unwrap();
        let (call, req, server) = good(r, &w);
        for p in parts(&sig.canon) {
            let bad = match p {
                Part::F(k) | Part::E(k) | Part::J(k) | Part::FskSet(k) if call.body.iter().any(|(n, _)| n == k) => set_body(&req, k, Value::String("swapped".into())),
                Part::Q(k) => {
                    let (path, q) = req.path.split_once('?').unwrap();
                    let q = q.split('&').map(|kv| if kv.starts_with(&format!("{k}=")) { format!("{k}=swapped") } else { kv.into() }).collect::<Vec<_>>().join("&");
                    HttpRequest { path: format!("{path}?{q}"), ..req.clone() }
                }
                _ => continue,
            };
            assert!(verify::verify(r, &bad, &server).is_err(), "{} swapped {:?}", r.name, p);
            n += 1;
        }
    }
    assert!(n > 80, "{n}");
}

#[test]
fn another_devices_token_never_proves_the_named_device() {
    let (a, b) = (who(35), who(36));
    let mut n = 0;
    for r in ROUTES {
        let server = {
            let mut s = server_for(&a, true, None);
            s.sessions.push(("tok-b".into(), b.id.clone(), NOW + 3_600_000));
            s.sessions.push(("tok-a-old".into(), a.id.clone(), NOW - 1));
            s
        };
        match r.auth {
            Auth::SessionOrSigned(_) => {
                let call = sample(r, &a, true);
                for t in ["tok-b", "tok-a-old", "tok-forged"] {
                    let req = api::bare_request(&call, Some(t)).unwrap();
                    assert!(verify::verify(r, &req, &server).is_err(), "{} with {t}", r.name);
                }
                n += 1;
            }
            Auth::SessionAndSigned(_) => {
                let req = api::prepare(&sample(r, &a, true), NOW).unwrap().sign_with(&a.key, Some("tok-b"));
                assert!(verify::verify(r, &req, &server).is_err(), "{} A signs, B's token", r.name);
                n += 1;
            }
            Auth::Session | Auth::SessionElseSigned(_) => {
                let req = api::bare_request(&sample(r, &a, true), Some("tok-b")).unwrap();
                assert_ne!(verify::verify(r, &req, &server).as_deref(), Ok(a.id.as_str()), "{} B's token is B", r.name);
                n += 1;
            }
            _ => {}
        }
    }
    assert!(n > 30, "{n}");
}

#[test]
fn a_changed_path_is_refused() {
    let (w, other) = (who(37), who(38));
    let mut n = 0;
    for r in signed_routes() {
        let sig = r.auth.sig().unwrap();
        let signed_segs: Vec<usize> = parts(&sig.canon).iter().filter_map(|p| if let Part::P(i) | Part::PUp(i) = p { Some(*i) } else { None }).collect();
        if signed_segs.is_empty() && !matches!(sig.signer, Signer::Path(_)) {
            continue;
        }
        let (call, req, server) = good(r, &w);
        let mut segs: Vec<usize> = signed_segs.clone();
        if let Signer::Path(i) = sig.signer {
            segs.push(i);
        }
        for i in segs {
            let mut c = call.clone();
            // the signer's own segment → another device's id; any other → another value
            c.path[i] = if matches!(sig.signer, Signer::Path(j) if j == i) { other.id.clone() } else { "other-seg".into() };
            let moved = HttpRequest { path: api::prepare(&c, NOW).unwrap().path, ..req.clone() };
            assert!(verify::verify(r, &moved, &server).is_err(), "{} seg {i}: {}", r.name, moved.path);
            n += 1;
        }
    }
    // 27 since the old calendar routes left the catalogue (3791q).
    assert!(n > 20, "{n}");
}

#[test]
fn forged_signatures_are_refused_on_every_route() {
    let (w, mallory) = (who(39), who(40));
    for r in signed_routes() {
        let sig = r.auth.sig().unwrap();
        let (call, req, server) = good(r, &w);
        let p = api::prepare(&call, NOW).unwrap();
        let canonical = p.canonical.clone().unwrap();
        let token = r.auth.needs_session().then_some("tok-a");
        // another key over the right text
        let forged = p.clone().finish(Some(&account::sign_data(&mallory.key, &canonical)), token);
        assert!(verify::verify(r, &forged, &server).is_err(), "{} mallory's signature", r.name);
        // a truncated signature
        let good_sig = account::sign_data(&w.key, &canonical);
        let cut = p.clone().finish(Some(&good_sig[..good_sig.len() / 2]), token);
        assert!(verify::verify(r, &cut, &server).is_err(), "{} truncated", r.name);
        // mallory's key supplied for w's id, mallory signs
        if matches!(sig.key, KeySource::LiveOrSupplied) {
            let mut c = call.clone();
            c = c.key(mallory.jwk.clone());
            let swapped = api::prepare(&c, NOW).unwrap().sign_with(&mallory.key, token);
            let offline = server_for(&w, false, token);
            assert!(verify::verify(r, &swapped, &offline).is_err(), "{} mallory's key for w's id", r.name);
        }
        // the `…_by` echo naming someone else
        if let Some(f) = sig.echo {
            let bad = set_body(&req, f, Value::String(mallory.id.clone()));
            assert_eq!(verify::verify(r, &bad, &server), Err(verify::SIGNER_MISMATCH), "{} echo", r.name);
        }
    }
}

/// 3642at: /fsk/status writes its proof in headers; the legacy query form is
/// still read while live bundles from before send it, header first — a wrong
/// header is not rescued by a right query, and a proof split across both is
/// read as the header part plus the query part only where the header is absent.
#[test]
fn fsk_status_headers_and_the_legacy_query() {
    let r = ROUTES.iter().find(|r| r.name == "fsk-status").unwrap();
    let w = who(1);
    let (_call, req, server) = good(r, &w);
    assert!(req.headers.iter().any(|(n, _)| n == "x-aregoland-signature"), "the core writes headers");
    assert!(!req.path.contains("sig="), "no proof in the address");
    // The same proof moved into the query (an old bundle) still verifies.
    let h = |n: &str| req.headers.iter().find(|(k, _)| k == n).map(|(_, v)| v.clone()).unwrap();
    let enc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    let legacy_path = format!("{}&sig={}&ts={}&pubkey={}", req.path, enc(&h("x-aregoland-signature")), enc(&h("x-aregoland-timestamp")), enc(&h("x-aregoland-pubkey")));
    let legacy = HttpRequest { path: legacy_path.clone(), headers: vec![], ..req.clone() };
    assert!(verify::verify(r, &legacy, &server).is_ok(), "the legacy query form is still read");
    // A wrong header with the right proof in the query: the header counts.
    let mut wrong = HttpRequest { path: legacy_path, ..req.clone() };
    for (n, v) in wrong.headers.iter_mut() {
        if n == "x-aregoland-signature" {
            *v = v.chars().rev().collect();
        }
    }
    assert!(verify::verify(r, &wrong, &server).is_err(), "a wrong header is rescued by the query");
}
