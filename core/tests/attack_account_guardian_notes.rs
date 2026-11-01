//! Attacks on the account card's guardian notes part (3900t): the strings a
//! guardian signs for a child must never be confusable between kinds, the
//! guardians a server names must not travel unwitnessed, the child's own
//! requests must not be forged into its store or lose their withdrawal while
//! the queue still holds them, a sender's free text must not reach the
//! shareable diagnosis, and malformed calls are refused.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_541_600_000) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "guardianNotes": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianNotes": a })).map_err(|e| e.to_string())
    }
    fn signed(&self, kind: &str, args: &[&str]) -> Result<String, String> {
        self.ask(json!({ "q": "signed", "kind": kind, "args": args })).map(|v| v.as_str().unwrap().to_string())
    }
    fn bitten(&self) -> Vec<Value> {
        serde_json::from_str(self.ask(json!({ "q": "bitten", "norm": {} })).unwrap().as_str().unwrap()).unwrap()
    }
}

#[test]
fn a_signed_string_of_one_kind_is_never_one_of_another() {
    let r = rig();
    let kinds = [
        ("contactApproval", 4), ("spaceJoinApproval", 6), ("groupJoinApproval", 4), ("calendarInviteApproval", 4), ("groupCreateApproval", 4),
        ("childUnlink", 2), ("childRemoveCoGuardian", 3), ("childAccountAnchor", 2), ("childExport", 2), ("guardianAuditRebind", 3),
    ];
    let mut seen: Vec<String> = Vec::new();
    for (kind, n) in kinds {
        let args: Vec<&str> = ["KID", "X", "Y", "Z", "W", "V"][..n].to_vec();
        let s = r.signed(kind, &args).unwrap();
        assert!(!seen.contains(&s), "{kind} collides");
        seen.push(s);
        // One part too few or too many is refused, not padded.
        assert!(r.signed(kind, &args[..n - 1]).is_err(), "{kind} short");
        let mut long = args.clone();
        long.push("extra");
        assert!(r.signed(kind, &long).is_err(), "{kind} long");
    }
    // The setting strings are not here: they belong to the admission part.
    assert!(r.signed("guardianSetting", &["KID", "a", "b", "c", "d"]).is_err());
}

#[test]
fn the_rebind_list_is_one_order_whatever_the_entries_come_in() {
    let r = rig();
    let a = json!([{ "kategorie": "😀", "aktion": "a", "timestamp": "1" }, { "kategorie": "\u{ffff}", "aktion": "a", "timestamp": "1" }, { "kategorie": "fsk", "aktion": "set", "timestamp": "2" }]);
    let b = json!([a[2], a[0], a[1]]);
    let one = r.ask(json!({ "q": "rebindList", "entries": a })).unwrap();
    assert_eq!(one, r.ask(json!({ "q": "rebindList", "entries": b })).unwrap());
    // JavaScript sorts by UTF-16 units: the surrogate pair of 😀 comes before U+FFFF.
    assert_eq!(one, json!("fsk.set@2|😀.a@1|\u{ffff}.a@1"));
}

#[test]
fn a_guardian_the_server_names_travels_only_when_witnessed() {
    let r = rig();
    let out = r.ask(json!({ "q": "split", "known": ["G-1"], "server": ["G-EVIL", "G-1", "G-1", "", 5, { "id": "G-1" }, null] })).unwrap();
    assert_eq!(out, json!({ "witnessed": ["G-1"], "unwitnessed": ["G-EVIL"] }));
    assert!(r.ask(json!({ "q": "split", "known": [], "server": 5 })).is_err(), "not a list throws, as before");
}

