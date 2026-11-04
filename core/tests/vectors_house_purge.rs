//! Card 6's farewell plan and house purge against the web app's vectors
//! (house-purge.json, 4011g; writer `scripts/native-shared/vectors/house-purge.ts`,
//! written before the web ran it on the core). Each case runs its web function
//! the way the adapter does: the farewell plan as one question; a purge as the
//! house's state (given, else from the stored list), the re-creation guard,
//! the keys and prefixes the core names, their raw texts out of the case's
//! store, the plan, and its writes and drops laid onto a copy of that store;
//! the guard's release as one action. Every key the core decides on ends as
//! the web left it, byte for byte (the web's own further work — the house
//! list, the binding, the stores with their own clearing functions — is the
//! web's and not compared here).

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const GUARD: &str = "aregoland_deleted_spaces";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-purge.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

struct K {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: i64,
}

impl K {
    fn op(&mut self, op: &str, args: Map<String, Value>, write: bool) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            let mut q = args.clone();
            q.insert(if write { "op" } else { "q" }.into(), json!(op));
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let v = if write { self.m.act(Card::House, json!({ "roles": q }))? } else { self.m.query(Card::House, json!({ "roles": q }))? };
            if let Some(need) = v.get("need").filter(|_| v.is_object()) {
                for n in need.as_array().unwrap() {
                    let a = n["args"].as_array().unwrap();
                    let ans = match n["fn"].as_str().unwrap() {
                        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
                        f => panic!("unknown need {f}"),
                    };
                    answers.insert(n["key"].as_str().unwrap().to_string(), ans);
                }
                continue;
            }
            return Ok(v);
        }
    }
}

fn text(v: &Value) -> Value {
    json!(v.to_string())
}

#[test]
fn house_purge_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 23, "house-purge.json: {} cases", cases.len());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap() as i64;
        let seed: BTreeMap<String, String> = c["seed"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let after: BTreeMap<String, String> = c["after"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let store = Arc::new(MemoryStore::default());
        if let Some(g) = seed.get(GUARD) {
            store.put(&LocalKey::known(GUARD).unwrap(), g.as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let mut k = K { m, store, now };
        let args = c["args"].as_object().unwrap().clone();
        let guard_after = |k: &K| k.store.get(&LocalKey::known(GUARD).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
        match fun {
            "planSpaceFarewell" => {
                let out = k.op(fun, args, false).unwrap();
                assert_eq!(out, c["ret"], "{name}");
            }
            "allowSpaceAgain" => {
                k.op(fun, args, true).unwrap();
                assert_eq!(guard_after(&k), after.get(GUARD).cloned(), "{name}: guard");
            }
            "purgeSpaceData" | "purgeChannelData" => {
                let mut pots = seed.clone();
                let mut decided: Vec<String> = vec![GUARD.into()];
                let result = (|| -> Result<(), CoreError> {
                    let plan = if fun == "purgeChannelData" {
                        let ch = parsed(&args["channelId"]);
                        if ch.as_str().is_none_or(str::is_empty) {
                            return Ok(());
                        }
                        let mut a = Map::new();
                        a.insert("channelIds".into(), text(&json!([ch])));
                        let reads = k.op("purgeReads", Map::new(), false)?;
                        let reads: Value = serde_json::from_str(reads.as_str().unwrap()).unwrap();
                        let raws: Map<String, Value> = reads["keys"].as_array().unwrap().iter().map(|key| {
                            let key = key.as_str().unwrap();
                            decided.push(key.into());
                            (key.to_string(), pots.get(key).map_or(Value::Null, |t| json!(t)))
                        }).collect();
                        a.insert("raws".into(), text(&Value::Object(raws)));
                        k.op("purgeChannelPlan", a, false)?
                    } else {
                        let sid = parsed(&args["spaceId"]);
                        if sid.as_str().is_none_or(str::is_empty) {
                            return Ok(());
                        }
                        let opts = args.get("opts").map(parsed).unwrap_or(Value::Null);
                        let stored: Value = seed.get("aregoland_spaces").map(|t| serde_json::from_str(t).unwrap()).unwrap_or(json!([]));
                        let space = match opts.get("space") {
                            Some(s) if !s.is_null() => s.clone(),
                            _ => stored.as_array().unwrap().iter().find(|h| h["id"] == sid).cloned().unwrap_or(Value::Null),
                        };
                        if opts.get("keepDeletedMarker") != Some(&json!(false)) {
                            let mut a = Map::new();
                            a.insert("spaceId".into(), text(&sid));
                            k.op("markSpaceDeleted", a, true)?;
                        }
                        let mut a = Map::new();
                        a.insert("spaceId".into(), text(&sid));
                        let reads = k.op("purgeReads", a.clone(), false)?;
                        let reads: Value = serde_json::from_str(reads.as_str().unwrap()).unwrap();
                        let mut raws = Map::new();
                        for key in reads["keys"].as_array().unwrap() {
                            let key = key.as_str().unwrap();
                            decided.push(key.into());
                            raws.insert(key.into(), pots.get(key).map_or(Value::Null, |t| json!(t)));
                        }
                        let mut listed = Map::new();
                        for p in reads["prefixes"].as_array().unwrap() {
                            let p = p.as_str().unwrap();
                            let ks: Vec<String> = pots.keys().filter(|x| x.starts_with(p)).cloned().collect();
                            for x in &ks {
                                decided.push(x.clone());
                                raws.insert(x.clone(), json!(pots[x]));
                            }
                            listed.insert(p.into(), json!(ks));
                        }
                        a.insert("space".into(), text(&space));
                        a.insert("raws".into(), text(&Value::Object(raws)));
                        a.insert("listed".into(), text(&Value::Object(listed)));
                        k.op("purgePlan", a, false)?
                    };
                    let plan: Value = serde_json::from_str(plan.as_str().unwrap()).unwrap();
                    for act in plan["actions"].as_array().unwrap() {
                        let key = act["key"].as_str().unwrap().to_string();
                        decided.push(key.clone());
                        if act.get("drop").is_some() {
                            pots.remove(&key);
                        } else {
                            pots.insert(key, act["text"].as_str().unwrap().to_string());
                        }
                    }
                    if plan.get("throws").is_some() {
                        return Err(CoreError::Refused("people-type-error"));
                    }
                    Ok(())
                })();
                match result {
                    Ok(()) => assert_ne!(c["ret"], json!("throws TypeError"), "{name}: the web threw"),
                    Err(CoreError::Refused("people-type-error")) => assert_eq!(c["ret"], json!("throws TypeError"), "{name}"),
                    Err(e) => panic!("{name}: {e:?}"),
                }
                if let Some(g) = guard_after(&k) {
                    pots.insert(GUARD.into(), g);
                } else {
                    pots.remove(GUARD);
                }
                for key in decided {
                    assert_eq!(pots.get(&key), after.get(&key), "{name}: {key}");
                }
            }
            f => panic!("{name}: no replay for {f}"),
        }
    }
}
