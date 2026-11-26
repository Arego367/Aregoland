//! The queue machine through its whole life, driven like the web drives it:
//! the door parks every target before the first send, the resend gate runs
//! each wave (trying ended → recognition → brake → spacing → send → count →
//! cap), a receipt removes the order and marks the ledger reached, a deadline
//! ends the trying („nicht zugestellt"), an ended order leaves after its keep
//! time with its mark kept in the ledger, and „send again" starts a new round.
//! Plus the write-behind of the attempt counter (3672) and the holds of a row
//! that stops at the first filed device (1818).

use aregoland_core::doors::{keys, DeliveryKind};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::door::{Answer, Door, DoorStep, Phase, WireHas, PARK_ALWAYS_WITH_ID};
use aregoland_core::transport::delivery::json::{get_num, get_str, js, Json, Obj};
use aregoland_core::transport::delivery::ledger::{chat_sending, ended_targets_of, Ledger};
use aregoland_core::transport::delivery::order::{attempts_of, OrderQueue, PageOnly, ATTEMPT_SAVE_DELAY_MS, BRAKE_MS};
use aregoland_core::transport::delivery::resend::{AfterSend, Gate, ResendSpacing, Resender, RESEND_SPACING_MAX_MS, RESEND_THROTTLE_MS};
use aregoland_core::transport::delivery::rule::{no_absence, DeliveryIndex, DeliveryRequest, NoIndex, TargetInfo, WakeInstruction};
use aregoland_core::transport::delivery::state::{fold, FoldInput, SendingOrder, SendingState};
use aregoland_core::transport::delivery::{ended, SyncOut};

const T: i64 = 1_792_584_000_000;
const ME: &str = "AL-ME-0001";
const P2: &str = "AL-PEER-0002";
const DAY: i64 = 86_400_000;

fn order_of(q: &mut OrderQueue, s: &dyn Store, target: &str, receipt: &str) -> Obj {
    q.load_orders(s, target).into_iter().find(|o| get_str(o, "receipt") == Some(receipt)).expect("order")
}

