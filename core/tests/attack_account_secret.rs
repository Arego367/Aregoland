//! Attacks on the account secret's rotation, its read grace and the proof
//! fingerprint (3996a, card 2 rest part 6). The removed device still knows
//! the old secret and still stands in the roster: it offers a rotation of
//! its own, forges the remover's signature, asks for the new secret with
//! its own one-time key, replays a delivery of one rotation into another,
//! sends frames meant for another device, pushes an over-long frame. A
//! stolen device on the sync channel tries to replace the proof
//! fingerprint. A wrong clock tries to keep the old secret valid for good.
//! None of that may count.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_793_264_400_000; // 2026-10-29T09:00:00Z
const DAY: i64 = 24 * 60 * 60_000;
const AT: &str = "2026-10-29T09:00:00.000Z";
const RM: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const T1: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const XD: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    Rig { m, store, now }
}

fn t(v: &str) -> Value {
    json!(json!(v).to_string())
}

fn w(v: &Value) -> Value {
    json!(v.to_string())
}

impl Rig {
    fn ask(&self, part: &str, q: Value) -> Value {
        self.m.query(Card::Account, json!({ part: q })).unwrap()
    }
    fn act(&mut self, part: &str, a: Value) -> Value {
        self.m.act(Card::Account, json!({ part: a })).unwrap()
    }
    fn signed(&self, form: &str, target: &str, issuer: &str, extra: Option<&str>) -> String {
        let mut q = json!({ "q": "signed", "form": form, "target": t(target), "issuer": t(issuer), "rotatedAt": t(AT) });
        if let Some(x) = extra {
            q["extra"] = t(x);
        }
        serde_json::from_str(self.ask("rotation", q).as_str().unwrap()).unwrap()
    }
    fn pending(&mut self, targets: &[&str]) {
        self.act("rotation", json!({ "op": "save", "pending": w(&json!({ "rotatedAt": AT, "targets": targets })) }));
    }
}

fn key() -> (P256Secret, Value) {
    let k = P256Secret::generate().unwrap();
    let jwk = public_jwk(&k.public());
    (k, jwk)
}

fn offer(from: &str, to: &str, sig: &str) -> Value {
    json!({ "_dsrot": "offer", "from": from, "to": to, "rotated_at": AT, "sig": sig })
}

#[test]
fn a_forged_offer_is_not_taken() {
    let r = rig();
    let (rm, rm_jwk) = key();
    let (mallory, _) = key();
    let data = r.signed("offer", T1, RM, None);
    let real = offer(RM, T1, &sign_data(&rm, &data));
    assert_eq!(r.ask("rotation", json!({ "q": "offerSigned", "frame": w(&real), "me": t(T1), "issuer": w(&rm_jwk) })), json!(true));
    // Signed by another key, under the remover's name.
    let forged = offer(RM, T1, &sign_data(&mallory, &data));
    assert_eq!(r.ask("rotation", json!({ "q": "offerSigned", "frame": w(&forged), "me": t(T1), "issuer": w(&rm_jwk) })), json!(false));
    // The remover's real signature, carried onto another rotation's time.
    let mut moved = real.clone();
    moved["rotated_at"] = json!("2026-10-30T09:00:00.000Z");
    assert_eq!(r.ask("rotation", json!({ "q": "offerSigned", "frame": w(&moved), "me": t(T1), "issuer": w(&rm_jwk) })), json!(false));
    // No key in the roster: nothing is verified.
    assert_eq!(r.ask("rotation", json!({ "q": "offerSigned", "frame": w(&real), "me": t(T1) })), json!(false));
    // A key with a private part is refused as WebCrypto refuses it.
    let mut with_d = rm_jwk.clone();
    with_d["d"] = json!(rm.jwk_d().as_str());
    assert_eq!(r.ask("rotation", json!({ "q": "offerSigned", "frame": w(&real), "me": t(T1), "issuer": w(&with_d) })), json!(false));
}

