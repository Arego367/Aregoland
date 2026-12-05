//! Attacks on the house sync roster (4007a, `core/src/cards/house/sync/roster.rs`):
//! what a hostile member or a stranger can put into a roster sync — a forged
//! device proof, bundle or child flag, eternal stamps, tombstones on the
//! founder or on me, a replayed old state, another member's wake choice,
//! forged rewards, over-long names and AL-IDs, a tombstone flood, a removed
//! device smuggled back as a sibling. Each asserts the safe outcome.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const NOW_ISO: &str = "2026-10-21T12:00:00.000Z";
const PAST: &str = "2026-10-20T12:00:00.000Z";
const OLDER: &str = "2026-10-19T12:00:00.000Z";
const OLDEST: &str = "2026-10-11T12:00:00.000Z";

/// One sync question with JSON arguments; the answer as a value.
fn q(op: &str, args: Value) -> Value {
    let r = rig();
    r.now.store(NOW, Ordering::SeqCst);
    let mut m = Map::new();
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), Value::String(v.to_string()));
    }
    match ask(&r, &json!({}), op, m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

fn devices(ids: &[&str]) -> Value {
    json!({ "accountId": "acc", "proof": "sig", "devices": ids.iter().map(|d| json!({ "deviceId": d })).collect::<Vec<_>>() })
}

fn local() -> Value {
    json!({
        "members": [
            { "deviceId": "f", "role": "founder", "roles": ["founder"], "joinedAt": OLDEST, "updatedAt": OLDEST, "memberDevices": devices(&["f", "f2"]) },
            { "deviceId": "me", "role": "guest", "joinedAt": OLDEST, "updatedAt": OLDEST, "memberDevices": devices(&["me", "me2"]) },
            { "deviceId": "k", "role": "guest", "joinedAt": OLDER, "updatedAt": PAST, "wake": "all", "wakeAt": PAST, "points": 12,
              "rewardAwards": [{ "id": "t1", "points": 5, "day": "2026-10-20" }] },
            { "deviceId": "g", "role": "guest", "joinedAt": OLDER, "updatedAt": OLDER },
        ],
        "removedMembers": [],
    })
}

fn roster(incoming: Value, opts: Option<Value>) -> Value {
    let mut a = json!({ "local": local(), "incoming": incoming, "founderId": "f", "selfDeviceId": "me" });
    if let Some(o) = opts {
        a["opts"] = o;
    }
    q("mergeSpaceRoster", a)
}

fn member<'a>(out: &'a Value, id: &str) -> Option<&'a Value> {
    out["members"].as_array().unwrap().iter().find(|m| m["deviceId"] == id)
}

/// A member's proof, bundles and child flag never come from the line — a
/// stranger cannot write his own device into someone's member entry.
#[test]
fn forged_proof_bundle_and_child_flag_are_cut() {
    for removed in [Some(json!([])), None] {
        let mut inc = json!({ "members": [
            { "deviceId": "g", "role": "guest", "updatedAt": NOW_ISO, "memberDevices": devices(&["g", "x"]), "signalBundle": { "k": "evil" }, "deviceBundles": { "x": {} }, "is_child": true },
            { "deviceId": "n", "role": "guest", "memberDevices": devices(&["n", "f"]), "is_child": true },
        ] });
        if let Some(r) = removed {
            inc["removedMembers"] = r;
        }
        let out = roster(inc, None);
        for id in ["g", "n"] {
            let m = member(&out, id).unwrap();
            for k in ["memberDevices", "signalBundle", "deviceBundles", "is_child"] {
                assert!(m.get(k).is_none(), "{id}.{k} came from the line: {m}");
            }
        }
        // The founder's own proof stays the local one.
        assert_eq!(member(&out, "f").unwrap()["memberDevices"], devices(&["f", "f2"]));
    }
}

