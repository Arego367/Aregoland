//! Card 0's part `delivery`, the circle queues in the delivery pot (4454ai),
//! against the web app's own run (`vectors/circle-pot.json`, writer
//! `scripts/native-shared/vectors/circle-pot.ts`): every step replayed through
//! the JSON face as `circle-pot.ts` now drives it — the `circle…` questions
//! for the mapping, the queue's own actions for the reads and writes, the
//! fresh slot ids the web drew handed in — must give the web's result and
//! leave the web's stored queue text, byte for byte.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-pot.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    serde_json::from_str(&ask_text(m, q)).unwrap()
}

/// The answer as the core wrote it — member order kept (serde's Value sorts it).
fn ask_text(m: &AppModel, q: Value) -> String {
    match m.query(Card::App, json!({ "delivery": q })).unwrap() {
        Value::String(s) => s,
        other => panic!("{other}"),
    }
}

/// An action's `ret` as JSON text, member order kept.
fn act_ret_text(m: &mut AppModel, a: Value) -> String {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => js::stringify(js::parse(&s).unwrap().field("ret").unwrap()),
        other => panic!("{other}"),
    }
}

fn list_texts(text: &str) -> Vec<String> {
    match js::parse(text).unwrap() {
        Json::Arr(a) => a.iter().map(js::stringify).collect(),
        _ => vec![],
    }
}

/// An action's answer: the queue's `{ret, …}` gives its `ret`.
fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => {
            let v: Value = serde_json::from_str(&s).unwrap();
            v.get("ret").cloned().unwrap_or(v)
        }
        other => panic!("{other}"),
    }
}

/// `targetOfRoom` for a pair room of this single-identity device: the peer.
fn target_of(me: &str, room: &str) -> Option<String> {
    let (a, b) = room.split_once(':')?;
    if a == me {
        Some(b.to_string())
    } else if b == me {
        Some(a.to_string())
    } else {
        None
    }
}

struct Driver<'a> {
    m: &'a mut AppModel,
    me: String,
    drawn: Vec<String>,
}

impl Driver<'_> {
    fn pot(&self, queue: &str) -> Value {
        ask(self.m, json!({ "q": "circlePot", "queue": queue }))
    }
    /// The items of a queue as texts (in the core's member order).
    fn load(&mut self, room: &str, queue: &str) -> Vec<String> {
        let Some(target) = target_of(&self.me, room) else { return vec![] };
        let pot = self.pot(queue);
        let orders = act_ret_text(self.m, json!({ "op": "qQueueOrders", "me": self.me, "target": target, "family": pot["family"], "queue": queue }));
        list_texts(&ask_text(self.m, json!({ "q": "circleItems", "orders": orders })))
    }
    fn write(&mut self, room: &str, queue: &str, kind: &Value, items: &[String], now: i64) -> Value {
        let Some(target) = target_of(&self.me, room) else { return json!(false) };
        let all = format!("[{}]", items.join(","));
        let marks = ask(self.m, json!({ "q": "circleMarks", "items": all }));
        let mut entries = vec![];
        let mut fresh = vec![];
        for (i, mk) in marks.as_array().unwrap().iter().enumerate() {
            if mk.get("skip").is_some() {
                continue;
            }
            entries.push(items[i].clone());
            fresh.push(if mk["mark"].is_null() { json!(self.drawn.remove(0)) } else { Value::Null });
        }
        let kinds: Vec<Value> = entries.iter().map(|_| kind.clone()).collect();
        let slots = ask_text(self.m, json!({ "q": "circleSlots", "queue": queue, "kinds": kinds, "items": format!("[{}]", entries.join(",")), "fresh": fresh }));
        let pot = self.pot(queue);
        act(self.m, json!({ "op": "qPlace", "me": self.me, "now": now, "target": target, "family": pot["family"], "queue": queue, "slots": slots, "shelfHolds": pot["shelfHolds"] }))
    }
}

