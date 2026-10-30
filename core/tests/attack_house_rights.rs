//! Card 6's small rights under attack (4010a): what a foreign, forged,
//! replayed or over-long input can and cannot reach through the JSON face —
//! the reader lists a founder publishes, the sender check of a circle
//! message, the admission ticket, the ban calls and the guardians of a child.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

/// A JSON value as the argument text the adapter hands over.
fn t(v: Value) -> Value {
    json!(v.to_string())
}

/// One query of a part, the web's answers given by `answer(fn, args)`.
fn ask(part: &str, op: &str, args: Value, answer: &mut dyn FnMut(&str, &[Value]) -> Value) -> Value {
    let m = model();
    let mut answers = Map::new();
    for _ in 0..64 {
        let mut q = args.as_object().unwrap().clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ part: q })).expect("the core answers");
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)).collect();
                    answers.insert(n["key"].as_str().unwrap().into(), answer(n["fn"].as_str().unwrap(), &a));
                }
            }
            _ => return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null),
        }
    }
    panic!("{op}: still asking")
}

fn rights(op: &str, args: Value, answer: &mut dyn FnMut(&str, &[Value]) -> Value) -> Value {
    ask("rights", op, args, answer)
}

fn none(f: &str, _: &[Value]) -> Value {
    panic!("nothing to ask, asked {f}")
}

fn readers<'a>(lists: &'a Value, channel: &str) -> Vec<&'a str> {
    lists.as_array().unwrap().iter().find(|l| l["channel_id"] == channel).unwrap()["reader_ids"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect()
}

#[test]
fn a_delegate_grant_or_a_role_named_like_a_built_in_never_moderates() {
    let space = json!({
        "id": "s", "founderId": "f",
        "members": [
            { "deviceId": "f", "role": "founder" },
            { "deviceId": "d", "role": "Mod", "roleGrant": { "issuer_id": "a" } },
            { "deviceId": "fake-admin", "role": "admin" },
            { "deviceId": "g", "role": "guest" },
            { "deviceId": "m", "role": "Mod" }
        ],
        "channels": [],
        "customRoles": [
            { "name": "Mod", "permissions": { "moderateBlocks": true } },
            { "name": "admin", "permissions": { "moderateBlocks": true } },
            { "name": "guest", "permissions": { "moderateBlocks": true } }
        ]
    });
    // The matrix answers something truthy that is not `true`: no admin switch.
    let lists = rights("founderAcls", json!({ "space": t(space) }), &mut |f, a| {
        assert_eq!((f, a[0].as_str()), ("adminAllows", Some("moderateBlocks")));
        json!("true")
    });
    assert_eq!(readers(&lists, "__moderate__"), vec!["f", "m"]);
    assert_eq!(readers(&lists, "__helper__"), vec!["f", "fake-admin"]);
}

#[test]
fn an_excluded_member_stays_out_with_every_own_device() {
    // The exclusion falls on the member (1221): its second device is not read in.
    let members = json!([{ "deviceId": "l1", "role": "Lehrer", "memberDevices": { "devices": [{ "deviceId": "l2" }] } }, { "deviceId": "m", "role": "Lehrer" }]);
    let channels = json!([{ "id": "c", "readRoles": ["Lehrer"], "excludedMemberIds": ["l1"] }, { "id": "d", "readRoles": ["Lehrer"], "excludedMemberIds": "l1" }]);
    let out = rights("restrictedChannelAcls", json!({ "members": t(members), "channels": t(channels) }), &mut none);
    assert_eq!(out[0]["reader_ids"], json!(["m"]));
    // An exclusion list that is a string still searches itself.
    assert_eq!(out[1]["reader_ids"], json!(["m"]));
}

