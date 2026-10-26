//! What a backup collects and what a restore may write back, against the web
//! app's vectors (cloud-backup-collect.json, 3835ay card 10; writer
//! `scripts/native-shared/vectors/cloud-backup-collect.ts`, written before the
//! web ran them on the core): every source, the backed-up set, every collect,
//! every key's restore answer, every apply and every manifest give the same.
//! The store stays the web's — the replay plays it with the core's plans.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-backup-collect.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "backupSources": q })).unwrap()
}

/// The vector's stand-in store as ordered pairs (the web's `Map`).
fn pairs(v: &Value) -> Vec<(String, String)> {
    text(v).as_array().unwrap().iter().filter(|p| !p[1].is_null()).map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string())).collect()
}

/// `JSON.stringify` of a payload value as the web writes it.
fn written(v: &Value) -> String {
    v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string())
}

#[test]
fn every_source_collect_apply_and_manifest_as_the_web_did_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });

    for s in v["sources"].as_array().unwrap() {
        assert_eq!(text(&ask(&m, json!({ "q": "source", "category": s["category"] }))), text(&s["ret"]), "source {}", s["category"]);
    }
    assert_eq!(ask(&m, json!({ "q": "backedUp" })), text(&v["backedUp"]), "the backed-up set");

    let store = pairs(&v["store"]);
    let store_keys: Vec<&String> = store.iter().map(|(k, _)| k).collect();
    for c in v["collects"].as_array().unwrap() {
        let src = text(&ask(&m, json!({ "q": "source", "category": c["category"] })));
        if src.is_null() {
            assert!(c["ret"].is_null(), "collect {}", c["category"]);
            continue;
        }
        let prefixes = src.get("prefixes").cloned().unwrap_or(json!([]));
        let none = prefixes.as_array().unwrap().is_empty();
        let names = ask(&m, json!({ "q": "collectNames", "keys": src["keys"], "prefixes": prefixes, "storeKeys": if none { json!([]) } else { json!(store_keys) } }));
        let mut out = Map::new();
        for n in names.as_array().unwrap() {
            if let Some((_, val)) = store.iter().find(|(k, _)| k == n.as_str().unwrap()) {
                out.insert(n.as_str().unwrap().to_string(), json!(val));
            }
        }
        let got = if out.is_empty() { Value::Null } else { Value::Object(out) };
        assert_eq!(got, text(&c["ret"]), "collect {}", c["category"]);
    }

    for r in v["restorable"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "restorable", "key": r["key"] })), r["ret"], "restorable {}", r["key"]);
    }

    // The payload in the web's order (`Object.entries`; no key here is a number).
    let payload: Vec<(String, Value)> = {
        let t = v["payload"].as_str().unwrap();
        let mut de = serde_json::Deserializer::from_str(t);
        let order: indexmap_free::Ordered = serde::Deserialize::deserialize(&mut de).unwrap();
        order.0
    };
    for a in v["applies"].as_array().unwrap() {
        let refuse: Vec<&str> = a["refuse"].as_array().unwrap().iter().map(|r| r.as_str().unwrap()).collect();
        let mut st = store.clone();
        let (mut w, mut rej, mut drop, mut writes) = (vec![], vec![], vec![], vec![]);
        let keys: Vec<&String> = payload.iter().map(|(k, _)| k).collect();
        let plan = ask(&m, json!({ "q": "apply", "keys": keys, "allowAccountKeys": a["allow"] }));
        for ((k, val), what) in payload.iter().zip(plan.as_array().unwrap()) {
            match what.as_str().unwrap() {
                "skip" => continue,
                "drop" => { drop.push(k.clone()); continue; }
                "ifEmpty" if st.iter().any(|(sk, sv)| sk == k && !sv.is_empty()) => continue,
                _ => {}
            }
            writes.push(k.clone());
            if refuse.contains(&k.as_str()) {
                rej.push(k.clone());
                continue;
            }
            match st.iter_mut().find(|(sk, _)| sk == k) {
                Some(slot) => slot.1 = written(val),
                None => st.push((k.clone(), written(val))),
            }
            w.push(k.clone());
        }
        assert_eq!(json!({ "written": w, "rejected": rej, "dropped": drop }), text(&a["ret"]), "apply {}", a["name"]);
        assert_eq!(json!(writes), a["writes"], "apply writes {}", a["name"]);
        assert_eq!(json!(st.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>()), text(&a["after"]), "apply after {}", a["name"]);
    }

    for mf in v["manifests"].as_array().unwrap() {
        let r = ask(&m, json!({ "q": "manifest", "raw": mf["raw"], "device": "AC-FALLBACK" }));
        assert_eq!(text(&r["ok"]), text(&mf["ret"]), "manifest {}", mf["raw"]);
    }
}

/// Reads a JSON object keeping its members' order (serde_json's map sorts).
mod indexmap_free {
    use serde::de::{Deserialize, Deserializer, MapAccess, Visitor};
    use serde_json::Value;

    pub struct Ordered(pub Vec<(String, Value)>);

    impl<'de> Deserialize<'de> for Ordered {
        fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            struct V;
            impl<'de> Visitor<'de> for V {
                type Value = Ordered;
                fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                    f.write_str("an object")
                }
                fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Ordered, A::Error> {
                    let mut out = Vec::new();
                    while let Some((k, v)) = a.next_entry::<String, Value>()? {
                        out.push((k, v));
                    }
                    Ok(Ordered(out))
                }
            }
            d.deserialize_map(V)
        }
    }
}