fn queue_text(s: &dyn Store) -> Option<String> {
    s.get(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap().map(|b| String::from_utf8(b).unwrap())
}

/// Runs the door for one kind, parking into the queue and the ledger as the
/// web's wire does; returns the ack ids it parked with.
fn deliver(kind: DeliveryKind, q: &mut OrderQueue, l: &mut Ledger, s: &dyn Store, sp: &mut ResendSpacing, msg: &str, send_ok: bool, acks: bool, now: i64) -> Vec<(String, Option<String>)> {
    let req = DeliveryRequest { from_device_id: ME.into(), anchors: vec![P2.into()] };
    let mut n = 0;
    let mut door = Door::start_with(kind, &req, None, false, WireHas::ALL, &|_| acks, &NoIndex, now, &mut || {
        n += 1;
        format!("ob-{n}")
    })
    .unwrap();
    let mut parked = Vec::new();
    let mut answer = Answer::Done;
    loop {
        let step = door.next(answer, now, sp);
        answer = Answer::Done;
        match step {
            DoorStep::Finished => break,
            DoorStep::Park { target, ack } => {
                let receipt = ack.clone().unwrap_or_else(|| msg.to_string());
                q.enqueue(s, "text", Some(kind), &target.device_id, &receipt, Json::Obj(vec![("msgId".into(), Json::Str(msg.into()))]), 0, now);
                l.note_parked(s, &chat_sending(msg), &target.device_id, &receipt, now);
                parked.push((target.device_id.clone(), ack));
            }
            DoorStep::Send { .. } => answer = Answer::Ok(send_ok),
            DoorStep::Unpark { target, ack } => {
                let receipt = ack.unwrap_or_else(|| msg.to_string());
                q.remove(s, &target.device_id, &[receipt]);
            }
            _ => {}
        }
    }
    parked
}

#[test]
fn a_message_lives_parks_resends_caps_ends_and_leaves() {
    let s = MemoryStore::new();
    let (mut q, mut l, mut sp) = (OrderQueue::new(ME), Ledger::new(), ResendSpacing::new());
    let parked = deliver(DeliveryKind::Message, &mut q, &mut l, &s, &mut sp, "m1", true, true, T);
    assert_eq!(parked, vec![(P2.to_string(), Some("ob-1".to_string()))], "parked before the send, with the receipt id");
    let o = order_of(&mut q, &s, P2, "ob-1");
    assert_eq!(get_num(&o, "triesUntil"), Some((T + 7 * DAY) as f64), "deadline stamped at park");
    let room = format!("{ME}:{P2}");

    let mut now = T + 1;
    let mut r = Resender { queue: &mut q, spacing: &mut sp, store: &s, ids: &PageOnly, absence_hold: &no_absence };
    // the door's send was noted: the first resend waits 15 s
    assert_eq!(r.gate(&o, &room, true, now), Gate::NotDue);
    now = T + RESEND_THROTTLE_MS;
    // eight resends, each one spaced by the doubling, then the cap ends the trying
    let mut spacings = Vec::new();
    for run in 0..8u64 {
        let o = order_of(r.queue, &s, P2, "ob-1");
        let g = r.gate(&o, &room, true, now);
        assert_eq!(g, Gate::Send { receipt: Some("ob-1".into()), attempt: run + 2, unacked_before: run }, "run {run}");
        let after = r.after_send(&o, &room, true, true, now, now);
        if run < 7 {
            assert_eq!(after, AfterSend::Waiting { attempts: run + 1 });
            let o = order_of(r.queue, &s, P2, "ob-1");
            assert_eq!(r.gate(&o, &room, true, now + 1), Gate::NotDue, "run {run}: spaced");
            let wait = aregoland_core::transport::delivery::resend::resend_spacing_ms((run + 1) as f64);
            spacings.push(wait);
            now += wait;
        } else {
            assert_eq!(after, AfterSend::Capped { attempts: 8 });
        }
    }
    assert_eq!(spacings, vec![30_000, 60_000, 120_000, 240_000, RESEND_SPACING_MAX_MS, RESEND_SPACING_MAX_MS, RESEND_SPACING_MAX_MS]);
    let o = order_of(r.queue, &s, P2, "ob-1");
    assert_eq!(attempts_of(&o), 8);
    assert_eq!(get_num(&o, "triesUntil"), Some(now as f64), "the cap writes the deadline to now");
    assert_eq!(r.gate(&o, &room, true, now), Gate::Ended, "the trying ended; the entry stays");
    r.queue.flush_attempts(&s);

    // the sender sees „nicht zugestellt"
    let rec = Ledger::read(&s, &chat_sending("m1")).unwrap();
    let orders = vec![SendingOrder { target: P2.into(), tries_until: get_num(&o, "triesUntil") }];
    let st = |orders: &[SendingOrder], rec: &aregoland_core::transport::delivery::ledger::Record, at: i64| {
        let (p, rc, e) = (rec.parked(), rec.reached(), rec.ended());
        let m = |v: &Vec<(String, Json)>| v.iter().map(|(k, x)| (k.clone(), x.str().unwrap().to_string())).collect::<Vec<_>>();
        let (p, rc, e) = (m(&p), m(&rc), m(&e));
        fold(&FoldInput { recipients: &[P2.to_string()], parked: &p, reached: &rc, ended: &e, done: false, orders, same_person: &|a, b| a == b, now: at }).state
    };
    assert_eq!(st(&orders, &rec, now), Some(SendingState::NotDelivered));

    // the ended order leaves after its keep time; its mark stays in the ledger
    let keep = ended::ended_order_keep_ms(false);
    assert_eq!(ended::sweep(&mut q, &mut l, &s, now + keep - 1, keep, &no_absence), 0);
    assert_eq!(ended::sweep(&mut q, &mut l, &s, now + keep, keep, &no_absence), 1);
    assert!(q.load_orders(&s, P2).is_empty());
    let sync = q.take_sync();
    assert!(sync.contains(&SyncOut::Remove { pot: "delivery_order", id: format!("{P2}|ob-1") }), "the deletion note travels");
    let rec = Ledger::read(&s, &chat_sending("m1")).unwrap();
    assert_eq!(ended_targets_of(Some(&rec)), vec![P2.to_string()]);
    assert_eq!(st(&[], &rec, now + keep), Some(SendingState::NotDelivered), "gone from the queue, still not delivered");
}

#[test]
fn a_receipt_removes_the_order_and_the_sending_is_delivered() {
    let s = MemoryStore::new();
    let (mut q, mut l, mut sp) = (OrderQueue::new(ME), Ledger::new(), ResendSpacing::new());
    deliver(DeliveryKind::Message, &mut q, &mut l, &s, &mut sp, "m1", false, true, T);
    let o = order_of(&mut q, &s, P2, "ob-1");
    let room = format!("{ME}:{P2}");
    {
        let mut r = Resender { queue: &mut q, spacing: &mut sp, store: &s, ids: &PageOnly, absence_hold: &no_absence };
        // the door's send was NOT taken: no spacing record, the gate sends at once
        assert_eq!(r.gate(&o, &room, true, T + 1), Gate::Send { receipt: Some("ob-1".into()), attempt: 2, unacked_before: 0 });
        // the line did not take the resend: the room's flush stops, nothing counted
        assert_eq!(r.after_send(&o, &room, true, false, T + 1, T + 2), AfterSend::Stop);
    }
    assert_eq!(attempts_of(&order_of(&mut q, &s, P2, "ob-1")), 0);
    // pkt_ack: the receipt handler removes exactly what the receipt names
    let removed = q.remove(&s, P2, &["ob-1".into()]);
    assert_eq!(removed.len(), 1);
    l.note_reached(&s, &chat_sending("m1"), P2, "ob-1", T + 3);
    let rec = Ledger::read(&s, &chat_sending("m1")).unwrap();
    let m = |v: Vec<(String, Json)>| v.into_iter().map(|(k, x)| (k, x.str().unwrap().to_string())).collect::<Vec<_>>();
    let (p, rc) = (m(rec.parked()), m(rec.reached()));
    let f = fold(&FoldInput { recipients: &[P2.to_string()], parked: &p, reached: &rc, ended: &[], done: false, orders: &[], same_person: &|a, b| a == b, now: T + 3 });
    assert_eq!(f.state, Some(SendingState::Delivered));
    // a second receipt removes nothing and books nothing new
    assert!(q.remove(&s, P2, &["ob-1".into()]).is_empty());
    // a re-park with a new receipt makes the old „reached" stale by itself
    l.note_parked(&s, &chat_sending("m1"), P2, "ob-2", T + 4);
    assert!(Ledger::read(&s, &chat_sending("m1")).unwrap().reached().is_empty());
}

#[test]
fn own_send_ok_entries_go_with_the_taken_send_and_never_travel() {
    let s = MemoryStore::new();
    let (mut q, mut l, mut sp) = (OrderQueue::new(ME), Ledger::new(), ResendSpacing::new());
    // task-approval-report is ack-if-acknowledged: towards a peer without receipts it is own-send-ok
    let parked = deliver(DeliveryKind::TaskApprovalReport, &mut q, &mut l, &s, &mut sp, "st1", true, false, T);
    assert_eq!(parked, vec![(P2.to_string(), None)], "parked without an id");
    assert!(q.load_orders(&s, P2).is_empty(), "unparked after the taken send");
    // parked while the line was down, resent later: the gate reads the row AGAIN
    q.enqueue(&s, "task", Some(DeliveryKind::TaskApprovalReport), P2, "st2", Json::Obj(vec![]), 0, T);
    let o = order_of(&mut q, &s, P2, "st2");
    let room = format!("{ME}:{P2}");
    let mut r = Resender { queue: &mut q, spacing: &mut sp, store: &s, ids: &PageOnly, absence_hold: &no_absence };
    assert_eq!(r.gate(&o, &room, false, T + 1), Gate::Send { receipt: None, attempt: 2, unacked_before: 0 });
    assert_eq!(r.after_send(&o, &room, false, true, T + 1, T + 1), AfterSend::Removed);
    assert!(r.spacing.is_empty(), "no receipt id, no spacing record");
    assert!(q.load_orders(&s, P2).iter().all(|o| get_str(o, "receipt") != Some("st2")), "the taken send removed it from the queue");
    // towards a peer that acknowledges it waits like any other
    q.enqueue(&s, "task", Some(DeliveryKind::TaskApprovalReport), P2, "st3", Json::Obj(vec![]), 0, T);
    let o = order_of(&mut q, &s, P2, "st3");
    let mut r = Resender { queue: &mut q, spacing: &mut sp, store: &s, ids: &PageOnly, absence_hold: &no_absence };
    assert_eq!(r.gate(&o, &room, true, T + 1), Gate::Send { receipt: Some("st3".into()), attempt: 2, unacked_before: 0 });
    assert_eq!(r.after_send(&o, &room, true, true, T + 1, T + 1), AfterSend::Waiting { attempts: 1 });
    // a sister device may not take over an own-send-ok entry (S10)
    // (group-timeline: ack-if-acknowledged)
    q.enqueue(&s, "text", Some(DeliveryKind::GroupTimeline), P2, "gt1", Json::Obj(vec![]), 0, T);
    let mut sister = OrderQueue::new("AL-SIS-0009");
    sister.note_introduced(&s, P2, true, T);
    let o = order_of(&mut sister, &s, P2, "gt1");
    assert!(!sister.may_i_deliver(&s, &o, false, &PageOnly), "towards a peer without receipts");
    assert!(sister.may_i_deliver(&s, &o, true, &PageOnly), "towards one that acknowledges");
}

#[test]
fn the_gate_skips_in_the_flush_order() {
    let s = MemoryStore::new();
    let mut q = OrderQueue::new(ME);
    let mut sp = ResendSpacing::new();
    let room = format!("{ME}:{P2}");
    // a stored kind this build has no row for: kept, never acted on
    s.put(&keys::AREGOLAND_DELIVERY_QUEUE, format!(r#"[{{"id":"{P2}|x","family":"text","kind":"future-kind","target":"{P2}","receipt":"x","order":{{}},"queuedAt":"a","updatedAt":"a","createdBy":"{ME}","attemptsBy":{{}}}}]"#).as_bytes()).unwrap();
    let o = order_of(&mut q, &s, P2, "x");
    let mut r = Resender { queue: &mut q, spacing: &mut sp, store: &s, ids: &PageOnly, absence_hold: &no_absence };
    assert_eq!(r.gate(&o, &room, true, T), Gate::NoRow);
    s.remove(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap();

    // a sister's order: not mine until an attested intro; then the brake once per foreign count
    let mut sister = OrderQueue::new("AL-SIS-0009");
    sister.enqueue(&s, "text", Some(DeliveryKind::Message), P2, "m1", Json::Obj(vec![]), 0, T);
    let sid = sister.load_orders(&s, P2)[0].clone();
    sister.note_attempt(&s, P2, "m1", T);
    sister.flush_attempts(&s);
    let o = order_of(&mut q, &s, P2, "m1");
    let mut r = Resender { queue: &mut q, spacing: &mut sp, store: &s, ids: &PageOnly, absence_hold: &no_absence };
    assert_eq!(r.gate(&o, &room, true, T), Gate::NotMine);
    r.queue.note_introduced(&s, P2, true, T);
    assert_eq!(r.gate(&o, &room, true, T), Gate::Brake, "first sight of a foreign count");
    assert_eq!(r.gate(&o, &room, true, T + BRAKE_MS - 1), Gate::Brake);
    assert_eq!(r.gate(&o, &room, true, T + BRAKE_MS), Gate::Send { receipt: Some("m1".into()), attempt: 3, unacked_before: 1 });
    let _ = sid;
    // a refusal pulls the deadline down to now: the gate says ended before anything else
    r.queue.set_deadlines(&s, P2, Some(T as f64), None, T);
    let o = order_of(r.queue, &s, P2, "m1");
    assert_eq!(r.gate(&o, &room, true, T), Gate::Ended);
    // … unless the recipient is away and the row holds while absent
    let away = |t: &str, _u: f64| (t == P2).then_some((T + DAY) as f64);
    let mut r2 = Resender { queue: r.queue, spacing: r.spacing, store: &s, ids: &PageOnly, absence_hold: &away };
    assert_ne!(r2.gate(&o, &room, true, T), Gate::Ended);
}

#[test]
fn send_again_starts_a_new_round_only_for_an_ended_order() {
    let s = MemoryStore::new();
    let mut q = OrderQueue::new(ME);
    q.enqueue(&s, "text", Some(DeliveryKind::Message), P2, "m1", Json::Obj(vec![]), 0, T);
    q.note_attempt(&s, P2, "m1", T);
    assert!(!q.resend(&s, P2, "m1", T + 1), "still trying: nothing to resend");
    q.set_deadlines(&s, P2, Some((T + 1) as f64), None, T + 1);
    assert!(q.resend(&s, P2, "m1", T + 2));
    let o = order_of(&mut q, &s, P2, "m1");
    assert_eq!(attempts_of(&o), 0, "the counter starts over");
    assert_eq!(get_num(&o, "round"), Some(1.0));
    assert_eq!(get_num(&o, "triesUntil"), Some((T + 2 + 7 * DAY) as f64));
    // without a row there is no new deadline
    q.enqueue(&s, "text", None, P2, "m0", Json::Obj(vec![]), 0, T);
    assert!(!q.resend(&s, P2, "m0", T + 9 * DAY));
}

#[test]
fn the_attempt_counter_is_written_behind_and_read_at_once() {
    let s = MemoryStore::new();
    let mut q = OrderQueue::new(ME);
    q.enqueue(&s, "text", Some(DeliveryKind::Message), P2, "m1", Json::Obj(vec![]), 0, T);
    let _ = q.take_sync();
    let before = queue_text(&s);
    assert_eq!(q.note_attempt(&s, P2, "m1", T + 10), 1);
    assert_eq!(q.save_due_at(), Some(T + 10 + ATTEMPT_SAVE_DELAY_MS));
    assert_eq!(queue_text(&s), before, "not written yet");
    assert_eq!(attempts_of(&order_of(&mut q, &s, P2, "m1")), 1, "but read at once");
    assert_eq!(q.note_attempt(&s, P2, "m1", T + 20), 2);
    assert_eq!(q.save_due_at(), Some(T + 10 + ATTEMPT_SAVE_DELAY_MS), "one timer for the burst");
    q.tick(&s, T + 10 + ATTEMPT_SAVE_DELAY_MS - 1);
    assert_eq!(queue_text(&s), before);
    assert!(q.take_sync().is_empty(), "nothing travels before it is stored");
    q.tick(&s, T + 10 + ATTEMPT_SAVE_DELAY_MS);
    assert_ne!(queue_text(&s), before);
    assert_eq!(q.save_due_at(), None);
    let sync = q.take_sync();
    assert_eq!(sync.len(), 1, "the counted order travels once it is stored");
    // a fresh reader (another start) sees the stored count
    let mut again = OrderQueue::new(ME);
    assert_eq!(attempts_of(&order_of(&mut again, &s, P2, "m1")), 2);
    // a pot arrival in between drops the waiting counter (the arrival is newer)
    q.note_attempt(&s, P2, "m1", T + 30);
    s.put(&keys::AREGOLAND_DELIVERY_QUEUE, b"[]").unwrap();
    assert!(q.load_orders(&s, P2).is_empty());
    assert_eq!(q.save_due_at(), None);
}

/// An index where AL-ANNA-1 (the anchor) and AL-ANNA-2 are one person.
struct Anna;
impl DeliveryIndex for Anna {
    fn devices_of(&self, d: &str) -> Vec<String> {
        if d.starts_with("AL-ANNA") { vec![d.into(), "AL-ANNA-1".into(), "AL-ANNA-2".into()] } else { vec![d.into()] }
    }
    fn same_account(&self, a: &str, b: &str) -> bool {
        a == b || (a.starts_with("AL-ANNA") && b.starts_with("AL-ANNA"))
    }
    fn is_main(&self, d: &str) -> bool {
        d == "AL-ANNA-2"
    }
    fn call_targets(&self, _from: &str, anchor: &str) -> Vec<(String, bool, bool)> {
        let mut v = vec![(anchor.to_string(), false, true)];
        for d in self.devices_of(anchor) {
            if d != anchor {
                v.push((d.clone(), self.is_main(&d), false));
            }
        }
        v
    }
}

fn run_hold(filed: bool, unpark_ok: bool, sibling_send_ok: bool) -> (Vec<String>, aregoland_core::transport::delivery::door::Outcome, aregoland_core::transport::delivery::door::HoldOutcome) {
    let req = DeliveryRequest { from_device_id: ME.into(), anchors: vec!["AL-ANNA-1".into()] };
    let mut n = 0;
    let mut door = Door::start_with(DeliveryKind::Message, &req, None, false, WireHas::ALL, &|_| true, &Anna, T, &mut || {
        n += 1;
        format!("ob-{n}")
    })
    .unwrap();
    let mut sp = ResendSpacing::new();
    let mut log = Vec::new();
    let mut answer = Answer::Done;
    let rec = |step: &DoorStep| -> String {
        match step {
            DoorStep::Mirror => "mirror".into(),
            DoorStep::Ensure { target } => format!("ensure {}", target.device_id),
            DoorStep::Park { target, ack } => format!("park {} {}", target.device_id, ack.as_deref().unwrap_or("-")),
            DoorStep::ParkMany { targets } => format!("park-many {}", targets.len()),
            DoorStep::Note { target, phase } => format!("note {} {}", target.device_id, if *phase == Phase::Sent { "sent" } else { "queued" }),
            DoorStep::Send { target, ack } => format!("send {} {}", target.device_id, ack.as_deref().unwrap_or("-")),
            DoorStep::Unpark { target, ack } => format!("unpark {} {}", target.device_id, ack.as_deref().unwrap_or("-")),
            DoorStep::Wake { target, how } => format!("wake {} {:?}", target.device_id, how),
            DoorStep::AwaitSpread { anchor, ack } => format!("await {} {}", anchor.device_id, ack.as_deref().unwrap_or("-")),
            DoorStep::Finished => "finished".into(),
            // The probe's reports (4454af): no step of the wire.
            DoorStep::Sent { .. } | DoorStep::Released { .. } => "report".into(),
            DoorStep::Mint { target } => format!("mint {}", target.device_id),
        }
    };
    let is_report = |step: &DoorStep| matches!(step, DoorStep::Sent { .. } | DoorStep::Released { .. });
    loop {
        let step = door.next(answer, T, &mut sp);
        if !is_report(&step) {
            log.push(rec(&step));
        }
        answer = match &step {
            DoorStep::Finished => break,
            DoorStep::Send { target, .. } => Answer::Ok(target.device_id == "AL-ANNA-1"),
            _ => Answer::Done,
        };
    }
    let mut holds = door.take_holds();
    assert_eq!(holds.len(), 1);
    let mut h = holds.remove(0);
    assert_eq!(h.held(), vec![TargetInfo { device_id: "AL-ANNA-2".into(), room_id: format!("AL-ANNA-2:{ME}"), is_main: true, is_anchor: false }]);
    let mut answer = Answer::Done;
    loop {
        let step = h.next(answer, T, &mut sp);
        if !is_report(&step) {
            log.push(format!("hold: {}", rec(&step)));
        }
        answer = match &step {
            DoorStep::Finished => break,
            DoorStep::AwaitSpread { .. } => Answer::Ok(filed),
            DoorStep::Unpark { .. } => Answer::Ok(unpark_ok),
            DoorStep::Send { .. } => Answer::Ok(sibling_send_ok),
            _ => Answer::Done,
        };
    }
    (log, door.outcome().clone(), h.outcome().clone())
}

#[test]
fn a_hold_releases_on_the_anchors_filing_and_fans_out_without_it() {
    let (log, out, hold) = run_hold(true, true, true);
    assert_eq!(
        log,
        vec![
            "mirror", "ensure AL-ANNA-1", "park AL-ANNA-1 ob-1", "note AL-ANNA-1 queued",
            // the hold candidate is not ensured, but parked like everyone (before ANY send)
            "park AL-ANNA-2 ob-2", "note AL-ANNA-2 queued",
            "send AL-ANNA-1 ob-1", "note AL-ANNA-1 sent", "finished",
            "hold: await AL-ANNA-1 ob-1", "hold: unpark AL-ANNA-2 ob-2", "hold: finished",
        ]
    );
    assert_eq!(out.held_device_ids, vec!["AL-ANNA-2".to_string()]);
    assert!(out.pending_device_ids.is_empty() && out.woken_device_ids.is_empty(), "the held device is neither pending nor woken");
    assert!(hold.filed);

    let (log, _, hold) = run_hold(false, true, false);
    assert_eq!(
        &log[9..],
        &["hold: await AL-ANNA-1 ob-1", "hold: ensure AL-ANNA-2", "hold: send AL-ANNA-2 ob-2", "hold: wake AL-ANNA-2 Wakeup(\"message\")", "hold: finished"]
    );
    assert!(!hold.filed);
    assert_eq!(hold.pending_device_ids, vec!["AL-ANNA-2".to_string()]);

    // a throwing unpark ends the hold: the rest stays parked, the queue carries it
    let (log, _, _) = run_hold(true, false, true);
    assert_eq!(&log[9..], &["hold: await AL-ANNA-1 ob-1", "hold: unpark AL-ANNA-2 ob-2", "hold: finished"]);
}

#[test]
fn the_circle_door_ids_park_with_an_id_even_without_receipts() {
    // the TS set (delivery-pipeline.ts PARK_ALWAYS_WITH_ID), member for member
    assert_eq!(
        PARK_ALWAYS_WITH_ID.iter().map(|k| k.as_str()).collect::<Vec<_>>(),
        vec!["group-area", "group-moment", "group-timeline", "meal-suggestion", "group-area-switch", "message-edit", "message-delete", "chat-clear", "history-restore-ask", "history-restore-grant", "calendar-resync", "booking", "absence", "room-task", "room-task-revoke", "shopping-list", "pocket-money", "family-round"]
    );
    for kind in PARK_ALWAYS_WITH_ID {
        let req = DeliveryRequest { from_device_id: ME.into(), anchors: vec![P2.into()] };
        let mut door = Door::start_with(*kind, &req, None, false, WireHas::ALL, &|_| false, &NoIndex, T, &mut || "ob-c".into()).unwrap();
        let mut sp = ResendSpacing::new();
        let mut seen = Vec::new();
        let mut answer = Answer::Done;
        loop {
            let step = door.next(answer, T, &mut sp);
            answer = match &step {
                DoorStep::Send { .. } => Answer::Ok(true),
                _ => Answer::Done,
            };
            match step {
                DoorStep::Finished => break,
                DoorStep::Park { ack, .. } => seen.push(format!("park {ack:?}")),
                DoorStep::Send { ack, .. } => seen.push(format!("send {ack:?}")),
                DoorStep::Unpark { ack, .. } => seen.push(format!("unpark {ack:?}")),
                _ => {}
            }
        }
        assert_eq!(seen, vec!["park Some(\"ob-c\")", "send None", "unpark Some(\"ob-c\")"], "{kind:?}");
    }
}

#[test]
fn wake_goes_to_the_unreached_only_and_revoke_reads_its_own_column() {
    let req = DeliveryRequest { from_device_id: ME.into(), anchors: vec![P2.into(), "AL-PEER-0003".into()] };
    let wakes = |kind: DeliveryKind, revoke: bool| {
        let mut door = Door::start_with(kind, &req, None, revoke, WireHas::ALL, &|_| true, &NoIndex, T, &mut || "ob".into()).unwrap();
        let mut sp = ResendSpacing::new();
        let mut out = Vec::new();
        let mut answer = Answer::Done;
        loop {
            let step = door.next(answer, T, &mut sp);
            answer = match &step {
                DoorStep::Send { target, .. } => Answer::Ok(target.device_id == P2),
                _ => Answer::Done,
            };
            match step {
                DoorStep::Finished => break,
                DoorStep::Wake { target, how } => out.push((target.device_id, how)),
                _ => {}
            }
        }
        out
    };
    assert_eq!(wakes(DeliveryKind::Task, false), vec![("AL-PEER-0003".to_string(), WakeInstruction::Wakeup("task"))]);
    // call: audience all, via the call push
    assert_eq!(wakes(DeliveryKind::Call, false).len(), 2);
    assert!(wakes(DeliveryKind::Call, false).iter().all(|(_, h)| *h == WakeInstruction::CallPush));
    // a revoke wakes only where the row names a revoke wakeup
    let revoke_wakes = DeliveryKind::ALL.iter().filter(|k| !matches!(aregoland_core::transport::delivery::rule::Row::of(**k).targets, aregoland_core::transport::delivery::rule::TargetHow::ServerRelay)).map(|k| (*k, wakes(*k, true))).collect::<Vec<_>>();
    for (k, w) in revoke_wakes {
        let want = aregoland_core::transport::delivery::rule::wake_for(k, true);
        assert_eq!(w.is_empty(), want.is_none(), "{k:?}");
    }
    let _ = js::stringify(&Json::Null);
}
