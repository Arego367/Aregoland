//! The account card's identity join part (cover 4455 piece 5458) against the
//! web app's vectors (account-identity-join.json; writer
//! `scripts/native-shared/vectors/account-identity-join.ts`, written before
//! the web asked the core): every step goes through card 2's JSON face as the
//! adapters (`identities/identity-join.ts`, `identity-list-sync.ts`) ask it,
//! with the facts the step recorded as handed in (`in`). What the adapter
//! makes of the core's answers must be the web's answer, the requests and
//! grants it sends must be the very ones the web sent (the grant's signature
//! verifies over the core's text), and the lists and keys it writes must be
//! the bytes the web stored. The key pairs, signatures and seals are the
//! web's (WebCrypto): they are taken from the record.

use std::sync::Arc;

use aregoland_core::formats::account::{public_from_jwk, verify_data};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const PENDING: &str = "aregoland_identity_join_pending";
const IDS: &str = "aregoland_identities";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-identity-join.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    AppModel::new(cx)
}

/// A recorded JSON text as a value (through the core's own parser).
fn parse(t: &Value) -> Value {
    t.as_str().map_or(Value::Null, |s| Jv::parse(s).expect("a recorded JSON text").to_value())
}

fn jv(t: &str) -> Jv {
    Jv::parse(t).expect("a JSON text")
}

/// What `writeLocalList` leaves in the store for a list text: an empty list goes.
fn stored_list(text: &str) -> Value {
    if text == "[]" { Value::Null } else { json!(text) }
}

fn iso(ms: f64) -> String {
    aregoland_core::transport::sync::json::iso(ms as i64)
}

struct Face {
    m: AppModel,
}

impl Face {
    fn ask(&self, q: &str, mut body: Value) -> Result<Value, CoreError> {
        body["q"] = json!(q);
        self.m.query(Card::Account, json!({ "identityJoin": body }))
    }

    fn get(&self, q: &str, body: Value) -> Value {
        self.ask(q, body).unwrap_or_else(|e| panic!("{q}: {e:?}"))
    }
}

/// The recorded device-sync sends: `broadcast <event>` / `to <device> <event>`.
fn sent(step: &Value) -> Vec<(String, Value)> {
    step["sent"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|s| {
                    let s = s.as_str().unwrap();
                    let (to, rest) = match s.strip_prefix("broadcast ") {
                        Some(rest) => ("broadcast".to_string(), rest),
                        None => {
                            let rest = s.strip_prefix("to ").unwrap();
                            let (to, rest) = rest.split_once(' ').unwrap();
                            (to.to_string(), rest)
                        }
                    };
                    (to, serde_json::from_str(rest).unwrap())
                })
                .collect()
        })
        .unwrap_or_default()
}

fn after<'a>(step: &'a Value, key: &str) -> &'a Value {
    &step["after"]["store"][key]
}

fn ask_step(f: &Face, step: &Value, full: bool, n: &mut usize) {
    let input = &step["in"];
    let now = step["now"].as_f64().unwrap();
    let plan = f.get("ask", json!({ "main": input["main"], "records": input["records"], "pending": input["pending"], "carried": input["carried"], "now": now }));
    let out = sent(step);
    if plan.is_null() {
        assert_eq!(step["ret"], json!("0"), "ask off the main identity");
        assert!(out.is_empty());
        return;
    }
    let records: Vec<Value> = serde_json::from_str(input["records"].as_str().unwrap()).unwrap();
    let mut list: Vec<Jv> = match jv(plan["pending"].as_str().unwrap()) {
        Jv::Arr(a) => a,
        _ => unreachable!(),
    };
    let kept = list.len();
    // The key pairs the web made stand in the list it wrote (on a full store it wrote none).
    let written: Vec<Jv> = match after(step, PENDING).as_str().map(jv) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    let mut asked = 0;
    let mut broadcasts = out.iter();
    let mut stopped = false;
    for s in plan["steps"].as_array().unwrap() {
        if s["make"].as_bool().unwrap() {
            let made = written.get(list.len()).cloned().unwrap_or_else(|| {
                assert!(full, "a key pair is missing from the written list");
                Jv::Null
            });
            let id = &records[s["record"].as_u64().unwrap() as usize]["id"];
            assert!(made == Jv::Null || made.get("identityId").is_some_and(|i| i.to_value() == *id), "the key pair is the record's");
            list.push(made);
            if full {
                stopped = true;
                break;
            }
        }
        if !s["send"].as_bool().unwrap() {
            continue;
        }
        let at = s["own"].as_u64().unwrap() as usize;
        let own = list[at].clone();
        let (to, event) = broadcasts.next().expect("a request was sent");
        assert_eq!(to, "broadcast");
        assert_eq!(event["type"], json!("identity_join"));
        assert_eq!(event["ts"], json!(iso(now)));
        let p = &event["payload"];
        assert_eq!(p["kind"], json!("request"));
        for k in ["identityId", "deviceId", "publicKeyJwk"] {
            assert_eq!(p[k], own.get(k).map(Jv::to_value).unwrap_or(Value::Null), "request {k}");
        }
        if let Jv::Obj(mut o) = own {
            o.set("askedAt", Jv::Num(now));
            list[at] = Jv::Obj(o);
        }
        asked += 1;
    }
    assert!(broadcasts.next().is_none(), "nothing more was sent");
    assert_eq!(step["ret"], json!(asked.to_string()), "asked");
    if full {
        // Nothing was written: the store kept what it had.
        return;
    }
    assert!(!stopped);
    assert_eq!(*after(step, PENDING), stored_list(&Jv::Arr(list).text()), "the pending list written");
    *n += kept;
}

