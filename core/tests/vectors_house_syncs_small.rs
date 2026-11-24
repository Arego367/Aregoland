//! Card 6's small house sync rules (5202f, `core/src/cards/house/syncs_small.rs`)
//! against the web app's vectors (house-syncs-small.json; writer
//! `scripts/native-shared/vectors/house-syncs-small.ts`, written before the
//! four sync files ran them on the core). Replayed here: when the helper
//! relays, its login and subscription frames, which houses it subscribes and
//! drops, its backoff and reconnect; who gets a room-rights change or request
//! and when a change goes again; the removal answer's minute; which pending
//! purges run, which go and which stay.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S1: &str = "space-5202f-a";
const S2: &str = "space-5202f-b";
const S3: &str = "space-5202f-c";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

fn text(st: &Value, k: &str) -> Option<Value> {
    st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap())
}

fn house(id: &str, members: Value) -> Value {
    json!({ "id": id, "founderId": if id == S2 { "@X" } else { "@F" }, "members": members })
}

fn members_of(id: &str, gone: &BTreeSet<String>) -> Value {
    let all: Vec<Value> = if id == S2 {
        vec![json!({ "deviceId": "@X" }), json!({ "deviceId": "@B" }), json!({ "deviceId": "@B" })]
    } else {
        ["@F", "@A", "@B", "aregoland", ""].iter().map(|d| json!({ "deviceId": d })).collect()
    };
    json!(all.into_iter().filter(|m| !gone.contains(m["deviceId"].as_str().unwrap())).collect::<Vec<_>>())
}

