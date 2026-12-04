//! Attacks on card 10's Nest card (4459g, `core/src/cards/cloud/nest_card.rs`):
//! a card without a key to check it, of another version or a wrong curve; a
//! removal whose key coordinates would be signed; an older card over a newer
//! one; a line part with a key of the wrong form, or riding on a removal; my
//! own line put on another Nest's card; an address list that is not http(s),
//! repeats itself or grows without end. Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestCard": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

fn card() -> Value {
    json!({ "v": 1, "nestId": "AC-N1", "jwk": { "kty": "EC", "crv": "P-256", "x": "x1", "y": "y1" }, "at": "2026-11-20T11:00:00.000Z", "sig": "s", "line": { "key": "A".repeat(43), "at": "2026-11-20T11:00:00.000Z", "sig": "l" } })
}

#[test]
fn a_card_needs_a_key_and_its_form() {
    let ok = q(json!({ "q": "cardForm", "contact": "AC-C", "key": true, "card": t(card()) }));
    assert_eq!(ok["signed"], json!("aregoland/nest-card/v1|AC-N1|x1|y1|2026-11-20T11:00:00.000Z"));
    assert_eq!(ok["line"]["signed"], json!(format!("aregoland/nest-line/v1|AC-N1|{}|2026-11-20T11:00:00.000Z", "A".repeat(43))));
    assert_eq!(q(json!({ "q": "cardForm", "contact": "AC-C", "key": false, "card": t(card()) })), Value::Null, "no key to check it");
    assert_eq!(q(json!({ "q": "cardForm", "contact": "", "key": true, "card": t(card()) })), Value::Null, "no contact");
    for (k, v) in [("v", json!(2)), ("at", json!("")), ("sig", json!(5)), ("nestId", json!(5))] {
        let mut c = card();
        c[k] = v;
        assert_eq!(q(json!({ "q": "cardForm", "contact": "AC-C", "key": true, "card": t(c) })), Value::Null, "{k}");
    }
    let mut c = card();
    c["jwk"]["crv"] = json!("P-384");
    assert_eq!(q(json!({ "q": "cardForm", "contact": "AC-C", "key": true, "card": t(c) })), Value::Null, "curve");
}

#[test]
fn a_removal_signs_no_key_and_carries_no_line() {
    let mut c = card();
    c["nestId"] = json!("");
    let f = q(json!({ "q": "cardForm", "contact": "AC-C", "key": true, "card": t(c) }));
    assert_eq!(f["signed"], json!("aregoland/nest-card/v1||||2026-11-20T11:00:00.000Z"));
    assert_eq!(f["line"], Value::Null);
}

#[test]
fn the_newest_card_wins() {
    let had = json!({ "nestId": "AC-N1", "jwk": { "kty": "EC", "crv": "P-256", "x": "x1", "y": "y1" }, "at": "2026-11-20T12:00:00.000Z" });
    let older = json!({ "gone": false, "nestId": "AC-N2", "x": "x2", "y": "y2", "at": "2026-11-20T11:00:00.000Z" });
    assert_eq!(q(json!({ "q": "absorbPlan", "had": t(had.clone()), "form": t(older), "line": "null" })), json!(false));
    let gone_older = json!({ "gone": true, "nestId": "", "x": "", "y": "", "at": "2026-11-20T11:00:00.000Z" });
    assert_eq!(q(json!({ "q": "absorbPlan", "had": t(had.clone()), "form": t(gone_older), "line": "null" })), json!(false));
    let gone_newer = json!({ "gone": true, "nestId": "", "x": "", "y": "", "at": "2026-11-20T13:00:00.000Z" });
    assert_eq!(q(json!({ "q": "absorbPlan", "had": t(had.clone()), "form": t(gone_newer.clone()), "line": "null" })), json!({ "next": null }));
    assert_eq!(q(json!({ "q": "absorbPlan", "had": "null", "form": t(gone_newer), "line": "null" })), json!(false), "nothing to remove");
    let same = json!({ "gone": false, "nestId": "AC-N1", "x": "x1", "y": "y1", "at": "2026-11-20T12:00:00.000Z" });
    let old_line = json!({ "key": "B".repeat(43), "at": "2026-11-20T10:00:00.000Z" });
    let mut with_line = had.clone();
    with_line["line"] = json!({ "key": "A".repeat(43), "at": "2026-11-20T11:00:00.000Z" });
    assert_eq!(q(json!({ "q": "absorbPlan", "had": t(with_line), "form": t(same), "line": t(old_line) })), json!(false), "an older line stays out");
}

