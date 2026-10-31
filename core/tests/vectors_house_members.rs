//! Card 6's member records against the web app's vectors (house-members.json,
//! 4010e; writer `scripts/native-shared/vectors/house-members.ts`, written
//! before the web ran them on the core). Every case replays through the JSON
//! face on the stores the web started from, with what the web read of the
//! device: the signature checks are asked of the core's own account card
//! (card 2), the contacts of its people card (card 4) on the same store, the
//! bundle gate answers from the file's `genuine` table and the bundles learned
//! before, the records this device signs from the strings the web signed. A
//! case that sends replays its stamp, and — every send failed in the writer's
//! rig — the roll-back the adapter asks for. The answer and the stores after
//! are the web's, byte for byte.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const STORES: [(&str, &LocalKey); 2] = [("aregoland_spaces", &keys::AREGOLAND_SPACES), ("aregoland_contacts", &keys::AREGOLAND_CONTACTS)];
/// The ops that write the house store (an action in their last round).
const WRITERS: [&str; 6] = ["publishSpaceAlId", "applyIncomingMemberAlId", "publishSpaceMemberName", "applyIncomingMemberName", "markSpaceVisited", "applyIncomingMemberSeen"];
const SENDING: [(&str, &str); 3] = [("publishSpaceAlId", "rollBackAlId"), ("publishSpaceMemberName", "rollBackName"), ("markSpaceVisited", "rollBackSeen")];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-members.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

/// `normalizeAlId` beyond ASCII: trimmed, Latin letters and digits in
/// hyphen-joined groups, at most 37 units.
fn al_id(s: &str) -> Value {
    let t = s.trim();
    let ok = !t.is_empty() && t.encode_utf16().count() <= 37 && t.split('-').all(|g| !g.is_empty() && g.chars().all(|c| c.is_ascii_digit() || c.is_alphabetic()));
    if ok { json!(t) } else { Value::Null }
}

/// The constants a case reads.
fn constant(name: &str) -> Option<String> {
    Some(match name {
        "MEMBER_SEEN_REFRESH_MS" => "21600000".into(),
        "CLEANUP_THRESHOLD_DAYS" => "[90,180,365]".into(),
        "SPACE_BUNDLE_FRAME" => "\"space-bundle\"".into(),
        "FUTURE_TOLERANCE_MS" => "300000".into(),
        "SPACE_AL_ID_GRANT_MAX_AGE_MS" => "15552000000".into(),
        "SPACE_AL_ID_GRANT_RENEW_AFTER_MS" => "7776000000".into(),
        _ => return None,
    })
}

struct Case<'a> {
    c: &'a Value,
    genuine: &'a [Value],
    known: HashMap<String, Value>,
    me: Value,
}

fn answer(m: &mut AppModel, account: &AppModel, k: &mut Case, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let c = k.c;
    let name = c["name"].as_str().unwrap();
    match need["fn"].as_str().unwrap() {
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retired" => json!(false),
        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
        "alId" => al_id(parsed(&a[0]).as_str().unwrap()),
        "fold" => json!(parsed(&a[0]).as_str().unwrap().trim().to_lowercase()),
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        "contacts" => {
            let r = m.query(Card::People, json!({ "contacts": { "q": "list", "me": k.me } })).unwrap();
            r["list"].clone()
        }
        "accept" => {
            // `acceptSharedAlId({incoming, known, fresher: false})`.
            let incoming = parsed(&a[0]).as_str().map(al_id).unwrap_or(Value::Null);
            let known = parsed(&a[1]).as_str().unwrap_or("").trim().to_string();
            if incoming.is_null() || !known.is_empty() { Value::Null } else { incoming }
        }
        "update" => m.act(Card::People, json!({ "contacts": { "op": "updateAlId", "id": parsed(&a[0]), "alId": parsed(&a[1]), "me": k.me } })).unwrap(),
        "learn" => {
            let (id, offer) = (parsed(&a[0]), parsed(&a[1]));
            let ok = k.genuine.iter().find(|g| g["id"] == id && g["offer"] == offer).map(|g| g["ok"] == true).unwrap_or(false);
            let sig = offer["bundle"]["accountSig"].clone();
            let id = id.as_str().unwrap().to_string();
            let learned = ok && k.known.get(&id) != Some(&sig);
            if ok {
                k.known.insert(id, sig);
            }
            json!({ "ok": ok, "learned": learned })
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

/// One op through the roles part: asked until nothing is missing, the last
/// round an action when it writes.
fn run(m: &mut AppModel, account: &AppModel, k: &mut Case, op: &str, args: &Map<String, Value>, write: bool) -> Result<Value, CoreError> {
    let name = k.c["name"].as_str().unwrap().to_string();
    let mut answers = Map::new();
    for _ in 0..600 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    let key = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&key), "{name}: asked twice: {key}");
                    let a = answer(m, account, k, n);
                    answers.insert(key, a);
                }
            }
            Ok(_) if write => {
                let mut q = args.clone();
                q.insert("op".into(), json!(op));
                q.insert("answers".into(), Value::Object(answers));
                return m.act(Card::House, json!({ "roles": q }));
            }
            other => return other,
        }
    }
    panic!("{name}: still asking");
}

