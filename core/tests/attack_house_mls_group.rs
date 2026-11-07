//! Attacks on the house's MLS group (4018a, `core/src/cards/house/mls_group.rs`).
//! A Welcome plants a house's group secrets on this device and a held state
//! makes every later Welcome a no-op — so it is taken only from the device
//! acting for the founder of a house this device already holds, the sender
//! read from the pair room and never from the packet (forged); a Welcome or a
//! commit seen again never doubles (replayed); another house's founder, a
//! member's sibling list and a house this device does not hold never count
//! (foreign); and long input is read in bounded time without new meaning
//! (over-long). Who gets a leaf follows the members' own lists: a member that
//! withholds its list never gets another member's leaf removed.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

struct Core(AppModel);

impl Core {
    fn new() -> Core {
        Core(AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }))
    }

    fn ask(&self, q: &str, args: Value) -> Value {
        serde_json::from_str(&self.raw(q, args)).unwrap()
    }

    /// The answer's text as the core wrote it (its member order).
    fn raw(&self, q: &str, args: Value) -> String {
        let mut m = Map::new();
        m.insert("q".into(), json!(q));
        m.insert("clock".into(), json!("0"));
        for (k, v) in args.as_object().unwrap() {
            m.insert(k.clone(), json!(v.to_string()));
        }
        let out = self.0.query(Card::House, json!({ "roles": m })).unwrap();
        assert!(out.get("need").is_none(), "{q}: asked {out}");
        out.as_str().unwrap().to_string()
    }
}

const S: &str = "space-4018-angriff";
const F: &str = "f0f0f0f0f0f0f0f0f0f0f0f0";
const SIB: &str = "f1f1f1f1f1f1f1f1f1f1f1f1";
const M: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const X: &str = "e0e0e0e0e0e0e0e0e0e0e0e0";

fn house() -> Value {
    json!({ "id": S, "founderId": F, "members": [
        { "deviceId": F, "role": "founder", "memberDevices": { "devices": [{ "deviceId": SIB }] } },
        { "deviceId": M, "role": "guest", "memberDevices": { "devices": [{ "deviceId": X }] } },
    ] })
}

fn verdict(c: &Core, houses: Value, id: &str, sender: &str) -> Value {
    c.ask("welcomeSenderVerdict", json!({ "spacesText": houses.to_string(), "spaceId": id, "senderDeviceId": sender }))
}

#[test]
fn a_forged_welcome_sender_is_not_the_founder() {
    let c = Core::new();
    assert_eq!(verdict(&c, json!([house()]), S, F), json!("founder"));
    assert_eq!(verdict(&c, json!([house()]), S, SIB), json!("founder"), "the founder's sibling acts for the founder");
    // A member lists a device of its own — that device is the member's, never the founder's.
    assert_eq!(verdict(&c, json!([house()]), S, X), json!("not-founder"));
    assert_eq!(verdict(&c, json!([house()]), S, M), json!("not-founder"));
    // A member entry that claims the founder role without being `founderId`.
    let mut h = house();
    h["members"][1]["role"] = json!("founder");
    assert_eq!(verdict(&c, json!([h]), S, M), json!("not-founder"));
    // The packet's own word counts for nothing: the form check does not read a sender.
    let w = json!({ "v": 1, "spaceId": S, "welcome": "AA==", "ownKeyPackage": "AA==", "epoch": 1, "senderDeviceId": F, "founder": true });
    assert_eq!(c.ask("isMlsWelcomeInner", json!({ "value": w })), json!(true));
    assert_eq!(verdict(&c, json!([house()]), S, ""), json!("not-founder"), "no sender is no founder");
}

#[test]
fn a_foreign_house_never_counts() {
    let c = Core::new();
    let other = json!({ "id": "space-andere", "founderId": X, "members": [{ "deviceId": X, "role": "founder" }] });
    assert_eq!(verdict(&c, json!([house(), other.clone()]), S, X), json!("not-founder"), "another house's founder");
    assert_eq!(verdict(&c, json!([other]), S, F), json!("unknown-space"), "a house this device does not hold: held, not taken");
    assert_eq!(verdict(&c, json!({ S: house() }), S, F), json!("unknown-space"), "a stored list that is no list");
    assert_eq!(c.ask("welcomeSenderVerdict", json!({ "spacesText": "[{" , "spaceId": S, "senderDeviceId": F })), json!("unknown-space"));
    // A house whose id only looks alike.
    let mut h = house();
    h["id"] = json!(format!("{S} "));
    assert_eq!(verdict(&c, json!([h]), S, F), json!("unknown-space"));
}

#[test]
fn a_replayed_welcome_or_frame_never_doubles() {
    let c = Core::new();
    let inner = |e: i64| json!({ "v": 1, "spaceId": S, "welcome": "AA==", "ownKeyPackage": "AA==", "epoch": e });
    let once = c.ask("welcomePendingAdd", json!({ "inner": inner(1) }));
    let twice = c.ask("welcomePendingAdd", json!({ "text": once, "inner": inner(1) }));
    assert_eq!(once, twice, "the same Welcome again leaves one");
    let fresher = c.ask("welcomePendingAdd", json!({ "text": twice, "inner": inner(2) }));
    let q: Value = serde_json::from_str(fresher.as_str().unwrap()).unwrap();
    assert_eq!(q.as_array().unwrap().len(), 1, "one Welcome per house");
    assert_eq!(q[0]["inner"]["epoch"], json!(2));
    assert_eq!(c.ask("welcomePendingRemove", json!({ "text": fresher, "key": format!("welcome:{S}") })), Value::Null);
    // Its own commit echoed back by the relay is never applied again.
    let frame = json!({ "algo": "mls-rfc9420-v1", "kind": "commit", "msg": "AA==", "epoch": 2, "senderRegistrationId": 1, "senderDeviceId": F });
    assert_eq!(c.ask("mlsBroadcastRoute", json!({ "msg": frame, "myDeviceId": F })), json!("ignore"));
    assert_eq!(c.ask("mlsBroadcastRoute", json!({ "msg": frame, "myDeviceId": M })), json!("commit"));
    // A tree answer meant for another device is no resync of mine.
    let mut tree = frame.clone();
    tree["kind"] = json!("resync-tree");
    tree["targetDeviceId"] = json!(X);
    assert_eq!(c.ask("mlsBroadcastRoute", json!({ "msg": tree, "myDeviceId": M })), json!("ignore"));
    // A frame without the marker or with a made-up kind is no broadcast.
    for bad in [json!({ "kind": "commit" }), json!({ "algo": "mls-rfc9420-v1", "kind": "welcome" }), json!({ "algo": "mls-rfc9420-v1", "kind": ["commit"] })] {
        assert_eq!(c.ask("isMlsBroadcastMessage", json!({ "data": bad })), json!(false), "{bad}");
    }
}

