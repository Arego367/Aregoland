//! Card 4's 1:1 chat store, against the web app's vectors
//! (people-chat-list/-history/-marks/-time/-read/-mirror.json, 3882c; writer
//! `scripts/native-shared/vectors/people-c.ts`, written before the web ran
//! them on the core, in UTC): every step replays through the JSON face as the
//! web's adapters call it, gives the same answers and stores the same bytes.
//!
//! The rig plays the adapters' part: the clock label the core asks for (the
//! device's zone — UTC in the writer), the group and identity answers, the
//! storage state's notes after a save, the distributor's JSON-array pot that
//! files a read mark, and the mirror's room localisation (the rooms here are
//! already this device's).

mod people_rig;

use std::collections::HashMap;
use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::Jv;
use people_rig::*;
use serde_json::{json, Value};

fn nowv(r: &Rig) -> i64 {
    r.now.load(Ordering::SeqCst)
}

/// `clockStamp(ms)` in UTC: `HH:MM`.
fn utc_label(ms: &Value) -> String {
    match ms.as_f64() {
        Some(m) if m.is_finite() => {
            let mins = (m as i64).div_euclid(60_000);
            format!("{:02}:{:02}", mins.div_euclid(60).rem_euclid(24), mins.rem_euclid(60))
        }
        _ => "NaN:NaN".into(),
    }
}

impl Rig {
    /// An action that may ask for a clock label (`{need}`): asked, answered, done.
    fn with_label(&mut self, part: &str, a: Value) -> Result<Value, Value> {
        let r = thrown(self.m.act(aregoland_core::viewmodel::Card::People, json!({ part: a.clone() })))?;
        if let Some(need) = r.get("need") {
            let mut again = a;
            again["labelAt"] = need.clone();
            again["label"] = json!(utc_label(need));
            return thrown(self.m.act(aregoland_core::viewmodel::Card::People, json!({ part: again })));
        }
        Ok(r)
    }
    fn try_act(&mut self, part: &str, a: Value) -> Result<Value, Value> {
        thrown(self.m.act(aregoland_core::viewmodel::Card::People, json!({ part: a })))
    }
    fn people_act(&mut self, part: &str, a: Value) -> Value {
        self.m.act(aregoland_core::viewmodel::Card::People, json!({ part: a })).unwrap()
    }
    fn people_ask(&self, part: &str, q: Value) -> Value {
        self.m.query(aregoland_core::viewmodel::Card::People, json!({ part: q })).unwrap()
    }
}

fn rec(v: Value) -> Value {
    match v {
        Value::Null => Value::Null,
        Value::String(t) => Value::String(t),
        other => Value::String(other.to_string()),
    }
}

/// The identity half of a mirrored row as the step recorded it.
fn row_in(a: &mut Value, inn: &Value) {
    if let Some(v) = inn.get("identity") {
        a["identity"] = v.clone();
    }
}

#[test]
fn chat_list_replay() {
    let doc = vectors("chat-list");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("chat-list", &name, i, st);
                continue;
            }
            let inn = &st["in"];
            let now = nowv(&r);
            let got = match st["op"].as_str().unwrap() {
                "load" => rec(r.people_ask("chats", json!({ "q": "list" }))),
                "save" => match r.try_act("chats", json!({ "op": "save", "chat": st["chat"], "moved": inn["moved"], "removed": inn["removed"], "tag": inn["tag"] })) {
                    Ok(v) => rec(v["stored"].clone()),
                    Err(t) => t,
                },
                "update" => {
                    let mut a = json!({ "op": "update", "id": st["id"], "text": st["text"].to_string(), "me": inn["me"], "now": now });
                    if !st["at"].is_null() {
                        a["at"] = st["at"].clone();
                    }
                    r.with_label("chats", a).err().unwrap_or(Value::Null)
                }
                "mirrored" => {
                    let mut a = json!({ "op": "mirrored", "room": st["roomId"], "text": st["text"].to_string(), "me": inn["me"], "now": now });
                    row_in(&mut a, inn);
                    r.with_label("chats", a).err().unwrap_or(Value::Null)
                }
                "backfilled" => {
                    let mut a = json!({ "op": "backfilled", "room": st["roomId"], "text": st["text"].to_string(), "at": st["at"], "me": inn["me"] });
                    row_in(&mut a, inn);
                    r.with_label("chats", a).err().unwrap_or(Value::Null)
                }
                "unread" | "clear" | "remove" => r.try_act("chats", json!({ "op": st["op"], "id": st["id"] })).err().unwrap_or(Value::Null),
                "lower" => r.try_act("chats", json!({ "op": "lower", "id": st["id"], "count": st["count"] })).err().unwrap_or(Value::Null),
                "total" => match r.m.query(aregoland_core::viewmodel::Card::People, json!({ "chats": { "q": "total", "hidden": inn["hidden"] } })) {
                    Ok(v) => rec(v),
                    Err(_) => json!({ "throws": "TypeError" }),
                },
                "forget" => {
                    match r.try_act("chats", json!({ "op": "forget", "identity": st["identityId"] })) {
                        Ok(a) => {
                            assert_eq!(a["rooms"], st["rooms"], "chat-list {name} step {i}: rooms");
                            Value::Null
                        }
                        Err(t) => t,
                    }
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "chat-list {name} step {i} ({}): answer", st["op"]);
            r.check_after("chat-list", &name, i, st);
        }
    }
}

