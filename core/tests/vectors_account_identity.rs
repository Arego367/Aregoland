//! The account card's identity part, against the web app's vectors
//! (account-identity.json, 3642 card 2 part 2; writer
//! `scripts/native-shared/vectors/account-identity.ts`, written before the web
//! ran them on the core): every step goes through card 2's JSON face exactly
//! as `src/app/auth/identity.ts` calls it — the composite ones (linking this
//! device, the staged link, the anchor) as the adapter's sequence of calls,
//! with the server's answers of the vector — and gives the same answers and
//! stores the same bytes in every key the part owns. Keys other modules
//! write (the age level, the device trust) are taken over from the vector
//! after each step.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-identity.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The keys the identity part writes — checked after every step.
const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_identity", keys::AREGOLAND_IDENTITY),
    ("aregoland_identity_link_staged", keys::AREGOLAND_IDENTITY_LINK_STAGED),
    ("aregoland_elected_main_device", keys::AREGOLAND_ELECTED_MAIN_DEVICE),
    ("aregoland_own_device_order", keys::AREGOLAND_OWN_DEVICE_ORDER),
    ("aregoland_al_id", keys::AREGOLAND_AL_ID),
    ("aregoland_own_device_name", keys::AREGOLAND_OWN_DEVICE_NAME),
    ("aregoland_eudi_hash", keys::AREGOLAND_EUDI_HASH),
];

/// Written by other modules (card 0's age level, the device trust).
const OTHERS: &[(&str, LocalKey)] = &[("aregoland_fsk", keys::AREGOLAND_FSK), ("aregoland_device_trusted", keys::AREGOLAND_DEVICE_TRUSTED)];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
    /// The child lock's session flag (child-lock.ts), as the adapter sets it.
    unsaved: bool,
    /// The anchored guardian ids (`getGuardianAnchorIds`).
    anchors: Vec<String>,
    /// The platform's default device name in the writer's environment.
    fallback: String,
}

fn rig(fallback: &str) -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, unsaved: false, anchors: Vec::new(), fallback: fallback.to_string() }
}

fn js_trim(s: &str) -> String {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_string()
}

/// `JSON.stringify(v.k)` of a record text, member order kept.
fn member_text(record: &str, k: &str) -> String {
    Jv::parse(record).unwrap().get(k).unwrap().text()
}

