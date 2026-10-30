//! Attacks on card 6's own server calls (4009a, `core/src/cards/house/server/`):
//! what a forged or broken server answer, a stale question or a hostile house
//! id can make the core do.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const AT: i64 = 1_792_584_000_000;
const ME: &str = "1fb21870d61a349ff2c0b1d3";

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| AT) };
    (AppModel::new(cx), store)
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

/// What the web answered while the op ran: every need in the order asked.
#[derive(Default)]
struct Seen {
    needs: Vec<(String, Vec<Value>)>,
}

/// One op until it answers; `web` answers each need (`fn`, args as values).
fn ask(m: &mut AppModel, op: &str, args: Value, act: bool, mut web: impl FnMut(&str, &[Value]) -> Value) -> (Result<Value, String>, Seen) {
    let mut seen = Seen::default();
    let mut answers = Map::new();
    let mut base = args.as_object().unwrap().clone();
    base.insert("at".into(), json!(AT.to_string()));
    base.insert("key".into(), json!(r#"{"kty":"EC","crv":"P-256","x":"x","y":"y"}"#));
    for _ in 0..16 {
        let mut q = base.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = match m.query(Card::House, json!({ "server": q })) {
            Ok(d) => d,
            Err(e) => return (Err(format!("{e:?}")), seen),
        };
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let f = n["fn"].as_str().unwrap().to_string();
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).expect("a need argument is JSON text")).unwrap_or(Value::Null)).collect();
                    let v = web(&f, &a);
                    seen.needs.push((f, a));
                    answers.insert(n["key"].as_str().unwrap().into(), v);
                }
            }
            _ if act => {
                let mut q = base.clone();
                q.insert("op".into(), json!(op));
                q.insert("answers".into(), Value::Object(answers));
                return (m.act(Card::House, json!({ "server": q })).map_err(|e| format!("{e:?}")), seen);
            }
            _ => return (Ok(done), seen),
        }
    }
    panic!("{op}: still asking")
}

fn reply(status: u16, body: Value) -> Value {
    json!({ "status": status, "text": body.to_string() })
}

/// A web that signs anything, answers every request with `server`, and
/// knows no dead house.
fn web_of(server: Value) -> impl FnMut(&str, &[Value]) -> Value {
    move |f, _| match f {
        "sign" => json!("c2lnbmF0dXJl"),
        "fetch" => server.clone(),
        "dead" => json!(false),
        _ => Value::Null,
    }
}

fn answer(r: Result<Value, String>) -> Value {
    serde_json::from_str(r.unwrap().as_str().expect("JSON text")).unwrap()
}

#[test]
fn a_reply_naming_another_founder_is_never_an_anchor() {
    let (mut m, _) = rig();
    let args = json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "spaceName": t(json!("Haus")), "opts": t(json!({})) });
    let row = json!({ "space_id": "s1", "gruender_id": "someone-else", "pay_status": "active", "auto_renew": true });
    let (r, seen) = ask(&mut m, "initSpaceSubscription", args.clone(), false, web_of(reply(200, row.clone())));
    assert_eq!(answer(r), json!({ "ok": false, "reason": "fremd", "status": 200 }));
    assert!(seen.needs.iter().any(|(f, a)| f == "anchorFailed" && a[2] == "fremd"), "the failure is noted");
    assert!(!seen.needs.iter().any(|(f, _)| f == "anchorOk"), "an old failure is never cleared");
    // An empty `founderOf` excuses nobody; only the named sibling does.
    for (of, ok) in [(json!(""), false), (json!("someone"), false), (json!("someone-else"), true)] {
        let mut a = args.clone();
        a["opts"] = t(json!({ "founderOf": of }));
        let (r, _) = ask(&mut m, "initSpaceSubscription", a, false, web_of(reply(200, row.clone())));
        assert_eq!(answer(r)["ok"], json!(ok), "founderOf {of}");
    }
}

#[test]
fn an_unknown_or_foreign_row_is_no_state() {
    let (mut m, _) = rig();
    for (row, expect) in [
        (json!({ "pay_status": "paid" }), Value::Null),
        (json!({ "pay_status": "active", "space_id": "other" }), Value::Null),
        (json!([{ "pay_status": "active" }]), Value::Null),
        (json!({ "pay_status": "active", "fsk_levels": [12, "18", null], "al_id": { "x": 1 }, "fsk": "12" }), json!({ "space_id": "s1", "gruender_id": "", "paid_until": null, "auto_renew": false, "pay_status": "active", "al_id": null, "fsk_levels": [12] })),
    ] {
        let (r, _) = ask(&mut m, "parseSpaceSubscriptionState", json!({ "raw": t(row.clone()), "expectedSpaceId": t(json!("s1")) }), false, web_of(Value::Null));
        assert_eq!(answer(r), expect, "{row}");
    }
}

