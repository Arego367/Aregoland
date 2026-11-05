//! Attacks on the house chat's unread mark and the report that travels on
//! its own (4014c, `core/src/cards/house/chat_unread.rs`). Message and
//! channel times come from other members' clocks; a report message comes
//! from any member, past a soft block. A forged time must not silence a
//! channel for good or light it for good, an old mark must not relight what
//! was read, and a report must not be taken under someone else's name, into
//! another house, twice, or by the hundred.

mod people_rig;

use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_793_000_000_000;
const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const P: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const X: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
const S: &str = "space-1";

fn call(m: &mut AppModel, op: &str, args: Value, write: bool, now: i64) -> Result<Value, CoreError> {
    let mut q = Map::new();
    q.insert(if write { "op" } else { "q" }.into(), json!(op));
    q.insert("clock".into(), json!(now.to_string()));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
    Ok(match v {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    })
}

fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms.rem_euclid(1000))
}

fn unseen(r: &mut Rig, last: i64, now: i64) -> Value {
    call(&mut r.m, "channelHasUnseen", json!({ "channel": { "id": "c1", "lastMessageTime": iso(last) } }), false, now).unwrap()
}

/// A mark from a clock in the year 2999 cannot silence the channel for good.
#[test]
fn a_far_future_mark_does_not_silence_a_channel() {
    let mut r = rig();
    call(&mut r.m, "markChannelRead", json!({ "channelId": "c1", "upTo": "2999-01-01T00:00:00.000Z" }), true, NOW).unwrap();
    let at = call(&mut r.m, "channelReadAt", json!({ "channelId": "c1" }), false, NOW).unwrap();
    assert_eq!(at, json!(NOW + 600_000));
    // An hour later a real message lights it.
    assert_eq!(unseen(&mut r, NOW + 3_600_000, NOW + 3_600_000), json!(true));
    // A stored mark from before the clamp is overwritten, not kept.
    r.raw("aregoland_space_chat_read", &json!(json!({ "c2": "2999-01-01T00:00:00.000Z" }).to_string()));
    call(&mut r.m, "markChannelRead", json!({ "channelId": "c2", "upTo": iso(NOW) }), true, NOW).unwrap();
    assert_eq!(call(&mut r.m, "channelReadAt", json!({ "channelId": "c2" }), false, NOW).unwrap(), json!(NOW));
}

/// A channel time far ahead lights nothing, and an old mark relights nothing.
#[test]
fn forged_and_replayed_times_change_nothing() {
    let mut r = rig();
    call(&mut r.m, "seedChannelRead", json!({ "channels": [{ "id": "c1", "lastMessageTime": iso(NOW) }] }), true, NOW).unwrap();
    assert_eq!(unseen(&mut r, NOW + 86_400_000 * 365, NOW), json!(false));
    call(&mut r.m, "markChannelRead", json!({ "channelId": "c1", "upTo": iso(NOW + 60_000) }), true, NOW + 60_000).unwrap();
    for back in [1, 60_000, 86_400_000] {
        call(&mut r.m, "markChannelRead", json!({ "channelId": "c1", "upTo": iso(NOW - back) }), true, NOW + 60_000).unwrap();
    }
    assert_eq!(call(&mut r.m, "channelReadAt", json!({ "channelId": "c1" }), false, NOW + 60_000).unwrap(), json!(NOW + 60_000));
    assert_eq!(unseen(&mut r, NOW, NOW + 60_000), json!(false));
    // A known gap is a no whatever the times say; a channel never seen is not lit.
    call(&mut r.m, "noteChannelGap", json!({ "channelId": "c1", "hasGap": true }), true, NOW).unwrap();
    assert_eq!(unseen(&mut r, NOW - 86_400_000, NOW + 60_000), json!(true));
    assert_eq!(call(&mut r.m, "channelHasUnseen", json!({ "channel": { "id": "never", "lastMessageTime": iso(NOW) } }), false, NOW).unwrap(), json!(false));
}

