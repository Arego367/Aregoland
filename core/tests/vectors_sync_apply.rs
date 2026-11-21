//! Card 4's part `sync`, taking a whole answer in (4928f), against the web
//! app's own run (`vectors/sync-apply.json`, writer
//! `scripts/native-shared/vectors/sync-apply.ts`): every step replayed through
//! the JSON face as `sync-engine.ts` now drives it — the reconnect choice
//! (card 4's part `restore`), the plan of an answer (`statePlan`), each entry
//! through `entryPlan`/`entryDone`, each removal through
//! `removalStart`/`removalDone` with the wire's time, the end (`stateEnd`:
//! the diagnostics line, the watermark, the end of the way back) and the offer
//! brake (`offerServe`) — must leave the web's pots, watermarks and phase,
//! tell the pots what the web told them and write the web's lines.

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::sync::json::parse_iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sync-apply.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A store that refuses the deletion notes while `notes_full` is set.
#[derive(Default)]
struct Notes {
    inner: MemoryStore,
    notes_full: AtomicBool,
    refused: AtomicU32,
}

impl Store for Notes {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.notes_full.load(Ordering::SeqCst) && key.name() == keys::AREGOLAND_SYNC_TOMBSTONES.name() {
            self.refused.fetch_add(1, Ordering::SeqCst);
            return Err(StoreError::Backend("full".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: RefCell<AppModel>,
}

impl Rig {
    fn ask(&self, part: &str, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ part: q })).unwrap()
    }
    fn act(&self, part: &str, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ part: a })).unwrap()
    }
}

fn ts(item: &Value) -> f64 {
    item.get("updatedAt").and_then(Value::as_str).and_then(parse_iso).map(|n| n as f64).unwrap_or(0.0)
}

