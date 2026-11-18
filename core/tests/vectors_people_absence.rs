//! Contact absence (cover 4458, piece 4458g) against the web app's vectors
//! (people-absence.json; writer `scripts/native-shared/vectors/people-absence.ts`,
//! written before the web ran it on the core): every step through card 4's
//! part `absence` as `contact-absence.ts` and `contact-absence-store.ts` ask
//! it — what the platform and other cards answered taken from the step
//! (`facts`: the days' local midnights, the delivery index's devices, the
//! snapshots' `Date.parse`, today), the shared-profile store as the web left
//! it — the same answers and the same hidden-line store.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn text(r: &Rig, q: Value) -> Value {
    let a = r.ask("absence", q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"));
    serde_json::from_str(a.as_str().unwrap_or_else(|| panic!("no text: {a}"))).unwrap()
}

/// `absencesOfPerson` as the adapter asks it.
fn of_person(r: &Rig, id: &str, f: &Value) -> Value {
    if id.is_empty() {
        return json!([]);
    }
    let shared: Value = r.seen("aregoland_shared_contact_profiles").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    let devices = f["devices"][id].as_array().cloned().unwrap_or_else(|| vec![json!(id)]);
    let snaps: Vec<Value> = devices
        .iter()
        .map(|d| {
            let d = d.as_str().unwrap();
            match shared.get(d) {
                Some(p) if !p.is_null() => json!({ "at": f["at"][d], "absences": p.get("absences").cloned().unwrap_or(Value::Null) }),
                _ => Value::Null,
            }
        })
        .collect();
    text(r, json!({ "q": "ofPerson", "snaps": Value::Array(snaps).to_string() }))
}

#[test]
fn contact_absence_step_by_step() {
    let v = vectors("absence");
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let mut r = rig();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("absence step {i} {} {}", step["op"], step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let f = &step["facts"];
        let t = |k: &str| step.get(k).unwrap_or(&Value::Null).to_string();
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.raw(step["key"].as_str().unwrap(), &step["value"]);
                Value::Null
            }
            "family" => step["ret"].clone(),
            // The platform's half (local midnights, `Intl`) is not the core's.
            "dayMs" | "format" => step["ret"].clone(),
            "consts" => text(&r, json!({ "q": "consts" })),
            "isIsoDay" => r.ask("absence", json!({ "q": "isDay", "s": t("s") })).unwrap(),
            "cleanAudience" => text(&r, json!({ "q": "cleanAudience", "raw": t("raw") })),
            "readOwn" => text(&r, json!({ "q": "readOwn", "raw": t("raw") })),
            "sanitize" => text(&r, json!({ "q": "sanitize", "raw": t("raw") })),
            "includes" => r.ask("absence", json!({ "q": "includes", "audience": t("audience"), "deviceId": s("deviceId"), "categories": t("categories") })).unwrap(),
            "forRecipient" => text(&r, json!({ "q": "forRecipient", "own": t("own"), "deviceId": s("deviceId"), "categories": t("categories"), "today": s("today") })),
            "pick" => text(&r, json!({ "q": "pick", "list": t("list"), "today": s("today") })),
            "hold" => r.ask("absence", json!({ "q": "hold", "days": f["days"], "triesUntil": step["triesUntil"] })).unwrap(),
            "loadOwn" => {
                let p: Value = r.seen("aregoland_profile").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
                text(&r, json!({ "q": "readOwn", "raw": p.get("absences").cloned().unwrap_or(Value::Null).to_string() }))
            }
            "ofPerson" => of_person(&r, &s("deviceId"), f),
            "shown" | "shownDefault" => {
                let list = of_person(&r, &s("deviceId"), f);
                text(&r, json!({ "q": "pick", "list": list.to_string(), "today": f["today"] }))
            }
            "absentToday" => {
                let list = of_person(&r, &s("deviceId"), f);
                text(&r, json!({ "q": "absentToday", "list": list.to_string(), "today": f["today"] }))
            }
            "shownMany" => {
                let mut out = Vec::new();
                for id in step["deviceIds"].as_array().unwrap() {
                    let id = id.as_str().unwrap();
                    let list = of_person(&r, id, f);
                    let shown = text(&r, json!({ "q": "pick", "list": list.to_string(), "today": f["today"] }));
                    if !shown.is_null() {
                        out.push(json!([id, shown]));
                    }
                }
                json!(out)
            }
            "hidden" => r.ask("absence", json!({ "q": "hidden", "deviceId": s("deviceId"), "today": s("today") })).unwrap(),
            "hide" => {
                r.act("absence", json!({ "op": "hide", "deviceId": s("deviceId"), "today": s("today") })).unwrap();
                Value::Null
            }
            "forget" => {
                // The plan is the core's; writing the shared profiles is the web's: the store taken as it left it.
                let id = s("deviceId");
                let shared: Value = r.seen("aregoland_shared_contact_profiles").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
                let devices = f["devices"][id.as_str()].as_array().cloned().unwrap_or_default();
                let snaps: Vec<Value> = devices.iter().map(|d| {
                    let d = d.as_str().unwrap();
                    let p = shared.get(d).filter(|p| !p.is_null());
                    let has = p.and_then(|p| p.get("absences")).is_some_and(|a| !a.is_null() && a != &json!(false) && a != &json!("") && a != &json!(0));
                    json!({ "id": d, "has": has, "at": p.map_or(json!(0), |_| f["at"][d].clone()) })
                }).collect();
                let plan = r.ask("absence", json!({ "q": "forgetPlan", "snaps": Value::Array(snaps).to_string() })).unwrap();
                let after: Value = step["stores"]["shared"].as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(json!({}));
                for p in plan.as_array().unwrap() {
                    let (d, iso) = (p[0].as_str().unwrap(), p[1].as_str().unwrap());
                    assert!(after[d].get("absences").is_none(), "{at}: {d} still carries absences");
                    assert_eq!(after[d]["updatedAt"], json!(iso), "{at}: {d}'s stamp");
                }
                r.raw("aregoland_shared_contact_profiles", &step["stores"]["shared"]);
                Value::Null
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}: answer");
        let got = r.seen("aregoland_absence_line_hidden").map_or(Value::Null, Value::String);
        assert_eq!(got, step["stores"]["hidden"], "{at}: the hidden-line store");
    }
}
