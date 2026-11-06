//! Attacks on the house's node list and on pairing a node (4017c,
//! `core/src/cards/house/node_list.rs`). The server, a stranger who read Code
//! S off a terminal, or a node that is not the one the owner meant can try to
//! make the app believe a node is bound when it never confirmed, take an
//! unread list for „no node", slip another key behind a code, pass a Nest's
//! code (or one with extra fields) as a house node's, flood a name or a code,
//! or offer a removed node with the right key. None of it may pass, and long
//! input is cut in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

struct Core(AppModel);

impl Core {
    fn new() -> Core {
        Core(AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }))
    }

    /// One op; every argument given as its JSON text.
    fn raw(&self, q: &str, args: &[(&str, String)]) -> Result<Value, CoreError> {
        let mut m = Map::new();
        m.insert("q".into(), json!(q));
        m.insert("clock".into(), json!("0"));
        m.insert("answers".into(), json!({}));
        for (k, v) in args {
            m.insert((*k).into(), json!(v));
        }
        self.0.query(Card::House, json!({ "roles": m }))
    }

    /// The answer as a value.
    fn ask(&self, q: &str, args: &[(&str, Value)]) -> Value {
        let a: Vec<(&str, String)> = args.iter().map(|(k, v)| (*k, v.to_string())).collect();
        match self.raw(q, &a).unwrap() {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        }
    }
}

const X: &str = "nk39W7iesYlUqhNaelTLHaD5T54BXxzlz6QpexUvCzk";
const Y: &str = "ftaLudn98narXVMga_4KYsbAV1ZA8eECq-eA-nZrQjk";

fn key() -> Value {
    json!({ "kty": "EC", "crv": "P-256", "x": X, "y": Y })
}

fn row(id: &str, status: &str, pk: Value) -> Value {
    json!({ "id": id, "status": status, "public_key": pk.to_string() })
}

#[test]
fn a_claim_holds_only_when_the_server_says_the_node_must_still_confirm() {
    let c = Core::new();
    let ans = |ok: bool, data: Value| c.ask("nodeClaimAnswer", &[("ok", json!(ok)), ("data", data)]);
    assert_eq!(ans(true, json!({ "ok": true, "awaiting_confirm": true })), json!({ "ok": true }));
    // A server (or a man in the middle) that says „bound" without the node's confirmation is no claim.
    assert_eq!(ans(true, json!({ "ok": true, "bound": true, "node_id": "node-evil" })), json!({ "ok": false, "error": "invalid" }));
    assert_eq!(ans(false, json!({ "ok": true, "awaiting_confirm": true })), json!({ "ok": false, "error": "invalid" }), "a failing status never counts");
    // Its error text is passed on as a text only.
    assert_eq!(ans(true, json!({ "error": { "code": "x" } })), json!({ "ok": false, "error": "invalid" }));
    let long = "e".repeat(1_000_000);
    let t = Instant::now();
    assert_eq!(ans(false, json!({ "error": long }))["error"].as_str().unwrap().len(), 1_000_000);
    assert!(t.elapsed() < Duration::from_secs(10));
}

#[test]
fn an_unread_list_is_never_no_node() {
    let c = Core::new();
    for data in [json!({}), json!(null), json!({ "nodes": { "0": {} } }), json!({ "nodes": "[]" }), json!("nodes")] {
        assert_eq!(c.ask("nodeListAnswer", &[("data", data.clone())]), Value::Null, "{data}");
    }
    assert_eq!(c.ask("nodeListAnswer", &[("data", json!({ "nodes": [] }))]), json!([]));
}

#[test]
fn code_s_keeps_only_its_alphabet_and_its_length() {
    let c = Core::new();
    let code = |raw: &str| c.ask("nodePairCode", &[("raw", json!(raw))]);
    assert_eq!(code("QW3RTY-ABCDEF")["code"], json!("QW3RTYABCDEF"));
    // Look-alikes from other scripts and full-width letters are dropped, never read as Latin.
    assert_eq!(code("QW3RTYАВСDEF"), Value::Null, "Cyrillic А В С");
    assert_eq!(code("ＱＷ３ＲＴＹABCDEF"), Value::Null, "full-width");
    // 0, 1, O and I's neighbours: the digits 0 and 1 are not in the alphabet.
    assert_eq!(code("QW3RTY0BCD1F"), Value::Null);
    // JavaScript upper-cases a ligature to two letters — the code reads it so.
    assert_eq!(code("QW3RTYABCDﬀ")["second"], json!("ABCDFF"));
    // A megabyte around a valid code is not a code; and it is cut in bounded time.
    let flood = format!("{}QW3RTYABCDEF{}", "-".repeat(500_000), "Z".repeat(500_000));
    let t = Instant::now();
    assert_eq!(code(&flood), Value::Null);
    assert!(t.elapsed() < Duration::from_secs(10), "took {:?}", t.elapsed());
    assert!(matches!(c.raw("nodePairCode", &[("raw", "5".into())]), Err(CoreError::Refused("people-type-error"))), "not a text throws, as in the web");
}

