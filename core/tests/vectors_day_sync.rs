//! Card 5 between the own devices and the shared appointments' resync
//! against the web app's vectors (`day-sync.json`, cover 4100; writer
//! `scripts/native-shared/vectors/day-sync.ts`, written before the web ran
//! them on the core), and the attacks on them (`mod attack`). Every step
//! replays through the JSON face as the adapter calls it: the facts the web
//! answers (`in`), the answer, the change events and hand-overs the adapter
//! replays from `fx`, the stored bytes, and the deletion notes — which live
//! in the account card, so the adapter's half of them is played here: the
//! note a removal leaves, the note a newer record clears.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::cards::day::store::stringify;
use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Map, Value};

const TOMBS: &str = "aregoland_sync_tombstones";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The answer text as the adapter reads it.
fn answered(r: Result<Value, CoreError>) -> String {
    match r {
        Ok(Value::String(t)) => t,
        Ok(other) => panic!("an answer that is no text: {other}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => json!({ "throws": "TypeError" }).to_string(),
        Err(e) => panic!("{e}"),
    }
}

/// One call of part `sync` (`k` = `q` a question, else an action).
fn call(r: &mut Rig, k: &str, q: &str, args: &str) -> String {
    let c = json!({ "sync": { "q": q, "args": args } });
    if k == "q" { answered(r.m.query(Card::Day, c)) } else { answered(r.m.act(Card::Day, c)) }
}

fn key(name: &str) -> LocalKey {
    LocalKey::known(name).unwrap_or_else(|| panic!("no key {name}"))
}

fn stored(r: &Rig, name: &str) -> Value {
    r.store.inner.get(&key(name)).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
}

fn event_of(pot: &str) -> &'static str {
    match pot {
        "cal_event" => "aregoland-calendar-events-changed",
        "cal_block" => "aregoland-calendar-time-blocks-changed",
        "cal_block_type" => "aregoland-calendar-block-types-changed",
        "cal_birthday" => "aregoland-calendar-birthdays-changed",
        "cal_layer" => "aregoland-calendar-layers-changed",
        "cal_label" => "aregoland-calendar-labels-changed",
        "cal_invitation" => "aregoland-calendar-invitations-changed",
        "task" => "aregoland-tasks-changed",
        "task_list" => "aregoland-task-lists-changed",
        other => panic!("no pot {other}"),
    }
}

fn id_key(pot: &str) -> &'static str {
    match pot {
        "cal_layer" => "spaceId",
        "cal_invitation" => "eventId",
        _ => "id",
    }
}

fn text(v: &Jv) -> String {
    match v {
        Jv::Str(s) => String::from_utf16_lossy(s),
        other => other.text(),
    }
}

/// The wire form per recipient of a resync's own appointments — the send
/// path's builder (part `invitations`), as the adapter asks it: the release
/// list's „same person" answered no (no recipient here is on one).
fn message(r: &mut Rig, ev: &Jv, to: &Jv, me: &Jv) -> Jv {
    let mut args = Jv::parse(&json!({ "name": "Anna" }).to_string()).unwrap();
    if let Jv::Obj(o) = &mut args {
        o.set("ev", ev.clone());
        o.set("to", to.clone());
        o.set("me", me.clone());
    }
    loop {
        let c = json!({ "invitations": { "q": "message", "args": args.text() } });
        let v = Jv::parse(&answered(r.m.query(Card::Day, c))).unwrap().get("v").cloned().unwrap();
        match v.get("need") {
            Some(Jv::Arr(n)) => {
                if let Jv::Obj(o) = &mut args {
                    o.set("ans", Jv::Arr(n.iter().map(|_| Jv::Bool(false)).collect()));
                }
            }
            _ => return v,
        }
    }
}

#[derive(Default)]
struct Replay {
    ev: Vec<String>,
    sync: Vec<String>,
}

