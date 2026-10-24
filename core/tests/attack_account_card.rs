//! Attacks on card 2's pairing guards and vault fingerprint in the core
//! (3642o; card 2 2.5.x „Gerät per QR koppeln", 1301u/1301ab/1989s/876y). The
//! part holds secrets (the ack nonces, the account secret inside a collected
//! anchor) and makes the decisions a pairing rests on, so every step is
//! driven through the JSON face the web's adapters use:
//!
//! * a forged, replayed, re-targeted or cross-domain ack is rejected;
//! * a joined-id proof that is none (wrong domain, swapped id) is rejected;
//! * a device code with a point off the curve, a foreign or short id, or a
//!   malformed body is no device code;
//! * a wrong, short or confusable pair code takes no anchor, legacy anchors
//!   are never taken, inboxes do not see each other;
//! * nothing secret comes back out of a question or an error;
//! * unknown members, parts and variants are refused.

use std::sync::Arc;

use aregoland_core::crypto::{self, P256Secret};
use aregoland_core::formats::account::device_id;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const DEVICE: &str = "aregoland/device-add-ack/v1";
const NEST: &str = "aregoland/nest-pair-ack/v1";
const JOINED: &str = "aregoland/device-add-joined/v1";
const SCANNER: &str = "0123456789abcdef01234567";
const TARGET: &str = "89abcdef0123456789abcdef";
const OTHER: &str = "fedcba9876543210fedcba98";
const SECRET: &str = "the-account-secret-AZ09xy";

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, CoreError> {
    m.act(Card::Account, json!({ "pairing": a }))
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Account, json!({ "pairing": q }))
}

fn nonce(seed: u8) -> String {
    crypto::b64url(&[seed; 32])
}

fn proof(m: &AppModel, domain: &str, nonce: &str, scanner: &str, target: &str) -> String {
    let p = ask(m, json!({ "q": "ackProof", "domain": domain, "nonce": nonce, "scanner": scanner, "target": target })).unwrap();
    p.as_str().unwrap().to_owned()
}

fn remember(m: &mut AppModel, kind: &str, target: &str, nonce: &str) {
    act(m, json!({ "op": "remember", "kind": kind, "target": target, "nonce": nonce })).unwrap();
}

fn judge(m: &AppModel, kind: &str, scanner: &str, target: &str, proof: Value) -> String {
    let v = ask(m, json!({ "q": "judgeAck", "kind": kind, "scanner": scanner, "target": target, "proof": proof })).unwrap();
    v.as_str().unwrap().to_owned()
}

fn judge_joined(m: &AppModel, qr_target: &str, joined: &str, proof: Value) -> String {
    let v = ask(m, json!({ "q": "judgeJoined", "scanner": SCANNER, "qrTarget": qr_target, "joined": joined, "proof": proof })).unwrap();
    v.as_str().unwrap().to_owned()
}

#[test]
fn a_forged_ack_is_rejected() {
    let mut m = model();
    let n = nonce(7);
    remember(&mut m, "device", TARGET, &n);
    let real = proof(&m, DEVICE, &n, SCANNER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(real)), "accept");

    // Formed with a nonce the attacker guessed.
    let guessed = proof(&m, DEVICE, &nonce(8), SCANNER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(guessed)), "reject");
    // The nest's domain is no device ack, even with the right nonce.
    let nest = proof(&m, NEST, &n, SCANNER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(nest)), "reject");
    // Bound to both ids: an ack for another scanner proves nothing here.
    let other_scanner = proof(&m, DEVICE, &n, OTHER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(other_scanner)), "reject");
    // One unit flipped, a case change, cut short, padded.
    let mut flipped: Vec<char> = real.chars().collect();
    flipped[0] = if flipped[0] == 'A' { 'B' } else { 'A' };
    let flipped: String = flipped.into_iter().collect();
    for forged in [flipped, real.to_uppercase(), real[..real.len() - 1].to_owned(), format!("{real}=")] {
        assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(forged)), "reject", "{forged}");
    }
    // No proof, an empty one, one that is no string: the safe state (P16).
    for p in [Value::Null, json!(""), json!(0), json!(true), json!([real.clone()]), json!({ "proof": real.clone() })] {
        assert_eq!(judge(&m, "device", SCANNER, TARGET, p.clone()), "reject", "{p}");
    }
    assert_eq!(
        ask(&m, json!({ "q": "judgeAck", "kind": "device", "scanner": SCANNER, "target": TARGET })).unwrap(),
        json!("reject"),
        "a missing proof"
    );
    // An empty scanner never accepts, even with a proof formed over it.
    let empty_scanner = proof(&m, DEVICE, &n, "", TARGET);
    assert_eq!(judge(&m, "device", "", TARGET, json!(empty_scanner)), "reject");
}

