//! The app's name, room and recipient rules against the web app's vectors
//! (app-names.json, 4931c; writer `scripts/native-shared/vectors/app-names.ts`,
//! written from `app-helpers.ts` before it ran on the core, on real stores
//! with the child lock's gates and the guardian inbox played). Every step
//! replays through card App's part `names` from the facts the stores held
//! (`facts`): the name cascades, the own name, rooms, recipients, the child
//! lock's routing (and the name that went to the guardians) and the
//! notification settings — the answers byte for byte as the web wrote them,
//! a throw where the web threw. „Unbekannt" is the web's text (`unknown`),
//! the AL-ID's shape check the web's own.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/app-names.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The arguments as one JSON text: each recorded member's text as it is (an absent one left out).
fn args(members: &[(&str, Option<String>)]) -> String {
    let inner: Vec<String> = members.iter().filter_map(|(k, v)| v.as_ref().map(|v| format!("{}:{v}", json!(k)))).collect();
    format!("{{{}}}", inner.join(","))
}

fn ask(m: &AppModel, q: &str, a: String) -> Result<Jv, String> {
    let out = m.query(Card::App, json!({ "names": { "q": q, "a": a } })).map_err(|e| e.to_string())?;
    let out = Jv::parse(out.as_str().unwrap()).unwrap();
    assert!(out.get("need").is_none(), "{q}: all facts were given, yet it needs {:?}", out.get("need"));
    Ok(out.get("v").cloned().unwrap_or(Jv::Null))
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 500);
    let unknown = json!(doc["unknown"].as_str().unwrap()).to_string();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let arg = |k: &str| s["args"][k].as_str().map(str::to_string);
        let facts = Some(s["facts"].as_str().unwrap().to_string());
        let unk = Some(unknown.clone());
        let base = |extra: &[(&str, Option<String>)]| {
            let mut v: Vec<(&str, Option<String>)> = vec![("f", facts.clone()), ("unknown", unk.clone())];
            v.extend_from_slice(extra);
            args(&v)
        };
        // The web's `?? „Unbekannt"` beside a known name.
        let or_unknown = |v: Jv| if matches!(v, Jv::Null) { Jv::parse(&unknown).unwrap() } else { v };
        let got: Result<Jv, String> = match f {
            "nick" | "contactAlId" | "hasLocalRow" => ask(&m, f, base(&[("id", arg("id"))])),
            "known" => ask(&m, "known", base(&[("id", arg("id")), ("noNick", arg("noNick"))])),
            "display" => ask(&m, "known", base(&[("id", arg("id"))])).map(or_unknown),
            "shareable" => ask(&m, "known", base(&[("id", arg("id")), ("noNick", Some("true".into()))])).map(or_unknown),
            "knownShareable" => ask(&m, "known", base(&[("id", arg("id")), ("noNick", Some("true".into()))])),
            "memberKnown" => ask(&m, "memberKnown", base(&[("id", arg("id")), ("me", arg("me"))])),
            "memberName" => ask(&m, "memberKnown", base(&[("id", arg("id")), ("me", arg("me"))])).map(or_unknown),
            "groupSender" => ask(&m, "groupSender", base(&[("id", arg("id")), ("groupId", arg("groupId")), ("wire", arg("wire")), ("me", arg("me"))])),
            "peerName" | "peerLabel" => ask(&m, f, base(&[("id", arg("id")), ("wire", arg("wire"))])),
            "memberShareable" => ask(&m, f, base(&[("id", arg("id")), ("wire", arg("wire")), ("alId", arg("alId"))])),
            "requestKnown" => ask(&m, f, base(&[("id", arg("id")), ("displayName", arg("displayName"))])),
            "requestName" => ask(&m, "requestKnown", base(&[("id", arg("id"))])).map(or_unknown),
            "ownKnown" | "ownShareable" | "mainLabel" => ask(&m, f, base(&[])),
            "ownDisplay" => ask(&m, "ownKnown", base(&[])).map(or_unknown),
            "ownAs" | "ownAlIdAs" => ask(&m, f, base(&[("id", Some(arg("id").unwrap_or_else(|| "null".into())))])),
            "peerFromRoom" | "canonicalRoom" => ask(&m, f, base(&[("room", arg("room")), ("me", Some(arg("me").unwrap_or_else(|| "null".into())))])),
            "groupRecipients" | "contentRecipients" => {
                let members: Value = serde_json::from_str(&arg("members").unwrap()).unwrap();
                let ids: Vec<Value> = members.as_array().unwrap().iter().map(|x| json!({ "deviceId": x["deviceId"] })).collect();
                ask(&m, f, base(&[("me", arg("me")), ("members", Some(Value::Array(ids).to_string()))]))
            }
            "childLock" => ask(&m, f, base(&[("id", arg("id")), ("senderName", arg("senderName"))])),
            "notif" => {
                let ret: Value = serde_json::from_str(s["ret"].as_str().unwrap()).unwrap();
                ask(&m, f, base(&[("push", Some(ret["push"].to_string())), ("stored", arg("stored"))]))
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        let ret = s["ret"].as_str();
        match (ret, got) {
            (Some(r), Err(e)) if r.starts_with("throws ") => assert!(e.contains(&format!("{}:", &r[7..])), "{name}: {e}"),
            (Some(r), Ok(v)) if f == "childLock" => {
                let fwd: Value = serde_json::from_str(s["forwarded"].as_str().unwrap()).unwrap();
                match v {
                    Jv::Bool(b) => {
                        assert_eq!(json!(b).to_string(), r, "{name}");
                        assert_eq!(fwd, json!([]), "{name}: nothing forwarded");
                    }
                    o => {
                        assert_eq!(r, "true", "{name}");
                        assert_eq!(json!(fwd[0]["fromDisplayName"]).to_string(), o.get("name").unwrap().text(), "{name}: the name forwarded");
                    }
                }
            }
            // The AL-ID's shape is the web's check (`normalizeAlId`): a known one went through unchanged.
            (Some(r), Ok(v)) if f == "ownAlIdAs" => {
                if r != "null" {
                    assert_eq!(v.text(), r, "{name}");
                }
            }
            (Some(r), Ok(v)) => assert_eq!(v.text(), r, "{name}"),
            (r, g) => panic!("{name}: web {r:?}, core {g:?}"),
        }
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert!(seen.len() >= 25, "{seen:?}");
    assert!(seen["known"] >= 40 && seen["childLock"] >= 100 && seen["groupSender"] >= 80, "{seen:?}");
}
