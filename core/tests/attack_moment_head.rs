//! Attacks on the size a moment head stands for (4931al,
//! `core/src/cards/app/moment_rx.rs`, `head_bytes`). A head cannot claim to be
//! small and then bring many chunks: the sender's figure counts only where
//! the chunk count agrees (between the count's lower and upper bound, a safe
//! whole number); anything else — too small, too big, a fraction, a text,
//! negative, none — is the count's upper size. So a forged small claim is
//! decided by the receive bound like any medium.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn bytes(m: &AppModel, total: f64, media: Value) -> f64 {
    m.query(Card::App, json!({ "momentrx": { "q": "headBytes", "a": json!({ "totalChunks": total, "mediaBytes": media }).to_string() } })).unwrap().as_f64().unwrap()
}

#[test]
fn only_a_figure_the_count_agrees_with_is_believed() {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let upper = |n: f64| (n * 14_000.0 * 3.0 / 4.0).ceil();
    assert_eq!(bytes(&m, 100.0, json!(upper(100.0) - 500.0)), upper(100.0) - 500.0, "an honest figure");
    for forged in [json!(1_000), json!(upper(100.0) + 1.0), json!(upper(100.0) - 0.5), json!("1000"), json!(-1), Value::Null] {
        assert_eq!(bytes(&m, 100.0, forged.clone()), upper(100.0), "{forged}");
    }
    // A three-chunk head of 20 KB is honest; the same figure on 300 chunks is not.
    assert_eq!(bytes(&m, 3.0, json!(20_000)), 20_000.0);
    assert_eq!(bytes(&m, 300.0, json!(20_000)), upper(300.0));
    // The figure decides a small version's bound through `start`.
    let head = json!({ "_t": "moment_start", "momentId": "m", "totalChunks": 300, "mediaKind": "photo", "mediaBytes": 20_000, "mediaForm": "small" }).to_string();
    let p = m.query(Card::App, json!({ "momentrx": { "q": "start", "a": json!({ "t": "moment_start", "text": head, "room": "r", "hasAdmit": true }).to_string() } })).unwrap();
    assert_eq!(p["need"], json!(["verdict"]), "a small claim with many chunks goes to the receive bound");
}
