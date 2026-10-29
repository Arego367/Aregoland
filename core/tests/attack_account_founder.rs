//! Attacks on the founder key rules (3995b, card 2 rest part 5d). A member
//! wants founder powers: it names itself as a founder sibling, sends under a
//! sibling id that stands under ANOTHER member's entry, signs as the founder
//! device without being in the founder's proof, or after its account key was
//! rotated away. A server wants to push a founder hand-over: it glues a real
//! approval for house A onto a deed for house B, changes the founders named,
//! signs with its own key. A removed device keeps an old record current.
//! None of that may count.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::account::{public_jwk, sign_data, Succession, SuccessionKind};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    let store = Arc::new(MemoryStore::new());
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) })
}

fn t(v: &Value) -> Value {
    json!(v.to_string())
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "founder": q })).unwrap()
}

const F: &str = "f0f0f0f0f0f0f0f0f0f0f0f0";
const SIB: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const MALLORY: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const MALLORY_2: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";

fn house() -> Value {
    json!({ "founderId": F, "members": [
        { "deviceId": MALLORY, "memberDevices": { "devices": [{ "deviceId": MALLORY }, { "deviceId": MALLORY_2 }] } },
        { "deviceId": F, "memberDevices": { "devices": [{ "deviceId": F }, { "deviceId": SIB }] } },
    ] })
}

#[test]
fn a_member_and_its_siblings_are_no_founder() {
    let m = rig();
    let is_sender = |s: &str| ask(&m, json!({ "q": "isSender", "space": t(&house()), "sender": t(&json!(s)) }));
    assert_eq!(is_sender(F), json!(true));
    assert_eq!(is_sender(SIB), json!(true));
    assert_eq!(is_sender(MALLORY), json!(false));
    assert_eq!(is_sender(MALLORY_2), json!(false), "a sibling under another member's entry");
    // Mallory lists the founder's id among her own devices: still not the founder's entry.
    let mut h = house();
    h["members"][0]["memberDevices"]["devices"] = json!([{ "deviceId": MALLORY }, { "deviceId": F }]);
    assert_eq!(ask(&m, json!({ "q": "isSender", "space": t(&h), "sender": t(&json!(MALLORY)) })), json!(false));
    // An object id that looks like the founder's is never the same.
    let obj = json!({ "founderId": { "id": F }, "members": [{ "deviceId": { "id": F } }] });
    assert_eq!(ask(&m, json!({ "q": "isSender", "space": t(&obj), "sender": t(&json!({ "id": F })) })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "isDevice", "space": t(&house()), "me": t(&json!(MALLORY_2)), "siblings": t(&json!([MALLORY])) })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "deviceIds", "space": t(&house()) })), json!(format!("[\"{F}\",\"{SIB}\"]")));
}

#[test]
fn only_a_listed_device_with_the_current_key_signs_as_founder() {
    let m = rig();
    let (acct, rotated) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let proof = json!({ "devices": [{ "deviceId": F }, { "deviceId": SIB }], "accountKeyJwk": public_jwk(&acct.public()), "identityPublicKeyJwk": { "kty": "EC" }, "accountKeyCert": "c" });
    let persona = |me: &str, key: &P256Secret, p: &Value| ask(&m, json!({ "q": "persona", "me": t(&json!(me)), "account": t(&public_jwk(&key.public())), "proof": t(p) }));
    assert_ne!(persona(SIB, &acct, &proof), json!("null"));
    assert_eq!(persona(MALLORY, &acct, &proof), json!("null"), "not in the proof");
    assert_eq!(persona(SIB, &rotated, &proof), json!("null"), "the proof names another account key");
    let mut no_cert = proof.clone();
    no_cert["accountKeyCert"] = json!("");
    assert_eq!(persona(SIB, &acct, &no_cert), json!("null"));
    // A device list that is no list throws, as on the web (no silent yes).
    let mut text = proof.clone();
    text["devices"] = json!(SIB);
    assert!(m.query(Card::Account, json!({ "founder": { "q": "persona", "me": t(&json!(SIB)), "account": t(&public_jwk(&acct.public())), "proof": t(&text) } })).is_err());
}

fn approval(key: &P256Secret, space: &str, old: &str, new: &str) -> Value {
    let canon = format!("space-founder-transfer-approval|42|{space}|{old}|{new}|2026-10-21T12:00:00.000Z");
    json!({ "v": 1, "request_id": 42, "space_id": space, "old_founder_id": old, "new_founder_id": new, "approved_at": "2026-10-21T12:00:00.000Z", "signature": sign_data(key, &canon) })
}