/// Stamps in the far future are clamped to now: they cannot win every later
/// comparison, and a later removal still takes the member out.
#[test]
fn eternal_stamps_are_clamped() {
    let y9999 = "9999-12-31T23:59:59.999Z";
    let out = roster(json!({ "members": [{ "deviceId": "g", "role": "admin", "updatedAt": y9999, "joinedAt": y9999, "lastSeen": y9999, "wake": "muted", "wakeAt": y9999, "alId": "AL-G", "alIdAt": y9999, "displayName": "Ewig", "displayNameAt": y9999 }], "removedMembers": [] }), None);
    let g = member(&out, "g").unwrap();
    for k in ["updatedAt", "joinedAt", "lastSeen", "wakeAt", "alIdAt", "displayNameAt"] {
        assert_eq!(g[k], NOW_ISO, "{k}: {g}");
    }
    // A tombstone one minute later removes it again.
    let mut l = local();
    l["members"].as_array_mut().unwrap().retain(|m| m["deviceId"] != "g");
    l["members"].as_array_mut().unwrap().push(g.clone());
    let later = q("mergeSpaceRoster", json!({ "local": l, "incoming": { "members": [{ "deviceId": "f" }], "removedMembers": [{ "deviceId": "g", "removedAt": "2026-10-21T12:01:00.000Z" }] }, "founderId": "f", "selfDeviceId": "me" }));
    assert!(member(&later, "g").is_none(), "{later}");
    // A far-future tombstone is clamped too: a re-join after now beats it.
    let t = q("sanitizeRemovedMembers", json!({ "raw": [{ "deviceId": "g", "removedAt": y9999 }], "nowMs": NOW }));
    assert_eq!(t, json!([{ "deviceId": "g", "removedAt": NOW_ISO }]));
}

/// Tombstones on the founder, any of the founder's devices, my own member or
/// my second device are dropped — also with a forged body `founderId`
/// (the local founder ROLE guards), and an old sender's replacement cannot
/// drop them either.
#[test]
fn founder_and_me_survive_tombstones_and_replacement() {
    let tombs = json!(["f", "f2", "me", "me2", "g"].iter().map(|d| json!({ "deviceId": d, "removedAt": NOW_ISO })).collect::<Vec<_>>());
    for founder in [json!("f"), json!("x"), Value::Null] {
        let mut a = json!({ "local": local(), "incoming": { "members": [{ "deviceId": "k", "updatedAt": OLDEST }], "removedMembers": tombs }, "selfDeviceId": "me" });
        if !founder.is_null() {
            a["founderId"] = founder.clone();
        }
        let out = q("mergeSpaceRoster", a);
        assert!(member(&out, "f").is_some(), "founder {founder}: {out}");
        assert!(member(&out, "me").is_some(), "me {founder}: {out}");
        assert!(member(&out, "g").is_none(), "g stays removed: {out}");
        assert_eq!(member(&out, "f").unwrap()["memberDevices"], devices(&["f", "f2"]));
        assert_eq!(member(&out, "me").unwrap()["memberDevices"], devices(&["me", "me2"]));
        let left: Vec<&Value> = out["removedMembers"].as_array().unwrap().iter().map(|t| &t["deviceId"]).collect();
        assert_eq!(left, vec![&json!("g")]);
    }
    // The old sender (no tombstone field) lists only a stranger.
    let out = roster(json!({ "members": [{ "deviceId": "x", "role": "founder" }] }), None);
    assert!(member(&out, "f").is_some() && member(&out, "me").is_some(), "{out}");
}

/// A replayed older state of a member loses against the newer local one
/// (roles, name); the incoming stamps cannot move `joinedAt` back either.
#[test]
fn replayed_old_state_does_not_win() {
    let out = roster(json!({ "members": [{ "deviceId": "k", "role": "admin", "roles": ["admin"], "updatedAt": OLDEST, "joinedAt": OLDEST, "displayName": "Boss" }], "removedMembers": [] }), None);
    let k = member(&out, "k").unwrap();
    assert_eq!(k["role"], "guest");
    assert!(k.get("displayName").is_none());
    assert_eq!(k["joinedAt"], OLDER);
    assert_eq!(k["updatedAt"], PAST);
}

/// Another member cannot change my or anyone else's wake choice; the member
/// itself (any of its devices) and the founder (any of his) can.
#[test]
fn wake_choice_only_from_member_or_founder() {
    let inc = json!({ "members": [{ "deviceId": "k", "updatedAt": NOW_ISO, "wake": "muted", "wakeAt": NOW_ISO }], "removedMembers": [] });
    for (sender, muted) in [("g", false), ("", false), ("x", false), ("k", true), ("f2", true)] {
        let out = roster(inc.clone(), Some(json!({ "wakeSenderDeviceId": sender })));
        let k = member(&out, "k").unwrap();
        assert_eq!(k["wake"] == "muted", muted, "sender {sender:?}: {k}");
    }
    // The old sender's path holds the same gate.
    let out = q("mergeSpaceMembers", json!({ "existing": local()["members"], "incoming": [{ "deviceId": "k", "wake": "muted", "wakeAt": NOW_ISO }], "opts": { "wakeSenderDeviceId": "g" } }));
    assert_eq!(out[0]["wake"], "all");
}

