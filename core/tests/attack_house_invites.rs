//! Attacks on card 6's invite calls (4009r, `core/src/cards/house/server/invites.rs`):
//! what a forged server answer, a hostile code or key can make the core do.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const AT: i64 = 1_792_584_000_000;
const ME: &str = "1fb21870d61a349ff2c0b1d3";

fn rig() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| AT) };
    AppModel::new(cx)
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

/// One op until it answers; `web` answers each need. Returns the answer and every need asked.
fn ask(m: &mut AppModel, op: &str, args: Value, mut web: impl FnMut(&str, &[Value]) -> Value) -> (Value, Vec<(String, Vec<Value>)>) {
    let mut seen = vec![];
    let mut answers = Map::new();
    let mut base = args.as_object().unwrap().clone();
    base.insert("at".into(), json!(AT.to_string()));
    base.insert("key".into(), json!(r#"{"kty":"EC","crv":"P-256","x":"x","y":"y"}"#));
    for _ in 0..16 {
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
            _ => return (serde_json::from_str(done.as_str().expect("JSON text")).unwrap(), seen),
        }
    }
    panic!("{op}: still asking")
}

fn web_of(server: Value) -> impl FnMut(&str, &[Value]) -> Value {
    move |f, _| match f {
        "sign" => json!("c2lnbmF0dXJl"),
        "fetch" => server.clone(),
        "learnKey" => json!(true),
        _ => Value::Null,
    }
}

fn reply(status: u16, body: Value) -> Value {
    json!({ "status": status, "text": body.to_string() })
}

fn body_of(seen: &[(String, Vec<Value>)]) -> Value {
    let (_, a) = seen.iter().find(|(f, _)| f == "fetch").expect("a request");
    let req: Value = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
    serde_json::from_str(req["body"].as_str().unwrap()).unwrap()
}

#[test]
fn a_registered_code_never_carries_the_clear_names() {
    // 366u: the server sees only `sealed`, whatever names the caller put beside it.
    let mut m = rig();
    let data = json!({ "spaceId": "s1", "founderId": ME, "role": "guest", "code": "ABCD23", "sealed": "enc:sc1:x", "spaceName": "Geheimhaus", "founderName": "Gründerin" });
    let (r, seen) = ask(&mut m, "postInviteCode", json!({ "data": t(data), "signed": t(json!({ "signature": "c2ln", "timestamp": AT })) }), web_of(reply(200, json!({ "code": "ABCD23" }))));
    assert_eq!(r, json!({ "ok": true, "status": 200, "code": "ABCD23" }));
    let body = body_of(&seen);
    assert_eq!((body["spaceName"].clone(), body["founderName"].clone()), (json!(""), json!("")));
    assert!(!body.to_string().contains("Geheimhaus") && !body.to_string().contains("Gründerin"), "{body}");
    // 1137: one signature for the whole loop — registering signs nothing itself.
    assert!(seen.iter().all(|(f, _)| f != "sign"));
    assert_eq!(body["signature"], json!("c2ln"));
}

#[test]
fn only_a_founder_id_and_an_object_key_are_learned() {
    // 2957ac: anything else is dropped without asking.
    let mut m = rig();
    for (id, key) in [(json!(""), json!({ "kty": "EC" })), (json!(5), json!({ "kty": "EC" })), (json!(ME), json!([{ "kty": "EC" }])), (json!(ME), json!("jwk")), (json!(ME), Value::Null), (json!(null), json!({}))] {
        let (r, seen) = ask(&mut m, "learnFounderKeyFromInvite", json!({ "founderId": t(id.clone()), "founderKey": t(key.clone()) }), |f, _| panic!("asked {f} for {id} / {key}"));
        assert_eq!(r, json!(false));
        assert!(seen.is_empty());
    }
    // A key the web did not take (not the id's) is no learned key.
    let (r, _) = ask(&mut m, "learnFounderKeyFromInvite", json!({ "founderId": t(json!(ME)), "founderKey": t(json!({ "kty": "EC" })) }), |_, _| json!("yes"));
    assert_eq!(r, json!(false));
}

#[test]
fn below_the_level_needs_the_servers_own_word() {
    // 3359: only a 403 that says `fsk_zu_niedrig` stops the heartbeat for good.
    let mut m = rig();
    for (status, body, want) in [
        (403, json!({ "error": "fsk_zu_niedrig" }), "below-level"),
        (401, json!({ "error": "fsk_zu_niedrig" }), "failed"),
        (403, json!({ "error": "FSK_ZU_NIEDRIG" }), "failed"),
        (403, json!({ "error": ["fsk_zu_niedrig"] }), "failed"),
        (403, json!("fsk_zu_niedrig"), "failed"),
        (200, json!({ "error": "fsk_zu_niedrig" }), "ok"),
    ] {
        let (r, _) = ask(&mut m, "sendInviteHeartbeat", json!({ "founderId": t(json!(ME)) }), web_of(reply(status, body.clone())));
        assert_eq!(r, json!(want), "{status} {body}");
    }
}

#[test]
fn a_code_is_withdrawn_by_its_own_string() {
    // The signed string names exactly the code that leaves in the path.
    let mut m = rig();
    for code in ["ABCD23", "abcd23", "a/b?c", "QR".to_string().as_str()] {
        let (_, seen) = ask(&mut m, "revokeInviteCode", json!({ "code": t(json!(code)), "founderId": t(json!(ME)) }), web_of(reply(200, json!({}))));
        let (_, sign) = seen.iter().find(|(f, _)| f == "sign").unwrap();
        assert_eq!(sign[0], json!(format!("invite-delete|{code}|{ME}|{AT}")));
    }
}

#[test]
fn a_lookup_names_the_code_and_nothing_else() {
    // The code goes encoded into the path: no second path segment, no query.
    let mut m = rig();
    let (_, seen) = ask(&mut m, "fetchInviteByCode", json!({ "code": t(json!("../x?y=1#z")), "token": t(json!("tok")) }), web_of(reply(404, json!({}))));
    let (_, a) = seen.iter().find(|(f, _)| f == "fetch").unwrap();
    let req: Value = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
    assert_eq!(req["path"], json!("/invite/..%2Fx%3Fy%3D1%23z"));
    assert!(req["headers"].as_array().unwrap().iter().any(|h| h[0] == "x-session-token" && h[1] == "tok"));
}

#[test]
fn random_answers_never_break_a_call() {
    let ops = [
        ("postInviteCode", json!({ "data": t(json!({ "spaceId": "s1", "founderId": ME, "code": "A" })), "signed": t(json!({ "signature": "s", "timestamp": AT })) })),
        ("fetchInviteByCode", json!({ "code": t(json!("ABCD23")), "token": t(json!("tok")) })),
        ("revokeInviteCode", json!({ "code": t(json!("ABCD23")), "founderId": t(json!(ME)) })),
        ("sendInviteHeartbeat", json!({ "founderId": t(json!(ME)) })),
    ];
    let texts = ["", "null", "5", "\"x\"", "[]", "{}", "{\"error\":7}", "{\"code\":{}}", "{\"error\":\"qr_only\"}", "<html>"];
    let statuses = [0u16, 200, 204, 299, 400, 401, 403, 404, 409, 500];
    let mut seed: u64 = 0x4009f;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let mut m = rig();
    for _ in 0..400 {
        let (op, args) = &ops[(next() % ops.len() as u64) as usize];
        let status = statuses[(next() % statuses.len() as u64) as usize];
        let text = texts[(next() % texts.len() as u64) as usize];
        let server = if next() % 9 == 0 { Value::Null } else { json!({ "status": status, "text": text }) };
        let _ = ask(&mut m, op, args.clone(), web_of(server));
    }
}