fn grant_step(f: &Face, step: &Value, full: bool) {
    let input = &step["in"];
    let at = iso(step["now"].as_f64().unwrap());
    let checked = f.get("grant", json!({ "main": input["main"], "record": input["record"], "keys": input["keys"], "request": input["request"], "at": at }));
    let ret = parse(&step["ret"]);
    if checked.is_null() {
        assert!(ret.is_null(), "a refused grant");
        assert!(sent(step).is_empty());
        return;
    }
    let keys = parse(&input["keys"]);
    if ret.is_null() {
        // The secret could not be kept with the keys.
        assert!(full && !aregoland_core::js::truthy(Some(&keys["accountSecret"])), "only a full store refuses a checked grant");
        return;
    }
    let signs: String = serde_json::from_str(checked["signs"].as_str().unwrap()).unwrap();
    let signature = ret["proof"]["signature"].as_str().unwrap();
    let key = public_from_jwk(&keys["publicKeyJwk"]).expect("the identity's key");
    assert!(verify_data(&key, signature, &signs), "the grant's signature is over the core's text");
    assert_eq!(checked["recovery"], json!(ret.get("sealedRecovery").is_some()));
    let mut body = json!({ "request": input["request"], "keys": input["keys"], "at": at, "signature": signature, "sealed": ret["sealed"] });
    if let Some(r) = ret.get("sealedRecovery") {
        body["sealedRecovery"] = r.clone();
    }
    let grant = f.get("grantOf", body);
    assert_eq!(grant, step["ret"], "the grant");
    let out = sent(step);
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].1["payload"], ret);
    assert_eq!(out[0].1["ts"], json!(at));
}

fn complete_step(f: &Face, step: &Value, full: bool) {
    let input = &step["in"];
    let checked = f.get("complete", json!({ "main": input["main"], "pending": input["pending"], "grant": input["grant"], "eudi": input["eudi"] }));
    let posted = step["posted"].as_array().map_or(0, Vec::len);
    if checked.is_null() {
        assert_eq!(step["ret"], json!("false"), "a refused answer");
        assert_eq!(posted, 0, "nothing went to the server");
        return;
    }
    let grant = parse(&input["grant"]);
    let link = &step["link"];
    if step["ret"] == json!("false") {
        // The seal did not open, the server said no, or the store was full.
        let sealed = grant["sealed"].as_str().unwrap_or("");
        assert!(posted == 0 && (sealed.is_empty() || sealed.starts_with("enc:pw1:")) || link["ok"] == json!(false) || link["throws"] == json!(true) || full);
        return;
    }
    let id = grant["identityId"].as_str().unwrap();
    let keys_after = parse(after(step, &format!("aregoland_identity_keys_{id}")));
    let secret = keys_after["accountSecret"].as_str().unwrap().to_string();
    let sealed_recovery = grant["sealedRecovery"].as_str();
    assert_eq!(checked["recovery"], json!(sealed_recovery.is_some_and(|s| !s.is_empty())));
    let recovery = match sealed_recovery {
        Some(s) if !s.is_empty() && s.starts_with("enc:pw1:") => {
            // A seal that opened: what it held is the key laid down (in its member order).
            let stored = jv(after(step, &format!("aregoland_identity_keys_{id}")).as_str().unwrap());
            stored.get("recoveryPrivateJwk").filter(|k| **k != Jv::Null).map(Jv::text)
        }
        Some(s) if !s.is_empty() => Some(s.to_string()),
        _ => None,
    };
    let al_id = match &link["al_id"] {
        Value::String(s) if !s.is_empty() => json!(s),
        _ => Value::Null,
    };
    let mut body = json!({ "own": checked["own"], "grant": input["grant"], "secret": secret, "record": input["record"], "alId": al_id });
    if let Some(r) = recovery {
        body["recovery"] = json!(r);
    }
    let done = f.get("joined", body);
    assert_eq!(&done["keys"], after(step, &format!("aregoland_identity_keys_{id}")), "the keys laid down");
    let record = parse(&input["record"]);
    if record.is_null() {
        assert!(done["change"].is_null());
    } else {
        let change = parse(&done["change"]);
        let ids = parse(after(step, IDS));
        let now = ids.as_array().unwrap().iter().find(|r| r["id"] == json!(id)).unwrap();
        assert_eq!(now["deviceIds"], change["deviceIds"], "the record's devices");
        assert_eq!(now["alId"], change["alId"], "the record's AL-ID");
    }
    let place = parse(&done["place"]);
    assert_eq!(place["accountSecret"], json!(secret));
    let rest = f.get("pending", json!({ "list": input["pending"], "drop": id }));
    assert_eq!(*after(step, PENDING), stored_list(rest.as_str().unwrap()), "the pending list after");
}

