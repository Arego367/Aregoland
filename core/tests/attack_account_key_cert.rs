//! Attacks on the account key's certificate and device binding (3995a, card
//! 2 rest part 5c). The certificate is a signature over a PUBLIC value: any
//! device can sign it for a stranger's account key (S17). A malicious server
//! can put a foreign device key under an id, hand on a real certificate or
//! binding to another device, replay a certificate for another account key,
//! keep presenting an account key that was retired when a device was
//! removed (1843), or claim a predecessor it never converged from. None of
//! that may bind an anchor, prove a chain or give the actor's certificate.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{account_key_cert_payload, device_id, public_jwk, sign_account_device_binding, sign_account_key_cert, sign_data, Succession, SuccessionKind};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store }
}

fn key() -> P256Secret {
    P256Secret::generate().unwrap()
}

fn pub_of(k: &P256Secret) -> Value {
    public_jwk(&k.public())
}

fn id(k: &P256Secret) -> String {
    device_id(&k.public())
}

fn t(v: &Value) -> Value {
    json!(v.to_string())
}

fn succ(kind: SuccessionKind, a: &P256Secret, b: &P256Secret) -> Value {
    Succession::create(kind, a, b, "2026-10-01T00:00:00.000Z").unwrap().to_value()
}

const PAYLOAD: &str = "house-proof:h1";

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "cert": q })).unwrap()
    }
    fn absorb(&mut self, raw: &Value, origin: &str) {
        self.m.act(Card::Account, json!({ "lineage": { "op": "absorb", "raw": raw.to_string(), "origin": origin } })).unwrap();
    }
    /// `verifyAccountKeyChain` (or the stored chain) over `PAYLOAD`.
    fn chain(&self, stored: bool, sender: &str, device: &P256Secret, account: &P256Secret, cert: &str, sig: &str) -> bool {
        self.ask(json!({ "q": "chain", "stored": stored, "sender": t(&json!(sender)), "identity": t(&pub_of(device)), "account": t(&pub_of(account)),
            "cert": t(&json!(cert)), "payload": t(&json!(PAYLOAD)), "sig": t(&json!(sig)) }))
        .as_bool()
        .unwrap()
    }
    fn actor(&self, device: &P256Secret, account: &P256Secret, cert: &str, lineage: &Value) -> bool {
        self.ask(json!({ "q": "certificate", "actor": true, "deviceId": t(&json!(id(device))), "identity": t(&pub_of(device)),
            "account": t(&pub_of(account)), "cert": t(&json!(cert)), "lineage": t(lineage) }))
        .as_bool()
        .unwrap()
    }
    /// `provenAccountAnchor(share)`: the verdict.
    fn proven(&self, share: &Value) -> String {
        let out: Value = serde_json::from_str(self.ask(json!({ "q": "proven", "share": t(share) })).as_str().unwrap()).unwrap();
        out["v"].as_str().unwrap().to_string()
    }
    fn put(&self, key: &aregoland_core::doors::LocalKey, v: &Value) {
        self.store.put(key, v.to_string().as_bytes()).unwrap();
    }
}

fn share(device: &P256Secret, account: &P256Secret, cert: &str, binding: &str) -> Value {
    json!({ "deviceId": id(device), "publicKeyJwk": pub_of(device), "accountKeyJwk": pub_of(account), "accountKeyCert": cert, "accountKeySignature": binding })
}

#[test]
fn a_stranger_certifying_annas_key_binds_no_anchor() {
    let r = rig();
    let (anna_dev, anna_acct, mallory_dev) = (key(), key(), key());
    let honest = share(&anna_dev, &anna_acct, &sign_account_key_cert(&anna_dev, &anna_acct.public()), &sign_account_device_binding(&anna_acct, &id(&anna_dev)));
    assert_eq!(r.proven(&honest), "bound");
    // Mallory's own real device key certifies Anna's account key: links 1 and 2 hold.
    let mallory_cert = sign_account_key_cert(&mallory_dev, &anna_acct.public());
    // …with no binding, with Anna's binding handed on, with a binding over Mallory's id she cannot make.
    assert_eq!(r.proven(&share(&mallory_dev, &anna_acct, &mallory_cert, "")), "unproven");
    assert_eq!(r.proven(&share(&mallory_dev, &anna_acct, &mallory_cert, &sign_account_device_binding(&anna_acct, &id(&anna_dev)))), "refused");
    assert_eq!(r.proven(&share(&mallory_dev, &anna_acct, &mallory_cert, &sign_account_device_binding(&mallory_dev, &id(&mallory_dev)))), "refused");
    // Sharing Anna's real card binds Anna, under Anna's id.
    let out: Value = serde_json::from_str(r.ask(json!({ "q": "proven", "share": t(&honest) })).as_str().unwrap()).unwrap();
    assert_eq!(out["anchor"]["accountKeyJwk"], pub_of(&anna_acct));
}

