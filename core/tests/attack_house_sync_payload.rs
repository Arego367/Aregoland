//! Attacks on what a house sync carries (4007a,
//! `core/src/cards/house/sync/payload.rs`): a child's ledger and day
//! configuration reaching someone outside its audience (a manager, a guest,
//! a member whose role is named like a parent's, a stranger), recipient ids
//! that only look like a member's, a stranger asking for an unlisted or a
//! listed house, a roster row of someone else that names my device and
//! carries a forged bundle for it, bundles for devices the proof does not
//! list, prototype names as device ids, over-long device lists and storage
//! pointers. Each asserts the safe outcome.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::Card;
use house_sync_rig::*;
use serde_json::{json, Map, Value};

const F: &str = "founder-dev";
const F2: &str = "founder-dev-2";
const A: &str = "admin-dev";
const G: &str = "guest-dev";
const K: &str = "child-dev";
const K2: &str = "child-dev-2";
const P: &str = "parent-dev";
const R: &str = "role-parent-dev";
const X: &str = "stranger-dev";

fn offer(id: &str, tag: &str) -> Value {
    json!({ "publicKeyJwk": { "kty": "EC", "x": tag }, "bundle": { "v": 1, "deviceId": id, "tag": tag } })
}

fn devices(ids: &[&str]) -> Value {
    json!({ "accountId": "acc", "devices": ids.iter().map(|d| json!({ "deviceId": d })).collect::<Vec<_>>() })
}

/// The web's answers: `own` (id → offer of mine), `roster` (id → checked
/// sibling offer), `guardians` (child → ids).
struct Web {
    own: Value,
    roster: Value,
    guardians: Value,
}

fn web() -> Web {
    Web { own: json!({ F: offer(F, "fresh") }), roster: json!({ F2: offer(F2, "checked") }), guardians: json!({ K: [P] }) }
}

/// One sync question with JSON arguments, answered from `w`; the answer as a value.
fn q(op: &str, args: Value, w: &Web) -> Value {
    let r = rig();
    r.now.store(1_792_584_000_000, Ordering::SeqCst);
    let mut base = Map::new();
    for (k, v) in args.as_object().unwrap() {
        base.insert(k.clone(), Value::String(v.to_string()));
    }
    let mut answers = Map::new();
    for _ in 0..8 {
        let mut a = base.clone();
        a.insert("q".into(), json!(op));
        a.insert("answers".into(), Value::Object(answers.clone()));
        let done = r.m.query(Card::House, json!({ "sync": a })).unwrap();
        let Some(need) = done.get("need").filter(|_| done.is_object()) else {
            return match done {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                v => v,
            };
        };
        for n in need.as_array().unwrap() {
            let id: String = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            let v = match n["fn"].as_str().unwrap() {
                "ownOffer" => w.own.get(&id).map_or(Value::Null, |o| Value::String(o.to_string())),
                "rosterOffer" => w.roster.get(&id).map_or(Value::Null, |o| Value::String(o.to_string())),
                "guardians" => w.guardians.get(&id).cloned().unwrap_or(json!([])),
                other => panic!("no rule {other}"),
            };
            answers.insert(n["key"].as_str().unwrap().to_string(), v);
        }
    }
    panic!("{op}: still asking")
}

fn members() -> Value {
    json!([
        { "deviceId": F, "role": "founder", "memberDevices": devices(&[F, F2]) },
        { "deviceId": A, "role": "admin", "roles": ["admin"] },
        { "deviceId": G, "role": "guest" },
        { "deviceId": K, "role": "guest", "roles": ["guest", "Kind"], "memberDevices": devices(&[K, K2]), "rewardAwards": [{ "taskId": "t", "points": 5 }] },
        { "deviceId": P, "role": "Eltern" },
        // A member whose role is NAMED like a parent's and who lists the
        // child's id among his own devices without the child's account proof
        // being his: he is a guest that wants the child's day.
        { "deviceId": R, "role": "Eltern", "roles": ["Eltern", "guardian"] },
    ])
}

fn space(visibility: &str) -> Value {
    json!({
        "id": "h", "name": "Schule", "founderId": F, "visibility": visibility, "members": members(),
        "removedMembers": [{ "deviceId": "gone" }], "roleDelegations": [{ "id": "d" }],
        "customRoles": [{ "name": "Eltern" }], "founderTransferChain": [{ "s": 1 }], "nodeGrants": [{ "n": 1 }],
        "attachmentCloudFolder": { "folderId": "f", "providers": [{ "position": 1, "provider": "s3" }] },
        "channels": [{ "id": "c", "public": true, "unreadCount": 3, "lastMessage": "secret" }],
        "reports": [{ "id": "r", "targetRoleId": "admin", "seen": true }],
    })
}

