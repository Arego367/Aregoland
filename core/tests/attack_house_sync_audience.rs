//! Attacks on the house sync's audience (4007a, `core/src/cards/house/sync/audience.rs`):
//! who may hold what of a house before a sync leaves this device, and what the
//! sender of a received sync may change here — a child's data asked for by a
//! manager, a look-alike role or a stranger, recipient ids that only look like
//! a member's, private posts/channels/rooms/reports for the wrong role, a
//! sender claiming the founder from the body, over-long ids. Each asserts the
//! safe outcome.

mod house_sync_rig;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

const FOUNDER: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ADMIN: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const TEACHER: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const PARENT: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const CHILD: &str = "e5e5e5e5e5e5e5e5e5e5e5e5";
const CHILD2: &str = "e6e6e6e6e6e6e6e6e6e6e6e6";
const ELTERN: &str = "f7f7f7f7f7f7f7f7f7f7f7f7";
const STRANGER: &str = "9999999999999999999999ff";

fn members() -> Value {
    json!([
        { "deviceId": FOUNDER, "role": "founder", "roles": ["founder"] },
        { "deviceId": ADMIN, "role": "admin", "roles": ["admin"] },
        { "deviceId": TEACHER, "role": "Lehrer", "roles": ["Lehrer", "guest"] },
        { "deviceId": PARENT, "role": "guest" },
        { "deviceId": CHILD, "role": "guest", "roles": ["guest", "Kind"],
          "memberDevices": { "accountId": "kid", "devices": [{ "deviceId": CHILD }, { "deviceId": CHILD2 }] } },
        // A member who named his role like a guardian's — a name is no guardianship.
        { "deviceId": ELTERN, "role": "Eltern", "roles": ["Eltern"] },
    ])
}

