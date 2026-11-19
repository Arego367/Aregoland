//! Card 6's small house rules (4459d, `core/src/cards/house/sync/small.rs`)
//! against the web app's vectors (house-small-rules.json; writer
//! `scripts/native-shared/vectors/house-small-rules.ts`, written before the
//! four files ran on the core). The rig plays the adapters' parts: the runs
//! going per house and sender, the stand-in timers firing in order, the
//! fetch of the standing, the stores the library reads, the founder-device
//! checks of the recheck — and every rule is asked of the core.

mod house_sync_rig;

use std::collections::{HashMap, HashSet, VecDeque};

use house_sync_rig::*;
use serde_json::{json, Map, Value};

const ME: &str = "AC-PCPC-1111-2222-3333-4444-0001";

fn q(r: &Rig, op: &str, args: Vec<(&str, Value)>) -> Value {
    let mut m = Map::new();
    for (k, v) in args {
        if !v.is_null() {
            m.insert(k.to_string(), Value::String(v.to_string()));
        }
    }
    match ask(r, &json!({}), op, m) {
        Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
        Ok(v) => v,
        Err(e) => panic!("{op}: {e}"),
    }
}

/// The same, answering a refusal as the TypeError the adapter rethrows.
fn q_or_throw(r: &Rig, op: &str, args: Vec<(&str, Value)>) -> Result<Value, Value> {
    let mut m = Map::new();
    for (k, v) in args {
        if !v.is_null() {
            m.insert(k.to_string(), Value::String(v.to_string()));
        }
    }
    match thrown(ask(r, &json!({}), op, m)) {
        Value::Object(o) if o.contains_key("throws") => Err(Value::Object(o)),
        Value::String(t) => Ok(serde_json::from_str(&t).unwrap()),
        v => Ok(v),
    }
}

fn arg(st: &Value, k: &str) -> Value {
    st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// The ladders of `space-list-show.ts`: the reads rung by rung (the last
/// repeats), the timers firing in the order they were set.
struct Ladder<'a> {
    r: &'a Rig,
    reads: Vec<Value>,
    n: usize,
    sent: Vec<Value>,
    pauses: Vec<Value>,
    queue: VecDeque<(String, Value, usize)>,
    running: HashSet<String>,
    gained: HashMap<String, Vec<Value>>,
}

impl<'a> Ladder<'a> {
    fn read(&mut self) -> Value {
        let v = self.reads[self.n.min(self.reads.len() - 1)].clone();
        self.n += 1;
        v
    }
    fn rung(&mut self, kind: &str, peer: Value, me: &Value, i: usize) -> Result<(), Value> {
        let sp = self.read();
        let key = peer.as_str().unwrap_or("").to_string();
        let a = if kind == "show" {
            q_or_throw(self.r, "listShowRung", vec![("space", sp), ("peer", peer.clone()), ("me", me.clone()), ("i", json!(i))])?
        } else {
            let ids = Value::Array(self.gained[&key].clone());
            q_or_throw(self.r, "listGainedRung", vec![("space", sp), ("peer", peer.clone()), ("me", me.clone()), ("ids", ids), ("i", json!(i))])?
        };
        if a["send"] != json!(true) {
            self.stop(kind, &key);
            return Ok(());
        }
        self.sent.push(peer.clone());
        if a["next"].is_null() {
            self.stop(kind, &key);
            return Ok(());
        }
        self.pauses.push(a["next"].clone());
        self.queue.push_back((kind.to_string(), peer, i + 1));
        Ok(())
    }
    fn stop(&mut self, kind: &str, key: &str) {
        if kind == "show" {
            self.running.remove(key);
        } else {
            self.gained.remove(key);
        }
    }
    fn fire(&mut self, me: &Value) -> Result<(), Value> {
        while let Some((kind, peer, i)) = self.queue.pop_front() {
            self.rung(&kind, peer, me, i)?;
        }
        Ok(())
    }
    fn show_to(&mut self, space: &Value, peer: &Value, me: &Value) -> Result<(), Value> {
        if !truthy(space) || !truthy(peer) || !truthy(me) || peer == me {
            return Ok(());
        }
        let key = peer.as_str().unwrap().to_string();
        if !self.running.insert(key) {
            return Ok(());
        }
        self.rung("show", peer.clone(), me, 0)
    }
    fn show_gained(&mut self, space: &Value, me: &Value, gained: &Value) -> Result<(), Value> {
        let ids = q(self.r, "gainedClean", vec![("gained", gained.clone())]);
        let ids = ids.as_array().unwrap().clone();
        if !truthy(space) || !truthy(me) || ids.is_empty() {
            return Ok(());
        }
        let start = self.read();
        let peers = q_or_throw(self.r, "gainedPeers", vec![("space", start), ("me", me.clone())])?;
        for peer in peers.as_array().unwrap().clone() {
            let key = peer.as_str().unwrap().to_string();
            if let Some(going) = self.gained.get_mut(&key) {
                for id in &ids {
                    if !going.contains(id) {
                        going.push(id.clone());
                    }
                }
                continue;
            }
            let mut mine: Vec<Value> = Vec::new();
            for id in &ids {
                if !mine.contains(id) {
                    mine.push(id.clone());
                }
            }
            self.gained.insert(key, mine);
            self.rung("gained", peer, me, 0)?;
        }
        Ok(())
    }
}

