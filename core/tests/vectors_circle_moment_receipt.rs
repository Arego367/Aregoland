//! What other members send to the moments, against the web app's vectors
//! (circle-moment-receipt.json; writer
//! `scripts/native-shared/vectors/circle-moment-receipt.ts`, written before
//! the web ran it on the core): card 11's part `momentFeed` (its child
//! `receipt`) replays every step through the JSON face as the adapters in
//! `moments.ts` call it, and gives the same answers, events and stored bytes.
//!
//! The rig plays the adapters' part: the answers the core asks for (account
//! proof from the file's `proven` table, whether a device is mine — this
//! device or one proven with it —, whether a sender is known — a contact in
//! the file's setup —, a group's members from the core's groups part, no
//! founder anchor, `Date.parse` as V8), and what stays on the web: the media
//! records (a medium's fresh id from the file's `drawn`), the cold archive
//! (the rig hands in the copy the web held before the step — the file's
//! `after.archive` of the step before — and checks what the core answers
//! against what the web then held), the events the adapters fire.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-moment-receipt.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 3] = ["aregoland_moments", "aregoland_moments_recipients", "aregoland_moments_removed"];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const MOMENTS_EVENT: &str = "aregoland-moments-changed";
const KNOWN: [&str; 4] = ["dev-ben", "dev-cara", "dev-dora", "dev-me"];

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

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    proven: Vec<(String, String, bool)>,
    /// The cold archive as the web held it before the step: id → JSON text.
    archive: BTreeMap<String, String>,
    /// The media records: id → data URL.
    media: BTreeMap<String, String>,
    events: Vec<&'static str>,
}

fn rig(proven: &[Value]) -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    let proven = proven.iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string(), p[2].as_bool().unwrap())).collect();
    Rig { m: AppModel::new(cx), store, now, proven, archive: BTreeMap::new(), media: BTreeMap::new(), events: Vec::new() }
}

fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("cooking-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

fn rec(text: Option<String>) -> Value {
    match text {
        None => Value::Null,
        Some(t) if units(&t) > 10_000 => json!({ "length": units(&t), "sha256": crypto::hex(&crypto::sha256(&[t.as_bytes()])) }),
        Some(t) => Value::String(t),
    }
}

fn parsed(v: &Value) -> Option<Value> {
    v.as_str().map(|t| serde_json::from_str(t).unwrap())
}

fn arg(st: &Value, k: &str) -> Value {
    st["args"].get(k).cloned().unwrap_or(Value::Null)
}

fn plain(st: &Value, k: &str) -> Value {
    parsed(&arg(st, k)).unwrap_or(Value::Null)
}

/// V8's `Date.parse` for the stamps in the file that are not in `toISOString`'s form.
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => Some(1_792_582_200_000.0),
        "kaputt" | "nie" | "" => None,
        _ if s.starts_with("2026-10-21T12:00:00.000Z ") => None,
        _ => panic!("the rig knows no V8 answer for Date.parse({s:?})"),
    }
}

