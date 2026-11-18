//! The people small rules (cover 4458, piece 4458b) against the web app's
//! vectors (people-small.json; writer
//! `scripts/native-shared/vectors/people-small.ts`, written before the web
//! ran them on the core): every step through card 4's JSON face as the
//! adapters call it — `safe-image-src.ts` and `arego-code.ts` (part `wire`),
//! `person-picker.ts` (part `persons`, the index inputs the adapter gathered
//! taken from the step), `item-audience.ts` (part `audience`) and
//! `reject-templates.ts` (part `reject`) —; the same answers and the same
//! bytes in every store.
//!
//! The file is read with the web's own JSON reader (`Jv`): the decline
//! templates' answers hold a text cut inside a surrogate pair.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const STORES: [(&str, LocalKey); 2] = [("contacts", keys::AREGOLAND_CONTACTS), ("reject", keys::AREGOLAND_REJECT_TEMPLATES)];

/// The ids the writer asks `samePerson` about, every pair.
const ALL: [&str; 9] = ["A1", "A2", "A3", "B1", "B2", "C1", "X9", "", "ME"];

fn key(name: &str) -> LocalKey {
    STORES.iter().find(|(_, k)| k.name() == name).map(|(_, k)| k.clone()).unwrap_or_else(|| panic!("no key {name}"))
}

/// A JSON text read the way the web reads it, lone surrogates shown as U+FFFD.
fn read(text: &str) -> Value {
    Jv::parse(text).unwrap_or_else(|| panic!("no JSON: {text}")).to_value()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

struct Picked {
    rows: Vec<String>,
    person: Vec<(String, String)>,
}

impl Picked {
    /// `samePerson` as the adapter answers it off the core's persons.
    fn same(&self, a: &str, b: &str) -> bool {
        if a.is_empty() || b.is_empty() {
            return false;
        }
        let of = |x: &str| self.person.iter().find(|(m, _)| m == x).map_or(x.to_string(), |(_, p)| p.clone());
        a == b || of(a) == of(b)
    }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::People, q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::People, a.clone()).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    /// `contactPersonRows()` as the adapter runs it.
    fn picker(&mut self, persons: &Value) -> Picked {
        let r = self.ask(json!({ "contacts": { "q": "list", "me": null } }));
        if r["heal"] == json!(true) {
            self.act(json!({ "contacts": { "op": "heal" } }));
        }
        let list = read(r["list"].as_str().unwrap());
        let ids: Vec<Value> = list.as_array().unwrap().iter().map(|c| c["deviceId"].clone()).collect();
        let mut q = json!({ "q": "picker", "ids": Value::Array(ids.clone()).to_string() });
        for k in ["rosters", "verbund", "pairs"] {
            q[k] = persons[k].clone();
        }
        let out = self.ask(json!({ "persons": q }));
        let rows = out["rows"].as_array().unwrap().iter().map(|i| ids[i.as_u64().unwrap() as usize].as_str().unwrap().to_string()).collect();
        let mut person = Vec::new();
        for p in out["persons"].as_array().unwrap() {
            for m in p[1].as_array().unwrap() {
                person.push((m.as_str().unwrap().to_string(), p[0].as_str().unwrap().to_string()));
            }
        }
        Picked { rows, person }
    }
    fn reject_user(&self) -> Value {
        read(self.ask(json!({ "reject": { "q": "user" } })).as_str().unwrap())
    }
}

fn strs(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect()
}

/// `src.slice(0, 16)` of a string, the value itself otherwise — as JSON text.
fn head(src: Option<&Value>) -> String {
    match src {
        Some(Value::String(s)) => {
            let units: Vec<u16> = s.encode_utf16().take(16).collect();
            Jv::Str(units).text()
        }
        None => "null".into(),
        Some(v) => v.to_string(),
    }
}

