//! Reports and support under attack (3642bi; card 0.1.104, card 2.3): what a
//! hostile server answer, a hostile node, a replayed fetch, a full store or a
//! malformed call can do to the support list, the report tickets and the
//! founder's page reports — and what it must not.
//!
//! * The answers are the server's word, but only a well-formed one is taken:
//!   a ticket id of 32 hex, a video only over https, a manual place only a
//!   plain `.md` name (no path).
//! * A request taken out of the list keeps a late answer out; a report's
//!   answer never opens a support thread; an answer fetched twice is one.
//! * A page report from a node is cleaned as the node cleans it, keeps only
//!   known reasons, an e-mail only of mail form; a flood keeps the newest 500.
//! * A medium changed after the fact changes the fingerprint; the reporter's
//!   own messages carry neither name nor id into it.
//! * A malformed call changes nothing.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// A store that refuses every write while `full` is set, with the web's
/// shelf of refused values (`get` reads it, `get_committed` does not).
#[derive(Default)]
struct FullStore {
    inner: MemoryStore,
    shelf: MemoryStore,
    full: AtomicBool,
}

impl Store for FullStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.get(key)? {
            Some(v) => Ok(Some(v)),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.put(key, value)?;
            return Err(StoreError::Backend("full".into()));
        }
        self.shelf.remove(key)?;
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.remove(key)?;
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<FullStore>,
    now: Arc<AtomicI64>,
}

const T0: i64 = 1_792_584_000_000;