#[test]
fn an_approval_holds_only_for_its_own_hand_over_and_key() {
    let m = rig();
    let ours = P256Secret::generate().unwrap();
    let keys = json!([public_jwk(&ours.public())]);
    let deed = json!({ "space_id": "A", "old_founder_id": F, "new_founder_id": SIB });
    let check = |a: &Value, d: &Value, k: Option<&Value>| {
        let mut q = json!({ "q": "approval", "approval": t(a), "urkunde": t(d) });
        if let Some(k) = k {
            q["keys"] = t(k);
        }
        ask(&m, q)
    };
    let good = approval(&ours, "A", F, SIB);
    assert_eq!(ask(&m, json!({ "q": "canonical", "a": t(&good) })), json!(format!("space-founder-transfer-approval|42|A|{F}|{SIB}|2026-10-21T12:00:00.000Z")));
    assert_eq!(check(&good, &deed, Some(&keys)), json!(true));
    // Glued to house B's deed, or to other founders.
    assert_eq!(check(&good, &json!({ "space_id": "B", "old_founder_id": F, "new_founder_id": SIB }), Some(&keys)), json!(false));
    assert_eq!(check(&good, &json!({ "space_id": "A", "old_founder_id": F, "new_founder_id": MALLORY }), Some(&keys)), json!(false));
    // The fields changed under the signature.
    let mut moved = good.clone();
    moved["new_founder_id"] = json!(MALLORY);
    assert_eq!(check(&moved, &json!({ "space_id": "A", "old_founder_id": F, "new_founder_id": MALLORY }), Some(&keys)), json!(false));
    // A key the server made itself is not ours; against the shipped keys nothing a test key signs holds.
    let server = P256Secret::generate().unwrap();
    assert_eq!(check(&approval(&server, "A", F, SIB), &deed, Some(&keys)), json!(false));
    assert_eq!(check(&good, &deed, None), json!(false));
    // A private key in the list, a key for encryption: refused like WebCrypto.
    let mut with_d = public_jwk(&ours.public());
    with_d["d"] = json!("AAAA");
    assert_eq!(check(&good, &deed, Some(&json!([with_d]))), json!(false));
    let mut enc = public_jwk(&ours.public());
    enc["use"] = json!("enc");
    assert_eq!(check(&good, &deed, Some(&json!([enc]))), json!(false));
    // Broken and over-long signatures fail without harm.
    for sig in ["", "%%%", &"A".repeat(100_000)] {
        let mut bad = good.clone();
        bad["signature"] = json!(sig);
        assert_eq!(check(&bad, &deed, Some(&keys)), json!(false));
    }
    // The shipped list is the app's.
    let shipped: Value = serde_json::from_str(ask(&m, json!({ "q": "approvalKeys" })).as_str().unwrap()).unwrap();
    assert_eq!(shipped[0]["x"], json!("92AchYQqLyIXaSFIpgqPc6p3SJf5V8mjD3b5w9MQh6w"));
}

#[test]
fn a_record_under_a_retired_key_is_named_and_a_forged_retirement_names_none() {
    let mut m = rig();
    let (old, new, stranger) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let records = json!([{ "founder_account_key_jwk": public_jwk(&old.public()) }, { "founder_account_key_jwk": public_jwk(&new.public()) }, {}]);
    let retired = |m: &AppModel| ask(m, json!({ "q": "retiredRecords", "records": t(&records) }));
    assert_eq!(retired(&m), json!([]));
    // A forged succession (the stranger names itself the successor without `old`'s signature).
    let mut forged = Succession::create(SuccessionKind::Rotate, &stranger, &new, "2026-10-01T00:00:00.000Z").unwrap().to_value();
    forged["prev"] = public_jwk(&old.public());
    m.act(Card::Account, json!({ "lineage": { "op": "absorb", "raw": json!([forged]).to_string(), "origin": "attacker" } })).unwrap();
    assert_eq!(retired(&m), json!([]), "a forged retirement makes no record stale");
    let real = Succession::create(SuccessionKind::Rotate, &old, &new, "2026-10-01T00:00:00.000Z").unwrap().to_value();
    m.act(Card::Account, json!({ "lineage": { "op": "absorb", "raw": json!([real]).to_string(), "origin": "line" } })).unwrap();
    assert_eq!(retired(&m), json!([0]));
    assert_eq!(ask(&m, json!({ "q": "retiredRecord", "record": t(&records[1]) })), json!(false));
}

#[test]
fn a_device_outside_the_order_never_acts_and_one_device_acts() {
    let m = rig();
    let acting = |order: &Value, me: &str, present: &Value| ask(&m, json!({ "q": "acting", "order": t(order), "me": t(&json!(me)), "present": t(present) }));
    assert_eq!(acting(&json!([F, SIB]), MALLORY, &json!([F])), json!("null"));
    // Every device of the order computes the same one from the same presence.
    let order = json!([F, SIB, MALLORY_2]);
    assert_eq!(acting(&order, SIB, &json!([MALLORY_2])), json!(format!("\"{SIB}\"")));
    assert_eq!(acting(&order, MALLORY_2, &json!([SIB])), json!(format!("\"{SIB}\"")));
    assert_eq!(acting(&order, SIB, &json!([F, MALLORY_2])), json!(format!("\"{F}\"")));
}