#[test]
fn the_people_small_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/people-small.json", env!("CARGO_MANIFEST_DIR"));
    let v = read(&std::fs::read_to_string(p).unwrap());
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 120, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut before = steps[0]["now"].as_i64().unwrap();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("people small step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set(&key(step["key"].as_str().unwrap()), &step["value"]);
                Value::Null
            }
            "clock" => Value::Null,
            "imageSrc" => {
                let ok = r.ask(json!({ "wire": { "q": "imageSrc", "head": head(step.get("src")) } }));
                if ok == json!(true) { step["src"].clone() } else { Value::Null }
            }
            "stamp" => {
                let body = Jv::from_value(&step["body"]).text();
                read(r.ask(json!({ "wire": { "q": "stamp", "type": step["type"], "body": body } })).as_str().unwrap())
            }
            "parse" => {
                let raw = Jv::from_value(&step["raw"]).text();
                let out = r.ask(json!({ "wire": { "q": "parse", "raw": raw } }));
                let parsed = if out.is_null() { Value::Null } else { json!({ "type": out["type"], "body": read(out["body"].as_str().unwrap()) }) };
                json!({ "parsed": parsed, "type": if out.is_null() { Value::Null } else { out["type"].clone() } })
            }
            // The server's family groups are not under test: what the adapter gathered is in the step.
            "family" => step["ret"].clone(),
            "rows" => {
                let p = r.picker(&step["persons"]);
                let same: Vec<Vec<bool>> = ALL.iter().map(|a| ALL.iter().map(|b| p.same(a, b)).collect()).collect();
                json!({ "rows": p.rows, "same": same })
            }
            "onePer" => {
                let p = r.picker(&step["persons"]);
                let ids = strs(&step["ids"]);
                let same: Vec<Vec<bool>> = ids.iter().map(|id| ids.iter().map(|x| p.same(x, id)).collect()).collect();
                let kept = r.ask(json!({ "persons": { "q": "onePer", "same": same } }));
                json!(kept.as_array().unwrap().iter().map(|i| ids[i.as_u64().unwrap() as usize].clone()).collect::<Vec<_>>())
            }
            "toggle" => {
                let p = r.picker(&step["persons"]);
                let ids = strs(&step["ids"]);
                let row = step["row"].as_str().unwrap();
                let hits: Vec<bool> = ids.iter().map(|id| p.same(id, row)).collect();
                r.ask(json!({ "persons": { "q": "toggle", "ids": ids, "row": row, "hits": hits } }))
            }
            "recipients" => r.ask(json!({ "audience": { "q": "recipients", "ids": step["ids"], "audience": step.get("audience").cloned().unwrap_or(Value::Null) } })),
            "audienceOf" => {
                let members = strs(&step["members"]);
                let devices: Vec<Value> = members.iter().map(|m| step["devices"].get(m).cloned().unwrap_or(json!([]))).collect();
                r.ask(json!({ "audience": { "q": "of", "members": members, "chosen": step["chosen"], "devices": devices, "authors": step["authors"] } }))
            }
            "user" => r.reject_user(),
            "load" => {
                let mut all = vec![json!({ "id": "default", "text": "<default>", "isDefault": true })];
                // The writer shows a default's text (i18n) as `<default>`.
                all.extend(r.reject_user().as_array().unwrap().iter().map(|t| {
                    let mut t = t.clone();
                    if t.get("isDefault").is_some_and(|d| d.as_bool() == Some(true)) {
                        t["text"] = json!("<default>");
                    }
                    t
                }));
                Value::Array(all)
            }
            "add" if step.get("text").is_some() => {
                let text = Jv::from_value(&step["text"]).text();
                r.act(json!({ "reject": { "op": "add", "text": text, "now": t } }));
                Value::Null
            }
            "add" => {
                // The writer's 60 templates, one millisecond apart, then the count.
                for k in 0..60 {
                    r.act(json!({ "reject": { "op": "add", "text": Jv::s(&format!("T{k}")).text(), "now": before + k + 1 } }));
                }
                json!(r.reject_user().as_array().unwrap().len())
            }
            "remove" => {
                r.act(json!({ "reject": { "op": "remove", "id": step["id"] } }));
                Value::Null
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, k) in STORES.iter() {
            let want = &step["stores"][*name];
            assert_eq!(r.get(k).as_str().map(read_bytes), want.as_str().map(read_bytes), "{at}: store {name}");
        }
        before = t;
    }
}

/// A store's text as bytes — exact, a lone surrogate written as its escape.
fn read_bytes(s: &str) -> Vec<u8> {
    s.as_bytes().to_vec()
}