/// Forged rewards: negative, non-finite, string points, a broken day, and a
/// known award id with more points change nothing; the balance stays local.
#[test]
fn forged_rewards_change_nothing() {
    let bad = json!([
        { "id": "neg", "points": -1000, "day": "2026-10-20" }, { "id": "s", "points": "50", "day": "2026-10-20" },
        { "id": "d", "points": 5, "day": "2026-10-20\n" }, { "id": "", "points": 5, "day": "2026-10-20" },
        { "id": "t1", "points": 999, "day": "2026-10-20" }, null, "x",
    ]);
    let none = q("mergeRewardAwardsOnly", json!({ "existing": local()["members"], "incoming": [{ "deviceId": "k", "rewardAwards": bad }] }));
    assert!(none.is_null(), "{none}");
    let out = roster(json!({ "members": [{ "deviceId": "k", "updatedAt": NOW_ISO, "points": 9999, "streak": 99, "rewardAwards": bad }], "removedMembers": [] }), None);
    let k = member(&out, "k").unwrap();
    assert_eq!(k["rewardAwards"], json!([{ "id": "t1", "points": 5, "day": "2026-10-20" }]));
    assert_eq!(k["points"], 12);
    assert!(k.get("streak").is_none());
    // A fractional award is floored.
    let got = q("mergeRewardAwardsOnly", json!({ "existing": local()["members"], "incoming": [{ "deviceId": "g", "rewardAwards": [{ "id": "a", "points": 2.9, "day": "2026-10-21" }] }] }));
    assert_eq!(got[3]["rewardAwards"], json!([{ "id": "a", "points": 2, "day": "2026-10-21" }]));
}

/// Over-long names and AL-IDs do not win by their own stamp, malformed AL-IDs
/// never enter (also for a member new here), and a tombstone flood is capped
/// at 500, the newest kept.
#[test]
fn over_long_values_and_floods_are_cut() {
    let out = roster(json!({ "members": [
        { "deviceId": "g", "updatedAt": OLDEST, "displayName": "N".repeat(300), "displayNameAt": NOW_ISO, "alId": "A".repeat(70), "alIdAt": NOW_ISO },
        { "deviceId": "n", "alId": "<script>", "alIdAt": NOW_ISO },
    ], "removedMembers": [] }), None);
    let g = member(&out, "g").unwrap();
    assert!(g.get("displayName").is_none() && g.get("alId").is_none(), "{g}");
    let n = member(&out, "n").unwrap();
    assert!(n.get("alId").is_none() && n.get("alIdAt").is_none(), "{n}");
    let flood: Vec<Value> = (0..600).map(|i| json!({ "deviceId": format!("z{i:04}"), "removedAt": aregoland_core::js::iso(NOW - (i + 1) * 60_000) })).collect();
    let out = roster(json!({ "members": [{ "deviceId": "g" }], "removedMembers": flood }), None);
    let t = out["removedMembers"].as_array().unwrap();
    assert_eq!(t.len(), 500);
    assert_eq!(t[0]["deviceId"], "z0000");
    assert_eq!(t[499]["deviceId"], "z0499");
}

/// A removed device cannot come back as another member's sibling, and an
/// empty roster's tombstones remove no one.
#[test]
fn removed_device_stays_out_and_empty_roster_says_nothing() {
    let mut l = local();
    l["members"][3]["memberDevices"] = devices(&["g", "k2"]);
    let out = q("mergeSpaceRoster", json!({ "local": l, "incoming": { "members": [{ "deviceId": "g" }], "removedMembers": [{ "deviceId": "k2", "removedAt": NOW_ISO }] }, "founderId": "f", "selfDeviceId": "me" }));
    assert_eq!(member(&out, "g").unwrap()["memberDevices"], devices(&["g"]));
    assert_eq!(out["removedMembers"][0]["deviceId"], "k2");
    let out = roster(json!({ "members": [], "removedMembers": [{ "deviceId": "k", "removedAt": NOW_ISO }, { "deviceId": "g", "removedAt": NOW_ISO }] }), None);
    assert_eq!(out["members"].as_array().unwrap().len(), 4);
    assert_eq!(out["removedMembers"], json!([]));
}

