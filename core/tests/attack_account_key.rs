//! Attacks on the stored account key and its rules (3906e, card 2 rest part 5).
//! The account key is the person's anchor: contacts bind to it, every device
//! list and house proof is signed with it, and a removed device still holds
//! the old one (1843). What an attacker controls: a record arriving over the
//! device sync (an older key offered to win the convergence, a key offered
//! after ours already changed, a chain with forged or foreign links, too many
//! links), the stored records on the disk (garbled, over-long, deeply nested),
//! a retired key offered again and again, and extra members in a question.
//! Signatures and the lineage graph are the web's and come before; these are
//! the rules behind them.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const DAY: i64 = 86_400_000;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

fn key(x: &str) -> Value {
    json!({ "kty": "EC", "crv": "P-256", "x": x, "y": "Y" })
}

fn rec(x: &str, at: i64, lineage: Value) -> Value {
    json!({ "publicKeyJwk": key(x), "privateKeyJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": "Y", "d": format!("d-{x}") }, "createdAt": iso(at), "lineage": lineage })
}

/// A well-formed link `prev → next` (its signatures are the web's to check).
fn link(prev: &str, next: &str, tag: &str) -> Value {
    json!({ "v": 1, "kind": "rotate", "prev": key(prev), "next": key(next), "at": iso(T0), "prevSig": format!("p{tag}"), "nextSig": format!("n{tag}") })
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "accountKey": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "accountKey": a })).map_err(|e| e.to_string())
    }
    fn converge(&self, incoming: &Value, local: &Value, retired: bool) -> String {
        let q = json!({ "q": "converge", "incoming": incoming.to_string(), "local": local.to_string(), "localRetired": retired });
        self.ask(q).unwrap().as_str().unwrap().to_string()
    }
    fn list(&self, q: Value) -> Vec<Value> {
        serde_json::from_str(self.ask(q).unwrap().as_str().unwrap()).unwrap()
    }
}

#[test]
fn an_older_key_cannot_take_over_a_changed_or_settled_one() {
    let r = rig();
    let foreign = rec("OLD", T0 - 400 * DAY, json!([]));
    // A fresh device of the account converges into the older key — the one honest case (1409m).
    assert_eq!(r.converge(&foreign, &rec("NEW", T0 - DAY, json!([])), false), "take");
    // 1843: a key that ever changed converges into no foreign key; ours is offered again.
    assert_eq!(r.converge(&foreign, &rec("NEW", T0 - DAY, json!([link("A", "NEW", "1")])), false), "announce");
    // A successor of ours comes only by the handshake, never over the pot.
    assert_eq!(r.converge(&foreign, &rec("NEW", T0 - DAY, json!([])), true), "refuse");
    // A settled key (past the 14-day window) is what a removed device would try to replace.
    assert_eq!(r.converge(&foreign, &rec("NEW", T0 - 14 * DAY - 1, json!([])), false), "refuse");
    // A younger foreign key never wins; nor an equal stamp with the larger key.
    assert_eq!(r.converge(&rec("ZZZ", T0, json!([])), &rec("NEW", T0 - DAY, json!([])), false), "announce");
    assert_eq!(r.converge(&rec("ZZZ", T0, json!([])), &rec("AAA", T0, json!([])), false), "announce");
    // A local time that does not read never lets a foreign key in.
    let mut broken = rec("NEW", T0, json!([]));
    broken["createdAt"] = json!("kaputt");
    assert_eq!(r.converge(&rec("AAA", T0 - DAY, json!([])), &broken, false), "refuse");
}

#[test]
fn foreign_links_never_join_the_chain_and_the_own_chain_stays() {
    let r = rig();
    // 2943: links that never touch our key are dropped; a loop ends.
    let offered = json!([link("X", "Y", "f"), link("PRE", "HEAD", "real"), link("Z", "PRE", "z")]);
    let kept = r.list(json!({ "q": "chained", "head": key("HEAD").to_string(), "offered": offered.to_string() }));
    let sigs: Vec<&Value> = kept.iter().map(|l| &l["prevSig"]).collect();
    assert_eq!(sigs, [&json!("pz"), &json!("preal")], "a foreign link stays out, the older link first");
    let looped = json!([link("HEAD", "B", "loop"), link("B", "HEAD", "loop2")]);
    assert_eq!(r.list(json!({ "q": "chained", "head": key("HEAD").to_string(), "offered": looped.to_string() })).len(), 2, "a loop ends");
    // 16 forged links that do lead to our key cannot push the own chain out.
    let own: Vec<Value> = (0..16).map(|i| link(&format!("O{i}"), "HEAD", &format!("own{i}"))).collect();
    let flood: Vec<Value> = (0..40).map(|i| link(&format!("F{i}"), "HEAD", &format!("flood{i}"))).collect();
    let kept = r.list(json!({ "q": "chained", "head": key("HEAD").to_string(), "own": Value::Array(own.clone()).to_string(), "offered": Value::Array(flood).to_string() }));
    assert_eq!(kept, own, "the own chain, and nothing pushed in front of it");
    // A union is never longer than 16 links, the newest kept.
    let many: Vec<Value> = (0..40).map(|i| link("A", "B", &format!("{i}"))).collect();
    let u = r.list(json!({ "q": "union", "a": Value::Array(many).to_string() }));
    assert_eq!(u.len(), 16);
    assert_eq!(u[15]["prevSig"], json!("p39"));
}

