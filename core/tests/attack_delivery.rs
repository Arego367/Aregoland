//! What the delivery pipeline checks, attacked: the three bolts of the roster
//! introduction receipt (forged, not opened, wrong peer, replayed), recognition
//! before delivery (a sister device without proof, an identity order on the
//! wrong device), the receiving side of the two pots (a further identity's
//! order, a deleted order coming back, an old round replayed, a counter
//! lowered, an attested note downgraded) and the ledger (a stale receipt
//! claiming „reached", a forged „ended", a done sending reopened).

use aregoland_core::doors::DeliveryKind;
use aregoland_core::store::MemoryStore;
use aregoland_core::transport::delivery::json::{get_num, get_str, js, Json};
use aregoland_core::transport::delivery::ledger::{ended_targets_of, merge_records, Ledger, Record};
use aregoland_core::transport::delivery::order::{attempts_of, Intro, OrderQueue, OwnIdentities, PageOnly, RosterIntros};

const T: i64 = 1_792_584_000_000;
const ME: &str = "AL-ME-0001";
const P2: &str = "AL-PEER-0002";
const SIS: &str = "AL-SIS-0009";

fn j(text: &str) -> Json {
    js::parse(text).unwrap()
}

#[test]
fn roster_receipts_open_only_what_we_minted_for_that_peer_once() {
    let mut open = RosterIntros::default();
    let intro = RosterIntros::mint_with(P2, "c1", "a1");
    // not opened yet (the send was not seen to succeed): nothing reads
    assert_eq!(open.read_ack(P2, &intro.attested), None);
    open.open(&intro);
    // forged: the prefix alone, another nonce, no prefix
    assert_eq!(open.read_ack(P2, "roster-intro|"), None);
    assert_eq!(open.read_ack(P2, "roster-intro|zz"), None);
    assert_eq!(open.read_ack(P2, "a1"), None);
    // wrong peer: a receipt about somebody else's line
    assert_eq!(open.read_ack("AL-OTHER", &intro.attested), None);
    assert_eq!(open.read_ack("", &intro.attested), None);
    // the right one, once — and its sister id is gone with it
    assert_eq!(open.read_ack(P2, &intro.attested), Some(Intro { id: P2.into(), attested: true }));
    assert_eq!(open.read_ack(P2, &intro.attested), None, "replayed");
    assert_eq!(open.read_ack(P2, &intro.claim), None, "the sister id of a used receipt");
    // an empty nonce mints an id that never opens
    let empty = RosterIntros::mint_with(P2, "", "a2");
    open.open(&empty);
    assert_eq!(open.read_ack(P2, &empty.attested), None);
    // the claim-only receipt says „not attested"
    let i2 = RosterIntros::mint_with(P2, "c3", "a3");
    open.open(&i2);
    assert_eq!(open.read_ack(P2, &i2.claim), Some(Intro { id: P2.into(), attested: false }));
}

struct Identities;
impl OwnIdentities for Identities {
    fn device_for_room(&self, _: &str) -> Option<String> {
        None
    }
    fn has_device(&self, d: &str) -> bool {
        d == "AL-IDENT-7"
    }
}