#[test]
fn a_replayed_or_re_targeted_ack_is_rejected() {
    let mut m = model();
    let n = nonce(1);
    remember(&mut m, "device", TARGET, &n);
    let real = proof(&m, DEVICE, &n, SCANNER, TARGET);

    // An ack for TARGET presented as one from OTHER (which has no nonce).
    assert_eq!(judge(&m, "device", SCANNER, OTHER, json!(real)), "reject");
    // OTHER with its own nonce: TARGET's ack still is none for it.
    remember(&mut m, "device", OTHER, &nonce(2));
    assert_eq!(judge(&m, "device", SCANNER, OTHER, json!(real)), "reject");
    // The same nonce under the nest kind does not make a device ack count.
    remember(&mut m, "nest", TARGET, &n);
    assert_eq!(judge(&m, "nest", SCANNER, TARGET, json!(real)), "reject");

    // After the pairing ended (forget), the old ack is a replay.
    act(&mut m, json!({ "op": "forget", "kind": "device", "target": TARGET })).unwrap();
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(real)), "reject");
    // Forgetting by another spelling of the id forgets the same entry.
    remember(&mut m, "device", TARGET, &n);
    act(&mut m, json!({ "op": "forget", "kind": "device", "target": format!("AC-{}", TARGET.to_uppercase()) })).unwrap();
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(real)), "reject");

    // Only the last four nonces count: the fifth pushes the first out.
    for s in 10..15u8 {
        remember(&mut m, "device", TARGET, &nonce(s));
    }
    let first = proof(&m, DEVICE, &nonce(10), SCANNER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(first)), "reject");
    let second = proof(&m, DEVICE, &nonce(11), SCANNER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(second)), "accept");

    // Nonces live in this model only: a fresh page (reload) knows none.
    let fresh = model();
    assert_eq!(judge(&fresh, "device", SCANNER, TARGET, json!(second)), "reject");
}

#[test]
fn a_joined_id_proof_that_is_none_is_rejected() {
    let mut m = model();
    let n = nonce(3);
    remember(&mut m, "device", TARGET, &n);
    let joined = OTHER;
    let real = proof(&m, JOINED, &n, SCANNER, joined);
    assert_eq!(judge_joined(&m, TARGET, joined, json!(real)), "accept");

    // The relay swaps the joined id: the proof was over the real one.
    assert_eq!(judge_joined(&m, TARGET, "aaaaaaaaaaaaaaaaaaaaaaaa", json!(real)), "reject");
    // The ack proof (device domain) is no joined proof.
    let ack = proof(&m, DEVICE, &n, SCANNER, joined);
    assert_eq!(judge_joined(&m, TARGET, joined, json!(ack)), "reject");
    // Checked against the QR target's nonces only.
    assert_eq!(judge_joined(&m, OTHER, joined, json!(real)), "reject");
    // An empty joined id never stands, even with a proof over it.
    let empty = proof(&m, JOINED, &n, SCANNER, "");
    assert_eq!(judge_joined(&m, TARGET, "", json!(empty)), "reject");
    // Missing proof: an older app — reject, the caller writes nothing.
    assert_eq!(judge_joined(&m, TARGET, joined, Value::Null), "reject");
    // A nest nonce is no device nonce.
    let mut nest_only = model();
    remember(&mut nest_only, "nest", TARGET, &n);
    assert_eq!(judge_joined(&nest_only, TARGET, joined, json!(real)), "reject");
}

