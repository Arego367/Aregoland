//! Card 4's part `sync`, the state this device hands its siblings and the
//! Nest (4928e), against the web app's own run (`vectors/sync-state.json`,
//! writer `scripts/native-shared/vectors/sync-state.ts`): from the stand the
//! writer stored (history, notes, the pots' lists), every run replayed
//! through the JSON face as `sync-engine.ts` now drives it — the full state
//! (`fullPlan`), the delta and the Nest export (`deltaPlan`, the full export
//! through `fullPlan` with ids and origins), the reconnect offer
//! (`restoreOffer`) — must give the web's answer: the same entries in the
//! same order, the same change times, removals only with evidence, the same
//! travelling notes.

use std::cell::RefCell;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::{num_value, Jv};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::json::iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const DAY: i64 = 24 * 60 * 60 * 1000;
const T0: i64 = 1_792_584_000_000; // FIXED_NOW, 2026-10-21T12:00:00Z

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sync-state.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: RefCell<AppModel>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }
}

/// One registered pot as the platform holds it.
struct Pot {
    name: String,
    items: Vec<Value>,
}

impl Pot {
    /// `idOf`: the numeric-id pot hands its id as it is, the others `String(id ?? "")`.
    fn id_of(&self, item: &Value) -> Value {
        let id = item.get("id").cloned().unwrap_or(Value::Null);
        if self.name == "vxn" {
            return id;
        }
        match id {
            Value::Null => json!(""),
            Value::String(s) => json!(s),
            other => json!(other.to_string()),
        }
    }
    fn updated_of(item: &Value) -> String {
        item.get("updatedAt").and_then(Value::as_str).unwrap_or("").to_string()
    }
}

/// `coreId`: a truthy id as its text, else `null`.
fn core_id(id: &Value) -> Value {
    match id {
        Value::String(s) if !s.is_empty() => json!(s),
        Value::Number(n) if n.as_f64() != Some(0.0) => json!(n.to_string()),
        _ => Value::Null,
    }
}

/// The hidden identity's matcher (`identityMatcher`): any marker inside the text.
struct Home {
    markers: Vec<String>,
}

