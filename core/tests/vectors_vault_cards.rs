//! The vault's customer cards, tickets and filters, against the web app's
//! vectors (vault-cards.json, 3828b; writer
//! `scripts/native-shared/vectors/vault-cards.ts`, written before the web ran
//! them on the core): card 13 replays every step through the JSON face
//! exactly as the web's adapters (`cards.ts`, `vault-filters.ts`) call it, and
//! gives the same answers, fires the same change events and stores the same
//! bytes.

mod vault_rig;

use serde_json::{json, Value};
use vault_rig::{rig, t, text_or_null, threw, vectors, Rig};

const CARDS: &str = "aregoland_vault_cards";
const FILTERS: &str = "aregoland_vault_filters";
const MENU: &str = "aregoland_vault_filter_menu";
const CARDS_EVENT: &str = "aregoland-vault-cards-changed";
const FILTERS_EVENT: &str = "aregoland-vault-filters-changed";
const MENU_EVENT: &str = "aregoland-vault-filter-menu-changed";

fn v() -> Value {
    vectors("vault-cards.json")
}

fn list(r: &Rig, part: &str) -> String {
    r.ask(part, json!({ "q": "list" })).unwrap()["text"].as_str().unwrap().to_string()
}

fn menu(r: &Rig) -> String {
    r.ask("filters", json!({ "q": "menu" })).unwrap()["text"].as_str().unwrap().to_string()
}

/// The adapter's add: is it usable (this may throw), then an id, then the write.
fn add(r: &mut Rig, at: &str, part: &str, usable: &str, op: &str, input: &Value, uuids: &[String], events: &mut Vec<&'static str>, event: &'static str) -> Value {
    match r.ask(part, json!({ "q": usable, "input": input })) {
        Err(e) => threw(&Err(e)).unwrap_or_else(|| panic!("{at}: not a TypeError")),
        Ok(Value::Bool(false)) => {
            assert!(uuids.is_empty(), "{at}: the web drew no id");
            text_or_null(&Value::Null)
        }
        Ok(_) => {
            assert_eq!(uuids.len(), 1, "{at}: one id");
            let done = r.act(part, json!({ "op": op, "input": input, "id": uuids[0] })).unwrap();
            if done["wrote"].as_bool().unwrap() {
                events.push(event);
            }
            text_or_null(&done["entry"])
        }
    }
}

fn write(r: &mut Rig, at: &str, part: &str, a: Value, events: &mut Vec<&'static str>, event: &'static str) -> Value {
    let res = r.act(part, a);
    if let Some(x) = threw(&res) {
        return x;
    }
    let done = res.unwrap_or_else(|e| panic!("{at}: {e:?}"));
    if done["wrote"].as_bool().unwrap() {
        events.push(event);
    }
    if done.get("removed").is_some() {
        done["removed"].clone()
    } else if done.get("ok").is_some() {
        done["ok"].clone()
    } else {
        text_or_null(&done["entry"])
    }
}