#[test]
fn no_request_leaves_while_a_question_is_open() {
    let (mut m, store) = rig();
    let data = json!({ "space_id": "s1", "name": "Haus", "beschreibung": "", "sprache": "de", "tags": [], "mitgliederzahl": 1, "gruender_id": ME, "fsk": 18 });
    let (r0, _) = ask(&mut m, "heartbeatListingDigest", json!({ "data": t(data.clone()) }), false, web_of(Value::Null));
    let digest = answer(r0);
    store.put(&keys::AREGOLAND_SPACE_HEARTBEATS, json!({ "s1": "vorgestern" }).to_string().as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_SPACE_HEARTBEAT_LISTING, json!({ "s1": digest }).to_string().as_bytes()).unwrap();
    // While `Date.parse("vorgestern")` is asked, no signature and no request is.
    let mut rounds: Vec<Vec<String>> = vec![];
    let (m2, store2) = rig();
    for (k, v) in [(&keys::AREGOLAND_SPACE_HEARTBEATS, json!({ "s1": "vorgestern" })), (&keys::AREGOLAND_SPACE_HEARTBEAT_LISTING, json!({ "s1": digest }))] {
        store2.put(k, v.to_string().as_bytes()).unwrap();
    }
    let mut answers = Map::new();
    for _ in 0..8 {
        let q = json!({ "server": { "q": "maybeHeartbeat", "at": AT.to_string(), "data": data.to_string(), "answers": answers.clone() } });
        let done = m2.query(Card::House, q).unwrap();
        let Some(need) = done.get("need").and_then(Value::as_array) else { break };
        rounds.push(need.iter().map(|n| n["fn"].as_str().unwrap().to_string()).collect());
        for n in need {
            let a = match n["fn"].as_str().unwrap() {
                "dateParse" => json!(AT - 1000),
                "dead" => json!(false),
                _ => panic!("asked {} on the stand-in", n["fn"]),
            };
            answers.insert(n["key"].as_str().unwrap().into(), a);
        }
    }
    assert_eq!(rounds, vec![vec!["dateParse".to_string()]], "only the date was asked, and then nothing was due");
    let _ = &mut m;
}

#[test]
fn every_call_signs_its_own_verb() {
    let (mut m, _) = rig();
    let mut verbs = vec![];
    for op in ["unregisterPublicSpace", "purgeSpaceOnServer", "paySpaceSubscription", "setSpaceAutoRenew", "sendFskHeartbeat"] {
        let mut args = json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)) });
        if op == "setSpaceAutoRenew" {
            args["autoRenew"] = t(json!(true));
        }
        let (_, seen) = ask(&mut m, op, args, false, web_of(reply(200, json!({}))));
        let signed: Vec<&Vec<Value>> = seen.needs.iter().filter(|(f, _)| f == "sign").map(|(_, a)| a).collect();
        assert_eq!(signed.len(), 1, "{op} signs once");
        let c = signed[0][0].as_str().unwrap().to_string();
        assert!(c.contains("|s1|") && c.contains(ME), "{op}: {c}");
        verbs.push(c.split('|').next().unwrap().to_string());
    }
    let mut unique = verbs.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), verbs.len(), "a signature for one call is never one for another: {verbs:?}");
}

#[test]
fn a_level_set_is_signed_normalised_or_not_at_all() {
    let (mut m, _) = rig();
    let (r, seen) = ask(&mut m, "setSpaceFskLevels", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "levels": t(json!([7, "x"])) }), false, web_of(Value::Null));
    assert_eq!(answer(r), json!({ "ok": false, "error": "fsk_levels_invalid" }));
    assert!(seen.needs.is_empty(), "nothing signed or sent for a broken set");
    let (_, seen) = ask(&mut m, "setSpaceFskLevels", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "levels": t(json!([18, 12, 12])) }), false, web_of(reply(200, json!({ "ok": true }))));
    let c = seen.needs.iter().find(|(f, _)| f == "sign").unwrap().1[0].as_str().unwrap().to_string();
    assert!(c.ends_with("|[12,18]"), "{c}");
}

#[test]
fn a_dead_house_signs_nothing() {
    let (mut m, _) = rig();
    let data = json!({ "space_id": "s1", "name": "Haus", "beschreibung": "", "sprache": "de", "tags": [], "mitgliederzahl": 1, "gruender_id": ME, "fsk": 18 });
    let (r, seen) = ask(&mut m, "registerPublicSpace", json!({ "data": t(data) }), false, |f, _| if f == "dead" { json!(true) } else { panic!("asked {f} for a dead house") });
    assert_eq!(answer(r), json!({ "ok": false, "al_id": null, "fskLevels": null }));
    assert_eq!(seen.needs.len(), 1);
}

#[test]
fn a_signature_that_is_no_text_is_never_sent() {
    let (mut m, _) = rig();
    for bad in [Value::Null, json!(5), json!({ "sig": "x" })] {
        let (r, seen) = ask(&mut m, "purgeSpaceOnServer", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)) }), false, |f, _| match f {
            "sign" => bad.clone(),
            _ => panic!("asked {f} after a failed signature"),
        });
        assert_eq!(answer(r), json!("retry"));
        assert_eq!(seen.needs.len(), 1);
    }
}