impl Home {
    fn text(&self, t: &str) -> bool {
        self.markers.iter().any(|m| t.contains(m.as_str()))
    }
    /// `home(pot, id, item)`: the id, or the item's JSON.
    fn of(&self, id: &Value, item: Option<&Value>) -> bool {
        // `match(String(id))` (4928an), then the item's JSON.
        let text = match id {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        self.text(&text) || item.is_some_and(|i| self.text(&Jv::from_value(i).text()))
    }
}

fn travelling(r: &Rig, pots: &[&str], home: Option<&Home>) -> Value {
    let bundle = r.ask(json!({ "q": "export", "pots": pots }));
    let Jv::Obj(all) = Jv::parse(bundle.as_str().unwrap()).unwrap() else { panic!() };
    let mut out = Map::new();
    for (pot, set) in all.iter() {
        let Jv::Obj(set) = set else { continue };
        let mut kept = Map::new();
        for (id, at) in set.iter() {
            if home.is_some_and(|h| h.text(id)) {
                continue;
            }
            kept.insert(id.to_string(), at.to_value());
        }
        if !kept.is_empty() {
            out.insert(pot.to_string(), Value::Object(kept));
        }
    }
    Value::Object(out)
}

#[test]
fn every_run_as_the_web_built_it() {
    let v = vectors();
    let setup = &v["setup"];
    let store = Arc::new(MemoryStore::new());
    for (key, field) in [(&keys::AREGOLAND_SYNC_HISTORY_V1, "history"), (&keys::AREGOLAND_SYNC_HISTORY_CONDENSED, "condensed"), (&keys::AREGOLAND_SYNC_TOMBSTONES, "tombstones")] {
        if let Some(t) = setup[field].as_str() {
            store.put(key, t.as_bytes()).unwrap();
        }
    }
    let now = Arc::new(AtomicI64::new(T0 + 100));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    let r = Rig { m: RefCell::new(m) };
    let lists: Vec<(String, Vec<Value>)> = serde_json::from_str(setup["lists"].as_str().unwrap()).unwrap();
    let held: Vec<String> = setup["held"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let marker = setup["marker"].as_str().unwrap().to_string();
    let seq_after = v["seqAfterSetup"].as_f64().unwrap();
    let mut runs = 0;
    for run in v["runs"].as_array().unwrap() {
        let a: Value = serde_json::from_str(run["args"].as_str().unwrap()).unwrap();
        let at = run["args"].as_str().unwrap().to_string();
        let hidden = a["mode"] == "hidden";
        let home = hidden.then(|| Home { markers: vec!["hid-identity-0001".into(), marker.clone()] });
        // 4928an: a numeric id is read as its text by the hidden matcher (it threw before).
        let pots: Vec<Pot> = lists.iter().map(|(name, items)| Pot { name: name.clone(), items: items.clone() }).collect();
        let carried: Vec<&Pot> = pots.iter().filter(|p| !held.contains(&p.name)).collect();
        let home_flags = |p: &Pot| -> Vec<bool> { p.items.iter().map(|i| home.as_ref().is_some_and(|h| h.of(&p.id_of(i), Some(i)))).collect() };
        let restore = match a.get("restore").and_then(Value::as_str) {
            Some("unticked") => Some(json!({ "unticked": ["calendar"], "untickedBeforeMs": T0 - 30 * DAY }).to_string()),
            Some("period") => Some(json!({ "minChangedAtMs": T0 - 10 * DAY }).to_string()),
            _ => None,
        };
        let full_state = |filter: Option<&str>, restore: Option<String>| -> Value {
            let list: Vec<&&Pot> = carried.iter().filter(|p| filter.is_none_or(|f| p.name.starts_with(f))).collect();
            let mut q = json!({ "q": "fullPlan", "needId": false, "origins": false, "pots": list.iter().map(|p| json!({ "pot": p.name, "ids": p.items.iter().map(|i| core_id(&p.id_of(i))).collect::<Vec<_>>(), "home": home_flags(p) })).collect::<Vec<_>>() });
            if let Some(t) = restore {
                q["restore"] = json!(t);
            }
            let plan = r.ask(q);
            let (mut state, mut changed) = (Map::new(), Map::new());
            for (k, p) in list.iter().enumerate() {
                let pick = &plan["pots"][k];
                let keep: Vec<Value> = pick["keep"].as_array().unwrap().iter().map(|i| p.items[i.as_u64().unwrap() as usize].clone()).collect();
                if !keep.is_empty() {
                    state.insert(p.name.clone(), Value::Array(keep));
                }
                let c = pick["changedAt"].as_array().unwrap();
                if !c.is_empty() {
                    let mut o = Map::new();
                    for pair in c {
                        o.insert(pair[0].as_str().unwrap().to_string(), pair[1].clone());
                    }
                    changed.insert(p.name.clone(), Value::Object(o));
                }
            }
            let names: Vec<&str> = list.iter().map(|p| p.name.as_str()).collect();
            json!({ "type": "sync_state", "full": true, "maxSeq": plan["maxSeq"], "pots": state, "changedAt": changed, "tombstones": travelling(&r, &names, home.as_ref()), "ts": iso(T0 + 100) })
        };
        let delta = |since: &Value| -> Value {
            let h = r.ask(json!({ "q": "historySince", "since": since }));
            if h["full"] == json!(true) {
                return json!({ "full": true });
            }
            let rows = h["rows"].as_array().unwrap();
            let mut potsin = Map::new();
            let mut row_home = vec![];
            for row in rows {
                let pot = row["pot"].as_str().unwrap();
                let p = carried.iter().find(|p| p.name == pot);
                row_home.push(p.is_some() && home.as_ref().is_some_and(|hm| hm.of(&row["id"], None)));
                if let Some(p) = p {
                    potsin.insert(pot.to_string(), json!({ "ids": p.items.iter().map(|i| { let id = p.id_of(i); if id.is_string() { id } else { Value::Null } }).collect::<Vec<_>>(), "home": home_flags(p) }));
                }
            }
            r.ask(json!({ "q": "deltaPlan", "since": since, "pots": potsin, "rowHome": row_home }))
        };
        let item_of = |pot: &str, i: &Value| -> Value { pots.iter().find(|p| p.name == pot).unwrap().items[i.as_u64().unwrap() as usize].clone() };
        let out = match a["op"].as_str().unwrap() {
            "full" => full_state(a.get("filter").and_then(Value::as_str), restore),
            "offer" => {
                let q: Vec<Value> = carried
                    .iter()
                    .map(|p| json!({ "pot": p.name, "sizes": p.items.iter().map(|i| Jv::from_value(i).text().encode_utf16().count()).collect::<Vec<_>>(), "ats": p.items.iter().map(Pot::updated_of).collect::<Vec<_>>() }))
                    .collect();
                let mut o = Map::new();
                for pair in r.ask(json!({ "q": "restoreOffer", "pots": q })).as_array().unwrap() {
                    o.insert(pair[0].as_str().unwrap().to_string(), pair[1].clone());
                }
                Value::Object(o)
            }
            "delta" => {
                let d = delta(&a["since"]);
                if d["full"] == json!(true) {
                    full_state(None, restore)
                } else {
                    let (mut state, mut changed, mut removes) = (Map::new(), Map::new(), Map::new());
                    for p in d["picks"].as_array().unwrap() {
                        let pot = p["pot"].as_str().unwrap();
                        if let Some(i) = p.get("item") {
                            state.entry(pot).or_insert_with(|| json!([])).as_array_mut().unwrap().push(item_of(pot, i));
                            changed.entry(pot).or_insert_with(|| json!({})).as_object_mut().unwrap().insert(p["id"].as_str().unwrap().to_string(), p["c"].clone());
                        } else {
                            removes.entry(pot).or_insert_with(|| json!([])).as_array_mut().unwrap().push(json!({ "id": p["id"], "at": p["at"] }));
                        }
                    }
                    let touched: Vec<&str> = d["touched"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
                    json!({ "type": "sync_state", "full": false, "maxSeq": d["seq"], "pots": state, "changedAt": changed, "removes": removes, "tombstones": travelling(&r, &touched, home.as_ref()), "ts": iso(T0 + 100) })
                }
            }
            "export" => {
                let d = delta(&a["since"]);
                let mut changes = vec![];
                let max_seq;
                if d["full"] == json!(true) {
                    let plan = r.ask(json!({ "q": "fullPlan", "needId": true, "origins": true, "pots": carried.iter().map(|p| json!({ "pot": p.name, "ids": p.items.iter().map(|i| core_id(&p.id_of(i))).collect::<Vec<_>>(), "home": home_flags(p) })).collect::<Vec<_>>() }));
                    max_seq = plan["maxSeq"].clone();
                    for (k, p) in carried.iter().enumerate() {
                        let pick = &plan["pots"][k];
                        for (n, i) in pick["keep"].as_array().unwrap().iter().enumerate() {
                            let item = p.items[i.as_u64().unwrap() as usize].clone();
                            let mut c = json!({ "pot": p.name, "id": p.id_of(&item), "op": "upsert", "updatedAt": Pot::updated_of(&item), "item": item });
                            if let Some(o) = pick["origins"].get(n).filter(|o| !o.is_null()) {
                                c["origin"] = o.clone();
                            }
                            changes.push(c);
                        }
                        if let Some(Value::Object(notes)) = travelling(&r, &[p.name.as_str()], home.as_ref()).get(&p.name) {
                            for (id, t) in notes {
                                changes.push(json!({ "pot": p.name, "id": id, "op": "remove", "updatedAt": iso(t.as_f64().unwrap() as i64), "deletedAt": t }));
                            }
                        }
                    }
                } else {
                    max_seq = d["seq"].clone();
                    for p in d["picks"].as_array().unwrap() {
                        let pot = p["pot"].as_str().unwrap();
                        if let Some(i) = p.get("item") {
                            let item = item_of(pot, i);
                            let mut c = json!({ "pot": pot, "id": p["id"], "op": "upsert", "updatedAt": Pot::updated_of(&item), "item": item });
                            if let Some(o) = p.get("o") {
                                c["origin"] = o.clone();
                            }
                            changes.push(c);
                        } else {
                            let t = p["at"].as_f64().unwrap();
                            changes.push(json!({ "pot": pot, "id": p["id"], "op": "remove", "updatedAt": iso(t as i64), "deletedAt": num_value(t) }));
                        }
                    }
                }
                json!({ "maxSeq": max_seq, "full": d["full"] == json!(true), "changes": changes })
            }
            other => panic!("unknown op {other}"),
        };
        assert_eq!(out, run["out"], "{at}");
        runs += 1;
    }
    assert!(runs >= 30);
    assert!(seq_after > 0.0);
}
