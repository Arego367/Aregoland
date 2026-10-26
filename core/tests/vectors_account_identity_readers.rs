//! The account card's identity part, its readers and writers outside
//! identity.ts, against the web app's vectors (account-identity-readers.json,
//! 3906a; writer `scripts/native-shared/vectors/account-identity-readers.ts`,
//! written before the web ran them on the core): every step goes through card
//! 2's JSON face exactly as the adapters call it (child-lock.ts,
//! media-holders.ts, media-reduce-consent.ts, room-tasks.ts,
//! child-device-aliases.ts, shared-contact-profiles.ts, own-profile-sync.ts,
//! child-account-sync.ts, profile-avatar.ts, demo-data.ts), with what stays on the web — the profile,
//! the child settings, the anchors, the initials — done here as the web does
//! it, and gives the same answers and stores the same bytes in the identity.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::js::js_string;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-identity-readers.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    /// The child lock's session flag (child-lock.ts).
    unsaved: bool,
    /// The keys only the web reads: profile, child settings, anchors.
    web: HashMap<String, String>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    Rig { m: AppModel::new(cx), store, unsaved: false, web: HashMap::new() }
}

fn truthy(v: Option<&Value>) -> bool {
    aregoland_core::js::truthy(v)
}

/// `JSON.parse(text)`; `None` where it threw.
fn parse(text: &str) -> Option<Value> {
    serde_json::from_str(text).ok()
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "identity": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "identity": q })).map_err(|e| e.to_string())
    }
    fn identity(&self) -> Value {
        self.store.get(&keys::AREGOLAND_IDENTITY).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn web(&self, k: &str) -> Option<&str> {
        self.web.get(k).map(String::as_str)
    }

    /// `getGuardianAnchorIds()`.
    fn anchors(&self) -> Vec<String> {
        let Some(list) = self.web("aregoland_guardian_anchors").and_then(parse) else { return Vec::new() };
        list.as_array().map(|a| a.iter().filter_map(|x| x["id"].as_str().map(str::to_string)).collect()).unwrap_or_default()
    }

    /// `childMaxCallParticipants` (child-lock.ts).
    fn call_limit(&self) -> Value {
        let inf = json!("Infinity");
        if self.ask(json!({ "q": "childFlag", "loose": true })).unwrap() != json!(true) {
            return inf;
        }
        let Some(settings) = parse(self.web("aregoland_child_settings").unwrap_or("{}")) else { return inf };
        if settings.is_null() {
            return inf;
        }
        match settings.get("max_call_participants") {
            None | Some(Value::Null) => inf,
            Some(n) => n.clone(),
        }
    }

    /// `loadOwnProfile()?.displayName ?? null`.
    fn own_profile(&self) -> Value {
        let p = self.web("aregoland_profile").map_or(Some(Value::Null), parse).unwrap_or(Value::Null);
        if !(p.is_object() || p.is_array()) {
            return Value::Null;
        }
        self.ask(json!({ "q": "nameText" })).unwrap()
    }

    /// `loadAvatar()` (profile-avatar.ts).
    fn avatar(&self) -> Value {
        let none = json!({ "avatarBase64": null, "initials": "" });
        let Some(profile) = parse(self.web("aregoland_profile").unwrap_or("{}")) else { return none };
        if profile.is_null() {
            return none;
        }
        let named = truthy(profile.get("firstName"));
        let Ok(record) = self.ask(json!({ "q": "avatarName", "named": named })) else { return none };
        let source: Vec<u16> = if named {
            let last = match profile.get("lastName") {
                None | Some(Value::Null) => String::new(),
                Some(l) => js_string(l),
            };
            format!("{} {}", js_string(&profile["firstName"]), last).encode_utf16().collect()
        } else if let Some(n) = record.as_str() {
            n.encode_utf16().collect()
        } else {
            let al = self.ask(json!({ "q": "alId" })).unwrap();
            let al = al.as_str().unwrap_or("");
            let al = if al.len() >= 3 && al[..3].eq_ignore_ascii_case("AL-") { &al[3..] } else { al };
            al.chars().filter(char::is_ascii_alphanumeric).collect::<String>().encode_utf16().collect()
        };
        let parts: Vec<&[u16]> = source.split(|&u| u == b' ' as u16).collect();
        let first = parts[0];
        let last: Vec<u16> = parts[1..].join(&(b' ' as u16));
        let upper = |u: Option<&u16>| -> Vec<u16> {
            match u.and_then(|&u| char::from_u32(u as u32)) {
                Some(c) => c.to_uppercase().collect::<String>().encode_utf16().collect(),
                None => u.map(|&u| vec![u]).unwrap_or_default(),
            }
        };
        let mut initials = upper(first.first());
        initials.extend(upper(last.first().or(first.get(1))));
        json!({ "avatarBase64": profile.get("avatarBase64").cloned().unwrap_or(Value::Null), "initials": String::from_utf16(&initials).unwrap() })
    }

    /// `applyProfile(value)`'s identity half: the events it leaves.
    fn apply(&mut self, value: &Value) -> Vec<Value> {
        if value.is_null() {
            return self.clear();
        }
        let name = value.get("displayName").cloned().unwrap_or(Value::Null);
        let blank = |k: &str| match value.get(k) {
            None | Some(Value::Null) => true,
            Some(v) => js_string(v).trim().is_empty(),
        };
        let names_cleared = name == json!("") && blank("firstName") && blank("lastName");
        if truthy(Some(&name)) || names_cleared {
            self.act(json!({ "op": "syncName", "name": name })).unwrap();
        }
        vec![json!({ "type": "aregoland-profile-updated" })]
    }

    /// `clearOwnProfileLocally`'s identity half; the events come from the
    /// vector (the withdrawal is the profile module's), checked against the answer.
    fn clear(&mut self) -> Vec<Value> {
        let before = self.identity();
        let cleared = self.act(json!({ "op": "clearSyncedName" })).unwrap();
        assert_eq!(cleared == json!(true), before != self.identity(), "a cleared name is a written one");
        if cleared == json!(true) { vec![json!({ "type": "aregoland-profile-updated" })] } else { Vec::new() }
    }
}