/// 5947: a plain member (or a guest, or a stranger) cannot take another member
/// off the roster by relaying a tombstone — not at a plain member, not at the
/// founder. Its own farewell still counts, the founder's and an allowed
/// sender's (`removalSenderMay`: admin / `removeMembers` / own device) every
/// tombstone, an unknown sender's none, and without the option (local
/// callers) the merge stays as before.
#[test]
fn tombstone_only_from_who_may_remove() {
    let tomb = |ids: &[&str]| json!({ "members": [{ "deviceId": "g", "updatedAt": OLDEST }], "removedMembers": ids.iter().map(|d| json!({ "deviceId": d, "removedAt": NOW_ISO })).collect::<Vec<_>>() });
    let at = |me: &str, incoming: Value, opts: Value| q("mergeSpaceRoster", json!({ "local": local(), "incoming": incoming, "founderId": "f", "selfDeviceId": me, "opts": opts }));
    let gone = |out: &Value| -> Vec<String> { out["removedMembers"].as_array().unwrap().iter().map(|t| t["deviceId"].as_str().unwrap().to_string()).collect() };
    for me in ["me", "f"] {
        // Plain member g relays a tombstone on k: refused, k stays.
        let out = at(me, tomb(&["k"]), json!({ "removalSenderDeviceId": "g", "removalSenderMay": false }));
        assert!(member(&out, "k").is_some(), "plain member's tombstone at {me}: {out}");
        assert!(gone(&out).is_empty(), "{out}");
        // A stranger (not on the roster) neither.
        let out = at(me, tomb(&["k"]), json!({ "removalSenderDeviceId": "x" }));
        assert!(member(&out, "k").is_some(), "stranger's tombstone at {me}: {out}");
        // An unknown sender: none at all, also its own.
        let out = at(me, tomb(&["k", "g"]), json!({ "removalSenderDeviceId": "" }));
        assert!(member(&out, "k").is_some() && gone(&out).is_empty(), "unknown sender at {me}: {out}");
        // g's own farewell (and only it) counts.
        let out = at(me, tomb(&["g", "k"]), json!({ "removalSenderDeviceId": "g" }));
        assert!(member(&out, "g").is_none() && member(&out, "k").is_some(), "own farewell at {me}: {out}");
        assert_eq!(gone(&out), vec!["g".to_string()]);
        // The founder, and the founder's second device, lay any tombstone.
        for f in ["f", "f2"] {
            let out = at(me, tomb(&["k"]), json!({ "removalSenderDeviceId": f }));
            assert!(member(&out, "k").is_none(), "founder {f} at {me}: {out}");
        }
        // A sender the caller judged allowed (admin / removeMembers / own device).
        let out = at(me, tomb(&["k"]), json!({ "removalSenderDeviceId": "g", "removalSenderMay": true }));
        assert!(member(&out, "k").is_none(), "allowed sender at {me}: {out}");
    }
    // A second device of the member lays the member's own farewell.
    let mut l = local();
    l["members"][3]["memberDevices"] = devices(&["g", "g2"]);
    let out = q("mergeSpaceRoster", json!({ "local": l, "incoming": tomb(&["g", "k"]), "founderId": "f", "selfDeviceId": "me", "opts": { "removalSenderDeviceId": "g2" } }));
    assert!(member(&out, "g").is_none() && member(&out, "k").is_some(), "{out}");
    // Local tombstones stay whoever sends.
    let mut l = local();
    l["removedMembers"] = json!([{ "deviceId": "z", "removedAt": PAST }]);
    let out = q("mergeSpaceRoster", json!({ "local": l, "incoming": tomb(&["k"]), "founderId": "f", "selfDeviceId": "me", "opts": { "removalSenderDeviceId": "g" } }));
    assert_eq!(out["removedMembers"], json!([{ "deviceId": "z", "removedAt": PAST }]));
    // No option: as before.
    let out = roster(tomb(&["k"]), None);
    assert!(member(&out, "k").is_none(), "{out}");
}

