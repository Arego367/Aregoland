//! Attacks on card 6's house traffic (4009c,
//! `core/src/cards/house/server/traffic.rs`): what a dead house, a missing
//! session, a stuffed device list, a hostile server or odd moments can make
//! the core send.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const AT: i64 = 1_792_584_000_000;
const ME: &str = "1fb21870d61a349ff2c0b1d3";
const FOUNDER: &str = "2ac31981e72b45a003d1c2e4";

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| AT) };
    (AppModel::new(cx), store)
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

/// One op until it answers (`act`: the last round as an action); returns the answer and the needs asked.
fn ask(m: &mut AppModel, op: &str, args: Value, act: bool, mut web: impl FnMut(&str, &[Value]) -> Value) -> (Value, Vec<(String, Vec<Value>)>) {
    let mut seen = vec![];
    let mut answers = Map::new();
    let mut base = args.as_object().unwrap().clone();
    base.insert("at".into(), json!(AT.to_string()));
    for _ in 0..64 {
        let mut q = base.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ "server": q })).unwrap_or_else(|e| panic!("{op}: {e:?}"));
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let f = n["fn"].as_str().unwrap().to_string();
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).expect("JSON text")).unwrap_or(Value::Null)).collect();
                    let v = web(&f, &a);
                    seen.push((f, a));
                    answers.insert(n["key"].as_str().unwrap().into(), v);
                }
            }
            _ => {
                let out = if act {
                    let mut q = base.clone();
                    q.insert("op".into(), json!(op));
                    q.insert("answers".into(), Value::Object(answers));
                    m.act(Card::House, json!({ "server": q })).unwrap()
                } else {
                    done
                };
                return (out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null), seen);
            }
        }
    }
    panic!("{op}: still asking")
}

fn reply(status: u16, body: Value) -> Value {
    json!({ "status": status, "text": body.to_string() })
}


/// What the core sent: (fn, the request's body as a value) for every fetch and post.
fn sent(seen: &[(String, Vec<Value>)]) -> Vec<(String, Value)> {
    seen.iter()
        .filter(|(f, _)| f == "fetch" || f == "post")
        .map(|(f, a)| {
            let req: Value = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
            (f.clone(), serde_json::from_str(req["body"].as_str().unwrap_or("null")).unwrap_or(Value::Null))
        })
        .collect()
}

fn web(server: Value, dead: bool) -> impl FnMut(&str, &[Value]) -> Value {
    move |f, a| match f {
        "dead" => json!(dead),
        "seal" => json!({ "to": a[0] }),
        "sign" => json!("c2ln"),
        "fetch" => server.clone(),
        "post" => json!(true),
        _ => Value::Null,
    }
}

fn sync_args(target: &str, opts: Value) -> Value {
    json!({ "spaceId": t(json!("s1")), "targetUserId": t(json!(target)), "opts": t(opts), "myId": t(json!(ME)), "token": t(json!("tok")) })
}

fn lay_house(store: &MemoryStore, devices: Value) {
    let houses = json!([{ "id": "s1", "members": [{ "deviceId": ME }, { "deviceId": "m", "memberDevices": { "devices": devices } }] }]);
    store.put(&keys::AREGOLAND_SPACES, houses.to_string().as_bytes()).unwrap();
}

#[test]
fn a_dead_house_seals_and_sends_nothing() {
    let (mut m, store) = rig();
    lay_house(&store, json!([{ "deviceId": "a" }]));
    let (out, seen) = ask(&mut m, "sendSpaceSync", sync_args("m", json!({ "notice": true })), false, web(reply(200, json!({})), true));
    assert_eq!(out, json!({ "ok": false, "reason": "rejected" }));
    assert!(seen.iter().all(|(f, _)| f == "dead"), "{seen:?}");
}

