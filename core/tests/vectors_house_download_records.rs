//! House cloud, slice d, against the web app's vectors
//! (house-download-records.json, 4015d; writer
//! `scripts/native-shared/vectors/house-download-records.ts`, written before
//! the web ran them on the core). Every case replays through the JSON face on
//! the stores the web started from. What card 10 holds comes from the seeded
//! index and secret stores, the bridges are each house's founder (the world's
//! delegation policy names nobody), this device's signer, certificate and
//! signatures from what the web read and signed, a URL's parts from a small
//! parser for the world's few addresses. Where the web drives the core in a
//! loop — resealing, the public switch, the sweep — the replay drives it the
//! same way. The two broadcast cases are the adapter's own founder-device test
//! and are not replayed here.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const STORES: [(&str, &LocalKey); 5] = [
    ("aregoland_spaces", &keys::AREGOLAND_SPACES),
    ("aregoland_space_room_rights", &keys::AREGOLAND_SPACE_ROOM_RIGHTS),
    ("aregoland_sync_tombstones", &keys::AREGOLAND_SYNC_TOMBSTONES),
    ("aregoland_space_download_keys", &keys::AREGOLAND_SPACE_DOWNLOAD_KEYS),
    ("aregoland_space_download_grants", &keys::AREGOLAND_SPACE_DOWNLOAD_GRANTS),
];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-download-records.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

/// A seeded store's rows, their member order kept.
fn seeded(c: &Value, k: &str) -> Vec<Jv> {
    match c["seed"][k].as_str().and_then(Jv::parse) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

fn jv_of(v: &Value) -> Jv {
    Jv::parse(&v.to_string()).unwrap()
}

/// `new URL(text)`'s parts for the world's addresses (scheme, host lower-cased, default port dropped).
fn url_parts(text: &str) -> Value {
    let Some((scheme, rest)) = text.split_once("://") else { return Value::Null };
    if scheme.is_empty() || !scheme.chars().all(|c| c.is_ascii_alphanumeric()) || rest.contains(' ') {
        return Value::Null;
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (auth, tail) = rest.split_at(end);
    let (user, host) = match auth.rsplit_once('@') {
        Some((u, h)) => (u, h),
        None => ("", auth),
    };
    let (username, password) = user.split_once(':').unwrap_or((user, ""));
    let host = host.to_lowercase();
    let host = match host.rsplit_once(':') {
        Some((h, "443")) if scheme == "https" => h.to_string(),
        Some((h, "80")) if scheme == "http" => h.to_string(),
        _ => host,
    };
    let search = tail.find('?').map(|i| tail[i..].split('#').next().unwrap().to_string()).unwrap_or_default();
    let hash = tail.find('#').map(|i| tail[i..].to_string()).unwrap_or_default();
    json!(json!({ "origin": format!("{scheme}://{host}"), "username": username, "password": password, "search": search, "hash": hash }).to_string())
}

fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().iter().map(parsed).collect();
    let raw: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    match need["fn"].as_str().unwrap() {
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &raw);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retired" => json!(false),
        "dateParse" => match parse_iso(a[0].as_str().unwrap_or("")) {
            Some(ms) => json!(ms as f64),
            None => Value::Null,
        },
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => c["signed"].as_array().unwrap().iter().find(|s| s[0] == a[0]).unwrap_or_else(|| panic!("{name}: the web never signed {}", a[0]))[1].clone(),
        "me" => c["device"]["me"].clone(),
        "record" => seeded(c, "aregoland_space_index_downloads").into_iter().find(|r| r.get("id") == Some(&jv_of(&a[1]))).map_or(Value::Null, |r| json!(r.text())),
        "records" => json!(Jv::Arr(seeded(c, "aregoland_space_index_downloads").into_iter().filter(|r| r.get("spaceId") == Some(&jv_of(&a[1]))).collect()).text()),
        "bridges" => {
            let ids: Vec<Value> = seeded(c, "aregoland_spaces").into_iter().filter(|h| h.get("id") == Some(&jv_of(&a[0]))).filter_map(|h| h.get("founderId").map(|f| serde_json::from_str(&f.text()).unwrap())).collect();
            json!(ids)
        }
        "providerConfig" => {
            let id = format!("{}:{}:{}", a[0].as_str().unwrap(), a[1].as_str().unwrap(), a[2]);
            seeded(c, "aregoland_space_cloud_folder_secrets").into_iter().find(|r| r.get("id") == Some(&jv_of(&json!(id)))).map_or(Value::Null, |r| {
                let mut full: Map<String, Value> = r.get("config").map(|v| serde_json::from_str(&v.text()).unwrap()).unwrap_or_default();
                let secrets: Map<String, Value> = r.get("secrets").map(|v| serde_json::from_str(&v.text()).unwrap()).unwrap_or_default();
                full.extend(secrets);
                json!(Value::Object(full).to_string())
            })
        }
        "urlParts" => url_parts(a[0].as_str().unwrap()),
        f => panic!("{name}: unknown need {f}"),
    }
}

struct Replay<'a> {
    account: &'a AppModel,
    model: AppModel,
    c: &'a Value,
}

/// A member of a core answer as JSON text, its order kept.
fn member(text: &str, k: &str) -> Option<String> {
    Jv::parse(text).and_then(|v| v.get(k).map(|m| m.text()))
}

