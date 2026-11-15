//! Card 0's part `delivery`, whether a received packet is filed (4454bg),
//! against the web app's own run (`vectors/receipt-verdict.json`, writer
//! `scripts/native-shared/vectors/receipt-verdict.ts`): every yes the history
//! issued, every redemption (which verdict, which room the caller is asked
//! about), the vouched ids and the due rule through the JSON face must give
//! the web's answers.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/receipt-verdict.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn call(m: &mut AppModel, act: bool, q: Value) -> Value {
    let r = if act { m.act(Card::App, json!({ "delivery": q })) } else { m.query(Card::App, json!({ "delivery": q })) };
    match r {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?}"),
    }
}

/// The kind of a not-filed verdict, by the web's reason sentence.
fn kind_of(why: &str) -> &'static str {
    if why.starts_with("Dieses Ja des Chat-Verlaufs ist schon einmal") {
        "reused"
    } else if why.starts_with("Das Ja des Chat-Verlaufs ist für eine andere") {
        "misbound"
    } else if why.starts_with("Der Zweig sagt") {
        "unvouched"
    } else {
        panic!("unknown reason {why}")
    }
}

#[test]
fn every_yes_as_the_web_counted_it() {
    let v = vectors();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut tokens: BTreeMap<String, u64> = BTreeMap::new();
    let mut redeemed = 0;
    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        let (a, ret) = (&s["args"], &s["ret"]);
        let at = format!("step {i} {} {a}", s["do"]);
        match s["do"].as_str().unwrap() {
            "yes" if ret.get("threw").is_none() => {
                let t = call(&mut m, true, json!({ "op": "rvIssue", "room": a["room"], "id": a["id"] }));
                tokens.insert(a["name"].as_str().unwrap().to_string(), t.as_u64().unwrap());
            }
            "redeem" => {
                let name = a["name"].as_str().unwrap();
                if matches!(name, "not-yet" | "never") {
                    continue; // not a yes: the platform hands it back as it is
                }
                let token = tokens.get(name).copied();
                let r = call(&mut m, true, json!({ "op": "rvRedeem", "token": token, "expect": a["id"] }));
                let verdict = &ret["verdict"];
                let asked: Vec<Value> = if r["is"] == "room" { vec![r["room"].clone()] } else { vec![] };
                assert_eq!(Value::Array(asked.clone()), ret["asked"], "{at}");
                let filed = r["is"] == "room" && asked[0] == a["room"];
                if filed {
                    assert_eq!(verdict["filed"], "yes", "{at}");
                } else {
                    let want = kind_of(verdict["why"].as_str().unwrap());
                    let got = if r["is"] == "room" { "misbound" } else { r["is"].as_str().unwrap() };
                    assert_eq!(got, want, "{at}");
                }
                redeemed += 1;
            }
            "vouchedId" => {
                let got = match tokens.get(a["name"].as_str().unwrap()) {
                    Some(t) => call(&mut m, false, json!({ "q": "rvId", "token": t })),
                    None => Value::Null,
                };
                assert_eq!(&got, ret, "{at}");
            }
            "due" => {
                let filed = match a["name"].as_str().unwrap() { "yes" => "yes", "never" => "never", _ => "not-yet" };
                assert_eq!(&call(&mut m, false, json!({ "q": "rvDue", "filed": filed })), ret, "{at}");
            }
            // the issuer's claim, the promise's settling and a refused yes are the platform's
            _ => {}
        }
    }
    assert!(redeemed >= 7);
}
