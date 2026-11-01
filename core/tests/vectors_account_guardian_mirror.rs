//! The account card's guardian mirror part (3900s) against the web app's
//! vectors (account-guardian-mirror.json; writer
//! `scripts/native-shared/vectors/account-guardian-mirror.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `guardian-mirror.ts` and `guardian-calendar-scope.ts` call it — with the
//! child's ids, the keep list and the reward reading the web handed in —, the
//! same answers, the same bytes in both stores, the same items in both pots,
//! and every change the web announced to its own devices among the core's.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianMirror": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianMirror": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
}

/// `snapshotPots`: the items by id, the first place kept, the last value.
fn by_id(items: Vec<Value>, id: impl Fn(&Value) -> String) -> Vec<(String, Value)> {
    let mut out: Vec<(String, Value)> = Vec::new();
    for it in items {
        let k = id(&it);
        if k.is_empty() {
            continue;
        }
        match out.iter_mut().find(|(n, _)| *n == k) {
            Some(slot) => slot.1 = it,
            None => out.push((k, it)),
        }
    }
    out
}

fn setting_id(i: &Value) -> String {
    match (i["childId"].as_str(), i["key"].as_str()) {
        (Some(c), Some(k)) if !c.is_empty() && !k.is_empty() => format!("{c}|{k}"),
        _ => String::new(),
    }
}

fn spaces_id(i: &Value) -> String {
    i["childId"].as_str().unwrap_or_default().to_string()
}

fn texts(v: &Value) -> Vec<Value> {
    v.as_array().unwrap().iter().map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap()).collect()
}

#[test]
fn the_mirror_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-mirror.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let houses = &v["houses"];
    let levels = &v["levels"];
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (set_key, spc_key) = (&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, &keys::AREGOLAND_CHILD_VISIBLE_SPACES);
    let (mut taken, mut announced) = (0, 0);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("mirror step {i} {} {} {}", step["op"], step["label"], step["kind"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let child = step["child"].as_str().unwrap_or_default();
        let who = step["who"].as_array().unwrap().iter().find(|w| w["child"] == json!(child)).cloned().unwrap_or(json!({ "child": child, "aliases": [], "group": null }));
        let mut produced: Vec<(String, String)> = Vec::new();
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" | "clock" | "unlinkAll" | "state" => {
                r.set(set_key, &step["settings"]);
                r.set(spc_key, &step["spaces"]);
                step["ret"].clone()
            }
            "write" => {
                if child.is_empty() {
                    json!(false)
                } else {
                    let out = r.act(json!({ "op": "write", "who": who, "patch": step["patch"], "at": step["at"] }));
                    for it in out["items"].as_array().unwrap() {
                        produced.push(("child_guardian_setting".into(), setting_id(it)));
                    }
                    out["ok"].clone()
                }
            }
            "adopt" => {
                let mut a = json!({ "op": "adopt", "who": who, "key": step["key"], "at": step["at"] });
                if let Some(val) = step.get("value") {
                    a["value"] = val.clone();
                }
                if child.is_empty() || step["at"] == json!("") { json!(false) } else { r.act(a) }
            }
            op @ ("writeSpaces" | "adoptSpaces") => {
                let ok = !child.is_empty() && (step["ids"].is_null() || step["ids"].is_array());
                let out = if ok { r.act(json!({ "op": op, "who": who, "ids": step["ids"], "at": step["at"] })) } else { json!(false) };
                if op == "writeSpaces" && out == json!(true) {
                    produced.push(("child_visible_spaces".into(), child.into()));
                }
                out
            }
            "reported" => match step["payload"].as_str() {
                None => json!(false),
                Some(payload) => {
                    let mut a = json!({ "op": "reported", "who": who, "kind": step["kind"], "payload": payload, "at": step["at"], "levels": levels });
                    if let Some(rw) = step.get("reward") {
                        a["reward"] = rw.clone();
                    }
                    let out = r.act(a);
                    if out.is_null() {
                        json!(false)
                    } else {
                        taken += 1;
                        let item = &out["item"];
                        produced.push(if out["pot"] == json!("spaces") { ("child_visible_spaces".into(), spaces_id(item)) } else { ("child_guardian_setting".into(), setting_id(item)) });
                        json!(true)
                    }
                }
            },
            "keyFor" => r.ask(json!({ "q": "keyFor", "map": step["map"], "who": who })),
            "merge" => r.ask(json!({ "q": "merge", "own": step["own"], "offered": step["offered"], "held": step["held"], "next": step["next"] })),
            "drop" => {
                if step["count"].as_u64().unwrap() > 0 && step["rows"] == json!(0) {
                    Value::Null
                } else {
                    r.act(json!({ "op": "drop", "keep": step["keep"] }));
                    Value::Null
                }
            }
            "scope" => {
                let t = r.ask(json!({ "q": "scopeFilter", "list": step["list"], "spaces": houses, "guardians": step["guardians"] }));
                t.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
            }
            "hidden" => r.ask(json!({ "q": "hidden", "list": step["list"], "spaces": houses, "guardians": step["guardians"] })),
            "shared" => {
                let at_ = r.ask(json!({ "q": "shared", "spaces": houses, "children": step["children"] }));
                json!(at_.as_array().unwrap().iter().map(|n| houses[n.as_u64().unwrap() as usize]["id"].clone()).collect::<Vec<_>>())
            }
            "stored houses" => {
                // `loadScopeSpaces` (the web's): every entry with a text id; no guardian device known.
                let stored: Vec<Value> = houses.as_array().unwrap().iter().filter(|h| h["id"].is_string()).cloned().collect();
                let t = r.ask(json!({ "q": "scopeFilter", "list": ["H2"], "spaces": stored, "guardians": [] }));
                serde_json::from_str(t.as_str().unwrap()).unwrap()
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(r.get(set_key), step["settings"], "{at}: settings");
        assert_eq!(r.get(spc_key), step["spaces"], "{at}: spaces");
        // What the pots carry.
        let setting: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "settingState" })).as_str().unwrap()).unwrap();
        let spaces: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "spacesState", "who": step["whoAfter"] })).as_str().unwrap()).unwrap();
        let want_setting: Vec<Value> = texts(&step["pots"]["setting"]);
        let want_spaces: Vec<Value> = texts(&step["pots"]["spaces"]);
        assert_eq!(by_id(setting, setting_id).into_iter().map(|(_, v)| v).collect::<Vec<_>>(), want_setting, "{at}: setting pot");
        assert_eq!(by_id(spaces, spaces_id).into_iter().map(|(_, v)| v).collect::<Vec<_>>(), want_spaces, "{at}: spaces pot");
        // Every change the web announced came out of the core.
        for u in step["upserts"].as_array().unwrap() {
            let id = (u["pot"].as_str().unwrap().to_string(), u["id"].as_str().unwrap().to_string());
            assert!(produced.contains(&id), "{at}: announced {id:?} not among {produced:?}");
            announced += 1;
        }
    }
    assert!(taken >= 10 && announced >= 15, "taken {taken}, announced {announced}");
}