/// `chat-storage-state.ts` as the adapter drives it from a save's outcome.
#[derive(Default)]
struct StorageState(HashMap<String, &'static str>);

impl StorageState {
    fn note(&mut self, room: &str, outcome: &str) {
        match outcome {
            "written" => {
                self.0.remove(room);
            }
            "trimmed" => {
                if !self.0.contains_key(room) {
                    self.0.insert(room.into(), "trimmed");
                }
            }
            "unsaved" => {
                self.0.insert(room.into(), "unsaved");
            }
            _ => {}
        }
    }
}

#[test]
fn chat_history_replay() {
    let doc = vectors("chat-history");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        let mut state = StorageState::default();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if st["op"] == "quota" {
                *r.store.quota.lock().unwrap() = st["chars"].as_u64().map(|c| c as usize);
                if st["chars"].is_null() {
                    r.store.shelf.lock().unwrap().clear();
                }
                r.check_after("chat-history", &name, i, st);
                continue;
            }
            if r.common(st) {
                r.check_after("chat-history", &name, i, st);
                continue;
            }
            let room = st["roomId"].as_str().unwrap_or("").to_string();
            let mut mirrored: Vec<Value> = Vec::new();
            let take = |saved: &Value, state: &mut StorageState, mirrored: &mut Vec<Value>| {
                if saved.is_null() {
                    return;
                }
                state.note(&room, saved["outcome"].as_str().unwrap());
                for id in saved["mirror"].as_array().unwrap() {
                    mirrored.push(json!(format!("{room} {}", id.as_str().unwrap())));
                }
            };
            let got = match st["op"].as_str().unwrap() {
                "hLoad" => rec(r.people_ask("history", json!({ "q": "load", "room": room }))),
                "hSave" => {
                    let saved = r.people_act("history", json!({ "op": "save", "room": room, "messages": st["messages"], "mirror": st["mirror"] != json!(false) }));
                    take(&saved, &mut state, &mut mirrored);
                    let Some(Jv::Arr(held)) = Jv::parse(saved["held"].as_str().unwrap()) else { panic!() };
                    let Some(Jv::Arr(list)) = Jv::parse(st["messages"].as_str().unwrap()) else { panic!() };
                    let holds: Vec<Jv> = list.iter().filter_map(|m| m.get("id").cloned()).filter(|id| held.iter().any(|h| h == id)).collect();
                    let mut o = aregoland_core::js::JsObject::new();
                    o.set("outcome", Jv::Str(saved["outcome"].as_str().unwrap().encode_utf16().collect()));
                    o.set("holds", Jv::Arr(holds));
                    json!(Jv::Obj(o).text())
                }
                "hStatus" => {
                    let a = r.people_act("history", json!({ "op": "status", "room": room, "ids": st["ids"].to_string(), "status": st["status"] }));
                    take(&a["saved"], &mut state, &mut mirrored);
                    Value::Null
                }
                "hRooms" => rec(r.people_ask("history", json!({ "q": "rooms" }))),
                "hHas" => {
                    let has = r.people_ask("history", json!({ "q": "has", "room": room, "id": st["id"].to_string() }));
                    json!(if has == json!(true) { "\"yes\"" } else { "\"not-yet\"" })
                }
                "hClear" => {
                    r.people_act("history", json!({ "op": "clear", "room": room }));
                    Value::Null
                }
                "hState" => json!(state.0.get(&room).map_or("null".to_string(), |s| format!("\"{s}\""))),
                "storable" => rec(r.people_ask("history", json!({ "q": "storable", "room": room }))),
                "sGet" => rec(r.people_ask("chats", json!({ "q": "status", "id": st["id"] }))).as_str().map_or(json!("null"), |t| json!(t)),
                "sAll" => rec(r.people_ask("chats", json!({ "q": "statuses" }))),
                "sSet" => {
                    r.people_act("chats", json!({ "op": "setStatus", "id": st["id"], "status": st["status"] }));
                    Value::Null
                }
                "sDelete" => {
                    r.people_act("chats", json!({ "op": "deleteStatus", "id": st["id"] }));
                    Value::Null
                }
                "pcHas" => rec(r.people_ask("chats", json!({ "q": "hasClear", "room": room }))),
                "pcSave" => rec(r.people_act("chats", json!({ "op": "markClear", "room": room }))),
                "pcClear" => {
                    r.people_act("chats", json!({ "op": "unmarkClear", "room": room }));
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "chat-history {name} step {i} ({}): answer", st["op"]);
            assert_eq!(json!(mirrored), st["mirrored"], "chat-history {name} step {i}: mirrored");
            r.check_after("chat-history", &name, i, st);
        }
    }
}

