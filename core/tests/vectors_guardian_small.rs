//! The guardian small rules (cover 4456, piece 4456b) against the web app's
//! vectors (guardian-small.json; writer
//! `scripts/native-shared/vectors/guardian-small.ts`, written before the web
//! ran them on the core): every step through the JSON faces as the adapters
//! call them — `co-guardian-consents.ts` (card 2, `childConsent`),
//! `guardian-drop.ts` (card 2, `guardianNotes`, the take-over through
//! `identity` / `childLinkPending` as the adapter does it), `allow-links.ts`
//! (card 0, `settings`) and `kreis-round.ts` (card 11, `round`) —; what the
//! web runtime and card 4 answered (`child`, `locked`, `anchored`) taken from
//! the step, the same answers and the same bytes in every store.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::json::iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const STORES: [(&str, LocalKey); 8] = [
    ("consents", keys::AREGOLAND_CO_GUARDIAN_CONSENTS),
    ("identity", keys::AREGOLAND_IDENTITY),
    ("note", keys::AREGOLAND_GUARDIAN_DROP_NOTE),
    ("anchors", keys::AREGOLAND_GUARDIAN_ANCHORS),
    ("pending", keys::AREGOLAND_CHILD_LINK_PENDING),
    ("fsk", keys::AREGOLAND_FSK),
    ("self", keys::AREGOLAND_ALLOW_LINKS),
    ("guardian", keys::AREGOLAND_CHILD_ALLOW_LINKS),
];

fn key(name: &str) -> LocalKey {
    STORES.iter().find(|(_, k)| k.name() == name).map(|(_, k)| k.clone()).unwrap_or_else(|| panic!("no key {name}"))
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, card: Card, q: Value) -> Value {
        self.m.query(card, q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, card: Card, a: Value) -> Value {
        self.m.act(card, a.clone()).unwrap_or_else(|e| panic!("{a}: {e}"))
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
    fn remember(&mut self, child: &str, guardian: &str, now: i64) -> Value {
        let out = self.act(Card::Account, json!({ "childConsent": { "op": "rememberCoGuardian", "child": child, "guardian": guardian, "at": iso(now) } }));
        json!(out["saved"] == json!(true) && out["stored"] == json!(true))
    }
    fn consented(&self, child: &str) -> Value {
        self.ask(Card::Account, json!({ "childConsent": { "q": "coGuardians", "child": child } }))
    }
    /// `repairDroppedGuardians` as the adapter runs it.
    fn repair(&mut self, anchored: &Value) {
        let ids = self.ask(Card::Account, json!({ "guardianNotes": { "q": "adoptable", "anchored": anchored } }));
        for g in ids.as_array().unwrap() {
            self.act(Card::Account, json!({ "identity": { "op": "setKind", "id": g } }));
            self.act(Card::Account, json!({ "childLinkPending": { "op": "clear", "parent": g } }));
            let done = self.act(Card::Account, json!({ "guardianNotes": { "op": "forgetDropped", "id": g } }));
            if done == json!("clear") {
                self.store.remove(&keys::AREGOLAND_GUARDIAN_DROP_NOTE).unwrap();
            }
        }
    }
    fn round(&self, q: Value) -> Value {
        self.ask(Card::Circle, json!({ "round": q }))
    }
}

#[test]
fn the_guardian_small_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-small.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 80, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    for (i, step) in steps.iter().enumerate() {
        let at = format!("guardian small step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let s = |k: &str| step[k].as_str().unwrap().to_string();
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set(&key(step["key"].as_str().unwrap()), &step["value"]);
                Value::Null
            }
            "clock" => Value::Null,
            "consented" => r.consented(&s("child")),
            "remember" if step.get("child").is_some() => r.remember(&s("child"), &s("guardian"), t),
            "remember" => {
                // The writer's 40 pairs over five children, then K4's co-guardians.
                for i in 0..40 {
                    r.remember(&format!("K{}", i % 5), &format!("G{i:02}"), t);
                }
                r.consented("K4")
            }
            "dropShown" => r.ask(Card::Account, json!({ "guardianNotes": { "q": "dropShown", "child": step["isChild"] } })),
            "repair" => {
                r.repair(&step["anchored"]);
                Value::Null
            }
            // Card 4's anchors are not under test: laid as the web left them.
            "anchor" => {
                r.set(&keys::AREGOLAND_GUARDIAN_ANCHORS, &step["stores"]["anchors"]);
                json!(true)
            }
            "links" => r.ask(Card::App, json!({ "settings": { "q": "links", "locked": step["locked"] } })),
            "inRound" => r.round(json!({ "q": "inRound", "ids": step["ids"], "round": step["round"], "mine": step["mine"] })),
            "split" => {
                let rows = step["rows"].as_array().unwrap();
                let truthy = |v: &Value| match v {
                    Value::Null => false,
                    Value::Bool(b) => *b,
                    Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
                    Value::String(s) => !s.is_empty(),
                    _ => true,
                };
                let only: Vec<bool> = rows.iter().map(|e| e.get("onlyHere").is_some_and(truthy)).collect();
                let out = r.round(json!({ "q": "split", "onlyHere": only }));
                let items: Vec<Value> = out["items"].as_array().unwrap().iter().map(|i| rows[i.as_u64().unwrap() as usize].clone()).collect();
                let mut o = json!({ "items": items, "more": out["more"] });
                if let Some(m) = out["moreAt"].as_u64() {
                    o["moreDate"] = rows[m as usize]["date"].clone();
                }
                o
            }
            "taskDone" => {
                let text = |v: &Value| if v.is_string() { v.clone() } else { Value::Null };
                let members: Vec<Value> = step["task"]["invitedMembers"].as_array().map_or(Vec::new(), |a| a.iter().map(|m| text(&m["status"])).collect());
                r.round(json!({ "q": "taskDone", "status": text(&step["task"]["status"]), "members": members }))
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, k) in STORES.iter() {
            assert_eq!(r.get(k), step["stores"][*name], "{at}: store {name}");
        }
    }
}
