//! Card App's part `version`, how far this app is behind the live one
//! (4928i), against the web app's own run (`vectors/version-sync.json`, writer
//! `scripts/native-shared/vectors/version-sync.ts`): every step replayed
//! through the JSON face as `version-sync.ts` now drives it — the drift with
//! its first sight per pair and the marks the platform removes by prefix, the
//! hard-after time and its stored override, the native shell's state, the
//! freshness line for each shell — must give the web's answer and leave its
//! marks. A failed fetch keeps the last answer, as the web's store does.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::jsv::jv::num_value;
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/version-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `localStorage` by name.
#[derive(Default)]
struct Names(Mutex<BTreeMap<String, String>>);

impl Store for Names {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.0.lock().unwrap().get(key.name()).cloned().map(String::into_bytes))
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.0.lock().unwrap().insert(key.name().into(), String::from_utf8(value.to_vec()).unwrap());
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.0.lock().unwrap().remove(key.name());
        Ok(())
    }
    fn members(&self, _family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(vec![])
    }
}

const LOCAL: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

fn initial() -> Value {
    json!({
        "state": "ok", "localCommit": LOCAL, "serverCommit": null, "channel": null, "buildTime": null,
        "driftSince": null, "hardAfterMs": 86_400_000, "hardRemainingMs": null,
        "nativeState": "ok", "nativeLocalCode": null, "nativeLatestCode": null, "nativeHardRequiredAfter": null,
    })
}

/// Numbers as JavaScript hands them on (an integer-valued double as an integer).
fn js(v: &Value) -> Value {
    match v {
        Value::Number(n) => n.as_f64().map(num_value).unwrap_or(Value::Null),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), js(v))).collect()),
        Value::Array(a) => Value::Array(a.iter().map(js).collect()),
        other => other.clone(),
    }
}

#[test]
fn every_step_as_the_web_answered_it() {
    let v = vectors();
    let store = Arc::new(Names::default());
    let now = Arc::new(std::sync::atomic::AtomicI64::new(0));
    let n = now.clone();
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(std::sync::atomic::Ordering::SeqCst)) });
    let mut info = initial();
    let mut shell: Option<Value> = None;
    let mut apple = false;
    let mut pc: Option<String> = None;
    let steps = v["steps"].as_array().unwrap();
    for (i, step) in steps.iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let t = a["now"].as_i64().unwrap();
        now.store(t, std::sync::atomic::Ordering::SeqCst);
        let op = a["op"].as_str().unwrap();
        let at = format!("step {i} ({op})");
        let mut out = Value::Null;
        let mut ask = |m: &mut AppModel, q: Value| m.query(Card::App, json!({ "version": q })).unwrap();
        match op {
            "fetch" => {
                let ans = &a["answer"];
                if ans.is_object() {
                    let server = ans.get("buildCommit").cloned().unwrap_or(Value::Null);
                    let latest = ans.get("nativeLatest").cloned().unwrap_or(Value::Null);
                    let after = ans.get("nativeHardRequiredAfter").cloned().unwrap_or(Value::Null);
                    let code = ans.get("nativeHardRequiredCode").cloned().unwrap_or(Value::Null);
                    let native = ask(&mut m, json!({ "q": "shellNative", "shell": shell.clone(), "latest": latest, "hardAt": step["deadline"], "hardCode": code }));
                    let over = store.0.lock().unwrap().get("version-hard-after-ms").cloned();
                    let d = m.act(Card::App, json!({ "version": { "op": "drift", "local": LOCAL, "server": server, "override": over } })).unwrap();
                    if let Some(c) = d.get("clear") {
                        let prefixes: Vec<String> = c["prefixes"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().into()).collect();
                        let keep = c["keep"].as_str().map(String::from);
                        store.0.lock().unwrap().retain(|k, _| !prefixes.iter().any(|p| k.starts_with(p)) || Some(k) == keep.as_ref());
                    }
                    info = json!({
                        "state": d["state"], "localCommit": LOCAL, "serverCommit": server,
                        "channel": ans.get("channel").cloned().unwrap_or(Value::Null), "buildTime": ans.get("buildTime").cloned().unwrap_or(Value::Null),
                        // 5317: live commit's time as the web keeps it (a number, else null).
                        "serverCommitMs": ans.get("buildCommitMs").filter(|v| v.is_number()).cloned().unwrap_or(Value::Null),
                        "driftSince": d["driftSince"], "hardAfterMs": d["hardAfterMs"], "hardRemainingMs": d["hardRemainingMs"],
                        "nativeState": native["state"], "nativeLocalCode": native["localCode"], "nativeLatestCode": latest, "nativeHardRequiredAfter": after,
                    });
                }
                out = info.clone();
            }
            "set" => {
                store.0.lock().unwrap().insert(a["key"].as_str().unwrap().into(), a["value"].as_str().unwrap().into());
            }
            "drop" => {
                store.0.lock().unwrap().remove(a["key"].as_str().unwrap());
            }
            "apple" => apple = true,
            "pc" => {
                apple = false;
                pc = Some("Windows v0.0.99".into());
                out = json!("Windows v0.0.99");
            }
            "shell" => {
                shell = Some(json!({ "platform": "android", "versionCode": 700, "applicationId": "eu.aregoland.app" }));
                out = json!(true);
            }
            "shellIs" => shell = Some(a["shell"].clone()),
            "line" => {
                let s = shell.as_ref().map(|s| json!({ "platform": s["platform"], "versionCode": s["versionCode"], "applicationId": s["applicationId"] }));
                let latest = info["nativeLatestCode"].clone();
                out = ask(&mut m, json!({
                    "q": "line", "shell": s, "pc": if shell.is_none() { json!(pc) } else { Value::Null },
                    "apple": shell.is_none() && apple, "latest": if latest.is_number() { latest } else { Value::Null },
                    "local": LOCAL, "server": info["serverCommit"], "ready": false,
                }));
            }
            "native" => {
                out = ask(&mut m, json!({ "q": "native", "local": a["local"], "latest": a["latest"], "hardAt": step["deadline"], "hardCode": a["code"], "now": t }));
            }
            "web" => {
                let server = a["server"].clone();
                out = ask(&mut m, json!({ "q": "webPart", "shellLine": a["shellLine"], "local": a["local"], "server": server, "ready": a["ready"] }));
            }
            other => panic!("unknown op {other}"),
        }
        assert_eq!(js(&out), js(&step["out"]), "{at}: answer");
        let marks: serde_json::Map<String, Value> = store.0.lock().unwrap().iter().filter(|(k, _)| k.starts_with("version-")).map(|(k, v)| (k.clone(), json!(v))).collect();
        assert_eq!(Value::Object(marks), step["marks"], "{at}: marks");
    }
}