#[test]
fn a_record_keeps_only_well_formed_links_and_at_most_sixteen() {
    let mut r = rig();
    let mut chain: Vec<Value> = (0..10_000).map(|i| link("A", "B", &format!("{i}"))).collect();
    let mut forged = link("A", "A", "same");
    chain.push(forged.clone());
    forged = link("A", "B", "v2");
    forged["v"] = json!(2);
    chain.push(forged);
    chain.push(json!({ "v": 1, "kind": "rotate", "prev": "A", "next": key("B"), "at": "t", "prevSig": "p", "nextSig": "n" }));
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY, rec("K", T0, Value::Array(chain)).to_string().as_bytes()).unwrap();
    let lineage = r.list(json!({ "q": "lineage" }));
    assert_eq!(lineage.len(), 16);
    assert_eq!(lineage[15]["prevSig"], json!("p9999"), "the forged tail is not carried");
    // A stored record the guard compares: a lineage-only change counts.
    let mut local: Value = serde_json::from_str(r.ask(json!({ "q": "record" })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(r.ask(json!({ "q": "stillIs", "local": local.to_string() })).unwrap(), json!(true));
    local["lineage"][3]["nextSig"] = json!("swapped");
    assert_eq!(r.ask(json!({ "q": "stillIs", "local": local.to_string() })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "stillIs" })).unwrap(), json!(false), "no copy is not the stored one");
    // Garbled, over-long and deeply nested records read as no record, without harm.
    let big = format!(r#"{{"publicKeyJwk":{{"x":"{}"}}}}"#, "y".repeat(4 << 20));
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    for bad in ["kaputt", "null", "5", "\"s\"", "[]", big.as_str(), deep.as_str()] {
        r.store.put(&keys::AREGOLAND_ACCOUNT_KEY, bad.as_bytes()).unwrap();
        r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_RETIRED, bad.as_bytes()).unwrap();
        assert_eq!(r.ask(json!({ "q": "publicJwk" })).unwrap(), Value::Null);
        assert_eq!(r.ask(json!({ "q": "derive", "info": "x", "len": 8 })).unwrap(), Value::Null);
        let _ = r.ask(json!({ "q": "retired" }));
        let _ = r.act(json!({ "op": "keepRetired", "rec": rec("K", T0, json!([])).to_string() }));
    }
}

#[test]
fn a_retired_key_offered_again_is_kept_once_and_the_list_stays_short() {
    let mut r = rig();
    for _ in 0..5 {
        r.act(json!({ "op": "keepRetired", "rec": rec("K1", T0, json!([])).to_string() })).unwrap();
    }
    let mut same_point = rec("K1", T0, json!([]));
    same_point["publicKeyJwk"]["ext"] = json!(false);
    same_point["privateKeyJwk"]["d"] = json!("other");
    r.act(json!({ "op": "keepRetired", "rec": same_point.to_string() })).unwrap();
    assert_eq!(r.list(json!({ "q": "retired" })).len(), 1, "one per public key, the first private half stays");
    assert_eq!(r.list(json!({ "q": "retired" }))[0]["privateKeyJwk"]["d"], json!("d-K1"));
    for i in 0..100 {
        r.act(json!({ "op": "keepRetired", "rec": rec(&format!("R{i}"), T0, json!([])).to_string() })).unwrap();
    }
    let all = r.list(json!({ "q": "retired" }));
    assert_eq!(all.len(), 16);
    assert_eq!(all[15]["publicKeyJwk"]["x"], json!("R99"));
    // A record without a private half is not kept.
    r.act(json!({ "op": "keepRetired", "rec": json!({ "publicKeyJwk": key("P") }).to_string() })).unwrap();
    assert!(!r.list(json!({ "q": "retired" })).iter().any(|k| k["publicKeyJwk"]["x"] == json!("P")));
}

#[test]
fn derived_secrets_are_bounded_and_separated() {
    let mut r = rig();
    r.act(json!({ "op": "save", "rec": rec("K", T0, json!([])).to_string() })).unwrap();
    let a = r.ask(json!({ "q": "derive", "info": "group-move", "len": 32 })).unwrap();
    let b = r.ask(json!({ "q": "derive", "info": "group-move2", "len": 32 })).unwrap();
    assert_eq!(a.as_array().unwrap().len(), 32);
    assert_ne!(a, b, "another info is another secret");
    for len in [0.0, -1.0, 65.0, 1e9, 1.5] {
        assert_eq!(r.ask(json!({ "q": "derive", "info": "x", "len": len })).unwrap(), Value::Null, "{len}");
    }
    assert_eq!(r.ask(json!({ "q": "derive", "info": "", "len": 8 })).unwrap(), Value::Null);
}

#[test]
fn same_identity_needs_the_same_point() {
    let r = rig();
    let m = |a: Value, b: Value| r.ask(json!({ "q": "matches", "a": a.to_string(), "b": b.to_string() })).unwrap();
    assert_eq!(m(key("A"), key("A")), json!(true));
    assert_eq!(m(key("A"), key("B")), json!(false));
    assert_eq!(m(json!({ "kty": "EC", "crv": "P-384", "x": "A", "y": "Y" }), key("A")), json!(false), "another curve");
    assert_eq!(m(Value::Null, Value::Null), json!(false), "no key is nobody");
    assert_eq!(m(json!(""), json!("")), json!(false));
}

#[test]
fn extra_members_are_refused() {
    let mut r = rig();
    assert!(r.ask(json!({ "q": "record", "as": "x" })).is_err());
    assert!(r.ask(json!({ "q": "converge", "incoming": "{}", "local": "{}", "localRetired": false, "force": true })).is_err());
    assert!(r.act(json!({ "op": "save", "rec": { "publicKeyJwk": {} } })).is_err(), "a raw object where JSON text belongs");
    assert!(r.ask(json!({ "q": "converge", "incoming": "5", "local": "{}", "localRetired": false })).is_err(), "no record");
}