#[test]
fn a_withheld_list_never_removes_a_member() {
    let c = Core::new();
    // M withholds its list: the resolution is incomplete, so no member leaf goes.
    let members = json!([{ "deviceId": F, "memberDevices": { "devices": [] } }, { "deviceId": M }]);
    let res = c.ask("resolveSpaceMemberDevices", json!({ "members": members }));
    assert_eq!(res["complete"], json!(false));
    let plan = c.ask("planMlsMembership", json!({ "myDeviceId": F, "resolution": res, "currentLeaves": [F, M, SIB, X] }));
    assert_eq!(plan["stale"], json!([]), "nothing is removed while a list is missing");
    // A node's leaf may go at once — but only in the node id's exact form.
    let plan = c.ask("planMlsMembership", json!({ "myDeviceId": F, "resolution": res, "currentLeaves": [F, M, "node-abcdefgh", "node-abc", "node-abcdefgh/x"] }));
    assert_eq!(plan["stale"], json!(["node-abcdefgh"]));
    // My own leaf never goes, my own device is never added.
    let plan = c.ask("planMlsMembership", json!({ "myDeviceId": F, "resolution": { "devices": [M], "complete": true }, "currentLeaves": [F] }));
    assert_eq!(plan, json!({ "missing": [M], "stale": [] }));
    // The switch runs only on the device acting for the founder.
    let space = json!({ "founderId": F, "members": [{}, {}] });
    assert_eq!(c.ask("shouldRunSwitch", json!({ "space": space, "acting": false, "threshold": 1 })), json!(false));
    assert_eq!(c.ask("shouldRunSwitch", json!({ "space": space, "acting": true, "threshold": 1 })), json!(true));
}

#[test]
fn long_input_is_read_in_bounded_time_without_new_meaning() {
    let c = Core::new();
    let t = Instant::now();
    // Ten thousand members with eight devices each.
    let members: Vec<Value> = (0..10_000).map(|i| json!({ "deviceId": format!("m{i:023}"), "memberDevices": { "devices": (0..8).map(|j| json!({ "deviceId": format!("d{i:015}-{j}") })).collect::<Vec<_>>() } })).collect();
    let res = c.ask("resolveSpaceMemberDevices", json!({ "members": members }));
    assert_eq!(res["devices"].as_array().unwrap().len(), 90_000);
    assert_eq!(res["complete"], json!(true));
    // A house list of five thousand houses, the one asked for last.
    let mut houses: Vec<Value> = (0..5_000).map(|i| json!({ "id": format!("space-{i}"), "founderId": X, "members": [] })).collect();
    houses.push(house());
    assert_eq!(verdict(&c, Value::Array(houses), S, F), json!("founder"));
    // Ten thousand node ids against them.
    let nodes: Vec<Value> = (0..10_000).map(|i| json!(format!("node-{i:08}"))).collect();
    let with = c.ask("withHouseNodes", json!({ "resolution": res, "nodes": nodes }));
    assert_eq!(with["devices"].as_array().unwrap().len(), 100_000);
    // A Welcome of a megabyte passes the form only as text — the MLS module reads it.
    let big = "A".repeat(1 << 20);
    assert_eq!(c.ask("isMlsWelcomeInner", json!({ "value": { "v": 1, "spaceId": S, "welcome": big, "ownKeyPackage": "AA==" } })), json!(true));
    // A node id one unit past its bound is no node's leaf, and never goes on its own.
    let long = format!("node-{}", "a".repeat(65));
    assert_eq!(c.ask("isNodeLeafId", json!({ "id": long })), json!(false));
    let plan = c.ask("planMlsMembership", json!({ "myDeviceId": F, "resolution": { "devices": [F], "complete": false }, "currentLeaves": [long] }));
    assert_eq!(plan["stale"], json!([]));
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
}

#[test]
fn the_wire_forms_are_the_web_ones() {
    let c = Core::new();
    let w = c.raw("mlsWelcomeInner", json!({ "spaceId": S, "welcome": "V0U=", "ownKeyPackage": "S1A=", "epoch": 3 }));
    assert_eq!(w, format!(r#"{{"v":1,"spaceId":"{S}","welcome":"V0U=","ownKeyPackage":"S1A=","epoch":3}}"#));
    let b = c.raw("encodeBroadcastMessage", json!({ "kind": "commit", "msg": "AA==", "epoch": 2, "senderRegistrationId": 7, "senderDeviceId": F }));
    assert_eq!(b, format!(r#"{{"algo":"mls-rfc9420-v1","kind":"commit","msg":"AA==","epoch":2,"senderRegistrationId":7,"senderDeviceId":"{F}"}}"#));
}