#[test]
fn every_step_as_the_web_circle_pot_took_it() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let me = v["me"].as_str().unwrap().to_string();
    let mut loaded: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        let now = a["now"].as_i64().unwrap();
        let at = format!("step {i} ({op})");
        let mut d = Driver { m: &mut m, me: me.clone(), drawn: step["drawn"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect() };
        let label = |room: &str| if room.ends_with("0002") { "R1".to_string() } else if room.ends_with("0003") { "R2".to_string() } else { room.to_string() };
        // An item as text: a reference to an item read before, or the item as the args hold it.
        let resolve = |x: &Json, loaded: &std::collections::BTreeMap<String, Vec<String>>| -> String {
            match x.str() {
                Some(s) if s.starts_with("@load:") => {
                    let p: Vec<&str> = s.split(':').collect();
                    loaded[&format!("{}:{}", p[1], p[2])][p[3].parse::<usize>().unwrap()].clone()
                }
                _ => js::stringify(x),
            }
        };
        let aj = js::parse(step["args"].as_str().unwrap()).unwrap();
        let arr = |k: &str| match aj.field(k) {
            Some(Json::Arr(a)) => a.clone(),
            _ => vec![],
        };
        let room = a["room"].as_str().unwrap_or("").to_string();
        let result = match op {
            "write" => {
                let items: Vec<String> = arr("items").iter().map(|x| resolve(x, &loaded)).collect();
                d.write(&room, a["queue"].as_str().unwrap(), &a["kind"], &items, now)
            }
            "load" => {
                let items = d.load(&room, a["queue"].as_str().unwrap());
                loaded.insert(format!("{}:{}", label(&room), a["queue"].as_str().unwrap()), items.clone());
                serde_json::from_str(&format!("[{}]", items.join(","))).unwrap()
            }
            "rooms" => {
                let pot = d.pot(a["queue"].as_str().unwrap());
                let targets = act(d.m, json!({ "op": "qTargetsWithQueue", "me": me, "family": pot["family"], "queue": a["queue"] }));
                json!(targets.as_array().unwrap().iter().map(|t| format!("{me}:{}", t.as_str().unwrap())).collect::<Vec<_>>())
            }
            "may" => {
                let item = resolve(aj.field("item").unwrap(), &loaded);
                let mark = ask(d.m, json!({ "q": "circleMark", "item": item }));
                match (target_of(&me, &room), mark.as_str()) {
                    (Some(target), Some(mark)) => {
                        let pot = d.pot(a["queue"].as_str().unwrap());
                        let orders = list_texts(&act_ret_text(d.m, json!({ "op": "qQueueOrders", "me": me, "target": target, "family": pot["family"], "queue": a["queue"] })));
                        match orders.iter().find(|o| js::parse(o).unwrap().field("receipt").and_then(Json::str) == Some(mark)) {
                            None => json!(false),
                            Some(o) => {
                                let ok = act(d.m, json!({ "op": "qMayDeliver", "me": me, "order": o, "acknowledges": a["ack"], "senderIsMine": false })) == json!(true)
                                    && act(d.m, json!({ "op": "qBrakeTurn", "me": me, "now": now, "order": o })) == json!(true);
                                json!(ok)
                            }
                        }
                    }
                    _ => json!(false),
                }
            }
            "dropSpace" => {
                let space = a["space"].as_str().unwrap();
                if space.is_empty() {
                    json!(0)
                } else {
                    let orders = act_ret_text(d.m, json!({ "op": "qOfFamily", "me": me, "family": "house" }));
                    let leaving = ask(d.m, json!({ "q": "circleSpace", "orders": orders, "spaceId": space }));
                    let mut n = 0;
                    for pair in leaving.as_array().unwrap() {
                        n += act(d.m, json!({ "op": "qRemove", "me": me, "target": pair[0], "receipts": pair[1] })).as_array().unwrap().len();
                    }
                    json!(n)
                }
            }
            // The legacy move is the platform's storage walk: every pair room's old list
            // appended to what the queue holds, written through the same mapping.
            "legacy" => {
                let mut moved = 0;
                let Some(Json::Obj(seed)) = aj.field("seed") else { panic!("seed") };
                for (r, list) in seed {
                    if target_of(&me, r).is_none() {
                        continue;
                    }
                    let old: Vec<String> = match list {
                        Json::Arr(l) => l.iter().filter(|x| matches!(x, Json::Obj(_))).map(js::stringify).collect(),
                        _ => vec![],
                    };
                    let mut all = d.load(r, a["queue"].as_str().unwrap());
                    all.extend(old.clone());
                    if !old.is_empty() && d.write(r, a["queue"].as_str().unwrap(), &a["kind"], &all, now) != json!(true) {
                        continue;
                    }
                    moved += old.len();
                }
                json!(moved)
            }
            other => panic!("unknown op {other}"),
        };
        assert_eq!(result, step["result"], "{at}: result");
        act(&mut m, json!({ "op": "qFlush", "me": me }));
        let stored = store.get(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(json!(stored), step["stored"], "{at}: stored queue text");
    }
}
