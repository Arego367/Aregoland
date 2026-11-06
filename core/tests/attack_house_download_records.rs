//! Attacks on the download records and their way to the public page (4015d,
//! `core/src/cards/house/download_records.rs`). Records arrive from members
//! over the house line and lie in the house's own storage; what goes public
//! carries the house's name. A member can copy a seal onto another record,
//! change the name beside a seal, switch the public flag from his device,
//! plant a deletion note, put an address with credentials or a plain-http
//! endpoint into the storage config, or name a storage key that reaches out of
//! its path. None of it may put a file on the public page under the house's
//! seal, remove what was not removed, or leak a secret into a link. The world
//! and its seals are the vector file's own.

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
#[allow(dead_code)]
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


fn case(doc: &Value, name: &str) -> Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}")).clone()
}

/// A model on a case's stores and the replay over it.
fn replay<'a>(account: &'a AppModel, c: &'a Value) -> Replay<'a> {
    let now = c["now"].as_f64().unwrap();
    let store = Arc::new(MemoryStore::default());
    for (k, key) in STORES {
        if let Some(v) = c["seed"].get(k).and_then(Value::as_str) {
            store.put(key, v.as_bytes()).unwrap();
        }
    }
    let model = AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
    Replay { account, model, c }
}

fn account() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn record_text(c: &Value, id: &str) -> String {
    seeded(c, "aregoland_space_index_downloads").into_iter().find(|r| r.get("id") == Some(&Jv::parse(&json!(id).to_string()).unwrap())).unwrap().text()
}

fn with_seeded_record(c: &mut Value, id: &str, change: impl Fn(&mut Map<String, Value>)) {
    let mut list: Vec<Value> = serde_json::from_str(c["seed"]["aregoland_space_index_downloads"].as_str().unwrap()).unwrap();
    for r in list.iter_mut() {
        if r["id"] == json!(id) {
            change(r.as_object_mut().unwrap());
        }
    }
    c["seed"]["aregoland_space_index_downloads"] = json!(Value::Array(list).to_string());
}

#[test]
fn a_seal_copied_or_bent_never_goes_public() {
    let doc = vectors();
    let acc = account();
    let c = case(&doc, "wire list");
    let mut rp = replay(&acc, &c);
    let rows = rp.op("publicDownloadsWire", &[("spaceId", json!("space-4015-shelf").to_string())], false).unwrap();
    assert!(!rows.contains("dl-pub-forged"), "the copied seal reached the page");
    assert!(rows.contains("\"entry_id\":\"dl-pub\""), "{rows}");
    // The name beside a real seal changed: the seal no longer holds, the switch refuses.
    let real = record_text(&c, "dl-sealed");
    let mut bent: Map<String, Value> = serde_json::from_str(&real).unwrap();
    bent.insert("fileName".into(), json!("Rechnung.pdf.exe"));
    let holds = rp.op("downloadSealIsValid", &[("entry", Value::Object(bent).to_string())], false).unwrap();
    assert_eq!(holds, "false");
    let mut sw = case(&doc, "public: the founder lists a sealed entry");
    with_seeded_record(&mut sw, "dl-sealed", |r| { r.insert("version".into(), json!("9.9")); });
    let mut rp = replay(&acc, &sw);
    let out = rp.op("publicSwitchCheck", &[("entryId", json!("dl-sealed").to_string()), ("publicListed", "true".into())], false).unwrap();
    assert_eq!(out, "null", "a record whose version moved under its seal went public");
}

#[test]
fn only_a_founder_device_switches_and_only_on_the_same_record() {
    let doc = vectors();
    let acc = account();
    for name in ["public: a writer may not", "public: the delegate may not"] {
        let c = case(&doc, name);
        let mut rp = replay(&acc, &c);
        assert_eq!(rp.op("publicSwitchCheck", &[("entryId", json!("dl-sealed").to_string()), ("publicListed", "true".into())], false).unwrap(), "null", "{name}");
    }
    // Between the check and the switch the content or the seal changed: nothing is saved.
    let c = case(&doc, "public: the founder lists a sealed entry");
    let mut rp = replay(&acc, &c);
    let checked = rp.op("publicSwitchCheck", &[("entryId", json!("dl-sealed").to_string()), ("publicListed", "true".into())], false).unwrap();
    assert_ne!(checked, "null");
    for (k, v) in [("contentHash", json!("cd".repeat(32))), ("seal", json!({ "v": 1 }))] {
        let mut before: Map<String, Value> = serde_json::from_str(&checked).unwrap();
        before.insert(k.into(), v);
        let out = rp.op("publicSwitchApply", &[("entryId", json!("dl-sealed").to_string()), ("entry", Value::Object(before).to_string()), ("publicListed", "true".into())], false).unwrap();
        assert_eq!(out, "null", "a change of {k} meanwhile went through");
    }
    // A bound record never goes public, not even sealed and by the founder.
    let mut b = case(&doc, "public: the founder lists a sealed entry");
    with_seeded_record(&mut b, "dl-sealed", |r| { r.insert("access".into(), json!("bound")); });
    let mut rp = replay(&acc, &b);
    assert_eq!(rp.op("publicSwitchCheck", &[("entryId", json!("dl-sealed").to_string()), ("publicListed", "true".into())], false).unwrap(), "null");
}

