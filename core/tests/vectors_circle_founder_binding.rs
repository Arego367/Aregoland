//! Card 11.35's founder binding against the web app's vectors
//! (circle-founder-binding.json, 4010g; writer
//! `scripts/native-shared/vectors/circle-founder-binding.ts`, written before
//! the web ran it on the core). The key-against-anchor judgement is asked of
//! the core's own account card (card 2), this device's key from what the web
//! held, the signatures from the strings the web signed; the handover chain's
//! answer is read off the web's verdict (both riders are dropped). A new id is
//! compared by its shape, the move target by the web's own derived bytes.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-founder-binding.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

struct Case<'a> {
    c: &'a Value,
    derive: Map<String, Value>,
}

fn answer(account: &AppModel, k: &Case, need: &Value) -> Value {
    let c = k.c;
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    let identity = c["identity"].as_str().and_then(Jv::parse);
    let key = c["account"].as_str().and_then(Jv::parse).and_then(|x| x.get("publicKeyJwk").cloned());
    match need["fn"].as_str().unwrap() {
        "kreisDevice" => identity.and_then(|i| i.get("deviceId").cloned()).map_or(Value::Null, |d| json!(String::from_utf16_lossy(d.as_str().unwrap()))),
        "accountKey" => {
            let me = identity.as_ref().and_then(|i| i.get("deviceId")).map(Jv::text);
            let asked = a[0].as_str().map(str::to_string);
            match (key, asked) {
                (Some(k), None) => json!(k.text()),
                (Some(k), Some(who)) if Some(who.clone()) == me => json!(k.text()),
                _ => Value::Null,
            }
        }
        "lineage" => json!("[]"),
        "judgePin" => {
            let mut q = Map::new();
            q.insert("q".into(), json!("judge"));
            q.insert("pin".into(), parsed(&a[0]));
            if let Some(t) = a[1].as_str() {
                q.insert("candidate".into(), json!(t));
            }
            if let Some(t) = a[2].as_str() {
                q.insert("extra".into(), json!(t));
            }
            account.query(Card::Account, json!({ "lineage": q })).unwrap()
        }
        "handover" => Value::Null,
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        "random" => json!("00".repeat(12)),
        "derive" => {
            let info = parsed(&a[0]);
            k.derive.get(info.as_str().unwrap()).cloned().unwrap_or(json!("ff".repeat(12)))
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

fn run(m: &AppModel, account: &AppModel, k: &Case, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let name = k.c["name"].as_str().unwrap();
    let mut answers = Map::new();
    for _ in 0..200 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!(k.c["now"].as_f64().unwrap().to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    let key = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&key), "{name}: asked twice: {key}");
                    answers.insert(key, answer(account, k, n));
                }
            }
            other => return other,
        }
    }
    panic!("{name}: still asking");
}

fn text(v: Result<Value, CoreError>, name: &str) -> String {
    match v {
        Ok(Value::String(t)) => t,
        Ok(other) => panic!("{name}: answer {other}"),
        Err(CoreError::Refused("people-type-error")) => "throws TypeError".into(),
        Err(e) => panic!("{name}: {e:?}"),
    }
}

#[test]
fn circle_founder_binding_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 60, "circle-founder-binding.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        match fun {
            "FOUNDER_ANCHOR_HEX" => {
                assert_eq!(c["ret"], json!("24"), "{name}");
                continue;
            }
            "FUTURE_TOLERANCE_MS" => {
                assert_eq!(c["ret"], json!("300000"), "{name}");
                continue;
            }
            _ => {}
        }
        let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let mut k = Case { c, derive: Map::new() };
        let args = c["args"].as_object().unwrap().clone();
        let got = match fun {
            "generateBoundGroupId" => {
                let id = text(run(&m, &account, &k, fun, &args), name);
                let id: Value = serde_json::from_str(&id).unwrap();
                match id.as_str() {
                    None => "null".to_string(),
                    Some(s) => {
                        let anchor = doc["people"]["F"]["anchor"].as_str().unwrap();
                        format!("{{\"prefix\":\"{}\",\"anchor\":{},\"length\":{}}}", &s[..7], &s[7..31] == anchor, s.len())
                    }
                }
            }
            "deriveBoundGroupIdFor" if c["ret"] != json!("null") => {
                // The web's derived bytes for this old id, out of its answer.
                let want: Value = serde_json::from_str(c["ret"].as_str().unwrap()).unwrap();
                let a = want["a"].as_str().unwrap();
                k.derive.insert("group-move/target/v1|group-1234".into(), json!(&a[31..]));
                let one = |old: &str| -> Value {
                    let mut q = Map::new();
                    q.insert("oldGroupId".into(), json!(json!(old).to_string()));
                    serde_json::from_str(&text(run(&m, &account, &k, fun, &q), name)).unwrap()
                };
                let (x, y, z) = (one("group-1234"), one("group-1234"), one("group-5678"));
                format!("{{\"a\":{},\"same\":{},\"other\":{}}}", x, x == y, z != x)
            }
            _ => text(run(&m, &account, &k, fun, &args), name),
        };
        assert_eq!(json!(got), c["ret"], "{name}");
    }
}