#[test]
fn a_frame_for_another_device_or_from_this_one_is_dropped() {
    let r = rig();
    let head = |f: Value, me: &str| r.ask("rotation", json!({ "q": "head", "frame": w(&f), "me": t(me) }));
    assert!(head(offer(RM, T1, "s"), T1).is_string());
    assert_eq!(head(offer(RM, XD, "s"), T1), Value::Null, "addressed to another device");
    assert_eq!(head(offer(T1, T1, "s"), T1), Value::Null, "from this device");
    for broken in [
        json!({ "_dsrot": "offer", "from": RM, "to": T1 }),
        json!({ "_dsrot": "offer", "from": RM, "to": T1, "rotated_at": "" }),
        json!({ "_dsrot": "offer", "from": 5, "to": T1, "rotated_at": AT }),
        json!({ "_dsrot": "offer", "from": RM, "to": [T1], "rotated_at": AT }),
        json!([RM, T1, AT]),
        json!(null),
        json!("offer"),
    ] {
        assert_eq!(head(broken.clone(), T1), Value::Null, "{broken}");
    }
    let other: Value = serde_json::from_str(head(json!({ "_dsrot": "wipe", "from": RM, "to": T1, "rotated_at": AT }), T1).as_str().unwrap()).unwrap();
    assert_eq!(other["kind"], "other", "an unknown kind does nothing");
}

#[test]
fn the_removed_device_gets_no_one_time_key_past_the_remover() {
    let mut r = rig();
    let (t1, t1_jwk) = key();
    let (xd, xd_jwk) = key();
    r.pending(&[T1]);
    let req = |from: &str, k: &P256Secret, eph: &str, r: &Rig| {
        let data = r.signed("request", from, RM, Some(eph));
        json!({ "_dsrot": "request", "from": from, "to": RM, "rotated_at": AT, "eph": eph, "sig": sign_data(k, &data) })
    };
    let ok = req(T1, &t1, "EPH-T1", &r);
    assert_eq!(r.ask("rotation", json!({ "q": "request", "frame": w(&ok), "me": t(RM), "target": w(&t1_jwk) })), t("EPH-T1"));
    // The removed device asks with its own key: it is no target.
    let xr = req(XD, &xd, "EPH-XD", &r);
    assert_eq!(r.ask("rotation", json!({ "q": "request", "frame": w(&xr), "me": t(RM), "target": w(&xd_jwk) })), Value::Null);
    // It swaps its own one-time key into the target's request.
    let mut swapped = ok.clone();
    swapped["eph"] = json!("EPH-XD");
    assert_eq!(r.ask("rotation", json!({ "q": "request", "frame": w(&swapped), "me": t(RM), "target": w(&t1_jwk) })), Value::Null);
    // It signs a request in the target's name with its own key.
    let forged = req(T1, &xd, "EPH-XD", &r);
    assert_eq!(r.ask("rotation", json!({ "q": "request", "frame": w(&forged), "me": t(RM), "target": w(&t1_jwk) })), Value::Null);
    // A request for another rotation (replayed from an older one).
    let mut old = ok.clone();
    old["rotated_at"] = json!("2026-10-28T09:00:00.000Z");
    assert_eq!(r.ask("rotation", json!({ "q": "request", "frame": w(&old), "me": t(RM), "target": w(&t1_jwk) })), Value::Null);
    // Once the rotation is done, even the real request gets nothing.
    r.act("rotation", json!({ "op": "save" }));
    assert_eq!(r.ask("rotation", json!({ "q": "request", "frame": w(&ok), "me": t(RM), "target": w(&t1_jwk) })), Value::Null);
}

#[test]
fn a_delivery_is_taken_only_for_its_own_frame_and_issuer() {
    let r = rig();
    let (rm, rm_jwk) = key();
    let (xd, _) = key();
    let frame = json!({ "_dsrot": "deliver", "from": RM, "to": T1, "rotated_at": AT, "sealed": "PWv1:x" });
    let inner = |secret: &str, at: &str, issuer: &str, k: &P256Secret| {
        let data = format!("{T1}secret-rotate-secret{issuer}{at}{secret}");
        json!({ "v": 1, "secret": secret, "rotated_at": at, "issuer": issuer, "sig": sign_data(k, &data) }).to_string()
    };
    let take = |inner: String| r.ask("rotation", json!({ "q": "deliver", "frame": w(&frame), "me": t(T1), "inner": inner, "issuer": w(&rm_jwk) }));
    assert!(take(inner("neu", AT, RM, &rm)).is_string());
    // Replayed from another rotation: the inner time is not the frame's.
    assert_eq!(take(inner("neu", "2026-10-28T09:00:00.000Z", RM, &rm)), Value::Null);
    // The removed device's secret in the remover's envelope.
    assert_eq!(take(inner("boese", AT, XD, &xd)), Value::Null);
    assert_eq!(take(inner("boese", AT, RM, &xd)), Value::Null);
    // Bent records.
    for bent in ["kaputt", "null", "5", "{}", r#"{"v":2,"secret":"s"}"#, r#"{"v":1,"secret":""}"#, r#"{"v":"1","secret":"s"}"#] {
        assert_eq!(take(bent.into()), Value::Null, "{bent}");
    }
    let mut sigless: Value = serde_json::from_str(&inner("neu", AT, RM, &rm)).unwrap();
    sigless.as_object_mut().unwrap().remove("sig");
    assert_eq!(take(sigless.to_string()), Value::Null);
}

