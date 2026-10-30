//! Attacks on card 6's house sync line (4008a): what comes into a house, the
//! founder-only fields, the envelope, the line's login and the wake-up calls
//! must refuse forged, replayed, foreign and over-long input — the same way
//! the web code did, now on the core. (`json!` sorts an object's members,
//! so an expected text lists them sorted where the input came from it.)

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const T0: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const S: &str = "haus-angriff";

fn model() -> (AppModel, Arc<MemoryStore>) {
    let now = Arc::new(AtomicI64::new(T0));
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now.load(Ordering::SeqCst)) };
    (AppModel::new(cx), store)
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

/// One round: the answer or `{need}`.
fn ask(m: &AppModel, op: &str, args: Value, answers: Map<String, Value>) -> Value {
    let mut q = args.as_object().unwrap().clone();
    q.insert("q".into(), json!(op));
    q.insert("answers".into(), Value::Object(answers));
    m.query(Card::House, json!({ "line": q })).unwrap()
}

/// Asks until done; `rule(fn, args)` answers for the web and counts.
fn run(m: &mut AppModel, act: bool, op: &str, args: Value, mut rule: impl FnMut(&str, &[Value]) -> Value) -> (Value, usize) {
    let mut answers = Map::new();
    let mut asked = 0;
    loop {
        let mut q = args.as_object().unwrap().clone();
        q.insert((if act { "op" } else { "q" }).into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = if act { m.act(Card::House, json!({ "line": q })).unwrap() } else { m.query(Card::House, json!({ "line": q })).unwrap() };
        let Some(need) = done.get("need").filter(|_| done.is_object()) else { return (done, asked) };
        for n in need.as_array().unwrap() {
            let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)).collect();
            asked += 1;
            answers.insert(n["key"].as_str().unwrap().to_string(), rule(n["fn"].as_str().unwrap(), &a));
        }
    }
}