#[test]
fn the_sweep_takes_only_what_a_note_proves() {
    let doc = vectors();
    let acc = account();
    let c = case(&doc, "sweep: what a deletion note proves");
    let mut rp = replay(&acc, &c);
    let ids = rp.op("sweepCandidates", &[("spaceId", json!("space-4015-shelf").to_string()), ("vaultIds", r#"["dl-pub","dl-vault-only"]"#.into())], false).unwrap();
    // A record still here (with an older note) and material without any note stay.
    assert!(!ids.contains("dl-pub") && !ids.contains("dl-never-noted") && !ids.contains("dl-vault-only"), "{ids}");
    assert!(ids.contains("dl-gone") && ids.contains("dl-gone-old"), "{ids}");
    // Another house's note under the same entry id clears nothing here.
    let ids = rp.op("sweepCandidates", &[("spaceId", json!("space-4015-nebenan").to_string()), ("vaultIds", r#"["dl-gone"]"#.into())], false).unwrap();
    assert_eq!(ids, "[]");
}

#[test]
fn a_link_carries_no_secret_and_stays_in_its_path() {
    let doc = vectors();
    let acc = account();
    for name in ["url: credentials in the dav address", "url: a dav address with a query", "url: an http endpoint"] {
        let c = case(&doc, name);
        let mut rp = replay(&acc, &c);
        assert_eq!(rp.op("derivePublicDownloadUrl", &[("spaceId", json!("space-4015-shelf").to_string()), ("storageKey", json!("k").to_string())], false).unwrap(), "null", "{name}");
    }
    let c = case(&doc, "url: s3");
    let mut rp = replay(&acc, &c);
    let url = rp.op("derivePublicDownloadUrl", &[("spaceId", json!("space-4015-shelf").to_string()), ("storageKey", json!("a/../b?x=1#y").to_string())], false).unwrap();
    assert_eq!(url, json!("https://s3.example.eu/haus%20regal/a/../b%3Fx%3D1%23y").to_string());
    // A chunked record has no single object: no link at all.
    let mut entry: Map<String, Value> = serde_json::from_str(&record_text(&c, "dl-pub")).unwrap();
    entry.insert("chunkBytes".into(), json!(8));
    let row = rp.op("toWire", &[("entry", Value::Object(entry).to_string())], false).unwrap();
    assert!(row.contains("\"public_url\":null"), "{row}");
}

#[test]
fn the_sending_side_refuses_what_receivers_refuse() {
    let doc = vectors();
    let acc = account();
    let c = case(&doc, "save: a new record");
    let mut rp = replay(&acc, &c);
    let good: Map<String, Value> = serde_json::from_str(&record_text(&c, "dl-sealed")).unwrap();
    for (k, v, code) in [
        ("roomId", json!(""), "space_download_no_room"), ("access", json!("secret"), "space_download_bad_access"),
        ("contentHash", json!("AB".repeat(32)), "space_download_bad_hash"), ("entryKeyId", json!("k"), "space_download_key_id_on_open"),
    ] {
        let mut e = good.clone();
        e.insert(k.into(), v);
        let out = rp.op("downloadToSave", &[("entry", Value::Object(e).to_string())], false).unwrap();
        assert!(out.contains(code), "{k}: {out}");
    }
    let mut e = good.clone();
    e.insert("publicListed".into(), json!(true));
    e.remove("seal");
    assert!(rp.op("downloadToSave", &[("entry", Value::Object(e).to_string())], false).unwrap().contains("space_download_public_needs_seal"));
}

#[test]
fn over_long_input_stays_bounded() {
    let doc = vectors();
    let acc = account();
    let mut c = case(&doc, "list");
    let many: Vec<Value> = (0..20_000).map(|i| json!({ "spaceId": "space-4015-shelf", "id": format!("dl-{i}"), "createdAt": format!("2026-10-{:02}T00:00:00.000Z", 1 + i % 28), "roomId": "r-open" })).collect();
    c["seed"]["aregoland_space_index_downloads"] = json!(Value::Array(many).to_string());
    let mut rp = replay(&acc, &c);
    let t = std::time::Instant::now();
    let out = rp.op("listSpaceDownloads", &[("spaceId", json!("space-4015-shelf").to_string())], false).unwrap();
    let first: Vec<Value> = serde_json::from_str(&out).unwrap();
    assert_eq!(first.len(), 20_000);
    assert_eq!(first[0]["id"], json!("dl-27"), "the newest first");
    let key = "x/".repeat(200_000);
    let c = case(&doc, "url: s3");
    let mut rp = replay(&acc, &c);
    let url = rp.op("derivePublicDownloadUrl", &[("spaceId", json!("space-4015-shelf").to_string()), ("storageKey", json!(key).to_string())], false).unwrap();
    assert!(url.len() > 400_000);
    assert!(t.elapsed() < std::time::Duration::from_secs(30), "{:?}", t.elapsed());
}