#[test]
fn a_nonce_webcrypto_refuses_forms_no_proof() {
    let m = model();
    // Empty key (WebCrypto refuses), and texts `atob` throws on.
    for bad in ["", "A", "AB===", "A\tB", "äöü", "QUJD!"] {
        let got = ask(&m, json!({ "q": "ackProof", "domain": DEVICE, "nonce": bad, "scanner": SCANNER, "target": TARGET }));
        assert!(matches!(got, Err(CoreError::Refused(_))), "{bad:?}: {got:?}");
    }
    // Such a nonce, remembered, never makes an ack accepted.
    let mut m = model();
    remember(&mut m, "device", TARGET, "");
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!("x")), "reject");
}

fn device_code(m: &AppModel, body: &str) -> Value {
    match ask(m, json!({ "q": "deviceCode", "body": body })).unwrap() {
        Value::Null => Value::Null,
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => panic!("{other}"),
    }
}

#[test]
fn a_device_code_with_a_wrong_point_or_id_is_none() {
    let m = model();
    let key = P256Secret::generate().unwrap().public();
    let raw = key.raw();
    let id = device_id(&key);
    let good = format!("{id}:{}", crypto::b64url(&raw));
    let read = device_code(&m, &good);
    assert_eq!(read["deviceId"], json!(id));
    assert_eq!(read["publicKeyJwk"]["crv"], json!("P-256"));

    // A point off the curve, under the id its bytes would hash to.
    let mut off = raw;
    off[64] ^= 1;
    let off_id = crypto::hex(&crypto::sha256(&[&off])[..12]);
    assert_eq!(device_code(&m, &format!("{off_id}:{}", crypto::b64url(&off))), Value::Null, "off the curve");
    // All zero, the compressed form, the bare 64 bytes, a longer run.
    let zero = [0u8; 65];
    let mut zero4 = zero;
    zero4[0] = 4;
    let mut compressed = vec![2u8];
    compressed.extend_from_slice(&raw[1..33]);
    let mut long = raw.to_vec();
    long.push(0);
    for r in [zero.to_vec(), zero4.to_vec(), compressed, raw[1..].to_vec(), long] {
        let fake_id = crypto::hex(&crypto::sha256(&[&r])[..12]);
        assert_eq!(device_code(&m, &format!("{fake_id}:{}", crypto::b64url(&r))), Value::Null, "{r:?}");
    }

    // Self-certification: a real key under another device's id, the short
    // 48-bit id of the same key, an id with one digit changed.
    let other = device_id(&P256Secret::generate().unwrap().public());
    let mut changed: Vec<char> = id.chars().collect();
    changed[23] = if changed[23] == '0' { '1' } else { '0' };
    let changed: String = changed.into_iter().collect();
    for claimed in [other.as_str(), &id[..12], changed.as_str()] {
        assert_eq!(device_code(&m, &format!("{claimed}:{}", crypto::b64url(&raw))), Value::Null, "{claimed}");
    }

    // The seal key proves nothing: a foreign key's id with the real key as
    // seal is still none.
    let foreign = P256Secret::generate().unwrap().public();
    let body = format!("{id}:{}:{}", crypto::b64url(&foreign.raw()), crypto::b64url(&raw));
    assert_eq!(device_code(&m, &body), Value::Null, "identity key swapped for the seal");
}

