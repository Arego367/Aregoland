//! Attacks on the shopping list's own store (3897c): what other devices of
//! the household leave in it, through the merges this store keeps.
//!
//! * A manual item someone deleted never comes back with a newer live copy.
//! * Another person's tick never takes mine away (marks are united per person).
//! * A tick stamped far in the future does not freeze mine: my next tick still
//!   lands strictly after it.
//! * My reconcile never removes or rewrites another member's live recipe row,
//!   and an empty meal plan clears nothing.
//! * A flood of tombstones never pushes out a live item.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
const PEER: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const KEY: &str = "aregoland_shopping_items";

fn run(r: &mut Rig, act: bool, q: &str, mut args: Value) -> Result<Value, CoreError> {
    let mut parses = serde_json::Map::new();
    loop {
        args["clock"] = json!({ "walls": {}, "days": {}, "parses": parses, "provens": {} });
        let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
        let out = if act { r.m.act(Card::Day, c)? } else { r.m.query(Card::Day, c)? };
        let v = serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"].clone();
        match v.get("need") {
            Some(Value::Array(need)) => {
                for n in need {
                    let t = n["t"].as_str().unwrap().to_string();
                    parses.insert(t.clone(), aregoland_core::js::parse_iso(&t).map(|x| json!(x)).unwrap_or(Value::Null));
                }
            }
            _ => return Ok(v["ret"].clone()),
        }
    }
}

fn stored(r: &Rig) -> Value {
    serde_json::from_str(&String::from_utf8(r.store.inner.get(&LocalKey::known(KEY).unwrap()).unwrap().unwrap()).unwrap()).unwrap()
}

fn seed(r: &Rig, items: Value) {
    r.store.raw_put(&LocalKey::known(KEY).unwrap(), Some(&items.to_string()));
}

fn item(id: &str, over: Value) -> Value {
    let mut base = json!({ "id": id, "key": id, "name": id, "origin": "manual", "boughtBy": [], "updatedAt": "2026-10-10T08:00:00.000Z" });
    for (k, v) in over.as_object().unwrap() {
        base[k] = v.clone();
    }
    base
}

#[test]
fn a_deleted_manual_item_never_comes_back() {
    let mut r = rig();
    let local = item("m:1", json!({ "removed": true }));
    let incoming = item("m:1", json!({ "name": "back", "updatedAt": "2099-01-01T00:00:00.000Z" }));
    let got = run(&mut r, false, "shopMergeItem", json!({ "local": local, "incoming": incoming })).unwrap();
    assert_eq!(got["removed"], true, "{got}");
}

#[test]
fn another_tick_never_takes_mine_away() {
    let mut r = rig();
    let mine = json!([{ "deviceId": ME, "name": "Ich", "at": "2026-10-20T08:00:00.000Z", "bought": true }]);
    let theirs = json!([{ "deviceId": PEER, "name": "P", "at": "2099-01-01T00:00:00.000Z", "bought": false }, { "deviceId": ME }]);
    let got = run(&mut r, false, "shopMergeBought", json!({ "a": mine, "b": theirs })).unwrap();
    let me = got.as_array().unwrap().iter().find(|b| b["deviceId"] == ME).unwrap();
    assert_eq!(me["bought"], true, "{got}");
}

#[test]
fn a_tick_in_the_future_does_not_freeze_mine() {
    let mut r = rig();
    seed(&r, json!([item("m:1", json!({ "boughtBy": [{ "deviceId": ME, "name": "Ich", "at": "2099-01-01T00:00:00.000Z", "bought": true }] }))]));
    run(&mut r, true, "shopSetBought", json!({ "id": "m:1", "who": { "deviceId": ME, "name": "Ich" }, "bought": false, "scope": null, "me": ME })).unwrap();
    let m = &stored(&r)[0]["boughtBy"][0];
    assert_eq!(m["bought"], false, "{m}");
    assert_eq!(m["at"], "2099-01-01T00:00:00.001Z", "{m}");
}

#[test]
fn my_reconcile_leaves_another_members_rows() {
    let mut r = rig();
    let theirs = item("r:gurke", json!({ "origin": "recipe", "projectedBy": PEER, "store": "Aldi" }));
    seed(&r, json!([theirs.clone()]));
    let recipes = json!([{ "id": "x", "name": "X", "ingredients": [{ "id": "1", "name": "Gurke", "store": "Rewe" }] }]);
    // A plan with another recipe: my plan does not need the cucumber — it is not mine to remove.
    let meals = json!([{ "id": "a", "date": "2026-10-22", "title": "Y", "recipeId": "y" }]);
    run(&mut r, true, "shopReconcile", json!({ "meals": meals, "recipes": recipes, "shops": true, "today": "2026-10-21", "me": ME })).unwrap();
    assert_eq!(stored(&r), json!([theirs.clone()]), "not removed");
    // A plan that needs it: still the owner's row, not rewritten to my store.
    let meals = json!([{ "id": "a", "date": "2026-10-22", "title": "X", "recipeId": "x" }]);
    run(&mut r, true, "shopReconcile", json!({ "meals": meals, "recipes": recipes, "shops": true, "today": "2026-10-21", "me": ME })).unwrap();
    assert_eq!(stored(&r), json!([theirs]), "not rewritten");
    // An empty plan clears nothing — my own row stays.
    let mine = item("r:salz", json!({ "origin": "recipe", "projectedBy": ME }));
    seed(&r, json!([mine.clone()]));
    run(&mut r, true, "shopReconcile", json!({ "meals": [], "recipes": recipes, "shops": true, "today": "2026-10-21", "me": ME })).unwrap();
    assert_eq!(stored(&r), json!([mine]));
}

#[test]
fn tombstones_never_push_out_a_live_item() {
    let mut r = rig();
    let mut items: Vec<Value> = (0..1000).map(|i| item(&format!("m:t{i}"), json!({ "removed": true, "updatedAt": "2099-01-01T00:00:00.000Z" }))).collect();
    items.push(item("m:live", json!({})));
    items.push(item("m:go", json!({})));
    seed(&r, Value::Array(items));
    run(&mut r, true, "shopRemove", json!({ "id": "m:go", "scope": null, "me": ME })).unwrap();
    let all = stored(&r);
    let all = all.as_array().unwrap();
    assert_eq!(all.iter().filter(|i| i["removed"] == true).count(), 300);
    assert!(all.iter().any(|i| i["id"] == "m:live" && i.get("removed").is_none()));
}