#[test]
fn house_small_rules_vectors() {
    let doc = vectors("house-small-rules.json");
    let mut n = 0;
    let mut last_sweep = 0.0;
    let mut notes: Vec<String> = Vec::new();
    let mut records: HashMap<String, Value> = HashMap::new();
    for sc in doc["scenarios"].as_array().unwrap() {
        let r = rig();
        for st in sc["steps"].as_array().unwrap() {
            let got: Result<Value, Value> = (|| match st["op"].as_str().unwrap() {
                "owed" => Ok(q(&r, "listOwedTo", vec![("space", arg(st, "space")), ("peer", arg(st, "peer"))])),
                "gainedIds" => Ok(q(&r, "gainedIdsOf", vec![("before", arg(st, "before")), ("after", arg(st, "fresh"))])),
                "retry" => Ok(q(&r, "listShowRetry", vec![])),
                "showTo" | "showGained" => {
                    let reads = arg(st, "reads").as_array().unwrap().clone();
                    let mut l = Ladder { r: &r, reads, n: 0, sent: Vec::new(), pauses: Vec::new(), queue: VecDeque::new(), running: HashSet::new(), gained: HashMap::new() };
                    let me = arg(st, "me");
                    if st["op"] == "showTo" {
                        l.show_to(&arg(st, "spaceId"), &arg(st, "peer"), &me)?;
                        if st.get("twice").is_some() {
                            l.show_to(&arg(st, "spaceId"), &arg(st, "peer"), &me)?;
                        }
                    } else {
                        l.show_gained(&arg(st, "spaceId"), &me, &arg(st, "gained"))?;
                        if st.get("twice").is_some() {
                            l.show_gained(&arg(st, "spaceId"), &me, &arg(st, "twice"))?;
                        }
                    }
                    l.fire(&me)?;
                    Ok(json!({ "sent": l.sent, "pauses": l.pauses }))
                }
                "standing" => {
                    let space = arg(st, "spaceId");
                    let token = truthy(&space) && arg(st, "token") == json!(true);
                    if q(&r, "standingAsk", vec![("spaceId", space), ("hasToken", json!(token))]) != json!(true) {
                        return Ok(json!({ "status": "unknown" }));
                    }
                    let status = arg(st, "status").as_f64().unwrap();
                    let readable = st.get("body").is_some();
                    Ok(q(&r, "standingOf", vec![("status", json!(status)), ("ok", json!((200.0..300.0).contains(&status))), ("readable", json!(readable)), ("body", arg(st, "body"))]))
                }
                "library" => {
                    for rec in arg(st, "records").as_array().unwrap() {
                        records.insert(rec["id"].as_str().unwrap().to_string(), rec.clone());
                    }
                    let held = arg(st, "held");
                    let mut rows = Vec::new();
                    for space in arg(st, "spaces").as_array().unwrap() {
                        for ent in held.as_array().unwrap().iter().filter(|e| e["space_id"] == space["id"]) {
                            let mut row = json!({ "spaceId": space["id"], "ent": ent, "record": records.get(ent["entry_id"].as_str().unwrap()).cloned().unwrap_or(Value::Null), "onDevice": false });
                            if let Some(name) = space.get("name") {
                                row["name"] = name.clone();
                            }
                            rows.push(row);
                        }
                    }
                    let count = rows.len();
                    let items = q_or_throw(&r, "libraryItems", vec![("rows", Value::Array(rows)), ("now", arg(st, "until"))])?;
                    Ok(json!({ "items": items, "count": count }))
                }
                "sweep" => {
                    let mut out = Vec::new();
                    for t in arg(st, "at").as_array().unwrap() {
                        let now = 1_800_000_000_000.0 + t.as_f64().unwrap();
                        let due = q(&r, "librarySweepDue", vec![("now", json!(now)), ("last", json!(last_sweep))]) == json!(true);
                        if due {
                            last_sweep = now;
                        }
                        out.push(json!(due));
                    }
                    Ok(Value::Array(out))
                }
                "recheck" => {
                    for id in arg(st, "notes").as_array().unwrap() {
                        let id = id.as_str().unwrap().to_string();
                        if !notes.contains(&id) {
                            notes.push(id);
                        }
                    }
                    let spaces: Vec<Value> = arg(st, "spaces").as_array().unwrap().iter().map(|s| {
                        let mut o = json!({ "name": s["id"], "founderId": "AL-FOUNDER", "members": [], "channels": [], "rooms": [] });
                        for (k, v) in s.as_object().unwrap() {
                            o[k] = v.clone();
                        }
                        if s["founderId"] == "ME" {
                            o["founderId"] = json!(ME);
                        }
                        o
                    }).collect();
                    let founder_of: Vec<Value> = arg(st, "founderOf").as_array().unwrap().clone();
                    let acting: Vec<Value> = arg(st, "acting").as_array().unwrap().clone();
                    let note_rows: Vec<Value> = notes.iter().map(|id| json!({ "spaceId": id })).collect();
                    let plan = q(&r, "anchorRecheckPlan", vec![("notes", Value::Array(note_rows)), ("spaces", Value::Array(spaces.clone()))]);
                    let mut calls = Vec::new();
                    for at in plan.as_array().unwrap() {
                        let at = at.as_f64().unwrap();
                        if at < 0.0 {
                            continue;
                        }
                        let space = &spaces[at as usize];
                        if !founder_of.contains(&space["id"]) || acting.contains(&space["id"]) {
                            continue;
                        }
                        let opts = q(&r, "anchorRecheckArgs", vec![("space", space.clone()), ("me", json!({ "deviceId": ME }))]);
                        calls.push(json!({ "spaceId": space["id"], "gruenderId": ME, "signs": true, "name": space["name"], "opts": opts }));
                    }
                    Ok(json!({ "asked": calls.len(), "calls": calls }))
                }
                other => panic!("no op {other}"),
            })();
            let got = match got {
                Ok(v) => Value::String(v.to_string()),
                Err(t) => t,
            };
            let want = match &st["ret"] {
                Value::String(t) => Value::String(serde_json::from_str::<Value>(t).unwrap().to_string()),
                v => v.clone(),
            };
            assert_eq!(got, want, "{} · step {}: {}", sc["name"], st["op"], st);
            n += 1;
        }
    }
    assert!(n >= 65, "only {n} steps");
}
