//! A circle group moving onto a bound id under attack (4012f): forged,
//! replayed, foreign and over-long input against the order the core keeps —
//! an announcement passes only on the owner entry, both my own devices, or an
//! account signature over exactly this move and announcer with the owner
//! device's certificate and the key from the checked founder proof; a move
//! already booked elsewhere, from a bound id or onto an unbound one moves
//! nothing; my start run never moves a profile's group or one with a foreign
//! owner; junk throws before anything is asked. Through the JSON face; the
//! web's stores are a scripted world.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const WRITES: [&str; 27] = ["moments", "pinboard", "polls", "bring", "food", "timetable", "costs", "budget", "areaState", "settings", "attachments", "chatMove", "pendingFiles", "setMuted", "writeDraft", "clearDraft", "begin", "saveMeta", "saveMembers", "refreshProof", "deleteMembers", "deleteMeta", "removePending", "purge", "finish", "saveChat", "finishAnnounce"];

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// Runs `op` to its end; `world(fn, args)` answers as the web would (a value,
/// sent as JSON text). Returns the answer and every ask (fn, args) in order.
fn run(op: &str, args: Value, world: &dyn Fn(&str, &[Value]) -> Value) -> (Result<Value, CoreError>, Vec<(String, Vec<Value>)>) {
    let m = model();
    let mut answers = Map::new();
    let mut asked = Vec::new();
    loop {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(Value::Object(o)) if o.contains_key("need") => {
                for n in o["need"].as_array().unwrap() {
                    let f = n["fn"].as_str().unwrap().to_string();
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)).collect();
                    let v = world(&f, &a);
                    answers.insert(n["key"].as_str().unwrap().into(), if v.is_null() { Value::Null } else { json!(v.to_string()) });
                    asked.push((f, a));
                }
            }
            other => return (other.map(|v| v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)), asked),
        }
    }
}

fn writes(asked: &[(String, Vec<Value>)]) -> Vec<String> {
    asked.iter().filter(|(f, _)| WRITES.contains(&f.as_str())).map(|(f, _)| f.clone()).collect()
}


const OLD: &str = "group-old11111111";
const NEW: &str = "group-gold11111";

