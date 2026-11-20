//! Card 4's part `sync`, the sync engine's change history (4928c), against
//! the web app's own run (`vectors/sync-history.json`, writer
//! `scripts/native-shared/vectors/sync-history.ts`): every step replayed
//! through the JSON face as `sync-engine.ts` now drives it — an own change
//! or deletion records its row, a sibling's applied entry records the
//! sender's name and change time, an applied removal its deletion time, a
//! sibling's whole answer raises its watermark; the full state asks the
//! change times of the pot's entries, the exports the rows since a
//! sequence — must answer what the web answered, arm the write timer when
//! the web did, and leave the web's three stored texts, byte for byte.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::crypto::{hex, sha256};
use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::{num_value, Jv};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::json::{iso, parse_iso};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const POT: &str = "hist";
const COLLIDE: [&str; 2] = ["c189db", "c57828"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sync-history.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: std::cell::RefCell<AppModel>,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::new());
        let now = Arc::new(AtomicI64::new(0));
        let n = now.clone();
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
        Rig { m: std::cell::RefCell::new(m), store, now }
    }

    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }

    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap()
    }

    fn text(&self, key: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    fn put(&self, key: &aregoland_core::doors::LocalKey, text: &str) {
        self.store.put(key, text.as_bytes()).unwrap();
    }
}

/// What the writer kept of a stored text: itself, or its length and SHA-256.
fn held(text: Option<String>) -> Value {
    match text {
        None => Value::Null,
        Some(t) if t.encode_utf16().count() <= 3000 => json!(t),
        Some(t) => json!({ "length": t.encode_utf16().count(), "sha256": hex(&sha256(&[t.as_bytes()])) }),
    }
}

/// The pot's stored list, as `registerJsonArrayPot` keeps it.
#[derive(Default)]
struct Pot {
    items: Vec<(String, String)>,
}

impl Pot {
    fn updated(&self, id: &str) -> Option<&str> {
        self.items.iter().find(|(i, _)| i == id).map(|(_, u)| u.as_str())
    }
}