fn get_str(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "identity": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn try_act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "identity": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "identity": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn set(&self, key: &LocalKey, v: &Value) {
        match v {
            Value::Null => self.store.remove(key).unwrap(),
            Value::String(s) => self.store.put(key, s.as_bytes()).unwrap(),
            other => panic!("not a stored string: {other}"),
        }
    }

    /// `readStagedLink()` as parsed by the adapter: (hash, identity text, chain).
    fn staged(&mut self) -> Option<(String, String, Value)> {
        let t = self.act(json!({ "op": "staged" }));
        let t = t.as_str()?.to_string();
        let v: Value = serde_json::from_str(&t).unwrap();
        Some((v["hash"].as_str().unwrap().to_string(), member_text(&t, "identity"), v["attestationChain"].clone()))
    }

    fn recovered(&mut self, hash: &str, is_child: bool, guardian_ids: Value, profile_name: Option<Value>, identity_name: Option<Value>) {
        let anchors = self.anchors.clone();
        self.act(json!({ "op": "recovered", "hash": hash, "isChild": is_child, "guardianIds": guardian_ids, "anchors": anchors }));
        let mut a = json!({ "op": "recoveredName" });
        if let Some(p) = profile_name {
            a["profileName"] = p;
        }
        if let Some(n) = identity_name {
            a["identityName"] = n;
        }
        self.act(a);
    }

    /// `resumeStagedLink` with the server's answers of the step.
    fn resume(&mut self, server: &Value) -> &'static str {
        let Some((hash, identity, _)) = self.staged() else { return "none" };
        let status = match server.get("/whoami") {
            Some(Value::Array(a)) => a[0].as_u64().unwrap(),
            _ => 0,
        };
        if status == 404 || status == 410 {
            return "not_linked";
        }
        if status != 200 {
            return "unknown";
        }
        let data = match server.get("/eudi/recover") {
            Some(Value::Array(a)) if a[0] == json!(200) => a[1].clone(),
            _ => return "unknown",
        };
        if !(data["found"].as_bool().unwrap_or(false) && data["device_id"].is_string()) {
            return "unknown";
        }
        assert_eq!(self.act(json!({ "op": "store", "text": identity })), json!(true));
        self.act(json!({ "op": "dropStaged" }));
        let guardians: Vec<Value> = [data.get("guardian_1"), data.get("guardian_2")].into_iter().flatten().filter(|g| g.as_str().is_some_and(|s| !s.is_empty())).cloned().collect();
        let profile_name = data.get("profile").and_then(|p| p.get("displayName")).cloned();
        let identity_name = Jv::parse(&identity).unwrap().get("displayName").map(Jv::to_value);
        let is_child = data.get("is_child").is_some_and(|c| c.as_bool() == Some(true));
        self.recovered(&hash, is_child, Value::Array(guardians), profile_name, identity_name);
        "adopted"
    }

    /// `addThisDeviceToEudi`, the adapter's calls; `Err` = what it threw.
    fn link(&mut self, step: &Value) -> Result<String, String> {
        let normalized = js_trim(step["hash"].as_str().unwrap());
        let server = &step["server"];
        let existing = &step["existing"];
        if let Some((hash, _, _)) = self.staged() {
            if hash != normalized {
                match self.resume(server) {
                    "not_linked" => {
                        self.act(json!({ "op": "discardStaged" }));
                    }
                    "unknown" => return Err("identity_link_pending".into()),
                    _ => {}
                }
            }
        }
        let profile_name = existing.get("profile").and_then(|p| p.get("displayName")).cloned();
        let staged = self.staged().filter(|(h, _, _)| *h == normalized);
        // The keys are drawn by the platform: taken from what the step left.
        let known = step["ret"].as_str().map(str::to_string).or_else(|| {
            let s = step["after"]["store"]["aregoland_identity_link_staged"].as_str()?;
            Some(member_text(s, "identity"))
        });
        let identity = match &staged {
            Some((_, text, _)) => text.clone(),
            None => {
                let (device_id, public, private) = match &known {
                    Some(k) => (get_str(&serde_json::from_str(k).unwrap(), "deviceId").unwrap(), member_text(k, "publicKeyJwk"), member_text(k, "privateKeyJwk")),
                    // Refused by the server: the staged copy goes again, its keys never show.
                    None => ("0123456789abcdef0123abcd".into(), r#"{"kty":"EC"}"#.into(), r#"{"kty":"EC","d":"x"}"#.into()),
                };
                let mut q = json!({ "q": "make", "kind": "software", "deviceId": device_id, "fromProfile": true, "publicKeyJwk": public, "privateKeyJwk": private });
                if let Some(p) = &profile_name {
                    q["name"] = p.clone();
                }
                let made = self.ask(q).as_str().unwrap().to_string();
                if let Some(k) = &known {
                    assert_eq!(&made, k, "the record a link makes");
                }
                made
            }
        };
        if staged.is_none() {
            assert_eq!(self.act(json!({ "op": "stage", "hash": normalized, "text": identity, "chain": null })), json!(true));
        }
        let previous = self.ask(json!({ "q": "deviceNameRaw" }));
        let name = step.get("deviceName").cloned().unwrap_or_else(|| json!(self.fallback));
        self.act(json!({ "op": "setDeviceName", "name": name }));
        let answer = server.get("/identity/link").cloned();
        let ok = matches!(&answer, Some(Value::Array(a)) if a[0].as_u64().unwrap() < 300);
        if !ok {
            self.act(json!({ "op": "restoreDeviceName", "raw": previous }));
            if matches!(answer, Some(Value::Array(_))) {
                self.act(json!({ "op": "dropStaged" }));
                return Err("identity_link_failed".into());
            }
            return Err("fetch failed".into());
        }
        assert_eq!(self.act(json!({ "op": "store", "text": identity })), json!(true));
        self.act(json!({ "op": "dropStaged" }));
        let identity_name = Jv::parse(&identity).unwrap().get("displayName").map(Jv::to_value);
        let is_child = existing["isChild"].as_bool().unwrap_or(false);
        self.recovered(&normalized, is_child, existing["guardianIds"].clone(), profile_name, identity_name);
        Ok(identity)
    }
}

fn has_event(step: &Value, kind: &str) -> bool {
    step["events"].as_array().unwrap().iter().any(|e| e["type"] == kind)
}

fn fallback_name(v: &Value) -> String {
    v["scenarios"].as_array().unwrap().iter().flat_map(|s| s["steps"].as_array().unwrap()).find(|s| s["op"] == "deviceName").unwrap()["ret"]["fallback"].as_str().unwrap().to_string()
}