fn jv(text: &str) -> Jv {
    Jv::parse(text).unwrap()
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
    fn proven(&self, a: &str, b: &str) -> bool {
        self.proven.iter().find(|(x, y, _)| x == a && y == b).unwrap_or_else(|| panic!("no proof answer for {a} / {b}")).2
    }
    fn answer(&self, need: &Value) -> Value {
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(parsed).collect();
        let text = |i: usize| args[i].as_ref().and_then(Value::as_str).map(str::to_string);
        match need["fn"].as_str().unwrap() {
            "accountProven" => match (text(0), text(1)) {
                (Some(a), Some(b)) => json!(self.proven(&a, &b)),
                _ => json!(false),
            },
            "ownDevice" => match text(0) {
                Some(d) if !d.is_empty() => json!(d == "dev-me" || self.proven(&d, "dev-me")),
                _ => json!(false),
            },
            "knownSender" => json!(text(0).is_some_and(|d| KNOWN.contains(&d.as_str()))),
            "groupMembers" => {
                let id = text(0).expect("a group id");
                match self.m.query(Card::Circle, json!({ "groups": { "q": "members", "id": id } })) {
                    Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
                    Err(CoreError::Refused("cooking-type-error" | "people-type-error")) => json!({ "$throws": "TypeError" }),
                    other => panic!("members: {other:?}"),
                }
            }
            "handedOver" => {
                let id = text(0).unwrap_or_default();
                let t = self.m.query(Card::Circle, json!({ "groups": { "q": "handedOver", "id": id } })).unwrap();
                serde_json::from_str(t.as_str().unwrap()).unwrap()
            }
            "founderAnchor" => Value::Null,
            "founderActor" => json!(false),
            "dateParse" => v8_date_parse(&text(0).unwrap()).map_or(Value::Null, |ms| json!(ms)),
            other => panic!("no rule {other}"),
        }
    }
    fn asking(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "momentFeed": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "momentFeed": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "asked twice: {k}");
                        answers.insert(k, self.answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "momentFeed": a }))
    }
    /// `dropMomentMedia([id])`: the medium and its small version.
    fn drop_media(&mut self, id: &Value) {
        if let Some(t) = id.as_str() {
            let id: String = serde_json::from_str::<Value>(t).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            if !id.is_empty() {
                self.media.remove(&id);
                self.media.remove(&format!("{id}.s"));
            }
        }
    }
    /// `markArchivedRemoved(id, byName)` after a warm removal line.
    fn cold_line(&mut self, id: &str, by: &str) -> Result<(), CoreError> {
        let Some(stored) = self.archive.get(id).cloned() else { return Ok(()) };
        let d = self.asking(false, json!({ "q": "removalCold", "stored": stored, "by": by }))?;
        if let Some(t) = d.as_str() {
            self.archive.insert(id.to_string(), t.to_string());
            let media = jv(&stored).get("mediaId").map(Jv::text);
            self.drop_media(&media.map_or(Value::Null, Value::String));
        }
        Ok(())
    }
}

