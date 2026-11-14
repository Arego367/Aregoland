//! Card 2's inbox of a child's appointment invitations (cover 4456, piece
//! 4456ae) against the web app's vectors (parent-inbox-calendar-invites.json;
//! writer `scripts/native-shared/vectors/parent-inbox-calendar-invites.ts`, written before
//! `parent-inbox.ts` asked the core): every step through the part
//! `parentInbox` as the adapter asks it — the drawn ids, the time and the
//! tier as handed in —, the same answers, TypeErrors and bytes in the inbox;
//! the five inboxes the sweep writes; the child's ask `false` exactly where the
//! web's was, every member in its payload, and the payload the one that landed
//! in the relay queue (read off its writes: the queue drops a wish that does
//! not lie on this device).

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

#[test]
fn the_calendar_invitations_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/parent-inbox-calendar-invites.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 70, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut m = AppModel::new(cx);
    let stores: [(&str, LocalKey); 6] = [
        ("inbox", keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX),
        ("creates", keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX),
        ("contacts", keys::AREGOLAND_PARENT_INBOX),
        ("spaces", keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX),
        ("groups", keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX),
        ("outbox", keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES),
    ];
    let (mut threw, mut asked) = (0, 0);
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("calendar invite step {i} {op} {}", step["label"]);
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
                    assert_eq!(nd["fn"], "rid", "{at}");
                    ans.insert(nd["key"].as_str().unwrap().into(), step.get("drawn").cloned().unwrap_or_else(|| panic!("{at}: the web drew no id")));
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
            "clock" | "account" => Ok(Value::Null),
            "load" => call(&mut m, false, json!({ "q": "calendarInvites" })).map(|o| text(&o)),
            "count" => call(&mut m, false, json!({ "q": "calendarInvites" })).map(|o| json!(text(&o).as_array().unwrap().len())),
            "add" => call(&mut m, true, json!({ "op": "calendarInviteAdd", "child": step["child"], "msg": step["msg"] })).map(|o| text(&o["entry"])),
            "mark" => call(&mut m, true, json!({ "op": "calendarInviteMark", "id": step["id"], "now": when })).map(|_| Value::Null),
            "markFirst" => {
                // The web found the card by child and appointment: its id from the web's answer.
                let id = step["ret"].clone();
                call(&mut m, true, json!({ "op": "calendarInviteMark", "id": id, "now": 1_794_600_000_000.0 })).map(|_| step["ret"].clone())
            }
            "remove" => call(&mut m, true, json!({ "op": "calendarInviteRemove", "id": step["id"] })).map(|_| Value::Null),
            "withdraw" => call(&mut m, true, json!({ "op": "calendarInviteWithdraw", "child": step["child"], "event": step["event"] })).map(|_| Value::Null),
            "sweep" => call(&mut m, true, json!({ "op": "sweep", "devices": step["devices"] })).map(|o| o["count"].clone()),
            "ask" | "withdrawal" => {
                let out = if op == "ask" {
                    call(&mut m, false, json!({ "q": "calendarInviteAsk", "inv": step["inv"] })).unwrap()
                } else {
                    call(&mut m, false, json!({ "q": "calendarInviteWithdrawal", "id": step["id"] })).unwrap()
                };
                if out.is_null() {
                    assert_eq!(step["ret"], json!(false), "{at}: nothing fits");
                } else {
                    let payload = text(&out);
                    let goes = call(&mut m, false, json!({ "q": "gate", "payload": payload.to_string(), "tier": step["tier"] })).unwrap() == json!(true);
                    if !goes {
                        assert_eq!(step["ret"], json!(false), "{at}: silent");
                    } else if step["ret"] == json!(true) {
                        assert!(step["queued"].as_array().unwrap().contains(&payload), "{at}: the payload {payload} not queued");
                        asked += 1;
                    }
                }
                Ok(step["ret"].clone())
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
    assert!(asked >= 5, "{threw} TypeErrors, {asked} payloads");
}