fn house(r: &Rig) {
    let spaces = json!([{ "id": S, "founderId": ME, "members": [
        { "deviceId": ME, "role": "founder" }, { "deviceId": P, "role": "member" }, { "deviceId": X, "role": "guest" },
    ] }, { "id": "space-2", "members": [{ "deviceId": P, "role": "founder" }, { "deviceId": "zz", "role": "member" }] }]);
    r.raw("aregoland_spaces", &json!(spaces.to_string()));
}

fn report(id: &str, o: Value) -> Value {
    let mut r = json!({ "id": id, "spaceId": S, "targetRoleId": "founder", "reporterId": P, "reason": "spam", "createdAt": "2026-11-05T10:00:00.000Z" });
    for (k, v) in o.as_object().unwrap() {
        r[k] = v.clone();
    }
    r
}

fn take(r: &mut Rig, reports: Vec<Value>, sender: &str, env: &str, space: &str) -> usize {
    let msg = json!({ "kind": "space-report", "space_id": space, "reports": reports, "versionMeta": { "version": -1 } });
    let out = call(&mut r.m, "applyIncomingSpaceReportRecord", json!({ "message": msg, "envelopeSpaceId": env, "senderId": sender, "myDeviceId": ME }), true, NOW).unwrap();
    out.as_array().unwrap().len()
}

/// A report under another member's name, into another house, or from a stranger is not taken.
#[test]
fn a_forged_report_is_refused() {
    let mut r = rig();
    house(&r);
    assert_eq!(take(&mut r, vec![report("r-1", json!({ "reporterId": X }))], P, S, S), 0, "as someone else");
    assert_eq!(take(&mut r, vec![report("r-2", json!({ "spaceId": "space-2" }))], P, S, S), 0, "for another house");
    assert_eq!(take(&mut r, vec![report("r-3", json!({ "reporterId": "zz" }))], "zz", S, S), 0, "from a stranger here");
    assert_eq!(take(&mut r, vec![report("r-4", json!({}))], P, "space-2", S), 0, "through another envelope");
    assert_eq!(take(&mut r, vec![report("r-5", json!({}))], P, "space-9", "space-9"), 0, "a house I do not have");
    // The real one, and anonymous.
    assert_eq!(take(&mut r, vec![report("r-6", json!({}))], P, S, S), 1);
    let mut anon = report("r-7", json!({}));
    anon.as_object_mut().unwrap().remove("reporterId");
    assert_eq!(take(&mut r, vec![anon], X, S, S), 1);
}

/// A report replayed is taken once; more than twenty at once are not taken at all.
#[test]
fn replays_and_floods_are_bounded() {
    let mut r = rig();
    house(&r);
    assert_eq!(take(&mut r, vec![report("r-1", json!({}))], P, S, S), 1);
    for _ in 0..50 {
        assert_eq!(take(&mut r, vec![report("r-1", json!({ "reason": "other" }))], P, S, S), 0);
    }
    assert_eq!(take(&mut r, (0..21).map(|i| report(&format!("f-{i}"), json!({}))).collect(), P, S, S), 0);
    assert_eq!(take(&mut r, (0..20).map(|i| report(&format!("g-{i}"), json!({}))).collect(), P, S, S), 20);
    // Five hundred channels seeded and counted in bounded time (a house has
    // tens; each lookup in the stored maps is still linear — see card 6 7c).
    let chans: Vec<Value> = (0..500).map(|i| json!({ "id": format!("c{i}"), "lastMessageTime": iso(NOW) })).collect();
    let t = Instant::now();
    call(&mut r.m, "seedChannelRead", json!({ "channels": chans.clone() }), true, NOW).unwrap();
    assert_eq!(call(&mut r.m, "countUnseenChannels", json!({ "channels": chans }), false, NOW).unwrap(), json!(0));
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
}
