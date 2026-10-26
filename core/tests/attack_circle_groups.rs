//! Attacks on card 11's circle groups (3893a). The member lists decide who
//! passes the unknown-sender wall and whose word a group carries; the meta's
//! founder binding decides which list heals a forged mirror — so: a group id
//! that moved away or that I removed does not come back through a write; the
//! rollback stamp only grows and a stamp from the future counts as none; a
//! proof about another group or older than the kept one replaces nothing; the
//! handover chain only grows, a fork keeps what is here; my own device's sync
//! state can neither drop the binding nor claim a stamp; a co-member is vouched
//! only by an owner I know in a group I still stand in; the old `admin` is a
//! member; the old kind's owner role comes only from the sender's own entry; my
//! name never stands in a list a blocked member reads; hostile stored shapes
//! are refused as JavaScript threw, never panic. The wire refuses what it does
//! not know.

mod people_rig;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;

const G1: &str = "group-00112233445566778899aabb";
const G2: &str = "fg-0a0b0c0d0e0f";
const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const C1: &str = "c3c3c3c3c3c3";
const C2: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const STRANGER: &str = "e5e5e5e5e5e5";
const T: i64 = 1_792_584_000_000;

fn ask(r: &Rig, q: Value) -> Result<Value, CoreError> {
    r.m.query(Card::Circle, json!({ "groups": q }))
}

fn act(r: &mut Rig, a: Value) -> Result<Value, CoreError> {
    r.m.act(Card::Circle, json!({ "groups": a }))
}

fn meta(r: &Rig, id: &str) -> Value {
    match ask(r, json!({ "q": "meta", "id": id })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    }
}

fn members(r: &Rig, id: &str) -> Vec<Value> {
    serde_json::from_str(ask(r, json!({ "q": "members", "id": id })).unwrap().as_str().unwrap()).unwrap()
}

fn save_meta(r: &mut Rig, m: Value) -> Value {
    let keys: Vec<String> = m.as_object().unwrap().keys().cloned().collect();
    act(r, json!({ "op": "saveMeta", "meta": m.to_string(), "keys": keys })).unwrap()
}

fn proof(group: &str, at: i64) -> Value {
    json!({ "v": 1, "group_id": group, "founder_member_id": C1, "members_digest": "d", "issued_at": at, "founder_account_key_jwk": { "kty": "EC", "x": "x", "y": "y" }, "sig": format!("s{at}") })
}

fn link(from: &str, to: &str, at: i64, key: &str) -> Value {
    json!({ "v": 1, "group_id": G1, "from_member_id": from, "to_member_id": to, "issued_at": at, "account_key_jwk": { "kty": "EC", "x": key, "y": "y" }, "sig": format!("h{at}") })
}

fn at_rig() -> Rig {
    let r = rig();
    r.now.store(T, Ordering::SeqCst);
    r
}

#[test]
fn a_moved_or_removed_id_does_not_come_back() {
    let mut r = at_rig();
    for (moved, removed) in [(true, false), (false, true)] {
        let a = act(&mut r, json!({ "op": "saveMembers", "id": G1, "members": json!([{ "deviceId": C1 }]).to_string(), "moved": moved, "removed": removed, "me": "" })).unwrap();
        assert_eq!(a["done"], json!(false));
        let keys = ["id", "name", "createdAt"];
        let a = act(&mut r, json!({ "op": "saveMeta", "meta": json!({ "id": G1, "name": "n", "createdAt": "c" }).to_string(), "keys": keys, "moved": moved, "removed": removed })).unwrap();
        assert_eq!(a["done"], json!(false));
    }
    let g = json!({ "id": G1, "name": "n", "updatedAt": "2026-10-21T12:00:00.000Z", "members": [] }).to_string();
    assert_eq!(act(&mut r, json!({ "op": "apply", "group": g, "moved": true, "mayJoin": true })).unwrap(), json!({ "ok": false }));
    // Not yet allowed to come into being here: deferred, nothing written.
    assert_eq!(act(&mut r, json!({ "op": "apply", "group": g, "mayJoin": false })).unwrap()["defer"], json!(true));
    assert_eq!(r.committed("aregoland_group_meta"), None);
    assert_eq!(r.committed("aregoland_group_members"), None);
    // A list that still stands may change while the move runs.
    r.raw("aregoland_group_members", &json!(json!({ G1: [{ "deviceId": C2 }] }).to_string()));
    let a = act(&mut r, json!({ "op": "saveMembers", "id": G1, "members": json!([{ "deviceId": C1 }]).to_string(), "moved": true, "me": "" })).unwrap();
    assert_eq!(a["done"], json!(true));
}