#[test]
fn chat_marks_replay() {
    let doc = vectors("chat-marks");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("chat-marks", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "marked" => rec(r.people_ask("marks", json!({ "q": "marked", "room": st["roomId"] }))),
                "isMarked" => rec(r.people_ask("marks", json!({ "q": "isMarked", "room": st["roomId"], "id": st["id"] }))),
                "mark" => rec(r.people_act("marks", json!({ "op": "mark", "room": st["roomId"], "id": st["id"], "on": st["on"] }))["ok"].clone()),
                "muted" => rec(r.people_ask("marks", json!({ "q": "muted" }))),
                "isMuted" => rec(r.people_ask("marks", json!({ "q": "isMuted", "id": st["id"] }))),
                "mute" => {
                    r.people_act("marks", json!({ "op": "mute", "id": st["id"], "on": st["on"] }));
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "chat-marks {name} step {i} ({}): answer", st["op"]);
            r.check_after("chat-marks", &name, i, st);
        }
    }
}

#[test]
fn chat_time_replay() {
    let doc = vectors("chat-time");
    let r = rig();
    let t = r.people_ask("time", json!({ "q": "tables" }));
    assert_eq!((t["maxSentAgeMs"].clone(), t["burstWindowMs"].clone()), (doc["maxSentAgeMs"].clone(), doc["burstWindowMs"].clone()));
    for c in doc["read"].as_array().unwrap() {
        let raw = c["raw"].as_str().unwrap();
        let q = if raw == "undefined" { json!({ "q": "read" }) } else { json!({ "q": "read", "raw": raw }) };
        assert_eq!(r.people_ask("time", q), c["sentAt"], "read {c}");
    }
    for c in doc["clamp"].as_array().unwrap() {
        let floor = match c["floor"].as_str() { None => Value::Null, Some("NaN") => json!("NaN"), Some(f) => json!(f.parse::<f64>().unwrap()) };
        assert_eq!(r.people_ask("time", json!({ "q": "clamp", "sentAt": c["sentAt"], "now": c["now"], "floor": floor })), c["at"], "clamp {c}");
    }
    for c in doc["last"].as_array().unwrap() {
        assert_eq!(r.people_ask("time", json!({ "q": "last", "history": c["history"] })), c["at"], "last {c}");
    }
    for c in doc["place"].as_array().unwrap() {
        assert_eq!(r.people_ask("time", json!({ "q": "index", "history": c["history"], "at": c["at"], "from": c["from"] })), c["index"], "index {c}");
        let p = r.people_ask("time", json!({ "q": "place", "history": c["history"], "sentAt": c["at"], "now": 1_792_584_000_000i64, "from": c["from"] }));
        assert_eq!(p, c["placed"], "place {c}");
    }
    for c in doc["insert"].as_array().unwrap() {
        // `insertReceived`: the adapter splices at the core's index.
        let msg: Value = serde_json::from_str(c["msg"].as_str().unwrap()).unwrap();
        let idx = r.people_ask("time", json!({ "q": "index", "history": c["history"], "at": msg["at"], "from": c["msg"] })).as_u64().unwrap() as usize;
        let Some(Jv::Arr(mut h)) = Jv::parse(c["history"].as_str().unwrap()) else { panic!() };
        h.insert(idx, Jv::parse(c["msg"].as_str().unwrap()).unwrap());
        assert_eq!(Jv::Arr(h).text(), c["out"].as_str().unwrap(), "insert {c}");
    }
}

