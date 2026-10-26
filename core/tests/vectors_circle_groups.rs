//! Card 11's circle groups, against the web app's vectors
//! (circle-group-members/-meta/-sync.json, 3893a; writer
//! `scripts/native-shared/vectors/circle-groups.ts`, written before the web
//! ran them on the core): every step replays through the JSON face the way the
//! adapter (`menschen-group-members.ts`) calls it — with the `{need}` rounds
//! answered from what the web gathered (`in`) — gives the same answers and
//! stores the same bytes. Each write that tells (the change event) is checked
//! against the events the web fired.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Value};

fn doc(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-group-{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap_or(Value::String(t.clone())),
        other => other.clone(),
    }
}

/// The change events a step fired.
fn told(st: &Value) -> usize {
    st["events"].as_array().unwrap().iter().filter(|e| e.as_str().unwrap().starts_with("aregoland-group-members-changed")).count()
}

struct G<'a> {
    r: &'a mut Rig,
    st: &'a Value,
    /// Change events the adapter would fire for this step.
    tells: usize,
}

impl G<'_> {
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.r.m.query(Card::Circle, json!({ "groups": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.r.m.act(Card::Circle, json!({ "groups": a }))
    }
    fn inn(&self, k: &str) -> Value {
        self.st["in"][k].clone()
    }
    /// `memberListMayCarryMyName(ids)` from the ids the web found may not see it.
    fn may(&self, ids: &[Value]) -> bool {
        let not = self.st["in"]["notMay"].as_array().unwrap();
        ids.iter().all(|id| match id {
            Value::String(s) => s.is_empty() || !not.iter().any(|n| n == &json!(s)),
            _ => true, // `!id` — a missing id never stops the name
        })
    }
    /// A gated member write with its name round; `Err` = what JavaScript threw.
    fn write(&mut self, mut a: Value) -> Result<Value, Value> {
        a["moved"] = self.inn("moved");
        a["removed"] = self.inn("removed");
        a["me"] = self.inn("me");
        let mut out = thrown(self.act(a.clone()))?;
        if let Some(need) = out.get("need").and_then(Value::as_str) {
            let ids: Vec<Value> = serde_json::from_str(need).unwrap();
            if ids.iter().any(|v| !v.is_string() && !v.is_null()) {
                // The web's profile check throws on an id that is no text.
                return Err(json!({ "throws": "Error" }));
            }
            a["may"] = json!(self.may(&ids));
            a["name"] = self.inn("name");
            out = thrown(self.act(a))?;
            assert!(out.get("need").is_none(), "one round answers the name rule");
        }
        if out["done"] == json!(true) {
            self.tells += 1;
        }
        Ok(out)
    }
}

fn steps(file: &str, mut each: impl FnMut(&mut G) -> Value) {
    let d = doc(file);
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after(file, &name, i, st);
                continue;
            }
            let mut g = G { r: &mut r, st, tells: 0 };
            let got = each(&mut g);
            let tells = g.tells;
            assert_eq!(parsed(&got), parsed(&st["ret"]), "{file} {name} step {i} ({}): answer", st["op"]);
            assert_eq!(tells, told(st), "{file} {name} step {i} ({}): change events", st["op"]);
            r.check_after(file, &name, i, st);
        }
    }
}

