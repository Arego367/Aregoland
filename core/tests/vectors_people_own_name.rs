//! The own-name gate (cover 4458, piece 4458f) against the web app's vectors
//! (people-own-name.json; writer `scripts/native-shared/vectors/people-own-name.ts`,
//! written before the web ran it on the core): every call through card 4's
//! part `ownName` as `own-name-gate.ts` asks it. Who may see my personal
//! data is answered as card 4's stores in the writer say (`facts`: my page
//! devices, the new-contact visibility; the blocked `BLK` sees nothing; no
//! further identity); the wire copy is built from the core's plan here the
//! way the adapter builds it, and compared with what the web sent.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

struct Ctx<'a> {
    r: &'a Rig,
    own: Vec<String>,
    personal_new: bool,
}

impl Ctx<'_> {
    fn carry(&self, ids: &Value) -> bool {
        ids.as_array().unwrap().iter().all(|id| {
            let id = id.as_str().unwrap_or("");
            id.is_empty() || self.own.iter().any(|o| o == id) || (id != "BLK" && self.personal_new)
        })
    }
    fn ask(&self, q: Value) -> Value {
        let mut q = q;
        let mut answers = json!({});
        loop {
            q["answers"] = json!(answers.to_string());
            let out = self.r.ask("ownName", q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"));
            match out.get("need").and_then(Value::as_str) {
                Some("further") => answers["further"] = json!(false),
                Some("carry") => answers["carry"] = json!(self.carry(&out["ids"])),
                Some("personalNew") => answers["personalNew"] = json!(self.personal_new),
                _ => return out,
            }
        }
    }
    fn rows_plan(&self, people: &Value, speaker: Value, sets: Value, fields: Value) -> Value {
        let facts = json!({ "people": people, "speaker": speaker, "own": self.own, "sets": sets, "fields": fields });
        self.ask(json!({ "q": "rows", "facts": facts.to_string() }))
    }
}

fn row(v: &Value, id: &str, name: &str) -> Value {
    json!([v.get(id).and_then(Value::as_str).unwrap_or(""), truthy(v.get(name))])
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        _ => true,
    }
}

fn rows_of(list: Option<&Value>, id: &str, name: &str) -> Value {
    list.and_then(Value::as_array).map_or(Value::Null, |a| json!(a.iter().map(|x| row(x, id, name)).collect::<Vec<_>>()))
}

/// The rows at the planned positions with `field` blanked.
fn blank_at(list: &Value, hit: &Value, field: &str) -> Value {
    let (Some(a), Some(h)) = (list.as_array(), hit.as_array()) else { return list.clone() };
    json!(a.iter().enumerate().map(|(i, r)| if h.iter().any(|x| x == &json!(i)) { let mut r = r.clone(); r[field] = json!(""); r } else { r.clone() }).collect::<Vec<_>>())
}

fn task_facts(t: &Value) -> Value {
    json!({
        "rows": rows_of(t.get("invitedMembers"), "deviceId", "name"),
        "invitedBy": t.get("invitedBy").cloned().unwrap_or(Value::Null),
        "marks": t.get("cancelMarks").and_then(Value::as_object).map_or(Value::Null, |m| json!(m.iter().map(|(k, v)| json!([k, v.get("by").and_then(Value::as_str).unwrap_or(""), truthy(v.get("name"))])).collect::<Vec<_>>())),
    })
}

fn blank_task(t: &Value, plan: &Value) -> Value {
    if plan["rows"].is_null() && plan["marks"].is_null() {
        return t.clone();
    }
    let mut t = t.clone();
    if !plan["rows"].is_null() {
        t["invitedMembers"] = blank_at(&t["invitedMembers"], &plan["rows"], "name");
    }
    if let Some(keys) = plan["marks"].as_array() {
        if let Some(m) = t["cancelMarks"].as_object_mut() {
            for (k, v) in m.iter_mut() {
                if keys.iter().any(|x| x == k) {
                    v["name"] = json!("");
                }
            }
        }
    }
    t
}

