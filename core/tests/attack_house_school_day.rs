//! Attacks on card 11's part `school` (a house's school day, 4459c,
//! `core/src/cards/circle/school.rs`): a sync from one house reaching into
//! another's configs, an old sync wiping a child's own config, a forged
//! holiday shape, a day plan that leaks lessons on a holiday, a lone care
//! time posing as a block, a keep answer that does not fit, a huge sync.
//! Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const CONFIGS: &str = "aregoland_child_schedule_configs";
const HOLIDAYS: &str = "aregoland_school_holidays";
const LESSONS: &str = "aregoland_timetable_entries";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn put(&self, k: &str, v: &Value) {
        self.store.put(&LocalKey::known(k).unwrap(), v.to_string().as_bytes()).unwrap();
    }
    fn get(&self, k: &str) -> Value {
        let raw = self.store.get(&LocalKey::known(k).unwrap()).unwrap().unwrap();
        serde_json::from_slice(&raw).unwrap()
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "school": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "school": a }))
    }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

fn ids(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect()
}

/// A sync of house `s` cannot touch house `t`'s configs, nor carry a config
/// of another house in.
#[test]
fn a_sync_stays_in_its_house() {
    let mut r = rig();
    r.put(CONFIGS, &json!([{ "id": "t1", "spaceId": "t", "childId": "k" }, { "id": "s1", "spaceId": "s", "childId": "k" }]));
    let remote = json!([{ "id": "evil", "spaceId": "t", "childId": "k", "busArrival": "03:00" }, { "id": "s2", "spaceId": "s", "childId": "k" }]);
    r.act(json!({ "op": "replaceConfigs", "spaceId": t(&json!("s")), "remote": t(&remote) })).unwrap();
    assert_eq!(ids(&r.get(CONFIGS)), vec!["t1", "s2"]);
}

/// A child's own config (kept by the rule) survives an older sync and one
/// that does not carry it; only the same id at least as new replaces it.
#[test]
fn an_old_sync_never_wipes_a_kept_config() {
    let mut r = rig();
    let own = json!({ "id": "c1", "spaceId": "s", "childId": "k", "updatedAt": "2026-10-21T10:00:00.000Z", "busArrival": "07:30" });
    for (remote, want) in [
        (json!([]), "07:30"),
        (json!([{ "id": "c1", "spaceId": "s", "updatedAt": "2026-10-20T10:00:00.000Z", "busArrival": "05:00" }]), "07:30"),
        (json!([{ "id": "c1", "spaceId": "s", "busArrival": "05:00" }]), "07:30"),
        (json!([{ "id": "c1", "spaceId": "s", "updatedAt": "2026-10-22T10:00:00.000Z", "busArrival": "08:00" }]), "08:00"),
    ] {
        r.put(CONFIGS, &json!([own]));
        let places = r.ask(json!({ "q": "configsKeep", "spaceId": t(&json!("s")), "remote": t(&remote) })).unwrap();
        assert_eq!(places, json!([0]));
        r.act(json!({ "op": "replaceConfigs", "spaceId": t(&json!("s")), "remote": t(&remote), "keep": [true] })).unwrap();
        let all = r.get(CONFIGS);
        assert_eq!(all.as_array().unwrap().len(), 1, "{remote}: {all}");
        assert_eq!(all[0]["busArrival"], want, "{remote}");
    }
}

/// Keep answers that do not fit the places the core named are refused —
/// nothing is written.
#[test]
fn keep_answers_must_fit() {
    let mut r = rig();
    r.put(CONFIGS, &json!([{ "id": "c1", "spaceId": "s" }, { "id": "c2", "spaceId": "s" }]));
    for keep in [json!([]), json!([true]), json!([true, false, true])] {
        let e = r.act(json!({ "op": "replaceConfigs", "spaceId": t(&json!("s")), "remote": "[]", "keep": keep })).unwrap_err();
        assert!(matches!(e, CoreError::Format(_)), "{e}");
        assert_eq!(ids(&r.get(CONFIGS)), vec!["c1", "c2"]);
    }
}