#[test]
fn day_sync_replay() {
    let d = doc();
    let now = d["now"].as_i64().unwrap();
    let keys: Vec<String> = d["keys"].as_array().unwrap().iter().map(s).collect();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let name = s(&sc["name"]);
        let r = &mut rig();
        r.now.store(now, Ordering::SeqCst);
        let mut tombs: Map<String, Value> = Map::new();
        for (k, v) in sc["seed"].as_object().unwrap() {
            if k == TOMBS {
                tombs = serde_json::from_str::<Value>(v.as_str().unwrap()).unwrap().as_object().unwrap().clone();
                continue;
            }
            r.store.raw_put(&key(k), Some(v.as_str().unwrap()));
        }
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let q = s(&st["q"]);
            let mut args = Jv::parse(&s(&st["a"])).unwrap();
            if let (Jv::Obj(o), Some(inn)) = (&mut args, st.get("in")) {
                o.set("facts", Jv::from_value(inn));
            }
            let before: Vec<Value> = keys.iter().map(|k| stored(r, k)).collect();
            let tombs_before = tombs.clone();
            // The adapter's half: a removal leaves its note first.
            if q == "remove" {
                let pot = text(args.get("pot").unwrap());
                let id = args.get("id").map(text).unwrap_or_default();
                if pot != "cal_block_type" && !id.is_empty() {
                    let set = tombs.entry(pot).or_insert_with(|| json!({})).as_object_mut().unwrap();
                    let at = set.get(&id).and_then(Value::as_i64).unwrap_or(0).max(now);
                    set.insert(id, json!(at));
                }
            }
            let got = call(r, &s(&st["k"]), &q, &args.text());
            let want = Jv::parse(&s(&st["ret"])).unwrap();
            let mut seen = Replay::default();
            let ret = if got.contains("\"throws\"") {
                Jv::parse(&got).unwrap()
            } else {
                let v = Jv::parse(&got).unwrap().get("v").cloned().unwrap();
                assert!(v.get("need").is_none(), "{name} step {i} ({q}): asks {}", v.text());
                for e in match v.get("fx") { Some(Jv::Arr(a)) => a.clone(), _ => Vec::new() } {
                    let pot = e.get("pot").map(text).unwrap_or_default();
                    match text(e.get("e").unwrap()).as_str() {
                        "changed" => seen.ev.push(event_of(&pot).into()),
                        "upsert" => {
                            let rec = e.get("rec").unwrap();
                            let id = rec.get(id_key(&pot)).map(text).unwrap_or_default();
                            seen.sync.push(format!("upsert {pot} {id} {}", stringify(rec).unwrap()));
                        }
                        "tombClear" => {
                            let id = text(e.get("id").unwrap());
                            if let Some(Value::Object(set)) = tombs.get_mut(&pot) {
                                set.remove(&id);
                                if set.is_empty() {
                                    tombs.remove(&pot);
                                }
                            }
                        }
                        "unreadable" => {}
                        other => panic!("{name} step {i}: an effect {other}"),
                    }
                }
                let mut ret = v.get("ret").cloned().unwrap();
                if q == "resyncBuild" {
                    let me = args.get("myDeviceId").cloned().unwrap();
                    if let Some(Jv::Arr(inv)) = ret.get("invites").cloned() {
                        let msgs = inv.iter().map(|x| message(r, x.get("ev").unwrap(), x.get("to").unwrap(), &me)).collect();
                        if let Jv::Obj(o) = &mut ret {
                            o.set("invites", Jv::Arr(msgs));
                        }
                    }
                }
                let mut o = aregoland_core::js::JsObject::new();
                o.set("v", ret);
                Jv::Obj(o)
            };
            assert_eq!(ret.text(), want.text(), "{name} step {i} ({q}): answer to {}", s(&st["a"]));
            let ev: Vec<String> = st["ev"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(seen.ev, ev, "{name} step {i} ({q}): events");
            let sync: Vec<String> = st["sync"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(seen.sync, sync, "{name} step {i} ({q}): hand-overs");
            if st["after"] == json!("same") {
                let after: Vec<Value> = keys.iter().map(|k| stored(r, k)).collect();
                assert_eq!(after, before, "{name} step {i} ({q}): stored (same)");
                assert_eq!(tombs, tombs_before, "{name} step {i} ({q}): notes (same)");
            } else {
                for k in &keys {
                    assert_eq!(stored(r, k), st["after"]["store"][k], "{name} step {i} ({q}): stored {k}");
                }
                assert_eq!(Value::Object(tombs.clone()), st["after"]["tombs"], "{name} step {i} ({q}): notes");
            }
            n += 1;
        }
    }
    assert!(n >= 330, "{n} steps");
}