#[test]
fn a_foreign_device_key_under_an_id_proves_nothing() {
    let r = rig();
    let (victim, server_key, acct) = (key(), key(), key());
    let cert = sign_account_key_cert(&server_key, &acct.public());
    let sig = sign_data(&acct, PAYLOAD);
    // The server's key does not hash to the victim's id.
    assert!(!r.chain(false, &id(&victim), &server_key, &acct, &cert, &sig));
    assert!(!r.chain(true, &id(&victim), &server_key, &acct, &cert, &sig));
    // The 48-bit id and a padded one never self-certify.
    assert!(!r.chain(false, &id(&server_key)[..12], &server_key, &acct, &cert, &sig));
    assert!(!r.chain(false, &format!("{}00", id(&server_key)), &server_key, &acct, &cert, &sig));
    assert!(r.chain(false, &id(&server_key), &server_key, &acct, &cert, &sig));
    // A key that says it is not extractable cannot give its id (WebCrypto refuses it).
    let mut sealed = pub_of(&server_key);
    sealed["ext"] = json!(false);
    let q = json!({ "q": "certificate", "actor": false, "deviceId": t(&json!(id(&server_key))), "identity": t(&sealed), "account": t(&pub_of(&acct)), "cert": t(&json!(cert)) });
    assert_eq!(r.ask(q), json!(false));
}

#[test]
fn a_certificate_replayed_for_another_key_does_not_hold() {
    let r = rig();
    let (dev, a1, a2) = (key(), key(), key());
    let cert1 = sign_account_key_cert(&dev, &a1.public());
    assert!(!r.chain(false, &id(&dev), &dev, &a2, &cert1, &sign_data(&a2, PAYLOAD)));
    // Payload signed by another key, or for another payload.
    assert!(!r.chain(false, &id(&dev), &dev, &a1, &cert1, &sign_data(&a2, PAYLOAD)));
    assert!(!r.chain(false, &id(&dev), &dev, &a1, &cert1, &sign_data(&a1, "house-proof:h2")));
    // A signature over the bare key without the domain is no certificate.
    let bare = sign_data(&dev, &account_key_cert_payload(&a1.public()).replace("aregoland-account-key-cert:v1:", ""));
    assert!(!r.chain(false, &id(&dev), &dev, &a1, &bare, &sign_data(&a1, PAYLOAD)));
    // Over-long and broken signatures: false, no panic.
    for bad in ["A".repeat(100_000), "%".repeat(64), "WA1:".to_string(), format!("WA1:{}", "A".repeat(5000))] {
        assert!(!r.chain(false, &id(&dev), &dev, &a1, &bad, &sign_data(&a1, PAYLOAD)), "cert {}", &bad[..8.min(bad.len())]);
        assert!(!r.chain(false, &id(&dev), &dev, &a1, &cert1, &bad), "sig {}", &bad[..8.min(bad.len())]);
    }
    assert!(r.chain(false, &id(&dev), &dev, &a1, &cert1, &sign_data(&a1, PAYLOAD)));
}

#[test]
fn a_retired_key_proves_no_live_membership() {
    let mut r = rig();
    let (dev, old, new) = (key(), key(), key());
    let cert = sign_account_key_cert(&dev, &old.public());
    let sig = sign_data(&old, PAYLOAD);
    assert!(r.chain(false, &id(&dev), &dev, &old, &cert, &sig));
    // The device holding `old` was removed: `old → new`.
    r.absorb(&json!([succ(SuccessionKind::Rotate, &old, &new)]), "line");
    assert!(!r.chain(false, &id(&dev), &dev, &old, &cert, &sig), "a live membership with a retired key");
    assert!(r.chain(true, &id(&dev), &dev, &old, &cert, &sig), "a kept statement is still read (P14)");
    let q = json!({ "q": "certificate", "actor": false, "deviceId": t(&json!(id(&dev))), "identity": t(&pub_of(&dev)), "account": t(&pub_of(&old)), "cert": t(&json!(cert)) });
    assert_eq!(r.ask(q), json!(false));
    assert!(!r.actor(&dev, &old, &cert, &json!([])));
    let binding = sign_account_device_binding(&old, &id(&dev));
    assert_eq!(r.proven(&share(&dev, &old, &cert, &binding)), "refused");
}