fn rig() -> Rig {
    let store = Arc::new(FullStore::default());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn t(v: &Value) -> String {
    serde_json::to_string(v).unwrap()
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::App, json!({ "reports": a }))
    }
    fn ok(&mut self, a: Value) -> Value {
        self.act(a.clone()).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::App, json!({ "reports": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn list(&self, q: &str) -> Value {
        serde_json::from_str(self.ask(json!({ "q": q })).as_str().unwrap()).unwrap()
    }
    fn stored(&self, key: &LocalKey) -> Option<String> {
        self.store.get_committed(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    /// The server answers `answers` at `GET /support/answers`.
    fn fetched(&mut self, answers: Value) -> Value {
        self.ok(json!({ "op": "answers", "raw": t(&json!({ "answers": answers })) }))
    }
}

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

#[test]
fn a_hostile_answer_is_taken_only_in_its_form() {
    let r = rig();
    let raw = json!({ "answers": [
        { "ticket": "../../etc/passwd", "text": "x" },
        { "ticket": A.to_uppercase(), "text": "x" },
        { "ticket": A, "text": "Hallo", "video": "javascript:alert(1)", "section": { "file": "../geheim.md", "heading": "x" } },
        { "ticket": B, "text": "Hallo", "video": "http://klar.example/v", "section": { "file": "a/b.md", "heading": "x" } },
    ]});
    let got: Value = serde_json::from_str(r.ask(json!({ "q": "readAnswers", "raw": t(&raw) })).as_str().unwrap()).unwrap();
    let got = got.as_array().unwrap();
    assert_eq!(got.len(), 2, "only well-formed ticket ids: {got:?}");
    for a in got {
        assert_eq!(a["video"], Value::Null, "no video but over https");
        assert_eq!(a["section"], Value::Null, "no manual place with a path");
        assert_eq!(a["answeredAt"], json!(T0), "no time given is now");
    }
}

#[test]
fn a_removed_request_keeps_a_late_answer_out_and_a_replay_is_one_answer() {
    let mut r = rig();
    r.ok(json!({ "op": "ticketRecord", "ticket": A, "text": t(&json!("Frage A")) }));
    r.ok(json!({ "op": "ticketRecord", "ticket": B, "text": t(&json!("Frage B")) }));
    r.ok(json!({ "op": "ticketHide", "ticket": A }));
    let before = r.stored(&keys::AREGOLAND_SUPPORT_TICKETS);
    let done = r.fetched(json!([{ "ticket": A, "text": "zu spät", "answered_at": 5 }]));
    assert_eq!(done["ret"]["neu"], json!([]), "a removed request has nothing new");
    assert_eq!(done["ret"]["tickets"], json!([A]), "but it is confirmed, so the server forgets it");
    let stored: Value = serde_json::from_str(&r.stored(&keys::AREGOLAND_SUPPORT_TICKETS).unwrap()).unwrap();
    assert_eq!(stored[0], json!({ "ticket": A, "text": null, "sentAt": T0, "hidden": true }), "the hidden row keeps nothing of the answer");
    assert_ne!(before, None);
    assert_eq!(r.list("tickets").as_array().unwrap().len(), 1, "it stays out of the list");

    // The same answer fetched twice (the receipt got lost): one answer, one unread.
    let first = r.fetched(json!([{ "ticket": B, "text": "Antwort", "answered_at": 9 }]));
    assert_eq!(first["ret"]["neu"], json!([B]));
    r.ok(json!({ "op": "ticketRead", "ticket": B }));
    let after_read = r.stored(&keys::AREGOLAND_SUPPORT_TICKETS);
    let again = r.fetched(json!([{ "ticket": B, "text": "Antwort", "answered_at": 9 }]));
    assert_eq!(again["ret"]["neu"], json!([]), "a replayed answer is not new");
    assert_eq!(r.stored(&keys::AREGOLAND_SUPPORT_TICKETS), after_read, "and changes nothing");
    assert_eq!(r.ask(json!({ "q": "unread" })), json!(0));
}

#[test]
fn a_reports_answer_never_opens_a_support_thread() {
    let mut r = rig();
    r.ok(json!({ "op": "ticketReport", "ticket": A, "name": t(&json!("Mia")) }));
    let done = r.fetched(json!([{ "ticket": A, "text": "Wir prüfen", "answered_at": 3 }]));
    assert_eq!(done["ret"]["neu"], json!([]), "no toast, no thread");
    assert_eq!(r.list("tickets"), json!([]), "never in the support list");
    let reports = r.list("reportTickets");
    assert_eq!(reports[0]["unread"], json!(true), "it waits behind „Weitere Anliegen“");
    assert_eq!(reports[0]["report"], json!({ "name": "Mia" }));
}

#[test]
fn a_full_store_neither_throws_nor_loses_the_list() {
    let mut r = rig();
    r.ok(json!({ "op": "ticketRecord", "ticket": A, "text": t(&json!("Frage")) }));
    let committed = r.stored(&keys::AREGOLAND_SUPPORT_TICKETS);
    r.store.full.store(true, Ordering::SeqCst);
    let saved = r.ok(json!({ "op": "settingsSave", "patch": t(&json!({ "keepCopy": false })) }));
    assert_eq!(saved, json!({ "ret": false, "event": true }), "the window learns the store did not take it");
    assert_eq!(r.stored(&keys::AREGOLAND_REPORT_SETTINGS), None);
    let done = r.ok(json!({ "op": "ticketRecord", "ticket": B, "text": t(&json!("Zweite")) }));
    assert_eq!(done["event"], json!(true));
    assert_eq!(r.stored(&keys::AREGOLAND_SUPPORT_TICKETS), committed, "what the store holds is the old, whole list");
    // As on the web: what was refused waits on the shelf and is read from there.
    assert_eq!(r.list("tickets").as_array().unwrap().len(), 2);
}

fn page(id: &str, at: &str, extra: Value) -> Value {
    let mut p = json!({
        "id": id, "received_at": at, "target": { "kind": "block", "id": "termine", "title": "Termine" },
        "quote": "q", "reasons": ["spam"], "note": "n", "contact": "a@b.de", "name": "Eva", "good_faith": true,
    });
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    p
}

fn uuid(i: usize) -> String {
    format!("{i:0>8}-0000-0000-0000-000000000000")
}

#[test]
fn a_hostile_node_gets_its_report_cleaned() {
    let r = rig();
    let raw = page(&uuid(1), "2026-10-21T12:00:00.000Z", json!({
        "note": "a\u{0}\u{1b}[31mb\r\nc",
        "contact": "<script>@x.de",
        "reasons": ["spam", "<img onerror=x>", "copyright", "spam"],
        "target": { "kind": "admin", "id": "x" },
        "good_faith": "true",
        "spaceId": "fremd",
    }));
    let rep: Value = serde_json::from_str(r.ask(json!({ "q": "founderReport", "space": "s1", "node": "n1", "raw": t(&raw) })).as_str().unwrap()).unwrap();
    assert_eq!(rep["note"], json!("a[31mb\nc"), "control characters out");
    assert_eq!(rep["contact"], json!("<script>@x.de"), "mail form only: this one has it — the founder's window shows it as text");
    assert_eq!(rep["reasons"], json!(["spam", "copyright"]), "only known reasons, once");
    assert_eq!(rep["target"], json!({ "kind": "house", "id": null, "title": null }), "an unknown kind is the house");
    assert_eq!(rep["goodFaith"], json!(false), "only `true` is good faith");
    assert_eq!(rep["spaceId"], json!("s1"), "the house is the frame's, never the payload's");
    for bad in [page("x", "2026-10-21T12:00:00.000Z", json!({})), page(&uuid(2), "gestern", json!({}))] {
        assert_eq!(r.ask(json!({ "q": "founderReport", "space": "s1", "node": "n1", "raw": t(&bad) })), Value::Null);
    }
}

#[test]
fn a_flood_of_page_reports_keeps_the_newest_five_hundred() {
    let mut r = rig();
    for i in 0..520 {
        let at = aregoland_core::js::iso(T0 + i as i64 * 1000);
        let rep = r.ask(json!({ "q": "founderReport", "space": "s1", "node": "n1", "raw": t(&page(&uuid(i), &at, json!({}))) }));
        r.ok(json!({ "op": "pageStore", "report": rep }));
    }
    let list: Value = serde_json::from_str(r.ask(json!({ "q": "pageReports", "space": "s1" })).as_str().unwrap()).unwrap();
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 500);
    assert_eq!(list[0]["id"], json!(uuid(519)), "newest first");
    assert_eq!(list[499]["id"], json!(uuid(20)), "the oldest twenty fell off");
    // A replay of a kept one is no new report.
    let rep = r.ask(json!({ "q": "founderReport", "space": "s1", "node": "n1", "raw": t(&page(&uuid(519), &aregoland_core::js::iso(T0), json!({}))) }));
    assert_eq!(r.ok(json!({ "op": "pageStore", "report": rep })), json!({ "ret": false, "event": false }));
    assert!(r.stored(&families::AREGOLAND_PAGE_REPORTS_.key("s2")).is_none(), "another house is untouched");
}

#[test]
fn asks_for_the_page_are_answered_once_per_pause() {
    let mut r = rig();
    let yes = (0..50).filter(|_| r.ok(json!({ "op": "pageAsk", "space": "s1" }))["ret"] == json!(true)).count();
    assert_eq!(yes, 1, "a node asking fifty times gets the page once");
    r.now.store(T0 + 5 * 60_000 + 1, Ordering::SeqCst);
    assert_eq!(r.ok(json!({ "op": "pageAsk", "space": "s1" }))["ret"], json!(true));
}

#[test]
fn a_changed_medium_changes_the_fingerprint_and_own_messages_name_nobody() {
    let r = rig();
    let input = |media: &str| {
        json!({
            "target": { "kind": "message", "name": "Bob", "deviceId": "AC-123456" },
            "reasons": ["threat"],
            "note": "",
            "items": [
                { "mine": true, "name": "Ich Selbst", "deviceId": "AC-999999", "at": 1, "kind": "text", "text": "hi", "reported": false },
                { "mine": false, "name": "Bob", "deviceId": "AC-123456", "at": 2, "kind": "photo", "text": "", "reported": true, "media": media },
            ],
        })
    };
    let a = r.ask(json!({ "q": "canonical", "input": t(&input(&"ab".repeat(32))) }));
    let b = r.ask(json!({ "q": "canonical", "input": t(&input(&"ac".repeat(32))) }));
    assert_ne!(a["fingerprint"], b["fingerprint"], "another original is another report");
    let c = a["canonical"].as_str().unwrap();
    assert!(!c.contains("Ich Selbst") && !c.contains("AC-999999"), "the reporter's own name and id stay out: {c}");
}

#[test]
fn a_malformed_call_changes_nothing() {
    let mut r = rig();
    r.ok(json!({ "op": "ticketRecord", "ticket": A, "text": t(&json!("Frage")) }));
    let before = r.stored(&keys::AREGOLAND_SUPPORT_TICKETS);
    for bad in [
        json!({ "op": "ticketRecord", "ticket": B, "text": "kein JSON" }),
        json!({ "op": "ticketRecord", "ticket": B, "text": t(&json!("x")), "admin": true }),
        json!({ "op": "ticketRecord", "ticket": B, "text": t(&json!("x")), "opts": "null" }),
        json!({ "op": "ticketWipe" }),
        json!({ "op": "answers", "raw": "{\"answers\":[null]}" }),
        json!({ "op": "ticketHide" }),
    ] {
        assert!(r.act(bad.clone()).is_err(), "{bad} must be refused");
        assert_eq!(r.stored(&keys::AREGOLAND_SUPPORT_TICKETS), before, "{bad} changed the list");
    }
    assert!(r.m.query(Card::App, json!({ "reports": { "q": "status", "ticket": "null" } })).is_err(), "null is no ticket");
}