fn run(name: &str, step: &Value, r: &mut Rig) {
    let op = step["op"].as_str().unwrap();
    let label = format!("{name}: {step}");
    if let Some(now) = step.get("now").and_then(Value::as_i64) {
        r.now.store(now, Ordering::SeqCst);
    }
    let ret = &step["ret"];
    match op {
        "raw" => {
            let key = step["key"].as_str().unwrap();
            if key == "aregoland_guardian_anchors" {
                let list: Value = serde_json::from_str(step["value"].as_str().unwrap()).unwrap();
                r.anchors = list.as_array().unwrap().iter().filter_map(|a| get_str(a, "id")).collect();
            } else {
                let k = &OWNED.iter().chain(OTHERS).find(|(n, _)| *n == key).unwrap_or_else(|| panic!("no key {key}")).1;
                r.set(k, &step["value"]);
            }
        }
        "load" => {
            let got = r.act(json!({ "op": "load" }));
            assert_eq!(got.as_str().unwrap_or("null"), ret.as_str().unwrap(), "{label}");
        }
        "create" => {
            let k = ret.as_str().unwrap();
            let id: Value = serde_json::from_str(k).unwrap();
            let got = r.act(json!({ "op": "create", "kind": "software", "deviceId": id["deviceId"], "name": step["name"], "publicKeyJwk": member_text(k, "publicKeyJwk"), "privateKeyJwk": member_text(k, "privateKeyJwk") }));
            assert_eq!(got, json!({ "text": k, "stored": true }), "{label}");
        }
        "verwalter" => assert_eq!(&r.ask(json!({ "q": "guardians" })), ret, "{label}"),
        "confirmed" => assert_eq!(&r.ask(json!({ "q": "confirmed" })), ret, "{label}"),
        "confirmedByServer" => assert_eq!(&r.ask(json!({ "q": "confirmedByServer" })), ret, "{label}"),
        "wasEver" => {
            let id = step["id"].as_str().unwrap();
            let got = if id.is_empty() { json!(false) } else { r.ask(json!({ "q": "wasEver", "id": id })) };
            assert_eq!(&got, ret, "{label}");
        }
        "setConfirmed" => {
            let changed = r.act(json!({ "op": "setConfirmed", "value": step["value"] }));
            assert_eq!(changed.as_bool().unwrap(), has_event(step, "aregoland-profile-updated"), "{label}");
        }
        "setKind" => {
            let outcome = r.act(json!({ "op": "setKind", "id": step["id"] }));
            match outcome.as_str().unwrap() {
                "refused" | "unreadable" => r.unsaved = true,
                _ => {}
            }
            assert_eq!(&json!(outcome == "stored"), ret, "{label}");
        }
        "removeVerwalter" => {
            if r.act(json!({ "op": "removeGuardian", "id": step["id"] })) == json!(true) {
                r.unsaved = false;
            }
        }
        "unsavedReset" => r.unsaved = false,
        "setName" => {
            r.act(json!({ "op": "setName", "name": step["name"] }));
        }
        "clearName" => {
            r.act(json!({ "op": "clearName" }));
        }
        "alId" => assert_eq!(&r.ask(json!({ "q": "alId" })), ret, "{label}"),
        "saveAlId" => {
            let told = r.act(json!({ "op": "saveAlId", "value": step["value"] }));
            assert_eq!(told.as_bool().unwrap(), has_event(step, "aregoland-al-id-updated"), "{label}");
        }
        "deviceName" => {
            let got = r.ask(json!({ "q": "deviceName" }));
            let shown = got.as_str().map(str::to_string).unwrap_or_else(|| r.fallback.clone());
            assert_eq!(json!(shown), ret["name"], "{label}");
        }
        "setDeviceName" => {
            r.act(json!({ "op": "setDeviceName", "name": step["name"] }));
        }
        "eudi" => assert_eq!(&r.ask(json!({ "q": "eudiHash" })), ret, "{label}"),
        "register" => {
            r.act(json!({ "op": "anchor", "hash": step["hash"] }));
        }
        "elect" => assert_eq!(&r.ask(json!({ "q": "elect", "devices": step["devices"] })), ret, "{label}"),
        "order" => assert_eq!(&r.ask(json!({ "q": "order", "devices": step["devices"] })), ret, "{label}"),
        "orderCached" => assert_eq!(&r.ask(json!({ "q": "orderCached" })), ret, "{label}"),
        "elected" => assert_eq!(&r.ask(json!({ "q": "elected" })), ret, "{label}"),
        "token" => {}
        "list" => {
            // `askOwnCluster`: a 200 answer goes through the election.
            if step["server"]["/identity/list"][0] == json!(200) {
                let changed = r.act(json!({ "op": "record", "devices": ret }));
                assert_eq!(changed.as_bool().unwrap(), has_event(step, "aregoland-main-device-changed"), "{label}");
            }
        }
        "cloudMode" => assert_eq!(&r.act(json!({ "op": "cloudMode", "device": step["device"] })), ret, "{label}"),
        "link" => match r.link(step) {
            Ok(text) => {
                assert_eq!(json!(text), *ret, "{label}");
                assert!(step["error"].is_null(), "{label}");
            }
            Err(e) => assert_eq!(json!(e), step["error"], "{label}"),
        },
        "resume" => {
            let server = step["server"].clone();
            assert_eq!(json!(r.resume(&server)), *ret, "{label}");
        }
        "discard" => {
            r.act(json!({ "op": "discardStaged" }));
        }
        other => panic!("no op {other}"),
    }
    for (name, key) in OWNED {
        assert_eq!(r.text(key), step["after"]["store"][*name], "{label}: {name}");
    }
    assert_eq!(json!(r.unsaved), step["after"]["childUnsaved"], "{label}: the child lock's flag");
    for (name, key) in OTHERS {
        r.set(key, &step["after"]["store"][*name]);
    }
}