#[test]
fn house_syncs_small_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-syncs-small.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = model();
    let timing = roles(&m, "helperTiming", json!({}));
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut config: BTreeMap<String, (bool, bool)> = BTreeMap::new();
        let mut cellular = false;
        let mut subscribed: Vec<String> = Vec::new();
        let mut delay: Option<f64> = None;
        let mut who = String::new();
        let mut fsk = json!(null);
        let mut name = true;
        let mut touch = false;
        let mut gone: BTreeSet<String> = BTreeSet::new();
        let mut round = 0.0;
        let mut answer = json!({ "ok": true });
        let mut last: BTreeMap<String, f64> = BTreeMap::new();
        let mut pending: Vec<String> = Vec::new();
        let mut closed: BTreeSet<String> = BTreeSet::new();
        let active = |config: &BTreeMap<String, (bool, bool)>, cellular: bool| -> Vec<String> {
            [S1, S2, S3].iter().filter(|s| {
                let (en, md) = config.get(**s).copied().unwrap_or((false, false));
                roles(&m, "helperShouldRelay", json!({ "config": { "enabled": en, "mobileData": md }, "cellular": cellular })) == json!(true)
            }).map(|s| s.to_string()).collect()
        };
        for st in sc["steps"].as_array().unwrap() {
            let rec: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            if let Some(a) = text(st, "answer") {
                answer = a;
            }
            let sent: Vec<Value> = rec["frames"].as_array().unwrap().iter().filter(|f| f[0] == "sent").map(|f| f[1].clone()).collect();
            for f in &sent {
                match f["type"].as_str().unwrap_or("") {
                    "auth" => {
                        let mut ident = json!({ "deviceId": "@F", "publicKeyJwk": "@F" });
                        if name {
                            ident["displayName"] = json!("F");
                        }
                        let want: Value = serde_json::from_str(roles(&m, "helperAuthMessage", json!({ "identity": ident, "fskLevel": fsk })).as_str().unwrap()).unwrap();
                        assert_eq!(&want, f, "{st}");
                    }
                    "helper_sub" => {
                        let want: Value = serde_json::from_str(roles(&m, "helperSubMessage", json!({ "spaceId": f["space_id"], "timestamp": f["timestamp"], "signature": "sig" })).as_str().unwrap()).unwrap();
                        assert_eq!(&want, f, "{st}");
                    }
                    "helper_unsub" => {
                        let want: Value = serde_json::from_str(roles(&m, "helperUnsubMessage", json!({ "spaceId": f["space_id"] })).as_str().unwrap()).unwrap();
                        assert_eq!(&want, f, "{st}");
                    }
                    _ => {}
                }
            }
            match st["op"].as_str().unwrap() {
                "as" => {
                    who = text(st, "who").and_then(|w| w.as_str().map(String::from)).unwrap_or_default();
                    fsk = text(st, "fsk").unwrap_or(json!(null));
                    name = text(st, "noName").is_none();
                    touch = text(st, "touch").is_some();
                }
                "helper" => {
                    let sp = text(st, "space").unwrap().as_str().unwrap().to_string();
                    let e = config.entry(sp).or_insert((false, false));
                    if let Some(v) = text(st, "enabled") {
                        e.0 = v == json!(true);
                    }
                    if let Some(v) = text(st, "mobileData") {
                        e.1 = v == json!(true);
                    }
                }
                "cellular" => cellular = text(st, "on") == Some(json!(true)),
                "active" => {
                    assert_eq!(json!(active(&config, cellular)), rec["ret"]["active"], "{st}");
                    n += 1;
                }
                "frame" | "reconcile" | "fire" | "close" | "open" | "start" | "stop" if sc["name"] != "room rights: who gets a change, and again when" => {
                    let msg = text(st, "msg").unwrap_or(json!(null));
                    if st["op"] == "reconcile" {
                        let d = roles(&m, "helperSubsDiff", json!({ "active": active(&config, cellular), "subscribed": subscribed }));
                        let subs: Vec<Value> = sent.iter().filter(|f| f["type"] == "helper_sub").map(|f| f["space_id"].clone()).collect();
                        let unsubs: Vec<Value> = sent.iter().filter(|f| f["type"] == "helper_unsub").map(|f| f["space_id"].clone()).collect();
                        assert_eq!((json!(subs), json!(unsubs)), (d["add"].clone(), d["remove"].clone()), "{st}");
                        n += 1;
                    }
                    for f in &sent {
                        let sp = f["space_id"].as_str().unwrap_or("").to_string();
                        match f["type"].as_str().unwrap_or("") {
                            "helper_sub" if !subscribed.contains(&sp) => subscribed.push(sp),
                            "helper_unsub" => subscribed.retain(|x| *x != sp),
                            _ => {}
                        }
                    }
                    match msg["type"].as_str() {
                        Some("helper_sub_error") => {
                            match msg["space_id"].as_str() {
                                Some(sp) => subscribed.retain(|x| x != sp),
                                None => subscribed.clear(),
                            }
                            let step = roles(&m, "helperRetry", json!({ "delay": delay.unwrap_or(timing["retryMinMs"].as_f64().unwrap()) }));
                            assert_eq!(rec["timers"], json!([["space-helper", step["wait"]]]), "{st}");
                            delay = step["next"].as_f64();
                            n += 1;
                        }
                        Some("helper_sub_ok") => delay = None,
                        _ => {}
                    }
                    if st["op"] == "close" {
                        assert_eq!(rec["timers"], json!([["space-helper", timing["reconnectMs"]]]), "{st}");
                        subscribed.clear();
                        delay = None;
                        n += 1;
                    }
                    if st["op"] == "stop" {
                        subscribed.clear();
                        delay = None;
                    }
                }
                "request" | "set" => {
                    let sp = text(st, "space").unwrap().as_str().unwrap().to_string();
                    let me = format!("@{who}");
                    let to = roles(&m, "roomRightsRecipients", json!({ "space": house(&sp, members_of(&sp, &gone)), "me": me }));
                    let targets: Vec<Value> = rec["sends"].as_array().unwrap().iter().map(|s| s[0].clone()).collect();
                    assert_eq!(json!(targets), to, "{st}");
                    if st["op"] == "set" {
                        round = 0.0;
                        let wait = roles(&m, "roomRightsRetry", json!({ "result": answer, "round": round }));
                        let want: Vec<Value> = if wait == Value::Null { vec![] } else { targets.iter().map(|_| json!(["space-room-rights-sync", wait])).collect() };
                        assert_eq!(rec["timers"], json!(want), "{st}");
                    }
                    n += 1;
                }
                "fire" => {
                    round += 1.0;
                    let still = roles(&m, "roomRightsRecipients", json!({ "space": house(S1, members_of(S1, &gone)), "me": "@F" }));
                    let targets: Vec<Value> = rec["sends"].as_array().unwrap().iter().map(|s| s[0].clone()).collect();
                    for t in &targets {
                        assert!(still.as_array().unwrap().contains(t), "{st}");
                    }
                    let wait = roles(&m, "roomRightsRetry", json!({ "result": answer, "round": round }));
                    let want: Vec<Value> = if wait == Value::Null { vec![] } else { targets.iter().map(|_| json!(["space-room-rights-sync", wait])).collect() };
                    assert_eq!(rec["timers"], json!(want), "{st}");
                    n += 1;
                }
                "leaves" => {
                    gone.insert(format!("@{}", text(st, "who").unwrap().as_str().unwrap()));
                }
                "answer" => {
                    let peer = text(st, "peer").unwrap().as_str().unwrap().to_string();
                    let sp = text(st, "space").unwrap().as_str().unwrap().to_string();
                    let now = st["now"].as_f64().unwrap();
                    // Only B holds a removal, in S1; an empty peer or house asks nothing.
                    let has = peer == "B" && sp == S1;
                    if has {
                        let key = format!("{peer}|{sp}");
                        let due = roles(&m, "removalAnswerDue", json!({ "prev": last.get(&key), "now": now })) == json!(true);
                        assert_eq!(due, !rec["sends"].as_array().unwrap().is_empty(), "{st}");
                        if due {
                            last.insert(key, now);
                        }
                    } else {
                        assert_eq!(rec["sends"], json!([]), "{st}");
                    }
                    n += 1;
                }
                "pending" => {
                    for sp in text(st, "spaces").unwrap().as_array().unwrap() {
                        let sp = sp.as_str().unwrap().to_string();
                        // Only a house with a recorded death can be pending (S1, S2 here).
                        if sp != S3 && !pending.contains(&sp) {
                            pending.push(sp);
                        }
                    }
                    assert_eq!(json!(pending), rec["pending"], "{st}");
                }
                "closedHere" => {
                    closed.insert(text(st, "space").unwrap().as_str().unwrap().to_string());
                }
                "purge" => {
                    let answers = text(st, "answers").unwrap();
                    let only = text(st, "only");
                    let interactive = text(st, "interactive").is_some();
                    let ran: BTreeMap<String, String> = rec["ret"].as_array().unwrap().iter().map(|e| (e[0].as_str().unwrap().to_string(), e[1].as_str().unwrap().to_string())).collect();
                    let mut after = Vec::new();
                    for sp in &pending {
                        let step = roles(&m, "deathPurgeStep", json!({ "step": {
                            "spaceId": sp, "onlySpaceId": only, "hasIdentity": !who.is_empty(), "interactive": interactive, "touch": touch,
                            "death": { "founder_id": "@F" }, "me": format!("@{who}"), "closedHere": closed.contains(sp),
                        } }));
                        match step.as_str().unwrap() {
                            "skip" => {
                                assert!(!ran.contains_key(sp), "{st}");
                                after.push(sp.clone());
                            }
                            "clear" => assert!(!ran.contains_key(sp), "{st}"),
                            _ => {
                                let outcome = ran.get(sp).cloned().unwrap_or_else(|| panic!("{st}: {sp} did not run"));
                                if touch {
                                    assert_eq!(outcome, "retry", "{st}");
                                } else {
                                    assert_eq!(json!(outcome), answers[sp], "{st}");
                                }
                                if roles(&m, "deathPurgeClears", json!({ "outcome": outcome })) != json!(true) {
                                    after.push(sp.clone());
                                }
                            }
                        }
                    }
                    pending = after;
                    assert_eq!(json!(pending), rec["pending"], "{st}");
                    n += 1;
                }
                _ => {}
            }
        }
    }
    assert_eq!(n, 50);
}