#[test]
fn an_anchored_guardian_is_never_noted_as_dropped() {
    let mut r = rig();
    assert_eq!(r.act(json!({ "op": "noteClaimed", "claimed": ["G-A", "G-B", "G-A", 7, ""], "anchored": ["G-A"] })).unwrap(), json!(true));
    assert_eq!(r.ask(json!({ "q": "dropped" })).unwrap(), json!(["G-B"]));
    assert_eq!(r.act(json!({ "op": "noteClaimed", "claimed": ["G-B"], "anchored": [] })).unwrap(), json!(false), "unchanged: no write, no event");
    r.store.put(&keys::AREGOLAND_GUARDIAN_DROP_NOTE, br#"[{"id":"G-X"},7,"G-C",""]"#).unwrap();
    assert_eq!(r.ask(json!({ "q": "dropped" })).unwrap(), json!(["G-C"]));
}

#[test]
fn a_forged_request_never_enters_and_an_add_carries_no_flags() {
    let mut r = rig();
    r.store.put(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN, json!([
        { "kind": "contact", "deviceId": "D-1" },
        { "relayId": "r", "kind": "admin", "deviceId": "D-2" },
        { "relayId": "r", "kind": "contact", "deviceId": "" },
        { "relayId": "r", "kind": "contact", "deviceId": 5 },
        { "relayId": "r1", "kind": "contact", "deviceId": "D-3", "reached": "yes", "withdrawn": 1, "role": "guardian" },
    ]).to_string().as_bytes()).unwrap();
    let list = r.bitten();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0], json!({ "relayId": "r1", "askedAt": 0, "kind": "contact", "deviceId": "D-3", "displayName": "" }));
    // An add never brings „reached" or „withdrawn" with it: a new state starts fresh.
    let fresh = json!({ "kind": "contact", "deviceId": "D-3", "displayName": "N", "relayId": "r2", "askedAt": 1, "reached": true, "withdrawn": true }).to_string();
    r.act(json!({ "op": "add", "bitte": fresh, "norm": {} })).unwrap();
    let list = r.bitten();
    assert_eq!(list.len(), 1);
    assert!(list[0].get("reached").is_none() && list[0].get("withdrawn").is_none());
    // An AL-ID the web did not vouch for is left out.
    r.act(json!({ "op": "add", "bitte": json!({ "kind": "contact", "deviceId": "D-4", "displayName": "", "alId": "AL-1", "relayId": "r", "askedAt": 1 }).to_string(), "norm": {} })).unwrap();
    assert!(r.bitten().iter().all(|b| b.get("alId").is_none()));
}

#[test]
fn a_withdrawal_stays_while_the_queue_still_holds_the_request() {
    let mut r = rig();
    r.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, json!([{ "key": "contact_scan_request:D-1", "payload": { "t": "contact_scan_request" }, "createdAt": 1, "relayId": "r1", "deliveredTo": [] }]).to_string().as_bytes()).unwrap();
    for (d, relay) in [("D-1", "r1"), ("D-2", "gone")] {
        r.act(json!({ "op": "add", "bitte": json!({ "kind": "contact", "deviceId": d, "displayName": "", "relayId": relay, "askedAt": 1 }).to_string(), "norm": {} })).unwrap();
        r.act(json!({ "op": "withdraw", "id": format!("contact:{d}"), "norm": {} })).unwrap();
    }
    let out = r.act(json!({ "op": "open", "answered": [], "norm": {} })).unwrap();
    assert_eq!(out["open"], json!([]), "a withdrawn request is never shown as open");
    let left: Vec<String> = r.bitten().iter().map(|b| b["deviceId"].as_str().unwrap().to_string()).collect();
    assert_eq!(left, vec!["D-1".to_string()], "the queue still tells it asks for nothing any more; the other went");
}

#[test]
fn no_free_text_reaches_the_shareable_diagnosis() {
    let r = rig();
    for t in ["Anna Müller", "a\nb", "contact_scan_request; DROP", "x".repeat(49).as_str(), "Über"] {
        let k = r.ask(json!({ "q": "relayKind", "payload": { "t": t } })).unwrap();
        assert_eq!(k, json!("(ungültige Sorte)"), "{t}");
    }
    assert!(r.ask(json!({ "q": "line", "dir": "sideways", "kind": "k", "result": "r" })).is_err());
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(r.act(json!({ "op": "add", "bitte": "[1]", "norm": {} })).is_err());
    assert!(r.act(json!({ "op": "add", "bitte": "{}", "norm": { "a": 5 } })).is_err());
    assert!(r.ask(json!({ "q": "rebindList", "entries": [{ "kategorie": "a" }] })).is_err());
    assert!(r.ask(json!({ "q": "signed", "kind": "childUnlink", "args": ["a", 5] })).is_err());
    assert!(r.act(json!({ "op": "noteClaimed", "claimed": 5, "anchored": [] })).is_err());
    assert!(r.store.get(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN).unwrap().is_none());
}