/// Attacks on the sync: what a contact sends back after a device loss (a
/// resync packet — the wire part checked each entry, the rules here decide
/// what it may change), what an own device's sync hands in, and the facts
/// the adapter answers.
///
/// 1. A resync never makes a contact the organiser of somebody else's
///    appointment: only invitations the asked contact (or a device the line
///    proves his) organises are taken, nothing is overwritten, a deleted one
///    stays deleted, at most 200 come in.
/// 2. A resync's „own appointment" is mine with the contact as the one
///    invitee — whatever else the entry carries (another organiser, other
///    invitees, reminders, a shield) is not copied; a status it does not
///    know is „pending"; an id I hold or deleted (in either pot) is never
///    touched.
/// 3. A received record never wins by a stamp the platform cannot read, and
///    never comes back past a deletion note at least as young.
/// 4. A fact list of the wrong shape (an object, where `__proto__` cannot be
///    a member) is no answer: the core asks again instead of guessing.
/// 5. Junk never crashes a question or an action.
mod attack {
    use super::*;

    const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
    const PEER: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
    const OTHER: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
    const T0: &str = "2026-10-10T08:00:00.000Z";

    fn at_now(seed: &[(&str, Value)]) -> Rig {
        let r = rig();
        r.now.store(1_792_584_000_000, Ordering::SeqCst);
        for (k, v) in seed {
            r.store.raw_put(&key(k), Some(&v.to_string()));
        }
        r
    }

    fn v(t: &str) -> Value {
        serde_json::from_str::<Value>(t).unwrap()["v"].clone()
    }

    fn stored_json(r: &Rig, k: &str) -> Value {
        serde_json::from_str(stored(r, k).as_str().unwrap_or("null")).unwrap()
    }

    fn inv(id: &str, organizer: &str) -> Value {
        json!({"_t":"calendar_invite","eventId":id,"title":"T","date":"2026-10-25","startTime":"10:00","duration":"1h","organizerDeviceId":organizer,"organizerName":"X"})
    }

    #[test]
    fn a_resync_only_brings_the_contacts_own_invitations() {
        let held = json!({"eventId":"held","title":"Mein Stand","date":"2026-10-25","startTime":"09:00","duration":"1h","organizerDeviceId":PEER,"organizerName":"P","myStatus":"accepted","receivedAt":T0,"updatedAt":T0});
        let mut r = at_now(&[("aregoland_calendar_invitations", json!([held]))]);
        let mut list = vec![inv("foreign", OTHER), inv("held", PEER), inv("dead", PEER), inv("sib", "d1d1d1d1d1d1d1d1d1d1d1d1")];
        list.extend((0..210).map(|i| inv(&format!("m{i}"), PEER)));
        let tombs: Vec<Value> = list.iter().map(|x| json!(if x["eventId"] == "dead" { 5 } else { 0 })).collect();
        let a = json!({"invites": list, "tombs": tombs, "peerId": PEER});
        // The sibling device is asked of the line; until answered nothing is written.
        let first = v(&call(&mut r, "a", "resyncInvites", &a.to_string()));
        assert!(first["need"]["provens"].as_array().unwrap().iter().any(|p| p == &json!([OTHER, PEER])));
        assert_eq!(stored_json(&r, "aregoland_calendar_invitations").as_array().unwrap().len(), 1);
        let mut a2 = a.clone();
        a2["facts"] = json!({"provens": [[OTHER, PEER, false], ["d1d1d1d1d1d1d1d1d1d1d1d1", PEER, true]]});
        let got = v(&call(&mut r, "a", "resyncInvites", &a2.to_string()));
        let all = stored_json(&r, "aregoland_calendar_invitations");
        let ids: Vec<&str> = all.as_array().unwrap().iter().map(|x| x["eventId"].as_str().unwrap()).collect();
        assert!(!ids.contains(&"foreign") && !ids.contains(&"dead"));
        assert!(ids.contains(&"sib"));
        // The held one keeps my answer and my title; 200 entries looked at at
        // most. The count is the web's: an entry the note refused counts too.
        assert_eq!(all[0]["myStatus"], json!("accepted"));
        assert_eq!(all[0]["title"], json!("Mein Stand"));
        assert_eq!(got["ret"], json!(198));
        assert_eq!(ids.len(), 198);
    }

