//! Card 9 Money, against the web app's vectors (money.json, 3642v; writer
//! `scripts/native-shared/vectors/money.ts`, written before the web ran it on
//! the core): the card's module answers every question through the JSON face
//! exactly as the web's adapters ask it, and gives the same answers — above
//! all the same bytes of the transfer code.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/money.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, q: Value) -> Result<Value, String> {
    m.query(Card::Money, q).map_err(|e| e.to_string())
}

#[test]
fn the_donation_account_and_the_price_table() {
    let v = vectors();
    let r = model().read(Card::Money).unwrap();
    assert_eq!(r["donation"], v["donation"]);
    assert_eq!(r["prices"]["default"], v["prices"]["default"]);
    assert_eq!(r["prices"]["best"], v["prices"]["best"]);
    assert_eq!(r["prices"]["plans"], v["prices"]["plans"]);
    // The member order the web's table had (id, months, cents).
    let first = serde_json::to_string(&aregoland_core::cards::money::prices::PRICE_PLANS[0]).unwrap();
    assert_eq!(first, r#"{"id":"1","months":1,"cents":100}"#);
}

#[test]
fn the_transfer_code_is_built_byte_for_byte() {
    let v = vectors();
    let m = model();
    for c in v["built"].as_array().unwrap() {
        let a = c["args"].as_array().unwrap();
        let got = ask(&m, json!({ "epc": { "q": "build", "recipient": a[0], "iban": a[1], "purpose": a[2] } }));
        if c["threw"] == json!(true) {
            assert!(got.is_err(), "{c}: the web threw, the core answered {got:?}");
        } else {
            assert_eq!(got.unwrap(), c["ret"], "{c}");
        }
    }
}

#[test]
fn codes_are_read_as_the_web_read_them() {
    let v = vectors();
    let m = model();
    for c in v["parsed"].as_array().unwrap() {
        let got = ask(&m, json!({ "epc": { "q": "parse", "raw": c["raw"] } })).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(got, c["ret"], "{c}");
    }
}

#[test]
fn the_own_account_is_known_by_its_iban() {
    let v = vectors();
    let m = model();
    for c in v["own"].as_array().unwrap() {
        let a = c["args"].as_array().unwrap();
        let got = ask(&m, json!({ "epc": { "q": "ownIban", "iban": a[0], "donationIban": a[1] } }));
        if c["threw"] == json!(true) {
            assert!(got.is_err(), "{c}: the web threw, the core answered {got:?}");
        } else {
            assert_eq!(got.unwrap(), c["ret"], "{c}");
        }
    }
}

#[test]
fn euros_are_written_as_intl_wrote_them() {
    let v = vectors();
    let m = model();
    for c in v["euro"].as_array().unwrap() {
        let got = ask(&m, json!({ "prices": { "q": "formatEuro", "cents": c["number"] } })).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(got, c["ret"], "{c}");
    }
}

#[test]
fn per_month_and_discount_as_javascript_computed_them() {
    let v = vectors();
    let m = model();
    for c in v["plans"].as_array().unwrap() {
        let per = ask(&m, json!({ "prices": { "q": "perMonth", "months": c["months"], "cents": c["cents"] } })).unwrap();
        assert_eq!(per, c["perMonth"], "perMonth {c}");
        let off = ask(&m, json!({ "prices": { "q": "discount", "months": c["months"], "cents": c["cents"] } })).unwrap();
        assert_eq!(off, c["discount"], "discount {c}");
    }
}

#[test]
fn the_border_takes_only_its_own_shapes() {
    let m = model();
    for q in [
        json!({ "epc": { "q": "build", "recipient": "\"A\"", "iban": "\"DE02\"", "purpose": "\"B\"", "extra": 1 } }),
        json!({ "epc": { "q": "nope" } }),
        json!({ "epc": { "op": "parse" } }),
        json!({ "prices": { "q": "formatEuro", "cents": 100 } }),
        json!({ "prices": { "q": "formatEuro", "cents": "inf" } }),
        json!({ "prices": { "q": "formatEuro", "cents": "100", "x": "1" } }),
        json!({ "epc": { "q": "parse", "raw": "kein JSON" } }),
        json!({ "money": { "q": "parse" } }),
        json!({ "epc": { "q": "parse", "raw": null }, "prices": { "q": "formatEuro", "cents": "1" } }),
        json!("epc"),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q} was taken");
    }
    // The card has no actions: nothing is bought, charged or stored.
    let mut m = model();
    assert!(m.act(Card::Money, json!({ "prices": { "op": "buy" } })).is_err());
}