/// `recordHistory` as the adapter calls it; the timer armed when the core says so.
fn record(r: &Rig, timer: &mut bool, id: &str, origin: &str, deleted: Option<f64>, changed: Option<&Value>) {
    let mut a = json!({ "op": "historyRecord", "pot": POT, "id": id, "origin": origin });
    if let Some(d) = deleted {
        a["deleted"] = json!(d);
    }
    if let Some(c) = changed {
        a["changed"] = c.clone();
    }
    if r.act(a)["arm"] == json!(true) {
        *timer = true;
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let v = vectors();
    let r = Rig::new();
    assert_eq!(v["pot"], json!(POT));
    // The device had its condensed store before the engine started.
    r.put(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED, v["condensedSeed"].as_str().unwrap());
    let mut pot = Pot::default();
    let mut timer = false;
    let mut own: Option<String> = None;
    let steps = v["steps"].as_array().unwrap();
    // The device's own name, as the web's rows carry it.
    for s in steps {
        if let Some(c) = s["result"]["changes"].as_array() {
            if let Some(o) = c.iter().find(|c| c["id"] == "a").and_then(|c| c["origin"].as_str()) {
                own = Some(o.to_string());
                break;
            }
        }
    }
    let own = own.expect("an own row in the exports");
    for (i, step) in steps.iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        let now = a["now"].as_f64().unwrap();
        r.now.store(now as i64, Ordering::SeqCst);
        let at = format!("step {i} ({op})");
        let mut result = Value::Null;
        match op {
            "full" => {
                let ids: Vec<&str> = pot.items.iter().map(|(i, _)| i.as_str()).collect();
                let ats = r.ask(json!({ "q": "changedAtMany", "pot": POT, "ids": ids }));
                let mut changed = Map::new();
                for (id, t) in ids.iter().zip(ats.as_array().unwrap()) {
                    changed.insert(id.to_string(), t.clone());
                }
                let seq = r.ask(json!({ "q": "historySince", "since": null }))["seq"].clone();
                result = json!({ "maxSeq": seq, "changedAt": changed });
            }
            "upsert" => {
                let id = a["id"].as_str().unwrap().to_string();
                pot.items.retain(|(i, _)| *i != id);
                pot.items.push((id.clone(), iso(now as i64)));
                r.act(json!({ "op": "clear", "pot": POT, "id": id }));
                record(&r, &mut timer, &id, &own, None, None);
            }
            "remove" => {
                let id = a["id"].as_str().unwrap().to_string();
                pot.items.retain(|(i, _)| *i != id);
                r.act(json!({ "op": "mark", "pot": POT, "id": id, "at": a["at"] }));
                record(&r, &mut timer, &id, &own, a["at"].as_f64(), None);
            }
            "export" => {
                let since = &a["since"];
                let h = r.ask(json!({ "q": "historySince", "since": since }));
                let mut changes = vec![];
                if h["full"] == json!(true) {
                    let origins = r.ask(json!({ "q": "historyOrigins", "pot": POT }));
                    for (id, upd) in &pot.items {
                        let mut c = json!({ "pot": POT, "id": id, "op": "upsert", "updatedAt": upd });
                        if let Some(o) = origins.get(id) {
                            c["origin"] = o.clone();
                        }
                        changes.push(c);
                    }
                    let bundle = r.ask(json!({ "q": "export", "pots": [POT] }));
                    if let Some(Jv::Obj(notes)) = Jv::parse(bundle.as_str().unwrap()).unwrap().get(POT) {
                        for (id, t) in notes.iter() {
                            let Jv::Num(t) = t else { panic!("{at}: a note's time") };
                            changes.push(json!({ "pot": POT, "id": id, "op": "remove", "updatedAt": iso(*t as i64), "deletedAt": num_value(*t) }));
                        }
                    }
                } else {
                    for row in h["rows"].as_array().unwrap() {
                        if row["pot"] != json!(POT) {
                            continue;
                        }
                        let id = row["id"].as_str().unwrap();
                        if let Some(upd) = pot.updated(id) {
                            let mut c = json!({ "pot": POT, "id": id, "op": "upsert", "updatedAt": upd });
                            if let Some(o) = row.get("o") {
                                c["origin"] = o.clone();
                            }
                            changes.push(c);
                            continue;
                        }
                        let tomb = r.ask(json!({ "q": "tombstonedAt", "pot": POT, "id": id })).as_f64().unwrap_or(0.0);
                        let evidence = if tomb > 0.0 { Some(tomb) } else { row["d"].as_f64() };
                        if let Some(t) = evidence {
                            changes.push(json!({ "pot": POT, "id": id, "op": "remove", "updatedAt": iso(t as i64), "deletedAt": num_value(t) }));
                        }
                    }
                }
                result = json!({ "maxSeq": h["seq"], "full": h["full"], "changes": changes });
            }
            "tick" => {
                if timer {
                    timer = false;
                    r.act(json!({ "op": "historyFlush" }));
                }
            }
            "flush" => {
                timer = false;
                r.act(json!({ "op": "historyFlush" }));
            }
            "state" => {
                let from = a["from"].as_str().unwrap();
                let e = &a["event"];
                let sender = e["origin"].as_str().unwrap_or("");
                for item in e["pots"][POT].as_array().cloned().unwrap_or_default() {
                    let id = item["id"].as_str().unwrap();
                    let upd = item["updatedAt"].as_str().unwrap();
                    let ts = parse_iso(upd).unwrap() as f64;
                    if r.ask(json!({ "q": "resurrection", "pot": POT, "id": id, "ts": ts })) == json!(true) {
                        continue;
                    }
                    match pot.items.iter_mut().find(|(i, _)| i == id) {
                        Some((_, held)) if parse_iso(held).unwrap() >= ts as i64 => continue,
                        Some((_, held)) => *held = upd.to_string(),
                        None => pot.items.push((id.to_string(), upd.to_string())),
                    }
                    r.act(json!({ "op": "clear", "pot": POT, "id": id }));
                    let changed = e["changedAt"][POT].get(id);
                    record(&r, &mut timer, id, sender, None, changed);
                }
                for rm in e["removes"][POT].as_array().cloned().unwrap_or_default() {
                    let id = rm["id"].as_str().unwrap();
                    // `clampFutureMs(Number(e.at) || Date.now())`
                    let ms = rm["at"].as_f64().filter(|n| *n != 0.0).unwrap_or(now);
                    let at = r.ask(json!({ "q": "clampMs", "ms": ms })).as_f64().unwrap();
                    if pot.updated(id).is_some_and(|u| parse_iso(u).unwrap() as f64 > at) {
                        continue;
                    }
                    r.act(json!({ "op": "mark", "pot": POT, "id": id, "at": at }));
                    let before = pot.items.len();
                    pot.items.retain(|(i, _)| i != id);
                    if pot.items.len() == before {
                        continue;
                    }
                    record(&r, &mut timer, id, sender, Some(at), None);
                }
                if from != "cloud" && from != "nest" && e["maxSeq"].is_number() {
                    r.act(json!({ "op": "peerSeqRaise", "peer": from, "seq": e["maxSeq"] }));
                }
            }
            "peers" => r.put(&keys::AREGOLAND_SYNC_PEER_SEQ, a["text"].as_str().unwrap()),
            "restoreChoice" => {
                r.act(json!({ "op": "peerSeqDrop" }));
            }
            "wipe" => r.store.remove(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap(),
            "history" => r.put(&keys::AREGOLAND_SYNC_HISTORY_V1, a["text"].as_str().unwrap()),
            "seed" => {
                r.put(&keys::AREGOLAND_SYNC_HISTORY_V1, v["historySeed"].as_str().unwrap());
                let t0 = steps[0]["args"].as_str().map(|s| serde_json::from_str::<Value>(s).unwrap()["now"].as_i64().unwrap()).unwrap();
                let upd = iso(t0 - 40 * 24 * 3_600_000);
                pot.items = (0..3997).filter(|i| i % 7 != 0).map(|i| format!("s{i}")).chain(COLLIDE.iter().map(|s| s.to_string())).map(|id| (id, upd.clone())).collect();
            }
            other => panic!("unknown op {other}"),
        }
        assert_eq!(result, step["result"], "{at}: result");
        assert_eq!(json!(timer as u8), step["timer"], "{at}: the write timer");
        assert_eq!(held(r.text(&keys::AREGOLAND_SYNC_HISTORY_V1)), step["history"], "{at}: stored history");
        assert_eq!(held(r.text(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED)), step["condensed"], "{at}: stored condensed times");
        assert_eq!(json!(r.text(&keys::AREGOLAND_SYNC_PEER_SEQ)), step["peers"], "{at}: stored watermarks");
    }
    assert!(steps.len() > 40);
}

#[test]
fn a_new_manager_keeps_the_history() {
    let r = Rig::new();
    r.now.store(1_000_000, Ordering::SeqCst);
    r.act(json!({ "op": "historyRecord", "pot": POT, "id": "a", "origin": "Ich" }));
    r.act(json!({ "op": "forget" }));
    let h = r.ask(json!({ "q": "historySince", "since": 1_000_000 }));
    assert_eq!(h["rows"].as_array().unwrap().len(), 1, "{h}");
}