#[test]
fn a_forged_sender_never_writes_into_a_circle() {
    let base = |peer: Value, sender: Value| json!({ "transportPeer": t(peer), "senderDeviceId": t(sender), "priorMembers": t(json!([{ "deviceId": "a" }])) });
    for (peer, sender) in [(json!("b"), json!("a")), (Value::Null, json!("a")), (json!("a"), json!("")), (json!(""), json!(""))] {
        assert_eq!(rights("messageGuard", base(peer.clone(), sender.clone()), &mut none), json!(false), "{peer} {sender}");
    }
    // The line binding stays exact even when the caller's own mapping says yes.
    let mut asked = 0;
    let out = rights("messageGuard", json!({ "transportPeer": t(json!("b")), "senderDeviceId": t(json!("a")), "priorMembers": t(json!([{ "deviceId": "a" }])), "matches": t(json!(true)) }), &mut |_, _| {
        asked += 1;
        json!(true)
    });
    assert_eq!((out, asked), (json!(false), 0));
}

#[test]
fn a_removed_member_cannot_bootstrap_his_way_back() {
    // A known circle ignores the list the message brought.
    let out = rights("messageGuard", json!({ "transportPeer": t(json!("x")), "senderDeviceId": t(json!("x")), "priorMembers": t(json!([{ "deviceId": "a" }])), "broughtMembers": t(json!([{ "deviceId": "x" }])) }), &mut none);
    assert_eq!(out, json!(false));
    // A barred bootstrap refuses an empty authority however the list reads.
    let out = rights("messageGuard", json!({ "transportPeer": t(json!("x")), "senderDeviceId": t(json!("x")), "priorMembers": t(json!([])), "broughtMembers": t(json!([{ "deviceId": "x" }])), "allowBootstrap": t(json!(false)) }), &mut none);
    assert_eq!(out, json!(false));
    // A brought list that is no list counts as none.
    let out = rights("messageGuard", json!({ "transportPeer": t(json!("x")), "senderDeviceId": t(json!("x")), "priorMembers": t(json!([])), "broughtMembers": t(json!({ "0": { "deviceId": "x" }, "length": 1 })) }), &mut none);
    assert_eq!(out, json!(false));
}

#[test]
fn a_caller_mapping_is_asked_one_member_at_a_time_and_stops_at_the_first_yes() {
    let mut asked: Vec<String> = Vec::new();
    let prior: Vec<Value> = (0..200).map(|i| json!({ "deviceId": format!("m{i}") })).collect();
    let out = rights("messageGuard", json!({ "transportPeer": t(json!("s")), "senderDeviceId": t(json!("s")), "priorMembers": t(Value::Array(prior)), "matches": t(json!(true)) }), &mut |f, a| {
        assert_eq!(f, "matches");
        asked.push(a[0].as_str().unwrap().into());
        json!(a[0] == "m2")
    });
    assert_eq!(out, json!(true));
    assert_eq!(asked, vec!["m0", "m1", "m2"]);
}

#[test]
fn the_watch_list_never_grows_past_fifty_nor_into_the_prototype() {
    let mut big = Map::new();
    for i in 0..10_000 {
        big.insert(format!("m{i}"), json!("s"));
    }
    let lists = json!([{ "__proto__": "p", "constructor": "c", "toString": "t" }, Value::Object(big)]);
    let out = rights("memberWatch", json!({ "lists": t(lists) }), &mut none);
    let o = out.as_object().unwrap();
    assert_eq!(o.len(), 50);
    assert!(!o.contains_key("__proto__") && !o.contains_key("constructor") && !o.contains_key("toString"));
}

#[test]
fn a_device_that_knows_no_link_vouches_for_no_guardian() {
    // A teacher's device: no own child, no linked child — the round it may hold
    // (from an old link) names nobody here.
    let mut asked: Vec<String> = Vec::new();
    let out = rights("guardiansOf", json!({ "childId": t(json!("kind")) }), &mut |f, _| {
        asked.push(f.into());
        match f {
            "me" => json!("lehrer"),
            "aliases" => json!(["kind-tablet"]),
            "linked" => json!(["anderes-kind"]),
            "round" => json!(["v1", "lehrer"]),
            "verwalter" => json!(["v9"]),
            _ => Value::Null,
        }
    });
    assert_eq!(out, json!([]));
    assert!(!asked.contains(&"round".to_string()) && !asked.contains(&"verwalter".to_string()), "{asked:?}");
    // A child id that is no string is no child.
    for v in [json!(5), json!(null), json!(["kind"]), json!({ "childId": "kind" })] {
        assert_eq!(rights("guardiansOf", json!({ "childId": t(v.clone()) }), &mut |f, _| match f {
            "me" => json!("x"),
            _ => json!([]),
        }), json!([]), "{v}");
    }
}

