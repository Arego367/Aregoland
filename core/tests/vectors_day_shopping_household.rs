//! The shopping list's household side against the web app's vectors
//! (`day-shopping-household.json`, 3897an; writer
//! `scripts/native-shared/vectors/day-shopping-household.ts`, written before the
//! web ran it on the core): every step replays through the JSON face as the
//! adapter calls it — `Date.parse` of an ISO stamp answered when the core asks,
//! whether a device is the sender's person from what the writer recorded — and
//! gives the same return value, the same change events, the same hand-overs to
//! the own devices in order, the same announcements (to the roster the web
//! reads after the change, or to the one handed back) and the same stored bytes.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-shopping-household.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(v: Option<&Jv>) -> String {
    v.and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default()
}

/// One call, the parses answered until the core stops asking.
fn call(r: &mut Rig, k: &str, q: &str, a: &str, provens: &Value) -> Result<Jv, &'static str> {
    let Some(Jv::Obj(base)) = Jv::parse(a) else { panic!("args {a}") };
    let mut parses = serde_json::Map::new();
    loop {
        let mut o = base.clone();
        o.set("clock", Jv::parse(&json!({ "walls": {}, "days": {}, "parses": parses, "provens": provens }).to_string()).unwrap());
        let c = json!({ "tasks": { "q": q, "args": Jv::Obj(o).text() } });
        let out = if k == "q" { r.m.query(Card::Day, c) } else { r.m.act(Card::Day, c) };
        let v = match out {
            Ok(Value::String(t)) => Jv::parse(&t).unwrap().get("v").cloned().unwrap(),
            Ok(v) => panic!("an answer that is no text: {v}"),
            Err(CoreError::Format(m)) if m.contains("TypeError: ") => return Err("TypeError"),
            Err(e) => panic!("{e}"),
        };
        match v.get("need") {
            Some(Jv::Arr(need)) => {
                for n in need {
                    let t = text(n.get("t"));
                    parses.insert(t.clone(), parse_iso(&t).map(|ms| json!(ms)).unwrap_or(Value::Null));
                }
            }
            _ => return Ok(v),
        }
    }
}

#[test]
fn day_shopping_household_replay() {
    let d = doc();
    let keys: Vec<String> = d["keys"].as_array().unwrap().iter().map(s).collect();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        r.now.store(now, Ordering::SeqCst);
        // A bare family prefix (`…_id_` without an identity) is no key the
        // core can hold; the web drops its empty id from the scopes anyway.
        for (k, v) in sc["seed"].as_object().unwrap() {
            if let Some(key) = LocalKey::known(k) {
                r.store.raw_put(&key, Some(v.as_str().unwrap()));
            }
        }
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (k, q, a) = (s(&st["k"]), s(&st["q"]), s(&st["a"]));
            let args: Value = serde_json::from_str(&a).unwrap();
            let provens = st["in"]["provens"].clone();
            let provens = if provens.is_null() { json!({}) } else { provens };
            let (ret, fx) = match call(&mut r, &k, &q, &a, &provens) {
                Err(e) => (json!({ "throws": e }).to_string(), Jv::Arr(Vec::new())),
                Ok(v) => {
                    let mut o = aregoland_core::js::JsObject::new();
                    o.set("v", v.get("ret").cloned().unwrap());
                    (Jv::Obj(o).text(), v.get("fx").cloned().unwrap_or(Jv::Arr(Vec::new())))
                }
            };
            assert_eq!(ret, s(&st["ret"]), "{name} step {i} ({q}): answer to {a}");
            let (mut ev, mut sync, mut send) = (Vec::new(), Vec::new(), Vec::new());
            if let Jv::Arr(list) = &fx {
                for e in list {
                    match text(e.get("e")).as_str() {
                        "shopChanged" => ev.push("aregoland-shopping-changed".to_string()),
                        "shopSync" => {
                            let pot = text(e.get("pot"));
                            let entry = e.get("entry");
                            let id = if pot.ends_with("_identity") {
                                text(entry.and_then(|x| x.get("key")))
                            } else if pot == "shopping_member" {
                                text(entry.and_then(|x| x.get("deviceId")))
                            } else {
                                text(entry.and_then(|x| x.get("id")))
                            };
                            sync.push(format!("upsert {pot} {id}"));
                        }
                        "shopSyncRemove" => sync.push(format!("remove {} {}", text(e.get("pot")), text(e.get("id")))),
                        "shopAnnounce" | "shopAnnounceTo" => {
                            let scope = e.get("scope").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
                            let me = args["me"].as_str().unwrap_or("").to_string();
                            if !scope.is_empty() && me.is_empty() {
                                continue;
                            }
                            // `announceShoppingList` reads the roster after the change;
                            // `announceShoppingListTo` gets the one from before.
                            let to: Vec<String> = if text(e.get("e")) == "shopAnnounceTo" {
                                match e.get("recipients") { Some(Jv::Arr(l)) => l.iter().map(|x| text(Some(x))).collect(), _ => Vec::new() }
                            } else {
                                let key = if scope.is_empty() { "aregoland_shopping_members".to_string() } else { format!("aregoland_shopping_members_id_{scope}") };
                                let stored = r.store.inner.get(&LocalKey::known(&key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or("[]".into());
                                let list: Value = serde_json::from_str(&stored).unwrap_or(json!([]));
                                list.as_array().unwrap().iter().filter(|m| m.get("removed") != Some(&json!(true))).filter_map(|m| m["deviceId"].as_str().map(String::from)).collect()
                            };
                            let to: Vec<String> = to.into_iter().filter(|x| !x.is_empty() && *x != me).collect();
                            if !to.is_empty() {
                                let silent = matches!(e.get("silent"), Some(Jv::Bool(true)));
                                send.push(format!("to {}{} from {me}", to.join(","), if silent { " silent" } else { "" }));
                            }
                        }
                        _ => {}
                    }
                }
            }
            let strs = |v: &Value| v.as_array().unwrap().iter().map(s).collect::<Vec<_>>();
            assert_eq!(ev, strs(&st["ev"]), "{name} step {i} ({q}): change events");
            assert_eq!(sync, strs(&st["sync"]), "{name} step {i} ({q}): hand-overs");
            assert_eq!(send, strs(&st["send"]), "{name} step {i} ({q}): announcements");
            for k in &keys {
                let committed = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(committed.map(Value::String).unwrap_or(Value::Null), st["after"]["store"][k], "{name} step {i} ({q}): stored {k}");
            }
            n += 1;
        }
    }
    assert!(n > 90, "{n} steps");
}