#[test]
fn a_line_only_for_my_own_nest() {
    let own = json!({ "v": 1, "nestId": "AC-AB12", "at": "t", "sig": "s" });
    let key = "A".repeat(43);
    assert_eq!(q(json!({ "q": "linePlan", "card": t(own.clone()), "nestId": "AC-CD34", "key": key, "at": "t" }))["do"], json!("none"));
    assert_eq!(q(json!({ "q": "linePlan", "card": t(own.clone()), "nestId": "ab12", "key": key, "at": "t" }))["do"], json!("sign"));
    assert_eq!(q(json!({ "q": "linePlan", "card": t(own.clone()), "nestId": "AC-AB12", "key": "A".repeat(42) + "=", "at": "t" }))["do"], json!("none"));
    assert_eq!(q(json!({ "q": "linePlan", "card": t(json!({ "v": 1, "nestId": "", "at": "t", "sig": "s" })), "nestId": "", "key": key, "at": "t" }))["do"], json!("none"), "a removed card takes no line");
    assert_eq!(q(json!({ "q": "ownFields", "nest": t(json!({ "nestId": "AC-N", "jwk": { "x": "x" } })), "at": "t" })), Value::Null, "a key without y");
}

#[test]
fn addresses_stay_http_and_bounded() {
    let list: Vec<Value> = (0..40).map(|i| json!({ "url": format!("https://n{}.example", i % 30) })).collect();
    let protos: Vec<Value> = (0..40).map(|_| json!("https:")).collect();
    let out = q(json!({ "q": "clean", "value": t(Value::Array(list)), "protos": t(Value::Array(protos)) }));
    assert_eq!(out.as_array().unwrap().len(), 20);
    let bad = json!([{ "url": "javascript:alert(1)" }, { "url": "file:///etc/passwd" }]);
    assert_eq!(q(json!({ "q": "clean", "value": t(bad), "protos": t(json!(["javascript:", "file:"])) })), json!([]));
    let lying = json!([{ "url": "https://a.example" }]);
    assert_eq!(q(json!({ "q": "clean", "value": t(lying), "protos": "[]" })), json!([]), "no platform answer, no address");
}

/// 5738: a guest place's marker travels with the address — all three or none.
#[test]
fn a_guest_place_keeps_its_marker_whole() {
    let list = json!([
        { "url": "https://owner.example", "deviceId": "AL-PLACE-1", "guest": true, "placeId": "p_1-a", "ownerName": "Anna" },
        { "url": "https://b.example", "guest": true, "placeId": "p2" },
        { "url": "https://c.example", "guest": true, "placeId": "a/b", "ownerName": "Ben" },
        { "url": "https://d.example", "guest": "yes", "placeId": "p4", "ownerName": "Cem" },
        { "url": "https://e.example", "guest": true, "placeId": "p5", "ownerName": "x".repeat(201) },
    ]);
    let protos = json!(["https:", "https:", "https:", "https:", "https:"]);
    let out = q(json!({ "q": "clean", "value": t(list), "protos": t(protos) }));
    assert_eq!(out[0], json!({ "url": "https://owner.example", "deviceId": "AL-PLACE-1", "guest": true, "placeId": "p_1-a", "ownerName": "Anna" }));
    for (i, why) in [(1usize, "no owner name"), (2, "place id no token"), (3, "guest no flag"), (4, "name too long")] {
        assert_eq!(out[i].get("guest"), None, "{why}");
        assert_eq!(out[i].get("placeId"), None, "{why}");
    }
}
