//! Card 6's device-proof sync against the web app's vectors
//! (house-member-devices-sync.json, 4010s; writer
//! `scripts/native-shared/vectors/house-member-devices-sync.ts`, written before
//! the web ran it on the core). Each case replays the adapter's way: whether
//! this device is the member, the own proof built from what the web read (the
//! case's cluster answer and account roster, the strings the web signed), and
//! the finish that stores it — or the drop of proofs on a retired key, which
//! the case lists. The answer and the house store after are the web's.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-devices-sync.json", env!("CARGO_MANIFEST_DIR"));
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
        // The keys the case lists as retired (compared by their JSON text).
        "retiredKey" => {
            let key = Jv::parse(a[0].as_str().unwrap()).unwrap().text();
            json!(c["retired"].as_array().unwrap().iter().any(|k| Jv::parse(k.as_str().unwrap()).unwrap().text() == key))
        }
        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
        // `hausIdentity(spaceId)`: the page's identity (no profiles in these cases).
        "signer" => match c["identity"].as_str().and_then(Jv::parse) {
            Some(id) => json!(format!("{{\"deviceId\":{}}}", id.get("deviceId").unwrap().text())),
            None => Value::Null,
        },
        "dead" => json!(false),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

fn run(m: &mut AppModel, account: &AppModel, c: &Value, op: &str, args: &Map<String, Value>, write: bool) -> Result<Value, CoreError> {
    let name = c["name"].as_str().unwrap();
    let mut answers = Map::new();
    for _ in 0..400 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!(c["now"].as_f64().unwrap().to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                    answers.insert(k, answer(account, c, n));
                }
            }
            Ok(_) if write => {
                let mut q = args.clone();
                q.insert("op".into(), json!(op));
                q.insert("clock".into(), json!(c["now"].as_f64().unwrap().to_string()));
                q.insert("answers".into(), Value::Object(answers));
                return m.act(Card::House, json!({ "roles": q }));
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

/// `reconcileForSpaceNow(spaceId)` the adapter's way: `true` when stored.
fn reconcile(m: &mut AppModel, account: &AppModel, c: &Value, space: &Value) -> bool {
    let me = c["identity"].as_str().and_then(Jv::parse).and_then(|i| i.get("deviceId").cloned());
    let text = |v: Option<&Jv>| json!(v.cloned().unwrap_or(Jv::Null).text());
    let mut a = Map::new();
    a.insert("spaceId".into(), json!(space.to_string()));
    a.insert("me".into(), text(me.as_ref()));
    a.insert("dead".into(), json!("false"));
    if run(m, account, c, "reconcileStart", &a, false).unwrap() != json!("true") {
        return false;
    }
    let mut cc = c.clone();
    cc["args"]["spaceId"] = json!(space.to_string());
    let result = match own_args(&cc) {
        Some(o) => run(m, account, c, "ownMemberDevices", &o, false).unwrap(),
        None => json!("{\"status\":\"unknown\"}"),
    };
    a.remove("dead");
    a.insert("result".into(), result);
    a.insert("lineage".into(), json!("[]"));
    let out = run(m, account, c, "reconcileFinish", &a, true).unwrap();
    let w: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
    w["ret"] == true
}

#[test]
fn house_member_devices_sync_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 15, "house-member-devices-sync.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        if let Some(t) = c["seed"]["aregoland_spaces"].as_str() {
            store.put(&keys::AREGOLAND_SPACES, t.as_bytes()).unwrap();
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let got = match c["fn"].as_str().unwrap() {
            "reconcileOwnMemberDevicesForSpace" => json!(reconcile(&mut m, &account, c, &parsed(&c["args"]["spaceId"])).to_string()),
            "reconcileOwnMemberDevices" => {
                let ids = run(&mut m, &account, c, "proofSpaceIds", &Map::new(), false).unwrap();
                for id in serde_json::from_str::<Vec<Value>>(ids.as_str().unwrap()).unwrap() {
                    reconcile(&mut m, &account, c, &id);
                }
                Value::Null
            }
            "dropRetiredMemberDevices" => {
                let out = run(&mut m, &account, c, "dropRetiredMemberDevices", &Map::new(), true).unwrap();
                let w: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
                json!(w["ret"].to_string())
            }
            f => panic!("{name}: no replay for {f}"),
        };
        assert_eq!(got, c["ret"], "{name}: answer");
        let held = store.get(&keys::AREGOLAND_SPACES).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(held.as_deref(), c["stores"]["aregoland_spaces"].as_str(), "{name}: aregoland_spaces");
    }
}