impl Replay<'_> {
    /// One op with its arguments as JSON texts; the answer as JSON text (`null` for none).
    fn op(&mut self, op: &str, args: &[(&str, String)], write: bool) -> Result<String, CoreError> {
        let now = self.c["now"].as_f64().unwrap();
        let mut answers = Map::new();
        let base = || -> Map<String, Value> { args.iter().map(|(k, v)| ((*k).to_string(), json!(v))).collect() };
        for _ in 0..200 {
            let mut q = base();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let out = self.model.query(Card::House, json!({ "roles": q }))?;
            if let Some(need) = out.get("need").and_then(Value::as_array) {
                for n in need {
                    answers.insert(n["key"].as_str().unwrap().to_string(), answer(self.account, self.c, n));
                }
                continue;
            }
            if write {
                let mut q = base();
                q.insert("op".into(), json!(op));
                q.insert("clock".into(), json!(now.to_string()));
                q.insert("answers".into(), Value::Object(answers));
                let done = self.model.act(Card::House, json!({ "roles": q }))?;
                return Ok(done.as_str().unwrap().to_string());
            }
            return Ok(match out {
                Value::String(t) => t,
                Value::Null => "null".into(),
                other => panic!("{}: answer {other}", self.c["name"]),
            });
        }
        panic!("{}: still asking", self.c["name"]);
    }
}

#[test]
fn house_download_records_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 150, "house-download-records.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        if fun == "broadcastPublicDownloads" {
            continue;
        }
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, key) in STORES {
            if let Some(v) = c["seed"].get(k).and_then(Value::as_str) {
                store.put(key, v.as_bytes()).unwrap();
            }
        }
        let model = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let mut rp = Replay { account: &account, model, c };
        let raw: Vec<(String, String)> = c["args"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let raw: Vec<(&str, String)> = raw.iter().map(|(k, v)| (k.as_str(), v.clone())).collect();
        let arg = |k: &str| raw.iter().find(|(n, _)| *n == k).map(|(_, v)| v.clone()).unwrap_or_else(|| "null".into());
        let me = c["device"]["me"].to_string();
        let got: Result<String, CoreError> = (|| -> Result<String, CoreError> {
            Ok(match fun {
                "saveSpaceDownload" => {
                    let out = rp.op("downloadToSave", &[("entry", arg("entry"))], false)?;
                    match member(&out, "error") {
                        Some(e) => json!(format!("throws Error: {}", serde_json::from_str::<String>(&e).unwrap())).to_string(),
                        None => member(&out, "record").unwrap(),
                    }
                }
                "sealSpaceDownload" => {
                    let mut a = raw.clone();
                    a.push(("me", me.clone()));
                    rp.op("sealSpaceDownload", &a, false)?
                }
                "resealRetiredDownloads" => {
                    let list = rp.op("resealCandidates", &[("spaceId", arg("spaceId"))], false)?;
                    let mut done = 0;
                    if let Some(Jv::Arr(items)) = Jv::parse(&list) {
                        for e in items {
                            let seal = rp.op("sealSpaceDownload", &[("entry", e.text()), ("opts", r#"{"allowTouch":false}"#.into()), ("me", me.clone())], false)?;
                            if seal == "null" {
                                break;
                            }
                            done += 1;
                        }
                    }
                    done.to_string()
                }
                "setSpaceDownloadPublic" => {
                    let entry = rp.op("publicSwitchCheck", &raw, false)?;
                    if entry == "null" {
                        "null".into()
                    } else {
                        let out = rp.op("publicSwitchApply", &[("entryId", arg("entryId")), ("entry", entry), ("publicListed", arg("publicListed"))], false)?;
                        if let Some(save) = member(&out, "save") {
                            member(&rp.op("downloadToSave", &[("entry", save)], false)?, "record").unwrap()
                        } else {
                            member(&out, "ret").unwrap_or_else(|| "null".into())
                        }
                    }
                }
                "sweepRemovedDownloads" => {
                    if arg("spaceId") == "\"\"" {
                        "0".into()
                    } else {
                        let ids = rp.op("sweepCandidates", &[("spaceId", arg("spaceId")), ("vaultIds", "[]".into())], false)?;
                        let list = match Jv::parse(&ids) {
                            Some(Jv::Arr(a)) => a,
                            _ => Vec::new(),
                        };
                        for id in &list {
                            rp.op("forgetDownloadEntry", &[("spaceId", arg("spaceId")), ("entryId", id.text())], true)?;
                        }
                        list.len().to_string()
                    }
                }
                other => rp.op(other, &raw, false)?,
            })
        })();
        let got = match got {
            Ok(t) => t,
            Err(CoreError::Refused("people-type-error")) => "\"throws TypeError\"".into(),
            Err(e) => panic!("{name}: {e:?}"),
        };
        let want = match &c["ret"] {
            Value::String(t) if t.starts_with("throws") => json!(t).to_string(),
            Value::String(t) => t.clone(),
            Value::Null => "null".into(),
            other => panic!("{name}: ret {other}"),
        };
        assert_eq!(got, want, "{name}: answer");
        if fun == "sweepRemovedDownloads" {
            for k in ["aregoland_space_download_keys", "aregoland_space_download_grants"] {
                let key = STORES.iter().find(|(n, _)| *n == k).unwrap().1;
                let held = store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(held.as_deref(), c["stores"][k].as_str(), "{name}: {k}");
            }
        }
    }
}
