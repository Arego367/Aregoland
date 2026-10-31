//! Card 6's member devices against the web app's vectors
//! (house-member-devices.json, 4010f; writer
//! `scripts/native-shared/vectors/house-member-devices.ts`, written before the
//! web ran them on the core). The chain and certificate checks are asked of the
//! core's own account card (card 2); the own proof is built from what the
//! adapter reads of this device (identity, account key, certificate, the
//! server's cluster answer, the account roster) and the strings the web signed
//! — and the answer is the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-devices.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    match need["fn"].as_str().unwrap() {
        "fullChain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(false));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "deviceCert" => {
            let mut q = named(&["deviceId", "identity", "account", "cert"], &a);
            q.insert("q".into(), json!("certificate"));
            q.insert("actor".into(), json!(false));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retiredKey" => json!(false),
        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

fn run(m: &AppModel, account: &AppModel, c: &Value, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let name = c["name"].as_str().unwrap();
    let mut answers = Map::new();
    for _ in 0..400 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                    answers.insert(k, answer(account, c, n));
                }
            }
            other => return other,
        }
    }
    panic!("{name}: still asking");
}

/// What `buildOwnMemberDevices` reads before the core is asked; `None` = it
/// answers `unknown` on its own. Built on `Jv`, which keeps member order.
fn own_args(c: &Value) -> Option<Map<String, Value>> {
    let space = parsed(&c["args"]["spaceId"]);
    let identity = Jv::parse(c["identity"].as_str()?)?;
    if space.as_str().is_none_or(str::is_empty) {
        return None;
    }
    let me = identity.get("deviceId")?.clone();
    let acct = Jv::parse(c["account"].as_str()?)?;
    let cert = Jv::parse(c["cert"].as_str()?)?;
    c["eudi"].as_str()?;
    // `readOwnClusterDevices()`: listed only when this device is in the answer.
    let Jv::Arr(list) = Jv::parse(c["cluster"].as_str()?)? else { return None };
    let own = list.iter().find(|d| d.get("device_id").is_some_and(|x| x.strict_eq(&me)))?;
    let separated = |d: &Jv| matches!(d.get("is_separated"), Some(Jv::Bool(true)));
    let devices: Vec<&Jv> = if separated(own) { vec![own] } else { list.iter().filter(|d| !separated(d)).collect() };
    let ids: Vec<Jv> = devices.iter().filter_map(|d| d.get("device_id").cloned()).filter(|id| id.as_str().is_some_and(|s| !s.is_empty()) && !id.strict_eq(&me)).collect();
    let roster = c["seed"]["aregoland_account_devices"].as_str().and_then(Jv::parse);
    let mut entries = Vec::new();
    if let Some(Jv::Obj(o)) = &roster {
        for (_, d) in o.iter() {
            let mut e = Jv::obj();
            for k in ["publicKeyJwk", "accountKeyCert"] {
                if let Some(v) = d.get(k) {
                    e.set(k, v.clone());
                }
            }
            entries.push(Jv::Arr(vec![d.get("deviceId").cloned().unwrap_or(Jv::Null), Jv::Obj(e)]));
        }
    }
    let text = |v: Option<&Jv>| json!(v.cloned().unwrap_or(Jv::Null).text());
    let mut a = Map::new();
    a.insert("spaceId".into(), c["args"]["spaceId"].clone());
    a.insert("memberId".into(), text(Some(&me)));
    a.insert("identityPublicKeyJwk".into(), text(identity.get("publicKeyJwk")));
    a.insert("accountKeyJwk".into(), text(acct.get("publicKeyJwk")));
    a.insert("accountKeyCert".into(), text(cert.get("sig")));
    a.insert("clusterIds".into(), text(Some(&Jv::Arr(ids))));
    a.insert("entries".into(), text(Some(&Jv::Arr(entries))));
    a.insert("lineage".into(), text(Some(&Jv::Arr(Vec::new()))));
    Some(a)
}

#[test]
fn house_member_devices_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 50, "house-member-devices.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        if fun == "MAX_MEMBER_DEVICES" {
            assert_eq!(c["ret"], json!("32"), "{name}");
            continue;
        }
        let now = c["now"].as_f64().unwrap();
        let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let (op, mut args) = if fun == "buildOwnMemberDevices" {
            match own_args(c) {
                Some(a) => ("ownMemberDevices", a),
                None => {
                    assert_eq!(c["ret"], json!("{\"status\":\"unknown\"}"), "{name}");
                    continue;
                }
            }
        } else {
            (fun, c["args"].as_object().unwrap().clone())
        };
        args.insert("clock".into(), json!(now.to_string()));
        let got = match run(&m, &account, c, op, &args) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}");
    }
}
