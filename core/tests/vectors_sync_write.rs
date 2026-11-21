//! Card 4's part `sync`, what this device says about its own changes
//! (4928g), against the web app's own run (`vectors/sync-write.json`, writer
//! `scripts/native-shared/vectors/sync-write.ts`): every step replayed
//! through the JSON face as `sync-engine.ts` now drives it — the line for an
//! unregistered pot, the upsert / resend / removal plans (notes, history rows,
//! the events sent, a hidden identity's entry kept here), the value pots'
//! stamps (send, take, defer, raise, the row a full state carries), the
//! snapshot and what is announced after a bulk change — must send the web's
//! events, say its lines and leave its notes, history, stamps, pots and
//! watermarks. The store below refuses the keys the run refused and keeps
//! them on a shelf until a later write gets through, as `local-store.ts` does.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicI64, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::sync::json::parse_iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const HIDDEN: &str = "hiddendev0002";
const LISTS: [&str; 2] = ["wp", "wq"];
const VALUES: [&str; 6] = ["wv", "wo", "wd", "wdx", "wn", "wk"];
const STAMPS: [&str; 6] = ["aregoland_sync_at_wv", "aregoland_sync_at_wo", "aregoland_sync_at_wd", "aregoland_sync_at_wdx", "aregoland_sync_at_wn", "aregoland_app_setting_at_calendar_colors"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sync-write.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `writeLocal` / `readLocal` of `local-store.ts`: a refused key lies on the
/// shelf (read through it) until a later write gets through.
struct Shelf {
    inner: MemoryStore,
    refused: Mutex<HashSet<String>>,
    shelf: Mutex<Vec<(LocalKey, Vec<u8>)>>,
    failing: Mutex<HashSet<String>>,
    rejections: AtomicU32,
}

impl Shelf {
    fn retry(&self) {
        let refused = self.refused.lock().unwrap().clone();
        let mut shelf = self.shelf.lock().unwrap();
        let mut keep = vec![];
        for (k, v) in shelf.drain(..) {
            if refused.contains(k.name()) {
                keep.push((k, v));
            } else {
                self.inner.put(&k, &v).unwrap();
                self.failing.lock().unwrap().remove(k.name());
            }
        }
        *shelf = keep;
    }
    fn failing(&self, prefix: &str) -> bool {
        self.failing.lock().unwrap().iter().any(|k| k.starts_with(prefix))
    }
    fn stored(&self, name: &str) -> Option<String> {
        let k = LocalKey::known(name).unwrap();
        self.inner.get(&k).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

impl Store for Shelf {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some((_, v)) = self.shelf.lock().unwrap().iter().find(|(k, _)| k.name() == key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.refused.lock().unwrap().contains(key.name()) {
            self.rejections.fetch_add(1, Ordering::SeqCst);
            let mut shelf = self.shelf.lock().unwrap();
            shelf.retain(|(k, _)| k.name() != key.name());
            shelf.push((key.clone(), value.to_vec()));
            self.failing.lock().unwrap().insert(key.name().to_string());
            return Err(StoreError::Backend("full".into()));
        }
        self.inner.put(key, value)?;
        self.failing.lock().unwrap().remove(key.name());
        self.retry();
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: RefCell<AppModel>,
    store: Arc<Shelf>,
    now: Arc<AtomicI64>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }
    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap()
    }
    fn t(&self) -> i64 {
        self.now.load(Ordering::SeqCst)
    }
}

fn s(v: &str) -> Jv {
    Jv::Str(v.encode_utf16().collect())
}

fn text_of(v: Option<&Jv>) -> Option<String> {
    v.and_then(Jv::as_str).map(String::from_utf16_lossy)
}

/// `Date.parse(iso) || 0` of the forms the run holds.
fn ts(v: &str) -> f64 {
    parse_iso(v).map(|n| n as f64).unwrap_or(0.0)
}

/// `String(item.id ?? "")`.
fn id_of(item: &Jv) -> String {
    match item.get("id") {
        None | Some(Jv::Null) => String::new(),
        Some(Jv::Str(s)) => String::from_utf16_lossy(s),
        Some(Jv::Num(n)) => aregoland_core::js::js_num(*n),
        Some(v) => v.text(),
    }
}

/// `String(item.updatedAt ?? "")`.
fn updated_of(item: &Jv) -> String {
    text_of(item.get("updatedAt")).unwrap_or_default()
}

fn stamp_key(pot: &str) -> String {
    if pot == "wk" { "aregoland_app_setting_at_calendar_colors".into() } else { format!("aregoland_sync_at_{pot}") }
}

/// The platform's half: the pots, the values, the hidden identity, what went out.
struct Web {
    lists: Vec<(String, Vec<Jv>)>,
    vals: Vec<(String, Jv)>,
    hidden: bool,
    sent: Vec<String>,
    said: Vec<String>,
    applied: Vec<Value>,
    snap: Vec<(String, Vec<(String, String)>)>,
}

impl Web {
    fn list(&self, pot: &str) -> &Vec<Jv> {
        &self.lists.iter().find(|(p, _)| p == pot).unwrap().1
    }
    fn list_mut(&mut self, pot: &str) -> &mut Vec<Jv> {
        &mut self.lists.iter_mut().find(|(p, _)| p == pot).unwrap().1
    }
    fn val(&self, pot: &str) -> Jv {
        self.vals.iter().find(|(p, _)| p == pot).map(|(_, v)| v.clone()).unwrap_or(Jv::Null)
    }
    fn set_val(&mut self, pot: &str, v: Jv) {
        match self.vals.iter_mut().find(|(p, _)| p == pot) {
            Some((_, x)) => *x = v,
            None => self.vals.push((pot.to_string(), v)),
        }
    }
    /// `hiddenItemMatcher()` while the identity is hidden.
    fn home(&self, text: &str) -> bool {
        self.hidden && text.contains(HIDDEN)
    }
    fn known(pot: &str) -> bool {
        LISTS.contains(&pot) || VALUES.contains(&pot)
    }
}

fn ser(v: &Jv) -> String {
    v.text()
}

fn missing(r: &Rig, w: &mut Web, call: &str, pot: &str) {
    if let Some(line) = r.act(json!({ "op": "missing", "call": call, "pot": pot })).as_str() {
        w.said.push(line.to_string());
    }
}

/// `announceUpsert`: the plan, then the event as the adapter builds it.
fn upsert(r: &Rig, w: &mut Web, pot: &str, item: &Jv, resend: bool) {
    let id = id_of(item);
    let value_pot = VALUES.contains(&pot);
    let hidden = !id.is_empty() && (w.home(&id) || w.home(&ser(item)));
    let vol = !id.is_empty() && !resend && !value_pot && item.get("vol").is_some_and(Jv::truthy);
    let plan = r.act(json!({ "op": "upsert", "pot": pot, "id": if id.is_empty() { Value::Null } else { json!(id) }, "stamp": if id.is_empty() { String::new() } else { updated_of(item) }, "hidden": hidden, "vol": vol, "origin": "Unknown", "resend": resend }));
    if plan["send"] != json!(true) {
        return;
    }
    let mut ev = format!(
        r#"{{"type":"sync_change","pot":{},"op":"upsert","id":{},"item":{},"updatedAt":{},"at":{},"origin":"Unknown","ts":{}"#,
        json!(pot),
        json!(id),
        ser(item),
        plan["updatedAt"],
        plan["at"],
        plan["ts"]
    );
    if plan["vol"] == json!(true) {
        ev.push_str(r#","vol":true"#);
    }
    ev.push('}');
    w.sent.push(ev);
}

fn remove(r: &Rig, w: &mut Web, pot: &str, ids: &[String], at: Option<f64>, many: bool) {
    let hidden: Vec<bool> = ids.iter().map(|id| !id.is_empty() && w.home(id)).collect();
    let mut a = json!({ "op": "remove", "pot": pot, "ids": ids, "many": many, "origin": "Unknown", "hidden": hidden });
    a["at"] = json!(at.unwrap_or(r.t() as f64));
    let plan = r.act(a);
    for s in plan["sends"].as_array().unwrap() {
        w.sent.push(format!(r#"{{"type":"sync_change","pot":{},"op":"remove","id":{},"updatedAt":{},"origin":"Unknown","ts":{}}}"#, json!(pot), s["id"], s["updatedAt"], s["ts"]));
    }
}

fn value_changed(r: &Rig, w: &mut Web, pot: &str) {
    let value = w.val(pot);
    let plan = r.act(json!({ "op": "valueSend", "pot": pot, "key": stamp_key(pot), "ser": ser(&value) }));
    if plan["send"] != json!(true) {
        return;
    }
    let mut item = Jv::obj();
    item.set("id", s("v"));
    item.set("value", value);
    item.set("updatedAt", s(plan["updatedAt"].as_str().unwrap()));
    upsert(r, w, pot, &Jv::Obj(item), false);
}

/// The value pot's `apply`.
fn apply(r: &Rig, w: &mut Web, pot: &str, v: &Jv) -> bool {
    if pot == "wk" {
        if v.get("refuse").is_some_and(Jv::truthy) {
            return false;
        }
        if v.get("merge").is_some_and(Jv::truthy) {
            let Jv::Obj(mut o) = v.clone() else { panic!() };
            o.set("merged", Jv::Bool(true));
            w.set_val(pot, Jv::Obj(o));
            value_changed(r, w, pot);
            return true;
        }
    }
    w.set_val(pot, v.clone());
    true
}

fn created_ms(v: &Jv) -> f64 {
    ts(&text_of(v.get("createdAt")).unwrap_or_default())
}

/// `potSpecForValue(...).applyUpsert` through `valueTake` / `valueTaken`.
fn take_value(r: &Rig, w: &mut Web, pot: &str, item: &Jv) -> (bool, bool) {
    let key = stamp_key(pot);
    let value = item.get("value");
    let has = value.is_some();
    let oldest = pot == "wo";
    let cur = w.val(pot);
    let cur_has = has && !matches!(cur, Jv::Null);
    let stamp_ms = |r: &Rig| ts(&r.store.get(&LocalKey::known(&key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_default());
    let take = r.act(json!({
        "op": "valueTake", "pot": pot, "key": key, "has": has, "oldest": oldest, "cur": cur_has,
        "curAt": if oldest && cur_has { created_ms(&cur) } else { 0.0 },
        "incAt": if oldest && has { created_ms(value.unwrap()) } else { 0.0 },
        "stampMs": if has && !oldest { stamp_ms(r) } else { 0.0 },
        "incTs": if has { ts(&updated_of(item)) } else { 0.0 },
        "refused": has && !oldest && cur_has && r.store.failing(&key),
        "ser": if has { ser(value.unwrap()) } else { String::new() },
    }));
    if take["take"] != json!(true) {
        return (false, take["deferred"] == json!(true));
    }
    let ok = apply(r, w, pot, value.unwrap());
    let done = r.act(json!({ "op": "valueTaken", "pot": pot, "key": key, "ok": ok, "stampMs": if ok { stamp_ms(r) } else { 0.0 }, "updatedAt": updated_of(item), "incTs": ts(&updated_of(item)) }));
    if done["deferred"] == json!(true) {
        return (false, true);
    }
    if pot == "wv" {
        w.applied.push(json!({ "pot": "wv", "v": value.unwrap().to_value() }));
    }
    (true, false)
}

/// `applySyncState` of the run's answers (value pots only, no reconnect choice).
fn state(r: &Rig, w: &mut Web, e: &Jv) {
    let sender = text_of(e.get("origin")).unwrap_or_default();
    let mut misses: Vec<(String, String)> = vec![];
    let Some(Jv::Obj(pots)) = e.get("pots") else { panic!() };
    for (pot, items) in pots.iter() {
        let Jv::Arr(items) = items else { continue };
        assert!(VALUES.contains(&&*pot.to_string()), "the run sends value pots only");
        for item in items {
            let id = id_of(item);
            let plan = r.ask(json!({ "q": "entryPlan", "pot": pot, "known": true, "id": if id.is_empty() { Value::Null } else { json!(id) }, "ts": ts(&updated_of(item)) }));
            let verdict = if plan["go"] == json!(true) {
                let before = r.store.rejections.load(Ordering::SeqCst);
                let (ok, deferred) = take_value(r, w, pot, item);
                let rejected = r.store.rejections.load(Ordering::SeqCst) != before;
                r.act(json!({ "op": "entryDone", "pot": pot, "id": id, "origin": sender, "accepted": true, "rejected": rejected, "applied": ok, "deferred": deferred }))
            } else {
                plan
            };
            if verdict["outcome"] == json!("missed") {
                misses.push((pot.to_string(), verdict["why"].as_str().unwrap().to_string()));
            }
        }
    }
    let max_seq = e.get("maxSeq").map(Jv::to_value).unwrap_or(Value::Null);
    r.act(json!({ "op": "stateEnd", "from": "dev1", "full": false, "notesRefused": false, "misses": misses, "maxSeq": max_seq }));
}

/// `snapshotPots`: the value pots, then the other pots (entries with an id).
fn snapshot(w: &Web) -> Vec<(String, Vec<(String, String)>)> {
    let mut out = vec![];
    for pot in VALUES {
        out.push((pot.to_string(), vec![("v".to_string(), ser(&w.val(pot)))]));
    }
    for pot in LISTS {
        out.push((pot.to_string(), w.list(pot).iter().filter(|i| !id_of(i).is_empty()).map(|i| (id_of(i), ser(i))).collect()));
    }
    out
}

fn announce(r: &Rig, w: &mut Web) -> Value {
    let was = |snap: &[(String, Vec<(String, String)>)], pot: &str, id: &str, now: &str| -> i32 {
        match snap.iter().find(|(p, _)| p == pot).and_then(|(_, m)| m.iter().find(|(i, _)| i == id)) {
            None => 0,
            Some((_, t)) if t == now => 2,
            Some(_) => 1,
        }
    };
    let mut plan = vec![];
    for pot in VALUES {
        plan.push(json!({ "pot": pot, "value": true, "rows": [["v", was(&w.snap, pot, "v", &ser(&w.val(pot))), 0]] }));
    }
    let lists: Vec<(String, Vec<Jv>)> = LISTS.iter().map(|p| (p.to_string(), w.list(p).clone())).collect();
    for (pot, items) in &lists {
        let rows: Vec<Value> = items
            .iter()
            .map(|i| {
                let id = id_of(i);
                if id.is_empty() { json!([null, 0, 0]) } else { json!([id, was(&w.snap, pot, &id, &ser(i)), ts(&updated_of(i))]) }
            })
            .collect();
        plan.push(json!({ "pot": pot, "value": false, "rows": rows }));
    }
    let verdicts = r.ask(json!({ "q": "announcePlan", "pots": plan }));
    let (mut announced, mut kept) = (0, 0);
    for (p, vs) in verdicts.as_array().unwrap().iter().enumerate() {
        for (i, v) in vs.as_array().unwrap().iter().enumerate() {
            match v.as_str().unwrap() {
                "value" => {
                    value_changed(r, w, VALUES[p]);
                    announced += 1;
                }
                "keep" => {
                    let (pot, items) = &lists[p - VALUES.len()];
                    let id = id_of(&items[i]);
                    let l = w.list_mut(pot);
                    let n = l.len();
                    l.retain(|x| id_of(x) != id);
                    if l.len() != n {
                        kept += 1;
                    }
                }
                "send" => {
                    let (pot, items) = &lists[p - VALUES.len()];
                    upsert(r, w, pot, &items[i], false);
                    announced += 1;
                }
                _ => {}
            }
        }
    }
    json!({ "announced": announced, "keptDeleted": kept })
}

#[test]
fn every_own_change_as_the_web_said_it() {
    let v = vectors();
    let store = Arc::new(Shelf { inner: MemoryStore::new(), refused: Mutex::new(HashSet::new()), shelf: Mutex::new(vec![]), failing: Mutex::new(HashSet::new()), rejections: AtomicU32::new(0) });
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    let r = Rig { m: RefCell::new(m), store, now };
    let mut w = Web { lists: LISTS.iter().map(|p| (p.to_string(), vec![])).collect(), vals: VALUES.iter().map(|p| (p.to_string(), Jv::Null)).collect(), hidden: false, sent: vec![], said: vec![], applied: vec![], snap: vec![] };
    for pot in VALUES {
        r.act(json!({ "op": "valueWire", "pot": pot, "key": stamp_key(pot), "ser": "null" }));
    }
    let steps = v["steps"].as_array().unwrap();
    let mut seen_ops: HashMap<String, usize> = HashMap::new();
    for (i, step) in steps.iter().enumerate() {
        let a = Jv::parse(step["args"].as_str().unwrap()).unwrap();
        let op = text_of(a.get("op")).unwrap();
        *seen_ops.entry(op.clone()).or_default() += 1;
        let t = match a.get("now") { Some(Jv::Num(n)) => *n, _ => panic!() };
        r.now.store(t as i64, Ordering::SeqCst);
        let at = format!("step {i} ({op})");
        w.sent.clear();
        w.said.clear();
        w.applied.clear();
        let pot = text_of(a.get("pot")).unwrap_or_default();
        let mut ret = Value::Null;
        match op.as_str() {
            "upsert" | "resend" => {
                let call = if op == "upsert" { "syncUpsert" } else { "syncResend" };
                if !Web::known(&pot) {
                    missing(&r, &mut w, call, &pot);
                } else {
                    let item = a.get("item").unwrap().clone();
                    upsert(&r, &mut w, &pot, &item, op == "resend");
                }
            }
            "remove" | "removeMany" => {
                let many = op == "removeMany";
                if !Web::known(&pot) {
                    missing(&r, &mut w, if many { "syncRemoveMany" } else { "syncRemove" }, &pot);
                } else {
                    let ids: Vec<String> = if many {
                        let Some(Jv::Arr(ids)) = a.get("ids") else { panic!() };
                        ids.iter().map(|x| text_of(Some(x)).unwrap_or_default()).collect()
                    } else {
                        vec![text_of(a.get("id")).unwrap_or_default()]
                    };
                    let at_ms = match a.get("at") { Some(Jv::Num(n)) => Some(*n), _ => None };
                    remove(&r, &mut w, &pot, &ids, at_ms, many);
                }
            }
            "value" => {
                w.set_val(&pot, a.get("value").unwrap().clone());
                if !VALUES.contains(&pot.as_str()) {
                    missing(&r, &mut w, "syncValueChanged", &pot);
                } else {
                    value_changed(&r, &mut w, &pot);
                }
            }
            "set" => w.set_val(&pot, a.get("value").unwrap().clone()),
            "refuse" => {
                let Some(Jv::Arr(ks)) = a.get("keys") else { panic!() };
                *r.store.refused.lock().unwrap() = ks.iter().map(|k| text_of(Some(k)).unwrap()).collect();
            }
            "hide" => w.hidden = true,
            "show" => w.hidden = false,
            "edit" => {
                let Some(Jv::Arr(list)) = a.get("list") else { panic!() };
                *w.list_mut(&pot) = list.clone();
            }
            "where" => {
                let needle = text_of(a.get("text")).unwrap();
                let mut n = 0;
                for p in LISTS {
                    for item in w.list(p).clone() {
                        let id = id_of(&item);
                        if id.is_empty() || !(id.contains(&needle) || ser(&item).contains(&needle)) {
                            continue;
                        }
                        upsert(&r, &mut w, p, &item, false);
                        n += 1;
                    }
                }
                ret = json!(n);
            }
            "state" => state(&r, &mut w, a.get("event").unwrap()),
            "full" => {
                // The value pots' rows (the rest of the full state: `sync-state.json`).
                let mut pots = serde_json::Map::new();
                for p in VALUES {
                    let value = w.val(p);
                    let empty = matches!(value, Jv::Null);
                    let at = r.ask(json!({ "q": "valueRow", "key": stamp_key(p), "empty": empty }));
                    if at.is_null() {
                        continue;
                    }
                    pots.insert(p.into(), json!([{ "id": "v", "value": value.to_value(), "updatedAt": at }]));
                }
                assert_eq!(Value::Object(pots), step["ret"]["pots"], "{at}: the value pots' rows");
                ret = step["ret"].clone();
            }
            "snapshot" => {
                w.snap = snapshot(&w);
                ret = json!(w.snap.iter().map(|(p, m)| json!([p, m.iter().map(|(i, t)| json!([i, t])).collect::<Vec<_>>()])).collect::<Vec<_>>());
            }
            "announce" => ret = announce(&r, &mut w),
            other => panic!("unknown op {other}"),
        }
        r.act(json!({ "op": "historyFlush" }));
        r.act(json!({ "op": "notesFlush" }));
        assert_eq!(ret, step["ret"], "{at}: answer");
        assert_eq!(json!(format!("[{}]", w.sent.join(","))), step["sent"], "{at}: sent");
        assert_eq!(json!(w.said), step["said"], "{at}: said");
        assert_eq!(json!(w.applied), step["applied"], "{at}: told after apply");
        assert_eq!(json!(r.store.stored(keys::AREGOLAND_SYNC_TOMBSTONES.name())), step["tombstones"], "{at}: deletion notes");
        assert_eq!(json!(r.store.stored(keys::AREGOLAND_SYNC_HISTORY_V1.name())), step["history"], "{at}: history");
        assert_eq!(json!(r.store.stored(keys::AREGOLAND_SYNC_PEER_SEQ.name())), step["peers"], "{at}: watermarks");
        for k in STAMPS {
            assert_eq!(json!(r.store.stored(k)), step["stamps"][k], "{at}: stamp {k}");
        }
        let lists_text = format!("{{{}}}", w.lists.iter().map(|(p, l)| format!("{}:{}", json!(p), Jv::Arr(l.clone()).text())).collect::<Vec<_>>().join(","));
        assert_eq!(json!(lists_text), step["lists"], "{at}: pots");
        let vals_text = format!("{{{}}}", w.vals.iter().map(|(p, v)| format!("{}:{}", json!(p), v.text())).collect::<Vec<_>>().join(","));
        assert_eq!(json!(vals_text), step["vals"], "{at}: values");
    }
    for want in ["upsert", "resend", "remove", "removeMany", "value", "state", "announce", "where"] {
        assert!(seen_ops.contains_key(want), "the run has no {want}");
    }
}
