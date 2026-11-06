//! Attacks on what the Wünsche screens show (4016e,
//! `core/src/cards/house/wishes_views.rs`). The views and lists are read from
//! records other members handed on: a member who reports one item fifty
//! times, points taken back or expired, a decision about another person or
//! from the neighbour house, a hidden wish that should not come up in the
//! search, a flood of wishes and ballots. None of it may make a count, a
//! point total or a queue say more than the records honestly hold, and it
//! must stay quick. The stores are the vector file's.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-4016-views";
const NOW: f64 = 1_792_584_000_000.0;
const L: &str = "l0000000000000000000eeee";

struct Fx {
    doc: Value,
    store: Arc<MemoryStore>,
    m: AppModel,
}

impl Fx {
    fn new() -> Fx {
        let p = format!("{}/../native/shared/generated/vectors/house-wish-views.json", env!("CARGO_MANIFEST_DIR"));
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, v) in doc["store"].as_object().unwrap() {
            store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) });
        Fx { doc, store, m }
    }

    fn put(&self, key: &str, v: Value) {
        self.store.put(&LocalKey::known(key).unwrap(), v.to_string().as_bytes()).unwrap();
    }

    fn list(&self, key: &str) -> Vec<Value> {
        serde_json::from_str(self.doc["store"][key].as_str().unwrap()).unwrap()
    }

    fn ask(&self, op: &str, args: Value) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            let out = self.m.query(Card::House, json!({ "roles": q })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                return serde_json::from_str(out.as_str().unwrap()).unwrap();
            };
            for n in need {
                let a = n["args"].as_array().unwrap();
                let arg = |i: usize| a[i].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()).unwrap_or(Value::Null);
                let v = match n["fn"].as_str().unwrap() {
                    "dateParse" => parse_iso(arg(0).as_str().unwrap_or("")).map(|ms| json!(ms as f64)).unwrap_or(Value::Null),
                    // ASCII texts only here: the web's rank is the code unit order.
                    "collate" => {
                        let texts: Vec<String> = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
                        let mut sorted = texts.clone();
                        sorted.sort();
                        Value::Array(texts.iter().map(|t| json!(sorted.iter().position(|x| x == t).unwrap())).collect())
                    }
                    "foldText" => json!(arg(0).as_str().unwrap_or("").to_lowercase()),
                    "searchWords" => json!(arg(0).as_str().unwrap_or("").to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() >= 3).collect::<Vec<_>>()),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }
}

#[test]
fn points_count_only_what_honestly_counts_now() {
    let f = Fx::new();
    let mut decisions = f.list("aregoland_space_wish_decisions");
    // Another house's decision, a decision about someone else, a forged huge one taken back.
    decisions.push(json!({ "spaceId": "space-other", "id": "decision:x", "updatedAt": "2026-10-20T12:00:00.000Z", "targetId": "x", "targetKind": "wish", "personId": L, "offence": "insult", "outcome": "violation", "points": 99, "decidedAt": "2026-10-20T12:00:00.000Z", "expiresAt": "2027-01-01T00:00:00.000Z", "revoked": false, "byId": "m" }));
    decisions.push(json!({ "spaceId": S, "id": "decision:y", "updatedAt": "2026-10-20T12:00:00.000Z", "targetId": "y", "targetKind": "wish", "personId": L, "offence": "insult", "outcome": "violation", "points": 50, "decidedAt": "2026-10-20T12:00:00.000Z", "expiresAt": "2027-01-01T00:00:00.000Z", "revoked": true, "byId": "m" }));
    decisions.push(json!({ "spaceId": S, "id": "decision:z", "updatedAt": "2026-10-20T12:00:00.000Z", "targetId": "z", "targetKind": "wish", "personId": L, "offence": "insult", "outcome": "hide-only", "points": 7, "decidedAt": "2026-10-20T12:00:00.000Z", "expiresAt": "2027-01-01T00:00:00.000Z", "revoked": false, "byId": "m" }));
    f.put("aregoland_space_wish_decisions", Value::Array(decisions));
    let p = f.ask("personWishPoints", json!({ "spaceId": S, "personId": L, "now": NOW }));
    assert_eq!(p["total"], 3, "{p}");
    // Read a day after the last expiry, nothing counts.
    let later = f.ask("personWishPoints", json!({ "spaceId": S, "personId": L, "now": NOW + 400.0 * 86_400_000.0 }));
    assert_eq!(later["total"], 0);
}

