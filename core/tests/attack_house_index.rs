//! Attacks on the house cloud's index (3835cq, card 10 10.53): what a member
//! of one house, a forged or bent proof, a creator claim and an old deletion
//! get from the core. Membership and rights are card 6's (the web asks them
//! between the check and apply halves); these are the core's halves.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::account::{device_id, public_jwk, sign_account_key_cert, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const A: &str = "sp-haus-a";
const B: &str = "sp-haus-b";

struct Person {
    device: P256Secret,
    account: P256Secret,
    id: String,
}

impl Person {
    fn new(seed: u8) -> Person {
        let device = P256Secret::from_bytes(&[seed; 32]).unwrap();
        let account = P256Secret::from_bytes(&[seed + 1; 32]).unwrap();
        let id = device_id(&device.public());
        Person { device, account, id }
    }
    fn chain(&self, payload: &str) -> Value {
        json!({
            "signer_identity_public_key_jwk": public_jwk(&self.device.public()),
            "signer_account_key_jwk": public_jwk(&self.account.public()),
            "signer_account_key_cert": sign_account_key_cert(&self.device, &self.account.public()),
            "account_signature": sign_data(&self.account, payload),
        })
    }
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn merge(into: &mut Value, from: &Value) {
    for (k, v) in from.as_object().unwrap() {
        into[k] = v.clone();
    }
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseIndex": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Cloud, json!({ "houseIndex": a })).unwrap()["out"].clone()
    }
    fn proofs(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseProofs": q })).unwrap()
    }
    /// The record with `who`'s write proof in it (as JSON text, as the web hands it over).
    fn signed(&self, who: &Person, kind: &str, record: &Value) -> Value {
        let base = json!({ "space_id": record["spaceId"], "record_kind": kind, "record_id": record["id"], "signer_id": who.id });
        let canonical = self.proofs(json!({ "q": "writeCanonical", "base": base.to_string(), "record": record.to_string() }));
        let mut proof = json!({ "v": 1 });
        merge(&mut proof, &base);
        merge(&mut proof, &who.chain(canonical.as_str().unwrap()));
        let mut out = record.clone();
        out["writeProof"] = proof;
        out
    }
    fn deletion(&self, who: &Person, space: &str, kind: &str, id: &str, at: &str) -> Value {
        let base = json!({ "v": 1, "space_id": space, "record_kind": kind, "record_id": id, "room_id": null, "deleted_at": at, "signer_id": who.id });
        let canonical = self.proofs(json!({ "q": "deleteCanonical", "proof": base.to_string() }));
        let mut p = base.clone();
        merge(&mut p, &who.chain(canonical.as_str().unwrap()));
        p
    }
    fn files(&self) -> Vec<Value> {
        let key = aregoland_core::doors::LocalKey::known("aregoland_space_index_files").unwrap();
        self.store.get(&key).unwrap().map(|b| serde_json::from_slice(&b).unwrap()).unwrap_or_default()
    }
}

fn file(space: &str, id: &str, creator: &str, updated: &str) -> Value {
    json!({ "spaceId": space, "id": id, "folderId": "fo-1", "name": "n", "storageKey": "k", "createdByDeviceId": creator,
            "createdAt": "2026-10-20T10:00:00.000Z", "updatedAt": updated })
}

#[test]
fn one_house_cannot_overwrite_or_remove_another_houses_record() {
    let mut r = Rig::new();
    assert_eq!(r.act(json!({ "op": "save", "kind": "file", "record": file(B, "f-1", "x", "2026-10-21T10:00:00.000Z").to_string() })), json!(true));
    // The same id from house A, newer: refused.
    assert_eq!(r.act(json!({ "op": "save", "kind": "file", "record": file(A, "f-1", "x", "2026-10-21T11:00:00.000Z").to_string() })), json!(false));
    // Removing it as house A: nothing, and no note that would cover it.
    assert_eq!(r.act(json!({ "op": "remove", "kind": "file", "spaceId": A, "id": "f-1", "at": NOW - 1000 })), json!(false));
    assert_eq!(r.files()[0]["spaceId"], json!(B));
    // A note of house A for an id (made while it was not here) does not cover B's record of that id.
    let mut r = Rig::new();
    r.act(json!({ "op": "remove", "kind": "file", "spaceId": A, "id": "f-2", "at": NOW - 1000 }));
    assert_eq!(r.act(json!({ "op": "save", "kind": "file", "record": file(B, "f-2", "x", "2026-10-21T10:00:00.000Z").to_string() })), json!(true));
    assert_eq!(r.act(json!({ "op": "save", "kind": "file", "record": file(A, "f-3", "x", "2026-10-21T10:00:00.000Z").to_string() })), json!(true));
    // A deletion, valid for house A, of an id house B holds here: no target.
    let signer = Person::new(10);
    let del = r.deletion(&signer, A, "file", "f-2", "2026-10-21T11:30:00.000Z");
    assert_eq!(r.ask(json!({ "q": "deletionTarget", "proof": del.to_string(), "spaceId": A, "now": NOW })), Value::Null);
}