#[test]
fn the_rollback_stamp_only_grows_and_the_future_counts_as_none() {
    let mut r = at_rig();
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": proof(G1, T - 10_000), "founderProofAt": T - 10_000 }));
    // A lower stamp, a stamp from the future, a stamp that is no number.
    for at in [json!(T - 99_000), json!(T + 3_600_000), json!("9999999999999"), json!(null)] {
        save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProofAt": at }));
        assert_eq!(meta(&r, G1)["founderProofAt"], json!(T - 10_000), "{at}");
    }
    // A rebuild from the wire drops neither the proof nor the stamp.
    save_meta(&mut r, json!({ "id": G1, "name": "umbenannt", "createdAt": "c" }));
    let m = meta(&r, G1);
    assert_eq!(m["founderProof"]["issued_at"], json!(T - 10_000));
    assert_eq!(m["founderProofAt"], json!(T - 10_000));
}

#[test]
fn a_proof_about_another_group_or_older_replaces_nothing() {
    let mut r = at_rig();
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": proof(G1, T - 10_000) }));
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": proof(G2, T) }));
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": proof(G1, T - 20_000) }));
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": json!("forged") }));
    assert_eq!(meta(&r, G1)["founderProof"], proof(G1, T - 10_000));
    // The remembered proof follows the same rule: an older genuine proof
    // re-sent by a member does not swap the forwarded one back.
    let v = json!({ "kind": "accept", "ownerMemberId": C1, "attested": true, "heals": true, "proof": proof(G1, T - 30_000) });
    act(&mut r, json!({ "op": "remember", "id": G1, "verdict": v.to_string() })).unwrap();
    assert_eq!(meta(&r, G1)["founderProof"], proof(G1, T - 10_000));
    // A refused verdict stores nothing.
    let v = json!({ "kind": "reject", "proof": proof(G1, T) });
    assert_eq!(act(&mut r, json!({ "op": "remember", "id": G1, "verdict": v.to_string() })).unwrap(), json!({ "done": false }));
}

#[test]
fn the_handover_chain_only_grows_and_a_fork_keeps_what_is_here() {
    let mut r = at_rig();
    let one = link(C1, C2, T - 5_000, "k");
    let mut p = proof(G1, T - 5_000);
    p["owner_handover"] = json!([one]);
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": p }));
    // Same link, other key (a P-256 signature does not bind its key, 2950ah): a fork.
    let mut forked = proof(G1, T);
    forked["owner_handover"] = json!([link(C1, C2, T - 5_000, "other"), link(C2, STRANGER, T, "k")]);
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": forked }));
    assert_eq!(meta(&r, G1)["founderProof"]["owner_handover"], json!([one]));
    // A newer proof without the chain does not drop it.
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "founderProof": proof(G1, T) }));
    assert_eq!(meta(&r, G1)["founderProof"]["owner_handover"], json!([one]));
    // The same for the old kind's chain beside the meta.
    save_meta(&mut r, json!({ "id": G2, "name": "n", "createdAt": "c", "ownerHandover": [one] }));
    save_meta(&mut r, json!({ "id": G2, "name": "n", "createdAt": "c", "ownerHandover": [] }));
    assert_eq!(meta(&r, G2)["ownerHandover"], json!([one]));
    // A handed-over group: the founder's list no longer heals it.
    assert_eq!(ask(&r, json!({ "q": "chained", "id": G1 })).unwrap(), json!(true));
    assert_eq!(ask(&r, json!({ "q": "handedOver", "id": G1 })).unwrap(), json!(json!([C1]).to_string()));
}