fn build(space: Value, rec: Value, me: &str) -> Value {
    let configs = json!([{ "childId": K, "spaceId": "h", "bus": "07:10" }]);
    let version = json!({ "version": 4, "lastChangedBy": A, "lastChangedRole": "admin", "lastChangedAt": "x" });
    let mut args = json!({ "space": space, "appearance": {}, "imageRefs": {}, "me": me, "templates": [{ "id": "t" }], "timetable": [{ "id": "e" }], "holidays": [], "configs": configs, "version": version });
    if !rec.is_null() {
        args["recipientId"] = rec;
    }
    q("buildSyncPayload", args, &web())
}

fn row<'a>(p: &'a Value, id: &str) -> Option<&'a Value> {
    p["members"].as_array().unwrap().iter().find(|m| m["deviceId"] == id)
}

/// A child's ledger and its day configuration reach the child, its known
/// guardian and my own devices — nobody else: not a manager, a guest, a
/// member whose role is named like a parent's, a stranger.
#[test]
fn a_childs_data_stays_in_its_audience() {
    for (rec, gets) in [(K, true), (K2, true), (P, true), (F, true), (F2, true), (A, false), (G, false), (R, false), (X, false)] {
        // (F/F2: this device and its sibling hold what I hold.)
        let p = build(space("private"), json!(rec), F);
        if rec == X {
            assert_eq!(p, Value::Null);
            continue;
        }
        let ledger = row(&p, K).unwrap().get("rewardAwards").is_some();
        let configs = p["childScheduleConfigs"].as_array().unwrap().len() == 1;
        assert_eq!((ledger, configs), (gets, gets), "recipient {rec}");
    }
    // On the child's own device (me = K) its sibling is mine: it gets it; a
    // guest still does not.
    assert!(row(&build(space("private"), json!(K2), K), K).unwrap().get("rewardAwards").is_some());
    assert!(row(&build(space("private"), json!(G), K), K).unwrap().get("rewardAwards").is_none());
    // A stranger of a listed house gets no roster at all, let alone a ledger.
    let p = build(space("public"), json!(X), F);
    assert_eq!(p["members"], json!([]));
    assert!(p.get("childScheduleConfigs").is_none());
}

/// An id that only looks like a member's (case, blanks, a number, empty,
/// absent) is a stranger: nothing of an unlisted house.
#[test]
fn look_alike_recipient_ids_get_nothing() {
    for rec in [json!(F.to_uppercase()), json!(format!(" {F}")), json!(format!("{F} ")), json!(""), json!(5), json!({ "deviceId": F }), json!([F]), Value::Null] {
        assert_eq!(build(space("private"), rec.clone(), F), Value::Null, "{rec}");
    }
}

/// A stranger asking for a listed house gets the shop window only: no
/// roster, no removal history, no role structure or delegations, no storage
/// pointer, no hand-over chain, no node grants, no task or timetable data,
/// no reports, and the version meta without the changer's name.
#[test]
fn a_stranger_gets_the_shop_window_only() {
    let p = build(space("public"), json!(X), F);
    let keys: Vec<&str> = p.as_object().unwrap().keys().map(String::as_str).collect();
    for k in ["roleDelegations", "attachmentCloudFolder", "founderTransferChain", "nodeGrants", "taskTemplates", "timetableEntries", "childScheduleConfigs", "visibility", "paidUntil", "roleMatrix"] {
        assert!(!keys.contains(&k), "{k} went to a stranger");
    }
    assert_eq!(p["members"], json!([]));
    assert_eq!(p["removedMembers"], json!([]));
    assert_eq!(p["reports"], json!([]));
    assert_eq!(p["customRoles"], json!([]));
    assert_eq!(p["versionMeta"]["lastChangedBy"], json!(""));
    assert_eq!(p["versionMeta"]["version"], json!(4));
    // The local view of a channel never travels, to anyone.
    let m = build(space("public"), json!(A), F);
    assert_eq!(m["channels"], json!([{ "id": "c", "public": true }]));
    assert_eq!(m["reports"], json!([{ "id": "r", "targetRoleId": "admin", "seen": true }]));
    // The guest list itself, over a member's payload: no members-only field.
    let g = q("guestSyncPayload", json!({ "full": m }), &web());
    for k in ["roleDelegations", "attachmentCloudFolder", "visibility", "taskTemplates", "childScheduleConfigs"] {
        assert!(g.get(k).is_none(), "{k} on the guest list");
    }
    assert_eq!(g["customRoles"], json!([]));
}