fn id_of(item: &Value) -> String {
    match item.get("id") {
        Some(Value::String(s)) => s.clone(),
        None | Some(Value::Null) => String::new(),
        Some(v) => v.to_string(),
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let v = vectors();
    let store = Arc::new(Notes::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let r = Rig { m: RefCell::new(AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) })) };
    let order = ["cal_ap", "ap", "apd"];
    let mut lists: Map<String, Value> = order.iter().map(|p| (p.to_string(), json!([]))).collect();
    let steps = v["steps"].as_array().unwrap();
    for (i, step) in steps.iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        let t = a["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let at = format!("step {i} ({op})");
        let mut lines: Vec<String> = vec![];
        let mut told: Vec<Value> = vec![];
        let mut sent: Vec<String> = vec![];
        match op {
            "begin" => {
                r.act("restore", json!({ "op": "begin" }));
            }
            "choose" => {
                r.act("restore", json!({ "op": "save", "groups": a["groups"], "days": a["days"], "now": t }));
            }
            "widen" => {
                // The fetch's stamp is drawn by the web; the writer kept it.
                r.act("restore", json!({ "op": "widen", "groups": a["groups"], "days": a["days"], "now": t, "ask": step["fetchAsk"] }));
            }
            "notesFull" => store.notes_full.store(a["value"] == json!(true), Ordering::SeqCst),
            "state" => {
                let from = a["from"].as_str().unwrap();
                let mut e = a["event"].clone();
                if e["answers"] == json!("__ASK__") {
                    e["answers"] = steps[i - 1]["fetchAsk"].clone();
                }
                let before = store.refused.load(Ordering::SeqCst);
                if let Some(tombs) = e.get("tombstones") {
                    r.act("sync", json!({ "op": "merge", "incoming": tombs.to_string(), "allowed": null }));
                }
                let notes_refused = store.refused.load(Ordering::SeqCst) != before;
                let sender = e["origin"].as_str().unwrap_or("").to_string();
                let pots_in: Vec<(String, Vec<Value>)> = e["pots"].as_object().map(|o| o.iter().filter_map(|(k, v)| v.as_array().map(|a| (k.clone(), a.clone()))).collect()).unwrap_or_default();
                // serde sorts the members; the web walks `Object.entries` — the writer's events name pots in an order the replay must keep.
                let raw = step["args"].as_str().unwrap();
                let mut pots_in = pots_in;
                pots_in.sort_by_key(|(k, _)| raw.find(&format!("\"{k}\":[")).unwrap_or(usize::MAX));
                let plan_q: Vec<Value> = pots_in
                    .iter()
                    .map(|(pot, items)| {
                        let changed = e["changedAt"].get(pot).cloned().unwrap_or(json!({}));
                        if lists.contains_key(pot) {
                            json!({ "pot": pot, "known": true, "ids": items.iter().map(|it| { let id = id_of(it); if id.is_empty() { Value::Null } else { json!(id) } }).collect::<Vec<_>>(), "changedAt": changed })
                        } else {
                            json!({ "pot": pot, "known": false, "n": items.len(), "changedAt": changed })
                        }
                    })
                    .collect();
                let plan = r.ask("sync", json!({ "q": "statePlan", "from": from, "full": e["full"] == json!(true), "pots": plan_q }));
                let mut misses: Vec<Value> = vec![];
                let mut applied: Map<String, Value> = Map::new();
                let mut removed: Map<String, Value> = Map::new();
                for (k, (pot, items)) in pots_in.iter().enumerate() {
                    let p = &plan["pots"][k];
                    if !lists.contains_key(pot) {
                        if p["missed"] == json!(true) {
                            misses.push(json!([pot, "unbekannter Topf"]));
                        }
                        continue;
                    }
                    for (j, item) in items.iter().enumerate() {
                        let pi = &p["items"][j];
                        if pi["drop"] == json!(true) {
                            continue;
                        }
                        let id = id_of(item);
                        let plan_e = r.ask("sync", json!({ "q": "entryPlan", "pot": pot, "known": true, "id": if id.is_empty() { Value::Null } else { json!(id) }, "ts": ts(item) }));
                        let verdict = if plan_e["go"] == json!(true) {
                            let list = lists.get_mut(pot).unwrap().as_array_mut().unwrap();
                            let deferred = item.get("defer") == Some(&json!(true));
                            let ok = !deferred && {
                                list.retain(|x| id_of(x) != id);
                                list.push(item.clone());
                                true
                            };
                            let mut d = json!({ "op": "entryDone", "pot": pot, "id": id, "origin": sender, "accepted": true, "rejected": false, "applied": ok, "deferred": deferred });
                            if !pi["at"].is_null() {
                                d["changed"] = pi["at"].clone();
                            }
                            r.act("sync", d)
                        } else {
                            plan_e
                        };
                        match verdict["outcome"].as_str().unwrap() {
                            "applied" => applied.entry(pot.clone()).or_insert_with(|| json!([])).as_array_mut().unwrap().push(json!(id)),
                            "missed" => misses.push(json!([pot, verdict["why"]])),
                            _ => {}
                        }
                    }
                }
                if let Some(rm) = e["removes"].as_object() {
                    let mut rm: Vec<(&String, &Value)> = rm.iter().collect();
                    let raw = step["args"].as_str().unwrap();
                    rm.sort_by_key(|(k, _)| raw.find(&format!("\"{k}\":[")).unwrap_or(usize::MAX));
                    for (pot, list) in rm {
                        for en in list.as_array().unwrap() {
                            let Some(id) = en.get("id").and_then(Value::as_str) else { continue };
                            let known = lists.contains_key(pot.as_str());
                            let mut s = json!({ "op": "removalStart", "pot": pot, "known": known, "id": id });
                            if let Some(x) = en.get("at") {
                                s["rawAt"] = x.clone();
                            }
                            if let Some(local) = lists.get(pot.as_str()).and_then(|l| l.as_array().unwrap().iter().find(|x| id_of(x) == id)) {
                                s["localTs"] = json!(ts(local));
                            }
                            let start = r.act("sync", s);
                            let verdict = if start["go"] == json!(true) {
                                let list = lists.get_mut(pot.as_str()).unwrap().as_array_mut().unwrap();
                                let before = list.len();
                                list.retain(|x| id_of(x) != id);
                                let ok = list.len() != before;
                                r.act("sync", json!({ "op": "removalDone", "pot": pot, "id": id, "origin": sender, "at": start["at"], "rejected": false, "removed": ok }))
                            } else {
                                start
                            };
                            match verdict["outcome"].as_str().unwrap() {
                                "applied" => removed.entry(pot.clone()).or_insert_with(|| json!([])).as_array_mut().unwrap().push(json!(id)),
                                "missed" => misses.push(json!([pot, verdict["why"]])),
                                _ => {}
                            }
                        }
                    }
                }
                for pot in order {
                    let ap = applied.get(pot).cloned().unwrap_or(json!([]));
                    let rm = removed.get(pot).cloned().unwrap_or(json!([]));
                    if ap != json!([]) || rm != json!([]) {
                        told.push(json!({ "pot": pot, "applied": ap, "removed": rm }));
                    }
                }
                let mut end = json!({ "op": "stateEnd", "from": from, "full": e["full"] == json!(true), "notesRefused": notes_refused, "misses": misses });
                if let Some(x) = e.get("answers") {
                    end["answers"] = x.clone();
                }
                if let Some(x) = e.get("maxSeq") {
                    end["maxSeq"] = x.clone();
                }
                let d = r.act("sync", end);
                if let Some(ev) = d["ev"].as_str() {
                    lines.push(format!("{ev} | {}", d["detail"].as_str().unwrap_or("")));
                }
                if d["complete"] == json!(true) {
                    r.act("restore", json!({ "op": "complete" }));
                }
            }
            "offer" => {
                let from = a["from"].as_str().unwrap();
                if r.act("sync", json!({ "op": "offerServe", "from": from })) == json!(true) {
                    let filled = order.iter().filter(|p| !lists[**p].as_array().unwrap().is_empty()).count();
                    lines.push(format!("angebot → device | {filled} Töpfe"));
                    sent.push(format!("{from} restore_offer"));
                }
            }
            other => panic!("unknown op {other}"),
        }
        let want_lists: Value = serde_json::from_str(step["lists"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Object(lists.clone()), want_lists, "{at}: pots");
        let peers = store.get(&keys::AREGOLAND_SYNC_PEER_SEQ).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(json!(peers), step["peers"], "{at}: watermarks");
        assert_eq!(r.ask("restore", json!({ "q": "phase" })), step["phase"], "{at}: phase");
        assert_eq!(json!(told), step["told"], "{at}: told");
        assert_eq!(json!(lines), step["lines"], "{at}: lines");
        assert_eq!(json!(sent), step["sent"], "{at}: sent");
    }
}
