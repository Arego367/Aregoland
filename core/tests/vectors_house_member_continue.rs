//! Card 6's member continue against the web app's vectors
//! (house-member-continue.json, 4010t; writer
//! `scripts/native-shared/vectors/house-member-continue.ts`, written before the
//! web ran it on the core). Each case replays the adapter's way: the pure ops
//! straight, the statement built from what the identities held (the case's
//! `sides`, the strings the web signed in order), its check on card 2's chain,
//! and the pending list — start (the core's questions, the soft-block answer
//! the web read, the statement, keeping it, the send that finds no line here),
//! resend and dismiss. The answer and the stores after are the web's.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-continue.json", env!("CARGO_MANIFEST_DIR"));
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
    /// How often each signed string was asked already (both halves sign the same one).
    signs: HashMap<String, usize>,
}

impl Rig<'_> {
    fn side(&self, id: &Value) -> &Value {
        &self.c["sides"][parsed(id).as_str().unwrap_or("")]
    }

    fn answer(&mut self, need: &Value) -> Value {
        let a: Vec<Value> = need["args"].as_array().unwrap().clone();
        let name = self.c["name"].as_str().unwrap();
        match need["fn"].as_str().unwrap() {
            "fullChain" => {
                let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
                q.insert("q".into(), json!("chain"));
                q.insert("stored".into(), json!(false));
                self.account.query(Card::Account, json!({ "cert": q })).unwrap()
            }
            "cert" => self.side(&a[1])["cert"].clone(),
            "accountKey" => self.side(&a[0])["accountKey"].clone(),
            "nameOf" => {
                let s = self.side(&a[0]);
                let mut o = Map::new();
                o.insert("name".into(), s["name"].clone());
                if s["alId"].is_string() {
                    o.insert("alId".into(), s["alId"].clone());
                }
                json!(Value::Object(o).to_string())
            }
            "bundle" => Value::Null,
            "sign" => {
                let canonical = parsed(&a[0]);
                let n = self.signs.entry(canonical.as_str().unwrap().to_string()).or_insert(0);
                let hit = self.c["signed"].as_array().unwrap().iter().filter(|s| s[0] == canonical).nth(*n).unwrap_or_else(|| panic!("{name}: the web never signed {canonical} ({n})"))[1].clone();
                *n += 1;
                hit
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

fn text(v: &Value) -> Value {
    json!(v.to_string())
}

#[test]
fn house_member_continue_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 60, "house-member-continue.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, key) in [("aregoland_spaces", &keys::AREGOLAND_SPACES), ("aregoland_space_continue_pending", &keys::AREGOLAND_SPACE_CONTINUE_PENDING)] {
            if let Some(t) = c["seed"][k].as_str() {
                store.put(key, t.as_bytes()).unwrap();
            }
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let mut rig = Rig { account: &account, c, signs: HashMap::new() };
        let args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        let f = c["fn"].as_str().unwrap();
        let got = match f {
            "spaceContinueCanonical" | "isSpaceMemberContinueMessage" | "isSpaceMemberContinuedMessage" | "continueMemberInSpace"
            | "verifyContinueStatement" | "listPendingContinuations" | "pendingContinuationOf" => rig.run(&mut m, f, &args, false).unwrap(),
            "buildContinueStatement" => {
                // The arguments' own texts, so the keys keep the web's order.
                let whole = args.iter().map(|(k, v)| format!("{}:{}", serde_json::to_string(k).unwrap(), v.as_str().unwrap())).collect::<Vec<_>>().join(",");
                let mut b = Map::new();
                b.insert("args".into(), json!(format!("{{{whole}}}")));
                rig.run(&mut m, f, &b, false).unwrap()
            }
            "dismissContinuation" => {
                rig.run(&mut m, f, &args, true).unwrap();
                Value::Null
            }
            "startSpaceContinuation" => {
                let mut a = Map::new();
                a.insert("spaceId".into(), args["spaceId"].clone());
                a.insert("from".into(), text(&c["haus"]));
                a.insert("to".into(), text(&c["toDevice"]));
                let pre = rig.run(&mut m, "continueStart", &a, false).unwrap();
                if pre != json!("\"go\"") {
                    pre
                } else {
                    // The web asks the server for the old identity's own blocks.
                    let space = parsed(&args["spaceId"]);
                    let blocks = parsed(&c["blocks"]);
                    let iso = aregoland_core::js::iso(now as i64);
                    let blocked = blocks["ok"] == true
                        && blocks["blocks"].as_array().unwrap().iter().any(|b| b["scope_target"] == space && b["status"] == "active" && b["expires_at"].as_str().unwrap() > iso.as_str());
                    if blocked {
                        json!("\"blocked\"")
                    } else {
                        let pub_of = |id: &Value| format!("{{\"deviceId\":{id},\"publicKeyJwk\":{}}}", c["sides"][id.as_str().unwrap()]["jwk"].as_str().unwrap());
                        let mut b = Map::new();
                        b.insert("args".into(), json!(format!("{{\"spaceId\":{space},\"from\":{},\"to\":{}}}", pub_of(&c["haus"]), pub_of(&c["toDevice"]))));
                        let stmt = rig.run(&mut m, "buildContinueStatement", &b, false).unwrap();
                        if stmt == json!("null") {
                            json!("\"not-possible\"")
                        } else {
                            let mut k = Map::new();
                            k.insert("spaceId".into(), args["spaceId"].clone());
                            k.insert("toIdentityId".into(), args["toIdentityId"].clone());
                            k.insert("message".into(), stmt);
                            rig.run(&mut m, "keepPending", &k, true).unwrap();
                            let mut s = Map::new();
                            s.insert("spaceId".into(), args["spaceId"].clone());
                            s.insert("me".into(), text(&c["haus"]));
                            rig.run(&mut m, "pendingToSend", &s, true).unwrap();
                            // No line to the founder in the rig: kept, waiting.
                            json!("\"waiting\"")
                        }
                    }
                }
            }
            "sendPendingContinuation" => {
                let mut s = Map::new();
                s.insert("spaceId".into(), args["spaceId"].clone());
                s.insert("me".into(), text(&c["haus"]));
                rig.run(&mut m, "pendingToSend", &s, true).unwrap();
                json!("false")
            }
            f => panic!("{name}: no replay for {f}"),
        };
        assert_eq!(got, c["ret"], "{name}: answer");
        for (k, key) in [("aregoland_spaces", &keys::AREGOLAND_SPACES), ("aregoland_space_continue_pending", &keys::AREGOLAND_SPACE_CONTINUE_PENDING)] {
            let held = store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][k].as_str(), "{name}: {k}");
        }
    }
}
