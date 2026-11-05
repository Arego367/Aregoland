//! Attacks on the ring and key rules of the group call and the house call's
//! guest line (4014a, `core/src/cards/house/call_ring.rs`). A ring and a key
//! arrive over a 1:1 line from anyone who knows my Arego-ID; the group they
//! name may be one a stranger founded and wrote me into, the member they
//! claim may be someone else, the call they name may be over or another
//! house's, and the lists they ride on may be huge. None of it may ring me,
//! file a key or take the guest line.

use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const OWNER: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const PEER: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
const STRANGER: &str = "d1d1d1d1d1d1d1d1d1d1d1d1";
const G: &str = "group-0123456789abcdef01234567";

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

/// One query; the other cards answer from `facts` (a pair not listed is `false`).
fn ask(m: &AppModel, op: &str, args: Value, facts: Value) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = Map::new();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        let out = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = out.get("need").and_then(Value::as_array) else {
            return Ok(match out {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                other => other,
            });
        };
        for n in need {
            let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())).collect();
            let key = if a.len() == 1 { a[0].clone() } else { Value::Array(a) };
            let f = n["fn"].as_str().unwrap();
            let yes = facts.get(f).and_then(Value::as_array).is_some_and(|t| t.contains(&key));
            // `unknown` is the one rule that answers yes by default.
            answers.insert(n["key"].as_str().unwrap().into(), json!(if f == "unknown" { !yes } else { yes }));
        }
    }
    panic!("{op}: still asking");
}

fn group(members: Value, meta: Value) -> Value {
    json!({ "groupId": G, "myDeviceId": ME, "meta": meta, "members": members, "own": [ME] })
}

fn ring(peer: &str, members: Value, meta: Value, facts: Value) -> Value {
    let mut a = group(members, meta);
    a["peerId"] = json!(peer);
    ask(&model(), "groupRingRefusal", a, facts).unwrap()
}

fn m(id: &str, role: &str) -> Value {
    json!({ "deviceId": id, "role": role })
}

/// A stranger founds a real group, writes me in and rings: it stays out.
#[test]
fn a_strangers_group_does_not_ring() {
    let members = json!([m(STRANGER, "owner"), m(ME, "member")]);
    assert_eq!(ring(STRANGER, members.clone(), json!({ "name": "x" }), json!({})), json!("gruender-kein-kontakt"));
    // The arrival record counts only as exactly `true`, never a forged look-alike.
    for forged in [json!("true"), json!(1), json!({ "byContact": true }), json!([true])] {
        assert_eq!(ring(STRANGER, members.clone(), json!({ "arrival": { "byContact": forged } }), json!({})), json!("gruender-kein-kontakt"), "{forged}");
    }
    // An owner spelled otherwise, or claimed as an admin, founds nothing.
    for role in ["OWNER", "Owner", "admin", "founder", " owner"] {
        let members = json!([m(OWNER, role), m(ME, "member"), m(PEER, "member")]);
        assert_eq!(ring(PEER, members, json!({}), json!({ "unknown": [[OWNER, ME]] })), json!("kein-gruender-in-liste"), "{role}");
    }
    // The same group, founded by a contact: it rings — but only from a member.
    let known = json!({ "unknown": [[STRANGER, ME]] });
    assert_eq!(ring(STRANGER, members.clone(), json!({}), known.clone()), Value::Null);
    assert_eq!(ring(PEER, members, json!({}), known), json!("absender-nicht-in-liste"));
}

/// A peer who claims a member's place without being proven its account stays out.
#[test]
fn a_forged_member_does_not_ring() {
    let members = json!([m(OWNER, "owner"), m(ME, "member"), m(PEER, "member")]);
    let known = json!({ "unknown": [[OWNER, ME]] });
    assert_eq!(ring(STRANGER, members.clone(), json!({}), known.clone()), json!("absender-nicht-in-liste"));
    // Proven for another member pair, not for this peer.
    assert_eq!(ring(STRANGER, members.clone(), json!({}), json!({ "unknown": [[OWNER, ME]], "accountProven": [[STRANGER, PEER]] })), json!("absender-nicht-in-liste"));
    assert_eq!(ring(STRANGER, members.clone(), json!({}), json!({ "unknown": [[OWNER, ME]], "accountProven": [[PEER, STRANGER]] })), Value::Null);
    // Blocked wins over everything, even as the founder.
    assert_eq!(ring(OWNER, members, json!({}), json!({ "unknown": [[OWNER, ME]], "blocked": [OWNER] })), json!("blockiert"));
}