#[test]
fn the_child_itself_is_known_by_any_of_its_devices_and_never_by_an_empty_id() {
    let answer = |me: &'static str| move |f: &str, _: &[Value]| match f {
        "me" => json!(me),
        "aliases" => json!(["kind-tablet"]),
        "verwalter" => json!(["v1", "v2", "v1"]),
        "linked" => json!([]),
        _ => Value::Null,
    };
    assert_eq!(rights("guardiansOf", json!({ "childId": t(json!("kind")) }), &mut answer("kind-tablet")), json!(["v1", "v2"]));
    assert_eq!(rights("guardiansOf", json!({ "childId": t(json!("")) }), &mut answer("")), json!([]));
    assert_eq!(rights("isOwnChildData", json!({ "childId": t(json!("")) }), &mut answer("")), json!(false));
}

fn server(op: &str, mut args: Value, answer: &mut dyn FnMut(&str, &[Value]) -> Value) -> Value {
    let o = args.as_object_mut().unwrap();
    o.entry("at").or_insert(json!("1000000"));
    ask("server", op, args, answer)
}

#[test]
fn a_ticket_for_another_house_or_of_the_wrong_shape_is_no_ticket() {
    let ticket = |t2: Value| {
        server("spaceAdmissionTicket", json!({ "spaceId": t(json!("s")), "token": t(json!("tok")) }), &mut |f, _| {
            assert_eq!(f, "fetch");
            json!({ "status": 200, "text": json!({ "ticket": t2 }).to_string() })
        })
    };
    for bad in [
        json!({ "v": 1, "space_id": "other", "device_id": "d", "exp": 2_000_000, "signature": "x" }),
        json!({ "v": 1, "space_id": "s", "device_id": "d", "exp": "2000000", "signature": "x" }),
        json!({ "v": 1, "space_id": "s", "device_id": "d", "exp": null, "signature": "x" }),
        json!({ "v": 1, "space_id": "s", "device_id": "d", "exp": 2_000_000, "signature": 7 }),
        json!({ "v": true, "space_id": "s", "device_id": "d", "exp": 2_000_000, "signature": "x" }),
        json!([{ "v": 1, "space_id": "s", "device_id": "d", "exp": 2_000_000, "signature": "x" }]),
    ] {
        assert_eq!(ticket(bad.clone()), json!({ "ticket": null, "memory": "keep" }), "{bad}");
    }
    // A refusal (a ban set since) drops the held one; no session asks nobody.
    let out = server("spaceAdmissionTicket", json!({ "spaceId": t(json!("s")), "token": t(json!("tok")) }), &mut |_, _| json!({ "status": 403, "text": "{\"error\":\"space_banned\"}" }));
    assert_eq!(out, json!({ "ticket": null, "memory": "drop" }));
    assert_eq!(server("spaceAdmissionTicket", json!({ "spaceId": t(json!("s")) }), &mut none), json!({ "ticket": null, "memory": "keep" }));
}

#[test]
fn a_held_ticket_is_renewed_before_its_end_and_never_handed_out_past_it() {
    let held = |exp: f64| server("spaceAdmissionHeld", json!({ "spaceId": t(json!("s")), "held": t(json!({ "v": 1, "space_id": "s", "device_id": "d", "exp": exp, "signature": "x" })), "at": json!("1000000") }), &mut none);
    assert_eq!(held(1_000_000.0 + 5.0 * 60_000.0 + 1.0), json!("held"));
    assert_eq!(held(1_000_000.0 + 5.0 * 60_000.0), json!("ask"));
    assert_eq!(held(0.0), json!("ask"));
    assert_eq!(server("spaceAdmissionHeld", json!({ "spaceId": t(json!("")), "at": json!("1") }), &mut none), json!("none"));
}