#[test]
fn constants_match_the_web() {
    let r = rig();
    assert_eq!(r.ask("filters", json!({ "q": "constants" })).unwrap(), v()["constants"], "BUILTIN_FILTERS");
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = v();
    let mut r = rig();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        r.reset(&[CARDS, FILTERS, MENU]);
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("{name} step {i} ({})", step["op"]);
            r.at(step["now"].as_i64().unwrap());
            let uuids: Vec<String> = step["uuids"].as_array().unwrap().iter().map(t).collect();
            let mut events: Vec<&'static str> = Vec::new();
            let id = t(&step["id"]);
            let ret: Value = match step["op"].as_str().unwrap() {
                "raw" => {
                    r.set_raw(step["key"].as_str().unwrap(), &step["value"]);
                    Value::Null
                }
                "refuse" => {
                    r.refuse(step["on"].as_bool().unwrap());
                    Value::Null
                }
                "addCard" => add(&mut r, &at, "cards", "usableCard", "addCard", &step["input"], &uuids, &mut events, CARDS_EVENT),
                "addTicket" => add(&mut r, &at, "cards", "usableTicket", "addTicket", &step["input"], &uuids, &mut events, CARDS_EVENT),
                "updateCard" => write(&mut r, &at, "cards", json!({ "op": "updateCard", "id": id, "input": step["input"] }), &mut events, CARDS_EVENT),
                "updateTicket" => write(&mut r, &at, "cards", json!({ "op": "updateTicket", "id": id, "input": step["input"] }), &mut events, CARDS_EVENT),
                "removeCard" => write(&mut r, &at, "cards", json!({ "op": "remove", "id": id }), &mut events, CARDS_EVENT),
                "getCard" => text_or_null(&r.ask("cards", json!({ "q": "get", "id": id })).unwrap()),
                "count" => r.ask("cards", json!({ "q": "count", "items": list(&r, "cards"), "today": t(&step["today"]) })).unwrap(),
                "addFilter" => add(&mut r, &at, "filters", "usable", "add", &step["input"], &uuids, &mut events, FILTERS_EVENT),
                "updateFilter" => write(&mut r, &at, "filters", json!({ "op": "update", "id": id, "input": step["input"] }), &mut events, FILTERS_EVENT),
                "removeFilter" => write(&mut r, &at, "filters", json!({ "op": "remove", "id": id }), &mut events, FILTERS_EVENT),
                "menu" => write(&mut r, &at, "filters", json!({ "op": "menu", "filter": t(&step["filter"]), "shown": step["shown"] }), &mut events, MENU_EVENT),
                other => panic!("{at}: no op {other}"),
            };
            assert_eq!(ret, step["ret"], "{at}: answer");
            assert_eq!(json!(events), step["events"], "{at}: change events");
            let after = &step["after"];
            assert_eq!(r.committed(CARDS), after["cards"], "{at}: stored cards");
            assert_eq!(r.committed(FILTERS), after["filters"], "{at}: stored filters");
            assert_eq!(r.committed(MENU), after["menu"], "{at}: stored menu");
            assert_eq!(json!(list(&r, "cards")), after["loaded"]["cards"], "{at}: cards read back");
            assert_eq!(json!(list(&r, "filters")), after["loaded"]["filters"], "{at}: filters read back");
            assert_eq!(json!(menu(&r)), after["loaded"]["menu"], "{at}: menu read back");
        }
    }
}

#[test]
fn the_read_model_holds_cards_and_filters() {
    let mut r = rig();
    r.at(1_000);
    r.act("cards", json!({ "op": "addCard", "input": "{\"name\":\"A\",\"code\":{\"value\":\"a\",\"format\":\"qr\"}}", "id": "\"x\"" })).unwrap();
    r.act("filters", json!({ "op": "add", "input": "{\"name\":\"F\",\"entryIds\":[\"x\"]}", "id": "\"f\"" })).unwrap();
    let read = r.m.read(aregoland_core::viewmodel::Card::Passwords).unwrap();
    assert_eq!(read["cards"].as_str().unwrap(), list(&r, "cards"));
    assert_eq!(read["filters"].as_str().unwrap(), list(&r, "filters"));
}