#[test]
fn an_incoming_record_needs_its_writers_valid_proof() {
    let r = Rig::new();
    let w = Person::new(10);
    let incoming = |rec: &Value| r.ask(json!({ "q": "incoming", "kind": "file", "record": rec.to_string(), "spaceId": A, "now": NOW }));
    let rec = r.signed(&w, "file", &file(A, "f-1", &w.id, "2026-10-21T11:00:00.000Z"));
    let got = incoming(&rec);
    assert_eq!(got["signerId"], json!(w.id));
    // Bent after signing, unsigned, signed for another house, or ahead of the clock.
    let mut bent = rec.clone();
    bent["storageKey"] = json!("k/forged");
    assert_eq!(incoming(&bent), Value::Null);
    assert_eq!(incoming(&file(A, "f-1", &w.id, "2026-10-21T11:00:00.000Z")), Value::Null);
    assert_eq!(r.ask(json!({ "q": "incoming", "kind": "file", "record": rec.to_string(), "spaceId": B, "now": NOW })), Value::Null);
    let ahead = r.signed(&w, "file", &file(A, "f-1", &w.id, "2026-10-21T12:05:00.001Z"));
    assert_eq!(incoming(&ahead), Value::Null);
    // Half a surrogate pair in a member name: refused, as the proofs part refuses it.
    let text = rec.to_string().replacen("\"name\"", "\"\\ud800\"", 1);
    assert_eq!(r.ask(json!({ "q": "incoming", "kind": "file", "record": text, "spaceId": A, "now": NOW })), Value::Null);
}

#[test]
fn a_creator_claim_without_its_proof_is_credited_to_the_signer() {
    let r = Rig::new();
    let (owner, writer) = (Person::new(10), Person::new(20));
    let rec = r.signed(&writer, "file", &file(A, "f-1", &owner.id, "2026-10-21T11:00:00.000Z"));
    let got = r.ask(json!({ "q": "incoming", "kind": "file", "record": rec.to_string(), "spaceId": A, "now": NOW }));
    let settled: Value = serde_json::from_str(got["record"].as_str().unwrap()).unwrap();
    assert_eq!(settled["createdByDeviceId"], json!(writer.id), "credited to the one it provably comes from");
    assert!(settled.get("writeProof").is_none() && settled.get("createProof").is_none(), "the proofs no longer fit and go");
}

#[test]
fn the_kinds_and_the_houses_settings_are_fixed() {
    let mut r = Rig::new();
    for k in ["__proto__", "constructor", "toString", "replica"] {
        assert_eq!(r.ask(json!({ "q": "knownKind", "kind": json!(k).to_string() })), json!(false), "{k}");
    }
    let fits = |kind: &str, rec: Value, space: &str| r.ask(json!({ "q": "fits", "kind": kind, "record": rec.to_string(), "spaceId": space }));
    assert_eq!(fits("settings", json!({ "spaceId": A, "id": B }), A), json!(false), "settings under another house's id");
    assert_eq!(fits("file", file(B, "f-1", "x", "x"), A), json!(false), "a record naming another house");
    assert!(r.m.act(Card::Cloud, json!({ "houseIndex": { "op": "save", "kind": "__proto__", "record": "{}" } })).is_err());
}

#[test]
fn an_old_deletion_keeps_a_newer_record_and_a_note_never_lies_ahead() {
    let mut r = Rig::new();
    let w = Person::new(10);
    r.act(json!({ "op": "save", "kind": "file", "record": file(A, "f-1", &w.id, "2026-10-21T11:00:00.000Z").to_string() }));
    let old = r.deletion(&w, A, "file", "f-1", "2026-10-21T10:00:00.000Z");
    let t = r.ask(json!({ "q": "deletionTarget", "proof": old.to_string(), "spaceId": A, "now": NOW }));
    let done = r.act(json!({ "op": "applyDeletion", "proof": old.to_string(), "at": t["at"], "localBefore": t["localBefore"], "spaceId": A, "now": NOW }));
    assert_eq!(done, json!("kept"));
    assert_eq!(r.files().len(), 1);
    // Stamped 4 minutes ahead: removed, but the note at the receive time — a write right after still lands.
    let ahead = r.deletion(&w, A, "file", "f-1", "2026-10-21T12:04:00.000Z");
    let t = r.ask(json!({ "q": "deletionTarget", "proof": ahead.to_string(), "spaceId": A, "now": NOW }));
    assert_eq!(r.act(json!({ "op": "applyDeletion", "proof": ahead.to_string(), "at": t["at"], "localBefore": t["localBefore"], "spaceId": A, "now": NOW })), json!("removed"));
    assert!(r.files().is_empty());
    assert_eq!(r.act(json!({ "op": "save", "kind": "file", "record": file(A, "f-1", &w.id, "2026-10-21T12:00:00.001Z").to_string() })), json!(true));
}