/// A ring after I removed the group, or after I was taken out, is a replay of a group gone.
#[test]
fn a_ring_into_a_group_gone_stays_out() {
    let members = json!([m(OWNER, "owner"), m(ME, "member"), m(PEER, "member")]);
    let base = json!({ "unknown": [[OWNER, ME]] });
    assert_eq!(ring(PEER, members.clone(), json!({}), base.clone()), Value::Null);
    assert_eq!(ring(PEER, members.clone(), json!({}), json!({ "unknown": [[OWNER, ME]], "removed": [G] })), json!("gruppe-entfernt"));
    assert_eq!(ring(PEER, members.clone(), json!({}), json!({ "unknown": [[OWNER, ME]], "ended": [[G, ME]] })), json!("mitgliedschaft-beendet"));
    assert_eq!(ring(PEER, members, Value::Null, base.clone()), json!("gruppe-nicht-hier"));
    // My entry gone from the list.
    assert_eq!(ring(PEER, json!([m(OWNER, "owner"), m(PEER, "member")]), json!({}), base), json!("ich-nicht-in-liste"));
}

/// Ids that are no group, or no text at all, never reach the group's rules.
#[test]
fn foreign_ids_are_refused() {
    let members = json!([m(OWNER, "owner"), m(ME, "member"), m(PEER, "member")]);
    let base = json!({ "unknown": [[OWNER, ME]] });
    for gid in [json!("space-1"), json!("room-x"), json!("GROUP-abc"), json!("ｇroup-abc"), json!("")] {
        let mut a = group(members.clone(), json!({}));
        a["groupId"] = gid.clone();
        a["peerId"] = json!(PEER);
        let r = ask(&model(), "groupRingRefusal", a, base.clone()).unwrap();
        assert!(r == json!("keine-gruppen-kennung") || r == json!("ohne-gruppe"), "{gid}: {r}");
    }
    for gid in [json!(5), json!(null), json!([G]), json!({ "id": G })] {
        let mut a = group(members.clone(), json!({}));
        a["groupId"] = gid.clone();
        a["peerId"] = json!(PEER);
        assert_eq!(ask(&model(), "groupRingRefusal", a, base.clone()).unwrap(), json!("ohne-gruppe"), "{gid}");
    }
}

/// A key for a call that is not the one running here, or from someone who is no guest, is never filed.
#[test]
fn a_foreign_or_replayed_house_key_is_not_filed() {
    let call = json!({ "spaceId": "space-1", "guestIds": [PEER], "asGuest": false });
    let route = |call: &Value, channel: &str, sender: &str| ask(&model(), "houseCallKeyRouteIn", json!({ "call": call, "channelId": channel, "senderDeviceId": sender, "now": 1_000_000 }), json!({})).unwrap();
    assert_eq!(route(&call, "call:space-1", PEER)["route"], json!("file"));
    // Another house's call, a channel spelled otherwise, a call that is over.
    for channel in ["call:space-2", "call:space-1 ", "Call:space-1", "space-1", "call:space-1\u{0}", "call:group:space-1"] {
        assert_eq!(route(&call, channel, PEER)["route"], json!("drop"), "{channel}");
    }
    assert_eq!(route(&Value::Null, "call:space-1", PEER)["route"], json!("drop"));
    // A member of this call who is no guest waits — and never more than 30 seconds.
    let parked = route(&call, "call:space-1", STRANGER);
    assert_eq!(parked, json!({ "route": "park", "until": 1_030_000 }));
    let fates = |now: i64, call: &Value| ask(&model(), "parkedKeyFates", json!({ "call": call, "parked": [[STRANGER, { "channelId": "call:space-1", "until": 1_030_000 }]], "now": now }), json!({})).unwrap();
    assert_eq!(fates(1_020_000, &call), json!([[STRANGER, "keep"]]));
    let named = json!({ "spaceId": "space-1", "guestIds": [PEER, STRANGER], "asGuest": false });
    assert_eq!(fates(1_020_000, &named), json!([[STRANGER, "file"]]));
    assert_eq!(fates(1_030_001, &named), json!([[STRANGER, "drop"]]));
    // The call changed to another house: the waiting key does not follow it.
    let other = json!({ "spaceId": "space-2", "guestIds": [STRANGER], "asGuest": false });
    assert_eq!(fates(1_020_000, &other), json!([[STRANGER, "keep"]]));
}

