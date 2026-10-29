//! The moments on my own devices, against the web app's vectors
//! (circle-moment-sync.json; writer
//! `scripts/native-shared/vectors/circle-moment-sync.ts`, written before the
//! web ran it on the core): card 11's part `momentFeed` (its child `sync`)
//! replays every step through the JSON face as the adapters in `moments.ts`
//! call it, and gives the same answers, packets, events and stored bytes.
//!
//! The rig plays what stays on the web: the media records and the markers in
//! IndexedDB (a medium's fresh id from the file's `drawn`), the cold archive
//! (the file's after the step that laid it), the device sync's packets (the
//! pot hands a state on as `{pot, op, id, item, vol}`), the catch-up's
//! throttle and what it pushed per sibling (memory, across the file as across
//! the web's one process), the backfill's marker, the events. The mirror's
//! own steps (a new moment, a heart, a received one) are the feed's and the
//! receipt's (`vectors_circle_moment_feed.rs`, `…_receipt.rs`): here the rig
//! takes their stored state from the file and checks the core's mirror
//! decision against the packet the web handed on.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::{iso, JsObject};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-moment-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 4] = ["aregoland_moments", "aregoland_moments_recipients", "aregoland_moments_removed", "aregoland_moments_sync_backfill"];
const FLAGS: [&str; 3] = ["media-migrated", "media-swept-at", "media-orphans"];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const MOMENTS_EVENT: &str = "aregoland-moments-changed";
const BACKFILL: &str = "aregoland_moments_sync_backfill";
const DAY: i64 = 24 * 60 * 60 * 1000;