fn verdict(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

fn proof(devices: &[&str], key_x: &str) -> Value {
    json!({ "devices": devices.iter().map(|d| json!({ "deviceId": d })).collect::<Vec<_>>(), "accountKeyJwk": { "kty": "EC", "crv": "P-256", "x": key_x, "y": "yy" }, "sig": "s" })
}

const MY_KEY: &str = "my-account-x";

fn first_sync(sender: &str, members: Value) -> Value {
    json!({ "input": t(json!({ "spaceId": S, "senderDeviceId": sender, "myDeviceId": "me-pc", "myAccountKeyJwk": { "kty": "EC", "crv": "P-256", "x": MY_KEY, "y": "yy" }, "incomingMembers": members, "hasOwnJoinIntent": false, "now": T0 })) })
}

/// Forged: a sender the envelope did not authenticate is no sender, whatever
/// the body claims; a proof with MY public key the web's check refuses
/// leaves the house unknown.
#[test]
fn forged_sender_and_proof_admit_nothing() {
    let (mut m, _) = model();
    let body = json!({ "input": t(json!({ "spaceId": S, "senderDeviceId": "", "localSpace": { "members": [{ "deviceId": "x" }] }, "incomingMembers": [{ "deviceId": "x" }] })) });
    assert_eq!(verdict(&run(&mut m, false, "admitSpaceSync", body, |_, _| panic!("asked")).0)["reason"], "no-sender");
    let (v, asked) = run(&mut m, false, "admitSpaceSync", first_sync("stranger", json!([{ "deviceId": "stranger", "memberDevices": proof(&["me-pc"], MY_KEY) }])), |f, _| {
        assert_eq!(f, "verifyMemberDevices");
        json!(false)
    });
    assert_eq!(verdict(&v)["reason"], "unknown-space");
    assert_eq!(asked, 1);
    // A proof under the stranger's own key is not even checked.
    let (v, asked) = run(&mut m, false, "admitSpaceSync", first_sync("stranger", json!([{ "deviceId": "stranger", "memberDevices": proof(&["me-pc"], "his-x") }])), |_, _| panic!("asked"));
    assert_eq!((verdict(&v)["reason"].clone(), asked), (json!("unknown-space"), 0));
}

/// Over-long: a packet stuffed with proofs costs at most eight checks, and
/// the checks are asked one at a time, never ahead.
#[test]
fn stuffed_packet_costs_eight_checks() {
    let (mut m, _) = model();
    let stuffed: Vec<Value> = (0..40).map(|i| json!({ "deviceId": format!("f{i}"), "memberDevices": proof(&["me-pc"], MY_KEY) })).collect();
    let first = ask(&m, "admitSpaceSync", first_sync("stranger", json!(stuffed)), Map::new());
    assert_eq!(first["need"].as_array().unwrap().len(), 1, "one check at a time");
    let (v, asked) = run(&mut m, false, "admitSpaceSync", first_sync("stranger", json!(stuffed)), |_, _| json!(false));
    assert_eq!((verdict(&v)["reason"].clone(), asked), (json!("unknown-space"), 8));
    // 10 000 members that do not name my device: no crypto at all.
    let many: Vec<Value> = (0..10_000).map(|i| json!({ "deviceId": format!("m{i}"), "memberDevices": proof(&["other"], MY_KEY) })).collect();
    let (_, asked) = run(&mut m, false, "admitSpaceSync", first_sync("stranger", json!(many)), |_, _| panic!("asked"));
    assert_eq!(asked, 0);
}

/// Foreign: an id one character too long for a node is no node (its grant
/// is never asked); a hand-over that leads to another founder admits nobody;
/// a first sync from a stranger on my join intent anchors nothing.
#[test]
fn foreign_node_handover_and_join_intent() {
    let (mut m, _) = model();
    let local = json!({ "members": [{ "deviceId": "founder" }], "founderId": "founder", "nodeGrants": [{ "node_id": "x" }] });
    let long = format!("node-{}", "a".repeat(65));
    let body = json!({ "input": t(json!({ "spaceId": S, "senderDeviceId": long, "localSpace": local })) });
    assert_eq!(verdict(&run(&mut m, false, "admitSpaceSync", body, |_, _| panic!("asked")).0)["reason"], "not-a-member");
    let body = json!({ "input": t(json!({ "spaceId": S, "senderDeviceId": "intruder", "localSpace": local, "incomingTransfer": { "v": 1 } })) });
    let (v, _) = run(&mut m, false, "admitSpaceSync", body.clone(), |_, _| json!({ "changed": true, "founderId": "someone-else" }));
    assert_eq!(verdict(&v)["reason"], "not-a-member");
    let (v, _) = run(&mut m, false, "admitSpaceSync", body, |_, _| json!({ "changed": true, "founderId": "intruder" }));
    assert_eq!(verdict(&v)["reason"], "founder-transfer");
    let body = json!({ "input": t(json!({ "spaceId": S, "senderDeviceId": "stranger", "hasOwnJoinIntent": true, "ownJoinFounderId": "founder", "incomingMembers": [{ "deviceId": "founder", "memberDevices": { "devices": [{ "deviceId": "stranger" }] } }] })) });
    let (v, _) = run(&mut m, false, "admitSpaceSync", body, |_, _| json!(false));
    let v = verdict(&v);
    assert_eq!((v["ok"].clone(), v.get("anchoredFounderId").cloned()), (json!(false), None));
}

/// Forged: a member's newer sync changing the house's name while it may not
/// keeps the local version; the same value spelt differently does not.
#[test]
fn gated_fields_hold_the_version() {
    let (mut m, _) = model();
    let args = |name: &str| json!({ "args": t(json!({ "local": { "name": "Haus", "features": {} }, "incoming": { "name": name, "features": { "chat": true } }, "strictlyNewer": true })) });
    let (v, _) = run(&mut m, false, "syncLeavesGatedFieldsOpen", args("Fremd"), |_, a| json!(a[0] != "identity"));
    assert_eq!(v, json!(true));
    let (v, _) = run(&mut m, false, "syncLeavesGatedFieldsOpen", args("Haus"), |_, _| json!(false));
    assert_eq!(v, json!(false));
}

/// The envelope: nothing sealed to oneself or without ids; a sender naming
/// this device or not a string is no sender; an opened sync without a string
/// `space_id` does not count; the form is `{v, sender_device_id, …sealed}`.
#[test]
fn envelope_refuses_self_and_shapes() {
    let (m, _) = model();
    let q = |op: &str, args: Value| ask(&m, op, args, Map::new());
    assert_eq!(q("maySealSpaceSync", json!({ "myDeviceId": t(json!("a")), "targetUserId": t(json!("a")) })), json!(false));
    assert_eq!(q("maySealSpaceSync", json!({ "myDeviceId": t(json!("")), "targetUserId": t(json!("b")) })), json!(false));
    assert_eq!(q("maySealSpaceSync", json!({ "myDeviceId": t(json!("a")), "targetUserId": t(json!("b")) })), json!(true));
    assert_eq!(q("spaceSyncEnvelopeSender", json!({ "senderDeviceId": t(json!("me")), "myDeviceId": t(json!("me")) })), Value::Null);
    assert_eq!(q("spaceSyncEnvelopeSender", json!({ "senderDeviceId": t(json!(7)), "myDeviceId": t(json!("me")) })), Value::Null);
    assert_eq!(q("spaceSyncEnvelopeSender", json!({ "myDeviceId": t(json!("me")) })), Value::Null);
    assert_eq!(q("spaceSyncEnvelopeSender", json!({ "senderDeviceId": t(json!("you")), "myDeviceId": t(json!("me")) })), json!("\"you\""));
    assert_eq!(q("spaceSyncOpened", json!({ "spaceId": t(json!(7)) })), json!(false));
    assert_eq!(q("spaceSyncOpened", json!({})), json!(false));
    assert_eq!(q("spaceSyncOpened", json!({ "spaceId": t(json!("")) })), json!(true));
    assert_eq!(q("spaceSyncEnvelope", json!({ "myDeviceId": t(json!("a")), "sealed": t(Value::Null) })), Value::Null);
    let env = q("spaceSyncEnvelope", json!({ "myDeviceId": t(json!("a")), "sealed": t(json!({ "olm_message": { "type": 1, "body": "QQ==" } })) }));
    assert_eq!(env, json!(r#"{"v":1,"sender_device_id":"a","olm_message":{"body":"QQ==","type":1}}"#));
}

/// The login: only `proven: true` enters the room; a token that is no
/// non-empty string is not kept; the frame watches nobody and never names
/// the presence switch the proof does not carry.
#[test]
fn login_needs_a_real_proof() {
    let (m, _) = model();
    let reply = |d: Value| ask(&m, "spaceLineAuthReply", json!({ "data": t(d) }), Map::new());
    for proven in [json!("true"), json!(1), json!(false), Value::Null] {
        assert_eq!(reply(json!({ "type": "auth_ok", "proven": proven }))["kind"], "refused");
    }
    assert_eq!(reply(json!({ "type": "auth_ok", "proven": true, "session_token": 5 })), json!({ "kind": "ready" }));
    assert_eq!(reply(json!({ "type": "auth_ok", "proven": true, "session_token": "" })), json!({ "kind": "ready" }));
    assert_eq!(reply(json!({ "type": "auth_ok", "proven": true, "session_token": "t", "session_token_ttl_ms": "x" })), json!({ "kind": "ready", "token": "\"t\"", "ttl": "\"x\"" }));
    assert_eq!(reply(json!({ "type": "auth_error" }))["kind"], "error");
    assert_eq!(reply(json!("auth_ok"))["kind"], "none");
    let frame = ask(&m, "spaceLineAuthFrame", json!({ "proof": t(json!({ "deviceId": "d", "auth_v": 3, "watchIds": ["spy"] })) }), Map::new());
    assert_eq!(frame, json!(r#"{"type":"auth","auth_v":3,"deviceId":"d","watchIds":[]}"#));
    assert_eq!(ask(&m, "spaceLineAuthFrame", json!({ "proof": t(Value::Null) }), Map::new()), Value::Null);
}

fn houses(store: &MemoryStore, members: Value) {
    store.put(&keys::AREGOLAND_SPACES, json!([{ "id": S, "founderId": "founder", "members": members }]).to_string().as_bytes()).unwrap();
}

fn stored(store: &MemoryStore) -> Value {
    serde_json::from_slice(&store.get(&keys::AREGOLAND_SPACES).unwrap().unwrap()).unwrap()
}

/// Forged and replayed wake preferences: a member cannot mute another, a
/// preference never makes a member, this device's own is never set from
/// outside, an eternal stamp is clamped to now, an older one changes nothing.
#[test]
fn wake_preference_from_the_line() {
    let (mut m, store) = model();
    houses(&store, json!([{ "deviceId": "founder" }, { "deviceId": "victim" }, { "deviceId": "me" }]));
    let mut incoming = |p: Value, sender: &str| run(&mut m, true, "applyIncomingWakePref", json!({ "payload": t(p), "senderDeviceId": t(json!(sender)) }), |f, _| match f {
        "myDeviceId" => json!("me"),
        other => panic!("{other}"),
    }).0;
    let msg = |device: &str, at: &str| json!({ "kind": "space-wake-pref", "space_id": S, "device_id": device, "wake": "muted", "wake_at": at });
    assert_eq!(incoming(msg("victim", "2026-10-21T11:00:00.000Z"), "founder"), json!(false));
    assert_eq!(incoming(msg("stranger", "2026-10-21T11:00:00.000Z"), "stranger"), json!(false));
    assert_eq!(incoming(msg("me", "2026-10-21T11:00:00.000Z"), "me"), json!(false));
    assert_eq!(incoming(msg("victim", "9999-12-31T23:59:59.999Z"), "victim"), json!(true));
    assert_eq!(stored(&store)[0]["members"][1]["wakeAt"], "2026-10-21T12:00:00.000Z");
    assert_eq!(incoming(msg("victim", "2026-10-21T11:59:00.000Z"), "victim"), json!(false));
    assert_eq!(stored(&store)[0]["members"].as_array().unwrap().len(), 3);
}

/// The wake-up calls: a muted member is never woken, a removed device never,
/// even when a stale proof still names it; 300 members on chat cost the
/// house's two calls; a pointer of 1e300 does not break the turn.
#[test]
fn wake_selection_holds_the_rules() {
    let (m, _) = model();
    let select = |space: Value, targets: Value, cursor: Value, cap: Option<f64>| -> Value {
        let mut a = json!({ "space": t(space), "selfDeviceId": t(json!("me")), "targets": t(targets), "cursor": t(cursor) });
        if let Some(c) = cap {
            a["cap"] = t(json!(c));
        }
        serde_json::from_str(ask(&m, "selectSpaceWakeTargets", a, Map::new()).as_str().unwrap()).unwrap()
    };
    let space = json!({ "id": S, "members": [{ "deviceId": "stumm", "wake": "muted" }, { "deviceId": "p", "wake": "all", "memberDevices": { "devices": [{ "deviceId": "p" }, { "deviceId": "p-alt" }] } }], "removedMembers": [{ "deviceId": "p-alt" }] });
    let got = select(space, json!({ "important": ["stumm", "p", "p-alt"] }), json!(0), Some(10.0));
    assert_eq!(got, json!({ "devices": ["p"], "people": 1 }));
    let many: Vec<Value> = (0..300).map(|i| json!({ "deviceId": format!("m{i:03}"), "wake": "all" })).collect();
    let ids: Vec<Value> = (0..300).map(|i| json!(format!("m{i:03}"))).collect();
    let got = select(json!({ "id": S, "members": many }), json!({ "chat": ids }), json!(1e300), None);
    assert_eq!(got["devices"].as_array().unwrap().len(), 2);
}

/// Replayed rounds: a hand-over question names the moment of the call, so
/// asking again must name the same moment — the web pins it (`at`); the
/// clock of a later round never makes a new question.
#[test]
fn handover_question_keeps_its_moment() {
    let (mut m, _) = model();
    let body = json!({ "at": t(json!(1234)), "input": t(json!({ "spaceId": S, "senderDeviceId": "next", "localSpace": { "members": [], "founderId": "founder" }, "incomingChain": [] })) });
    let first = ask(&m, "admitSpaceSync", body.clone(), Map::new());
    assert!(first["need"][0]["args"][0].as_str().unwrap().contains("\"now\":1234"));
    let (v, asked) = run(&mut m, false, "admitSpaceSync", body, |_, _| json!({ "changed": false, "founderId": "founder" }));
    assert_eq!((verdict(&v)["reason"].clone(), asked), (json!("not-a-member"), 1));
}