#[test]
fn shapes_codes_days_and_times() {
    let v = v();
    let r = rig();
    for s in v["items"].as_array().unwrap() {
        assert_eq!(r.ask("cards", json!({ "q": "isItem", "value": s["value"] })).unwrap(), s["ok"], "isVaultCardItem({})", s["value"]);
    }
    for c in v["codes"].as_array().unwrap() {
        let at = format!("{} as {}", c["value"], c["format"]);
        if !c["showable"].is_null() {
            let code = format!("{{\"value\":{},\"format\":{}}}", c["value"].as_str().unwrap(), t(&c["format"]));
            assert_eq!(r.ask("cards", json!({ "q": "showable", "code": code })).unwrap(), c["showable"], "isShowableCode({at})");
        }
        if !c["normal"].is_null() {
            let got = r.ask("cards", json!({ "q": "normalize", "value": c["value"], "format": t(&c["format"]) })).unwrap();
            assert_eq!(text_or_null(&got), c["normal"], "normalizeCode({at})");
        }
    }
    for f in v["formats"].as_array().unwrap() {
        assert_eq!(r.ask("cards", json!({ "q": "isFormat", "value": t(&f["format"]) })).unwrap(), f["ok"], "isVaultCodeFormat({})", f["format"]);
    }
    for d in v["dates"].as_array().unwrap() {
        assert_eq!(r.ask("cards", json!({ "q": "isDate", "value": d["value"] })).unwrap(), d["ok"], "isIsoDate({})", d["value"]);
    }
    for d in v["times"].as_array().unwrap() {
        assert_eq!(r.ask("cards", json!({ "q": "isTime", "value": d["value"] })).unwrap(), d["ok"], "isClockTime({})", d["value"]);
    }
    for f in v["filters"].as_array().unwrap() {
        assert_eq!(r.ask("filters", json!({ "q": "isFilter", "value": f["value"] })).unwrap(), f["ok"], "isVaultFilter({})", f["value"]);
    }
    for b in v["builtin"].as_array().unwrap() {
        assert_eq!(r.ask("filters", json!({ "q": "isBuiltin", "value": b["value"] })).unwrap(), b["ok"], "isBuiltinFilter({})", b["value"]);
    }
    for l in v["live"].as_array().unwrap() {
        let got = r.ask("filters", json!({ "q": "live", "entryIds": l["entryIds"].to_string(), "existing": l["existing"].to_string() })).unwrap();
        assert_eq!(got, l["count"], "liveEntryCount({l})");
    }
}

/// The list: the web leaves out what its search does not find and sorts the
/// cards by name in the app language; the core splits and orders the tickets.
#[test]
fn the_list_on_a_day() {
    let v = v();
    let r = rig();
    let items: Vec<Value> = serde_json::from_str(v["list"].as_str().unwrap()).unwrap();
    let id = |i: &Value| items[i.as_u64().unwrap() as usize]["id"].clone();
    let mut checked = 0;
    for s in v["sections"].as_array().unwrap() {
        let count = r.ask("cards", json!({ "q": "count", "items": v["list"], "today": t(&s["today"]) })).unwrap();
        assert_eq!(count, s["count"], "countVaultCards on {}", s["today"]);
        if !s["query"].as_str().unwrap().trim().is_empty() {
            continue;
        }
        let got = r.ask("cards", json!({ "q": "sections", "items": v["list"], "today": t(&s["today"]) })).unwrap();
        let ids = |k: &str| Value::Array(got[k].as_array().unwrap().iter().map(id).collect());
        assert_eq!(ids("tickets"), s["tickets"], "coming tickets on {}", s["today"]);
        assert_eq!(ids("past"), s["past"], "past tickets on {}", s["today"]);
        let mut cards: Vec<String> = ids("cards").as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
        let mut want: Vec<String> = s["cards"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
        cards.sort();
        want.sort();
        assert_eq!(cards, want, "the cards on {}", s["today"]);
        checked += 1;
    }
    assert!(checked >= 4, "the list was replayed");
    for p in v["past"].as_array().unwrap() {
        let got = r.ask("cards", json!({ "q": "isPast", "ticket": p["ticket"], "today": t(&p["today"]) })).unwrap();
        assert_eq!(got, p["past"], "isPastTicket({}, {})", p["ticket"], p["today"]);
    }
}

#[test]
fn the_menu_from_another_device_is_cleaned_before_it_is_kept() {
    let mut r = rig();
    let done = r.act("filters", json!({ "op": "menuApply", "value": "{\"hidden\":[\"codes\",\"all\",\"x\",\"codes\",7],\"more\":1}" })).unwrap();
    assert_eq!(done, json!({ "ok": true, "wrote": true }));
    assert_eq!(r.committed(MENU), json!("{\"hidden\":[\"codes\"]}"));
    let done = r.act("filters", json!({ "op": "menuApply", "value": "[\"codes\"]" })).unwrap();
    assert_eq!(done["ok"], json!(true));
    assert_eq!(r.committed(MENU), json!("{\"hidden\":[]}"));
}