#[test]
fn an_older_rotation_never_replaces_a_newer_one() {
    let mut r = rig();
    r.act("secret", json!({ "op": "guard", "rotatedAt": AT }));
    assert_eq!(r.ask("rotation", json!({ "q": "held", "rotatedAt": t("2026-10-28T09:00:00.000Z") })), json!(true));
    assert_eq!(r.ask("rotation", json!({ "q": "held", "rotatedAt": t(AT) })), json!(true));
    assert_eq!(r.ask("rotation", json!({ "q": "held", "rotatedAt": t("2026-10-29T09:00:00.001Z") })), json!(false));
    // A receipt of another rotation leaves the open list as it is.
    r.pending(&[T1, XD]);
    assert_eq!(r.act("rotation", json!({ "op": "ack", "from": t(T1), "rotatedAt": t("2026-10-28T09:00:00.000Z") })), json!("none"));
    assert_eq!(r.act("rotation", json!({ "op": "ack", "from": t(T1), "rotatedAt": t(AT) })), json!("rest"));
    assert_eq!(r.act("rotation", json!({ "op": "ack", "from": t(T1), "rotatedAt": t(AT) })), json!("rest"), "a second receipt changes nothing");
    let p: Value = serde_json::from_str(r.ask("rotation", json!({ "q": "pending" })).as_str().unwrap()).unwrap();
    assert_eq!(p["targets"], json!([XD]));
    assert_eq!(r.act("rotation", json!({ "op": "ack", "from": t(XD), "rotatedAt": t(AT) })), json!("last"));
}

/// 6040: a target that left the account (removed elsewhere, split off, a
/// Nest — none of them ever answers the handshake) must not hold the open
/// list, and with it the „Schlüssel-Wechsel steht noch aus" card, forever.
#[test]
fn a_target_gone_from_the_account_leaves_the_open_list() {
    let mut r = rig();
    let keep = |r: &mut Rig, ids: &[&str]| r.act("rotation", json!({ "op": "keep", "allowed": w(&json!(ids)) }));
    // Nothing open: nothing to keep.
    assert_eq!(keep(&mut r, &[RM]), json!("none"));
    r.pending(&[T1, XD]);
    // Both still linked: the list stands untouched.
    assert_eq!(keep(&mut r, &[RM, T1, XD]), json!("none"));
    // A yardstick that is no list of texts changes nothing.
    assert_eq!(r.act("rotation", json!({ "op": "keep", "allowed": w(&json!([RM, 7])) })), json!("none"));
    assert_eq!(r.act("rotation", json!({ "op": "keep", "allowed": w(&json!({ "ids": [RM] })) })), json!("none"));
    // XD left the account: only T1 still waits.
    assert_eq!(keep(&mut r, &[RM, T1]), json!("rest"));
    let p: Value = serde_json::from_str(r.ask("rotation", json!({ "q": "pending" })).as_str().unwrap()).unwrap();
    assert_eq!(p["targets"], json!([T1]));
    assert_eq!(p["rotatedAt"], json!(AT));
    // T1 left too: the rotation is done (the web drops the list and the grace).
    assert_eq!(keep(&mut r, &[RM]), json!("last"));
}