/// A holiday covers its first and last day and nothing beyond; a holiday
/// whose dates are no texts matches no text date (a number never sits
/// between two texts by code unit).
#[test]
fn holidays_cover_exactly_their_days() {
    let r = rig();
    r.put(HOLIDAYS, &json!([{ "id": "h", "spaceId": "s", "startDate": "2026-11-02", "endDate": "2026-11-06" }, { "id": "o", "spaceId": "s", "startDate": { "x": 1 }, "endDate": null }]));
    for (d, hit) in [("2026-11-01", false), ("2026-11-02", true), ("2026-11-06", true), ("2026-11-07", false), ("2026-11-02T00", true), ("", false)] {
        let got = r.ask(json!({ "q": "holidayForDate", "spaceId": t(&json!("s")), "date": t(&json!(d)) })).unwrap();
        assert_eq!(!got.is_null(), hit, "{d}: {got}");
    }
    let got = r.ask(json!({ "q": "holidayForDate", "spaceId": t(&json!("t")), "date": t(&json!("2026-11-03")) })).unwrap();
    assert!(got.is_null(), "another house's holiday leaked");
}

/// On a holiday the day plan is empty even with lessons and care blocks;
/// on the weekend no lesson is read — a broken timetable does not throw.
#[test]
fn holiday_and_weekend_plan_nothing() {
    let r = rig();
    r.put(LESSONS, &json!([{ "id": "l", "spaceId": "s", "weekday": 1, "startTime": "08:00", "endTime": "08:45" }]));
    r.put(CONFIGS, &json!([{ "id": "c", "spaceId": "s", "childId": "k", "busArrival": "07:30" }]));
    r.put(HOLIDAYS, &json!([{ "id": "h", "spaceId": "s", "startDate": "2026-11-16", "endDate": "2026-11-16" }]));
    let plan = |date: &str, wd: Option<i64>| {
        let mut q = json!({ "q": "dayPlan", "childId": t(&json!("k")), "date": t(&json!(date)), "spaceId": t(&json!("s")) });
        if let Some(w) = wd {
            q["weekday"] = Value::String(w.to_string());
        }
        r.ask(q)
    };
    assert_eq!(plan("2026-11-16", Some(1)).unwrap(), json!("[]"));
    let monday = plan("2026-11-23", Some(1)).unwrap();
    assert!(monday.as_str().unwrap().contains("\"lesson\""), "{monday}");
    r.put(LESSONS, &json!({ "broken": true }));
    assert_eq!(plan("2026-11-21", None).unwrap(), json!("[{\"time\":\"07:30\",\"endTime\":\"07:30\",\"type\":\"bus\",\"label\":\"Bus Ankunft\"}]"));
    assert!(plan("2026-11-23", Some(1)).is_err());
}

/// A lone OGS or Hort time is no block; the bus counts with one time.
#[test]
fn a_lone_time_is_no_block() {
    let r = rig();
    for (c, want) in [
        (json!({ "ogsStart": "11:45" }), json!({ "ogs": false, "hort": false, "bus": false })),
        (json!({ "hortEnd": "17:00" }), json!({ "ogs": false, "hort": false, "bus": false })),
        (json!({ "busDeparture": "13:00" }), json!({ "ogs": false, "hort": false, "bus": true })),
    ] {
        let got = r.ask(json!({ "q": "summary", "config": t(&c) })).unwrap();
        assert_eq!(serde_json::from_str::<Value>(got.as_str().unwrap()).unwrap(), want, "{c}");
    }
}

/// A huge sync of 20,000 configs runs through (one pass with a map, no
/// per-config scan of the list).
#[test]
fn a_huge_sync_runs_through() {
    let mut r = rig();
    let local: Vec<Value> = (0..20_000).map(|i| json!({ "id": format!("c{i}"), "spaceId": "s", "updatedAt": "2026-10-21T10:00:00.000Z" })).collect();
    let remote: Vec<Value> = (0..20_000).map(|i| json!({ "id": format!("c{i}"), "spaceId": "s", "updatedAt": "2026-10-21T09:00:00.000Z", "n": i })).collect();
    r.put(CONFIGS, &Value::Array(local));
    let start = std::time::Instant::now();
    r.act(json!({ "op": "replaceConfigs", "spaceId": t(&json!("s")), "remote": t(&Value::Array(remote)), "keep": vec![true; 20_000] })).unwrap();
    assert!(start.elapsed().as_secs() < 20, "took {:?}", start.elapsed());
    let all = r.get(CONFIGS);
    assert_eq!(all.as_array().unwrap().len(), 20_000);
    assert!(all[0].get("n").is_none(), "an older sync replaced a kept config");
}
