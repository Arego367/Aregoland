//! The moments' feed store, against the web app's vectors
//! (circle-moment-feed.json; writer
//! `scripts/native-shared/vectors/circle-moment-feed.ts`, written before the
//! web ran it on the core): card 11's part `momentFeed` replays every step
//! through the JSON face as the adapters in `moments.ts` call it, and gives
//! the same answers, events and stored bytes.
//!
//! The rig plays the adapters' part: the answers the core asks for (`{need}`:
//! account proof from the file's `proven` table, a group's members and its
//! handed-over owners from the core's own groups part over the same store, no
//! founder anchor — the file's groups are of the old kind —, the fresh ids
//! the web drew, from the file's `drawn`), and what stays on the web: the
//! cold archive (a list of moments the rig keeps, checked against the file's
//! `after.archive`), a medium stored before the record (the recorded moment),
//! the events the adapters fire.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-moment-feed.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 3] = ["aregoland_moments", "aregoland_moments_recipients", "aregoland_moments_removed"];
const PENDING: &str = "aregoland_moments_pending_";
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const MOMENTS_EVENT: &str = "aregoland-moments-changed";
const PENDING_EVENT: &str = "aregoland-circle-pending-changed";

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
    /// The cold archive as the web holds it (moments).
    archive: Vec<Value>,
    /// The writers asked for the move into the archive (`scheduleMomentDrain`).
    drain_due: bool,
    events: Vec<&'static str>,
}

fn rig(proven: &[Value]) -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    let proven = proven.iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string(), p[2].as_bool().unwrap())).collect();
    Rig { m: AppModel::new(cx), store, now, proven, archive: Vec::new(), drain_due: false, events: Vec::new() }
}

/// What the adapter makes of a refusal: the error JavaScript threw.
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

/// A caller's value as the adapter hands it (`jsonOrNull`): the file's text.
fn arg(st: &Value, k: &str) -> Value {
    st["args"].get(k).cloned().unwrap_or(Value::Null)
}

/// A `@` reference, resolved by the writer.
fn resolved(st: &Value, k: &str) -> Value {
    match st.get("resolved").and_then(|r| r.get(k)) {
        Some(v) => v.clone(),
        None => arg(st, k),
    }
}