#[test]
fn a_redeemed_code_is_a_house_node_s_only_under_the_key_s_half() {
    let c = Core::new();
    let opened = |info: Value| json!({ "deviceId": "dev-node", "publicKeyJwk": key(), "info": info });
    let red = |second: &str, half: &str, info: Value| c.ask("nodePairRedeemed", &[("second", json!(second)), ("half", json!(half)), ("opened", opened(info))]);
    let info = json!({ "kind": "house-node", "token": "tok", "node_kind": "main" });
    assert_eq!(red("ABCDEF", "ABCDEF", info.clone())["kind"], json!("ok"));
    // Someone registered the first half again with a key of his own: the half is another.
    assert_eq!(red("ABCDEF", "ZZZZZZ", info.clone()), json!({ "kind": "mismatch" }));
    assert_eq!(red("abcdef", "ABCDEF", info.clone()), json!({ "kind": "mismatch" }), "case is not forgiven here");
    // A Nest's code, a missing token, a token that is no text: no house node.
    assert_eq!(red("ABCDEF", "ABCDEF", json!({ "kind": "nest", "token": "tok" })), json!({ "kind": "invalid" }));
    assert_eq!(red("ABCDEF", "ABCDEF", json!({ "kind": "house-node" })), json!({ "kind": "invalid" }));
    assert_eq!(red("ABCDEF", "ABCDEF", json!({ "kind": "house-node", "token": { "t": 1 } })), json!({ "kind": "invalid" }));
    // Extra fields in the sealed block never reach the info the screen and the claim read.
    let got = red("ABCDEF", "ABCDEF", json!({ "kind": "house-node", "token": "tok", "node_kind": "traffic", "founder": true, "space_id": "space-evil", "name": 7 }));
    let i = got["info"].as_object().unwrap();
    assert!(!i.contains_key("founder") && !i.contains_key("space_id") && !i.contains_key("name"), "{got}");
    assert_eq!(got["info"]["nodeKind"], json!("traffic"));
    assert_eq!(red("ABCDEF", "ABCDEF", json!({ "kind": "house-node", "token": "tok", "node_kind": "root" }))["info"]["nodeKind"], json!("main"), "only main or traffic");
}

#[test]
fn a_name_is_cut_and_signed_as_it_will_stand() {
    let c = Core::new();
    let long = format!("  {}  ", "ä".repeat(1_000_000));
    let t = Instant::now();
    let clean = c.ask("nodeLabelClean", &[("label", json!(long))]);
    assert_eq!(clean.as_str().unwrap().chars().count(), 120);
    assert!(t.elapsed() < Duration::from_secs(10));
    assert_eq!(c.ask("nodeLabelClean", &[("label", json!(" \u{2028}\u{feff}\u{3000} "))]), json!(""), "blanks only: nothing to send");
    let s = c.ask("nodeRelabelString", &[("nodeId", json!("node-a")), ("label", clean.clone()), ("renamedBy", json!("dev")), ("timestamp", json!(5))]);
    assert_eq!(s, json!(format!("relabel|node-a|{}|dev|5", clean.as_str().unwrap())));
}

#[test]
fn a_node_counts_only_with_its_whole_key_and_while_active() {
    let c = Core::new();
    let has = |n: Value, k: Value| c.ask("nodeHasKey", &[("node", n), ("publicKeyJwk", k)]);
    assert_eq!(has(row("node-a", "active", key()), key()), json!(true));
    assert_eq!(has(row("node-a", "active", json!({ "x": X, "y": "other" })), key()), json!(false), "only x the same");
    assert_eq!(has(row("node-a", "active", json!({ "x": "", "y": "" })), json!({ "x": "", "y": "" })), json!(false), "an empty key is none");
    assert_eq!(has(json!({ "public_key": key() }), key()), json!(false), "an object instead of its text");
    assert_eq!(has(json!(null), key()), json!(false), "never throws");
    // The paired node: a removed one with the same key is skipped, a flood stays linear.
    let mut list: Vec<Value> = (0..50_000).map(|i| row(&format!("node-{i}"), "active", json!({ "x": format!("x{i}"), "y": Y }))).collect();
    list.push(row("node-gone", "revoked", key()));
    list.push(row("node-real", "active", key()));
    let t = Instant::now();
    let found = c.ask("pairedNodeIn", &[("list", Value::Array(list)), ("publicKeyJwk", key())]);
    assert_eq!(found["id"], json!("node-real"));
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
    assert_eq!(c.ask("isNodeOnline", &[("node", json!({ "status": "revoked", "is_online": true }))]), json!(false), "removed is never online");
}