    #[test]
    fn a_resync_own_appointment_is_mine_with_the_contact() {
        let mut r = at_now(&[("aregoland_calendar_events", json!([{"id":"have","title":"Meins","date":"2026-10-25","startTime":"10:00","duration":"1h","updatedAt":T0}]))]);
        let item = |id: &str| json!({"eventId":id,"title":"Neu","date":"2026-10-25","startTime":"10:00","duration":"1h","myStatus":"owner",
            "organizerDeviceId":OTHER,"invitees":[{"deviceId":OTHER}],"reminders":[{"preset":"1d"}],"shielded":true});
        let items = json!([item("n1"), item("have"), item("gone1"), item("gone2"), null]);
        let a = json!({"items": items, "tombs": [[0,0],[0,0],[7,0],[0,7],null], "peerId": PEER, "peerName": "Paul", "myDeviceId": ME});
        let got = v(&call(&mut r, "a", "resyncOwn", &a.to_string()));
        assert_eq!(got["ret"], json!(1));
        let evs = stored_json(&r, "aregoland_calendar_events");
        assert_eq!(evs[0]["title"], json!("Meins"));
        let n1 = &evs[1];
        assert_eq!(n1["organizerDeviceId"], json!(ME));
        assert_eq!(n1["invitees"], json!([{"deviceId":PEER,"displayName":"Paul","status":"pending"}]));
        for k in ["reminders", "shielded"] {
            assert!(n1.get(k).is_none() || k == "reminders" && n1[k] == json!([]), "{k}: {n1}");
        }
        assert_eq!(evs.as_array().unwrap().len(), 2);
        // A forged `items` that is no list creates nothing.
        let got = v(&call(&mut r, "a", "resyncOwn", &json!({"items": {"0": item("x")}, "peerId": PEER, "myDeviceId": ME}).to_string()));
        assert_eq!(got["ret"], json!(0));
    }

    #[test]
    fn a_stamp_the_platform_cannot_read_never_wins() {
        let ev = |t: &str, at: &str| json!({"id":"e","title":t,"updatedAt":at});
        let mut r = at_now(&[("aregoland_calendar_events", json!([ev("alt", T0)]))]);
        // „30 February" is no instant the core reads; the platform says NaN.
        let a = json!({"pot":"cal_event","rec": ev("neu", "2026-02-30T08:00:00.000Z"),"tomb":0});
        assert_eq!(v(&call(&mut r, "a", "save", &a.to_string()))["need"]["parses"], json!(["2026-02-30T08:00:00.000Z"]));
        let mut a2 = a.clone();
        a2["facts"] = json!({"parses": [["2026-02-30T08:00:00.000Z", null]]});
        assert_eq!(v(&call(&mut r, "a", "save", &a2.to_string()))["ret"], json!(false));
        // A deletion note as young as the record keeps it out; a younger record clears it.
        let a = json!({"pot":"cal_event","rec": ev("neu", "2026-10-20T08:00:00.000Z"),"tomb":1_792_483_200_000_i64});
        assert_eq!(v(&call(&mut r, "a", "save", &a.to_string()))["ret"], json!(false));
        let a = json!({"pot":"cal_event","rec": ev("neu", "2026-10-20T08:00:00.001Z"),"tomb":1_792_483_200_000_i64});
        let got = v(&call(&mut r, "a", "save", &a.to_string()));
        assert_eq!(got["ret"], json!(true));
        assert_eq!(got["fx"][0], json!({"e":"tombClear","pot":"cal_event","id":"e"}));
        assert_eq!(stored_json(&r, "aregoland_calendar_events")[0]["title"], json!("neu"));
    }