#[test]
fn account_identity_readers_vectors() {
    let doc = vectors();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for step in sc["steps"].as_array().unwrap() {
            let what = format!("{} {}", sc["name"], step);
            let mut ret = Value::Null;
            let mut error: Option<&str> = None;
            let mut events: Option<Vec<Value>> = None;
            match step["op"].as_str().unwrap() {
                "raw" => {
                    let k = step["key"].as_str().unwrap();
                    let core_key = match k {
                        "aregoland_identity" => Some(keys::AREGOLAND_IDENTITY),
                        "aregoland_al_id" => Some(keys::AREGOLAND_AL_ID),
                        _ => None,
                    };
                    match (&step["value"], core_key) {
                        (Value::Null, Some(key)) => r.store.remove(&key).unwrap(),
                        (Value::String(s), Some(key)) => r.store.put(&key, s.as_bytes()).unwrap(),
                        (Value::Null, None) => {
                            r.web.remove(k);
                        }
                        (Value::String(s), None) => {
                            r.web.insert(k.to_string(), s.clone());
                        }
                        (other, _) => panic!("not a stored string: {other}"),
                    }
                }
                "unsaved" => r.unsaved = step["value"].as_bool().unwrap(),
                "childFlag" => ret = if r.unsaved { json!(true) } else { r.ask(json!({ "q": "childFlag" })).unwrap() },
                "callLimit" => ret = r.call_limit(),
                "holderId" | "reduceId" | "roomTaskId" => ret = r.ask(json!({ "q": "deviceIdRaw" })).unwrap(),
                "rosterId" => ret = r.ask(json!({ "q": "deviceIdRaw" })).unwrap().as_str().map_or(json!(""), |s| json!(s)),
                "aliasId" => {
                    let id = r.ask(json!({ "q": "deviceIdRaw" })).unwrap();
                    ret = json!(id.as_str().unwrap_or("").trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}'));
                }
                "shareName" => ret = r.ask(json!({ "q": "shareName" })).unwrap(),
                "ownProfile" => ret = r.own_profile(),
                "avatar" => ret = r.avatar(),
                "apply" => events = Some(r.apply(&step["value"])),
                "clear" => {
                    let ev = r.clear();
                    // The vector's events also carry a first withdrawal; a cleared name always tells.
                    if !ev.is_empty() {
                        assert!(!step["events"].as_array().unwrap().is_empty(), "{what}");
                    }
                }
                "restore" => {
                    let anchors = r.anchors();
                    let wrote = r.act(json!({ "op": "restoreChild", "guardians": step["guardians"], "anchors": anchors })).unwrap();
                    events = Some(if wrote == json!(true) { vec![json!({ "type": "aregoland-family-refresh" })] } else { Vec::new() });
                }
                "demoGuardians" => {
                    if r.act(json!({ "op": "demoGuardians", "ids": step["ids"] })).is_err() {
                        error = Some("threw");
                    }
                }
                other => panic!("no op {other}"),
            }
            assert_eq!(ret, step["ret"], "answer of {what}");
            assert_eq!(error.map(Value::from).unwrap_or(Value::Null), step["error"], "throw of {what}");
            if let Some(ev) = events {
                assert_eq!(Value::Array(ev), step["events"], "events of {what}");
            }
            assert_eq!(r.identity(), step["after"]["aregoland_identity"], "stored identity after {what}");
            // The profile is the web's: taken over as the step left it.
            match &step["after"]["aregoland_profile"] {
                Value::String(s) => {
                    r.web.insert("aregoland_profile".into(), s.clone());
                }
                _ => {
                    r.web.remove("aregoland_profile");
                }
            }
            steps += 1;
        }
    }
    assert!(steps > 400, "the vectors carry every step ({steps})");
}
