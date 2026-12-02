//! 5700: while writes are held (`holdDeliveryWrites`, 4301), the device
//! sync's catch-up after a reload applies the order pot one entry at a time.
//! Each upsert and removal copied the whole waiting list; with ~1,300 orders
//! on the kind2 PC that was ~1.7 M order copies and a 9 s block. Now the
//! waiting list is changed in place — and the result stays exactly what the
//! unheld path writes.

use std::time::Instant;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::transport::delivery::order::OrderQueue;

const ME: &str = "AL-ME-0001";

fn order_json(i: usize, updated: &str, round: f64) -> Json {
    let target = format!("AL-P-{:04}", i % 40);
    let receipt = format!("r{i}");
    Json::Obj(vec![
        ("id".into(), Json::Str(format!("{target}|{receipt}"))),
        ("target".into(), Json::Str(target)),
        ("receipt".into(), Json::Str(receipt)),
        ("family".into(), Json::Str("text".into())),
        ("kind".into(), Json::Str("message".into())),
        ("order".into(), Json::Obj(vec![("text".into(), Json::Str("x".repeat(200)))])),
        ("attemptsBy".into(), Json::Obj(vec![])),
        ("round".into(), Json::Num(round)),
        ("createdBy".into(), Json::Str("AL-SIB-0002".into())),
        ("updatedAt".into(), Json::Str(updated.into())),
        ("queuedAt".into(), Json::Num(1_792_584_000_000.0 + i as f64)),
    ])
}

fn seeded(n: usize) -> MemoryStore {
    let s = MemoryStore::new();
    let list = Json::Arr((0..n).map(|i| order_json(i, "2026-12-01T00:00:00.000Z", 0.0)).collect());
    s.put(&keys::AREGOLAND_DELIVERY_QUEUE, js::stringify(&list).as_bytes()).unwrap();
    s
}

fn text(s: &MemoryStore) -> Option<String> {
    s.get(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap().map(|b| String::from_utf8(b).unwrap())
}

/// The catch-up's mix: unchanged entries, newer ones, new ones, removals.
fn catch_up(q: &mut OrderQueue, s: &MemoryStore, n: usize) {
    for i in 0..n + 20 {
        let (updated, round) = if i % 3 == 0 { ("2026-12-02T00:00:00.000Z", 1.0) } else { ("2026-12-01T00:00:00.000Z", 0.0) };
        assert!(q.apply_upsert(s, &order_json(i, updated, round), &|_| false));
    }
    assert!(q.apply_remove(s, "AL-P-0001|r1"));
    assert!(!q.apply_remove(s, "AL-P-0001|gone"));
    let removed = q.remove(s, "AL-P-0002", &["r2".into(), "r42".into(), "none".into()]);
    assert_eq!(removed.len(), 2);
    assert!(q.remove(s, "AL-P-0002", &["none".into()]).is_empty());
}

#[test]
fn held_catch_up_writes_what_the_unheld_one_writes() {
    let n = 120;
    let (held, now) = (seeded(n), seeded(n));
    let mut a = OrderQueue::new(ME);
    a.hold_writes();
    catch_up(&mut a, &held, n);
    let mut b = OrderQueue::new(ME);
    catch_up(&mut b, &now, n);
    // Every read answers the waiting list before the flush.
    assert_eq!(a.all(&held), b.all(&now));
    assert_ne!(text(&held), text(&now), "the held list has not been written yet");
    a.flush_attempts(&held);
    assert_eq!(text(&held), text(&now));
    assert_eq!(a.take_sync(), b.take_sync());
    // One change event per held change, as per write — and the flush's own.
    assert_eq!(a.take_changes(), b.take_changes() + 1);
}

#[test]
fn another_hand_under_a_held_list_wins() {
    let s = seeded(10);
    let mut q = OrderQueue::new(ME);
    q.hold_writes();
    assert!(q.apply_upsert(&s, &order_json(50, "2026-12-02T00:00:00.000Z", 1.0), &|_| false));
    // Someone else writes the stored text: the held list goes, the next change starts from the store.
    let other = seeded(3);
    s.put(&keys::AREGOLAND_DELIVERY_QUEUE, text(&other).unwrap().as_bytes()).unwrap();
    assert!(q.apply_remove(&s, "AL-P-0000|r0"));
    q.flush_attempts(&s);
    assert_eq!(q.all(&s).len(), 2);
}

#[test]
fn a_held_catch_up_of_1500_orders_does_not_copy_the_list_per_order() {
    let n = 1500;
    let s = seeded(n);
    let mut q = OrderQueue::new(ME);
    q.hold_writes();
    let started = Instant::now();
    for i in 0..n {
        q.apply_upsert(&s, &order_json(i, "2026-12-02T00:00:00.000Z", 1.0), &|_| false);
    }
    for i in 0..200 {
        let target = format!("AL-P-{:04}", i % 40);
        q.apply_remove(&s, &format!("{target}|r{i}"));
    }
    let took = started.elapsed();
    // One copy per order was ~2.25 M order copies (seconds even in release);
    // in place it is the search alone.
    assert!(took.as_millis() < 1500, "held catch-up took {took:?}");
    q.flush_attempts(&s);
    assert_eq!(q.all(&s).len(), n - 200);
}