/// Someone else's roster row that names MY device and carries a bundle for
/// it: my fresh bundle goes out, never the forged one; a bundle for a device
/// the proof does not list never goes out; a row of a stranger account with
/// my id as its own gets my fresh offer, not its stored one.
#[test]
fn a_forged_bundle_for_my_device_is_not_passed_on() {
    let forged = offer(F, "forged");
    let m = json!({ "deviceId": "intruder", "memberDevices": devices(&["intruder", F]), "deviceBundles": { F: forged, "unlisted": offer("unlisted", "x") }, "signalBundle": offer("intruder", "own") });
    let out = q("memberBundleField", json!({ "m": m, "me": F }), &web());
    assert_eq!(out["deviceBundles"], json!({ F: offer(F, "fresh") }));
    assert_eq!(out["signalBundle"], offer("intruder", "own"));
    let m = json!({ "deviceId": F, "signalBundle": offer(F, "stale-or-forged") });
    assert_eq!(q("memberBundleField", json!({ "m": m, "me": F }), &web())["signalBundle"], offer(F, "fresh"));
    // Another account's row: only what it lists, and only under that id.
    let m = json!({ "deviceId": A, "memberDevices": devices(&[A, "a2"]), "deviceBundles": { "a2": offer("a2", "x"), "a3": offer("a3", "x") } });
    assert_eq!(q("memberBundleField", json!({ "m": m, "me": F }), &web())["deviceBundles"], json!({ "a2": offer("a2", "x") }));
}

/// Prototype names as device ids never become entries, and no proto write
/// leaks into the bundles that go out.
#[test]
fn prototype_names_as_device_ids_carry_nothing() {
    let ids = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"];
    let mut list = vec![A];
    list.extend(ids);
    let m = json!({ "deviceId": A, "memberDevices": devices(&list), "deviceBundles": serde_json::from_str::<Value>(r#"{"__proto__": {"x": 1}}"#).unwrap() });
    let out = q("memberBundleField", json!({ "m": m, "me": F }), &web());
    assert_eq!(out["deviceBundles"], json!({}));
    let m = json!({ "deviceId": A, "memberDevices": devices(&list) });
    assert_eq!(q("memberBundleField", json!({ "m": m, "me": F }), &web()), json!({}));
}

/// Over-long lists and values are cut: at most 16 other-device bundles per
/// row; a storage pointer with an over-long folder id or provider, or more
/// than 16 entries, passes nothing beyond the limits — and no secret field.
#[test]
fn over_long_lists_and_pointers_are_cut() {
    let ids: Vec<String> = (0..40).map(|i| format!("d{i:02}")).collect();
    let mut list: Vec<&str> = vec![A];
    list.extend(ids.iter().map(String::as_str));
    let bundles: Map<String, Value> = ids.iter().map(|d| (d.clone(), offer(d, "x"))).collect();
    let m = json!({ "deviceId": A, "memberDevices": devices(&list), "deviceBundles": bundles });
    let out = q("memberBundleField", json!({ "m": m, "me": F }), &web());
    assert_eq!(out["deviceBundles"].as_object().unwrap().len(), 16);
    assert!(out["deviceBundles"].get("d16").is_none());

    let s = |raw: Value| q("sanitizeAttachmentCloudFolder", json!({ "raw": raw }), &web());
    assert_eq!(s(json!({ "folderId": "f".repeat(201), "providers": [{ "position": 1, "provider": "s3" }] })), Value::Null);
    let long = "p".repeat(65);
    let mut providers: Vec<Value> = (0..30).map(|i| json!({ "position": 30 - i, "provider": format!("p{i}"), "secret": "key" })).collect();
    providers.insert(0, json!({ "position": 0, "provider": long }));
    let out = s(json!({ "folderId": "f", "providers": providers, "accessKey": "k" }));
    assert_eq!(out.as_object().unwrap().keys().collect::<Vec<_>>(), vec!["folderId", "providers"]);
    let got = out["providers"].as_array().unwrap();
    assert_eq!(got.len(), 15, "16 entries read, the over-long one dropped");
    assert!(got.iter().all(|p| p.as_object().unwrap().len() == 2 && p["provider"] != json!(long)));
    assert_eq!(got[0]["position"], json!(16));
}

/// A house record from another house id (a foreign house's state) with a
/// forged roster: the recipient decides by THIS record's roster only — a
/// member of nothing gets nothing, and the guest cut never carries the
/// roster even when the foreign record lists the stranger as founder.
#[test]
fn foreign_house_state_decides_nothing_for_a_stranger() {
    let mut foreign = space("private");
    foreign["id"] = json!("other-house");
    foreign["founderId"] = json!(X);
    assert_eq!(build(foreign.clone(), json!(X), F), Value::Null);
    foreign["visibility"] = json!("public");
    let p = build(foreign, json!(X), F);
    assert_eq!(p["members"], json!([]));
    assert!(p.get("roleDelegations").is_none());
    // The decision for a ready payload reads the roster handed over, not the payload.
    let d = q("syncPayloadForRecipient", json!({ "members": [{ "deviceId": F }], "visibility": "private", "recipientId": X }), &web());
    assert_eq!(d, Value::Null);
    let d = q("syncPayloadForRecipient", json!({ "members": [{ "deviceId": F, "memberDevices": devices(&[F, F2]) }], "visibility": "private", "recipientId": F2 }), &web());
    assert_eq!(d, json!("member"));
}
