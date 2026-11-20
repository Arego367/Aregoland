//! Card 10's Nest card, addresses and areas (4459g,
//! `core/src/cards/cloud/nest_card.rs`) against the web app's vectors
//! (nest-card.json; writer `scripts/native-shared/vectors/nest-card.ts`,
//! written before `nest-card.ts`, `nest-endpoints-sync.ts` and
//! `nest-types.ts` ran on the core). The areas, the device ids, the signed
//! strings and the cleaned address lists replay here exactly; the cards
//! (fresh keys, WebCrypto) are held byte for byte through the web adapter,
//! their rules asserted in `attack_nest_card.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The protocol the platform's `new URL` reads, for the addresses in the
/// file only (the adapter hands the platform's answer in): a scheme, and for
/// http(s) an authority after `//`.
fn protocol(url: &Value) -> Value {
    let Some(u) = url.as_str() else { return Value::Null };
    let Some(i) = u.find(':') else { return Value::Null };
    let scheme = &u[..i];
    if scheme.is_empty() || !scheme.chars().next().unwrap().is_ascii_alphabetic() || !scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)) {
        return Value::Null;
    }
    let s = scheme.to_ascii_lowercase();
    if (s == "http" || s == "https") && !u[i + 1..].starts_with("//") {
        return Value::Null;
    }
    json!(format!("{s}:"))
}

#[test]
fn nest_card_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-card.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| m.query(Card::Cloud, q).unwrap();
    let arg = |st: &Value, k: &str| -> Value { serde_json::from_str(st[k].as_str().unwrap()).unwrap() };
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap_or("null")).unwrap();
            let got = match st["op"].as_str().unwrap() {
                "area" => {
                    let mime = if st.get("absent").is_some() { Value::Null } else { arg(st, "mime") };
                    ask(json!({ "nestCard": { "q": "area", "mime": mime.as_str().unwrap_or("") } }))
                }
                "byteArea" => ask(json!({ "nestCard": { "q": "byteArea", "area": arg(st, "area") } })),
                "same" => ask(json!({ "nestCarry": { "q": "sameDevice", "a": st["a"], "b": st["b"] } })),
                "cardSigned" => ask(json!({ "nestCard": { "q": "cardSigned", "nestId": arg(st, "nestId"), "x": arg(st, "x"), "y": arg(st, "y"), "at": arg(st, "at") } })),
                "lineSigned" => ask(json!({ "nestCard": { "q": "lineSigned", "nestId": arg(st, "nestId"), "key": arg(st, "key"), "at": arg(st, "at") } })),
                "clean" => {
                    let value = arg(st, "value");
                    let protos: Vec<Value> = value.as_array().map(|a| a.iter().map(|e| protocol(&e["url"])).collect()).unwrap_or_default();
                    match ask(json!({ "nestCard": { "q": "clean", "value": st["value"], "protos": Value::Array(protos).to_string() } })) {
                        Value::String(t) => serde_json::from_str(&t).unwrap(),
                        v => v,
                    }
                }
                _ => continue,
            };
            assert_eq!(got, want, "{}: {st}", sc["name"]);
            n += 1;
        }
    }
    assert_eq!(n, 48);
}