#[test]
fn a_malformed_device_code_is_none() {
    let m = model();
    let key = P256Secret::generate().unwrap().public();
    let id = device_id(&key);
    let k = crypto::b64url(&key.raw());
    for body in [
        String::new(),
        ":".into(),
        id.clone(),
        format!("{id}:"),
        format!(":{k}"),
        format!("{id}:{k}:x:y"),
        format!("{id}:{k}::"),
        format!("{id}:!{k}"),
        format!("{id}:{}", &k[..k.len() - 4]),
        format!("{id}:{k}A"),
        format!("{{\"deviceId\":\"{id}\"}}"),
    ] {
        assert_eq!(device_code(&m, &body), Value::Null, "{body:?}");
    }
    // A broken seal part is dropped, not the validly self-certified code.
    for seal in ["", "!!", "AAAA", "A"] {
        let read = device_code(&m, &format!("{id}:{k}:{seal}"));
        assert_eq!(read["deviceId"], json!(id), "{seal:?}");
        assert!(read.get("sealPublicKeyJwk").is_none(), "{seal:?}");
    }
}

fn anchor(code: Value) -> String {
    json!({ "eudiHash": "h", "accountSecret": SECRET, "guardianIds": [], "ackNonce": "n", "pairCode": code, "proofFp": null }).to_string()
}

fn open_inbox(m: &mut AppModel) -> u64 {
    act(m, json!({ "op": "inboxOpen" })).unwrap().as_u64().unwrap()
}

fn add(m: &mut AppModel, inbox: u64, a: String) {
    act(m, json!({ "op": "inboxAdd", "inbox": inbox, "anchor": a })).unwrap();
}

fn pick(m: &AppModel, inbox: u64, typed: &str) -> Value {
    ask(m, json!({ "q": "pick", "inbox": inbox, "typed": typed })).unwrap()
}

#[test]
fn a_wrong_pair_code_takes_no_anchor() {
    let mut m = model();
    let inbox = open_inbox(&mut m);
    add(&mut m, inbox, anchor(json!("K7P3QX")));
    // Strangers' anchors: with other codes, with codes that are no strings.
    add(&mut m, inbox, anchor(json!("AAAAAA")));
    add(&mut m, inbox, anchor(json!(123456)));
    add(&mut m, inbox, anchor(json!(["K7P3QX"])));
    add(&mut m, inbox, anchor(json!({ "toString": "K7P3QX" })));
    add(&mut m, inbox, anchor(json!("k7p3qx")));

    assert_eq!(pick(&m, inbox, "k7p-3qx")["kind"], json!("match"), "typed in any case, with a dash");
    // Wrong, short, empty, with the confusables 0/O (not in the alphabet, so
    // dropped: the code comes out short).
    for typed in ["K7P3QY", "K7P3Q", "", "K0P3QX", "K7P3OX", "123456", "K7P3 X"] {
        assert_eq!(pick(&m, inbox, typed), json!({ "kind": "no-match" }), "{typed}");
    }
    // Seven characters are cut to six: the first six are the code.
    assert_eq!(pick(&m, inbox, "K7P3QXZ9")["kind"], json!("match"));
    // The lower-case anchor code is no code of the alphabet: never matched.
    let mut lower = model();
    let li = open_inbox(&mut lower);
    add(&mut lower, li, anchor(json!("k7p3qx")));
    assert_eq!(pick(&lower, li, "K7P3QX")["kind"], json!("no-match"));
}

