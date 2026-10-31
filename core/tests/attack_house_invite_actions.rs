//! Attacks on card 6's invite actions (4009v,
//! `core/src/cards/house/server/invite_actions.rs`): what hostile random
//! bytes, a server that keeps refusing, a forged code or a stuffed mark list
//! can make the core do.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const AT: i64 = 1_792_584_000_000;
const ME: &str = "1fb21870d61a349ff2c0b1d3";
const FOUNDER: &str = "2ac31981e72b45a003d1c2e4";
const CHARSET: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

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

/// A web that draws `byte` (shifted per draw) for every random byte, signs, seals and answers each request with `server`.
fn web_of(byte: u8, server: Value) -> impl FnMut(&str, &[Value]) -> Value {
    move |f, a| match f {
        // Each draw its own bytes (the draw's place shifts them), as real randomness would give.
        "random" => json!(format!("{:02x}", byte.wrapping_add(a[1].as_u64().unwrap() as u8)).repeat(a[0].as_u64().unwrap() as usize)),
        "founderDevice" | "canSign" => json!(true),
        "ownName" => json!("Mia"),
        "sign" => json!("c2ln"),
        "sealWithCode" => json!(format!("enc:sc1:{}", a[0].as_str().unwrap())),
        "fetch" => server.clone(),
        _ => Value::Null,
    }
}

fn house() -> Value {
    json!({ "id": "s1", "name": "Haus", "founderId": ME, "fsk": 18, "members": [{ "deviceId": ME, "role": "founder" }] })
}

fn issue_args(space: Value) -> Value {
    json!({ "identity": t(json!({ "deviceId": ME, "publicKeyJwk": { "kty": "EC" } })), "space": t(space), "role": t(json!("guest")), "expiresAt": t(json!(null)) })
}

fn requests(seen: &[(String, Vec<Value>)]) -> Vec<Value> {
    seen.iter()
        .filter(|(f, _)| f == "fetch")
        .map(|(_, a)| {
            let req: Value = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
            serde_json::from_str(req["body"].as_str().unwrap_or("null")).unwrap_or(Value::Null)
        })
        .collect()
}

#[test]
fn a_code_comes_only_from_the_charset() {
    // Every byte value maps into the 32 letters; the on-site token is `QR` + 26 of them.
    let (mut m, _) = rig();
    for byte in [0u8, 31, 32, 127, 200, 255] {
        let (code, _) = ask(&mut m, "generateInviteCode", json!({}), false, web_of(byte, Value::Null));
        let code = code.as_str().unwrap();
        assert_eq!(code.len(), 6);
        assert!(code.chars().all(|c| CHARSET.contains(c)), "{byte}: {code}");
        let (qr, _) = ask(&mut m, "generateQrInviteToken", json!({}), false, web_of(byte, Value::Null));
        let qr = qr.as_str().unwrap();
        assert!(qr.starts_with("QR") && qr.len() == 28 && qr[2..].chars().all(|c| CHARSET.contains(c)), "{byte}: {qr}");
    }
}

#[test]
fn the_loop_stops_after_five_codes() {
    // A server that keeps saying „taken" gets five requests and a „retry", never more.
    let (mut m, _) = rig();
    let (r, seen) = ask(&mut m, "issueHouseInvite", issue_args(house()), false, web_of(7, reply(409, json!({ "error": "code_taken" }))));
    assert_eq!(r, json!({ "ok": false, "error": "retry" }));
    assert_eq!(requests(&seen).len(), 5);
    // One signature for the whole loop (1137).
    assert_eq!(seen.iter().filter(|(f, _)| f == "sign").count(), 1);
}

#[test]
fn the_qr_switch_happens_once() {
    // A server that answers `qr_only` twice gets two requests and a „denied" — no loop.
    let (mut m, _) = rig();
    let (r, seen) = ask(&mut m, "issueHouseInvite", issue_args(house()), false, web_of(7, reply(403, json!({ "error": "qr_only" }))));
    assert_eq!(r, json!({ "ok": false, "error": "denied" }));
    let sent = requests(&seen);
    assert_eq!(sent.len(), 2);
    assert_eq!((sent[0]["singleUse"].clone(), sent[1]["singleUse"].clone()), (json!(false), json!(true)));
    assert!(sent[1]["code"].as_str().unwrap().starts_with("QR"));
}

#[test]
fn an_admins_code_is_always_for_the_founder() {
    // 3510en: addressed to the founder, sealed with the founder's key and no founder name.
    let (mut m, _) = rig();
    let space = json!({ "id": "s1", "name": "Haus", "founderId": FOUNDER, "fsk": 18, "members": [{ "deviceId": FOUNDER, "role": "founder", "signalBundle": { "publicKeyJwk": { "kty": "EC", "x": "founder" } } }] });
    let (r, seen) = ask(&mut m, "issueHouseInvite", issue_args(space), false, |f, a| match f {
        "founderDevice" => json!(false),
        "ownName" => panic!("an admin's code never asks for the own name"),
        _ => web_of(7, reply(200, json!({ "code": "X" })))(f, a),
    });
    assert_eq!(r["ok"], json!(true));
    let body = &requests(&seen)[0];
    assert_eq!(body["addresseeId"], json!(FOUNDER));
    let (_, seal) = seen.iter().find(|(f, _)| f == "sealWithCode").unwrap();
    let sealed: Value = serde_json::from_str(seal[1].as_str().unwrap()).unwrap();
    assert_eq!(sealed, json!({ "spaceName": "Haus", "founderName": "", "founderKey": { "kty": "EC", "x": "founder" } }));
}