#[test]
fn an_actor_speaks_for_a_converged_key_only_over_a_signed_merge() {
    let mut r = rig();
    let (dev, loser, winner, stranger) = (key(), key(), key(), key());
    let old_cert = sign_account_key_cert(&dev, &loser.public());
    let merge = succ(SuccessionKind::Merge, &loser, &winner);
    assert!(!r.actor(&dev, &winner, &old_cert, &json!([])), "no merge carried");
    assert!(r.actor(&dev, &winner, &old_cert, &json!([merge])));
    // A rotate on the way means a removed device holds the predecessor.
    assert!(!r.actor(&dev, &winner, &old_cert, &json!([succ(SuccessionKind::Rotate, &loser, &winner)])));
    // A merge the winner did not sign; a merge into somebody else's key.
    let mut forged = merge.clone();
    forged["nextSig"] = succ(SuccessionKind::Merge, &stranger, &winner)["nextSig"].clone();
    assert!(!r.actor(&dev, &winner, &old_cert, &json!([forged])));
    assert!(!r.actor(&dev, &stranger, &old_cert, &json!([merge])));
    // Another device's old certificate never speaks for this one.
    let other = key();
    assert!(!r.actor(&other, &winner, &old_cert, &json!([merge])));
    // The loser also rotated elsewhere: its succession forks, it converges into nothing.
    r.absorb(&json!([succ(SuccessionKind::Rotate, &loser, &stranger)]), "elsewhere");
    assert!(!r.actor(&dev, &winner, &old_cert, &json!([merge])));
}

#[test]
fn stored_records_count_only_for_the_current_key_and_device() {
    let r = rig();
    let (dev, a1, a2, other_dev) = (key(), key(), key(), key());
    let record = |a: &P256Secret| json!({ "publicKeyJwk": pub_of(a), "privateKeyJwk": { "d": "x" }, "createdAt": "2026-10-01T00:00:00.000Z" });
    let canon = |a: &P256Secret| aregoland_core::formats::account::canonical_public_jwk(&a.public());
    r.put(&keys::AREGOLAND_ACCOUNT_KEY, &record(&a1));
    r.put(&keys::AREGOLAND_ACCOUNT_KEY_CERT, &json!({ "pub": canon(&a1), "sig": "c1" }));
    r.put(&keys::AREGOLAND_ACCOUNT_DEVICE_BINDING, &json!({ "pub": canon(&a1), "deviceId": id(&dev), "sig": "b1" }));
    assert_eq!(r.ask(json!({ "q": "sig" })), json!("c1"));
    assert_eq!(r.ask(json!({ "q": "bindingSig", "deviceId": t(&json!(id(&dev))) })), json!("b1"));
    assert_eq!(r.ask(json!({ "q": "bindingSig", "deviceId": t(&json!(id(&other_dev))) })), Value::Null, "a binding for another device");
    assert_eq!(r.ask(json!({ "q": "bindingSig", "deviceId": t(&json!(id(&dev).to_uppercase())) })), Value::Null, "compared as written");
    // The key converged away: both count as missing until made again.
    r.put(&keys::AREGOLAND_ACCOUNT_KEY, &record(&a2));
    assert_eq!(r.ask(json!({ "q": "sig" })), Value::Null);
    assert_eq!(r.ask(json!({ "q": "bindingSig", "deviceId": t(&json!(id(&dev))) })), Value::Null);
    // …and the old certificate is the actor's only over a carried merge into a2.
    assert_eq!(r.ask(json!({ "q": "actorSig", "lineage": t(&json!([])) })), Value::Null);
    let merge = succ(SuccessionKind::Merge, &a1, &a2);
    assert_eq!(r.ask(json!({ "q": "actorSig", "lineage": t(&json!([merge])) })), json!("c1"));
    let rotate = succ(SuccessionKind::Rotate, &a1, &a2);
    assert_eq!(r.ask(json!({ "q": "actorSig", "lineage": t(&json!([rotate])) })), Value::Null);
}