#[test]
fn one_reporter_counts_once_however_often_he_reports() {
    let f = Fx::new();
    let mut reports = f.list("aregoland_space_wish_reports");
    for i in 0..50 {
        reports.push(json!({ "spaceId": S, "id": format!("spam-{i}"), "updatedAt": "2026-10-20T12:00:00.000Z", "targetId": "w-bank", "targetKind": "wish", "offence": "spam", "reporterId": "a0000000000000000000aaaa", "createdAt": "2026-10-20T12:00:00.000Z" }));
    }
    f.put("aregoland_space_wish_reports", Value::Array(reports));
    let q = f.ask("wishReportQueue", json!({ "spaceId": S }));
    let bank = q.as_array().unwrap().iter().find(|g| g["targetId"] == "w-bank").unwrap();
    assert_eq!(bank["count"], 1, "{bank}");
}

#[test]
fn a_hidden_wish_never_comes_up_and_another_house_never_shows() {
    let f = Fx::new();
    let views = f.ask("buildWishViews", json!({ "spaceId": S, "meId": null }));
    assert!(!views.to_string().contains("w-other"), "the neighbour house's wish shows");
    let found = f.ask("similarWishes", json!({ "list": views, "typed": "bank kaputt", "limit": 10 }));
    let ids: Vec<String> = found.as_array().unwrap().iter().map(|i| views[i.as_u64().unwrap() as usize]["id"].as_str().unwrap().to_string()).collect();
    assert!(ids.contains(&"w-bank".to_string()) && !ids.contains(&"w-hidden".to_string()), "{ids:?}");
}

#[test]
fn a_flood_of_wishes_and_ballots_stays_quick() {
    let f = Fx::new();
    let t = Instant::now();
    let wishes: Vec<Value> = (0..1000).map(|i| json!({ "spaceId": S, "id": format!("w{i}"), "updatedAt": "2026-10-20T12:00:00.000Z", "text": format!("Wunsch {i}"), "category": "Idee", "authorId": "a", "createdAt": format!("2026-10-20T12:{:02}:{:02}.000Z", i / 60 % 60, i % 60) })).collect();
    let ballots: Vec<Value> = (0..500).map(|v| {
        let votes: Map<String, Value> = (0..200).map(|i| (format!("w{}", (v + i) % 1000), json!(if i % 2 == 0 { "ja" } else { "nein" }))).collect();
        json!({ "spaceId": S, "id": format!("ballot:v{v}"), "updatedAt": "2026-10-20T12:00:00.000Z", "voterId": format!("v{v}"), "votes": votes })
    }).collect();
    f.put("aregoland_space_wishes", Value::Array(wishes));
    f.put("aregoland_space_wish_ballots", Value::Array(ballots));
    let views = f.ask("buildWishViews", json!({ "spaceId": S, "meId": "v1" }));
    assert_eq!(views.as_array().unwrap().len(), 1000);
    let total: u64 = views.as_array().unwrap().iter().map(|v| v["counts"]["ja"].as_u64().unwrap() + v["counts"]["nein"].as_u64().unwrap()).sum();
    assert_eq!(total, 500 * 200, "every vote counted once");
    for sort in ["neu", "stimmen", "umstritten"] {
        let order = f.ask("sortWishes", json!({ "list": views, "sort": sort }));
        assert_eq!(order.as_array().unwrap().len(), 1000);
    }
    assert!(t.elapsed() < Duration::from_secs(120), "{:?}", t.elapsed());
}
