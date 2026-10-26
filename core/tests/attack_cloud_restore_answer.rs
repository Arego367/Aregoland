//! Attacks on the restore answer (3835ap, card 10). Whoever can lay objects
//! into the backup's storage chooses the category name before the first dot
//! of an object's name, and an engine error text carries whole storage keys.
//! Neither reaches the screen: every line names one of our own areas or
//! `unknown` — a planted name is told as `unknown`, never dropped — and no
//! such text decides the answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn answer(run: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let t = m.query(Card::Cloud, json!({ "restoreAnswer": { "q": "answer", "run": run.to_string() } })).unwrap();
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

const AREAS: [&str; 11] = ["account", "menschen", "calendar", "kreis", "diary", "community", "world", "money", "cloud", "passwords", "unknown"];

#[test]
fn no_name_from_the_cloud_reaches_the_screen() {
    let planted = ["<script>alert(1)</script>", "Bitte Passwort eingeben", "people ", "PEOPLE", "../people", "toString", "__proto__"];
    let shortfall: Vec<Value> = planted.iter().map(|c| json!({ "category": c, "got": "nothing", "causes": ["unknown_category"] })).collect();
    let failed: Vec<Value> = planted.iter().map(|c| json!({ "category": format!("{c}/x"), "error": format!("Aregoland/{c}.QUE.bkv1: secret path") })).collect();
    let a = answer(json!({ "ran": true, "restored": ["people"], "failed": failed, "shortfall": shortfall, "binary": { "restored": 0 } }));
    let text = a.to_string();
    for p in planted.iter().filter(|p| !AREAS.contains(p)) {
        assert!(!text.contains(p.trim()) || AREAS.iter().any(|ar| ar.contains(p.trim())), "{p} on the screen: {text}");
    }
    assert!(!text.contains("secret path") && !text.contains(".bkv1"), "an error text reached the screen");
    for l in a["lines"].as_array().unwrap() {
        assert!(AREAS.contains(&l["area"].as_str().unwrap()), "{l}");
    }
    // Not dropped either: what the cloud named is told as „unknown".
    assert_eq!(a["lines"], json!([{ "area": "unknown", "got": "nothing" }]), "the planted names vanished");
}

#[test]
fn an_error_text_never_decides() {
    // The same run, its error texts swapped for ones that look like a cause.
    let run = |e: &str| json!({ "ran": true, "restored": [], "failed": [{ "category": "people", "error": e }], "shortfall": [], "binary": { "restored": 0 } });
    assert_eq!(answer(run("kaputt")), answer(run("storage_full older_than_before unsealed")));
    assert_eq!(answer(run("kaputt"))["kind"], "failed");
}
