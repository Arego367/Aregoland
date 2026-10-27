//! The account card's child-link code, against the web app's vectors
//! (account-child-link.json, 3906b; writer
//! `scripts/native-shared/vectors/account-child-link.ts`, written before the
//! web ran them on the core): every payload, every scanned or typed text,
//! every one-time part and every signed string goes through card 2's JSON
//! face exactly as the adapters in `identity.ts` and `child-link-pending.ts`
//! call it (texts as JSON text) and gives the same answer. The file holds lone
//! surrogates, so it is read with the core's own UTF-16 JSON reader.

use std::sync::Arc;

use aregoland_core::jsv::jv::{lossy, Jv};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Jv {
    let p = format!("{}/../native/shared/generated/vectors/account-child-link.json", env!("CARGO_MANIFEST_DIR"));
    Jv::parse(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "childLink": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

/// `JSON.stringify(v)` of a vector string.
fn text(v: &Jv) -> String {
    v.text()
}

fn list<'a>(doc: &'a Jv, k: &str) -> &'a Vec<Jv> {
    match doc.get(k) {
        Some(Jv::Arr(a)) => a,
        _ => panic!("no list {k}"),
    }
}

/// The adapter's `JSON.parse` of a text answer, as JSON text again (lone surrogates kept).
fn back(answer: &Value) -> String {
    Jv::parse(answer.as_str().unwrap()).unwrap().text()
}

#[test]
fn account_child_link_vectors() {
    let doc = vectors();
    let m = model();
    let decode = list(&doc, "decode");
    for d in decode {
        let scanned = d.get("scanned").unwrap();
        let got = ask(&m, json!({ "q": "read", "scanned": text(scanned) }));
        assert_eq!(Jv::from_value(&got).text(), d.get("ret").unwrap().text(), "read {}", lossy(scanned.as_str().unwrap()).chars().take(60).collect::<String>());
        assert!(matches!(d.get("error"), Some(Jv::Null)));
    }
    for t in list(&doc, "tickets") {
        let v = t.get("value").unwrap();
        // The adapter hands only a string on (anything else is no part).
        let value = if v.as_str().is_some() { v.to_value() } else { Value::Null };
        assert_eq!(Jv::from_value(&ask(&m, json!({ "q": "isTicket", "value": value }))), *t.get("ret").unwrap(), "isTicket {}", v.text());
    }
    for c in list(&doc, "create") {
        let got = ask(&m, json!({ "q": "payload", "deviceId": text(c.get("deviceId").unwrap()), "ticket": text(c.get("ticket").unwrap()) }));
        assert_eq!(back(&got), c.get("ret").unwrap().text());
    }
    for s in list(&doc, "signed") {
        let q = json!({
            "q": "signed",
            "childId": text(s.get("childId").unwrap()),
            "parentId": text(s.get("parentId").unwrap()),
            "timestamp": text(s.get("timestamp").unwrap()),
            "ticket": text(s.get("ticket").unwrap()),
        });
        assert_eq!(back(&ask(&m, q)), s.get("ret").unwrap().text());
    }
    for r in list(&doc, "roundTrip") {
        let got = ask(&m, json!({ "q": "read", "scanned": text(r.get("code").unwrap()) }));
        assert_eq!(Jv::from_value(&got).text(), r.get("ret").unwrap().text());
    }
    assert!(decode.len() > 50, "the vectors carry every form");
}
