//! Two requests of one ticket under attack (CEO 3642bt item 2, card
//! 0.134.4): a list that holds the same ticket twice — a double write, two
//! devices' lists merged — gets an answer into both rows, and that answer
//! names the ticket once among the new ones; a replay changes nothing.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

#[test]
fn both_rows_of_one_ticket_take_the_answer() {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| T0) };
    let mut m = AppModel::new(cx);
    let twins = json!([{ "ticket": A, "text": "erste", "sentAt": 1 }, { "ticket": A, "text": "zweite", "sentAt": 2 }]);
    store.put(&keys::AREGOLAND_SUPPORT_TICKETS, twins.to_string().as_bytes()).unwrap();
    let raw = json!({ "answers": [{ "ticket": A, "text": "Antwort", "answered_at": 10 }] }).to_string();

    let done = m.act(Card::App, json!({ "reports": { "op": "answers", "raw": raw } })).unwrap();
    assert_eq!(done["ret"]["neu"], json!([A]), "the ticket is new once");
    let stored: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_SUPPORT_TICKETS).unwrap().unwrap()).unwrap();
    for row in stored.as_array().unwrap() {
        assert_eq!(row["answer"]["text"], json!("Antwort"), "every row of the ticket shows the answer: {row}");
        assert_eq!(row["unread"], json!(true));
    }
    assert_eq!(m.query(Card::App, json!({ "reports": { "q": "unread" } })).unwrap(), json!(2));

    let again = m.act(Card::App, json!({ "reports": { "op": "answers", "raw": raw } })).unwrap();
    assert_eq!(again["ret"]["neu"], json!([]), "a replay is no new answer");
}
