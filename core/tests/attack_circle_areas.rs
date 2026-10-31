//! Attacks on the Kreis area stores (card 11 part 2, `pinboard`, `bring`).
//! Their records come from other members' devices: a member who forges an
//! author, writes what only the creator or another member may, moves a
//! record into another group by its id, freezes the state with a stamp far
//! ahead, replays an older state, floods the store or sends garbage must
//! change nothing that is not theirs — and nothing must panic.
//!
//! The rig answers the core's questions strictly: two device ids are one
//! account only when they are equal (no proof anywhere), `Date.parse` reads
//! the ISO forms.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const PIN: &str = "aregoland_pinboard";
const BRING: &str = "aregoland_bring_lists";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

impl Rig {
    fn answer(n: &Value) -> Value {
        let args: Vec<Option<Value>> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => Value::Bool(args[0].is_some() && args[0] == args[1] && args[0].as_ref().and_then(Value::as_str).is_some_and(|s| !s.is_empty())),
            "dateParse" => args[0].as_ref().and_then(Value::as_str).and_then(parse_iso).map(|ms| json!(ms)).unwrap_or(Value::Null),
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, part: &str, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ part: body.clone() }))? } else { self.m.query(Card::Circle, json!({ part: body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), Rig::answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn stored(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn list(&self, key: &str) -> Vec<Value> {
        self.stored(key).map(|t| serde_json::from_str::<Vec<Value>>(&t).unwrap()).unwrap_or_default()
    }
    /// A Pinnwand entry from `peer`, the group's members being `members`.
    fn pin_received(&mut self, entry: &Value, peer: &str, members: &[&str]) -> bool {
        let members: Vec<Value> = members.iter().map(|m| Value::String(json!(m).to_string())).collect();
        let link = entry.get("link").and_then(Value::as_str).filter(|l| l.starts_with("https://")).map(|l| json!(l).to_string());
        let d = self
            .run(true, "pinboard", json!({ "op": "merge", "incoming": entry.to_string(), "link": link, "peer": json!(peer).to_string(), "members": members }))
            .unwrap();
        d["ok"].as_bool().unwrap()
    }
    fn bring_received(&mut self, list: &Value, sender: &str) -> bool {
        self.run(true, "bring", json!({ "op": "merge", "incoming": list.to_string(), "sender": sender })).unwrap()["ok"].as_bool().unwrap()
    }
}

fn pin(id: &str, author: &str, at: i64) -> Value {
    json!({ "id": id, "groupId": "g1", "authorDeviceId": author, "authorName": "N", "text": "t", "order": 1, "createdAt": iso(at), "updatedAt": iso(at) })
}

fn bring(id: &str, by: &str, items: Value) -> Value {
    json!({ "id": id, "groupId": "g1", "title": "T", "titleUpdatedAt": iso(NOW - 600_000), "items": items, "createdBy": by, "createdAt": iso(NOW - 600_000) })
}

fn item(id: &str, at: i64, claimed: Option<&str>) -> Value {
    let mut i = json!({ "id": id, "label": format!("L {id}"), "updatedAt": iso(at) });
    if let Some(c) = claimed {
        i["claimedByDeviceId"] = json!(c);
    }
    i
}

const MEMBERS: [&str; 3] = ["anna", "ben", "me"];

#[test]
fn a_member_never_writes_another_members_entry() {
    let mut r = rig();
    assert!(r.pin_received(&pin("p1", "anna", NOW - 60_000), "anna", &MEMBERS));
    let before = r.stored(PIN);
    // Ben, under Anna's id: another author.
    let mut forged = pin("p1", "ben", NOW);
    forged["text"] = json!("gekapert");
    assert!(!r.pin_received(&forged, "ben", &MEMBERS));
    // Ben claiming to be Anna: the author is not proven to Ben's line.
    let mut claimed = pin("p1", "anna", NOW);
    claimed["text"] = json!("gekapert");
    assert!(!r.pin_received(&claimed, "ben", &MEMBERS));
    // Anna moving it into another group by its id.
    let mut moved = pin("p1", "anna", NOW);
    moved["groupId"] = json!("g2");
    assert!(!r.pin_received(&moved, "anna", &MEMBERS));
    assert_eq!(r.stored(PIN), before);
    let refused = r.run(false, "pinboard", json!({ "q": "refused", "incoming": forged.to_string() })).unwrap();
    assert_eq!(refused, json!(true));
}

#[test]
fn unknown_members_and_forged_records_are_refused() {
    let mut r = rig();
    // Not a member of the group, but proven to its own line.
    assert!(!r.pin_received(&pin("x1", "eve", NOW), "eve", &MEMBERS));
    // No member list at all (a group this device does not hold).
    assert!(!r.pin_received(&pin("x2", "anna", NOW), "anna", &[]));
    for garbage in [json!(null), json!("text"), json!(5), json!([1, 2]), json!({ "id": 5, "groupId": "g1", "authorDeviceId": "anna" }), json!({ "id": "x".repeat(129), "groupId": "g1", "authorDeviceId": "anna", "updatedAt": iso(NOW) })] {
        assert!(!r.pin_received(&garbage, "anna", &MEMBERS), "{garbage}");
    }
    assert_eq!(r.stored(PIN), None);
    // A list of a non-creator, garbage lists.
    assert!(!r.bring_received(&bring("l1", "anna", json!([])), "ben"));
    for garbage in [json!(null), json!({ "id": "l2" }), json!({ "id": "", "groupId": "g1" }), json!({ "id": "l3", "groupId": "" })] {
        assert!(!r.bring_received(&garbage, "anna"), "{garbage}");
    }
    assert_eq!(r.stored(BRING), None);
}

#[test]
fn a_stamp_far_ahead_cannot_freeze_the_area() {
    let mut r = rig();
    assert!(!r.pin_received(&pin("p1", "anna", NOW + 5 * 60_000 + 1), "anna", &MEMBERS));
    let mut far = pin("p1", "anna", NOW);
    far["updatedAt"] = json!("9999-12-31T23:59:59.999Z");
    assert!(!r.pin_received(&far, "anna", &MEMBERS));
    far["updatedAt"] = json!("z");
    assert!(!r.pin_received(&far, "anna", &MEMBERS));
    // A frozen stamp from before 2950 lying here counts as the oldest: the
    // next real change wins.
    let mut frozen = pin("p1", "anna", NOW);
    frozen["updatedAt"] = json!("9999-12-31T23:59:59.999Z");
    r.put(PIN, &json!([frozen]).to_string());
    let mut real = pin("p1", "anna", NOW - 1000);
    real["text"] = json!("echt");
    assert!(r.pin_received(&real, "anna", &MEMBERS));
    assert_eq!(r.list(PIN)[0]["text"], "echt");
}

#[test]
fn a_replayed_or_older_state_changes_nothing() {
    let mut r = rig();
    assert!(r.pin_received(&pin("p1", "anna", NOW - 60_000), "anna", &MEMBERS));
    let mut newer = pin("p1", "anna", NOW - 30_000);
    newer["text"] = json!("neu");
    assert!(r.pin_received(&newer, "anna", &MEMBERS));
    let after = r.stored(PIN);
    // The first packet again (out of order), and the same one twice.
    assert!(!r.pin_received(&pin("p1", "anna", NOW - 60_000), "anna", &MEMBERS));
    assert!(!r.pin_received(&newer, "anna", &MEMBERS));
    assert_eq!(r.stored(PIN), after);
    let covered = r.run(false, "pinboard", json!({ "q": "covered", "incoming": pin("p1", "anna", NOW - 60_000).to_string() })).unwrap();
    assert_eq!(covered, json!(true));
    // A deletion mark is LWW too: an older edit cannot bring the entry back.
    let mut gone = pin("p1", "anna", NOW - 10_000);
    gone["deleted"] = json!(true);
    assert!(r.pin_received(&gone, "anna", &MEMBERS));
    assert!(!r.pin_received(&newer, "anna", &MEMBERS));
    assert_eq!(r.list(PIN)[0]["deleted"], true);
}

#[test]
fn oversized_records_and_floods_are_bounded() {
    let mut r = rig();
    let mut big = pin("p1", "anna", NOW);
    big["text"] = json!("t".repeat(100_000));
    big["authorName"] = json!("n".repeat(10_000));
    big["link"] = json!("javascript:alert(1)");
    big["photoMime"] = json!("text/html");
    big["extra"] = json!({ "x": 1 });
    assert!(r.pin_received(&big, "anna", &MEMBERS));
    let e = &r.list(PIN)[0];
    assert_eq!(e["text"].as_str().unwrap().len(), 2000);
    assert_eq!(e["authorName"].as_str().unwrap().len(), 200);
    assert!(e.get("link").is_none() && e.get("photoMime").is_none() && e.get("extra").is_none());
    // A flood of 400 entries: the store stays at its cap.
    for k in 0..400 {
        assert!(r.pin_received(&pin(&format!("f{k}"), "anna", NOW - 1000), "anna", &MEMBERS));
    }
    assert_eq!(r.list(PIN).len(), 300);
    // An OWN entry above the cap is refused, nothing is pushed out silently.
    let before = r.stored(PIN);
    let own = r
        .run(true, "pinboard", json!({ "op": "add", "groupId": "g1", "id": "pin-own", "text": "\"mine\"", "deviceId": "\"me\"", "name": "\"Ich\"" }))
        .unwrap();
    assert_eq!(own, Value::Null);
    assert_eq!(r.stored(PIN), before);
    // A list with 1000 items keeps 200, each label bounded.
    let items: Vec<Value> = (0..1000).map(|k| { let mut i = item(&format!("i{k}"), NOW - 1000, None); i["label"] = json!("L".repeat(500)); i }).collect();
    assert!(r.bring_received(&bring("l1", "anna", Value::Array(items)), "anna"));
    let l = &r.list(BRING)[0];
    assert_eq!(l["items"].as_array().unwrap().len(), 200);
    assert_eq!(l["items"][0]["label"].as_str().unwrap().len(), 200);
}

#[test]
fn a_member_changes_only_what_the_rules_give_it() {
    let mut r = rig();
    let t0 = NOW - 600_000;
    assert!(r.bring_received(&bring("l1", "anna", json!([item("i1", t0, None), item("i2", t0, Some("anna"))])), "anna"));
    let t1 = NOW - 60_000;
    // Ben claims i1 for Anna, releases Anna's i2, renames, removes, retitles, deletes.
    let mut renamed = item("i1", t1, None);
    renamed["label"] = json!("anders");
    let mut removed = item("i1", t1, None);
    removed["removed"] = json!(true);
    for items in [json!([item("i1", t1, Some("anna"))]), json!([item("i2", t1, None)]), json!([renamed]), json!([removed])] {
        r.bring_received(&bring("l1", "anna", items), "ben");
    }
    let mut hijack = bring("l1", "anna", json!([]));
    hijack["title"] = json!("Gekapert");
    hijack["titleUpdatedAt"] = json!(iso(NOW));
    hijack["deleted"] = json!(true);
    hijack["deletedAt"] = json!(iso(NOW));
    r.bring_received(&hijack, "ben");
    hijack["createdBy"] = json!("ben");
    r.bring_received(&hijack, "ben");
    let l = &r.list(BRING)[0];
    assert_eq!(l["title"], "T");
    assert!(l.get("deleted").is_none());
    assert_eq!(l["items"][0], item("i1", t0, None));
    assert_eq!(l["items"][1], item("i2", t0, Some("anna")));
    // A list never changes its group by its id.
    let mut moved = bring("l1", "anna", json!([]));
    moved["groupId"] = json!("g2");
    assert!(!r.bring_received(&moved, "anna"));
    // What Ben may: claim for himself, add an item for himself.
    assert!(r.bring_received(&bring("l1", "anna", json!([item("i1", t1, Some("ben")), item("n1", t1, Some("anna")), item("n2", t1, Some("ben"))])), "ben"));
    let l = &r.list(BRING)[0];
    let ids: Vec<&str> = l["items"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["i1", "i2", "n2"]);
    assert_eq!(l["items"][0]["claimedByDeviceId"], "ben");
}

#[test]
fn a_broken_store_never_panics() {
    let mut r = rig();
    for text in ["kaputt", "null", "{}", "[5,\"x\",true]", "[null]", "[{\"id\":\"p1\",\"groupId\":\"g1\",\"items\":\"abc\"}]", "\u{0}"] {
        r.put(PIN, text);
        r.put(BRING, text);
        let _ = r.m.query(Card::Circle, json!({ "pinboard": { "q": "load", "groupId": "g1" } }));
        let _ = r.m.query(Card::Circle, json!({ "bring": { "q": "load", "groupId": "g1" } }));
        let _ = r.run(true, "pinboard", json!({ "op": "merge", "incoming": pin("p1", "anna", NOW).to_string(), "peer": "\"anna\"", "members": ["\"anna\""] }));
        let _ = r.run(true, "bring", json!({ "op": "merge", "incoming": bring("p1", "anna", json!([item("i", NOW, None)])).to_string(), "sender": "anna" }));
        let _ = r.run(true, "bring", json!({ "op": "addItem", "listId": "p1", "label": "x", "id": "bi-1" }));
    }
    // A `null` in a stored list is JavaScript's TypeError, refused as such.
    r.put(PIN, "[null]");
    assert!(matches!(r.m.query(Card::Circle, json!({ "pinboard": { "q": "load", "groupId": "g1" } })), Err(CoreError::Refused("cooking-type-error"))));
}

/// 4115t: the members ticked in „… zuweisen" are the item's audience. A later
/// state — the author's own, a member's, one without any — never widens,
/// narrows or lifts it, and an audience that is no list of member ids
/// refuses the whole packet.
#[test]
fn the_audience_stays_the_one_stored_first() {
    const MIN: i64 = 60_000;
    let mut r = rig();
    let mut first = pin("p1", "anna", NOW - 10 * MIN);
    first["audience"] = json!(["ben", "me"]);
    assert!(r.pin_received(&first, "anna", &MEMBERS));
    let mut wider = pin("p1", "anna", NOW - 5 * MIN);
    wider["text"] = json!("neu");
    wider["audience"] = json!(["anna", "ben", "me", "eve"]);
    assert!(r.pin_received(&wider, "anna", &MEMBERS));
    let mut none = pin("p1", "anna", NOW - 4 * MIN);
    none["text"] = json!("ohne");
    assert!(r.pin_received(&none, "anna", &MEMBERS));
    let stored = r.list("aregoland_pinboard");
    assert_eq!(stored[0]["text"], "ohne");
    assert_eq!(stored[0]["audience"], json!(["ben", "me"]));
    // Garbage audiences: nothing placed, not even a changed text.
    let many: Vec<String> = (0..501).map(|k| format!("m{k}")).collect();
    for bad in [json!(null), json!([]), json!("ben"), json!(["ben", "ben"]), json!(["ben", 7]), json!(["a\u{0}"]), json!(many)] {
        let mut p = pin("p1", "anna", NOW - MIN);
        p["text"] = json!("falsch");
        p["audience"] = bad.clone();
        assert!(!r.pin_received(&p, "anna", &MEMBERS), "{bad}");
        let mut q = pin("p2", "anna", NOW - MIN);
        q["audience"] = bad;
        assert!(!r.pin_received(&q, "anna", &MEMBERS));
    }
    assert_eq!(r.list("aregoland_pinboard").len(), 1);
    assert_eq!(r.list("aregoland_pinboard")[0]["text"], "ohne");

    // „Wer bringt was": the same, also through a member's claim.
    let mut list = bring("l1", "anna", json!([item("i1", NOW - 10 * MIN, None)]));
    list["audience"] = json!(["ben"]);
    assert!(r.bring_received(&list, "anna"));
    let mut claim = bring("l1", "anna", json!([item("i1", NOW - 5 * MIN, Some("ben"))]));
    claim["audience"] = json!(["ben", "eve"]);
    assert!(r.bring_received(&claim, "ben"));
    let mut bad = bring("l1", "anna", json!([item("i1", NOW - 4 * MIN, None)]));
    bad["audience"] = json!([]);
    assert!(!r.bring_received(&bad, "anna"));
    let lists = r.list("aregoland_bring_lists");
    assert_eq!(lists[0]["items"][0]["claimedByDeviceId"], "ben");
    assert_eq!(lists[0]["audience"], json!(["ben"]));
}