#[test]
fn a_contact_cannot_forge_fields_of_the_signed_ban() {
    let input = json!({ "space_id": "s", "device_id": "d", "until": null, "objection_contact": "x|evil|1", "set_by": "f" });
    let c = server("spaceBanSetCanonical", json!({ "callerId": t(json!("f")), "input": t(input), "timestamp": t(json!(5)) }), &mut none);
    assert_eq!(c, json!("space-ban-set:v3|f|s|d||x%7Cevil%7C1|5"));
    // A lone surrogate cannot be encoded: no string to sign.
    let input = json!({ "space_id": "s", "device_id": "d", "until": null, "objection_contact": "\u{fffd}", "set_by": "f" });
    let lone = input.to_string().replace("\u{fffd}", "\\ud800");
    let c = server("spaceBanSetCanonical", json!({ "callerId": t(json!("f")), "input": json!(lone), "timestamp": t(json!(5)) }), &mut none);
    assert_eq!(c, Value::Null);
}

#[test]
fn a_ban_answer_that_is_no_ban_or_no_list_is_failed_and_never_none() {
    let set = |text: &str, status: u16| {
        let text = text.to_string();
        server("setSpaceBan", json!({ "callerId": t(json!("f")), "input": t(json!({ "space_id": "s", "device_id": "d", "until": null, "objection_contact": "", "set_by": "f" })), "key": t(json!({ "kty": "EC" })) }), &mut move |f, _| match f {
            "sign" => json!("c2ln"),
            "fetch" => json!({ "status": status, "text": text }),
            _ => Value::Null,
        })
    };
    assert_eq!(set("{\"ban\":0}", 200), json!({ "error": "failed" }));
    assert_eq!(set("[\"ban\"]", 200), json!({ "error": "failed" }));
    assert_eq!(set("{\"error\":\"not_space_founder\"}", 409), json!({ "error": "failed" }));
    assert_eq!(set("{\"error\":\"target_no_anchor\"}", 403), json!({ "error": "failed" }));
    // A signature that could not be made sends nothing.
    let mut sent = 0;
    let out = server("setSpaceBan", json!({ "callerId": t(json!("f")), "input": t(json!({ "space_id": "s", "device_id": "d", "set_by": "f" })) }), &mut |f, _| match f {
        "sign" => Value::Null,
        _ => {
            sent += 1;
            Value::Null
        }
    });
    assert_eq!((out, sent), (json!({ "error": "failed" }), 0));
    // A list that is no list is `null` — never shown as „no bans" (2945).
    for body in ["{\"bans\":{\"0\":1}}", "{\"bans\":\"[]\"}", "null", ""] {
        let body = body.to_string();
        let out = server("listSpaceBansForUser", json!({ "callerId": t(json!("f")), "deviceId": t(json!("f")) }), &mut move |f, _| match f {
            "sign" => json!("c2ln"),
            _ => json!({ "status": 200, "text": body.clone() }),
        });
        assert_eq!(out, Value::Null);
    }
}

#[test]
fn an_over_long_house_still_makes_its_lists() {
    let members: Vec<Value> = (0..3000).map(|i| json!({ "deviceId": format!("m{i}"), "role": if i % 2 == 0 { "Lehrer" } else { "member" } })).collect();
    let channels: Vec<Value> = (0..20).map(|i| json!({ "id": format!("c{i}"), "readRoles": ["Lehrer"] })).collect();
    let space = json!({ "id": "s", "founderId": "m0", "members": members, "channels": channels });
    let lists = rights("founderAcls", json!({ "space": t(space) }), &mut |_, _| json!(false));
    assert_eq!(lists.as_array().unwrap().len(), 24);
    assert_eq!(readers(&lists, "c7").len(), 1500);
    assert_eq!(readers(&lists, "__call__").len(), 3000);
}
