//! Attacks on the travelling queue's newer parts (4454q): a refused write
//! that the queue does not hold lying somewhere after all, a carried packet
//! replaced or attached too late, a slot gone meanwhile brought back, a held
//! burst written over a store that moved on or under another device, a long
//! queue that turns quadratic.

use aregoland_core::doors::{keys, DeliveryKind};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::transport::delivery::order::{OrderQueue, QueueSlot, CARRY_WAIT_MS};

const P: &str = "AL-PEER-0002";

fn slot(receipt: &str, fresh: bool) -> QueueSlot {
    QueueSlot { receipt: receipt.into(), fresh, kind: DeliveryKind::from_wire("group-area"), order: js::parse(&format!(r#"{{"queue":"poll","id":"{receipt}"}}"#)).unwrap(), tries_until: None, attempts: 0.0 }
}

fn stored(s: &MemoryStore) -> String {
    s.get(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_default()
}

/// A slot read from the pot that is gone meanwhile is never brought back.
#[test]
fn a_slot_gone_meanwhile_is_not_brought_back() {
    let s = MemoryStore::default();
    let mut q = OrderQueue::new("AL-ME");
    assert!(q.place_queue_orders(&s, P, "circle", "poll", &[slot("gone", false)], false, 1));
    assert!(!stored(&s).contains("gone"));
}

/// A packet never replaces the one an order carries, and a packet that
/// waited longer than its minute never rides.
#[test]
fn a_carried_packet_is_never_replaced_or_late() {
    let s = MemoryStore::default();
    let mut q = OrderQueue::new("AL-ME");
    let kind = DeliveryKind::from_wire("message");
    q.enqueue(&s, "text", kind, P, "m1", js::parse(r#"{"t":"a"}"#).unwrap(), 0, 1);
    assert!(q.attach_carry(&s, P, &["m1".into()], js::parse(r#""first""#).unwrap(), 2));
    assert!(q.attach_carry(&s, P, &["m1".into()], js::parse(r#""second""#).unwrap(), 3));
    assert!(stored(&s).contains("first") && !stored(&s).contains("second"));
    assert!(!q.attach_carry(&s, P, &["m2".into()], js::parse(r#""late""#).unwrap(), 10));
    q.enqueue(&s, "text", kind, P, "m2", Json::Null, 0, 10 + CARRY_WAIT_MS + 1);
    assert!(!stored(&s).contains("late"));
}

/// A held burst is never written over a store that moved on meanwhile, nor
/// into an empty store that belongs to another device now.
#[test]
fn a_held_burst_never_overwrites_another_stand() {
    let s = MemoryStore::default();
    let mut q = OrderQueue::new("AL-ME");
    let kind = DeliveryKind::from_wire("message");
    q.enqueue(&s, "text", kind, P, "m1", Json::Null, 0, 1);
    q.note_attempt(&s, P, "m1", 2);
    s.put(&keys::AREGOLAND_DELIVERY_QUEUE, b"[]").unwrap();
    q.flush_attempts(&s);
    assert_eq!(stored(&s), "[]");

    let empty = MemoryStore::default();
    let mut q = OrderQueue::new("AL-ME");
    q.hold_writes();
    // An order arriving over the pot into an empty store while writes are held: it waits.
    let incoming = js::parse(&format!(r#"{{"id":"{P}|a","family":"text","kind":"message","target":"{P}","receipt":"a","order":{{}},"updatedAt":"2026-10-21T12:00:00.000Z"}}"#)).unwrap();
    assert!(q.apply_upsert(&empty, &incoming, &|_| false));
    assert_eq!(stored(&empty), "", "held");
    q.set_me("AL-OTHER");
    q.flush_attempts(&empty);
    assert_eq!(stored(&empty), "", "nothing written for the other device");
}

/// A long queue's list placed twice stays linear (no quadratic lookups).
#[test]
fn a_long_queue_stays_linear() {
    let s = MemoryStore::default();
    let mut q = OrderQueue::new("AL-ME");
    let fresh: Vec<QueueSlot> = (0..20_000).map(|i| slot(&format!("r{i}"), true)).collect();
    let t = std::time::Instant::now();
    assert!(q.place_queue_orders(&s, P, "circle", "poll", &fresh, false, 1));
    let known: Vec<QueueSlot> = (0..20_000).map(|i| slot(&format!("r{i}"), false)).collect();
    assert!(q.place_queue_orders(&s, P, "circle", "poll", &known, false, 2));
    assert!(t.elapsed().as_secs() < 30, "{:?}", t.elapsed());
    assert_eq!(q.load_queue_orders(&s, P, "circle", "poll").len(), 20_000);
}
