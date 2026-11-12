//! Card 2's parent inbox of contact requests (cover 4456, piece 4456i)
//! against the web app's vectors (parent-inbox-requests.json; writer
//! `scripts/native-shared/vectors/parent-inbox-requests.ts`, written before
//! `parent-inbox.ts` asked the core): every step through the part
//! `parentInbox` as the adapter asks it — the drawn ids, the time and which
//! children are mine as handed in, `Date.parse` from the step's table —, the
//! same answers, the same TypeErrors and the same bytes in the inbox, the
//! answered relay ids and the answers.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

fn answer(n: &Value, step: &Value, at: &str) -> Value {
    let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| serde_json::from_str(a.as_str().unwrap()).unwrap()).collect();
    match n["fn"].as_str().unwrap() {
        "dateParse" => step["dateParse"].get(args[0].as_str().unwrap()).cloned().unwrap_or_else(|| panic!("{at}: the web never parsed {}", args[0])),
        "rid" => step.get("drawn").cloned().unwrap_or_else(|| panic!("{at}: the web drew no id")),
        other => panic!("{at}: asked {other}"),
    }
}

#[test]
fn the_parent_inbox_of_contact_requests_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/parent-inbox-requests.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut m = AppModel::new(cx);
    let stores: [(&str, LocalKey); 4] = [
        ("inbox", keys::AREGOLAND_PARENT_INBOX),
        ("answered", keys::AREGOLAND_PARENT_INBOX_ANSWERED),
        ("answers", keys::AREGOLAND_PARENT_INBOX_ANSWERS),
        ("outbox", keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES),
    ];
    let mut threw = 0;
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("parent inbox step {i} {op} {}", step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let call = |m: &mut AppModel, act: bool, mut q: Value| -> Result<Value, String> {
            let mut ans = Map::new();
            loop {
                q["answers"] = Value::Object(ans.clone());
                let w = json!({ "parentInbox": q.clone() });
                let out = if act { m.act(Card::Account, w) } else { m.query(Card::Account, w) }.map_err(|e| e.to_string())?;
                let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
                for nd in need {
                    ans.insert(nd["key"].as_str().unwrap().into(), answer(nd, step, &at));
                }
            }
        };
        let when = if step["at"].is_number() { step["at"].clone() } else { json!(t) };
        let got: Result<Value, String> = match op {
            "raw" => {
                let name = step["key"].as_str().unwrap();
                let key = stores.iter().find(|(_, k)| k.name() == name).map(|(_, k)| k.clone()).unwrap_or_else(|| panic!("{at}: no key {name}"));
                match step["value"].as_str() {
                    Some(v) => store.put(&key, v.as_bytes()).unwrap(),
                    None => store.remove(&key).unwrap(),
                }
                Ok(Value::Null)
            }
            "clock" => Ok(Value::Null),
            "load" => call(&mut m, false, json!({ "q": "requests" })).map(|o| text(&o)),
            "count" => call(&mut m, false, json!({ "q": "requests" })).map(|o| json!(text(&o).as_array().unwrap().len())),
            "potState" => call(&mut m, false, json!({ "q": "answers" })).map(|o| text(&o)),
            "add" => call(&mut m, true, json!({ "op": "add", "req": step["req"] })).map(|o| text(&o["entry"])),
            "accept" | "reject" => call(&mut m, true, json!({ "op": "answer", "id": step["id"], "now": when, "accept": op == "accept" })).map(|o| text(&o["entry"])),
            "acceptFrom" | "rejectFrom" => {
                // The web found the card by its sender: its id from the web's answer.
                let id = step["ret"]["id"].clone();
                call(&mut m, true, json!({ "op": "answer", "id": id, "now": when, "accept": op == "acceptFrom" })).map(|o| text(&o["entry"]))
            }
            "answered" => call(&mut m, false, json!({ "q": "answered", "relayId": text(&step["relayId"]) })),
            "elsewhere" => call(&mut m, true, json!({ "op": "elsewhere", "answer": step["answer"] })).map(|o| o["dropped"].clone()),
            "pot" => {
                let a = text(&step["answer"]);
                let mine = step["mine"].as_array().unwrap().iter().any(|c| *c == a["childId"]);
                let fits = call(&mut m, false, json!({ "q": "answerFits", "raw": step["answer"] })).unwrap() == json!(true);
                if fits && mine {
                    call(&mut m, true, json!({ "op": "answerIn", "raw": step["answer"] })).map(|_| Value::Null)
                } else {
                    Ok(Value::Null)
                }
            }
            other => panic!("{at}: unknown op {other}"),
        };
        match (&step["error"], got) {
            (Value::Null, Ok(ret)) => assert_eq!(ret, step["ret"], "{at}: answer"),
            (Value::Null, Err(e)) => panic!("{at}: the core refused: {e}"),
            (e, Ok(ret)) => panic!("{at}: the web {e}, the core answered {ret}"),
            (e, Err(c)) => {
                assert_eq!(e, "threw TypeError", "{at}");
                assert!(c.contains("type-error"), "{at}: the core refused with {c}");
                threw += 1;
            }
        }
        for (name, k) in &stores {
            assert_eq!(store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap())), step["stores"][*name], "{at}: store {name}");
        }
    }
    assert!(threw >= 1, "the TypeError was not replayed");
}