#[test]
fn chat_read_replay() {
    let doc = vectors("chat-read");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("chat-read", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "readMark" => rec(r.people_ask("read", json!({ "q": "markOf", "id": st["id"] }))).as_str().map_or(json!("null"), |t| json!(t)),
                "note" => {
                    r.people_act("read", json!({ "op": "mark", "id": st["id"], "now": nowv(&r) }));
                    Value::Null
                }
                "remote" => {
                    // The distributor's JSON-array pot files the mark (newer `updatedAt` wins) …
                    let mark = Jv::parse(st["mark"].as_str().unwrap()).unwrap();
                    let key = "aregoland_chat_read";
                    let mut all = match r.committed(key).and_then(|t| Jv::parse(&t)) { Some(Jv::Arr(a)) => a, _ => Vec::new() };
                    let ts = |v: Option<&Jv>| v.and_then(Jv::as_str).and_then(|s| aregoland_core::js::parse_iso(&aregoland_core::jsv::jv::lossy(s))).unwrap_or(0);
                    let pos = all.iter().position(|m| m.get("id") == mark.get("id"));
                    let take = match pos { Some(p) => ts(all[p].get("updatedAt")) < ts(mark.get("updatedAt")), None => true };
                    if take {
                        match pos { Some(p) => all[p] = mark.clone(), None => all.push(mark.clone()) }
                        r.raw(key, &json!(Jv::Arr(all).text()));
                        // … and its `afterApply` hands it to the core.
                        r.people_act("read", json!({ "op": "apply", "mark": st["mark"] }));
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "chat-read {name} step {i} ({}): answer", st["op"]);
            r.check_after("chat-read", &name, i, st);
        }
    }
    let r = rig();
    for c in doc["after"].as_array().unwrap() {
        assert_eq!(r.people_ask("read", json!({ "q": "after", "history": c["history"], "mark": c["mark"] })), c["unread"], "after {c}");
    }
}

#[test]
fn chat_mirror_replay() {
    let doc = vectors("chat-mirror");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("chat-mirror", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "apply" => {
                    let item: Value = serde_json::from_str(st["item"].as_str().unwrap()).unwrap();
                    let it = Jv::parse(st["item"].as_str().unwrap()).unwrap();
                    let room = item["roomId"].as_str().unwrap().to_string();
                    let id = it.get("message").and_then(|m| m.get("id")).unwrap().text();
                    let fresh = r.people_ask("history", json!({ "q": "isNew", "room": room, "id": id }));
                    let taken = fresh == json!(true) && r.people_act("history", json!({ "op": "merge", "room": room, "message": it.get("message").unwrap().text() }))["taken"] == json!(true);
                    if taken {
                        let text = json!(item["message"]["text"].as_str().unwrap()).to_string();
                        if st["live"] == json!(true) {
                            r.with_label("chats", json!({ "op": "mirrored", "room": room, "text": text, "me": r.me, "now": nowv(&r) })).unwrap();
                        } else {
                            r.with_label("chats", json!({ "op": "backfilled", "room": room, "text": text, "at": 0, "me": r.me })).unwrap();
                        }
                    }
                    json!(taken.to_string())
                }
                "state" => {
                    let rooms: Vec<Value> = r.people_ask("history", json!({ "q": "rooms" })).as_array().unwrap().iter().map(|x| json!([x, null])).collect();
                    rec(r.people_ask("history", json!({ "q": "snapshot", "rooms": rooms })))
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "chat-mirror {name} step {i} ({}): answer", st["op"]);
            r.check_after("chat-mirror", &name, i, st);
        }
    }
}
