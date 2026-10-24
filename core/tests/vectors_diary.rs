//! The diary, against the web app's vectors (diary.json, 3642y; writer
//! `scripts/native-shared/vectors/diary.ts`, written before the web ran them
//! on the core): card 12's module replays every step through the JSON face
//! exactly as the web's adapter (`src/app/lib/diary.ts`) calls it — the zone
//! asked with `times` and answered from the step's offsets, new ids handed in
//! only where the web drew them, the media store's answers taken from the
//! step before — and gives the same answers and stores the same bytes.
//!
//! The browser's store is modelled with the web door's shelf: a refused write
//! stays readable (`get`) when it fits (512 KiB per key, 2 MiB in all), not in
//! what the store holds (`get_committed`); a refused write that does not fit
//! drops the key's earlier shelved text too.

use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::jsv::jv::Jv;
use aregoland_core::cards::diary::{entries, media, questions};
use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::formats::sealed_store::decode_idb_value;
use aregoland_core::js::iso;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ENTRIES: &str = "aregoland_diary_entries";
const SETTINGS: &str = "aregoland_diary_settings";
const WANTS: &str = "aregoland_diary_media_wants";
const KEYS: [&str; 3] = [ENTRIES, SETTINGS, WANTS];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/diary.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn big(v: &str) -> String {
    v.replace("@BIG@", &"x".repeat(600 * 1024))
}

/// JavaScript's `length` of a text.
fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

/// The browser's store behind the web's door (`local-store.ts`).
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    shelf: Mutex<BTreeMap<String, String>>,
    refused: Mutex<HashSet<String>>,
}