#[test]
fn without_a_seal_nothing_goes_out_in_the_clear() {
    let (mut m, _) = rig();
    let (out, seen) = ask(&mut m, "sendSpaceSync", sync_args(FOUNDER, json!(null)), false, |f, _| if f == "fetch" { reply(200, json!({})) } else { Value::Null });
    assert_eq!(out["reason"], "no_session");
    assert!(sent(&seen).is_empty(), "{seen:?}");
    // No own id: not even a seal is asked.
    let (out, seen) = ask(&mut m, "sendSpaceSync", json!({ "spaceId": t(json!("s1")), "targetUserId": t(json!(FOUNDER)), "myId": t(json!("")) }), false, web(reply(200, json!({})), false));
    assert_eq!(out["reason"], "no_session");
    assert!(!seen.iter().any(|(f, _)| f == "seal" || f == "fetch"), "{seen:?}");
}

#[test]
fn the_fan_out_reaches_each_further_device_once_never_the_target_or_me() {
    let (mut m, store) = rig();
    let mut devices: Vec<Value> = (0..50).map(|i| json!({ "deviceId": format!("d{}", i % 7) })).collect();
    devices.extend([json!({ "deviceId": "m" }), json!({ "deviceId": ME }), json!({ "deviceId": "" }), json!({ "deviceId": 5 }), json!(null)]);
    lay_house(&store, Value::Array(devices));
    let (out, seen) = ask(&mut m, "sendSpaceSync", sync_args("m", json!(null)), false, web(reply(200, json!({})), false));
    assert_eq!(out, json!({ "ok": true }));
    let posts: Vec<String> = sent(&seen).into_iter().filter(|(f, _)| f == "post").map(|(_, b)| b["target_user_id"].as_str().unwrap().to_string()).collect();
    let mut want: Vec<String> = (0..7).map(|i| format!("d{i}")).collect();
    let mut got = posts.clone();
    got.sort();
    want.sort();
    assert_eq!(got, want);
    // noFanout: the addressed device alone.
    let (_, seen) = ask(&mut m, "sendSpaceSync", sync_args("m", json!({ "noFanout": true })), false, web(reply(200, json!({})), false));
    assert_eq!(sent(&seen).iter().filter(|(f, _)| f == "post").count(), 0);
}

#[test]
fn the_marks_ride_only_when_asked() {
    let (mut m, _) = rig();
    for (opts, notice, report) in [(json!(null), false, false), (json!({ "notice": true }), true, false), (json!({ "report": 1 }), false, true), (json!({ "notice": 0, "report": "" }), false, false)] {
        let (_, seen) = ask(&mut m, "sendSpaceSync", sync_args(FOUNDER, opts.clone()), false, web(reply(200, json!({})), false));
        let body = &sent(&seen)[0].1;
        assert_eq!(body.get("notice").is_some(), notice, "{opts}");
        assert_eq!(body.get("report").is_some(), report, "{opts}");
        assert!(body.get("payload").is_none() && body["enc"].is_object(), "only the envelope: {body}");
    }
}

#[test]
fn a_hostile_soft_block_is_only_text() {
    let (mut m, _) = rig();
    let evil = json!({ "error": "soft_blocked", "scope": { "toString": "x" }, "scope_target": [1, [2, 3]], "expires_at": 1e300, "reason": "<script>" });
    let (out, _) = ask(&mut m, "sendSpaceSync", sync_args(FOUNDER, json!(null)), false, web(reply(403, evil), false));
    let sb = &out["softBlock"];
    for k in ["scope", "scope_target", "expires_at", "reason"] {
        assert!(sb[k].is_string(), "{k}: {sb}");
    }
    assert_eq!(sb["scope"], "[object Object]");
    // A soft block claimed on an ok answer is an ok.
    let (out, _) = ask(&mut m, "sendSpaceSync", sync_args(FOUNDER, json!(null)), false, web(reply(200, json!({ "error": "soft_blocked" })), false));
    assert_eq!(out, json!({ "ok": true }));
}