#[test]
fn over_long_input_is_read_as_any_other() {
    let mut r = rig();
    let (rm, rm_jwk) = key();
    let long = "x".repeat(1 << 20);
    let mut f = offer(RM, T1, &sign_data(&rm, "irgendwas"));
    f["rotated_at"] = json!(long);
    assert!(r.ask("rotation", json!({ "q": "head", "frame": w(&f), "me": t(T1) })).is_string());
    assert_eq!(r.ask("rotation", json!({ "q": "offerSigned", "frame": w(&f), "me": t(T1), "issuer": w(&rm_jwk) })), json!(false));
    // A pending list of many targets, one of them very long: kept as stored.
    let many: Vec<String> = (0..10_000).map(|i| format!("{i:024}")).chain([long.clone()]).collect();
    r.act("rotation", json!({ "op": "save", "pending": w(&json!({ "rotatedAt": AT, "targets": many })) }));
    let p: Value = serde_json::from_str(r.ask("rotation", json!({ "q": "pending" })).as_str().unwrap()).unwrap();
    assert_eq!(p["targets"].as_array().unwrap().len(), 10_001);
    // A proof record with thousands of reveals keeps the last eight.
    let reveals: Vec<String> = (0..5_000).map(|i| format!("{:064x}", i)).collect();
    let rec = json!({ "v": 1, "fp": "a".repeat(64), "commit": "b".repeat(64), "reveals": reveals });
    let parsed: Value = serde_json::from_str(r.ask("proofFp", json!({ "q": "parse", "raw": w(&rec) })).as_str().unwrap()).unwrap();
    assert_eq!(parsed["reveals"].as_array().unwrap().len(), 8);
    assert_eq!(parsed["reveals"][7], json!(format!("{:064x}", 4_999)));
    // A fingerprint that is not 64 lower-case hex digits is no record.
    for fp in ["A".repeat(64), "a".repeat(63), "a".repeat(65), "g".repeat(64), "a".repeat(1 << 16)] {
        let rec = json!({ "v": 1, "fp": fp, "commit": "b".repeat(64), "reveals": [] });
        assert_eq!(r.ask("proofFp", json!({ "q": "parse", "raw": w(&rec) })), Value::Null);
    }
}

#[test]
fn a_stolen_device_cannot_replace_the_proof_fingerprint() {
    let mut r = rig();
    let proof = |v: &str| w(&json!({ "source": "wallet", "value": v }));
    assert_eq!(r.act("proofFp", json!({ "op": "adopt", "proof": proof("echt") }))["ret"], "stored");
    let stored: Value = serde_json::from_str(r.ask("proofFp", json!({ "q": "get" })).as_str().unwrap()).unwrap();
    // Its own made-up fingerprint, with a made-up reveal.
    let forged = json!({ "v": 1, "fp": "f".repeat(64), "commit": "e".repeat(64), "reveals": ["9".repeat(64)] });
    assert_eq!(r.act("proofFp", json!({ "op": "take", "raw": w(&forged) }))["ok"], false);
    assert_eq!(r.ask("proofFp", json!({ "q": "may", "stored": w(&stored), "incoming": w(&forged) })), json!(false));
    // The account's fingerprint with another commit (a proof it does not hold).
    let mut same_fp = forged.clone();
    same_fp["fp"] = stored["fp"].clone();
    assert_eq!(r.ask("proofFp", json!({ "q": "may", "stored": w(&stored), "incoming": w(&same_fp) })), json!(false));
    // Its own proof as a renewal without the old one: kept.
    assert_eq!(r.act("proofFp", json!({ "op": "adopt", "proof": proof("boese"), "prev": proof("geraten") }))["ret"], "kept");
    assert_eq!(r.ask("proofFp", json!({ "q": "verdict", "fp": t(&"f".repeat(64)) })), json!("differs"));
    // The holder of the old proof renews: taken.
    assert_eq!(r.act("proofFp", json!({ "op": "adopt", "proof": proof("neu"), "prev": proof("echt") }))["ret"], "stored");
    let renewed: Value = serde_json::from_str(r.ask("proofFp", json!({ "q": "get" })).as_str().unwrap()).unwrap();
    assert_eq!(r.ask("proofFp", json!({ "q": "may", "stored": w(&stored), "incoming": w(&renewed) })), json!(true));
}

#[test]
fn a_wrong_clock_cannot_keep_the_old_secret_valid() {
    let mut r = rig();
    r.store.put(&keys::AREGOLAND_ACCOUNT_SECRET, b"alt").unwrap();
    assert_eq!(r.act("secret", json!({ "op": "rotate", "secret": "neu", "rotatedAt": AT, "current": "alt" })), json!("neu"));
    // A stamp far in the future is pulled back to now, not kept.
    r.store.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, (T0 + 1000 * DAY).to_string().as_bytes()).unwrap();
    assert_eq!(r.act("secret", json!({ "op": "prev" })), json!("alt"));
    r.now.store(T0 + 14 * DAY + 1, Ordering::SeqCst);
    assert_eq!(r.act("secret", json!({ "op": "prev" })), Value::Null, "the grace ends 14 days after now");
    assert!(r.store.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV).unwrap().is_none());
    // A secret of white space only is never taken.
    assert_eq!(r.act("secret", json!({ "op": "rotate", "secret": " \n\u{feff} ", "rotatedAt": AT, "current": "neu" })), Value::Null);
    assert!(r.store.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV).unwrap().is_none());
}
