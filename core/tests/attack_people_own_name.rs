//! Attacks on the own-name gate (4458f). My name never rides past someone
//! who may not see it: one recipient refused is enough, the people a task or
//! a list names count as much as the ones it is sent to, an assigned item's
//! audience decides only among the group's members (never a stranger the
//! sender adds), and every row of mine that carries the name is blanked —
//! never another person's row. A further identity's device speaks under its
//! profile's nickname. The wire refuses what it does not know.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

/// Ask with fixed answers: `carry` true only when no id is in `refused`.
fn ask(r: &Rig, q: Value, refused: &[&str], further: bool) -> Value {
    let mut q = q;
    let mut answers = json!({});
    loop {
        q["answers"] = json!(answers.to_string());
        let out = r.ask("ownName", q.clone()).unwrap();
        match out.get("need").and_then(Value::as_str) {
            Some("further") => answers["further"] = json!(further),
            Some("carry") => answers["carry"] = json!(!out["ids"].as_array().unwrap().iter().any(|i| refused.iter().any(|x| i == x))),
            Some("personalNew") => answers["personalNew"] = json!(false),
            _ => return out,
        }
    }
}

#[test]
fn one_refused_person_anywhere_holds_the_name_back() {
    let r = rig();
    // The task's originator is refused although every recipient is fine.
    let facts = json!({ "recipients": ["A"], "speaker": "ME", "own": ["ME"], "members": [["ME", true], ["B", true]],
        "task": { "rows": [["ME", true], ["B", true], ["ME", false]], "invitedBy": "EVIL", "marks": [["ME", "ME", true], ["B", "B", true]] } });
    let p = ask(&r, json!({ "q": "task", "facts": facts.to_string() }), &["EVIL"], false);
    assert_eq!(p["gate"], json!(true));
    assert_eq!(p["task"]["rows"], json!([0, 2]), "all my rows, never B's");
    assert_eq!(p["task"]["marks"], json!(["ME"]));
    assert_eq!(p["members"], json!([0]));
    // A list item names a refused member: the whole list follows it.
    let facts = json!({ "recipients": ["A"], "speaker": "ME", "own": ["ME"], "invitedMembers": [["ME", true]], "invitedBy": null,
        "items": [{ "rows": [["EVIL", true]], "invitedBy": null, "marks": null }] });
    assert_eq!(ask(&r, json!({ "q": "taskList", "facts": facts.to_string() }), &["EVIL"], false)["gate"], json!(true));
    // A further identity's device passes; the page's name does not.
    assert_eq!(ask(&r, json!({ "q": "reach", "ids": ["EVIL"], "speaker": "PROFILE" }), &["EVIL"], true), json!(true));
    assert_eq!(ask(&r, json!({ "q": "reach", "ids": ["EVIL"], "speaker": "ME" }), &["EVIL"], false), json!(false));
}

#[test]
fn only_my_named_rows_and_never_anothers() {
    let r = rig();
    let facts = json!({ "people": ["EVIL"], "speaker": null, "own": ["ME"],
        "sets": { "votes": [["A", true], ["ME", true], ["ME", false]], "none": [["A", true]] },
        "fields": { "mine": ["ME", true, true], "theirs": ["A", true, true], "unnamed": ["ME", false, true], "any": ["A", true, false] } });
    let p = ask(&r, json!({ "q": "rows", "facts": facts.to_string() }), &["EVIL"], false);
    assert_eq!(p["sets"]["votes"], json!([1]));
    assert_eq!(p["sets"]["none"], Value::Null, "no row of mine: nothing changes");
    assert_eq!(p["fields"], json!({ "mine": true, "theirs": false, "unnamed": false, "any": true }));
    assert_eq!(ask(&r, json!({ "q": "rows", "facts": facts.to_string() }), &[], false), json!({ "gate": false }));
}

#[test]
fn an_audience_never_widens_past_the_group() {
    let r = rig();
    let aud = |m: Value, rc: Value, a: Value| r.ask("ownName", json!({ "q": "audience", "members": m, "recipients": rc, "audience": a })).unwrap();
    assert_eq!(aud(json!(["A", "B"]), json!(["A", "B", "C"]), json!(["A", "STRANGER"])), json!(["A"]));
    assert_eq!(aud(json!(["A"]), json!(["X"]), json!(["X"])), json!(["X"]), "no member in it: the recipients in it");
    assert_eq!(aud(json!(["A"]), json!(["X"]), json!(["Y"])), json!([]), "an audience of strangers decides for nobody else");
    assert_eq!(aud(json!([]), json!(["X"]), Value::Null), json!(["X"]));
    assert!(r.ask("ownName", json!({ "q": "audience", "members": "A", "recipients": [], "audience": null })).is_err());
    assert!(r.ask("ownName", json!({ "q": "rows", "facts": "{}", "answers": "{}" })).is_err(), "no people list");
    assert!(r.ask("ownName", json!({ "q": "everything" })).is_err());
    assert!(r.ask("ownName", json!({ "q": "task", "facts": json!({ "recipients": [], "own": [], "task": { "rows": [["A"]] } }).to_string(), "answers": "{}" })).is_err());
}
