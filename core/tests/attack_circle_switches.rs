//! Attacks on the Kreis area switches (card 11, `areaSwitches`, 4005). A
//! switch state comes from other members' devices — with every group packet
//! (`groupWireMeta().areas`) and as its own `group_areas` packet: a member
//! who is not the owner switching for the group, a sender who names the
//! owner as `setBy`, a packet that names another group, a stamp far ahead
//! that would freeze the state, an older state replayed, an over-long list
//! or id, garbage where a record should stand, ids named like members of
//! `Object.prototype` — none of it may change what is not theirs, and
//! nothing may panic.
//!
//! The rig answers the core's questions strictly: two device ids are one
//! account only when they are equal (no proof anywhere), `Date.parse` reads
//! the ISO forms.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const MIN: i64 = 60_000;
const CONFIG: &str = "aregoland_group_area_config";
const MEMBERS: &str = "aregoland_group_members";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    let mut r = Rig { m: AppModel::new(cx), store };
    r.put(MEMBERS, &json!({ "g1": [{ "deviceId": "owner", "role": "owner" }, { "deviceId": "mallory", "role": "member" }, { "deviceId": "me", "role": "member" }] }).to_string());
    r
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

impl Rig {
    fn put(&mut self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn get(&self, key: &str) -> Option<String> {
        self.store.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn answer(n: &Value) -> Value {
        let args: Vec<Option<Value>> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => Value::Bool(args[0].is_some() && args[0] == args[1] && args[0].as_ref().and_then(Value::as_str).is_some_and(|s| !s.is_empty())),
            "dateParse" => args[0].as_ref().and_then(Value::as_str).and_then(parse_iso).map(|ms| json!(ms)).unwrap_or(Value::Null),
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let msg = json!({ "areaSwitches": body.clone() });
            let d = if act { self.m.act(Card::Circle, msg)? } else { self.m.query(Card::Circle, msg)? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), Rig::answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core kept asking");
    }
    /// A `group_areas` state on a group packet's meta from `sender`.
    fn wire(&mut self, group: &str, wire: Value, sender: &str) -> bool {
        self.run(true, json!({ "op": "fromWire", "id": group, "wire": wire.to_string(), "sender": sender })).unwrap() == json!(true)
    }
    /// A state from my own device's sync pot (no sender).
    fn synced(&mut self, incoming: Value) -> bool {
        self.run(true, json!({ "op": "apply", "incoming": incoming.to_string(), "sender": null })).unwrap() == json!(true)
    }
    fn config(&self, group: &str) -> Option<Value> {
        let t = self.m.query(Card::Circle, json!({ "areaSwitches": { "q": "config", "id": group } })).unwrap();
        t.as_str().map(|t| serde_json::from_str(t).unwrap())
    }
    fn enabled(&self, group: &str) -> Value {
        self.m.query(Card::Circle, json!({ "areaSwitches": { "q": "enabled", "id": group } })).unwrap()
    }
}

fn state(enabled: Value, at: i64) -> Value {
    json!({ "enabled": enabled, "updatedAt": iso(at) })
}

#[test]
fn only_the_owner_switches_and_set_by_is_the_bound_sender() {
    let mut r = rig();
    // A member, a stranger, nobody, my own device without proof: refused.
    assert!(!r.wire("g1", state(json!(["events"]), NOW - MIN), "mallory"));
    assert!(!r.wire("g1", state(json!(["events"]), NOW - MIN), "stranger"));
    assert!(!r.wire("g1", state(json!(["events"]), NOW - MIN), ""));
    assert!(!r.wire("g1", state(json!(["events"]), NOW - MIN), "me"));
    assert_eq!(r.get(CONFIG), None);
    // The owner switches; a `setBy` and a `groupId` in the packet change nothing.
    let mut w = state(json!(["polls"]), NOW - MIN);
    w["setBy"] = json!("mallory");
    w["groupId"] = json!("g2");
    assert!(r.wire("g1", w, "owner"));
    let c = r.config("g1").unwrap();
    assert_eq!(c["setBy"], json!("owner"));
    assert_eq!(c["groupId"], json!("g1"));
    assert_eq!(r.config("g2"), None);
    // The member's own `group_areas` packet is gated the same way (the receiver asks first).
    let may = r.run(false, json!({ "q": "mayChange", "id": "g1", "sender": "mallory" })).unwrap();
    assert_eq!(may, json!(false));
    // A group this device does not know has no owner.
    assert!(!r.wire("g9", state(json!(["events"]), NOW), "owner"));
    assert_eq!(r.config("g9"), None);
}

#[test]
fn the_owner_role_comes_from_my_list_never_from_the_wire() {
    let mut r = rig();
    // A stored `admin` (1380) is a member; an entry without a role too.
    r.put(MEMBERS, &json!({ "g1": [{ "deviceId": "owner", "role": "owner" }, { "deviceId": "mallory", "role": "admin" }, { "deviceId": "eve" }] }).to_string());
    assert!(!r.wire("g1", state(json!(["events"]), NOW - MIN), "mallory"));
    assert!(!r.wire("g1", state(json!(["events"]), NOW - MIN), "eve"));
    assert!(r.wire("g1", state(json!(["events"]), NOW - MIN), "owner"));
}

#[test]
fn a_stamp_ahead_does_not_freeze_the_state() {
    let mut r = rig();
    assert!(r.wire("g1", state(json!(["events"]), NOW - 10 * MIN), "owner"));
    // Ahead of the tolerance, garbage, not a string: refused.
    assert!(!r.wire("g1", state(json!(["tasks"]), NOW + 5 * MIN + 1), "owner"));
    for stamp in [json!("z"), json!("9999-12-31T23:59:59.999Z"), json!(""), json!(5), json!(null)] {
        assert!(!r.wire("g1", json!({ "enabled": ["tasks"], "updatedAt": stamp }), "owner"), "{stamp}");
    }
    // An older state replayed: refused; the same stamp again: refused.
    assert!(!r.wire("g1", state(json!(["tasks"]), NOW - 11 * MIN), "owner"));
    assert!(!r.wire("g1", state(json!(["tasks"]), NOW - 10 * MIN), "owner"));
    assert_eq!(r.enabled("g1"), json!(["events"]));
    // A frozen stamp from before 2950 counts as the oldest: the next real change wins.
    r.put(CONFIG, &json!({ "g1": { "groupId": "g1", "enabled": ["events"], "updatedAt": "9999-12-31T23:59:59.999Z", "setBy": "owner" } }).to_string());
    assert!(r.wire("g1", state(json!(["moments"]), NOW - 20 * MIN), "owner"));
    assert_eq!(r.enabled("g1"), json!(["moments"]));
}

#[test]
fn over_long_and_foreign_input_stays_bounded() {
    let mut r = rig();
    // 100 000 entries, repeats and unknown keys: only the known areas, once each.
    let mut flood: Vec<Value> = (0..100_000).map(|i| json!(format!("x{i}"))).collect();
    flood.extend(["polls", "events", "polls", "events"].iter().map(|k| json!(k)));
    flood.push(json!({ "nested": ["events"] }));
    assert!(r.wire("g1", state(json!(flood), NOW - MIN), "owner"));
    assert_eq!(r.enabled("g1"), json!(["polls", "events"]));
    assert!(r.get(CONFIG).unwrap().len() < 200);
    // An over-long group id names no group of mine: nothing stored.
    let long = "g".repeat(1 << 20);
    assert!(!r.wire(&long, state(json!(["events"]), NOW), "owner"));
    assert!(r.get(CONFIG).unwrap().len() < 200);
    // An over-long stamp is no date.
    let stamp = format!("{}{}", iso(NOW - MIN), "0".repeat(1 << 16));
    assert!(!r.wire("g1", json!({ "enabled": ["tasks"], "updatedAt": stamp }), "owner"));
    // Foreign shapes on the wire.
    for w in [json!(null), json!("x"), json!(5), json!([]), json!({ "enabled": "events", "updatedAt": iso(NOW) }), json!({ "enabled": { "0": "tasks", "length": 1 }, "updatedAt": iso(NOW) })] {
        assert!(!r.wire("g1", w.clone(), "owner"), "{w}");
    }
    assert_eq!(r.enabled("g1"), json!(["polls", "events"]));
}

#[test]
fn garbage_in_the_stores_reads_as_nothing() {
    let mut r = rig();
    for text in ["", "kaputt", "null", "[]", "5", "\"x\"", "{\"g1\":5}", "{\"g1\":{\"enabled\":\"events\"}}", "{\"g1\":{\"enabled\":[null,5,{}]}}"] {
        r.put(CONFIG, text);
        r.put("aregoland_group_area_hidden", text);
        r.put("aregoland_group_area_order", text);
        assert_eq!(r.enabled("g1"), json!([]), "{text}");
        let order = r.m.query(Card::Circle, json!({ "areaSwitches": { "q": "order", "id": "g1" } })).unwrap();
        assert_eq!(order.as_array().unwrap().len(), 11, "{text}");
        let visible = r.m.query(Card::Circle, json!({ "areaSwitches": { "q": "visible", "id": "g1", "activity": "{\"food\":true}" } })).unwrap();
        assert_eq!(visible, json!(["food"]), "{text}");
        // A new state from the owner replaces it.
        assert!(r.wire("g1", state(json!(["bring"]), NOW - MIN), "owner"), "{text}");
        assert_eq!(r.enabled("g1"), json!(["bring"]), "{text}");
        r.put(CONFIG, "{}");
    }
}

#[test]
fn prototype_names_do_not_reach_other_groups() {
    let mut r = rig();
    assert!(r.synced(json!({ "groupId": "g1", "enabled": ["events"], "updatedAt": iso(NOW - MIN), "setBy": "me" })));
    for id in ["__proto__", "constructor", "toString", "hasOwnProperty"] {
        r.synced(json!({ "groupId": id, "enabled": ["polls"], "updatedAt": iso(NOW - MIN), "setBy": "me" }));
        r.run(true, json!({ "op": "hide", "id": id, "area": "events", "hidden": true })).unwrap();
        r.run(true, json!({ "op": "setOrder", "id": id, "order": ["polls"] })).unwrap();
        r.run(true, json!({ "op": "move", "from": id, "to": "g7" })).unwrap();
        r.run(true, json!({ "op": "remove", "id": id })).unwrap();
        // The owner gate on such an id never says yes (the member list of a
        // function name throws, as it did in JavaScript).
        let taken = r.run(true, json!({ "op": "fromWire", "id": id, "wire": state(json!(["tasks"]), NOW).to_string(), "sender": "owner" }));
        assert!(!matches!(taken, Ok(Value::Bool(true))), "{id}");
    }
    assert_eq!(r.enabled("g1"), json!(["events"]));
    let hidden = r.m.query(Card::Circle, json!({ "areaSwitches": { "q": "hidden", "id": "g1" } })).unwrap();
    assert_eq!(hidden, json!([]));
    assert!(!r.get(CONFIG).unwrap().contains("__proto__"));
}

#[test]
fn a_broken_pending_list_throws_after_the_records_went() {
    let mut r = rig();
    r.run(true, json!({ "op": "setAll", "id": "g1", "areas": ["events"], "setBy": "me" })).unwrap();
    r.put("aregoland_group_areas_pending_me:owner", "[null]");
    // Adding to it throws as JavaScript did (`c.groupId` of null).
    let add = r.m.act(Card::Circle, json!({ "areaSwitches": { "op": "addPending", "room": "me:owner", "config": "{\"groupId\":\"g1\"}" } }));
    assert!(matches!(add, Err(CoreError::Refused(_))));
    // The removal writes the records, says so, and reports the throw for the adapter.
    let done = r.run(true, json!({ "op": "remove", "id": "g1" })).unwrap();
    assert_eq!(done["notify"], json!(true));
    assert_eq!(done["syncRemove"], json!(true));
    assert_eq!(done["throws"], json!("TypeError"));
    assert_eq!(r.config("g1"), None);
    // While a removal note of my own device is applied, nothing goes back.
    r.run(true, json!({ "op": "setAll", "id": "g2", "areas": ["events"], "setBy": "me" })).unwrap();
    r.put("aregoland_group_areas_pending_me:owner", "[]");
    let done = r.run(true, json!({ "op": "remove", "id": "g2", "applying": true })).unwrap();
    assert_eq!(done["syncRemove"], json!(false));
}