/// 5948 (the 2912w rule): a plain member or a stranger cannot write someone
/// into the roster — an unknown member comes only from the founder side, a
/// sender the caller judged allowed (admin / `inviteMembers` / own device), or
/// with its own verified grant; a re-join stamp from a plain sender counts only
/// up to that grant, so it cannot lift a tombstone either.
#[test]
fn member_added_only_by_who_may_add() {
    let inc = |extra: Value| json!({ "members": [{ "deviceId": "g", "updatedAt": OLDEST }, extra], "removedMembers": [] });
    let stranger = json!({ "deviceId": "s", "role": "guest", "joinedAt": PAST, "updatedAt": PAST });
    let at = |me: &str, incoming: Value, opts: Value| q("mergeSpaceRoster", json!({ "local": local(), "incoming": incoming, "founderId": "f", "selfDeviceId": me, "opts": opts }));
    for me in ["me", "f"] {
        // Plain member g brings a stranger: refused.
        let out = at(me, inc(stranger.clone()), json!({ "addSenderDeviceId": "g", "addSenderMay": false }));
        assert!(member(&out, "s").is_none(), "plain member's add at {me}: {out}");
        // A sender not on the roster, an unknown sender: neither.
        for s in ["x", ""] {
            let out = at(me, inc(stranger.clone()), json!({ "addSenderDeviceId": s }));
            assert!(member(&out, "s").is_none(), "sender {s:?} at {me}: {out}");
        }
        // An old payload (no tombstone field) from g: a union, nobody dropped, no stranger.
        let out = at(me, json!({ "members": [{ "deviceId": "g" }, stranger.clone()] }), json!({ "addSenderDeviceId": "g" }));
        assert!(member(&out, "s").is_none() && member(&out, "k").is_some(), "old payload at {me}: {out}");
        // The founder, its second device, an allowed sender add.
        for (s, may) in [("f", false), ("f2", false), ("g", true)] {
            let out = at(me, inc(stranger.clone()), json!({ "addSenderDeviceId": s, "addSenderMay": may }));
            assert!(member(&out, "s").is_some(), "sender {s} at {me}: {out}");
        }
        // A member carrying its own verified grant travels by gossip — joinedAt capped at the grant.
        let granted = json!({ "deviceId": "s", "joinedAt": NOW_ISO, "updatedAt": NOW_ISO });
        let out = at(me, inc(granted), json!({ "addSenderDeviceId": "g", "grantedAt": { "s": NOW - 86_400_000 } }));
        assert_eq!(member(&out, "s").map(|m| m["joinedAt"].clone()), Some(json!(PAST)), "granted at {me}: {out}");
    }
    // A tombstoned member re-stamped „now" by a plain member stays removed;
    // by the founder (a real re-join) it returns.
    let mut l = local();
    l["removedMembers"] = json!([{ "deviceId": "k", "removedAt": PAST }]);
    l["members"].as_array_mut().unwrap().remove(2);
    let back = json!({ "members": [{ "deviceId": "k", "joinedAt": NOW_ISO, "updatedAt": NOW_ISO }], "removedMembers": [] });
    for opts in [json!({ "addSenderDeviceId": "g" }), json!({ "addSenderDeviceId": "g", "grantedAt": { "k": NOW - 2 * 86_400_000 } })] {
        let out = q("mergeSpaceRoster", json!({ "local": l, "incoming": back, "founderId": "f", "selfDeviceId": "me", "opts": opts }));
        assert!(member(&out, "k").is_none(), "plain re-stamp lifted the tombstone: {out}");
    }
    let out = q("mergeSpaceRoster", json!({ "local": l, "incoming": back, "founderId": "f", "selfDeviceId": "me", "opts": { "addSenderDeviceId": "f" } }));
    assert!(member(&out, "k").is_some(), "founder re-join: {out}");
    // A known member's joinedAt from a plain sender without grant: the local anchor stays.
    let out = roster(json!({ "members": [{ "deviceId": "k", "joinedAt": NOW_ISO, "updatedAt": NOW_ISO }], "removedMembers": [] }), Some(json!({ "addSenderDeviceId": "g" })));
    assert_eq!(member(&out, "k").unwrap()["joinedAt"], json!(OLDER), "{out}");
    // First contact (no local roster): the admission gate's, everyone taken.
    let out = q("mergeSpaceRoster", json!({ "local": { "members": [] }, "incoming": inc(stranger.clone()), "founderId": "f", "selfDeviceId": "me", "opts": { "addSenderDeviceId": "g" } }));
    assert!(member(&out, "s").is_some(), "{out}");
    // No option: as before.
    let out = roster(inc(stranger), None);
    assert!(member(&out, "s").is_some(), "{out}");
}