impl Browser {
    fn raw(&self, name: &str, value: Option<&str>) {
        let key = LocalKey::known(name).unwrap();
        match value {
            Some(v) => self.inner.put(&key, v.as_bytes()).unwrap(),
            None => self.inner.remove(&key).unwrap(),
        }
    }
    fn committed(&self, name: &str) -> Option<String> {
        self.inner.get(&LocalKey::known(name).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn read(&self, name: &str) -> Option<String> {
        self.shelf.lock().unwrap().get(name).cloned().or_else(|| self.committed(name))
    }
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.read(key.name()).map(String::into_bytes))
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let name = key.name().to_string();
        let text = String::from_utf8(value.to_vec()).unwrap();
        if self.refused.lock().unwrap().contains(&name) {
            // `shelve`: the new text replaces the old — when it fits.
            let mut shelf = self.shelf.lock().unwrap();
            shelf.remove(&name);
            let cost = units(&name) + units(&text);
            let total: usize = shelf.iter().map(|(k, v)| units(k) + units(v)).sum();
            if cost <= SHELF_MAX && total + cost <= SHELF_TOTAL {
                shelf.insert(name, text);
            }
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.lock().unwrap().remove(&name);
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

/// A medium as the web's store holds it (what `getDiaryMedia` opens).
#[derive(Clone, Debug)]
struct Held {
    data_url: String,
    preview: Option<String>,
    stored_at: String,
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    /// The web's media store, as the step before left it.
    media: BTreeMap<String, Held>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, media: BTreeMap::new() }
}

fn head(v: &str) -> String {
    v.chars().take(16).collect()
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Diary, a)
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Diary, q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    /// The adapter's `zone()`: the core names the instants, the step's offsets answer.
    fn zone(&self, st: &Value, entry: Option<&str>) -> Value {
        let mut q = json!({ "q": "times" });
        if let Some(e) = entry {
            q["entry"] = json!(e);
        }
        let times = self.ask(json!({ "entries": q }));
        let table: BTreeMap<i64, f64> = st["zone"].as_array().unwrap().iter().map(|p| (p[0].as_f64().unwrap() as i64, p[1].as_f64().unwrap())).collect();
        Value::Array(
            times
                .as_array()
                .unwrap()
                .iter()
                .map(|t| {
                    let t = t.as_i64().unwrap();
                    let off = table.get(&t).unwrap_or_else(|| panic!("the step's zone lacks the instant {t}"));
                    json!([t, off])
                })
                .collect(),
        )
    }
    fn load(&self, st: &Value) -> String {
        let z = self.zone(st, None);
        self.ask(json!({ "entries": { "q": "load", "zone": z } })).as_str().unwrap().to_string()
    }
    fn settings(&self) -> String {
        self.ask(json!({ "questions": { "q": "load" } })).as_str().unwrap().to_string()
    }
    fn drop_wants(&mut self, media: &Value) -> Value {
        self.act(json!({ "wants": { "op": "drop", "ids": media } })).unwrap()
    }
    /// The local day of `at` in the step's zone (the adapter's `localDay`).
    fn local_day(&self, st: &Value, at: i64) -> Value {
        let off = st["zone"].as_array().unwrap().iter().find(|p| p[0].as_f64().unwrap() as i64 == at).expect("the zone has the day's instant")[1].as_f64().unwrap();
        let local = iso(at - (off * 60_000.0) as i64);
        json!([local[0..4].parse::<i64>().unwrap(), local[5..7].parse::<i64>().unwrap(), local[8..10].parse::<i64>().unwrap()])
    }

    fn save(&mut self, st: &Value, input: &str) -> Value {
        let parsed = Jv::parse(input).unwrap();
        let known = match parsed.get("id") {
            Some(id) if id.truthy() => self.ask(json!({ "entries": { "q": "has", "id": id.to_value() } })).as_bool().unwrap(),
            _ => false,
        };
        let z = self.zone(st, None);
        let mut a = json!({ "entries": { "op": "save", "input": input, "zone": z } });
        if !known {
            a["entries"]["newId"] = json!(drawn_entry_id(st));
        }
        let done = self.act(a).unwrap();
        match done["entry"].as_str() {
            Some(t) => json!(t),
            None => json!("null"),
        }
    }

    fn delete(&mut self, st: &Value, op: &str, id: &str) -> Value {
        let z = self.zone(st, None);
        let done = self.act(json!({ "entries": { "op": op, "id": id, "zone": z } })).unwrap();
        if done["removed"] != json!(true) {
            return json!(false);
        }
        self.drop_wants(&done["media"]);
        for id in done["media"].as_array().unwrap() {
            self.media.remove(id.as_str().unwrap());
        }
        json!(true)
    }

    fn incoming_entry(&mut self, st: &Value, text: &str) -> bool {
        let z = self.zone(st, Some(text));
        self.act(json!({ "entries": { "op": "incoming", "entry": text, "zone": z } })).unwrap().as_bool().unwrap()
    }

    fn withdraw(&mut self, id: &str) -> bool {
        self.act(json!({ "wants": { "op": "withdraw", "id": id } })).unwrap().as_bool().unwrap()
    }

    /// `applyIncomingDiaryMedia` with the media store as it stands.
    fn incoming_bytes(&mut self, m: &Value) -> bool {
        let mut shown = json!({});
        for k in ["id", "kind"] {
            if let Some(v) = m.get(k) {
                shown[k] = v.clone();
            }
        }
        if let Some(d) = m.get("dataUrl") {
            shown["dataUrl"] = d.as_str().map(|s| json!(head(s))).unwrap_or_else(|| d.clone());
        }
        let kind = self.ask(json!({ "media": { "q": "accept", "media": shown } }));
        let Some(kind) = kind.as_str() else { return false };
        let id = m["id"].as_str().unwrap().to_string();
        let existing = self.media.get(&id).map(|h| json!({ "dataUrl": head(&h.data_url), "preview": h.preview.as_deref().map(head) }));
        if self.ask(json!({ "media": { "q": "viewable", "existing": existing } })).as_bool().unwrap() {
            self.withdraw(&id);
            return true;
        }
        assert!(kind == "photo" || kind == "voice");
        self.media.insert(id.clone(), Held { data_url: m["dataUrl"].as_str().unwrap().to_string(), preview: None, stored_at: iso(self.now.load(Ordering::SeqCst)) });
        self.withdraw(&id);
        true
    }
}

/// The id the web drew for a new entry: in the answer, else in what the
/// store's shelf shows (a refused save), else none was ever seen.
fn drawn_entry_id(st: &Value) -> String {
    if let Some(t) = st["ret"].as_str().filter(|t| *t != "null") {
        return serde_json::from_str::<Value>(t).unwrap()["id"].as_str().unwrap().to_string();
    }
    if let Some(t) = st["after"]["shelf"][ENTRIES].as_str() {
        let list: Value = serde_json::from_str(t).unwrap();
        return list.as_array().unwrap().last().unwrap()["id"].as_str().unwrap().to_string();
    }
    "dia-never-stored".into()
}

/// The id the web drew for a new question: the one the settings after the
/// step have that they did not have before.
fn drawn_question_id(before: &str, st: &Value) -> String {
    let ids = |t: &str| -> Vec<String> {
        let v: Value = serde_json::from_str(t).unwrap();
        v["questions"].as_array().unwrap().iter().map(|q| q["id"].as_str().unwrap().to_string()).collect()
    };
    let old = ids(before);
    ids(st["after"]["settings"].as_str().unwrap()).into_iter().find(|i| !old.contains(i)).unwrap_or_else(|| "dq-never-stored".into())
}

fn media_after(st: &Value) -> BTreeMap<String, Held> {
    st["after"]["media"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| {
            let v: Value = serde_json::from_str(m.as_str().expect("every medium opens")).unwrap();
            (
                v["id"].as_str().unwrap().to_string(),
                Held { data_url: v["dataUrl"].as_str().unwrap().to_string(), preview: v["preview"].as_str().map(String::from), stored_at: v["storedAt"].as_str().unwrap().to_string() },
            )
        })
        .collect()
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    assert_eq!(v["maxQuestions"], json!(questions::MAX_QUESTIONS), "MAX_DIARY_QUESTIONS");
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let ret: Value = match op {
                "load" => json!(r.load(st)),
                "save" => r.save(st, &big(st["input"].as_str().unwrap())),
                "saveLast" => {
                    let list: Value = serde_json::from_str(&r.store.read(ENTRIES).unwrap()).unwrap();
                    let id = list.as_array().unwrap().last().unwrap()["id"].clone();
                    let Jv::Obj(mut o) = Jv::parse(st["input"].as_str().unwrap()).unwrap() else { panic!() };
                    o.set("id", Jv::from_value(&id));
                    r.save(st, &Jv::Obj(o).text())
                }
                "delete" => r.delete(st, "delete", st["id"].as_str().unwrap()),
                "deleteIndex" => {
                    let list: Value = serde_json::from_str(&r.load(st)).unwrap();
                    let id = list[st["index"].as_u64().unwrap() as usize]["id"].as_str().unwrap().to_string();
                    r.delete(st, "delete", &id)
                }
                "incoming" => json!(r.incoming_entry(st, st["entry"].as_str().unwrap())),
                "remove" => r.delete(st, "remove", st["id"].as_str().unwrap()),
                "onThisDay" | "moodWeek" => {
                    let list = r.load(st);
                    let entries: Value = serde_json::from_str(&list).unwrap();
                    let today = r.local_day(st, st["at"].as_i64().unwrap());
                    let hits = r.ask(json!({ "entries": { "q": op, "entries": list, "today": today } }));
                    Value::Array(
                        hits.as_array()
                            .unwrap()
                            .iter()
                            .map(|h| match op {
                                "onThisDay" => json!({ "yearsAgo": h["yearsAgo"], "id": entries[h["index"].as_u64().unwrap() as usize]["id"] }),
                                _ => json!({ "date": h["date"], "mood": h["index"].as_u64().map_or(Value::Null, |i| entries[i as usize]["mood"].clone()) }),
                            })
                            .collect(),
                    )
                }
                "settings" => json!(r.settings()),
                "qEnabled" => r.act(json!({ "questions": { "op": "enabled", "on": st["on"] } })).unwrap(),
                "qAdd" => {
                    let text = big(st["text"].as_str().unwrap());
                    let before = r.settings();
                    let count = serde_json::from_str::<Value>(&before).unwrap()["questions"].as_array().unwrap().len();
                    let mut a = json!({ "questions": { "op": "add", "text": text } });
                    if !entries::js_trim(&text.encode_utf16().collect::<Vec<_>>()).is_empty() && count < questions::MAX_QUESTIONS {
                        a["questions"]["id"] = json!(drawn_question_id(&before, st));
                    }
                    r.act(a).unwrap()
                }
                "qUpdate" | "qUpdateIndex" | "qRemove" | "qRemoveIndex" => {
                    let id = match st.get("index") {
                        Some(i) => serde_json::from_str::<Value>(&r.settings()).unwrap()["questions"][i.as_u64().unwrap() as usize]["id"].clone(),
                        None => st["id"].clone(),
                    };
                    if op.starts_with("qUpdate") {
                        r.act(json!({ "questions": { "op": "update", "id": id, "text": st["text"] } })).unwrap()
                    } else {
                        r.act(json!({ "questions": { "op": "remove", "id": id } })).unwrap()
                    }
                }
                "qIncoming" => {
                    // The engine's value pot hands `item.value` on (every item here is newer).
                    let item = Jv::parse(&big(st["item"].as_str().unwrap())).unwrap();
                    let value = item.get("value").unwrap().text();
                    r.act(json!({ "questions": { "op": "incoming", "value": value } })).unwrap();
                    Value::Null
                }
                "stateEntries" => {
                    let items = Jv::parse(st["items"].as_str().unwrap()).unwrap();
                    let Jv::Arr(items) = items else { panic!() };
                    let mut applied = Vec::new();
                    for item in &items {
                        if item.get("id").is_some_and(Jv::truthy) && r.incoming_entry(st, &item.text()) {
                            applied.push(item.clone());
                        }
                    }
                    // `afterApply` → `requestMissingMedia`: what the media store lacks.
                    let mut missing: Vec<String> = Vec::new();
                    for e in &applied {
                        for id in entries::media_of(e) {
                            if !missing.contains(&id) && !r.media.contains_key(&id) {
                                missing.push(id);
                            }
                        }
                    }
                    let _ = r.act(json!({ "wants": { "op": "request", "missing": missing } }));
                    Value::Null
                }
                "stateWants" => {
                    let items: Value = serde_json::from_str(st["items"].as_str().unwrap()).unwrap();
                    let mut ret = Value::Null;
                    for item in items.as_array().unwrap() {
                        if !item.get("id").is_some_and(|i| i.as_str().is_some_and(|s| !s.is_empty())) {
                            continue; // the engine declines an item without id
                        }
                        let done = r.act(json!({ "wants": { "op": "incoming", "want": Jv::from_value(item).text() } })).unwrap();
                        if done["valid"] == json!(true) {
                            let id = item["id"].as_str().unwrap();
                            let held = r.media.get(id).map(|h| json!({ "dataUrl": head(&h.data_url) }));
                            let answers = r.ask(json!({ "media": { "q": "answers", "held": held } })).as_bool().unwrap();
                            let sent = st["sent"].as_array().unwrap().iter().any(|s| s["pot"] == json!("diary_media") && s["id"] == json!(id));
                            assert_eq!(answers, sent, "{at}: the want for {id} is answered with real bytes only");
                        }
                        if done.get("typeError").is_some() {
                            ret = json!({ "throws": "TypeError" });
                            break;
                        }
                    }
                    ret
                }
                "stateMedia" => {
                    let items: Value = serde_json::from_str(st["items"].as_str().unwrap()).unwrap();
                    for m in items.as_array().unwrap() {
                        let named = r.ask(json!({ "entries": { "q": "referenced", "id": m["id"] } }));
                        match named.as_bool() {
                            None => {}
                            Some(false) => {
                                r.withdraw(m["id"].as_str().unwrap());
                            }
                            Some(true) => {
                                r.incoming_bytes(m);
                            }
                        }
                    }
                    Value::Null
                }
                "stateRemoveWants" => {
                    let items: Value = serde_json::from_str(st["items"].as_str().unwrap()).unwrap();
                    for w in items.as_array().unwrap() {
                        r.withdraw(w["id"].as_str().unwrap());
                    }
                    Value::Null
                }
                "state" => {
                    let z = r.zone(st, None);
                    let list = r.ask(json!({ "entries": { "q": "list", "zone": z } }));
                    let wants = r.ask(json!({ "wants": { "q": "list" } }));
                    let got: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
                    // The full state leaves an empty pot out.
                    let pot = |p: &str| if got[p].is_null() { json!([]) } else { got[p].clone() };
                    assert_eq!(serde_json::from_str::<Value>(list.as_str().unwrap()).unwrap(), pot("diary_entry"), "{at}: entry state");
                    assert_eq!(serde_json::from_str::<Value>(wants.as_str().unwrap()).unwrap(), pot("diary_media_want"), "{at}: want state");
                    st["ret"].clone()
                }
                "normalize" => {
                    let raw = st["raw"].as_str().unwrap();
                    let z = r.zone(st, Some(raw));
                    let t = r.ask(json!({ "entries": { "q": "normalize", "raw": raw, "zone": z } }));
                    json!(t.as_str().unwrap_or("null"))
                }
                "media" => {
                    r.media.insert(
                        st["id"].as_str().unwrap().to_string(),
                        Held {
                            data_url: st["dataUrl"].as_str().unwrap().to_string(),
                            preview: st["preview"].as_str().map(String::from),
                            stored_at: st["storedAt"].as_str().map(String::from).unwrap_or_else(|| iso(st["now"].as_i64().unwrap())),
                        },
                    );
                    Value::Null
                }
                "cloud" => {
                    let id = st["id"].as_str().unwrap();
                    if r.media.contains_key(id) {
                        json!(true)
                    } else {
                        match st["answer"].as_str().filter(|a| !a.is_empty()) {
                            None => json!(false),
                            Some(a) => json!(r.incoming_bytes(&json!({ "id": id, "kind": st["kind"], "dataUrl": a }))),
                        }
                    }
                }
                "sweep" | "sweepLocked" => {
                    let locked = op == "sweepLocked";
                    let now = st["at"].clone();
                    match r.act(json!({ "wants": { "op": "sweep", "keep": st["keep"], "now": now, "locked": locked } })) {
                        Err(CoreError::Format(e)) if e.contains("TypeError") => json!({ "throws": "TypeError" }),
                        Err(e) => panic!("{at}: {e}"),
                        Ok(first) if first.is_null() => json!(0),
                        Ok(first) => {
                            let metas: Vec<Value> = r.media.iter().map(|(id, h)| json!({ "id": id, "storedAt": h.stored_at })).collect();
                            let gone = r.ask(json!({ "wants": { "q": "orphans", "referenced": first["referenced"], "media": metas, "now": now, "locked": locked } }));
                            match gone.as_array() {
                                None => json!(0),
                                Some(g) => {
                                    for id in g {
                                        r.media.remove(id.as_str().unwrap());
                                    }
                                    json!(g.len())
                                }
                            }
                        }
                    }
                }
                "full" => {
                    let keys: HashSet<String> = st["keys"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect();
                    if keys.is_empty() {
                        r.store.shelf.lock().unwrap().clear();
                    }
                    *r.store.refused.lock().unwrap() = keys;
                    Value::Null
                }
                "raw" => {
                    r.store.raw(st["key"].as_str().unwrap(), st["value"].as_str());
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let after = &st["after"];
            for key in KEYS {
                assert_eq!(r.store.committed(key).map(Value::String).unwrap_or(Value::Null), after["store"][key], "{at}: stored {key}");
                // The writer shows a shelved text only where it differs from the stored one.
                let shelved = r.store.shelf.lock().unwrap().get(key).cloned().filter(|t| Some(t) != r.store.committed(key).as_ref());
                assert_eq!(shelved.map(Value::String).unwrap_or(Value::Null), after["shelf"][key], "{at}: shelved {key}");
            }
            assert_eq!(json!(r.load(st)), after["entries"], "{at}: loadDiaryEntries");
            assert_eq!(json!(r.settings()), after["settings"], "{at}: loadDiarySettings");
            let held = media_after(st);
            assert_eq!(r.media.keys().collect::<Vec<_>>(), held.keys().collect::<Vec<_>>(), "{at}: the media store");
            r.media = held;
        }
    }
}

#[test]
fn the_restored_kind_of_a_data_url() {
    let v = vectors();
    let r = rig();
    for c in v["restored"].as_array().unwrap() {
        let d = c["dataUrl"].as_str().unwrap();
        let got = r.ask(json!({ "media": { "q": "kindOf", "dataUrl": head(d) } }));
        assert_eq!(got, c["kind"], "{d}");
        assert_eq!(media::kind_of(d), c["kind"].as_str().unwrap());
    }
}

/// The at-rest record the web sealed opens in the core, and the core seals
/// the same bytes under the same IV.
#[test]
fn the_sealed_media_record_both_ways() {
    let v = vectors();
    let key: [u8; 32] = hex(v["atRestKey"].as_str().unwrap()).try_into().unwrap();
    for r in v["sealedRecords"].as_array().unwrap() {
        let stored = media::from_idb(&decode_idb_value(&r["record"]).unwrap()).unwrap();
        let opened = media::open(&key, &stored).expect("the web's record opens");
        let want: Value = serde_json::from_str(r["opened"].as_str().unwrap()).unwrap();
        assert_eq!(json!(opened.id), want["id"]);
        assert_eq!(json!(opened.kind), want["kind"]);
        assert_eq!(json!(opened.data_url), want["dataUrl"]);
        assert_eq!(opened.preview.as_deref().map(|p| json!(p)).unwrap_or(Value::Null), want.get("preview").cloned().unwrap_or(Value::Null));
        assert_eq!(json!(opened.stored_at), want["storedAt"]);
        let media::StoredMedia::Sealed(sealed) = &stored else { panic!("the web's record is sealed") };
        let again = media::seal_with(&key, &opened, &sealed.head.iv).unwrap();
        assert_eq!(&again, sealed, "the core seals the same record");
        assert_eq!(aregoland_core::formats::sealed_store::encode_idb_value(&media::to_idb(&again)), r["record"], "the same IndexedDB value");
    }
}

fn hex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

#[test]
fn the_keys_are_the_declared_ones() {
    assert_eq!(keys::AREGOLAND_DIARY_ENTRIES.name(), ENTRIES);
    assert_eq!(keys::AREGOLAND_DIARY_SETTINGS.name(), SETTINGS);
    assert_eq!(keys::AREGOLAND_DIARY_MEDIA_WANTS.name(), WANTS);
}