    #[test]
    fn facts_of_the_wrong_shape_are_no_answer() {
        let mut r = at_now(&[("aregoland_tasks", json!([{"id":"t","updatedAt":"__proto__"}]))]);
        let rec = json!({"id":"t","title":"x","updatedAt":"__proto__"});
        for facts in [json!({"parses": {"__proto__": 1}}), json!({"parses": [["__proto__"]]}), json!({"parses": "x"}), json!([1])] {
            let a = json!({"rec": rec, "tomb": 0, "facts": facts});
            assert_eq!(v(&call(&mut r, "a", "taskSave", &a.to_string()))["need"]["parses"], json!(["__proto__"]), "{facts}");
        }
        let a = json!({"rec": rec, "tomb": 0, "facts": {"parses": [["__proto__", null]]}});
        assert!(v(&call(&mut r, "a", "taskSave", &a.to_string()))["ret"].is_boolean());
    }

    #[test]
    fn a_member_the_newer_replica_removed_stays_removed() {
        let mut r = at_now(&[]);
        let m = |id: &str, at: &str| json!({"deviceId":id,"status":"open","updatedAt":at});
        let local = json!({"id":"t","updatedAt":"2026-10-20T08:00:00.000Z","invitedMembers":[m(PEER, T0)]});
        let incoming = json!({"id":"t","updatedAt":T0,"invitedMembers":[m(PEER, T0), m(OTHER, "2026-10-01T00:00:00.000Z")],
            "cancelMarks":{"*":{"at":"nie","by":OTHER}}});
        let got = v(&call(&mut r, "q", "taskMerge", &json!({"local": local, "incoming": incoming, "facts": {"parses": [["nie", null]]}}).to_string()));
        assert_eq!(got["ret"]["invitedMembers"], json!([m(PEER, T0)]));
        assert!(got["ret"].get("cancelMarks").is_none() && got["ret"].get("cancelledAt").is_none());
    }

    #[test]
    fn junk_never_crashes() {
        let mut r = at_now(&[("aregoland_calendar_events", json!([{"id":"a"}])), ("aregoland_tasks", json!([{"id":"a"}]))]);
        let qs = ["stamp", "save", "remove", "invStatus", "layerVisible", "layerColor", "resyncBuild", "resyncChunk", "resyncOwn", "resyncInvites",
            "orderNote", "orderLoad", "orderClear", "orderPrune", "taskStore", "keepCorrupt", "taskMerge", "marksMerge", "memberMerge",
            "taskSave", "listSave", "taskRemove", "listRemove", "nope"];
        let junk = [json!({}), json!({"pot":"cal_event","rec":null,"id":{"x":1},"items":[null,5,"x",[1]],"invites":{"length":3},"packet":5}),
            json!({"pot":"__proto__","rec":[1],"local":"x","incoming":5,"a":"s","b":[null],"x":null,"y":{},"facts":{"parses":[[1,2]],"provens":[["a"]]}}),
            json!({"pot":"cal_layer","rec":{"spaceId":{"\u{0}\u{0}u":1},"updatedAt":1e300},"spaceId":"a","roomId":["r"],"requestId":{"a":1},"ttl":"x","key":"aregoland_tasks","raw":7})];
        for q in qs {
            for a in &junk {
                for k in ["q", "a"] {
                    let c = json!({ "sync": { "q": q, "args": a.to_string() } });
                    let got = if k == "q" { r.m.query(Card::Day, c) } else { r.m.act(Card::Day, c) };
                    match got {
                        Ok(Value::String(_)) | Err(CoreError::Format(_)) => {}
                        other => panic!("{q} {a}: {other:?}"),
                    }
                }
            }
        }
    }
}
