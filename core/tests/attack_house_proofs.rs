//! Attacks on the house cloud's signed forms (3835cp, card 10 10.52): what a
//! member with its own valid keys, a copied or bent proof, a self-made grant
//! and a lifted folder policy get from the core. The proofs here are made by
//! the core's own signer with fixed keys, the way the app signs them.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::account::{device_id, public_jwk, sign_account_key_cert, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const AT: &str = "2026-10-21T11:00:00.000Z";
const SPACE: &str = "sp-haus-1";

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
    fn cert(&self) -> String {
        sign_account_key_cert(&self.device, &self.account.public())
    }
    /// The chain fields of an account-key proof under `prefix` (`signer` or `founder`).
    fn chain(&self, prefix: &str, payload: &str) -> Value {
        json!({
            format!("{prefix}_identity_public_key_jwk"): public_jwk(&self.device.public()),
            format!("{prefix}_account_key_jwk"): public_jwk(&self.account.public()),
            format!("{prefix}_account_key_cert"): self.cert(),
            "account_signature": sign_data(&self.account, payload),
        })
    }
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseProofs": q })).unwrap()
    }
    /// A write proof by `who` over `record`, riding in it.
    fn write_signed(&self, who: &Person, kind: &str, record: &Value) -> Value {
        let base = json!({ "space_id": record["spaceId"], "record_kind": kind, "record_id": record["id"], "signer_id": who.id });
        let canonical = self.ask(json!({ "q": "writeCanonical", "base": base.to_string(), "record": record.to_string() }));
        let mut proof = json!({ "v": 1 });
        merge(&mut proof, &base);
        merge(&mut proof, &who.chain("signer", canonical.as_str().unwrap()));
        let mut out = record.clone();
        out["writeProof"] = proof;
        out
    }
    /// The proof the core took (it answers JSON text), or `null`.
    fn verify_write(&self, record: &Value, kind: &str) -> Value {
        match self.ask(json!({ "q": "verifyWrite", "record": record.to_string(), "spaceId": SPACE, "kind": kind, "now": NOW })) {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        }
    }
}

fn merge(into: &mut Value, from: &Value) {
    for (k, v) in from.as_object().unwrap() {
        into[k] = v.clone();
    }
}

fn file(id: &str, creator: &str) -> Value {
    json!({ "id": id, "spaceId": SPACE, "folderId": "fo-1", "name": "enc:fn2:fk-a:QUJD", "storageKey": "s/1",
            "createdAt": "2026-10-21T10:00:00.000Z", "createdByDeviceId": creator, "updatedAt": AT })
}

#[test]
fn a_member_signs_only_as_itself_and_cannot_claim_the_creation() {
    let r = Rig::new();
    let (owner, forger) = (Person::new(10), Person::new(20));
    // The forger rewrites the owner's file and signs it with its own valid chain.
    let rec = r.write_signed(&forger, "file", &file("f-1", &owner.id));
    let proof = r.verify_write(&rec, "file");
    assert_eq!(proof["signer_id"], json!(forger.id), "the proof names the forger — the house's rights decide on it");
    // Its own creation proof cannot name the owner as creator.
    let canonical = r.ask(json!({ "q": "createCanonical", "spaceId": SPACE, "kind": "file", "recordId": "f-1", "createdBy": owner.id, "createdAt": "2026-10-21T10:00:00.000Z" }));
    let mut created = json!({ "v": 1, "record_kind": "file", "record_id": "f-1", "created_at": "2026-10-21T10:00:00.000Z" });
    merge(&mut created, &forger.chain("signer", canonical.as_str().unwrap()));
    let mut with = file("f-1", &owner.id);
    with["createProof"] = created;
    assert_eq!(r.ask(json!({ "q": "verifyCreate", "record": with.to_string(), "spaceId": SPACE, "kind": "file" })), json!(false));
}

#[test]
fn a_write_proof_does_not_move_to_another_record_or_house() {
    let r = Rig::new();
    let owner = Person::new(10);
    let rec = r.write_signed(&owner, "file", &file("f-1", &owner.id));
    assert!(r.verify_write(&rec, "file").is_object());
    let mut other = file("f-2", &owner.id);
    other["writeProof"] = rec["writeProof"].clone();
    assert_eq!(r.verify_write(&other, "file"), Value::Null, "copied to another record");
    let mut moved = rec.clone();
    moved["spaceId"] = json!("sp-other");
    assert_eq!(r.ask(json!({ "q": "verifyWrite", "record": moved.to_string(), "spaceId": "sp-other", "kind": "file", "now": NOW })), Value::Null, "moved to another house");
    let mut renamed = rec.clone();
    renamed["storageKey"] = json!("s/forged");
    assert_eq!(r.verify_write(&renamed, "file"), Value::Null, "its storage place bent");
}