#[test]
fn the_founder_ask_needs_a_token_and_never_goes_to_myself() {
    let (mut m, _) = rig();
    let base = |requester: &str, token: Option<&str>| {
        let mut a = json!({ "spaceId": t(json!("s1")), "founderId": t(json!(FOUNDER)), "requesterId": t(json!(requester)) });
        if let Some(tk) = token {
            a["token"] = t(json!(tk));
        }
        a
    };
    for (args, want_sent) in [(base(ME, None), false), (base(FOUNDER, Some("tok")), false), (base("", Some("tok")), false), (base(ME, Some("tok")), true)] {
        let (out, seen) = ask(&mut m, "requestSpaceSyncFromFounder", args, false, web(reply(200, json!({})), false));
        assert_eq!(sent(&seen).len(), usize::from(want_sent));
        assert_eq!(out, json!(want_sent));
        if want_sent {
            let body = &sent(&seen)[0].1;
            assert!(body.get("timestamp").is_none() && body.get("signature").is_none(), "token only: {body}");
        }
    }
}

#[test]
fn the_open_gate_never_asks_twice_within_five_minutes() {
    let (mut m, _) = rig();
    let mut last: Option<f64> = None;
    let mut asks = vec![];
    let mut now = 1_000_000.0_f64;
    for i in 0..200u32 {
        now += f64::from((i * 7919) % 120_000);
        let mut a = json!({ "spaceId": t(json!("s1")), "founderId": t(json!(FOUNDER)), "now": t(json!(now)) });
        if let Some(l) = last {
            a["last"] = t(json!(l));
        }
        let (out, _) = ask(&mut m, "askHouseStateOnOpen", a, false, |_, _| Value::Null);
        if out == json!(true) {
            last = Some(now);
            asks.push(now);
        }
    }
    assert!(asks.windows(2).all(|w| w[1] - w[0] >= 300_000.0), "{asks:?}");
    assert!(asks.len() > 1);
}

#[test]
fn a_reader_list_without_a_signature_stays_home_and_its_hash_binds_the_readers() {
    let (mut m, _) = rig();
    let args = |readers: Value| json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "acls": t(json!([{ "channel_id": "c", "reader_ids": readers }])), "version": t(json!(1)), "key": t(json!({ "kty": "EC" })), "token": t(json!("tok")) });
    let (out, seen) = ask(&mut m, "publishSpaceChannelAcl", args(json!(["a"])), false, |f, _| if f == "fetch" { reply(200, json!({})) } else { Value::Null });
    assert_eq!(out, json!(false));
    assert!(sent(&seen).is_empty());
    let canonical = |readers: Value, m: &mut AppModel| {
        let (_, seen) = ask(m, "publishSpaceChannelAcl", args(readers), false, web(reply(200, json!({})), false));
        seen.iter().find(|(f, _)| f == "sign").map(|(_, a)| a[0].as_str().unwrap().to_string()).unwrap()
    };
    let one = canonical(json!(["a"]), &mut m);
    assert_ne!(one, canonical(json!(["a", "b"]), &mut m));
    assert_eq!(one, canonical(json!(["a"]), &mut m));
}

#[test]
fn random_answers_never_break_an_op() {
    let answers = [json!(null), json!(true), json!(7), json!("x"), json!([]), json!({}), reply(500, json!(null)), json!({ "status": "x" })];
    for (i, a) in answers.iter().enumerate() {
        let (mut m, store) = rig();
        lay_house(&store, json!([{ "deviceId": "a" }]));
        let w = |_: &str, _: &[Value]| a.clone();
        ask(&mut m, "sendSpaceSync", sync_args("m", json!(null)), false, w);
        ask(&mut m, "requestSpaceSyncFromFounder", json!({ "spaceId": t(json!("s1")), "founderId": t(json!(FOUNDER)), "requesterId": t(json!(ME)), "token": t(json!("tok")) }), false, w);
        ask(&mut m, "publishSpaceChannelAcl", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "acls": t(json!(i)), "version": t(json!(i)) }), false, w);
        ask(&mut m, "eventVisibilityOf", json!({ "post": t(a.clone()) }), false, w);
        ask(&mut m, "eventVisibilityFlags", json!({ "visibility": t(a.clone()) }), false, w);
    }
}