#[test]
fn legacy_anchors_are_never_taken_and_inboxes_stay_apart() {
    let mut m = model();
    let a = open_inbox(&mut m);
    // Without a code (old sender), with an empty one, with null.
    for c in [Value::Null, json!(""), json!(0)] {
        add(&mut m, a, anchor(c));
    }
    assert_eq!(pick(&m, a, "K7P3QX"), json!({ "kind": "only-legacy" }));
    assert_eq!(ask(&m, json!({ "q": "inbox", "inbox": a })).unwrap(), json!({ "size": 3, "hasCoded": false, "hasLegacy": true, "onlyLegacy": true }));

    // Another screen's inbox sees none of it.
    let b = open_inbox(&mut m);
    assert_ne!(a, b);
    add(&mut m, b, anchor(json!("K7P3QX")));
    assert_eq!(pick(&m, a, "K7P3QX")["kind"], json!("only-legacy"));
    assert_eq!(pick(&m, b, "K7P3QX")["kind"], json!("match"));
    // An inbox nobody opened is empty; adding to it is refused.
    assert_eq!(pick(&m, 999, "K7P3QX"), json!({ "kind": "empty" }));
    assert!(act(&mut m, json!({ "op": "inboxAdd", "inbox": 999, "anchor": anchor(json!("K7P3QX")) })).is_err());

    // Cleared: gone, and the anchor in it with it.
    act(&mut m, json!({ "op": "inboxClear", "inbox": b })).unwrap();
    assert_eq!(pick(&m, b, "K7P3QX"), json!({ "kind": "empty" }));
    assert!(act(&mut m, json!({ "op": "inboxAdd", "inbox": b, "anchor": anchor(json!("K7P3QX")) })).is_err());

    // A flood keeps the cap: sixteen strangers push the real anchor out —
    // a nuisance, never a takeover (the stranger's codes are not typed).
    let c = open_inbox(&mut m);
    add(&mut m, c, anchor(json!("K7P3QX")));
    for _ in 0..16 {
        add(&mut m, c, anchor(json!("ZZZZZZ")));
    }
    assert_eq!(ask(&m, json!({ "q": "inbox", "inbox": c })).unwrap()["size"], json!(16));
    assert_eq!(pick(&m, c, "K7P3QX")["kind"], json!("no-match"));

    // Not JSON: refused, nothing added.
    let d = open_inbox(&mut m);
    assert!(act(&mut m, json!({ "op": "inboxAdd", "inbox": d, "anchor": "{not json" })).is_err());
    assert_eq!(ask(&m, json!({ "q": "inbox", "inbox": d })).unwrap()["size"], json!(0));
}

#[test]
fn nothing_secret_comes_back_out_of_a_question() {
    let mut m = model();
    let n = nonce(42);
    remember(&mut m, "device", TARGET, &n);
    remember(&mut m, "nest", TARGET, &n);
    let inbox = open_inbox(&mut m);
    add(&mut m, inbox, anchor(json!("K7P3QX")));
    add(&mut m, inbox, anchor(Value::Null));

    let mut answers = vec![m.read(Card::Account).unwrap()];
    answers.push(ask(&m, json!({ "q": "inbox", "inbox": inbox })).unwrap());
    answers.push(pick(&m, inbox, "WRONG2"));
    answers.push(pick(&m, inbox, ""));
    answers.push(json!(judge(&m, "device", SCANNER, TARGET, json!("x"))));
    answers.push(json!(judge(&m, "device", SCANNER, TARGET, json!(proof(&m, DEVICE, &n, SCANNER, TARGET)))));
    answers.push(json!(judge_joined(&m, TARGET, OTHER, json!("x"))));
    // The proof is an HMAC under the nonce, never the nonce.
    let p = proof(&m, DEVICE, &n, SCANNER, TARGET);
    assert_ne!(p, n);
    answers.push(json!(p));
    let text = Value::Array(answers).to_string();
    assert!(!text.contains(&n), "a nonce came out: {text}");
    assert!(!text.contains(SECRET), "the account secret came out: {text}");

    // Errors name the rule, never the data refused.
    let bad = json!({ "v": 2, "eudi_hash": "h", "account_secret": SECRET }).to_string();
    let e = ask(&m, json!({ "q": "readAnchor", "plain": bad })).unwrap_err();
    assert!(!e.to_string().contains(SECRET), "{e}");
    let e = act(&mut m, json!({ "op": "inboxAdd", "inbox": inbox, "anchor": format!("{{\"accountSecret\":\"{SECRET}\"") })).unwrap_err();
    assert!(!e.to_string().contains(SECRET), "{e}");
    let e = ask(&m, json!({ "q": "ackProof", "domain": DEVICE, "nonce": format!("{n}!"), "scanner": SCANNER, "target": TARGET })).unwrap_err();
    assert!(!e.to_string().contains(&n), "{e}");
}