#[test]
fn the_own_name_gate_step_by_step() {
    let v = vectors("own-name");
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 150, "too few steps");
    let r = rig();
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("own-name step {i} {op} {}", step["args"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        if op == "raw" {
            r.raw(step["key"].as_str().unwrap(), &step["value"]);
            continue;
        }
        let f = &step["facts"];
        let c = Ctx { r: &r, own: f["own"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect(), personal_new: f["personalNew"] == json!(true) };
        let a = step["args"].as_array().unwrap();
        let none = Value::Null;
        let arg = |k: usize| a.get(k).unwrap_or(&none);
        let field_plan = |people: &Value, speaker: Value, named: bool| -> bool {
            let p = c.rows_plan(people, speaker, json!({}), json!({ "x": [Value::Null, named, false] }));
            p["gate"] == json!(true) && p["fields"]["x"] == json!(true)
        };
        let got: Value = match op {
            "ownNameMayReach" => c.ask(json!({ "q": "reach", "ids": arg(0), "speaker": arg(1) })),
            "ownNameTo" => if field_plan(arg(1), arg(2).clone(), truthy(Some(arg(0)))) { json!("") } else { arg(0).clone() },
            "withOwnNameField" => {
                let k = arg(1).as_str().unwrap();
                let mut m = arg(0).clone();
                if field_plan(arg(2), arg(3).clone(), truthy(m.get(k))) {
                    m[k] = json!("");
                }
                m
            }
            "groupAudience" => r.ask("ownName", json!({ "q": "audience", "members": arg(0), "recipients": arg(1), "audience": arg(2) })).unwrap(),
            "taskInviteWithOwnNameGated" => {
                let msg = arg(0);
                let facts = json!({ "recipients": arg(1), "speaker": msg["senderDeviceId"], "own": c.own, "task": task_facts(&msg["task"]), "members": rows_of(msg.get("members"), "deviceId", "name") });
                let p = c.ask(json!({ "q": "task", "facts": facts.to_string() }));
                if p["gate"] != json!(true) {
                    msg.clone()
                } else {
                    let mut m = msg.clone();
                    m["senderName"] = json!("");
                    m["task"] = blank_task(&msg["task"], &p["task"]);
                    m["members"] = blank_at(&msg["members"], &p["members"], "name");
                    m
                }
            }
            "taskListInviteWithOwnNameGated" => {
                let msg = arg(0);
                let list = &msg["list"];
                let items = list.get("items").and_then(Value::as_array).map_or(Value::Null, |a| json!(a.iter().map(task_facts).collect::<Vec<_>>()));
                let facts = json!({ "recipients": arg(1), "speaker": msg["senderDeviceId"], "own": c.own, "invitedMembers": rows_of(list.get("invitedMembers"), "deviceId", "name"), "invitedBy": list.get("invitedBy").cloned().unwrap_or(Value::Null), "items": items });
                let p = c.ask(json!({ "q": "taskList", "facts": facts.to_string() }));
                if p["gate"] != json!(true) {
                    msg.clone()
                } else {
                    let mut m = msg.clone();
                    m["senderName"] = json!("");
                    if list.get("invitedMembers").is_some() {
                        m["list"]["invitedMembers"] = blank_at(&list["invitedMembers"], &p["members"], "name");
                    }
                    if let Some(items) = list.get("items").and_then(Value::as_array) {
                        m["list"]["items"] = json!(items.iter().zip(p["items"].as_array().unwrap()).map(|(t, pl)| blank_task(t, pl)).collect::<Vec<_>>());
                    }
                    m
                }
            }
            "pinboardEntryWithOwnNameGated" => {
                let e = arg(0);
                let p = c.rows_plan(arg(1), Value::Null, json!({}), json!({ "a": [e["authorDeviceId"], truthy(e.get("authorName")), true] }));
                let mut e = e.clone();
                if p["gate"] == json!(true) && p["fields"]["a"] == json!(true) {
                    e["authorName"] = json!("");
                }
                e
            }
            "pollWithOwnNameGated" | "bringListWithOwnNameGated" => {
                let (list, id, name) = if op.starts_with("poll") { ("votes", "voterDeviceId", "voterName") } else { ("items", "claimedByDeviceId", "claimedByName") };
                let x = arg(0);
                let p = c.rows_plan(arg(1), Value::Null, json!({ list: rows_of(x.get(list), id, name) }), json!({}));
                let mut x = x.clone();
                if p["gate"] == json!(true) && !p["sets"][list].is_null() {
                    x[list] = blank_at(&x[list], &p["sets"][list], name);
                }
                x
            }
            "foodOfferWithOwnNameGated" => {
                let o = arg(0);
                let p = c.rows_plan(arg(1), Value::Null, json!({ "eaters": rows_of(o.get("eaters"), "deviceId", "name") }), json!({ "cook": row(o, "cookDeviceId", "cookName"), "author": row(o, "createdBy", "createdByName") }));
                let mut o = o.clone();
                if p["gate"] == json!(true) {
                    if !p["sets"]["eaters"].is_null() { o["eaters"] = blank_at(&o["eaters"], &p["sets"]["eaters"], "name"); }
                    if p["fields"]["cook"] == json!(true) { o["cookName"] = json!(""); }
                    if p["fields"]["author"] == json!(true) { o["createdByName"] = json!(""); }
                }
                o
            }
            "costItemWithOwnNameGated" => {
                let it = arg(0);
                let mut it2 = it.clone();
                if it.get("payerDeviceId").is_some() {
                    let p = c.rows_plan(arg(1), Value::Null, json!({ "participants": rows_of(it.get("participants"), "deviceId", "name") }), json!({ "payer": row(it, "payerDeviceId", "payerName") }));
                    if p["gate"] == json!(true) {
                        if !p["sets"]["participants"].is_null() { it2["participants"] = blank_at(&it["participants"], &p["sets"]["participants"], "name"); }
                        if p["fields"]["payer"] == json!(true) { it2["payerName"] = json!(""); }
                    }
                } else {
                    let p = c.rows_plan(arg(1), Value::Null, json!({}), json!({ "from": row(it, "fromDeviceId", "fromName"), "to": row(it, "toDeviceId", "toName") }));
                    if p["gate"] == json!(true) {
                        if p["fields"]["from"] == json!(true) { it2["fromName"] = json!(""); }
                        if p["fields"]["to"] == json!(true) { it2["toName"] = json!(""); }
                    }
                }
                it2
            }
            "shoppingPayloadWithOwnNameGated" => {
                let x = arg(0);
                let mut sets = json!({ "members": rows_of(x.get("members"), "deviceId", "name") });
                for (k, it) in x["items"].as_array().unwrap().iter().enumerate() {
                    sets[format!("item{k}")] = rows_of(it.get("boughtBy"), "deviceId", "name");
                }
                let p = c.rows_plan(arg(1), Value::Null, sets, json!({}));
                let mut x2 = x.clone();
                if p["gate"] == json!(true) {
                    if !p["sets"]["members"].is_null() { x2["members"] = blank_at(&x["members"], &p["sets"]["members"], "name"); }
                    for (k, it) in x["items"].as_array().unwrap().iter().enumerate() {
                        let hit = &p["sets"][format!("item{k}")];
                        if !hit.is_null() { x2["items"][k]["boughtBy"] = blank_at(&it["boughtBy"], hit, "name"); }
                    }
                }
                x2
            }
            "momentWithOwnNameGated" => {
                let m = arg(0);
                let sets = json!({ "hearts": rows_of(m.get("hearts"), "deviceId", "name"), "comments": rows_of(m.get("comments"), "authorDeviceId", "authorName"), "recipients": rows_of(m.get("recipients"), "deviceId", "name") });
                let p = c.rows_plan(arg(1), arg(2).clone(), sets, json!({ "author": row(m, "authorDeviceId", "authorName") }));
                let mut m2 = m.clone();
                if p["gate"] == json!(true) {
                    if p["fields"]["author"] == json!(true) { m2["authorName"] = json!(""); }
                    for (k, name) in [("hearts", "name"), ("comments", "authorName"), ("recipients", "name")] {
                        if !p["sets"][k].is_null() { m2[k] = blank_at(&m[k], &p["sets"][k], name); }
                    }
                }
                m2
            }
            "momentCommentWithOwnNameGated" => {
                let m = arg(0);
                let mut m2 = m.clone();
                if field_plan(arg(1), m["comment"]["authorDeviceId"].clone(), truthy(m["comment"].get("authorName"))) { m2["comment"]["authorName"] = json!(""); }
                m2
            }
            "momentRevokeWithOwnNameGated" => {
                let m = arg(0);
                let mut m2 = m.clone();
                if field_plan(arg(1), arg(2).clone(), truthy(m.get("removedBy").and_then(|r| r.get("name")))) { m2["removedBy"]["name"] = json!(""); }
                m2
            }
            "ownNameToNewContacts" => if c.ask(json!({ "q": "newContacts", "named": truthy(Some(arg(0))), "speaker": arg(1) })) == json!(true) { arg(0).clone() } else { json!("") },
            "ownNameToHaus" => {
                let ids: Vec<Value> = arg(1).as_array().map_or(Vec::new(), |a| a.iter().map(|m| m["deviceId"].clone()).collect());
                if field_plan(&json!(ids), arg(2).clone(), truthy(Some(arg(0)))) { json!("") } else { arg(0).clone() }
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(got, step["ret"], "{at}");
    }
}