#[test]
fn half_a_surrogate_pair_in_a_member_name_signs_nothing() {
    // Two such names would read alike in the core; the record is refused instead.
    let r = Rig::new();
    let owner = Person::new(10);
    let text = r#"{"id":"f-1","spaceId":"sp-haus-1","updatedAt":"2026-10-21T11:00:00.000Z","\ud800":1}"#;
    assert!(r.m.query(Card::Cloud, json!({ "houseProofs": { "q": "canonicalValue", "value": text } })).is_err());
    let base = json!({ "space_id": SPACE, "record_kind": "file", "record_id": "f-1", "signer_id": owner.id }).to_string();
    assert!(r.m.query(Card::Cloud, json!({ "houseProofs": { "q": "writeCanonical", "base": base, "record": text } })).is_err());
    let with_proof = text.replace(r#""\ud800":1}"#, r#""\ud801":1,"writeProof":{"v":1}}"#);
    let got = r.ask(json!({ "q": "verifyWrite", "record": with_proof, "spaceId": SPACE, "kind": "file", "now": NOW }));
    assert_eq!(got, Value::Null);
}

#[test]
fn a_borrowed_certificate_or_a_future_record_is_refused() {
    let r = Rig::new();
    let (owner, forger) = (Person::new(10), Person::new(20));
    let mut rec = r.write_signed(&forger, "file", &file("f-1", &owner.id));
    // The forger's account key, certified by the owner's device key it does not hold: it uses the owner's cert.
    rec["writeProof"]["signer_account_key_cert"] = json!(owner.cert());
    assert_eq!(r.verify_write(&rec, "file"), Value::Null);
    // Claiming the owner's device id with the forger's keys.
    let mut claim = r.write_signed(&forger, "file", &file("f-1", &owner.id));
    claim["writeProof"]["signer_id"] = json!(owner.id);
    assert_eq!(r.verify_write(&claim, "file"), Value::Null);
    // A correctly signed record from more than 5 minutes ahead (it would win every compare).
    let mut ahead = file("f-1", &owner.id);
    ahead["updatedAt"] = json!("2026-10-21T12:05:00.001Z");
    let ahead = r.write_signed(&owner, "file", &ahead);
    assert_eq!(r.verify_write(&ahead, "file"), Value::Null);
}

#[test]
fn a_delete_proof_holds_for_its_house_and_room_only() {
    let r = Rig::new();
    let owner = Person::new(10);
    let base = json!({ "v": 1, "space_id": SPACE, "record_kind": "file", "record_id": "f-1", "room_id": "room-1", "deleted_at": AT, "signer_id": owner.id });
    let canonical = r.ask(json!({ "q": "deleteCanonical", "proof": base.to_string() }));
    let mut proof = base.clone();
    merge(&mut proof, &owner.chain("signer", canonical.as_str().unwrap()));
    let check = |p: &Value, space: &str| r.ask(json!({ "q": "verifyDelete", "proof": p.to_string(), "spaceId": space, "now": NOW }));
    assert_eq!(check(&proof, SPACE), json!(true));
    assert_eq!(check(&proof, "sp-other"), json!(false), "replayed into another house");
    let mut room = proof.clone();
    room["room_id"] = Value::Null;
    assert_eq!(check(&room, SPACE), json!(false), "its room claim taken away");
}

#[test]
fn a_grant_only_the_founder_issued_and_only_as_issued() {
    let r = Rig::new();
    let (founder, member) = (Person::new(10), Person::new(20));
    let draft = r.ask(json!({ "q": "grantDraft", "spaceId": SPACE, "grantee": member.id, "caps": ["manage"], "ttlDays": 7, "now": NOW }));
    let body: Value = serde_json::from_str(draft["body"].as_str().unwrap()).unwrap();
    let signed = |by: &Person, claimed: &str, body: &Value| {
        let mut g = json!({ "v": 1 });
        merge(&mut g, body);
        g["founder_id"] = json!(claimed);
        g["founder_public_key_jwk"] = public_jwk(&by.device.public());
        g["signature"] = json!(sign_data(&by.device, r.ask(json!({ "q": "grantCanonical", "grant": g.to_string() })).as_str().unwrap()));
        g
    };
    let verify = |g: &Value| r.ask(json!({ "q": "verifyGrant", "grant": g.to_string(), "founderFits": g["founder_id"] == json!(founder.id) }));
    assert_eq!(verify(&signed(&founder, &founder.id, &body)), json!(true));
    assert_eq!(verify(&signed(&member, &founder.id, &body)), json!(false), "self-made under the founder's id");
    let mut longer = signed(&founder, &founder.id, &body);
    longer["expires_at"] = json!(body["expires_at"].as_f64().unwrap() + 86_400_000.0 * 365.0);
    assert_eq!(verify(&longer), json!(false), "extended after signing");
    let usable = |now: f64| r.ask(json!({ "q": "grantUsable", "grant": signed(&founder, &founder.id, &body).to_string(), "spaceId": SPACE, "grantee": member.id, "cap": "manage", "now": now }));
    assert_eq!(usable(NOW as f64 + 7.0 * 86_400_000.0), json!(false), "at its end");
    assert_eq!(usable(NOW as f64 - 60_001.0), json!(false), "before its issue");
}

#[test]
fn a_restriction_cannot_be_lifted_or_signed_by_a_member() {
    let mut r = Rig::new();
    let (founder, member) = (Person::new(10), Person::new(20));
    let policy = |by: &Person, mode: &str, roles: Value, issued: i64| {
        let d = r.ask(json!({ "q": "shareDraft", "spaceId": SPACE, "folderId": "fo-1", "founderId": founder.id, "mode": mode,
            "roles": roles.to_string(), "members": "[]", "now": issued }));
        let mut p: Value = serde_json::from_str(d["body"].as_str().unwrap()).unwrap();
        p["v"] = json!(1);
        merge(&mut p, &by.chain("founder", d["canonical"].as_str().unwrap()));
        p
    };
    let verify = |p: &Value| r.ask(json!({ "q": "shareVerify", "policy": p.to_string(), "spaceId": SPACE, "founderId": founder.id, "now": NOW }));
    let restricted = policy(&founder, "restricted", json!(["admin"]), NOW - 1000);
    assert_eq!(verify(&restricted), json!(true));
    let mut lifted = restricted.clone();
    lifted["mode"] = json!("all");
    lifted["roles"] = json!([]);
    assert_eq!(verify(&lifted), json!(false), "lifted under the founder's signature");
    let by_member = policy(&member, "all", json!([]), NOW - 500);
    assert_eq!(verify(&by_member), json!(false), "an 'all' signed by a member");
    // A member's newer 'all' among the incoming list: picked as the newest, refused by the check,
    // and the older good one is not taken in its place — the local restriction stays.
    let local = json!([restricted]).to_string();
    let incoming = [restricted.clone(), by_member.clone()];
    let at = r.ask(json!({ "q": "shareCandidates", "spaceId": SPACE, "founderId": founder.id, "local": local, "incoming": json!(incoming).to_string() }));
    assert_eq!(at, json!([1]), "only the member's newer one is a candidate");
    assert_eq!(verify(&incoming[1]), json!(false));
    // Forwarding: no marker here, the signed restriction refuses a requester outside it.
    let list = json!([restricted]).to_string();
    let forward = |r: &Rig, roles: Value| r.ask(json!({ "q": "shareForward", "spaceId": SPACE, "folderId": "fo-1", "list": list, "requester": member.id, "roles": roles }));
    assert_eq!(forward(&r, json!(["trainer"])), json!(false));
    assert_eq!(forward(&r, json!(["admin"])), json!(true));
    // A marker that admits does not open what the signed policy closes.
    r.m.act(Card::Cloud, json!({ "houseProofs": { "op": "saveMarker", "spaceId": SPACE, "folderId": "fo-1", "policy": r#"{"mode":"restricted","roles":["trainer"],"memberDeviceIds":[]}"# } })).unwrap();
    assert_eq!(forward(&r, json!(["trainer"])), json!(false));
    let key = aregoland_core::doors::families::AREGOLAND_SPACE_FOLDER_SHARE_.key(&format!("{SPACE}:fo-1"));
    assert!(r.store.get(&key).unwrap().is_some(), "the marker lies in its family's key");
}