#[test]
fn a_sister_delivers_only_with_an_attested_introduction() {
    let s = MemoryStore::new();
    let mut creator = OrderQueue::new(SIS);
    creator.enqueue(&s, "text", Some(DeliveryKind::Message), P2, "m1", Json::Obj(vec![]), 0, T);
    creator.enqueue(&s, "text", Some(DeliveryKind::GroupMessage), P2, "g1", Json::Obj(vec![]), 0, T);
    let mut me = OrderQueue::new(ME);
    let m1 = me.load_orders(&s, P2).into_iter().find(|o| get_str(o, "receipt") == Some("m1")).unwrap();
    let g1 = me.load_orders(&s, P2).into_iter().find(|o| get_str(o, "receipt") == Some("g1")).unwrap();
    assert!(creator.may_i_deliver(&s, &m1, false, &PageOnly), "the creator always may");
    assert!(!me.may_i_deliver(&s, &m1, false, &PageOnly), "no introduction");
    me.note_introduced(&s, P2, false, T);
    assert!(!me.may_i_deliver(&s, &m1, false, &PageOnly), "a claim is not proof");
    me.note_introduced(&s, P2, true, T);
    assert!(me.may_i_deliver(&s, &m1, false, &PageOnly));
    assert!(me.may_i_deliver(&s, &g1, true, &PageOnly), "4347: a circle text towards a member with circle receipts travels");
    assert!(!me.may_i_deliver(&s, &g1, false, &PageOnly), "…towards one without them it clears on the own send and stays with its creator");
    // a forged createdBy that only LOOKS like mine: an empty one never counts
    // (on a device that holds no introduction: the empty id must not stand in for one)
    let bare = MemoryStore::new();
    let anon = OrderQueue::new("");
    let mut forged = m1.clone();
    aregoland_core::transport::delivery::json::set(&mut forged, "createdBy", Some(Json::Str(String::new())));
    assert!(!anon.may_i_deliver(&bare, &forged, false, &PageOnly));
    // an identity's order: only where that identity's key lies, never on the identity's own device id
    let mut idq = OrderQueue::new(ME);
    let o = vec![("target".to_string(), Some(Json::Str(format!("{P2}@AL-IDENT-7")))), ("createdBy".to_string(), Some(Json::Str(ME.into())))];
    assert!(idq.may_i_deliver(&s, &o, false, &Identities));
    assert!(!idq.may_i_deliver(&s, &o, false, &PageOnly), "the key is not on this device");
    let me_ident = OrderQueue::new("AL-IDENT-7");
    assert!(!me_ident.may_i_deliver(&s, &o, false, &Identities));
    let _ = idq.all(&s);
}

