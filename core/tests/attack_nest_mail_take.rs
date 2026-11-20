//! Attacks on card 10's Nest mail take (4459t, `core/src/cards/cloud/nest_mail_take.rs`):
//! an item of the wrong form, a body whose plan would overrun or fetch
//! without end, a body form that names another body, a Nest that answers no
//! mailbox asked again at once, a page loop that never ends, a mail key or
//! sealed row that do not fit, the own card dropped while its Nest is known.
//! Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestMailTake": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn an_item_of_the_wrong_form() {
    let good = json!({ "id": "i", "from": "f", "inner": "{}", "sig": "s", "jwk": { "kty": "EC", "crv": "P-256", "x": "x", "y": "y" } });
    assert_eq!(q(json!({ "q": "itemShape", "item": t(good.clone()) })), json!(true));
    for (k, v) in [("id", json!(1)), ("inner", json!({})), ("jwk", json!({ "kty": "RSA" })), ("jwk", json!(null))] {
        let mut i = good.clone();
        i[k] = v;
        assert_eq!(q(json!({ "q": "itemShape", "item": t(i) })), json!(false), "{k}");
    }
    assert_eq!(q(json!({ "q": "innerPacket", "inner": "{\"tag\":\"t\",\"payload\":5}" })), Value::Null);
}

#[test]
fn a_body_plan_stays_bounded() {
    let sha = "a".repeat(64);
    let plan = q(json!({ "q": "bodyPlan", "body": t(json!({ "size": 9 * 1024 * 1024, "sha": sha })) }));
    let w = plan["windows"].as_array().unwrap();
    assert_eq!(w.len(), 3);
    assert_eq!(w[2]["len"], json!(1024 * 1024));
    let sum: f64 = w.iter().map(|x| x["len"].as_f64().unwrap()).sum();
    assert_eq!(sum, 9.0 * 1024.0 * 1024.0);
    for body in [json!({ "size": 1e300, "sha": sha }), json!({ "size": -1, "sha": sha }), json!({ "size": 10, "sha": sha, "rest": { "key": "k", "size": 9 } })] {
        assert_eq!(q(json!({ "q": "bodyPlan", "body": t(body.clone()) })), Value::Null, "{body}");
    }
    let rest = q(json!({ "q": "bodyPlan", "body": t(json!({ "size": 10, "sha": sha, "rest": { "key": "k", "size": 30 } })) }));
    assert_eq!(rest["slot"], json!(format!("rest:{sha}")));
    assert_eq!(rest["total"], json!(30));
}

#[test]
fn only_the_named_body() {
    let form = json!({ "first": 1, "chunks": 1, "body": { "size": 10, "sha": "ab" } });
    assert_eq!(q(json!({ "q": "bodyForm", "form": t(form.clone()), "itemBody": t(json!({ "size": 10, "sha": "ab" })) })), json!(true));
    assert_eq!(q(json!({ "q": "bodyForm", "form": t(form.clone()), "itemBody": t(json!({ "size": 11, "sha": "ab" })) })), json!(false));
    assert_eq!(q(json!({ "q": "bodyForm", "form": t(form), "itemBody": "null" })), json!(false));
}

#[test]
fn no_mailbox_waits_and_pages_end() {
    assert_eq!(q(json!({ "q": "mailboxSkip", "asked": 0, "now": 3_599_999 })), json!(true));
    assert_eq!(q(json!({ "q": "mailboxSkip", "asked": 0, "now": 3_600_000 })), json!(false));
    assert_eq!(q(json!({ "q": "mailboxSkip", "now": 0 })), json!(false));
    assert_eq!(q(json!({ "q": "pageEnd", "more": "true", "count": 0 })), json!(true), "more promised but nothing came");
    assert_eq!(q(json!({ "q": "pageEnd", "more": "true", "count": 3 })), json!(false));
    assert_eq!(q(json!({ "q": "nextSince", "seq": "\"9\"", "since": 4 })), json!(4), "a seq that is no number moves nothing");
    assert_eq!(q(json!({ "q": "nextSince", "seq": "2", "since": 4 })), json!(4), "the cursor never goes back");
}

#[test]
fn keys_and_rows_must_fit() {
    let on = json!({ "jwk": { "x": "x", "y": "y" } });
    assert_eq!(q(json!({ "q": "keyOpened", "opened": t(json!({ "kind": "nest-mail-key", "d": "d", "x": "x", "y": "y" })), "onNest": t(on.clone()) })), json!(true));
    assert_eq!(q(json!({ "q": "keyOpened", "opened": t(json!({ "kind": "other", "d": "d", "x": "x", "y": "y" })), "onNest": t(on.clone()) })), json!(false));
    assert_eq!(q(json!({ "q": "keyOpened", "opened": t(json!({ "kind": "nest-mail-key", "d": "d", "x": "x", "y": "z" })), "onNest": t(on.clone()) })), json!(false));
    assert_eq!(q(json!({ "q": "keyHit", "hit": t(json!({ "x": "x", "y": "z" })), "onNest": t(on) })), json!(false));
    assert_eq!(q(json!({ "q": "rowItem", "item": t(json!({ "id": "other" })), "rowId": t(json!("row")) })), json!(false));
}

#[test]
fn the_card_stays_while_its_nest_is_known() {
    let card = json!({ "nestId": "AC-NEST-1" });
    assert_eq!(q(json!({ "q": "cardDrop", "card": t(card.clone()), "known": t(json!(["nest-1"])) })), json!(false));
    assert_eq!(q(json!({ "q": "cardDrop", "card": t(card.clone()), "known": t(json!([])) })), json!(true));
    assert_eq!(q(json!({ "q": "cardSign", "card": t(card), "known": t(json!(["nest-1"])) })), json!(false));
    assert_eq!(q(json!({ "q": "cardSign", "card": "null", "known": t(json!(["nest-1"])) })), json!(true));
}
