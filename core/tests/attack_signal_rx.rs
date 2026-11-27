//! Attacks on the live line's chat and house signals (4931ad,
//! `core/src/cards/app/signal_rx.rs`). An edit without a text or a message
//! id, a deletion without a message id never reach their handler (they are
//! acknowledged as never filed); a receipt id that is no text is never
//! acknowledged; a welcome of another version, without its welcome text or
//! house id is not joined; a profile share with nothing to share, a roster
//! whose list is no list are not taken; other envelopes are not this part's.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn signal(m: &AppModel, t: &str, p: &str) -> Value {
    m.query(Card::App, json!({ "signalrx": { "q": "signal", "a": json!({ "t": t, "text": p }).to_string() } })).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn malformed_edits_reach_no_handler() {
    let m = model();
    assert_eq!(signal(&m, "msg_edit", r#"{"msgId":"m","text":"","_ob":"o"}"#)["valid"], json!(false));
    assert_eq!(signal(&m, "msg_edit", r#"{"msgId":5,"text":"x","_ob":"o"}"#)["valid"], json!(false));
    assert_eq!(signal(&m, "msg_delete", r#"{"msgId":"","_ob":"o"}"#)["valid"], json!(false));
    assert_eq!(signal(&m, "msg_edit", r#"{"msgId":"m","text":"x","_ob":7}"#)["ob"], Value::Null);
    assert_eq!(signal(&m, "slot_request", r#"{"_ob":7}"#)["v"], json!("ignore"));
}

#[test]
fn house_signals_need_their_fields() {
    let m = model();
    assert_eq!(signal(&m, "mls_welcome", r#"{"v":2,"welcome":"A","spaceId":"h"}"#)["v"], json!("ignore"));
    assert_eq!(signal(&m, "mls_welcome", r#"{"v":1,"welcome":5,"spaceId":"h"}"#)["v"], json!("ignore"));
    assert_eq!(signal(&m, "mls_welcome", r#"{"v":1,"welcome":"A","spaceId":""}"#)["v"], json!("ignore"));
    assert_eq!(signal(&m, "profile_share", r#"{"_t":"profile_share","senderDeviceId":"d"}"#)["v"], json!("ignore"));
    assert_eq!(signal(&m, "device_roster", r#"{"_t":"device_roster","senderDeviceId":"d","devices":"[]","updatedAt":1}"#)["v"], json!("ignore"));
    for t in ["id", "calendar_invite", "file", "msg"] {
        assert_eq!(signal(&m, t, "{}")["v"], json!("other"), "{t}");
    }
}