fn order(id_target: &str, receipt: &str, updated: &str, extra: &str) -> Json {
    j(&format!(r#"{{"id":"{id_target}|{receipt}","family":"text","kind":"message","target":"{id_target}","receipt":"{receipt}","order":{{}},"queuedAt":"2026-10-21T12:00:00.000Z","updatedAt":"{updated}","createdBy":"{SIS}"{extra}}}"#))
}

#[test]
fn the_order_pot_refuses_identities_deleted_orders_and_old_rounds() {
    let s = MemoryStore::new();
    let mut q = OrderQueue::new(ME);
    let none = |_: &str| false;
    // a further identity's order never arrives from another device
    assert!(!q.apply_upsert(&s, &order(&format!("{P2}@AL-IDENT-7"), "x", "2026-10-21T12:00:00.000Z", ""), &none));
    // truncated: no receipt / no family
    assert!(!q.apply_upsert(&s, &j(r#"{"id":"a|b","target":"a","family":"text"}"#), &none));
    assert!(!q.apply_upsert(&s, &j(r#"{"id":"a|b","target":"a","receipt":"b"}"#), &none));
    assert!(!q.apply_upsert(&s, &j(r#"[1,2]"#), &none));
    // a deletion note is final: the order does not come back
    assert!(!q.apply_upsert(&s, &order(P2, "gone", "2026-10-21T12:00:00.000Z", ""), &|id| id == format!("{P2}|gone")));
    assert!(q.all(&s).is_empty());

    // counters merge with max: a stale copy cannot lower the account-wide count
    assert!(q.apply_upsert(&s, &order(P2, "m1", "2026-10-21T12:00:00.000Z", &format!(r#","triesUntil":{},"attemptsBy":{{"{SIS}":5}},"round":1"#, T + 100)), &none));
    assert!(q.apply_upsert(&s, &order(P2, "m1", "2026-10-21T13:00:00.000Z", &format!(r#","triesUntil":{},"attemptsBy":{{"{SIS}":1}},"round":1"#, T + 900)), &none));
    let o = q.all(&s).remove(0);
    assert_eq!(attempts_of(&o), 5, "a lower count from a newer copy is not taken");
    assert_eq!(get_num(&o, "triesUntil"), Some((T + 100) as f64), "the earlier deadline of the same round holds");
    // a replayed OLD round loses entirely — its counter and its deadline
    assert!(q.apply_upsert(&s, &order(P2, "m1", "2026-10-21T14:00:00.000Z", &format!(r#","triesUntil":{},"attemptsBy":{{"{SIS}":9}}"#, T + 5)), &none));
    let o = q.all(&s).remove(0);
    assert_eq!(attempts_of(&o), 5);
    assert_eq!(get_num(&o, "round"), Some(1.0));
    assert_eq!(get_num(&o, "triesUntil"), Some((T + 100) as f64));
    // the brake's old per-device field never lands
    assert!(q.apply_upsert(&s, &order(P2, "m2", "2026-10-21T12:00:00.000Z", r#","triedBy":{"x":1}"#), &none));
    assert!(q.all(&s).iter().all(|o| !aregoland_core::transport::delivery::order::has_member(o, "triedBy")));
}

#[test]
fn an_attested_introduction_cannot_be_downgraded() {
    let s = MemoryStore::new();
    let mut q = OrderQueue::new(ME);
    assert!(q.apply_intro_upsert(&s, &j(&format!(r#"{{"id":"{P2}","attested":true}}"#))));
    assert!(!q.apply_intro_upsert(&s, &j(&format!(r#"{{"id":"{P2}","attested":false}}"#))));
    q.note_introduced(&s, P2, false, T);
    assert_eq!(OrderQueue::intros(&s), vec![Intro { id: P2.into(), attested: true }]);
    // a claim cannot pose as proof by a truthy non-boolean
    assert!(q.apply_intro_upsert(&s, &j(r#"{"id":"AL-X","attested":false}"#)));
    assert!(!q.apply_intro_upsert(&s, &j(r#"{"id":"AL-X","attested":"yes"}"#)));
    assert_eq!(OrderQueue::intros(&s)[1], Intro { id: "AL-X".into(), attested: false });
}

fn rec(text: &str) -> Json {
    j(text)
}

#[test]
fn the_ledger_never_lets_a_stale_receipt_claim_reached_or_a_done_reopen() {
    // a stale „reached" for an older receipt is dropped by the merge
    let mine = rec(&format!(r#"{{"id":"invite:e","parked":{{"{P2}":"ob-2"}},"reached":{{}},"updatedAt":"2026-10-21T12:00:01.000Z"}}"#));
    let theirs = rec(&format!(r#"{{"id":"invite:e","parked":{{"{P2}":"ob-1"}},"reached":{{"{P2}":"ob-1"}},"updatedAt":"2026-10-21T12:00:00.000Z"}}"#));
    let m = merge_records(&mine, &theirs);
    assert_eq!(js::stringify(&m), format!(r#"{{"id":"invite:e","parked":{{"{P2}":"ob-2"}},"reached":{{}},"updatedAt":"2026-10-21T12:00:01.000Z"}}"#));
    // a forged „ended" for a receipt that was never parked shows nothing
    let forged = Record(rec(&format!(r#"{{"id":"x","parked":{{"{P2}":"ob-2"}},"reached":{{}},"ended":{{"{P2}":"ob-1"}}}}"#)));
    assert!(ended_targets_of(Some(&forged)).is_empty());
    // done wins and stays done
    let s = MemoryStore::new();
    let mut l = Ledger::new();
    assert!(Ledger::apply_upsert(&s, &rec(r#"{"id":"chat:m","parked":{},"reached":{},"done":true,"updatedAt":"2026-10-21T12:00:00.000Z"}"#)));
    l.note_parked(&s, "chat:m", P2, "m", T);
    l.note_reached(&s, "chat:m", P2, "m", T);
    assert_eq!(l.note_ended(&s, P2, "m", T), Vec::<String>::new());
    assert!(Ledger::read(&s, "chat:m").unwrap().done());
    // a newer copy that parks it again only moves the stamp (the TS writes then,
    // since the stamp differs) — the record stays done with nothing parked
    Ledger::apply_upsert(&s, &rec(&format!(r#"{{"id":"chat:m","parked":{{"{P2}":"m"}},"reached":{{}},"updatedAt":"2026-10-22T12:00:00.000Z"}}"#)));
    let r = Ledger::read(&s, "chat:m").unwrap();
    assert!(r.done());
    assert_eq!(js::stringify(&r.0), r#"{"id":"chat:m","parked":{},"reached":{},"done":true,"updatedAt":"2026-10-22T12:00:00.000Z"}"#);
    // a further identity's record never arrives; a record without parked/reached is no record
    assert!(!Ledger::apply_upsert(&s, &rec(&format!(r#"{{"id":"a","parked":{{"{P2}@AL-ID":"r"}},"reached":{{}}}}"#))));
    assert!(!Ledger::apply_upsert(&s, &rec(r#"{"id":"b","parked":{}}"#)));
    assert!(!Ledger::apply_upsert(&s, &rec(r#"{"id":"b","parked":"x","reached":{}}"#)));
    // and a further identity's record never leaves
    l.note_parked(&s, "task-invite:t", &format!("{P2}@AL-ID"), "ob", T);
    assert!(l.take_sync().is_empty());
    assert!(Ledger::pot_state(&s).iter().all(|r| r.field("id").and_then(Json::str) != Some("task-invite:t")));
}
