//! Attacks on a house's room-task rewards (4013c,
//! `core/src/cards/house/room_rewards.rs`): the ledger reaches this device
//! through the house sync, so its entries may be forged — negative, unformed,
//! in the future, fifty thousand of them — and a booking may be replayed,
//! aimed at a member who is not my child, or sent from a device that knows no
//! child at all. None of it may raise a balance it should not, book twice, or
//! hang the device.

mod people_rig;

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const S: &str = "space-family";
const S2: &str = "space-club";
const F: &str = "f1f1f1f1f1f1f1f1f1f1f1f1";
const K: &str = "e5e5e5e5e5e5e5e5e5e5e5e5";
const K2: &str = "e6e6e6e6e6e6e6e6e6e6e6e6";
const G: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const X: &str = "9a9a9a9a9a9a9a9a9a9a9a9a";
const TODAY: &str = "2026-10-21";
const T0: i64 = 1_793_016_000_000;

/// The web's answers: K is my child (on the guardian's device), a day's start
/// is its UTC midnight for `YYYY-MM-DD`, else `NaN`.
fn answer(n: &Value, mine: &[&str]) -> Value {
    let arg: Value = serde_json::from_str(n["args"][0].as_str().unwrap_or("null")).unwrap();
    match n["fn"].as_str().unwrap() {
        "isMyChild" => json!(arg.as_str().is_some_and(|a| mine.contains(&a))),
        "dayMs" => {
            let d = arg.as_str().unwrap_or("");
            let b = d.as_bytes();
            if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
                return Value::Null;
            }
            let (Ok(y), Ok(m), Ok(dd)) = (d[0..4].parse::<i64>(), d[5..7].parse::<i64>(), d[8..10].parse::<i64>()) else { return Value::Null };
            if !(1..=12).contains(&m) || !(1..=28).contains(&dd) {
                return Value::Null;
            }
            let y2 = if m <= 2 { y - 1 } else { y };
            let era = y2.div_euclid(400);
            let yoe = y2 - era * 400;
            let doy = (153 * ((m + 9) % 12) + 2) / 5 + dd - 1;
            let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
            json!(days * 86_400_000)
        }
        other => panic!("asked {other}"),
    }
}

fn call(m: &mut AppModel, op: &str, args: Value, write: bool, mine: &[&str]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = Map::new();
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(T0.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else {
            return Ok(match v {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                other => other,
            });
        };
        for n in need.as_array().unwrap() {
            answers.insert(n["key"].as_str().unwrap().into(), answer(n, mine));
        }
    }
    panic!("{op}: still asking");
}

fn houses(r: &Rig, kid: Value) {
    let mut k = json!({ "deviceId": K, "role": "guest", "memberDevices": { "devices": [{ "deviceId": K2 }] } });
    for (key, v) in kid.as_object().unwrap() {
        k[key] = v.clone();
    }
    let h = json!([
        { "id": S, "template": "family", "members": [{ "deviceId": F, "role": "founder" }, k, { "deviceId": G, "role": "guest" }] },
        { "id": S2, "template": "club", "members": [{ "deviceId": G, "role": "founder" }] },
    ]);
    r.raw("aregoland_spaces", &json!(h.to_string()));
}

fn setup(kid: Value) -> Rig {
    let r = rig();
    r.now.store(T0, Ordering::SeqCst);
    houses(&r, kid);
    r
}

fn award(r: &mut Rig, who: Value, points: Value, occ: &str, me: &str, child: bool, mine: &[&str]) -> Value {
    call(&mut r.m, "awardRoomTaskCompletion", json!({ "spaceId": S, "assigneeIds": who, "rewardPoints": points, "occurrenceId": occ, "me": me, "child": child, "today": TODAY }), true, mine).unwrap()["awarded"].clone()
}

fn points(r: &mut Rig, mine: &[&str]) -> Value {
    call(&mut r.m, "getRewardBalance", json!({ "spaceId": S, "memberId": K, "today": TODAY }), false, mine).unwrap()["points"].clone()
}

/// A booking replayed, through a sibling device or a second time, counts once.
#[test]
fn a_replayed_booking_counts_once() {
    let mut r = setup(json!({}));
    assert_eq!(award(&mut r, json!([K]), json!(5), "o-1", F, false, &[K]), json!([K]));
    for _ in 0..100 {
        assert_eq!(award(&mut r, json!([K]), json!(5), "o-1", F, false, &[K]), json!([]));
        assert_eq!(award(&mut r, json!([K2]), json!(5), "o-1", F, false, &[K]), json!([]));
    }
    assert_eq!(points(&mut r, &[K]), json!(5));
}