#[test]
fn a_cancelled_signature_is_never_offline() {
    // 1173: no signature → „sign", and nothing leaves.
    let (mut m, _) = rig();
    for (can, sign) in [(json!(false), json!("c2ln")), (json!(true), Value::Null)] {
        let (r, seen) = ask(&mut m, "issueHouseInvite", issue_args(house()), false, |f, a| match f {
            "canSign" => can.clone(),
            "sign" => sign.clone(),
            _ => web_of(7, reply(200, json!({})))(f, a),
        });
        assert_eq!(r, json!({ "ok": false, "error": "sign" }));
        assert!(requests(&seen).is_empty());
    }
}

#[test]
fn a_malformed_code_asks_nothing() {
    let (mut m, _) = rig();
    for code in ["", "ABC", "ABCDEFGHI", "QR", &format!("QR{}", "A".repeat(27)), "   ab   "] {
        let (r, seen) = ask(&mut m, "lookupHouseInvite", json!({ "code": t(json!(code)) }), false, |f, _| panic!("asked {f} for {code:?}"));
        assert_eq!(r, json!({ "ok": false, "reason": "malformed" }), "{code:?}");
        assert!(seen.is_empty());
    }
}

#[test]
fn a_founder_key_is_learned_only_for_its_founder_id() {
    // 2957ac: a key that is not an object, or no founder id, is not handed to the web at all.
    let (mut m, _) = rig();
    for (id, key) in [(json!(""), json!({ "kty": "EC" })), (json!(5), json!({ "kty": "EC" })), (json!(FOUNDER), json!([1])), (json!(FOUNDER), json!("k"))] {
        let opened = json!({ "spaceName": "H", "founderKey": key }).to_string();
        let server = reply(200, json!({ "spaceId": "s1", "founderId": id, "sealed": "enc:sc1:x" }));
        let (r, seen) = ask(&mut m, "lookupHouseInvite", json!({ "code": t(json!("ABCD23")) }), false, |f, _| match f {
            "fetch" => server.clone(),
            "openWithCode" => json!(opened),
            "sessionToken" => json!("tok"),
            f => panic!("asked {f}"),
        });
        assert_eq!(r["ok"], json!(true));
        assert!(seen.iter().all(|(f, _)| f != "learnKey"));
    }
}

#[test]
fn the_mark_and_its_undo_touch_only_their_house() {
    // 3510gg: the mark goes down first; undone, exactly the mark that stood before comes back.
    let (mut m, store) = rig();
    let marks = json!([{ "space_id": "s1", "space_name": "Alt", "gruender_id": FOUNDER, "sent_at": "x" }, { "space_id": "other", "space_name": "O", "gruender_id": FOUNDER, "sent_at": "y" }]);
    store.put(&keys::AREGOLAND_PENDING_JOIN_REQUESTS, marks.to_string().as_bytes()).unwrap();
    let req = json!({ "spaceId": "s1", "spaceName": "Neu", "founderId": FOUNDER, "user_name": "Mia", "name_kind": "displayName" });
    let (before, _) = ask(&mut m, "houseJoinMark", json!({ "req": t(req) }), true, |f, _| panic!("asked {f}"));
    assert_eq!(before, marks[0]);
    let laid: Value = serde_json::from_slice(&store.get_committed(&keys::AREGOLAND_PENDING_JOIN_REQUESTS).unwrap().unwrap()).unwrap();
    assert_eq!(laid.as_array().unwrap().len(), 2);
    assert_eq!(laid[0], marks[1]);
    assert_eq!((laid[1]["space_name"].clone(), laid[1]["join_name"].clone()), (json!("Neu"), json!("Mia")));
    let (_, _) = ask(&mut m, "houseJoinUndo", json!({ "spaceId": t(json!("s1")), "before": t(before) }), true, |f, _| panic!("asked {f}"));
    let back: Value = serde_json::from_slice(&store.get_committed(&keys::AREGOLAND_PENDING_JOIN_REQUESTS).unwrap().unwrap()).unwrap();
    assert_eq!(back, json!([marks[1], marks[0]]));
}

#[test]
fn random_answers_never_break_an_action() {
    let ops = [
        ("issueHouseInvite", issue_args(house())),
        ("lookupHouseInvite", json!({ "code": t(json!("ABCD23")) })),
        ("createInvitePayload", json!({ "space": t(house()), "role": t(json!("guest")), "ttlMs": t(json!(5)) })),
    ];
    let texts = ["", "null", "5", "\"x\"", "[]", "{}", "{\"spaceId\":7}", "{\"spaceId\":\"s\",\"sealed\":5}", "{\"error\":\"qr_only\"}", "{\"code\":[]}", "<html>"];
    let statuses = [0u16, 200, 204, 403, 404, 409, 500];
    let mut seed: u64 = 0x4009b5;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let (mut m, _) = rig();
    for _ in 0..300 {
        let (op, args) = &ops[(next() % ops.len() as u64) as usize];
        let status = statuses[(next() % statuses.len() as u64) as usize];
        let text = texts[(next() % texts.len() as u64) as usize];
        let byte = (next() % 256) as u8;
        let server = if next() % 9 == 0 { Value::Null } else { json!({ "status": status, "text": text }) };
        let _ = ask(&mut m, op, args.clone(), false, |f, a| match f {
            "openWithCode" => json!(text),
            _ => web_of(byte, server.clone())(f, a),
        });
    }
}