#[test]
fn my_other_device_can_neither_drop_the_binding_nor_claim_a_stamp() {
    let mut r = at_rig();
    save_meta(&mut r, json!({ "id": G1, "name": "n", "createdAt": "c", "updatedAt": "2026-10-21T11:00:00.000Z", "founderProof": proof(G1, T - 10_000), "founderProofAt": T - 10_000, "arrival": { "by": C1, "byContact": true } }));
    let g = json!({ "id": G1, "name": "neu", "updatedAt": "2099-01-01T00:00:00.000Z", "founderProofAt": T + 50_000, "arrival": { "by": STRANGER }, "members": [{ "deviceId": C2 }] });
    let a = act(&mut r, json!({ "op": "apply", "group": g.to_string(), "mayJoin": true })).unwrap();
    assert_eq!(a, json!({ "need": "readmit" }));
    act(&mut r, json!({ "op": "apply", "group": g.to_string(), "mayJoin": true, "readmitted": true })).unwrap();
    let m = meta(&r, G1);
    assert_eq!(m["name"], json!("neu"));
    assert_eq!(m["founderProof"], proof(G1, T - 10_000));
    assert_eq!(m["founderProofAt"], json!(T - 10_000));
    assert_eq!(m["arrival"]["by"], json!(C1));
    // Its members win (1380ac) — but an older state wins nothing.
    assert_eq!(members(&r, G1), vec![json!({ "deviceId": C2, "role": "member" })]);
    let old = json!({ "id": G1, "name": "alt", "updatedAt": "2000-01-01T00:00:00.000Z", "members": [] });
    assert_eq!(act(&mut r, json!({ "op": "apply", "group": old.to_string(), "mayJoin": true, "readmitted": true })).unwrap(), json!({ "ok": false }));
    // A state of the wrong shape is no state.
    for bad in [json!(null), json!({ "id": G1, "name": "n", "updatedAt": "x", "members": [null] }), json!({ "id": "", "name": "n", "updatedAt": "x", "members": [] })] {
        assert_eq!(act(&mut r, json!({ "op": "apply", "group": bad.to_string(), "mayJoin": true, "readmitted": true })).unwrap(), json!({ "ok": false }));
    }
}

#[test]
fn a_co_member_is_vouched_only_by_a_known_owner_of_a_group_i_am_in() {
    let mut r = at_rig();
    r.raw("aregoland_group_members", &json!(json!({
        "group-a": [{ "deviceId": STRANGER, "role": "owner" }, { "deviceId": C2 }, { "deviceId": ME }],
        "group-b": [{ "deviceId": C1, "role": "owner" }, { "deviceId": C2 }],
        "group-c": [{ "deviceId": C1, "role": "owner" }, { "deviceId": C2 }, { "deviceId": ME }],
    }).to_string()));
    r.raw("aregoland_group_meta", &json!(json!({ "group-c": { "id": "group-c", "membershipEndedAt": "2026-10-21T00:00:00.000Z" } }).to_string()));
    let vouched = |r: &Rig| ask(r, json!({ "q": "vouched", "device": C2, "mine": [ME], "known": [C1] })).unwrap();
    // a: owner unknown; b: I am not in it; c: my membership ended.
    assert_eq!(vouched(&r), json!(false));
    // The core asks only about the groups the device stands in.
    let need = ask(&r, json!({ "q": "vouched", "device": C2 })).unwrap();
    assert!(need["need"].as_array().unwrap().contains(&json!(ME)));
    // Hearsay of a member makes no owner: an `admin` is a member.
    r.raw("aregoland_group_members", &json!(json!({ "group-a": [{ "deviceId": C1, "role": "admin" }, { "deviceId": C2 }, { "deviceId": ME }] }).to_string()));
    assert_eq!(vouched(&r), json!(false));
    assert_eq!(members(&r, "group-a")[0]["role"], json!("member"));
    r.raw("aregoland_group_members", &json!(json!({ "group-a": [{ "deviceId": C1, "role": "owner" }, { "deviceId": C2 }, { "deviceId": ME }] }).to_string()));
    assert_eq!(vouched(&r), json!(true));
    assert_eq!(ask(&r, json!({ "q": "vouched", "device": "", "mine": [ME], "known": [C1] })).unwrap(), json!(false));
    let _ = &mut r;
}

#[test]
fn the_old_kind_takes_the_owner_role_only_from_the_sender() {
    let r = at_rig();
    let wire = json!([{ "deviceId": STRANGER, "role": "owner" }, { "deviceId": ME, "role": "owner" }, { "deviceId": C1, "role": "owner" }]).to_string();
    let q = |senders: Value| json!({ "q": "mirror", "members": wire, "verdict": "{\"kind\":\"unbound\"}", "me": ME, "myName": "Ich", "judged": true, "senders": senders, "may": true });
    let list = ask(&r, q(json!([C1]))).unwrap();
    let roles: Vec<Value> = list["list"].as_array().unwrap().iter().map(|e| serde_json::from_str::<Value>(e["text"].as_str().unwrap()).unwrap()["role"].clone()).collect();
    assert_eq!(roles, vec![json!("member"), json!("member"), json!("owner")]);
    // A signed verdict names the owner; the wire's roles count for nothing.
    let v = json!({ "kind": "accept", "ownerMemberId": C1, "attested": true, "proof": proof(G1, T) }).to_string();
    let list = ask(&r, json!({ "q": "mirror", "members": wire, "verdict": v, "me": ME, "myName": "Ich", "judged": false })).unwrap();
    let roles: Vec<Value> = list["list"].as_array().unwrap().iter().map(|e| serde_json::from_str::<Value>(e["text"].as_str().unwrap()).unwrap()["role"].clone()).collect();
    assert_eq!(roles, vec![json!("member"), json!("member"), json!("owner")]);
}