/// Points only for whom this device knows as a child.
#[test]
fn a_foreign_child_gets_nothing() {
    let mut r = setup(json!({}));
    // My child yes, another member no — in one booking.
    assert_eq!(award(&mut r, json!([K, G, X]), json!(5), "o-1", F, false, &[K]), json!([K]));
    // A device that knows no child books nothing, not even in a family house.
    assert_eq!(award(&mut r, json!([K]), json!(5), "o-2", X, false, &[]), json!([]));
    // The child's own device books for itself only.
    assert_eq!(award(&mut r, json!([G, K]), json!(5), "o-3", K, true, &[]), json!([K]));
    // A child that is no member of the house.
    let other = call(&mut r.m, "awardRoomTaskCompletion", json!({ "spaceId": S2, "assigneeIds": [K], "rewardPoints": 5, "occurrenceId": "o-4", "me": F, "child": false, "today": TODAY }), true, &[K]).unwrap();
    assert_eq!(other["awarded"], json!([]));
    assert_eq!(points(&mut r, &[K]), json!(10));
    let g = call(&mut r.m, "getRewardBalance", json!({ "spaceId": S, "memberId": G, "today": TODAY }), false, &[K]).unwrap();
    assert_eq!(g["points"], json!(0));
}

/// Entries the ledger cannot count do not count; a day in the future does not lengthen the streak.
#[test]
fn a_forged_ledger_does_not_count() {
    let forged = json!([
        { "id": "a", "points": -1000, "day": TODAY }, { "id": "b", "points": "9999", "day": TODAY }, { "id": "c", "points": null, "day": TODAY },
        null, 7, "x", { "id": "d", "points": 3, "day": TODAY }, { "id": "e", "points": 2, "day": "2026-10-28" }, { "id": "f", "points": 2, "day": "2026-10-27" },
        { "id": "g", "points": 1, "day": 20261020 },
    ]);
    let mut r = setup(json!({ "rewardAwards": forged, "points": -50 }));
    let b = call(&mut r.m, "getRewardBalance", json!({ "spaceId": S, "memberId": K, "today": TODAY }), false, &[K]).unwrap();
    assert_eq!(b["points"], json!(8), "{b}");
    assert_eq!(b["streak"], json!(1), "{b}");
    // A booking with no number, zero, a negative or an infinite one books nothing.
    for p in [json!("5"), json!(0), json!(-3), json!(null), json!([5])] {
        assert_eq!(award(&mut r, json!([K]), p.clone(), "o-x", F, false, &[K]), json!([]), "{p}");
    }
}

/// Fifty thousand entries are summed in bounded time; three thousand
/// distinct days give a streak in bounded time.
#[test]
fn an_over_long_ledger_is_bounded() {
    let many: Vec<Value> = (0..50_000).map(|i| json!({ "id": format!("o-{i}"), "points": 1, "day": TODAY })).collect();
    let mut r = setup(json!({ "rewardAwards": many }));
    let t = Instant::now();
    assert_eq!(points(&mut r, &[K]), json!(50_000));
    // Booking against it: the ledger stays one entry longer, once.
    assert_eq!(award(&mut r, json!([K]), json!(5), "new", F, false, &[K]), json!([K]));
    assert_eq!(award(&mut r, json!([K]), json!(5), "new", F, false, &[K]), json!([]));
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
    // 3 000 distinct days ending today (each day of 28 per month, so every one is a real date).
    let mut days = Vec::new();
    'outer: for y in (2010..=2026).rev() {
        for m in (1..=12).rev() {
            for d in (1..=28).rev() {
                let day = format!("{y:04}-{m:02}-{d:02}");
                if day.as_str() > TODAY {
                    continue;
                }
                days.push(json!({ "id": day.clone(), "points": 1, "day": day }));
                if days.len() == 3000 {
                    break 'outer;
                }
            }
        }
    }
    let mut r = setup(json!({ "rewardAwards": days }));
    let t = Instant::now();
    let b = call(&mut r.m, "getRewardBalance", json!({ "spaceId": S, "memberId": K, "today": TODAY }), false, &[K]).unwrap();
    assert_eq!(b["points"], json!(3000));
    assert!(b["streak"].as_f64().unwrap() >= 1.0);
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
}

/// A broken house store throws where the web threw, and books nothing.
#[test]
fn a_broken_store_books_nothing() {
    let mut r = setup(json!({}));
    r.raw("aregoland_spaces", &json!(json!([{ "id": S, "template": "family", "members": [null, { "deviceId": K }] }]).to_string()));
    let e = call(&mut r.m, "getRewardBalance", json!({ "spaceId": S, "memberId": K, "today": TODAY }), false, &[K]);
    assert!(matches!(e, Err(CoreError::Refused("people-type-error"))), "{e:?}");
    let before = r.committed("aregoland_spaces");
    let e = call(&mut r.m, "awardRoomTaskCompletion", json!({ "spaceId": S, "assigneeIds": null, "rewardPoints": 5, "occurrenceId": "o", "me": F, "child": false, "today": TODAY }), true, &[K]);
    assert!(matches!(e, Err(CoreError::Refused("people-type-error"))), "{e:?}");
    assert_eq!(r.committed("aregoland_spaces"), before);
}