/// One question; `guardians` = the web's answer (child id → device ids).
fn q(op: &str, args: Value) -> Value {
    let st = json!({ "guardians": json!({ CHILD: [PARENT] }).to_string() });
    let mut m = Map::new();
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), Value::String(v.to_string()));
    }
    match ask(&rig(), &st, op, m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

fn ids(v: &Value, key: &str) -> Vec<String> {
    v.as_array().unwrap().iter().map(|x| x[key].as_str().unwrap_or("").to_string()).collect()
}

/// A child's day settings (OGS end, bus time) go to the child's devices and
/// its guardian — never to a manager, a look-alike role or a stranger.
#[test]
fn child_configs_reach_only_child_and_guardian() {
    let configs = json!([{ "childId": CHILD, "spaceId": "s", "ogsUntil": "15:00", "bus": "07:10" }]);
    let got = |rec: &str| q("filterChildConfigsForRecipient", json!({ "configs": configs, "recipientId": rec, "members": members(), "myDeviceId": FOUNDER }));
    for rec in [CHILD, CHILD2, PARENT] {
        assert_eq!(got(rec).as_array().unwrap().len(), 1, "{rec} lost the child's own data");
    }
    for rec in [ADMIN, TEACHER, ELTERN, STRANGER, ""] {
        assert_eq!(got(rec), json!([]), "a child's data reached {rec}");
    }
    for rec in [ADMIN, ELTERN, STRANGER] {
        let may = q("mayReceiveChildData", json!({ "childId": CHILD, "recipientId": rec, "members": members(), "myDeviceId": FOUNDER }));
        assert_eq!(may, json!(false), "{rec} may receive the child's data");
    }
}

/// A recipient that is no member of this roster (a guessed id, a device of
/// no one, an id one character off a member's) gets no roster at all and
/// only what is public.
#[test]
fn stranger_and_lookalike_ids_get_no_roster() {
    for rec in [STRANGER, "a1a1a1a1a1a1a1a1a1a1a1a", "A1A1A1A1A1A1A1A1A1A1A1A1", " a1a1a1a1a1a1a1a1a1a1a1a1"] {
        let roster = q("filterMembersForRecipient", json!({ "members": members(), "recipientId": rec }));
        assert_eq!(roster, json!([]), "roster went to {rec:?}");
        let posts = q("filterPostsForRecipient", json!({ "posts": [{ "id": "pub", "public": true }, { "id": "t", "readRoles": ["Lehrer"] }, { "id": "m" }], "recipientId": rec, "members": members() }));
        assert_eq!(ids(&posts, "id"), vec!["pub"], "{rec:?} saw a member post");
    }
}

/// A private channel and a post for one role never reach a member without
/// that role, and a report goes only to its target role.
#[test]
fn role_bound_content_stays_with_the_role() {
    let channels = json!([{ "id": "c-l", "readRoles": ["Lehrer"] }, { "id": "c-a", "readRoles": ["admin"] }, { "id": "c-g", "isGlobal": true }]);
    let ch = q("filterChannelsForRecipient", json!({ "channels": channels, "recipientId": PARENT, "members": members() }));
    assert!(!ids(&ch, "id").iter().any(|c| c == "c-l" || c == "c-a"), "role channel reached a parent: {ch}");
    let reports = json!([{ "id": "r1", "targetRoleId": "admin", "reporterId": PARENT, "preview": "x" }, { "id": "r2", "targetRoleId": "Lehrer" }]);
    let r = q("filterReportsForRecipient", json!({ "reports": reports, "recipientId": ELTERN, "members": members() }));
    assert_eq!(r, json!([]), "reports reached the wrong role");
    let r = q("filterReportsForRecipient", json!({ "reports": reports, "recipientId": TEACHER, "members": members() }));
    assert_eq!(ids(&r, "id"), vec!["r2"]);
}

/// The org tree shows its rooms to the house's members — but never to a
/// stranger, and a room's role-bound channel only to that role.
#[test]
fn rooms_stay_in_the_house_and_channels_with_the_role() {
    let rooms = json!([{ "id": "r-a", "spaceId": "s", "name": "Klasse 1", "memberIds": [TEACHER, PARENT],
        "channels": [{ "id": "c1", "isGlobal": true }, { "id": "c-l", "readRoles": ["Lehrer"] }], "createdAt": "2026-09-01T10:00:00.000Z" }]);
    let got = |rec: &str| q("filterRoomsForRecipient", json!({ "rooms": rooms, "recipientId": rec, "members": members(), "founderId": FOUNDER }));
    assert_eq!(got(STRANGER), json!([]), "a stranger saw the house's rooms");
    for rec in [ELTERN, PARENT] {
        let r = got(rec);
        assert_eq!(ids(&r[0]["channels"], "id"), vec!["c1"], "a role channel reached {rec}: {r}");
    }
    assert_eq!(ids(&got(TEACHER)[0]["channels"], "id"), vec!["c1", "c-l"]);
}

/// The sender's rights come from THIS device's roster: a stranger, or a
/// member who only claims the founder in the body, is a guest and may change
/// nothing a role does not grant.
#[test]
fn forged_sender_gets_no_authority() {
    let auth = |sender: &str, roster: Value| {
        q("spaceSyncSenderAuthority", json!({ "input": { "senderDeviceId": sender, "members": roster, "founderId": FOUNDER, "myDeviceId": ADMIN, "customRoles": [] } }))
    };
    let a = auth(STRANGER, members());
    assert_eq!((a["founder"].clone(), a["admin"].clone(), a["self"].clone(), a["role"].clone()), (json!(false), json!(false), json!(false), json!("guest")));
    for field in ["identity", "channels", "schedule", "tags"] {
        assert_eq!(q("spaceSyncSenderMay", json!({ "auth": a, "field": field })), json!(false), "stranger may change {field}");
    }
    // The parent's body says he is the founder — the roster here does not.
    let a = auth(PARENT, members());
    assert_eq!(a["founder"], json!(false));
    assert_eq!(q("spaceSyncSenderMay", json!({ "auth": a, "field": "channels" })), json!(false));
    // The founder's second device is founder only when THIS roster lists it.
    let a = auth("a1a1a1a1a1a1a1a1a1a1a1ff", members());
    assert_eq!(a["founder"], json!(false));
}

/// Over-long ids and a flood of entries change nothing: no match, no data.
#[test]
fn over_long_ids_match_nothing() {
    let long = "a".repeat(100_000);
    let got = q("filterMembersForRecipient", json!({ "members": members(), "recipientId": long }));
    assert_eq!(got, json!([]));
    let configs: Vec<Value> = (0..2000).map(|i| json!({ "childId": format!("{i:024}") })).collect();
    let got = q("filterChildConfigsForRecipient", json!({ "configs": configs, "recipientId": long, "members": members(), "myDeviceId": FOUNDER }));
    assert_eq!(got, json!([]));
}

/// 4699x: a house appointment shut to its people (`visibleToAll: false`) goes
/// whole only to its author and its people (a sibling device counts); every
/// other recipient — the founder and admin too — gets a stub without title or
/// people, a stub is never passed on, and the receiving device keeps neither.
#[test]
fn a_hidden_house_appointment_stays_with_its_people() {
    let termin = json!({ "id": "t1", "badge": "event", "authorId": TEACHER, "title": "Elterngespräch", "eventDate": "2026-11-20",
        "visibleToAll": false, "people": [CHILD] });
    let open = json!({ "id": "t2", "badge": "event", "authorId": TEACHER, "title": "Sommerfest", "eventDate": "2026-11-21", "visibleToAll": true });
    let posts = json!([termin, open, { "id": "s1", "badge": "event", "hide": true }]);
    let got = |rec: &str| q("filterPostsForRecipient", json!({ "posts": posts, "recipientId": rec, "members": members() }));
    for rec in [TEACHER, CHILD, CHILD2] {
        let p = got(rec);
        assert_eq!(p[0]["title"], json!("Elterngespräch"), "{rec} lost the whole appointment: {p}");
        assert_eq!(ids(&p, "id"), vec!["t1", "t2"], "a stub was passed on to {rec}");
    }
    for rec in [FOUNDER, ADMIN, PARENT] {
        let p = got(rec);
        assert_eq!(p[0], json!({ "id": "t1", "badge": "event", "hide": true }), "{rec} got more than the stub: {p}");
    }
    assert_eq!(got(ADMIN)[1]["title"], json!("Sommerfest"));
    // Kept after a merge: the stub and a hidden one not mine go, mine stays.
    let kept = |me: &str| q("keepPostsForMe", json!({ "posts": posts, "me": me, "members": members() }));
    assert_eq!(ids(&kept(ADMIN), "id"), vec!["t2"]);
    assert_eq!(ids(&kept(CHILD2), "id"), vec!["t1", "t2"]);
    // A post without the field stays as every older post.
    let old = json!([{ "id": "o", "badge": "event", "authorId": TEACHER, "title": "Alt" }]);
    assert_eq!(ids(&q("filterPostsForRecipient", json!({ "posts": old, "recipientId": TEACHER, "members": members() })), "id"), vec!["o"]);
}