#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    shelf: Mutex<Vec<(String, String)>>,
    full: AtomicBool,
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some((_, v)) = self.shelf.lock().unwrap().iter().find(|(k, _)| k == key.name()) {
            return Ok(Some(v.clone().into_bytes()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let text = String::from_utf8(value.to_vec()).unwrap();
        let mut shelf = self.shelf.lock().unwrap();
        if self.full.load(Ordering::SeqCst) {
            shelf.retain(|(k, _)| k != key.name());
            let total: usize = shelf.iter().map(|(k, v)| units(k) + units(v)).sum();
            let cost = units(key.name()) + units(&text);
            if cost <= SHELF_MAX && total + cost <= SHELF_TOTAL {
                shelf.push((key.name().to_string(), text));
            }
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)?;
        shelf.retain(|(k, _)| k != key.name());
        for (k, v) in shelf.drain(..) {
            self.inner.put(&LocalKey::known(&k).unwrap(), v.as_bytes())?;
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().retain(|(k, _)| k != key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        // `listLocalKeys(prefix)`: the store's keys and the shelf's.
        let mut out = self.inner.members(family)?;
        for (k, _) in self.shelf.lock().unwrap().iter() {
            if k.starts_with(family.prefix()) && !out.iter().any(|o| o.name() == k) {
                out.push(LocalKey::known(k).unwrap());
            }
        }
        out.sort_by(|a, b| a.name().cmp(b.name()));
        Ok(out)
    }
}


/// What lives on the web across the file (its one process).
#[derive(Default)]
struct Session {
    /// The catch-up's throttle per sibling, and what it pushed to each.
    last: BTreeMap<String, i64>,
    pushed: BTreeMap<String, Vec<String>>,
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    /// The media records: id → (kind, data URL), or the file's form of a record the rig took over.
    media: BTreeMap<String, Media>,
    /// The markers in the media store, as JSON text.
    flags: BTreeMap<&'static str, String>,
    /// The cold archive as the web holds it (JSON texts).
    archive: Vec<String>,
    events: Vec<&'static str>,
    sent: Vec<Value>,
    drawn: Vec<String>,
}

#[derive(Clone)]
enum Media {
    Data(String, String),
    Taken(String),
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    let flags = FLAGS.iter().map(|k| (*k, "null".to_string())).collect();
    Rig { m: AppModel::new(cx), store, now, media: BTreeMap::new(), flags, archive: Vec::new(), events: Vec::new(), sent: Vec::new(), drawn: Vec::new() }
}

fn sha(t: &str) -> String {
    crypto::hex(&crypto::sha256(&[t.as_bytes()]))
}

fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("cooking-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(CoreError::Refused("moment-syntax-error")) => Err(json!({ "throws": "SyntaxError" })),
        Err(e) => panic!("{e}"),
    }
}

fn rec(text: Option<String>) -> Value {
    match text {
        None => Value::Null,
        Some(t) if units(&t) > 10_000 => json!({ "length": units(&t), "sha256": sha(&t) }),
        Some(t) => Value::String(t),
    }
}

fn arg(st: &Value, k: &str) -> Value {
    st["args"].get(k).cloned().unwrap_or(Value::Null)
}

fn plain(st: &Value, k: &str) -> Value {
    arg(st, k).as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
}

fn jv(text: &str) -> Jv {
    Jv::parse(text).unwrap()
}

fn text_of(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(String::from_utf16_lossy(s)),
        _ => None,
    }
}

fn truthy(v: &Jv, k: &str) -> bool {
    v.get(k).is_some_and(Jv::truthy)
}

/// `{...m, mediaId, mediaKind, mediaBytes}` without `photo` and `video` (`storeMomentMedia`).
fn externalized(v: &Jv, id: &str) -> (Jv, String, &'static str) {
    let data = match (v.get("photo"), v.get("video")) {
        (Some(Jv::Str(p)), _) => p.clone(),
        (_, Some(Jv::Str(x))) => x.clone(),
        _ => unreachable!(),
    };
    let kind = if truthy(v, "video") { "video" } else { "photo" };
    let Jv::Obj(o) = v else { unreachable!() };
    let mut out: JsObject<Jv> = o.clone();
    out.set("mediaId", Jv::s(id));
    out.set("mediaKind", Jv::s(kind));
    let comma = data.iter().position(|&u| u == b',' as u16).map_or(-1i64, |p| p as i64);
    out.set("mediaBytes", Jv::Num((((data.len() as i64 - comma - 1) * 3) / 4) as f64));
    out.remove("photo");
    out.remove("video");
    (Jv::Obj(out), String::from_utf16_lossy(&data), kind)
}

impl Rig {
    fn key(&self, name: &str) -> LocalKey {
        LocalKey::known(name).unwrap()
    }
    fn committed(&self, key: &str) -> Option<String> {
        self.store.get_committed(&self.key(key)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self, key: &str) -> Option<String> {
        self.store.get(&self.key(key)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn query(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "momentFeed": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "momentFeed": a }))
    }
    fn fresh_id(&mut self) -> String {
        assert!(!self.drawn.is_empty(), "the web drew no media id here");
        format!("mm-{}", self.drawn.remove(0))
    }
    /// `dropMomentMedia([id])`: the medium and its small version.
    fn drop_media(&mut self, id: &str) {
        if !id.is_empty() {
            self.media.remove(id);
            self.media.remove(&format!("{id}.s"));
        }
    }
    /// `storeMomentMedia(m, id)`.
    fn store_media(&mut self, m: &Jv, id: &str) -> Jv {
        let (out, data, kind) = externalized(m, id);
        self.media.insert(id.to_string(), Media::Data(kind.into(), data));
        out
    }
    /// `internalizeMomentMedia(m)`.
    fn internalize(&mut self, m: Jv) -> Jv {
        if !truthy(&m, "photo") && !truthy(&m, "video") {
            return m;
        }
        let id = match text_of(m.get("mediaId")).filter(|_| truthy(&m, "mediaId")) {
            Some(id) => id,
            None => self.fresh_id(),
        };
        self.store_media(&m, &id)
    }
    /// `inlineMomentMedia(m, true)`.
    fn inline(&self, m: &Jv) -> Option<Jv> {
        if !truthy(m, "mediaId") || truthy(m, "photo") || truthy(m, "video") {
            return Some(m.clone());
        }
        let Some(Media::Data(kind, data)) = self.media.get(&text_of(m.get("mediaId"))?) else { return None };
        let Jv::Obj(o) = m else { return None };
        let mut out = o.clone();
        out.set(if kind == "video" { "video" } else { "photo" }, Jv::s(data));
        Some(Jv::Obj(out))
    }
    /// What the device sync was handed: `{pot, op, id, item, vol}`.
    fn hand_on(&mut self, item: &Jv) {
        let vol = if truthy(item, "photo") || truthy(item, "video") { r#","vol":true"# } else { "" };
        let id = item.get("id").map_or("null".to_string(), Jv::text);
        let t = format!(r#"{{"pot":"moment","op":"upsert","id":{id},"item":{}{vol}}}"#, item.text());
        self.sent.push(rec(Some(t)));
    }
    fn media_now(&self) -> Vec<Value> {
        let mut out: Vec<String> = self
            .media
            .iter()
            .map(|(id, m)| match m {
                Media::Data(kind, data) => json!([id, kind, units(data), &sha(data)[..16]]).to_string(),
                Media::Taken(t) => t.clone(),
            })
            .collect();
        out.sort();
        out.into_iter().map(Value::String).collect()
    }
}

fn list_of(v: &Value) -> Vec<Jv> {
    match jv(v.as_str().unwrap()) {
        Jv::Arr(a) => a,
        _ => panic!("a list"),
    }
}

/// `migrateInlineMomentMedia()` (one id per moment across the feed and every queue).
fn migrate(r: &mut Rig) -> Result<(), CoreError> {
    if r.flags["media-migrated"] != "null" {
        return Ok(());
    }
    let mut complete = true;
    let mut assigned: BTreeMap<String, String> = BTreeMap::new();
    let mut move_all = |r: &mut Rig, list: &[Jv]| -> (Vec<String>, bool) {
        let mut moved = Vec::new();
        for m in list {
            if !m.truthy() || (!truthy(m, "photo") && !truthy(m, "video")) {
                continue;
            }
            let mid = text_of(m.get("id")).unwrap();
            let id = match assigned.get(&mid) {
                Some(id) => id.clone(),
                None => r.fresh_id(),
            };
            let out = r.store_media(m, &id);
            assigned.insert(mid.clone(), id);
            let stamp = text_of(m.get("updatedAt")).unwrap_or_default();
            moved.push(format!("[{},{},{}]", json!(mid), out.text(), json!(stamp)));
        }
        let changed = !moved.is_empty();
        (moved, changed)
    };
    let feed = list_of(&r.query(json!({ "q": "load" }))?);
    let (moved, changed) = move_all(r, &feed);
    if changed {
        let d = r.act(json!({ "op": "migrateFold", "room": null, "moved": format!("[{}]", moved.join(",")) }))?;
        if d["ok"] != json!(true) || d["rest"] == json!(true) {
            complete = false;
        }
    }
    let rooms: Vec<String> = serde_json::from_value(r.query(json!({ "q": "pendingRooms" }))?).unwrap();
    for room in rooms {
        let items = list_of(&r.query(json!({ "q": "pending", "room": room }))?);
        let posts: Vec<Jv> = items.iter().filter(|x| x.get("kind").is_some_and(|k| k.is_str("post"))).map(|x| x.get("moment").cloned().unwrap_or(Jv::Null)).collect();
        if !posts.iter().any(|m| truthy(m, "photo") || truthy(m, "video")) {
            continue;
        }
        let (moved, _) = move_all(r, &posts);
        let d = r.act(json!({ "op": "migrateFold", "room": room, "moved": format!("[{}]", moved.join(",")) }))?;
        if d["skip"] == json!(true) {
            continue;
        }
        if d["ok"] != json!(true) || d["rest"] == json!(true) {
            complete = false;
        }
    }
    if complete {
        r.flags.insert("media-migrated", json!(iso(r.now.load(Ordering::SeqCst))).to_string());
    }
    Ok(())
}

/// `sweepOrphanedMomentMedia()`.
fn sweep(r: &mut Rig) -> Result<(), CoreError> {
    let now = r.now.load(Ordering::SeqCst);
    if let Ok(Value::String(last)) = serde_json::from_str::<Value>(&r.flags["media-swept-at"]) {
        let last = aregoland_core::js::parse_iso(&last).expect("an ISO stamp");
        if now - last < DAY {
            return Ok(());
        }
    }
    let scan = r.query(json!({ "q": "refs" }))?;
    if scan["hasSource"] != json!(true) {
        return Ok(());
    }
    r.act(json!({ "op": "sweepLists" }))?;
    let mut refs: Vec<Value> = serde_json::from_str(scan["ids"].as_str().unwrap()).unwrap();
    for t in &r.archive {
        if let Some(id) = text_of(jv(t).get("mediaId")).filter(|id| !id.is_empty()) {
            if !refs.contains(&json!(id)) {
                refs.push(json!(id));
            }
        }
    }
    let seen = match r.flags["media-orphans"].as_str() {
        "null" => "{}".to_string(),
        t => t.to_string(),
    };
    let meta: Vec<&String> = r.media.keys().collect();
    let d = r.query(json!({ "q": "orphans", "refs": Value::Array(refs).to_string(), "meta": json!(meta).to_string(), "seen": seen, "now": now }))?;
    let doomed: Vec<String> = serde_json::from_str(d["doomed"].as_str().unwrap()).unwrap();
    for id in doomed {
        r.media.remove(&id);
    }
    r.flags.insert("media-swept-at", json!(iso(now)).to_string());
    r.flags.insert("media-orphans", d["next"].as_str().unwrap().to_string());
    Ok(())
}

fn step(r: &mut Rig, s: &mut Session, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let now = r.now.load(Ordering::SeqCst);
    Ok(match op {
        "raw" => {
            let key = r.key(plain(st, "key").as_str().unwrap());
            match plain(st, "value") {
                Value::String(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                _ => r.store.inner.remove(&key).unwrap(),
            }
            Value::Null
        }
        "full" => {
            let on = plain(st, "on").as_bool().unwrap();
            r.store.full.store(on, Ordering::SeqCst);
            if !on {
                r.store.shelf.lock().unwrap().clear();
            }
            Value::Null
        }
        "flag" => {
            let k = FLAGS.iter().find(|k| **k == plain(st, "key").as_str().unwrap()).unwrap();
            r.flags.insert(k, plain(st, "value").to_string());
            Value::Null
        }
        "mediaPut" => {
            let (id, kind, data) = (plain(st, "id"), plain(st, "kind"), plain(st, "bytes"));
            r.media.insert(id.as_str().unwrap().into(), Media::Data(kind.as_str().unwrap().into(), data.as_str().unwrap().into()));
            Value::Null
        }
        "archivePut" => {
            r.archive = st["after"]["archive"].as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect();
            Value::Null
        }
        "init" => {
            // `backfillMomentsToOwnDevices()`: straight at the store, once.
            if r.committed(BACKFILL).is_none() {
                for m in list_of(&thrown(r.query(json!({ "q": "backfill" })))?) {
                    r.hand_on(&m);
                }
                r.store.put(&r.key(BACKFILL), iso(now).as_bytes()).unwrap();
            }
            Value::Null
        }
        "load" => thrown(r.query(json!({ "q": "load" })))?,
        "state" => thrown(r.query(json!({ "q": "syncState" })))?,
        "apply" => {
            let shaped = thrown(r.query(json!({ "q": "syncShape", "raw": arg(st, "item") })))?;
            let Some(t) = shaped.as_str() else { return Ok(Value::Bool(false)) };
            let incoming = r.internalize(jv(t));
            let d = thrown(r.act(json!({ "op": "syncMerge", "incoming": incoming.text() })))?;
            let drop: Vec<Value> = serde_json::from_str(d["drop"].as_str().unwrap()).unwrap();
            for id in drop {
                r.drop_media(id.as_str().unwrap_or(""));
            }
            if d["taken"] == json!(true) {
                r.events.push(MOMENTS_EVENT);
            }
            d["taken"].clone()
        }
        "removeSynced" => {
            let d = thrown(r.act(json!({ "op": "remove", "id": arg(st, "id") })))?;
            if d["removed"] != json!(true) {
                return Ok(Value::Bool(false));
            }
            if let Some(m) = d["media"].as_str() {
                let id: String = serde_json::from_str(m).unwrap();
                r.drop_media(&id);
            }
            r.events.push(MOMENTS_EVENT);
            Value::Bool(true)
        }
        "catchup" => {
            let peer = plain(st, "peer").as_str().unwrap().to_string();
            if now - s.last.get(&peer).copied().unwrap_or(0) < 60_000 {
                return Ok(Value::Null);
            }
            s.last.insert(peer.clone(), now);
            let pushed = s.pushed.entry(peer).or_default().clone();
            let d = thrown(r.query(json!({ "q": "catchup", "pushed": json!(pushed).to_string() })))?;
            let mut budget = d["budget"].as_f64().unwrap();
            let mut marks = Vec::new();
            for c in list_of(&d["list"]) {
                let (m, mark, chars) = (c.get("moment").cloned().unwrap(), text_of(c.get("mark")).unwrap(), match c.get("chars") { Some(Jv::Num(n)) => *n, _ => panic!("chars") });
                if chars > budget {
                    continue;
                }
                let Some(full) = r.inline(&m) else { continue };
                let bytes = ["photo", "video"].iter().map(|k| match full.get(k) {
                    Some(Jv::Str(x)) => x.len(),
                    _ => 0,
                }).sum::<usize>() as f64;
                if bytes == 0.0 || bytes > budget {
                    continue;
                }
                budget -= bytes;
                r.hand_on(&full);
                marks.push(mark);
            }
            let peer = plain(st, "peer").as_str().unwrap().to_string();
            s.pushed.get_mut(&peer).unwrap().extend(marks);
            Value::Null
        }
        "migrate" => {
            thrown(migrate(r).map(|_| Value::Null))?;
            Value::Null
        }
        "sweep" => {
            thrown(sweep(r).map(|_| Value::Null))?;
            Value::Null
        }
        "add" | "heartFirst" | "recv" => {
            // The feed's and the receipt's own steps: their state from the file,
            // the mirror's decision checked against the packet the web handed on.
            let after = &st["after"];
            r.drawn.clear();
            for (k, v) in after["store"].as_object().unwrap() {
                r.store.inner.put(&r.key(k), v.as_str().unwrap().as_bytes()).unwrap();
            }
            r.media = after["media"].as_array().unwrap().iter().map(|t| {
                let t = t.as_str().unwrap().to_string();
                let id = serde_json::from_str::<Value>(&t).unwrap()[0].as_str().unwrap().to_string();
                (id, Media::Taken(t))
            }).collect();
            for _ in st["events"].as_array().unwrap() {
                r.events.push(MOMENTS_EVENT);
            }
            let sent = st["sent"].as_array().unwrap();
            assert_eq!(sent.len(), 1, "one packet per own change");
            let packet: Value = serde_json::from_str(sent[0].as_str().unwrap()).unwrap();
            let item = &packet["item"];
            let mut bare = item.clone();
            bare.as_object_mut().unwrap().remove("photo");
            bare.as_object_mut().unwrap().remove("video");
            let held = match op {
                "add" => arg(st, "input"),
                "recv" => arg(st, "moment"),
                _ => Value::Null,
            };
            // The bytes the caller held: their length (the big one stands in the
            // file as the input's length and hash: 23 characters of head and 6,000,001).
            let held_len = match &held {
                Value::Object(_) => 6_000_024.0,
                Value::String(t) => {
                    let v: Value = serde_json::from_str(t).unwrap();
                    v.get("photo").or(v.get("video")).and_then(Value::as_str).map_or(0.0, |b| units(b) as f64)
                }
                _ => 0.0,
            };
            let how = thrown(r.query(json!({ "q": "mirror", "moment": bare.to_string(), "withMedia": op != "heartFirst", "bytes": held_len })))?;
            let carries = item.get("photo").or(item.get("video")).and_then(Value::as_str).map(units);
            match how.as_str().unwrap() {
                "plain" => assert!(carries.is_none(), "{op}: a plain mirror carries no bytes"),
                "bytes" => assert_eq!(carries.unwrap_or(0) as f64, held_len, "{op}: the bytes the caller held"),
                other => panic!("{op}: mirror {other}"),
            }
            r.sent = sent.clone();
            Value::Null
        }
        other => panic!("no op {other}"),
    })
}

fn ret_text(v: Value) -> Value {
    match v {
        Value::Null => Value::Null,
        Value::Bool(b) => Value::String(b.to_string()),
        Value::String(t) => rec(Some(t)),
        other => rec(Some(other.to_string())),
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let mut session = Session::default();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            r.events.clear();
            r.sent.clear();
            r.drawn = st["drawn"].as_array().map(|d| d.iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default();
            let ret = match step(&mut r, &mut session, st) {
                // The feed's and the receipt's own steps answer as the file says (checked there).
                Ok(_) if matches!(op, "add" | "heartFirst" | "recv") => st["ret"].clone(),
                Ok(t) => ret_text(t),
                Err(thrown) => thrown,
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert!(r.drawn.is_empty(), "{at}: the web drew more ids than the rig used");
            let events: Vec<Value> = r.events.iter().map(|e| json!(e)).collect();
            assert_eq!(Value::Array(events), st["events"], "{at}: events");
            assert_eq!(Value::Array(r.sent.clone()), st["sent"], "{at}: packets");
            let after = &st["after"];
            let mut keys: Vec<String> = KEYS.iter().map(|k| k.to_string()).collect();
            let family = aregoland_core::doors::families::AREGOLAND_MOMENTS_PENDING_;
            for k in r.store.inner.members(&family).unwrap() {
                keys.push(k.name().to_string());
            }
            for key in &keys {
                assert_eq!(rec(r.committed(key)), after["store"].get(key).cloned().unwrap_or(Value::Null), "{at}: stored {key}");
                let seen = r.seen(key);
                let shelf = if seen != r.committed(key) { rec(seen) } else { Value::Null };
                assert_eq!(shelf, after["shelf"].get(key).cloned().unwrap_or(Value::Null), "{at}: shelf {key}");
            }
            for key in after["store"].as_object().unwrap().keys() {
                assert!(keys.contains(key), "{at}: the web holds {key}");
            }
            assert_eq!(Value::Array(r.media_now()), after["media"], "{at}: media");
            for f in FLAGS {
                assert_eq!(json!(r.flags[f]), after["flags"][f], "{at}: marker {f}");
            }
            assert_eq!(json!(r.archive), after["archive"], "{at}: archive");
        }
    }
}
