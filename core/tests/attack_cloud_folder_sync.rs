//! Attacks on the folder sync's plan (4225z/A, CEO 4225af; card 10 10.61):
//! whatever the three lists say, a local copy only goes for content the Nest
//! has proved it holds, a „Nur im Nest" folder never deletes, a list from the
//! Nest never reaches outside the folder, and a conflict loses nothing.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const C: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn e(path: &str, hash: &str) -> Value {
    json!({ "path": path, "hash": hash, "size": 10, "mtime": 1 })
}

fn plan(mode: &str, local: Value, nest: Value, state: Value, proved: Value) -> Value {
    let input = json!({ "mode": mode, "local": local, "nest": nest, "state": state, "proved": proved }).to_string();
    let out = model().query(Card::Cloud, json!({ "folderSync": { "q": "plan", "input": input } })).unwrap();
    serde_json::from_str(out.as_str().unwrap()).unwrap()
}

fn paths(v: &Value, k: &str) -> Vec<String> {
    v[k].as_array().unwrap().iter().map(|x| x.as_str().map(String::from).unwrap_or_else(|| x["path"].as_str().unwrap().to_string())).collect()
}

#[test]
fn a_local_copy_goes_only_for_proved_unchanged_content() {
    // In the Nest with the same content, but not proved: it stays.
    let p = plan("nestOnly", json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([]));
    assert!(paths(&p, "dropLocal").is_empty(), "dropped without proof: {p}");
    // Proved, but the local file changed since (other content): it stays and goes up.
    let p = plan("nestOnly", json!([e("a.txt", B)]), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([A, B]));
    assert!(paths(&p, "dropLocal").is_empty(), "dropped a changed file: {p}");
    assert_eq!(paths(&p, "upload"), vec!["a.txt"]);
    // A proof of OTHER content does not count.
    let p = plan("nestOnly", json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([]), json!([B]));
    assert!(paths(&p, "dropLocal").is_empty(), "dropped on someone else's proof: {p}");
    // Under „Behalten" nothing is dropped, proof or not.
    let p = plan("keep", json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([A]));
    assert!(paths(&p, "dropLocal").is_empty(), "„Behalten“ dropped a copy: {p}");
    // The one case: same content, proved, „Nur im Nest".
    let p = plan("nestOnly", json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([A]));
    assert_eq!(paths(&p, "dropLocal"), vec!["a.txt"]);
}

#[test]
fn nest_only_never_deletes() {
    // Missing here (= „Nur im Nest"): no deletion in the Nest, no download.
    let p = plan("nestOnly", json!([]), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([A]));
    assert!(paths(&p, "deleteNest").is_empty() && paths(&p, "download").is_empty(), "{p}");
    // Missing in the Nest: no deletion here — it goes up again.
    let p = plan("nestOnly", json!([e("a.txt", A)]), json!([]), json!([e("a.txt", A)]), json!([]));
    assert!(paths(&p, "deleteLocal").is_empty(), "{p}");
    assert_eq!(paths(&p, "upload"), vec!["a.txt"]);
}

#[test]
fn keep_mirrors_deletions_both_ways_only_for_synced_unchanged_files() {
    // Deleted here after a sync: out of the Nest.
    let p = plan("keep", json!([]), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([]));
    assert_eq!(paths(&p, "deleteNest"), vec!["a.txt"]);
    // Deleted in the Nest after a sync, unchanged here: deleted here.
    let p = plan("keep", json!([e("a.txt", A)]), json!([]), json!([e("a.txt", A)]), json!([]));
    assert_eq!(paths(&p, "deleteLocal"), vec!["a.txt"]);
    // Deleted in the Nest, but changed here meanwhile: it goes up, nothing is deleted.
    let p = plan("keep", json!([e("a.txt", B)]), json!([]), json!([e("a.txt", A)]), json!([]));
    assert!(paths(&p, "deleteLocal").is_empty(), "{p}");
    assert_eq!(paths(&p, "upload"), vec!["a.txt"]);
    // Never synced and only in the Nest: it comes down, never a deletion.
    let p = plan("keep", json!([]), json!([e("a.txt", A)]), json!([]), json!([]));
    assert!(paths(&p, "deleteNest").is_empty(), "{p}");
    assert_eq!(paths(&p, "download"), vec!["a.txt"]);
}

#[test]
fn a_conflict_loses_nothing() {
    let p = plan("keep", json!([e("Bericht.pdf", B)]), json!([e("Bericht.pdf", C)]), json!([e("Bericht.pdf", A)]), json!([]));
    assert_eq!(paths(&p, "upload"), vec!["Bericht.pdf"], "{p}");
    assert_eq!(paths(&p, "download"), vec!["Bericht (Konflikt).pdf"], "{p}");
    assert_eq!(p["download"][0]["hash"], C);
    assert_eq!(paths(&p, "alias"), vec!["Bericht (Konflikt).pdf"]);
    assert!(paths(&p, "deleteLocal").is_empty() && paths(&p, "deleteNest").is_empty() && paths(&p, "dropLocal").is_empty(), "{p}");
}

#[test]
fn a_nest_list_never_reaches_outside_the_folder() {
    let bad = ["../x", "/etc/passwd", "a/../../b", "a//b", "./a", "a\\b", "a\u{0}b", ""];
    let nest: Vec<Value> = bad.iter().map(|p| e(p, A)).collect();
    let p = plan("keep", json!([]), Value::Array(nest.clone()), json!([]), json!([]));
    assert!(paths(&p, "download").is_empty(), "a bad path came down: {p}");
    assert_eq!(p["refused"].as_array().unwrap().len(), bad.len(), "{p}");
    // The same in the state list: a „deleted elsewhere" path outside the folder is never deleted.
    let p = plan("keep", Value::Array(nest.clone()), json!([]), Value::Array(nest), json!([]));
    assert!(paths(&p, "deleteLocal").is_empty() && paths(&p, "upload").is_empty(), "{p}");
}

#[test]
fn an_unhashed_file_waits() {
    // Changed size, no hash yet: nothing is decided about it.
    let local = json!([{ "path": "a.txt", "size": 99, "mtime": 5 }]);
    let p = plan("nestOnly", local.clone(), json!([e("a.txt", A)]), json!([e("a.txt", A)]), json!([A]));
    for k in ["upload", "dropLocal", "deleteNest", "deleteLocal", "download"] {
        assert!(paths(&p, k).is_empty(), "{k}: {p}");
    }
    let input = json!({ "local": local, "state": [e("a.txt", A)] }).to_string();
    let out = model().query(Card::Cloud, json!({ "folderSync": { "q": "needsHash", "input": input } })).unwrap();
    assert_eq!(out, json!("[\"a.txt\"]"));
}
