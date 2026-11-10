//! The account card's child calendar part (cover 4456, piece 4456c) against
//! the web app's vectors (child-calendar.json; writer
//! `scripts/native-shared/vectors/child-calendar.ts`, written before the web
//! ran them on the core): every step through card 2's JSON face as
//! `calendar-guardian-hold.ts` and `calendar-proposals.ts` call it — the
//! platform's `Date.parse` answered from the table the web wrote, the relay's
//! yes or no as the step recorded it (and the held list put back on a no),
//! who is self-determined as card 4 answered —, the same answers and the
//! same bytes in every store.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::json::iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn stores() -> [(&'static str, LocalKey); 4] {
    [
        ("held", keys::AREGOLAND_CALENDAR_INVITES_HELD),
        ("outbox", keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX),
        ("inbox", keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX),
        ("settings", keys::AREGOLAND_CHILD_SETTINGS),
    ]
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
        "aregoland_fsk" => keys::AREGOLAND_FSK,
        other => stores().into_iter().find(|(_, k)| k.name() == other).map(|(_, k)| k).unwrap_or_else(|| panic!("no key {other}")),
    }
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    parse: Map<String, Value>,
}

impl Rig {
    fn wrap(v: Value) -> Value {
        json!({ "childCalendar": v })
    }
    /// One call with the `{need}` loop the adapter runs (only `dateParse` is asked).
    fn run(&mut self, act: bool, mut v: Value) -> Result<Value, String> {
        let mut answers = Map::new();
        loop {
            v["answers"] = Value::Object(answers.clone());
            let out = if act { self.m.act(Card::Account, Rig::wrap(v.clone())) } else { self.m.query(Card::Account, Rig::wrap(v.clone())) };
            let out = out.map_err(|e| e.to_string())?;
            let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
            for n in need {
                assert_eq!(n["fn"], json!("dateParse"), "only Date.parse is asked");
                let text: String = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
                let ms = self.parse.get(&text).unwrap_or_else(|| panic!("the web never parsed {text}")).clone();
                answers.insert(n["key"].as_str().unwrap().to_string(), ms);
            }
        }
    }
    fn plain(&mut self, act: bool, v: Value) -> Result<Value, String> {
        let out = if act { self.m.act(Card::Account, Rig::wrap(v)) } else { self.m.query(Card::Account, Rig::wrap(v)) };
        out.map_err(|e| e.to_string())
    }
    /// `holdCalendarInviteForGuardian` as the adapter runs it.
    /// `facts` as the JSON text the web built (member order kept).
    fn hold(&mut self, facts: &str, name: &Value, now: i64, relay_ok: bool) -> Value {
        let f: Value = serde_json::from_str(facts).unwrap();
        let record = format!("{{\"invite\":{{\"eventId\":{},\"title\":{}}}}}", f["eventId"], f["title"]);
        self.hold_with(facts, name, &record, now, relay_ok)
    }
    fn hold_with(&mut self, facts: &str, name: &Value, record: &str, now: i64, relay_ok: bool) -> Value {
        let out = self
            .run(true, json!({ "op": "hold", "facts": facts, "name": name.to_string(), "record": record, "now": now }))
            .unwrap();
        match out["result"].as_str().unwrap() {
            "no" => json!(false),
            "same" => json!(true),
            "held" if relay_ok => json!(true),
            "held" => {
                self.plain(true, json!({ "op": "restore", "list": out["undo"] })).unwrap();
                json!(false)
            }
            other => panic!("hold answered {other}"),
        }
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

fn text(v: Value) -> Value {
    match v.as_str() {
        Some(t) => serde_json::from_str(t).unwrap(),
        None => v,
    }
}

/// The facts the writer built (`facts(eventId, {}, org)`), in its member order.
fn facts(id: &str, org: &str) -> String {
    format!("{{\"eventId\":{},\"title\":\"Schwimmen\",\"date\":\"2026-11-20\",\"startTime\":\"10:00\",\"duration\":\"1h\",\"address\":\"Bad\",\"organizerDeviceId\":{}}}", json!(id), json!(org))
}

#[test]
fn the_child_calendar_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/child-calendar.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 150, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store, parse: v["dateParse"].as_object().unwrap().clone() };
    for (i, step) in steps.iter().enumerate() {
        let at = format!("child calendar step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let label = step["label"].as_str().unwrap_or("");
        let s = |k: &str| step[k].as_str().unwrap().to_string();
        let res: Result<Value, String> = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set(&key(step["key"].as_str().unwrap()), &step["value"]);
                Ok(Value::Null)
            }
            "clock" => Ok(Value::Null),
            "digest" => r.plain(false, json!({ "q": "digest", "facts": step["facts"] })),
            "hold" if label == "12 from one inviter (10 kept)" => {
                let rec = "{}";
                Ok(Value::Array((0..12).map(|i| r.hold_with(&facts(&format!("s{i}"), "MANY"), &json!("Viel"), rec, t, true)).collect()))
            }
            "hold" if label == "30 in all" => {
                let rec = "{}";
                Ok(Value::Array((0..25).map(|i| r.hold_with(&facts(&format!("t{i}"), &format!("O{i}")), &json!("x"), rec, t, true)).collect()))
            }
            "hold" => {
                Ok(r.hold(step["facts"].as_str().unwrap(), &step["wire"], t, step.get("relayRefused").is_none()))
            }
            "held" => {
                let list = text(r.run(false, json!({ "q": "held", "now": t })).unwrap());
                let ids: Vec<Value> = list.as_array().unwrap().iter().map(|h| h["eventId"].clone()).collect();
                Ok(if step["ret"].is_number() { json!(ids.len()) } else { json!(ids) })
            }
            "heldOne" => {
                let one = text(r.run(false, json!({ "q": "heldOne", "event": s("event"), "now": t })).unwrap());
                Ok(if one.is_null() { Value::Null } else { one["digest"].clone() })
            }
            "release" => r.run(true, json!({ "op": "release", "event": s("event"), "now": t })),
            "outbox" => r.plain(false, json!({ "q": "outbox" })).map(text),
            "inbox" => r.plain(false, json!({ "q": "inbox" })).map(text),
            "addOutbox" => r.plain(true, json!({ "op": "addOutbox", "proposal": step["proposal"] })).map(text),
            "setStatus" => {
                let mut a = json!({ "op": "setStatus", "id": s("id"), "status": s("status"), "at": iso(t) });
                if let Some(nt) = step["note"].as_str() {
                    a["note"] = json!(nt);
                }
                r.plain(true, a).map(text)
            }
            "saveOutbox" => r.plain(true, json!({ "op": "saveOutbox", "items": step["items"] })),
            "addInbox" => r.plain(true, json!({ "op": "addInbox", "proposal": step["proposal"], "at": iso(t) })).map(text),
            "removeInbox" => r.plain(true, json!({ "op": "removeInbox", "id": s("id") })),
            "saveInbox" => r.plain(true, json!({ "op": "saveInbox", "items": step["items"] })),
            "visibleSpaces" => r.plain(false, json!({ "q": "visibleSpaces", "selfDetermined": step["selfDetermined"] })),
            "saveVisibleSpaces" => r.plain(true, json!({ "op": "saveVisibleSpaces", "ids": step["ids"] })).map(|_| Value::Null),
            "spaceFilter" => {
                let items = step["items"].as_array().unwrap();
                let ids: Vec<Value> = items.iter().map(|x| x.get("spaceId").cloned().unwrap_or(Value::Null)).collect();
                r.plain(false, json!({ "q": "spaceFilter", "spaceIds": ids, "filter": step["filter"] }))
                    .map(|keep| Value::Array(keep.as_array().unwrap().iter().map(|i| items[i.as_u64().unwrap() as usize].clone()).collect()))
            }
            other => panic!("{at}: unknown op {other}"),
        };
        match (&res, step["error"].as_str()) {
            (Err(e), Some(_)) => assert!(e.contains("TypeError"), "{at}: threw {e}"),
            (Err(e), None) => panic!("{at}: the core threw {e}, the web did not"),
            (Ok(_), Some(w)) => panic!("{at}: the web {w}, the core did not"),
            (Ok(ret), None) => assert_eq!(ret, &step["ret"], "{at}: answer"),
        }
        for (name, k) in stores() {
            assert_eq!(r.get(&k), step["stores"][name], "{at}: store {name}");
        }
    }
}
