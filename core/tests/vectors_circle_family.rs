//! Card 11's family parts, against the web app's vectors
//! (circle-family-rewards/-move.json, 3893b; writer
//! `scripts/native-shared/vectors/circle-family.ts`, written before the web
//! ran them on the core): every step replays through the JSON face the way the
//! adapters (`family-rewards.ts`, `family-group-migrate.ts`) call it — the
//! `{need}` rounds answered from what the web gathered (`in`), the move's plan
//! carried out through the group part as the adapter does — gives the same
//! answers and stores the same bytes. The legacy record of the move is the
//! web's to drop and is left out of the store check; the change events are
//! checked against the web's.

mod people_rig;

use std::cell::RefCell;
use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Value};

fn doc(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-family-{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap_or(Value::String(t.clone())),
        other => other.clone(),
    }
}

fn ask(r: &Rig, part: &str, q: Value) -> Result<Value, CoreError> {
    r.m.query(Card::Circle, json!({ part: q }))
}

fn act(r: &mut Rig, part: &str, a: Value) -> Result<Value, CoreError> {
    r.m.act(Card::Circle, json!({ part: a }))
}

fn told(st: &Value, prefix: &str) -> usize {
    st["events"].as_array().unwrap().iter().filter(|e| e.as_str().unwrap().starts_with(prefix)).count()
}

thread_local! {
    /// The legacy record `aregoland_family_groups` — an undeclared key the web
    /// reads, drops and rewrites itself (`localStorage`), held beside the rig.
    static LEGACY: RefCell<Option<String>> = const { RefCell::new(None) };
}

const LEGACY_KEY: &str = "aregoland_family_groups";

fn steps(file: &str, skip: &[&str], mut each: impl FnMut(&mut Rig, &Value) -> (Value, usize), event: &str) {
    let d = doc(file);
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        LEGACY.with(|l| *l.borrow_mut() = None);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let mut st = st.clone();
            if st["op"] == json!("raw") && st["key"] == json!(LEGACY_KEY) {
                LEGACY.with(|l| *l.borrow_mut() = st["value"].as_str().map(str::to_string));
                continue;
            }
            // What the web left in the legacy record after this step.
            let legacy_after = st["after"]["store"].get(LEGACY_KEY).cloned();
            for k in skip {
                st["after"]["store"].as_object_mut().unwrap().remove(*k);
                st["after"]["shelf"].as_object_mut().unwrap().remove(*k);
            }
            if r.common(&st) {
                r.check_after(file, &name, i, &st);
                continue;
            }
            let (got, tells) = each(&mut r, &st);
            if let Some(v) = legacy_after {
                LEGACY.with(|l| *l.borrow_mut() = v.as_str().map(str::to_string));
            }
            assert_eq!(parsed(&got), parsed(&st["ret"]), "{file} {name} step {i} ({}): answer", st["op"]);
            assert_eq!(tells, told(&st, event), "{file} {name} step {i} ({}): change events", st["op"]);
            r.check_after(file, &name, i, &st);
        }
    }
}

fn out(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(Value::String(t)) => Value::String(t),
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

#[test]
fn family_rewards_replay() {
    steps("rewards", &[], |r, st| {
        match st["op"].as_str().unwrap() {
            "load" => (out(thrown(ask(r, "rewards", json!({ "q": "load" })))), 0),
            "upsert" => match thrown(act(r, "rewards", json!({ "op": "upsert", "raw": st["raw"] }))) {
                Ok(a) => (Value::String(a["ok"].to_string()), (a["told"] == json!(true)) as usize),
                Err(t) => (t, 0),
            },
            "mint" => {
                let a = json!({ "op": "mint", "child": st["child"], "task": st["task"], "today": st["today"], "occ": st["occ"], "me": st["in"]["me"], "mine": st["in"]["mine"] });
                match thrown(act(r, "rewards", a)) {
                    Ok(a) => (if a["award"].is_null() { Value::Null } else { a["award"].clone() }, (a["told"] == json!(true)) as usize),
                    Err(t) => (t, 0),
                }
            }
            "balance" => (out(thrown(ask(r, "rewards", json!({ "q": "balance", "today": st["today"], "aliases": st["in"]["aliases"] })))), 0),
            "streak" => (out(thrown(ask(r, "rewards", json!({ "q": "streak", "days": st["days"], "today": st["today"] })))), 0),
            other => panic!("no op {other}"),
        }
    }, "aregoland-family-rewards-changed");
}

/// The writer's `resolveName` and `formatFamilyName`.
fn name_of(id: &Value) -> Value {
    let t = match id {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        v => v.to_string(),
    };
    json!(format!("Name {}", t.chars().take(4).collect::<String>()))
}

#[test]
fn family_move_replay() {
    steps("move", &["aregoland_family_groups"], |r, st| {
        assert_eq!(st["op"], json!("migrate"));
        let inn = &st["in"];
        let mut q = json!({ "q": "plan", "legacy": LEGACY.with(|l| l.borrow().clone()), "me": inn["me"], "ownName": "Ich", "chats": inn["chats"] });
        let mut plan = Value::Null;
        for _ in 0..3 {
            plan = thrown(ask(r, "familyMove", q.clone())).unwrap();
            let Some(need) = plan.get("need").cloned() else { break };
            if let Some(ids) = need.get("mayJoin").and_then(Value::as_array) {
                q["mayJoin"] = json!(ids.iter().filter(|i| inn["mayJoin"].as_array().unwrap().contains(i)).collect::<Vec<_>>());
                q["names"] = json!(need["names"].as_array().unwrap().iter().map(|i| json!([i, name_of(i)])).collect::<Vec<_>>());
            }
            if let Some(names) = need.get("family").and_then(Value::as_array) {
                q["family"] = json!(names.iter().map(|n| json!([n, format!("Familie von {}", n.as_str().unwrap_or("null"))])).collect::<Vec<_>>());
            }
        }
        if plan.get("skip").is_some() {
            return (json!("false"), 0);
        }
        let mut changed = false;
        let mut tells = 0;
        for step in plan["steps"].as_array().unwrap() {
            if let Some(meta) = step.get("meta").and_then(Value::as_str) {
                let a = act(r, "groups", json!({ "op": "saveMeta", "meta": meta, "keys": ["id", "name", "createdAt"] })).unwrap();
                tells += (a["done"] == json!(true)) as usize;
                changed = true;
            }
            if let Some(members) = step.get("members").and_then(Value::as_str) {
                let mut a = json!({ "op": "saveMembers", "id": step["id"], "members": members, "me": inn["me"] });
                let mut w = act(r, "groups", a.clone()).unwrap();
                if w.get("need").is_some() {
                    a["may"] = json!(true);
                    a["name"] = json!("");
                    w = act(r, "groups", a).unwrap();
                }
                tells += (w["done"] == json!(true)) as usize;
                changed = true;
            }
            if step.get("chat").is_some() {
                changed = true;
            }
        }
        for m in ask(r, "familyMove", json!({ "q": "marks" })).unwrap().as_array().unwrap() {
            let a = act(r, "groups", json!({ "op": "saveMeta", "meta": m["text"], "keys": m["keys"] })).unwrap();
            tells += (a["done"] == json!(true)) as usize;
            changed = true;
        }
        if plan["deferred"].is_null() {
            act(r, "familyMove", json!({ "op": "done" })).unwrap();
        }
        (json!(changed.to_string()), tells)
    }, "aregoland-group-members-changed");
}