/// `{...m, mediaId, mediaKind, mediaBytes}` without `photo` and `video` (`storeMomentMedia`).
fn externalized(v: &Jv, id: &str) -> (Jv, String) {
    let data = match (v.get("photo"), v.get("video")) {
        (Some(Jv::Str(p)), _) => p.clone(),
        (_, Some(Jv::Str(x))) => x.clone(),
        _ => unreachable!(),
    };
    let kind = if v.get("video").is_some_and(Jv::truthy) { "video" } else { "photo" };
    let Jv::Obj(o) = v else { unreachable!() };
    let mut out: JsObject<Jv> = o.clone();
    out.set("mediaId", Jv::s(id));
    out.set("mediaKind", Jv::s(kind));
    let comma = data.iter().position(|&u| u == b',' as u16).map_or(-1i64, |p| p as i64);
    out.set("mediaBytes", Jv::Num((((data.len() as i64 - comma - 1) * 3) / 4) as f64));
    out.remove("photo");
    out.remove("video");
    (Jv::Obj(out), String::from_utf16_lossy(&data))
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let ret = match op {
        "raw" => {
            let key = r.key(plain(st, "key").as_str().unwrap());
            match plain(st, "value") {
                Value::String(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                _ => r.store.inner.remove(&key).unwrap(),
            }
            return Ok(Value::Null);
        }
        "full" => {
            let on = plain(st, "on").as_bool().unwrap();
            r.store.full.store(on, Ordering::SeqCst);
            if !on {
                r.store.shelf.lock().unwrap().clear();
            }
            return Ok(Value::Null);
        }
        "archivePut" => return Ok(Value::Null),
        "load" => thrown(r.m.query(Card::Circle, json!({ "momentFeed": { "q": "load" } })))?,
        "covered" => thrown(r.m.query(Card::Circle, json!({ "momentFeed": { "q": "covered", "incoming": arg(st, "incoming") } })))?,
        "asked" => thrown(r.m.query(Card::Circle, json!({ "momentFeed": { "q": "asked", "id": arg(st, "id") } })))?,
        "waiting" => thrown(r.m.query(Card::Circle, json!({ "momentFeed": { "q": "waiting", "peer": arg(st, "peer") } })))?,
        "tomb" => thrown(r.asking(false, json!({ "q": "tombstoned", "id": arg(st, "id"), "author": arg(st, "author") })))?,
        "ask" | "autoAsk" => {
            let d = thrown(r.act(json!({ "op": "ask", "id": arg(st, "id"), "auto": op == "autoAsk" })))?;
            if d["told"] == json!(true) {
                r.events.push(MOMENTS_EVENT);
            }
            d["ok"].clone()
        }
        "recv" => {
            let d = thrown(r.asking(true, json!({ "op": "door", "incoming": arg(st, "moment"), "peer": arg(st, "peer"), "held": arg(st, "held"), "small": arg(st, "small") })))?;
            if d["mirror"].is_object() {
                r.events.push(MOMENTS_EVENT);
            }
            let Some(vetted) = d["vetted"].as_str() else { return Ok(Value::String("false".into())) };
            let mut v = jv(vetted);
            let small = plain(st, "small");
            if v.get("photo").is_some_and(Jv::truthy) || v.get("video").is_some_and(Jv::truthy) {
                let id = format!("mm-{}", st["drawn"][0].as_str().expect("a drawn media id"));
                let kept = d["keptSmallFrom"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).and_then(|v| v.as_str().map(str::to_string)).and_then(|from| r.media.get(&from).cloned());
                let (out, data) = externalized(&v, &id);
                r.media.insert(id.clone(), data);
                if let Some(k) = kept {
                    r.media.insert(format!("{id}.s"), k);
                }
                v = out;
                if let (Some(k), Jv::Obj(o)) = (small.get("kind").and_then(Value::as_str), &mut v) {
                    o.set("mediaKind", Jv::s(k));
                }
            }
            let m = thrown(r.act(json!({ "op": "merge", "vetted": v.text(), "brings": d["brings"], "small": small.is_object() })))?;
            if m["taken"] != json!(true) {
                r.drop_media(&m["drop"]);
                return Ok(Value::String("false".into()));
            }
            r.drop_media(&m["dropMine"]);
            r.drop_media(&m["dropOld"]);
            r.events.push(MOMENTS_EVENT);
            Value::Bool(true)
        }
        "react" | "said" => {
            let d = thrown(r.asking(true, json!({ "op": "react", "msg": arg(st, "msg"), "peer": arg(st, "peer"), "comment": op == "said" })))?;
            if d["taken"] == json!(true) {
                r.events.push(MOMENTS_EVENT);
            }
            d["taken"].clone()
        }
        "reactCold" | "saidCold" => {
            let id = plain(st, "msg").get("momentId").and_then(Value::as_str).unwrap_or("").to_string();
            let stored = r.archive.get(&id).cloned().map_or(Value::Null, Value::String);
            let d = thrown(r.asking(false, json!({ "q": "cold", "stored": stored, "msg": arg(st, "msg"), "peer": arg(st, "peer"), "comment": op == "saidCold" })))?;
            if let Some(next) = d["next"].as_str() {
                r.archive.insert(id, next.to_string());
            }
            d["taken"].clone()
        }
        "revoke" => {
            let d = thrown(r.asking(true, json!({ "op": "revoke", "msg": arg(st, "msg"), "peer": arg(st, "peer") })))?;
            if d["cold"] == json!(true) {
                let id = plain(st, "msg").get("momentId").and_then(Value::as_str).unwrap_or("").to_string();
                if let Some(stored) = r.archive.get(&id).cloned() {
                    let c = thrown(r.asking(true, json!({ "op": "revokeCold", "stored": stored, "msg": arg(st, "msg"), "peer": arg(st, "peer") })))?;
                    match c["verdict"].as_str().unwrap() {
                        "mark" => {
                            let by = c["byName"].as_str().unwrap().to_string();
                            thrown(r.cold_line(&id, &by).map(|_| Value::Null))?;
                        }
                        "drop" => {
                            r.archive.remove(&id);
                            r.drop_media(&c["media"]);
                            thrown(r.act(json!({ "op": "tombstone", "id": Value::String(id.clone()).to_string() })))?;
                        }
                        _ => {}
                    }
                }
                return Ok(Value::String("false".into()));
            }
            if d["taken"] == json!(true) {
                if let Some(marked) = d["marked"].as_str() {
                    r.drop_media(&d["media"]);
                    r.events.push(MOMENTS_EVENT);
                    let id = jv(marked).get("id").map(Jv::text).unwrap();
                    let id: String = serde_json::from_str(&id).unwrap();
                    let by = d["byName"].as_str().unwrap().to_string();
                    thrown(r.cold_line(&id, &by).map(|_| Value::Null))?;
                } else {
                    r.drop_media(&d["removed"]["media"]);
                    let id = plain(st, "msg")["momentId"].as_str().unwrap().to_string();
                    r.archive.remove(&id);
                    r.events.push(MOMENTS_EVENT);
                }
            }
            d["taken"].clone()
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

fn ret_text(v: Value) -> Value {
    match v {
        Value::Null => Value::String("null".into()),
        Value::Bool(b) => Value::String(b.to_string()),
        Value::String(t) => rec(Some(t)),
        other => rec(Some(other.to_string())),
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let proven = v["proven"].as_array().unwrap().clone();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(&proven);
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            r.events.clear();
            let ret = match step(&mut r, st) {
                Ok(Value::Null) if matches!(op, "raw" | "full" | "archivePut") => Value::Null,
                Ok(t) => ret_text(t),
                Err(thrown) => thrown,
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let events: Vec<Value> = r.events.iter().map(|e| json!(e)).collect();
            // 4348c: the web's own queue event — it lays the core's `dropPending`
            // answer into the travelling pot and announces that itself.
            let web: Vec<Value> = st["events"].as_array().unwrap().iter()
                .filter(|e| e.as_str() != Some("aregoland-circle-pending-changed")).cloned().collect();
            assert_eq!(Value::Array(events), Value::Array(web), "{at}: events");
            let after = &st["after"];
            // 4348c: the queues per line lie in the travelling pot — not part of these records.
            let keys: Vec<String> = KEYS.iter().map(|k| k.to_string()).collect();
            for key in &keys {
                assert_eq!(rec(r.committed(key)), after["store"].get(key).cloned().unwrap_or(Value::Null), "{at}: stored {key}");
                let seen = r.seen(key);
                let shelf = if seen != r.committed(key) { rec(seen) } else { Value::Null };
                assert_eq!(shelf, after["shelf"].get(key).cloned().unwrap_or(Value::Null), "{at}: shelf {key}");
            }
            for key in after["store"].as_object().unwrap().keys() {
                assert!(keys.contains(key), "{at}: the web holds {key}");
            }
            // The archive the web holds now: what the core answered must be it.
            let held: BTreeMap<String, String> = after["archive"].as_array().unwrap().iter().map(|t| {
                let t = t.as_str().unwrap().to_string();
                let id: Value = serde_json::from_str::<Value>(&t).unwrap()["id"].clone();
                (id.as_str().unwrap().to_string(), t)
            }).collect();
            if op != "archivePut" {
                assert_eq!(r.archive.keys().collect::<Vec<_>>(), held.keys().collect::<Vec<_>>(), "{at}: archive ids");
                for (id, t) in &r.archive {
                    let (mine, web): (Value, Value) = (serde_json::from_str(t).unwrap(), serde_json::from_str(&held[id]).unwrap());
                    assert_eq!(mine, web, "{at}: archived {id}");
                }
            }
            r.archive = held;
            let media: Vec<Value> = r.media.keys().map(|k| json!(k)).collect();
            assert_eq!(Value::Array(media), after["media"], "{at}: media");
        }
    }
}