#[test]
fn my_name_never_stands_in_a_list_a_blocked_member_reads() {
    let mut r = at_rig();
    let list = json!([{ "deviceId": ME, "role": "owner", "displayName": "Ich" }, { "deviceId": STRANGER }]).to_string();
    let a = act(&mut r, json!({ "op": "saveMembers", "id": G1, "members": list, "me": ME })).unwrap();
    // The core asks before it writes.
    assert!(a["need"].is_string());
    assert_eq!(r.committed("aregoland_group_members"), None);
    act(&mut r, json!({ "op": "saveMembers", "id": G1, "members": list, "me": ME, "may": false, "name": "Ich" })).unwrap();
    assert_eq!(members(&r, G1)[0]["displayName"], json!(""));
    // Through the mirror too: me added nameless.
    let q = json!({ "q": "mirror", "members": json!([{ "deviceId": STRANGER }]).to_string(), "verdict": "{\"kind\":\"unbound\"}", "me": ME, "myName": "Ich", "judged": false, "may": false });
    let l = ask(&r, q).unwrap();
    let me: Value = serde_json::from_str(l["list"][1]["text"].as_str().unwrap()).unwrap();
    assert_eq!(me, json!({ "deviceId": ME, "displayName": "", "role": "member" }));
}

#[test]
fn hostile_stored_shapes_are_refused_never_a_panic() {
    let mut r = at_rig();
    for (key, value) in [
        ("aregoland_group_members", "null"),
        ("aregoland_group_members", "{\"group-x\":\"text\"}"),
        ("aregoland_group_members", "{\"group-x\":[null]}"),
        ("aregoland_group_meta", "null"),
    ] {
        r.raw(key, &json!(value));
        for q in [json!({ "q": "members", "id": "group-x" }), json!({ "q": "any", "device": C1 }), json!({ "q": "rosterName", "device": C1 }), json!({ "q": "ids" }), json!({ "q": "state" }), json!({ "q": "vouched", "device": C1, "mine": [], "known": [] })] {
            match ask(&r, q.clone()) {
                Ok(_) | Err(CoreError::Refused("people-type-error")) => {}
                Err(e) => panic!("{key}={value} {q}: {e}"),
            }
        }
        r.raw(key, &Value::Null);
    }
    // A prototype name is no group: it reads a function, as JavaScript did.
    r.raw("aregoland_group_members", &json!("{}"));
    for id in ["toString", "constructor"] {
        assert!(matches!(ask(&r, json!({ "q": "members", "id": id })), Err(CoreError::Refused("people-type-error"))), "{id}");
    }
    let a = act(&mut r, json!({ "op": "saveMembers", "id": "__proto__", "members": "[]", "me": "" })).unwrap();
    assert_eq!(a["done"], json!(true));
    assert_eq!(r.committed("aregoland_group_members").as_deref(), Some("{}"));
    // Group traffic is read off the inner type only.
    for (t, want) in [("{\"_t\":\"group_msg\"}", true), ("{\"_t\":\"chat\"}", false), ("[{\"_t\":\"group_msg\"}]", false), ("kaputt", false)] {
        assert_eq!(ask(&r, json!({ "q": "traffic", "text": t })).unwrap(), json!(want), "{t}");
    }
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let mut r = at_rig();
    assert!(act(&mut r, json!({ "op": "nope", "id": G1 })).is_err());
    assert!(ask(&r, json!({ "q": "nope" })).is_err());
    assert!(ask(&r, json!({ "q": "members", "id": G1, "extra": 1 })).is_err());
    assert!(act(&mut r, json!({ "op": "saveMembers", "id": G1, "members": "[]", "moved": "ja" })).is_err());
    assert!(act(&mut r, json!({ "op": "saveMembers", "id": G1, "members": "kein json" })).is_err());
}