fn text_or_throw(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(Value::String(t)) => Value::String(t),
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

/// The ops every file shares.
fn common_op(g: &mut G) -> Option<Value> {
    let st = g.st;
    let id = st["id"].clone();
    Some(match st["op"].as_str().unwrap() {
        "load" => text_or_throw(thrown(g.ask(json!({ "q": "members", "id": id })))),
        "meta" => text_or_throw(thrown(g.ask(json!({ "q": "meta", "id": id })))),
        "ids" => text_or_throw(thrown(g.ask(json!({ "q": "ids" })))),
        "save" => match g.write(json!({ "op": "saveMembers", "id": id, "members": st["members"] })) {
            Ok(_) => Value::Null,
            Err(t) => t,
        },
        "add" => {
            let (text, keys) = caller(st["member"].as_str().unwrap(), st);
            match g.write(json!({ "op": "addMember", "id": id, "member": text, "keys": keys })) {
                Ok(a) => a["list"].clone(),
                Err(t) => t,
            }
        }
        "remove" => match g.write(json!({ "op": "removeMember", "id": id, "device": st["device"] })) {
            Ok(a) => a["list"].clone(),
            Err(t) => t,
        },
        "deleteMembers" => match thrown(g.act(json!({ "op": "deleteMembers", "id": id }))) {
            Ok(a) => {
                g.tells += (a["done"] == json!(true)) as usize;
                Value::Null
            }
            Err(t) => t,
        },
        "saveMeta" => {
            let (text, keys) = caller(st["meta"].as_str().unwrap(), st);
            match thrown(g.act(json!({ "op": "saveMeta", "meta": text, "keys": keys, "moved": g.inn("moved"), "removed": g.inn("removed") }))) {
                Ok(a) => {
                    g.tells += (a["done"] == json!(true)) as usize;
                    Value::Null
                }
                Err(t) => t,
            }
        }
        "ended" => match thrown(g.act(json!({ "op": "ended", "id": id, "ended": st["ended"], "moved": g.inn("moved"), "removed": g.inn("removed") }))) {
            Ok(a) => {
                g.tells += (a["done"] == json!(true)) as usize;
                Value::String(a["changed"].to_string())
            }
            Err(t) => t,
        },
        "deleteMeta" | "deleteLocal" => match thrown(g.act(json!({ "op": "deleteMeta", "id": id }))) {
            Ok(a) => {
                g.tells += (a["done"] == json!(true)) as usize;
                Value::Null
            }
            Err(t) => t,
        },
        "any" => text_or_throw(thrown(g.ask(json!({ "q": "any", "device": st["device"] })))),
        "rosterName" => text_or_throw(thrown(g.ask(json!({ "q": "rosterName", "device": st["device"] }))).map(|v| if v.is_null() { v } else { Value::String(v.to_string()) })),
        "vouched" => {
            let first = thrown(g.ask(json!({ "q": "vouched", "device": st["device"] })));
            let need = match first {
                Ok(Value::Object(o)) => o["need"].as_array().unwrap().clone(),
                other => return Some(text_or_throw(other)),
            };
            let has = |k: &str, v: &Value| st[k].as_array().is_some_and(|a| a.contains(v));
            let roster = g.inn("roster");
            let mine: Vec<Value> = need.iter().filter(|v| has("mine", v) || roster.as_array().is_some_and(|a| a.contains(v))).cloned().collect();
            let known: Vec<Value> = need.iter().filter(|v| has("known", v)).cloned().collect();
            text_or_throw(thrown(g.ask(json!({ "q": "vouched", "device": st["device"], "mine": mine, "known": known }))))
        }
        "traffic" => text_or_throw(thrown(g.ask(json!({ "q": "traffic", "text": st["text"] })))),
        "handedOver" => text_or_throw(thrown(g.ask(json!({ "q": "handedOver", "id": id })))),
        "chained" => text_or_throw(thrown(g.ask(json!({ "q": "chained", "id": id })))),
        "upsert" | "heal" => match mirror(g) {
            Ok(()) => Value::Null,
            Err(t) => t,
        },
        "create" => create(g),
        "state" => {
            // `snapshotPots()`: a pot that cannot read counts as empty; an entry
            // without an id is left out, a second one with the same id takes the
            // first one's place.
            let list = g.ask(json!({ "q": "state" })).unwrap_or(json!([]));
            let mut out: Vec<(Value, Value)> = Vec::new();
            for t in list.as_array().unwrap() {
                let id = serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["id"].clone();
                let truthy = match &id { Value::Null => false, Value::String(s) => !s.is_empty(), Value::Bool(b) => *b, Value::Number(n) => n.as_f64() != Some(0.0), _ => true };
                if !truthy {
                    continue;
                }
                match out.iter_mut().find(|(k, _)| k == &id) {
                    Some(slot) => slot.1 = t.clone(),
                    None => out.push((id, t.clone())),
                }
            }
            Value::String(json!(out.into_iter().map(|(_, t)| t).collect::<Vec<_>>()).to_string())
        }
        "apply" => {
            let mut a = json!({ "op": "apply", "group": st["group"], "moved": g.inn("moved"), "mayJoin": g.inn("mayJoin") });
            let mut out = thrown(g.act(a.clone()));
            if matches!(&out, Ok(v) if v["need"] == json!("readmit")) {
                a["readmitted"] = json!(true);
                out = thrown(g.act(a));
            }
            match out {
                Ok(v) => {
                    g.tells += (v["ok"] == json!(true)) as usize;
                    Value::String(v["ok"].to_string())
                }
                Err(t) => t,
            }
        }
        "removeRemote" => {
            if let Ok(a) = thrown(g.act(json!({ "op": "remove", "id": id }))) {
                g.tells += (a["had"] == json!(true)) as usize;
            }
            Value::Null
        }
        _ => return None,
    })
}

/// `upsertGroupMirror` / `healGroupMirror` as the adapter runs them.
fn mirror(g: &mut G) -> Result<(), Value> {
    let st = g.st;
    let upsert = st["op"] == json!("upsert");
    let mut q = json!({
        "q": "mirror", "members": st["members"], "verdict": st["verdict"],
        "me": g.inn("me"), "myName": g.inn("name"), "judged": upsert,
    });
    let mut out = thrown(g.ask(q.clone()))?;
    if let Some(need) = out.get("need").cloned() {
        if let Some(ids) = need["senders"].as_array() {
            let senders: Vec<Value> = ids.iter().filter(|v| st["senders"].as_array().is_none_or(|a| a.contains(v))).cloned().collect();
            q["senders"] = json!(senders);
        }
        if let Some(ids) = need["may"].as_array() {
            q["may"] = json!(g.may(ids));
        }
        out = thrown(g.ask(q))?;
    }
    let list = out["list"].as_array().unwrap().clone();
    let id = st["id"].clone();
    if upsert {
        for e in &list {
            g.write(json!({ "op": "addMember", "id": id, "member": e["text"], "keys": e["keys"] }))?;
        }
    } else if g.ask(json!({ "q": "chained", "id": id })).unwrap() != json!(true) {
        let texts: Vec<String> = list.iter().map(|e| e["text"].as_str().unwrap().to_string()).collect();
        g.write(json!({ "op": "saveMembers", "id": id, "members": format!("[{}]", texts.join(",")) }))?;
    }
    let a = thrown(g.act(json!({ "op": "remember", "id": id, "verdict": st["verdict"], "moved": g.inn("moved"), "removed": g.inn("removed") })))?;
    g.tells += (a["done"] == json!(true)) as usize;
    Ok(())
}

/// `createGroup` as the adapter runs it: the id and its moment are the web's.
fn create(g: &mut G) -> Value {
    let st = g.st;
    let made: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
    let mut meta = json!({ "id": made["id"], "name": st["name"] });
    let mut keys = vec!["id", "name", "avatar", "createdAt"];
    if let Some(a) = st.get("avatar").filter(|a| !a.is_null()) {
        meta["avatar"] = a.clone();
    }
    meta["createdAt"] = made["createdAt"].clone();
    keys.dedup();
    let a = g.act(json!({ "op": "saveMeta", "meta": meta.to_string(), "keys": keys, "moved": g.inn("moved"), "removed": g.inn("removed") })).unwrap();
    g.tells += (a["done"] == json!(true)) as usize;
    let undef = |k: &str, i: Option<usize>| -> Vec<String> {
        let v = match i { None => st[k].clone(), Some(i) => st[k][i].clone() };
        v.as_array().map(|a| a.iter().map(s).collect()).unwrap_or_default()
    };
    let with_keys = |text: &str, back: Vec<String>| -> Value {
        let v: Value = serde_json::from_str(text).unwrap();
        let mut keys: Vec<String> = Vec::new();
        // `Object.keys` of `{...JSON.parse(text), k: undefined}`: the parsed
        // members in their order, then the ones set to `undefined`.
        for (k, _) in aregoland_core::jsv::jv::Jv::parse(text).unwrap().spread().iter() {
            keys.push(k.to_string());
        }
        for k in back {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
        let _ = v;
        json!({ "text": text, "keys": keys })
    };
    let owner = with_keys(st["owner"].as_str().unwrap(), undef("ownerUndef", None));
    let members: Vec<Value> = st["members"].as_array().unwrap().iter().enumerate()
        .map(|(i, t)| with_keys(t.as_str().unwrap(), if st["membersUndef"].is_array() { undef("membersUndef", Some(i)) } else { Vec::new() }))
        .collect();
    let list = g.ask(json!({ "q": "founding", "owner": owner["text"], "ownerKeys": owner["keys"], "members": members })).unwrap();
    g.write(json!({ "op": "saveMembers", "id": made["id"], "members": list })).unwrap();
    g.ask(json!({ "q": "meta", "id": made["id"] })).unwrap()
}

#[test]
fn group_members_replay() {
    steps("members", |g| common_op(g).unwrap_or_else(|| panic!("no op {}", g.st["op"])));
}

#[test]
fn group_meta_replay() {
    steps("meta", |g| common_op(g).unwrap_or_else(|| panic!("no op {}", g.st["op"])));
}

#[test]
fn group_sync_replay() {
    steps("sync", |g| common_op(g).unwrap_or_else(|| panic!("no op {}", g.st["op"])));
}