/// The `ret` member's own JSON text of `{ret, changed, …}` (member order kept).
fn ret_text(t: &str) -> Option<String> {
    let start = t.find("{\"ret\":")? + 7;
    let end = t.rfind(",\"changed\":")?;
    Some(t[start..end].to_string())
}

fn stores_text(store: &MemoryStore) -> String {
    let parts: Vec<String> = STORES
        .iter()
        .map(|(k, key)| {
            let held = store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            format!("\"{k}\":{}", held.map_or("null".to_string(), |t| serde_json::to_string(&t).unwrap()))
        })
        .collect();
    format!("{{{}}}", parts.join(","))
}

#[test]
fn house_members_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 250, "house-members.json: {} cases", cases.len());
    let genuine = doc["genuine"].as_array().unwrap();
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        if let Some(t) = constant(fun) {
            assert_eq!(json!(t), c["ret"], "{name}");
            continue;
        }
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, key) in STORES {
            if let Some(v) = c["seed"].get(k).and_then(Value::as_str) {
                store.put(key, v.as_bytes()).unwrap();
            }
        }
        if let Some(v) = c["seed"].get("aregoland_identity").and_then(Value::as_str) {
            store.put(&keys::AREGOLAND_IDENTITY, v.as_bytes()).unwrap();
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let known = c["known"].as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
        let mut k = Case { c, genuine, known, me: doc["people"]["F"]["id"].clone() };
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        args.insert("clock".into(), json!(now.to_string()));
        let dev = &c["device"];
        // What the adapter reads of this device.
        let me = dev["me"].clone();
        match fun {
            "publishSpaceAlId" => {
                args.insert("me".into(), me.clone());
                args.insert("alId".into(), dev["alId"].clone());
            }
            "publishSpaceMemberName" => {
                args.insert("me".into(), me.clone());
                args.insert("profile".into(), dev["profile"].clone());
                args.insert("name".into(), dev["name"].clone());
            }
            "markSpaceVisited" | "applyIncomingMemberAlId" | "applyIncomingMemberName" => {
                args.insert("me".into(), me.clone());
            }
            _ => {}
        }
        let write = WRITERS.contains(&fun) || fun == "rememberMemberBundle";
        let out = run(&mut m, &account, &mut k, fun, &args, write);
        let got = match out {
            Ok(Value::String(t)) if WRITERS.contains(&fun) => {
                let w: Value = serde_json::from_str(&t).unwrap();
                if let Some((_, back_op)) = SENDING.iter().find(|(f, _)| *f == fun) {
                    // The stamp, the stores right after it, the failed send, the roll-back.
                    let ret = &w["ret"];
                    let stamped = stores_text(&store);
                    let sent = ret.get("message").is_some();
                    if sent {
                        let back = &ret["prev"];
                        let mut b = Map::new();
                        b.insert("clock".into(), json!(now.to_string()));
                        b.insert("spaceId".into(), c["args"]["spaceId"].clone());
                        b.insert("deviceId".into(), if fun == "markSpaceVisited" { json!(back["deviceId"].to_string()) } else { me.clone() });
                        b.insert("stamp".into(), json!(back["stamp"].to_string()));
                        if let Some(p) = back.get("prev") {
                            b.insert("prev".into(), json!(p.to_string()));
                        }
                        run(&mut m, &account, &mut k, back_op, &b, true).unwrap();
                    }
                    let to = ret["announcedTo"].to_string();
                    Value::String(format!("{{\"stamped\":{},\"announcedTo\":{}{},\"stores\":{}}}", ret["stamped"], to, if sent { ",\"sent\":false" } else { "" }, stamped))
                } else {
                    if let Some(adopt) = w.get("adopt") {
                        // The adapter hands the sender's entry to the contacts.
                        let mut b = Map::new();
                        b.insert("clock".into(), json!(now.to_string()));
                        b.insert("members".into(), json!(adopt.to_string()));
                        b.insert("opts".into(), json!(json!({ "authenticatedSender": parsed(&c["args"]["senderDeviceId"]) }).to_string()));
                        run(&mut m, &account, &mut k, "adoptRosterAlIdsIntoContacts", &b, false).unwrap();
                    }
                    ret_text(&t).map_or(Value::Null, Value::String)
                }
            }
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}: answer");
        for (key_name, key) in STORES {
            let held = store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][key_name].as_str(), "{name}: {key_name}");
        }
    }
}