#[test]
fn identity_join_vectors() {
    let doc = vectors();
    let f = Face { m: model() };
    let mut steps = 0;
    let mut kept = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut full = false;
        for step in sc["steps"].as_array().unwrap() {
            let op = step["op"].as_str().unwrap();
            let input = &step["in"];
            match op {
                "seed" | "listen" | "wire" => {}
                "full" => full = step["on"] == json!(true),
                "ask" => ask_step(&f, step, full, &mut kept),
                "grant" => grant_step(&f, step, full),
                "complete" => complete_step(&f, step, full),
                "item" => {
                    let got = f.get("item", json!({ "record": input["record"], "bindings": input["bindings"] }));
                    assert_eq!(got, step["ret"], "{}: item", sc["name"]);
                }
                "read" => {
                    let got = f.get("read", json!({ "main": input["main"], "records": input["records"], "bindings": input["bindings"] }));
                    assert_eq!(got, step["ret"], "{}: read", sc["name"]);
                }
                "apply" => {
                    let plan = f.get("apply", json!({ "main": input["main"], "item": input["item"], "before": input["before"] }));
                    if plan.is_null() {
                        assert_eq!(step["ret"], json!("false"), "{}: a refused entry {}", sc["name"], input["item"]);
                        assert!(step["taken"].as_array().unwrap().is_empty());
                        continue;
                    }
                    if full {
                        assert_eq!(step["ret"], json!("false"), "a full store keeps nothing");
                        continue;
                    }
                    assert_eq!(step["ret"], json!("true"), "{}: an entry taken over", sc["name"]);
                    let record = jv(plan["record"].as_str().unwrap());
                    let Jv::Arr(ids) = jv(after(step, IDS).as_str().unwrap()) else { panic!("the identity list") };
                    let id = record.get("id").cloned().unwrap();
                    let now = ids.iter().rev().find(|r| r.get("id") == Some(&id)).expect("the record is stored");
                    // The stored record is the one put, member by member in its order.
                    assert_eq!(now.text(), plan["record"].as_str().unwrap(), "the record's bytes");
                    assert_eq!(step["taken"], json!([id.to_value()]));
                }
                "removed" => {
                    let got = f.get("removed", json!({ "main": input["main"], "id": step["id"], "record": input["record"] }));
                    assert_eq!(json!(got.to_string()), step["ret"], "{}: removed {}", sc["name"], step["id"]);
                }
                "event" => {
                    let kind = f.get("kind", json!({ "payload": input["payload"] }));
                    let out = sent(step);
                    let posted = step["posted"].as_array().map_or(0, Vec::len);
                    // Another event type is not the join's (the web looks before it asks).
                    let ours = step["event"]["type"] == json!("identity_join");
                    match kind.as_str().filter(|_| ours) {
                        Some("request") => assert!(out.iter().any(|(to, e)| to == "device-B" && e["payload"]["kind"] == json!("grant")), "a request is granted"),
                        Some("grant") => assert!(posted == 1 && out.is_empty(), "a grant is completed"),
                        _ => assert!(out.is_empty() && posted == 0, "{}: neither {}", sc["name"], input["payload"]),
                    }
                }
                other => panic!("no op {other}"),
            }
            steps += 1;
        }
    }
    assert!(steps > 100, "{steps} steps");
    assert!(kept > 0, "no pending entry was kept");
}