/// A received key routes by its channel's exact prefix; nothing else in it decides.
#[test]
fn a_key_routes_by_its_channel_only() {
    let route = |msg: Value| ask(&model(), "groupCallKeyRoute", json!({ "msg": msg }), json!({})).unwrap();
    assert_eq!(route(json!({ "channelId": "call:group:ab" })), json!("group"));
    for c in [json!("call:groupab"), json!("call:GROUP:ab"), json!(" call:group:ab"), json!("call:group")] {
        assert_eq!(route(json!({ "channelId": c, "_t": "group_call_key" })), json!("house"), "{c}");
    }
    for c in [json!(5), json!(null), json!(["call:group:ab"]), json!({ "c": 1 })] {
        assert_eq!(route(json!({ "channelId": c })), json!("drop"), "{c}");
    }
    // The filed record takes four fields; whatever else the message carried stays behind.
    let rec = ask(&model(), "receivedGroupCallKey", json!({ "msg": { "channelId": "call:group:ab", "senderDeviceId": PEER, "keyBase64": "k", "admin": true, "__proto__": { "x": 1 } }, "receivedAt": "t" }), json!({})).unwrap();
    assert_eq!(rec, json!({ "senderDeviceId": PEER, "channelId": "call:group:ab", "keyBase64": "k", "receivedAt": "t" }));
}

/// My key goes to nobody empty and never to myself; my name only where the rule allows it.
#[test]
fn the_own_key_and_name_go_only_where_they_may() {
    let plan = |peers: Value, facts: Value| ask(&model(), "groupCallKeyPlan", json!({ "channelId": "call:group:ab", "myDeviceId": ME, "peerIds": peers, "own": { "keyBase64": "k", "generatedAt": "t" } }), facts).unwrap();
    let out = plan(json!([ME, "", null, PEER, STRANGER]), json!({ "mayCarry": [PEER] }));
    let to: Vec<&Value> = out.as_array().unwrap().iter().map(|e| &e["to"]).collect();
    assert_eq!(to, vec![&json!(PEER), &json!(STRANGER)]);
    assert_eq!(out[0]["name"], json!("own"));
    assert_eq!(out[1]["name"], json!("none"));
    assert!(out[0]["msg"].get("senderName").is_none());
    // A profile sends its nickname to everyone, never the person's own name.
    let out = plan(json!([PEER, STRANGER]), json!({ "further": [ME], "mayCarry": [PEER] }));
    assert!(out.as_array().unwrap().iter().all(|e| e["name"] == json!("as")));
}

/// Huge lists stay linear.
#[test]
fn over_long_input_is_bounded() {
    let mut members: Vec<Value> = (0..100_000).map(|i| m(&format!("{i:024x}"), "member")).collect();
    members.push(m(OWNER, "owner"));
    members.push(m(ME, "member"));
    let t = Instant::now();
    let r = ring(STRANGER, Value::Array(members.clone()), json!({}), json!({ "unknown": [[OWNER, ME]] }));
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
    assert_eq!(r, json!("absender-nicht-in-liste"));
    // A thousand owners, none a contact.
    let owners: Vec<Value> = (0..1000).map(|i| m(&format!("o{i}"), "owner")).chain([m(ME, "member")]).collect();
    let t = Instant::now();
    assert_eq!(ring(STRANGER, Value::Array(owners), json!({}), json!({})), json!("gruender-kein-kontakt"));
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
    // Ten thousand peers for the key, a megabyte of id.
    let peers: Vec<Value> = (0..10_000).map(|i| json!(format!("p{i}"))).collect();
    let out = ask(&model(), "groupCallKeyPlan", json!({ "channelId": "c", "myDeviceId": ME, "peerIds": peers, "own": { "keyBase64": "k", "generatedAt": "t" } }), json!({})).unwrap();
    assert_eq!(out.as_array().unwrap().len(), 10_000);
    let big = "x".repeat(1 << 20);
    assert_eq!(ask(&model(), "isGroupCallSpaceId", json!({ "id": big }), json!({})).unwrap(), json!(false));
}
