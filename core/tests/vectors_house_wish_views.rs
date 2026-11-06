//! The house's Wünsche, slice e, against the web app's vectors
//! (house-wish-views.json, 4016e; writer
//! `scripts/native-shared/vectors/house-wish-views.ts`, written before the web
//! ran them on the core). Every case replays the way the adapter runs it — a
//! sort, a filter, a page or the similar wishes answer positions, which are
//! mapped back onto the list the case handed in — and must answer the web's
//! answer byte for byte. `localeCompare` and the search's folding are
//! answered from what the web gave (`ranks`, `folds`, `words`).

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-views.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn answer(doc: &Value, n: &Value) -> Value {
    let a = n["args"].as_array().unwrap();
    match n["fn"].as_str().unwrap() {
        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap_or("")).map(|ms| json!(ms as f64)).unwrap_or(Value::Null),
        "collate" => {
            let texts: Vec<String> = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
            Value::Array(texts.iter().map(|t| doc["ranks"][t].clone()).collect())
        }
        "foldText" => doc["folds"][parsed(&a[0]).as_str().unwrap()].clone(),
        "searchWords" => doc["words"][parsed(&a[0]).as_str().unwrap()].clone(),
        f => panic!("unknown need {f}"),
    }
}

fn call(doc: &Value, m: &AppModel, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..100 {
        let mut q = args.clone();
        q.insert("clock".into(), json!("1792584000000"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        q.insert("q".into(), json!(op));
        let out = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
        for n in need {
            answers.insert(n["key"].as_str().unwrap().into(), answer(doc, n));
        }
    }
    panic!("{op}: still asking");
}

#[test]
fn house_wish_views_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 60, "house-wish-views.json: {} cases", cases.len());
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        for src in [&doc["store"], &c["store"]] {
            for (k, v) in src.as_object().into_iter().flatten() {
                store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
            }
        }
        let m = AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let mut args = c["args"].as_object().unwrap().clone();
        // The list the screen handed in, as the web holds it (its member order).
        let list = args.get("list").and_then(Value::as_str).map(|t| Jv::parse(t).unwrap());
        if fun == "wishPage" {
            let n = match &list {
                Some(Jv::Arr(l)) => l.len(),
                _ => 0,
            };
            args.remove("list");
            args.insert("length".into(), json!(n.to_string()));
        }
        let out = match call(&doc, &m, fun, &args) {
            Ok(v) => v,
            Err(CoreError::Refused("people-type-error")) => {
                assert_eq!(c["ret"], "throws TypeError", "{name}");
                continue;
            }
            Err(e) => panic!("{name}: {e:?}"),
        };
        let got = match fun {
            "sortWishes" | "filterWishes" | "similarWishes" => {
                let Some(Jv::Arr(items)) = &list else { panic!("{name}: no list") };
                let Some(Jv::Arr(pos)) = Jv::parse(out.as_str().unwrap()) else { panic!("{name}: no positions") };
                Jv::Arr(pos.iter().map(|p| match p {
                    Jv::Num(i) => items[*i as usize].clone(),
                    _ => panic!("{name}: position {}", p.text()),
                }).collect()).text()
            }
            "wishPage" => {
                let Some(Jv::Arr(items)) = &list else { panic!("{name}: no list") };
                let n: usize = out.as_str().unwrap().parse::<f64>().unwrap() as usize;
                Jv::Arr(items[..n].to_vec()).text()
            }
            _ => out.as_str().unwrap_or("null").to_string(),
        };
        assert_eq!(json!(got), c["ret"], "{name}: answer");
    }
}