fn plain(st: &Value, k: &str) -> Value {
    parsed(&arg(st, k)).unwrap_or(Value::Null)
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
    fn answer(&self, need: &Value, st: &Value) -> Value {
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(parsed).collect();
        let text = |i: usize| args[i].as_ref().and_then(Value::as_str).map(str::to_string);
        match need["fn"].as_str().unwrap() {
            "accountProven" => match (text(0), text(1)) {
                (Some(a), Some(b)) => {
                    let hit = self.proven.iter().find(|(x, y, _)| *x == a && *y == b);
                    json!(hit.unwrap_or_else(|| panic!("no proof answer for {a} / {b}")).2)
                }
                _ => json!(false),
            },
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
            // The file's groups are of the old kind: no anchor.
            "founderAnchor" => Value::Null,
            "founderActor" => json!(false),
            // The web's `newMomentId()`: the first 12 bytes it drew in this step.
            "freshId" => json!(format!("{}{}", text(0).unwrap(), st["drawn"][0].as_str().expect("a drawn id"))),
            other => panic!("no rule {other}"),
        }
    }
    fn asking(&mut self, act: bool, mut body: Value, st: &Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "momentFeed": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "momentFeed": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "asked twice: {k}");
                        answers.insert(k, self.answer(n, st));
                    }
                }
                None => return Ok(d),
            }
        }
    }
    fn read(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "momentFeed": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "momentFeed": a }))
    }
    fn told(&mut self, d: &Value) {
        if d["drain"].as_bool() == Some(true) {
            self.drain_due = true;
        }
    }
    /// The archive takes these moments (`archiveMoments`), then the warm feed lets them go.
    fn archive_take(&mut self, leaving: &str) -> Result<bool, CoreError> {
        let list: Vec<Value> = serde_json::from_str(leaving).unwrap();
        for m in &list {
            self.archive.retain(|a| a["id"] != m["id"]);
            self.archive.push(m.clone());
        }
        let d = self.act(json!({ "op": "takeArchived", "leaving": leaving }))?;
        if d["moved"].as_bool().unwrap() {
            self.events.push(MOMENTS_EVENT);
        }
        Ok(d["moved"].as_bool().unwrap() && d["over"].as_bool().unwrap())
    }
    /// `drainMomentOverflow()`.
    fn drain(&mut self) -> Result<(), CoreError> {
        loop {
            let pick = self.read(json!({ "q": "drainPick" }))?;
            let pick = pick.as_str().unwrap().to_string();
            if pick == "[]" || !self.archive_take(&pick)? {
                return Ok(());
            }
        }
    }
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
        "load" => thrown(r.read(json!({ "q": "load" })))?,
        "add" => {
            // `addOwnMoment`: the small version (none in the writer's world), the
            // record, its medium stored (the recorded moment), the write.
            let input = arg(st, "input");
            let child = false;
            let now = aregoland_core::js::iso(st["now"].as_i64().unwrap());
            let d = thrown(r.asking(false, json!({ "q": "draft", "input": input, "small": Value::Null, "now": now, "child": child }), st))?;
            if let Some(b) = d.get("blocked") {
                return Ok(Value::String(json!({ "blocked": b }).to_string()));
            }
            let draft = d["draft"].as_str().unwrap().to_string();
            let recorded: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let in_media = parsed(&input).map(|i| i.get("photo").is_some() || i.get("video").is_some()).unwrap_or(false);
            // Without a medium the record is what is stored.
            let stored = if in_media {
                let done = recorded.get("done").cloned().unwrap_or_else(|| serde_json::from_str(&draft).unwrap());
                assert_eq!(serde_json::from_str::<Value>(&draft).unwrap()["id"], done["id"], "draft id");
                // The adapter's own stored form (externalized) — order as the web wrote it.
                let text = st["ret"].as_str().unwrap();
                let at = text.find("{\"id\"").unwrap();
                let depth_end = matching(text, at);
                if recorded.get("done").is_some() { text[at..depth_end].to_string() } else { draft.clone() }
            } else {
                draft.clone()
            };
            let w = thrown(r.act(json!({ "op": "add", "moment": stored })))?;
            if !w["ok"].as_bool().unwrap() {
                return Ok(Value::String(json!({ "blocked": "storage" }).to_string()));
            }
            r.told(&w);
            r.events.push(MOMENTS_EVENT);
            return Ok(Value::String(format!("{{\"done\":{stored}}}")));
        }
        "heart" => {
            let d = thrown(r.act(json!({ "op": "heart", "id": resolved(st, "id"), "me": arg(st, "me"), "on": arg(st, "on") })))?;
            mutation(r, d)
        }
        "comment" => {
            let d = thrown(r.asking(true, json!({ "op": "comment", "id": resolved(st, "id"), "me": arg(st, "me"), "text": arg(st, "text") }), st))?;
            mutation(r, d)
        }
        "remove" => {
            let id = resolved(st, "id");
            let d = thrown(r.act(json!({ "op": "remove", "id": id })))?;
            let removed = d["removed"].as_bool().unwrap();
            if removed {
                r.told(&d);
                let id = parsed(&id).unwrap_or(Value::Null);
                r.archive.retain(|m| m["id"] != id);
                r.events.push(MOMENTS_EVENT);
            }
            return Ok(Value::String(removed.to_string()));
        }
        "removeGroup" => {
            let g = plain(st, "groupId");
            let truthy = g.as_str().is_some_and(|s| !s.is_empty());
            if truthy {
                // The cold part, queued first.
                r.archive.retain(|m| m["groupId"] != g && m["groupIdClaimed"] != g);
            }
            let d = thrown(r.act(json!({ "op": "removeGroup", "groupId": arg(st, "groupId") })))?;
            let count = d["count"].as_u64().unwrap();
            if count > 0 {
                r.told(&d);
                r.events.push(MOMENTS_EVENT);
                thrown(r.act(json!({ "op": "pendingDrop", "ids": d["ids"] })))?;
            }
            return Ok(Value::String(count.to_string()));
        }
        "removeGroupPending" => {
            thrown(r.act(json!({ "op": "removeGroupPending", "groupId": arg(st, "groupId") })))?;
            Value::Null
        }
        "move" => {
            let (from, to) = (plain(st, "from"), plain(st, "to"));
            let ok = from.as_str().is_some_and(|s| !s.is_empty()) && to.as_str().is_some_and(|s| !s.is_empty()) && from != to;
            if ok {
                for m in r.archive.iter_mut() {
                    if m["groupId"] == from {
                        m["groupId"] = to.clone();
                    }
                    if m["groupIdClaimed"] == from {
                        m["groupIdClaimed"] = to.clone();
                    }
                }
            }
            let d = thrown(r.act(json!({ "op": "move", "from": arg(st, "from"), "to": arg(st, "to") })))?;
            let count = d["count"].as_u64().unwrap();
            if count > 0 {
                r.told(&d);
                r.events.push(MOMENTS_EVENT);
            }
            return Ok(Value::String(count.to_string()));
        }
        "assign" | "revet" => {
            let d = if op == "assign" {
                thrown(r.act(json!({ "op": "assign", "candidates": arg(st, "candidates") })))?
            } else {
                thrown(r.asking(true, json!({ "op": "revet" }), st))?
            };
            let count = d["count"].as_u64().unwrap();
            if count > 0 {
                r.told(&d);
                r.events.push(MOMENTS_EVENT);
            }
            return Ok(Value::String(count.to_string()));
        }
        "sendingGroup" => match thrown(r.read(json!({ "q": "sendingGroup", "id": resolved(st, "id") })))? {
            // `undefined`.
            Value::Null => return Ok(Value::Null),
            g => Value::String(g.to_string()),
        },
        "readers" => {
            let m = resolved(st, "moment");
            let d = thrown(r.read(json!({ "q": "readers", "moment": m })))?;
            let truthy = parsed(&m).is_some_and(|v| !matches!(v, Value::Null | Value::Bool(false)) && v != json!(0) && v != json!(""));
            let mut out = format!("{{\"removed\":{},\"hasMedia\":{},\"kind\":{},\"modGroup\":{}", d["removed"], d["hasMedia"], d["kind"], d["modGroup"]);
            if truthy {
                out.push_str(&format!(",\"active\":{}", d["active"].as_str().unwrap()));
            }
            out.push('}');
            return Ok(Value::String(out));
        }
        "mayMod" => thrown(r.asking(false, json!({ "q": "mayModerate", "moment": resolved(st, "moment"), "deviceId": arg(st, "deviceId") }), st))?,
        "mayModGroup" => thrown(r.asking(false, json!({ "q": "mayModerateGroup", "groupId": arg(st, "groupId"), "deviceId": arg(st, "deviceId") }), st))?,
        "tomb" => thrown(r.asking(false, json!({ "q": "tombstoned", "id": arg(st, "id"), "author": arg(st, "author") }), st))?,
        "revokeUnknown" => {
            // `applyRemoteMomentRevoke` with no stored moment (receipt, 4000c):
            // the author's own revoke leaves a tombstone with the author.
            let msg = plain(st, "msg");
            let peer = plain(st, "peer");
            let author = msg.get("authorDeviceId").and_then(Value::as_str).map(str::to_string);
            if msg.get("removedBy").is_none() {
                if let (Some(a), Some(p)) = (author, peer.as_str()) {
                    if r.proven.iter().any(|(x, y, ok)| *x == a && y == p && *ok) {
                        thrown(r.act(json!({ "op": "tombstone", "id": msg["momentId"].to_string(), "author": Value::String(a).to_string() })))?;
                    }
                }
            }
            Value::Bool(false)
        }
        "fair" => thrown(r.read(json!({ "q": "fair", "all": arg(st, "all"), "cap": plain(st, "cap") })))?,
        "drainPick" => {
            let feed = thrown(r.read(json!({ "q": "load" })))?;
            Value::String(serde_json::from_str::<Vec<Value>>(feed.as_str().unwrap()).unwrap().len().to_string())
        }
        "settle" | "drain" => {
            if op == "drain" || r.drain_due {
                r.drain_due = false;
                // The queue swallows a failed move.
                let _ = r.drain();
            }
            return Ok(Value::Null);
        }
        "archiveWarm" => {
            let pick = thrown(r.read(json!({ "q": "warmPick", "ids": arg(st, "ids") })))?;
            let pick = pick.as_str().unwrap().to_string();
            if pick != "[]" {
                let _ = r.archive_take(&pick);
            }
            return Ok(Value::Null);
        }
        "pRooms" => thrown(r.read(json!({ "q": "pendingRooms" })))?,
        "pLoad" => thrown(r.read(json!({ "q": "pending", "room": plain(st, "room") })))?,
        "pAdd" => {
            let room = plain(st, "room");
            let item = plain(st, "item");
            let stamped = stamp(st, &item, &plain(st, "ack"));
            if item["kind"] == "revoke" {
                let rest = thrown(r.read(json!({ "q": "pendingWithout", "room": room, "id": item["momentId"].to_string() })))?;
                let mut items: Vec<String> = split_list(rest.as_str().unwrap());
                items.push(stamped);
                r.events.push(PENDING_EVENT);
                let ok = thrown(r.act(json!({ "op": "pendingStore", "room": room, "items": format!("[{}]", items.join(",")) })))?;
                return Ok(Value::String(ok.to_string()));
            }
            let ok = thrown(r.act(json!({ "op": "pendingAdd", "room": room, "item": stamped })))?;
            if ok.as_bool().unwrap() {
                r.events.push(PENDING_EVENT);
            }
            ok
        }
        "pWrite" => {
            r.events.push(PENDING_EVENT);
            thrown(r.act(json!({ "op": "pendingWrite", "room": plain(st, "room"), "items": arg(st, "items") })))?
        }
        "pRemove" => {
            thrown(r.act(json!({ "op": "pendingRemove", "room": plain(st, "room"), "item": arg(st, "item") })))?;
            r.events.push(PENDING_EVENT);
            Value::Null
        }
        "pEnd" => {
            let now = st["args"].get("nowAt").map(|_| plain(st, "nowAt")).unwrap_or_else(|| st["now"].clone());
            let hit = thrown(r.act(json!({ "op": "pendingEnd", "room": plain(st, "room"), "item": arg(st, "item"), "now": now })))?;
            if hit.as_bool().unwrap() {
                r.events.push(PENDING_EVENT);
            }
            Value::Null
        }
        "pDrop" => {
            thrown(r.act(json!({ "op": "pendingDropOne", "id": arg(st, "id") })))?;
            Value::Null
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

/// The end of the JSON object starting at `at`.
fn matching(text: &str, at: usize) -> usize {
    let (mut depth, mut in_str, mut esc) = (0i32, false, false);
    for (i, c) in text[at..].char_indices() {
        if in_str {
            match (esc, c) {
                (true, _) => esc = false,
                (false, '\\') => esc = true,
                (false, '"') => in_str = false,
                _ => {}
            }
            continue;
        }
        match c {
            '"' => in_str = true,
            '{' | '[' => depth += 1,
            '}' | ']' => {
                depth -= 1;
                if depth == 0 {
                    return at + i + 1;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced")
}

/// The elements of a JSON list as texts.
fn split_list(text: &str) -> Vec<String> {
    let inner = &text[1..text.len() - 1];
    let mut out = Vec::new();
    let mut at = 0;
    let b = inner.as_bytes();
    while at < b.len() {
        let end = if b[at] == b'{' || b[at] == b'[' {
            matching(inner, at)
        } else {
            inner[at..].find(',').map_or(inner.len(), |i| at + i)
        };
        out.push(inner[at..end].to_string());
        at = end + 1;
    }
    out
}

/// `stampReceipt(item, "group-moment", ack, sending)`: the item's text with
/// its marks appended as the web writes them — an ack id when one is given,
/// the sending mark on a post, the deadline seven days on.
fn stamp(st: &Value, item: &Value, ack: &Value) -> String {
    let text = st["args"]["item"].as_str().unwrap();
    let mut marks = Vec::new();
    if let Some(a) = ack.as_str().filter(|a| !a.is_empty()) {
        marks.push(format!("\"ackId\":{}", json!(a)));
    }
    if item["kind"] == "post" {
        marks.push(format!("\"sending\":{}", json!(format!("circle:moment:{}", item["momentId"].as_str().unwrap()))));
    }
    marks.push(format!("\"triesUntil\":{}", st["now"].as_i64().unwrap() + 7 * 24 * 3_600_000));
    format!("{},\"_receipt\":{{{}}}}}", &text[..text.len() - 1], marks.join(","))
}

fn mutation(r: &mut Rig, d: Value) -> Value {
    if let Some(b) = d.get("blocked") {
        return Value::String(json!({ "blocked": b }).to_string());
    }
    r.told(&d);
    r.events.push(MOMENTS_EVENT);
    Value::String(format!("{{\"done\":{}}}", d["done"].as_str().unwrap()))
}

/// What the file records of an answer: the adapter's return as JSON text.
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
                Ok(Value::Null) if matches!(op, "raw" | "full" | "settle" | "drain" | "archiveWarm" | "sendingGroup") => Value::Null,
                Ok(Value::Null) if matches!(op, "removeGroupPending" | "pRemove" | "pEnd" | "pDrop") => Value::Null,
                Ok(t) => ret_text(t),
                Err(thrown) => thrown,
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let events: Vec<Value> = r.events.iter().map(|e| json!(e)).collect();
            assert_eq!(Value::Array(events), st["events"], "{at}: events");
            let after = &st["after"];
            let mut keys: Vec<String> = KEYS.iter().map(|k| k.to_string()).collect();
            let family = aregoland_core::doors::families::AREGOLAND_MOMENTS_PENDING_;
            for k in r.store.inner.members(&family).unwrap() {
                keys.push(k.name().to_string());
            }
            for (k, _) in r.store.shelf.lock().unwrap().iter() {
                if k.starts_with(PENDING) && !keys.contains(k) {
                    keys.push(k.clone());
                }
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
            if let Some(ids) = after.get("archive") {
                let mut mine: Vec<Value> = r.archive.iter().map(|m| m["id"].clone()).collect();
                mine.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
                assert_eq!(&Value::Array(mine), ids, "{at}: archive");
            }
        }
    }
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let mut r = rig(&[]);
    for q in [
        json!({ "momentFeed": { "q": "nope" } }),
        json!({ "momentFeed": { "q": "load", "extra": 1 } }),
        json!({ "momentFeed": { "q": "pending" } }),
        json!({ "momentFeed": { "q": "fair", "all": "[]" } }),
        json!({ "momentFeed": { "q": "readers", "moment": "{" } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    for a in [
        json!({ "momentFeed": { "op": "nope" } }),
        json!({ "momentFeed": { "op": "add", "moment": 5 } }),
        json!({ "momentFeed": { "op": "pendingEnd", "room": "r", "item": "{}" } }),
        json!({ "momentFeed": { "op": "heart", "id": "[" } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    for key in KEYS {
        assert_eq!(r.committed(key), None, "{key}");
    }
}
