//! Card 6's member continue against the web app's vectors
//! (house-member-continue-apply.json, 4010t; writer
//! `scripts/native-shared/vectors/house-member-continue.ts`, written before the
//! web ran it on the core). Each case replays the adapter's way: the pure ops
//! straight, the statement built from what the identities held (the case's
//! `sides`, the strings the web signed in order), its check on card 2's chain,
//! and the pending list — start (the core's questions, the soft-block answer
//! the web read, the statement, keeping it, the send that finds no line here),
//! resend and dismiss. The answer and the stores after are the web's.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-continue-apply.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

struct Rig<'a> {
    account: &'a AppModel,
    c: &'a Value,
}

impl Rig<'_> {
    fn answer(&mut self, need: &Value) -> Value {
        let a: Vec<Value> = need["args"].as_array().unwrap().clone();
        let c = self.c;
        let name = c["name"].as_str().unwrap();
        match need["fn"].as_str().unwrap() {
            "fullChain" => {
                let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
                q.insert("q".into(), json!("chain"));
                q.insert("stored".into(), json!(false));
                self.account.query(Card::Account, json!({ "cert": q })).unwrap()
            }
            "blocks" => {
                let b = parsed(&c["blocks"]);
                if b["ok"] == true { b["blocks"].clone() } else { Value::Null }
            }
            "confirm" => {
                let v = parsed(&c["verify"]);
                let error = v["json"]["error"].as_str().unwrap_or("");
                if v.is_null() {
                    json!("unconfirmed")
                } else if v["status"] == 200 && v["json"]["ok"] == true {
                    json!("ok")
                } else if ["not_same_person", "not_allowed", "invalid_statement", "statement_expired"].contains(&error) {
                    json!("refused")
                } else {
                    json!("unconfirmed")
                }
            }
            "alId" => c["alId"].clone(),
            "learnBundle" | "mlsReg" | "rebind" => Value::Null,
            "founderDevice" => c["founderDevice"].clone(),
            // The grant the web signed, as it stands on the new id's row after.
            "grant" => {
                let new_id = Jv::parse(a[1].as_str().unwrap()).unwrap();
                let Some(Jv::Arr(after)) = c["stores"]["aregoland_spaces"].as_str().and_then(Jv::parse) else { return Value::Null };
                let row = after.iter().filter_map(|h| match h.get("members") { Some(Jv::Arr(l)) => Some(l.clone()), _ => None }).flatten().find(|m| m.get("deviceId").is_some_and(|d| d.strict_eq(&new_id)));
                match row.and_then(|m| m.get("roleGrant").cloned()) {
                    Some(g) => json!(g.text()),
                    None => Value::Null,
                }
            }
            f => panic!("{name}: unknown need {f}"),
        }
    }

    fn run(&mut self, m: &mut AppModel, op: &str, args: &Map<String, Value>, write: bool) -> Result<Value, CoreError> {
        let name = self.c["name"].as_str().unwrap().to_string();
        let mut answers = Map::new();
        for _ in 0..400 {
            let mut q = args.clone();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(self.c["now"].as_f64().unwrap().to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            match m.query(Card::House, json!({ "roles": q })) {
                Ok(v) if v.get("need").is_some() => {
                    for n in v["need"].as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                        let a = self.answer(n);
                        answers.insert(k, a);
                    }
                }
                Ok(_) if write => {
                    let mut q = args.clone();
                    q.insert("op".into(), json!(op));
                    q.insert("clock".into(), json!(self.c["now"].as_f64().unwrap().to_string()));
                    q.insert("answers".into(), Value::Object(answers));
                    return m.act(Card::House, json!({ "roles": q }));
                }
                other => return other,
            }
        }
        panic!("{name}: still asking");
    }
}

const STORES: [&str; 3] = ["aregoland_spaces", "aregoland_space_continue_pending", "aregoland_space_continue_applied"];

fn key_of(k: &str) -> aregoland_core::doors::LocalKey {
    match k {
        "aregoland_spaces" => keys::AREGOLAND_SPACES,
        "aregoland_space_continue_pending" => keys::AREGOLAND_SPACE_CONTINUE_PENDING,
        _ => keys::AREGOLAND_SPACE_CONTINUE_APPLIED,
    }
}

#[test]
fn house_member_continue_apply_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 30, "house-member-continue-apply.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for k in STORES {
            if let Some(t) = c["seed"][k].as_str() {
                store.put(&key_of(k), t.as_bytes()).unwrap();
            }
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let mut rig = Rig { account: &account, c };
        let args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        let msg = parsed(&args["msg"]);
        let sender = parsed(&args["senderDeviceId"]);
        let got = match c["fn"].as_str().unwrap() {
            "applyIncomingSpaceContinuation" => {
                let mut k = Map::new();
                k.insert("p".into(), args["msg"].clone());
                let kind = rig.run(&mut m, "isSpaceMemberContinueMessage", &k, false).unwrap();
                if kind != json!("true") || sender.as_str().is_none_or(str::is_empty) || msg["old"]["device_id"] != sender {
                    json!("\"ignored\"")
                } else {
                    let mut a = Map::new();
                    a.insert("msg".into(), args["msg"].clone());
                    a.insert("me".into(), json!(c["me"].to_string()));
                    a.insert("acts".into(), json!(c["acts"].to_string()));
                    let out = rig.run(&mut m, "applyContinuation", &a, true).unwrap();
                    let w: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
                    json!(w["ret"].to_string())
                }
            }
            "applyIncomingSpaceContinued" => {
                let mut k = Map::new();
                k.insert("p".into(), args["msg"].clone());
                let kind = rig.run(&mut m, "isSpaceMemberContinuedMessage", &k, false).unwrap();
                if kind != json!("true") {
                    json!("false")
                } else {
                    let mut a = Map::new();
                    a.insert("msg".into(), args["msg"].clone());
                    a.insert("senderDeviceId".into(), args["senderDeviceId"].clone());
                    let out = rig.run(&mut m, "applyContinued", &a, true).unwrap();
                    let w: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
                    json!(w["ret"].to_string())
                }
            }
            f => panic!("{name}: no replay for {f}"),
        };
        assert_eq!(got, c["ret"], "{name}: answer");
        for k in STORES {
            let held = store.get(&key_of(k)).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][k].as_str(), "{name}: {k}");
        }
    }
}