#[test]
fn an_anchor_that_is_none_is_refused() {
    let m = model();
    for plain in [
        String::new(),
        "{".into(),
        "null".into(),
        "0".into(),
        "\"x\"".into(),
        "[]".into(),
        json!({ "eudi_hash": "h" }).to_string(),
        json!({ "v": 2, "eudi_hash": "h" }).to_string(),
        json!({ "v": "1", "eudi_hash": "h" }).to_string(),
        json!({ "v": true, "eudi_hash": "h" }).to_string(),
        json!({ "v": 1 }).to_string(),
        json!({ "v": 1, "eudi_hash": "" }).to_string(),
        json!({ "v": 1, "eudi_hash": 5 }).to_string(),
        json!({ "v": 1, "eudi_hash": ["h"] }).to_string(),
    ] {
        let got = ask(&m, json!({ "q": "readAnchor", "plain": plain }));
        assert!(matches!(got, Err(CoreError::Refused("device_pairing_bad_anchor"))), "{plain}: {got:?}");
    }
    // Opened, but with broken optional parts: those count as absent.
    let plain = json!({
        "v": 1, "eudi_hash": "h", "account_secret": "  \n", "guardian_ids": ["g", 1, null, "", { "id": "x" }],
        "ack_nonce": 7, "pair_code": "k7p3qx",
    })
    .to_string();
    let got: Value = serde_json::from_str(ask(&m, json!({ "q": "readAnchor", "plain": plain })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(got["accountSecret"], Value::Null);
    assert_eq!(got["guardianIds"], json!(["g"]));
    assert_eq!(got["ackNonce"], Value::Null);
    assert_eq!(got["pairCode"], Value::Null);
    for code in ["K7P3Q", "K7P3QXX", "K0P3QX", "K7P3Q\u{0130}"] {
        let plain = json!({ "v": 1, "eudi_hash": "h", "pair_code": code }).to_string();
        let got: Value = serde_json::from_str(ask(&m, json!({ "q": "readAnchor", "plain": plain })).unwrap().as_str().unwrap()).unwrap();
        assert_eq!(got["pairCode"], Value::Null, "{code}");
    }
}

#[test]
fn unknown_members_parts_and_variants_are_refused() {
    let mut m = model();
    let n = nonce(5);
    let questions = [
        json!({ "pairing": { "q": "judgeAck", "kind": "device", "scanner": SCANNER, "target": TARGET, "proof": "x", "nonce": n } }),
        json!({ "pairing": { "q": "judgeAck", "kind": "admin", "scanner": SCANNER, "target": TARGET, "proof": "x" } }),
        json!({ "pairing": { "q": "judgeAck", "kind": "device", "scanner": SCANNER, "proof": "x" } }),
        json!({ "pairing": { "q": "judgeAck", "kind": "device", "scanner": 1, "target": TARGET, "proof": "x" } }),
        json!({ "pairing": { "q": "normalizedId", "id": "x", "proof": "x" } }),
        json!({ "pairing": { "q": "nonces", "target": TARGET } }),
        json!({ "pairing": { "q": "pick", "inbox": 1.5, "typed": "K7P3QX" } }),
        json!({ "pairing": { "q": "pick", "inbox": -1, "typed": "K7P3QX" } }),
        json!({ "pairing": { "q": "pick", "inbox": "1", "typed": "K7P3QX" } }),
        json!({ "pairing": { "kind": "device" } }),
        json!({ "pairing": { "q": 1 } }),
        json!({ "recovery": { "q": "fingerprint", "vault": "{}", "secret": SECRET } }),
        json!({ "recovery": { "q": "secret" } }),
        json!({ "identity": { "q": "secret" } }),
        json!({ "pairing": { "q": "normalizedId", "id": "x" }, "recovery": { "q": "fingerprint", "vault": "{}" } }),
        json!({}),
        json!([]),
        json!("pairing"),
    ];
    for q in questions {
        let got = m.query(Card::Account, q.clone());
        assert!(got.is_err(), "{q}: {got:?}");
    }
    let actions = [
        json!({ "pairing": { "op": "remember", "kind": "device", "target": TARGET, "nonce": n, "replace": true } }),
        json!({ "pairing": { "op": "remember", "kind": "nest ", "target": TARGET, "nonce": n } }),
        json!({ "pairing": { "op": "remember", "kind": "device", "target": TARGET } }),
        json!({ "pairing": { "op": "remember", "kind": "device", "target": TARGET, "nonce": 5 } }),
        json!({ "pairing": { "op": "inboxOpen", "inbox": 1 } }),
        json!({ "pairing": { "op": "inboxClear" } }),
        json!({ "pairing": { "op": "forgetAll" } }),
        json!({ "recovery": { "op": "fingerprint" } }),
        json!({ "pairing": { "q": "normalizedId", "id": "x" } }),
    ];
    for a in actions {
        let got = m.act(Card::Account, a.clone());
        assert!(got.is_err(), "{a}: {got:?}");
    }
    // None of the refused remembers took effect.
    let p = proof(&m, DEVICE, &n, SCANNER, TARGET);
    assert_eq!(judge(&m, "device", SCANNER, TARGET, json!(p)), "reject");
    assert_eq!(judge(&m, "nest", SCANNER, TARGET, json!(proof(&m, NEST, &n, SCANNER, TARGET))), "reject");
}

#[test]
fn the_vault_fingerprint_binds_the_secret_and_the_guardians() {
    let m = model();
    let fp = |vault: Value| -> String {
        let v = m.query(Card::Account, json!({ "recovery": { "q": "fingerprint", "vault": vault.to_string() } })).unwrap();
        v.as_str().unwrap().to_owned()
    };
    let base = json!({ "eudi_hash": "h", "account_secret": SECRET, "guardian_ids": ["b", "a"] });
    let f = fp(base.clone());
    assert!(!f.contains(SECRET));
    // The order of the guardians does not matter; who they are does.
    assert_eq!(f, fp(json!({ "eudi_hash": "h", "account_secret": SECRET, "guardian_ids": ["a", "b"] })));
    assert_ne!(f, fp(json!({ "eudi_hash": "h", "account_secret": SECRET, "guardian_ids": ["a"] })));
    // A rotated secret (685) is another vault.
    assert_ne!(f, fp(json!({ "eudi_hash": "h", "account_secret": format!("{SECRET}2"), "guardian_ids": ["a", "b"] })));
    // An identity's key counts; the order of the identities does not.
    let i1 = json!({ "id": "1", "profile_root": "r1", "account_secret": "s1", "recovery_jwk": { "d": "d1" } });
    let i2 = json!({ "id": "2", "profile_root": "r2", "account_secret": "s2", "recovery_jwk": { "d": "d2" } });
    let with = |ids: Value| json!({ "eudi_hash": "h", "account_secret": SECRET, "guardian_ids": [], "identities": ids });
    assert_eq!(fp(with(json!([i1, i2]))), fp(with(json!([i2, i1]))));
    let mut i2b = i2.clone();
    i2b["recovery_jwk"]["d"] = json!("d3");
    assert_ne!(fp(with(json!([i1, i2]))), fp(with(json!([i1, i2b]))));
    // Not iterable guardians: refused as `[...x]` throws.
    assert!(m.query(Card::Account, json!({ "recovery": { "q": "fingerprint", "vault": json!({ "guardian_ids": 5 }).to_string() } })).is_err());
    assert!(m.query(Card::Account, json!({ "recovery": { "q": "fingerprint", "vault": "{" } })).is_err());
}