#[test]
fn prototype_names_stay_names() {
    let (mut m, store) = rig();
    store.put(&keys::AREGOLAND_SPACE_GONE_ACTION_MIRROR, br#"{"a":"dissolve"}"#).unwrap();
    for id in ["__proto__", "constructor", "toString"] {
        let (r, _) = ask(&mut m, "maybeMirrorFounderGoneAction", json!({ "spaceId": t(json!(id)), "deviceId": t(json!(ME)), "action": t(json!("transfer")) }), true, web_of(reply(200, json!({}))));
        assert_eq!(r.unwrap(), Value::Null);
    }
    let held: Value = serde_json::from_slice(&store.get_committed(&keys::AREGOLAND_SPACE_GONE_ACTION_MIRROR).unwrap().unwrap()).unwrap();
    // `__proto__` sets the prototype and writes nothing JSON shows.
    assert_eq!(held, json!({ "a": "dissolve", "constructor": "transfer", "toString": "transfer" }));
}

#[test]
fn a_question_writes_nothing() {
    let (mut m, store) = rig();
    let (_, _) = ask(&mut m, "maybeFskHeartbeat", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)) }), false, web_of(reply(200, json!({}))));
    assert!(store.get_committed(&keys::AREGOLAND_FSK_HEARTBEATS).unwrap().is_none());
    let (r, _) = ask(&mut m, "maybeFskHeartbeat", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)) }), true, web_of(reply(200, json!({}))));
    assert_eq!(answer(r), json!("ok"));
    assert!(store.get_committed(&keys::AREGOLAND_FSK_HEARTBEATS).unwrap().is_some());
    // An op that keeps nothing is no action.
    let mut q = Map::new();
    q.insert("op".into(), json!("purgeSpaceOnServer"));
    q.insert("at".into(), json!(AT.to_string()));
    assert!(m.act(Card::House, json!({ "server": q })).is_err());
}

#[test]
fn random_answers_never_break_a_call() {
    // 600 seeded rounds: any status, any text, over every op that reads a reply.
    let ops = [
        ("registerPublicSpace", json!({ "data": t(json!({ "space_id": "s1", "gruender_id": ME, "tags": [], "name": "H" })) })),
        ("searchPublicSpaces", json!({ "params": t(json!({ "q": "x" })) })),
        ("fetchPublicTags", json!({})),
        ("initSpaceSubscription", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "opts": t(json!({})) })),
        ("fetchSpaceSubscription", json!({ "spaceId": t(json!("s1")) })),
        ("fetchFskStatus", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)) })),
        ("setSpaceFskLevels", json!({ "spaceId": t(json!("s1")), "gruenderId": t(json!(ME)), "levels": t(json!([12])) })),
        ("fetchFounderTransfer", json!({ "spaceId": t(json!("s1")) })),
        ("submitFounderTransferRequest", json!({ "data": t(json!({ "space_id": "s1", "gruender_id": ME, "neuer_gruender_id": "x" })) })),
        ("continueFounderOnServer", json!({ "spaceId": t(json!("s1")), "from": t(json!({ "deviceId": "a", "signs": true })), "to": t(json!({ "deviceId": "b" })) })),
        ("acceptFounderTransfer", json!({ "spaceId": t(json!("s1")), "requestId": t(json!(1)), "deviceId": t(json!(ME)) })),
    ];
    let texts = ["", "null", "5", "\"x\"", "[]", "{}", "{\"error\":\"x\"}", "{\"error\":7,\"fields\":[1]}", "{\"spaces\":5}", "{\"tags\":null}", "{\"ok\":true,\"approval\":[]}",
        "{\"pay_status\":\"active\",\"gruender_id\":5}", "{\"aregoland_floor\":{\"level\":[18],\"from\":\"0\",\"set_at\":1}}", "{\"al_id_forced\":[1]}", "{\"request\":{\"__proto__\":1}}", "<html>"];
    let statuses = [0u16, 200, 201, 204, 299, 300, 400, 401, 403, 404, 410, 429, 500, 503];
    let mut seed: u64 = 0x4009a;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let (mut m, _) = rig();
    for _ in 0..600 {
        let (op, args) = &ops[(next() % ops.len() as u64) as usize];
        let status = statuses[(next() % statuses.len() as u64) as usize];
        let text = texts[(next() % texts.len() as u64) as usize];
        let server = if next() % 9 == 0 { Value::Null } else { json!({ "status": status, "text": text }) };
        let (r, _) = ask(&mut m, op, args.clone(), false, web_of(server.clone()));
        let v = r.unwrap_or_else(|e| panic!("{op} on {server}: {e}"));
        assert!(v.is_string(), "{op} on {server}: {v}");
    }
}

#[test]
fn the_email_form_matches_the_servers() {
    let (mut m, _) = rig();
    for (e, ok) in [("a@b.de", true), (" a@b.de\u{3000}", true), ("a@b", false), ("a\u{a0}x@b.de", false), ("a@b..de", false), ("a@b.de.", false), ("@b.de", false), ("a@b@c.de", false), ("ä@ö.ü", true)] {
        let (r, _) = ask(&mut m, "isEmailShaped", json!({ "value": t(json!(e)) }), false, web_of(Value::Null));
        assert_eq!(answer(r), json!(ok), "{e:?}");
    }
}
