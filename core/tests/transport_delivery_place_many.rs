//! 5309: one post into a group writes the travelling pot ONCE for all its
//! lines (`OrderQueue::place_many`, the door's `ParkMany`), and at a full
//! store each line gets the answer the lines one by one would have given.

use std::sync::atomic::{AtomicUsize, Ordering};

use aregoland_core::doors::{keys, DeliveryKind, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::delivery::door::{Answer, Door, DoorStep, WireHas};
use aregoland_core::transport::delivery::json::js;
use aregoland_core::transport::delivery::order::{OrderQueue, QueuePlace, QueueSlot};
use aregoland_core::transport::delivery::resend::ResendSpacing;
use aregoland_core::transport::delivery::rule::TargetInfo;

/// A store that refuses a pot longer than `cap` bytes and counts the pot's writes.
struct Capped {
    inner: MemoryStore,
    cap: AtomicUsize,
    writes: AtomicUsize,
}

impl Capped {
    fn new() -> Capped {
        Capped { inner: MemoryStore::new(), cap: AtomicUsize::new(usize::MAX), writes: AtomicUsize::new(0) }
    }
    fn pot(&self) -> String {
        self.inner.get(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_default()
    }
}

impl Store for Capped {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if key.name() == keys::AREGOLAND_DELIVERY_QUEUE.name() {
            if value.len() > self.cap.load(Ordering::SeqCst) {
                return Err(StoreError::Backend("QuotaExceededError".into()));
            }
            self.writes.fetch_add(1, Ordering::SeqCst);
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

/// A line's whole list: the posts that waited (read back) and the new one (fresh).
fn line_of(target: &str, waited: &[&str], post: &str) -> QueuePlace {
    let slot = |id: &str, fresh: bool| {
        let order = js::parse(&format!(r#"{{"queue":"moment","item":{{"kind":"post","momentId":"{id}","pad":"{}"}}}}"#, "x".repeat(400))).unwrap();
        QueueSlot { receipt: format!("{id}-{target}"), fresh, kind: DeliveryKind::from_wire("group-moment"), order, tries_until: None, attempts: 0.0 }
    };
    let mut slots: Vec<QueueSlot> = waited.iter().map(|id| slot(id, false)).collect();
    slots.push(slot(post, true));
    QueuePlace { target: target.into(), family: "circle".into(), queue: "moment".into(), slots, shelf_holds: false }
}

fn line(target: &str, post: &str) -> QueuePlace {
    line_of(target, &[], post)
}

fn post_after(n: usize, waited: &[&str], id: &str) -> Vec<QueuePlace> {
    (0..n).map(|i| line_of(&format!("AL-MEMBER-{i:03}"), waited, id)).collect()
}

fn post(n: usize, id: &str) -> Vec<QueuePlace> {
    post_after(n, &[], id)
}

#[test]
fn a_post_on_many_lines_writes_the_pot_once_and_as_one_by_one() {
    let (batch, single) = (Capped::new(), Capped::new());
    let (mut qb, mut qs) = (OrderQueue::new("AL-ME"), OrderQueue::new("AL-ME"));
    for (k, id) in ["p1", "p2"].iter().enumerate() {
        let places = post_after(40, &["p1"][..k], id);
        let before = batch.writes.load(Ordering::SeqCst);
        assert_eq!(qb.place_many(&batch, &places, 1000 + k as i64), vec![true; 40]);
        assert_eq!(batch.writes.load(Ordering::SeqCst) - before, 1, "one write of the pot for 40 lines");
        for p in &places {
            assert!(qs.place_queue_orders(&single, &p.target, &p.family, &p.queue, &p.slots, p.shelf_holds, 1000 + k as i64));
        }
    }
    assert_eq!(batch.pot(), single.pot(), "the pot lies exactly as the lines one by one lay it");
    assert_eq!(single.writes.load(Ordering::SeqCst), 80);
    let lists = qb.load_queue_orders_many(&batch, &["AL-MEMBER-000".into(), "AL-NOBODY".into(), String::new()], "circle", "moment");
    assert_eq!(lists.iter().map(Vec::len).collect::<Vec<_>>(), vec![2, 0, 0], "the lines read at once, each as one by one");
    assert_eq!(lists[0], qb.load_queue_orders(&batch, "AL-MEMBER-000", "circle", "moment"));
}

#[test]
fn at_a_full_store_each_line_gets_the_answer_of_one_by_one() {
    let (batch, single) = (Capped::new(), Capped::new());
    let (mut qb, mut qs) = (OrderQueue::new("AL-ME"), OrderQueue::new("AL-ME"));
    assert_eq!(qb.place_many(&batch, &post(20, "old"), 1), vec![true; 20]);
    for p in post(20, "old") {
        qs.place_queue_orders(&single, &p.target, &p.family, &p.queue, &p.slots, false, 1);
    }
    let waited = batch.pot();
    // Room for about half of the next post.
    let cap = waited.len() + (waited.len() / 20) * 10;
    batch.cap.store(cap, Ordering::SeqCst);
    single.cap.store(cap, Ordering::SeqCst);
    let places = post_after(20, &["old"], "new");
    let got = qb.place_many(&batch, &places, 2);
    let want: Vec<bool> = places.iter().map(|p| qs.place_queue_orders(&single, &p.target, &p.family, &p.queue, &p.slots, false, 2)).collect();
    assert_eq!(got, want, "the same lines are stored, the same are refused");
    let held = got.iter().filter(|x| **x).count();
    assert!(held > 1 && held < 20, "some lines still fit, the rest is refused ({held} of 20)");
    assert_eq!(batch.pot(), single.pot());
    let lists = qb.load_queue_orders_many(&batch, &(0..20).map(|i| format!("AL-MEMBER-{i:03}")).collect::<Vec<_>>(), "circle", "moment");
    assert!(lists.iter().all(|l| l.iter().any(|o| o.iter().any(|(k, v)| k == "receipt" && js::stringify(v.as_ref().unwrap()).contains("old")))), "nothing that waited is pushed out");
}

#[test]
fn a_line_named_twice_goes_one_by_one() {
    let s = Capped::new();
    let mut q = OrderQueue::new("AL-ME");
    let mut places = post(3, "p");
    places.push(line("AL-MEMBER-000", "q"));
    assert_eq!(q.place_many(&s, &places, 1), vec![true; 4]);
    assert_eq!(s.writes.load(Ordering::SeqCst), 4);
    // The second slot list of the same line is its whole list: the first entry goes.
    assert_eq!(q.load_queue_orders(&s, "AL-MEMBER-000", "circle", "moment").len(), 1);
}

#[test]
fn the_door_parks_every_target_in_one_step() {
    let targets: Vec<TargetInfo> = (0..3)
        .map(|i| TargetInfo { device_id: format!("AL-MEMBER-{i}"), room_id: format!("AL-ME:AL-MEMBER-{i}"), is_main: true, is_anchor: true })
        .collect();
    let has = WireHas { park_many: true, ..WireHas::ALL };
    let mut n = 0;
    let mut door = Door::start_given(DeliveryKind::GroupMoment, targets, &|_, _| false, None, false, has, &|_| true, &mut || {
        n += 1;
        format!("ob-{n}")
    })
    .unwrap();
    let mut sp = ResendSpacing::new();
    let (mut answer, mut log, mut many) = (Answer::Done, Vec::new(), 0);
    loop {
        let step = door.next(answer, 1, &mut sp);
        answer = Answer::Done;
        match &step {
            DoorStep::Finished => break,
            DoorStep::Park { .. } => panic!("a wire that parks many is never asked one by one"),
            DoorStep::Mint { .. } => {
                n += 100;
                assert!(door.give_id(&format!("id-{n}")));
            }
            DoorStep::ParkMany { targets } => {
                many += 1;
                assert_eq!(targets.len(), 3);
                assert!(targets.iter().all(|(_, ack)| ack.is_some()), "every target with its door id");
                assert!(!log.iter().any(|l: &String| l.starts_with("send")), "parked before any send");
                assert!(door.give_parked(vec![true, false, true]));
                assert!(!door.give_parked(vec![true; 3]), "one answer only");
            }
            DoorStep::Send { target, .. } => {
                log.push(format!("send {}", target.device_id));
                answer = Answer::Ok(false);
            }
            _ => {}
        }
    }
    assert_eq!(many, 1);
    assert_eq!(log.len(), 3);
    assert_eq!(door.outcome().parked_device_ids, vec!["AL-MEMBER-0".to_string(), "AL-MEMBER-2".to_string()], "a refused park stands as refused");
}