fn canon(group: &str, from: &str, announcer: &str) -> String {
    // In the signed order (serde's `json!` would sort the keys).
    format!(r#"{{"v":1,"t":"group_move","group_id":{},"moved_from":{},"announcer":{}}}"#, json!(group), json!(from), json!(announcer))
}

/// A device that verifies a signature only over the text it was made for, and one certificate.
fn checker(f: &str, a: &[Value]) -> Value {
    match f {
        "verifySignature" => json!(a[1] == json!(format!("sig:{}", a[2].as_str().unwrap_or("")))),
        "verifyCert" => json!(a[0]["deviceId"] == json!("own1") && a[0]["accountKeyCert"] == json!("cert1")),
        "ownLinked" => json!([]),
        _ => Value::Null,
    }
}

fn may(o: Value) -> (Result<Value, CoreError>, Vec<(String, Vec<Value>)>) {
    let proof = json!({ "movedFrom": OLD, "announcer": "snd", "signature": format!("sig:{}", canon(NEW, OLD, "snd")), "owner": { "deviceId": "own1", "publicKeyJwk": { "kty": "EC" }, "accountKeyCert": "cert1" } });
    let mut args = json!({ "movedFrom": OLD, "newGroupId": NEW, "senderDeviceId": "snd", "ownerDeviceIds": ["own1"], "proof": proof, "founderAccountKeyJwk": { "kty": "EC", "x": "k" } });
    for (k, v) in o.as_object().unwrap() {
        if k.starts_with("proof.") {
            args["proof"][&k[6..]] = v.clone();
        } else {
            args[k] = v.clone();
        }
    }
    run("mayAnnounceGroupMove", json!({ "args": args }), &checker)
}

#[test]
fn a_forged_or_bent_announcement_does_not_pass() {
    assert_eq!(may(json!({})).0.unwrap(), json!(true), "the honest one passes");
    for (what, bend) in [
        ("a forged signature", json!({ "proof.signature": "sig:forged" })),
        ("a signature over another target", json!({ "proof.signature": format!("sig:{}", canon("group-gother", OLD, "snd")) })),
        ("another old group bent in", json!({ "movedFrom": "group-other222", "proof.movedFrom": "group-other222" })),
        ("another announcer", json!({ "senderDeviceId": "mallory" })),
        ("an uncertified owner device", json!({ "proof.owner": { "deviceId": "own1", "publicKeyJwk": {}, "accountKeyCert": "forged" } })),
        ("an owner device not in my mirror", json!({ "ownerDeviceIds": ["own2"] })),
        ("no key from the checked founder proof", json!({ "founderAccountKeyJwk": null })),
    ] {
        assert_eq!(may(bend).0.unwrap(), json!(false), "{what}");
    }
    // The key checked against is the one from the CHECKED founder proof, never one in the packet.
    let (_, asked) = may(json!({ "proof.accountKeyJwk": { "kty": "EC", "x": "mallory" } }));
    let sig = asked.iter().find(|(f, _)| f == "verifySignature").unwrap();
    assert_eq!(sig.1[0], json!({ "kty": "EC", "x": "k" }));
    assert_eq!(sig.1[2], json!(canon(NEW, OLD, "snd")), "the text signed is exactly this move and announcer");
}

#[test]
fn a_replayed_or_foreign_move_writes_nothing_of_the_group() {
    // The book already sends the old id elsewhere: that move stands.
    let elsewhere = |f: &str, _: &[Value]| match f {
        "isRoom" | "isBound" => json!(true),
        "begin" => json!("group-gother"),
        _ => Value::Null,
    };
    let bound = |f: &str, a: &[Value]| match f { "isRoom" => json!(true), "isBound" => json!(a[0] != json!(OLD)), _ => elsewhere(f, a) };
    let (_, asked) = run("followGroupMove", json!({ "from": OLD, "to": NEW }), &bound);
    assert_eq!(writes(&asked), ["begin"], "replayed onto a second target: nothing moves");
    // From a bound id or onto an unbound one: not a move but a takeover — nothing at all.
    for (from, to) in [("group-gabc", NEW), (OLD, "group-new")] {
        let w = |f: &str, a: &[Value]| match f { "isRoom" => json!(true), "isBound" => json!(a[0].as_str().unwrap().starts_with("group-g")), _ => Value::Null };
        let (_, asked) = run("followGroupMove", json!({ "from": from, "to": to }), &w);
        assert!(writes(&asked).is_empty(), "{from} → {to}");
    }
    // My start run never moves a group with a foreign owner from the wire, nor a profile's.
    for (foreign, profile) in [(true, false), (false, true)] {
        let w = move |f: &str, _: &[Value]| match f {
            "memberGroupIds" => json!([OLD]),
            "openMoves" => json!([]),
            "isRoom" | "mine" => json!(true),
            "isBound" => json!(false),
            "movedTo" => json!(""),
            "kreisIdentity" => if profile { json!("profile-1") } else { Value::Null },
            "kreisDevice" => json!("dev"),
            "foreignOwner" => json!(foreign),
            _ => Value::Null,
        };
        // `null` answers cross as JSON text `"null"` on the web; here as the value null.
        let w2 = move |f: &str, a: &[Value]| if f == "kreisIdentity" && !profile { json!(null) } else { w(f, a) };
        let (r, asked) = run("migrateGroupsToBoundIds", json!({ "myDeviceId": "me1" }), &w2);
        assert_eq!(r.unwrap(), json!([]));
        assert!(writes(&asked).is_empty(), "foreign {foreign} / profile {profile}");
    }
}

#[test]
fn over_long_and_junk_input() {
    // 10 000 owner entries: the sender found at the end, nothing asked of the web.
    let mut owners: Vec<Value> = (0..10_000).map(|i| json!(format!("d{i}"))).collect();
    owners.push(json!("snd"));
    let (r, asked) = may(json!({ "ownerDeviceIds": owners, "proof": null }));
    assert_eq!(r.unwrap(), json!(true));
    assert!(asked.iter().all(|(f, _)| f == "ownLinked"));
    // A 64 KiB id is signed whole — never cut into another move's text.
    let long = format!("group-g{}", "x".repeat(64 * 1024));
    let world = |f: &str, _: &[Value]| match f {
        "rosterEntry" => json!({ "deviceId": "own1", "publicKeyJwk": { "kty": "EC" }, "accountKeyCert": "cert1" }),
        "sign" => json!("sig"),
        _ => Value::Null,
    };
    let (r, asked) = run("buildGroupMoveProof", json!({ "args": { "movedFrom": OLD, "newGroupId": long, "announcer": "snd", "ownerDeviceId": "own1" } }), &world);
    assert_eq!(r.unwrap()["signature"], json!("sig"));
    assert_eq!(asked.iter().find(|(f, _)| f == "sign").unwrap().1[0], json!(canon(&long, OLD, "snd")));
    // Junk owner lists and moves throw like the web, before anything is asked.
    for junk in [json!("own1"), json!({ "0": "own1" })] {
        let (r, asked) = may(json!({ "ownerDeviceIds": junk, "proof": null }));
        assert!(matches!(r, Err(CoreError::Refused("people-type-error"))) && asked.is_empty(), "{junk}");
    }
    let (r, asked) = run("migrateGroupsToBoundIds", json!({ "myDeviceId": "me1" }), &|f: &str, _: &[Value]| if f == "openMoves" { json!([null]) } else { Value::Null });
    assert!(matches!(r, Err(CoreError::Refused("people-type-error"))) && writes(&asked).is_empty());
}