#[test]
fn every_step_as_the_web_ran_it() {
    let v = vectors();
    let fallback = fallback_name(&v);
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(&fallback);
        for step in sc["steps"].as_array().unwrap() {
            run(name, step, &mut r);
            steps += 1;
        }
    }
    assert!(steps > 300, "{steps} steps");
}

#[test]
fn a_broken_member_of_the_recovered_record_throws_as_on_the_web() {
    // `JSON.parse(readLocal(...) ?? '{}')` then a member write: `null` throws.
    let mut r = rig("Unknown");
    r.set(&keys::AREGOLAND_IDENTITY, &json!("null"));
    let err = r.try_act(json!({ "op": "recovered", "hash": "H", "isChild": true, "guardianIds": ["g"], "anchors": [] })).unwrap_err();
    assert!(err.contains("TypeError"), "{err}");
    // The anchor was written before (first line of applyRecoverState).
    assert_eq!(r.text(&keys::AREGOLAND_EUDI_HASH), json!("H"));
    r.set(&keys::AREGOLAND_IDENTITY, &json!("kaputt"));
    assert!(r.try_act(json!({ "op": "recoveredName", "profileName": "Eva" })).unwrap_err().contains("SyntaxError"));
    // A profile name that is no string has no `trim`.
    assert!(r.try_act(json!({ "op": "recoveredName", "profileName": 5 })).unwrap_err().contains("TypeError"));
}

#[test]
fn the_android_record_in_its_writers_member_order() {
    // createIdentityAndroidKeystore / the Android branch of addThisDeviceToEudi:
    // the shell cannot be stood in by the vector writer, so the order is the
    // TS object literal's: deviceId, displayName, publicKeyJwk, keystoreAlias,
    // hardwareSecurityLevel (lower case), hardwareUnlockRequired only when
    // reported, createdAt, keyMaterial, keyType.
    let mut r = rig("Unknown");
    r.now.store(1_792_584_000_000, Ordering::SeqCst);
    let jwk = r#"{"kty":"EC","crv":"P-256","x":"AA","y":"BB"}"#;
    let got = r.act(json!({ "op": "create", "kind": "android", "deviceId": "0123456789abcdef01234567", "name": "  Ada ", "publicKeyJwk": jwk, "keystoreAlias": "aregoland-identity-1", "securityLevel": "STRONGBOX", "unlockRequired": true }));
    assert_eq!(
        got["text"],
        json!(format!(r#"{{"deviceId":"0123456789abcdef01234567","displayName":"Ada","publicKeyJwk":{jwk},"keystoreAlias":"aregoland-identity-1","hardwareSecurityLevel":"strongbox","hardwareUnlockRequired":true,"createdAt":"2026-10-21T12:00:00.000Z","keyMaterial":"hardware-android","keyType":"android-keystore"}}"#))
    );
    let made = r.ask(json!({ "q": "make", "kind": "android", "deviceId": "0123456789abcdef01234567", "name": "0123456789ab", "fromProfile": true, "publicKeyJwk": jwk, "keystoreAlias": "a", "securityLevel": "TEE" }));
    assert_eq!(
        made,
        json!(format!(r#"{{"deviceId":"0123456789abcdef01234567","displayName":"","publicKeyJwk":{jwk},"keystoreAlias":"a","hardwareSecurityLevel":"tee","createdAt":"2026-10-21T12:00:00.000Z","keyMaterial":"hardware-android","keyType":"android-keystore"}}"#))
    );
}
