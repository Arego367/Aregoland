//! Card 6's signed roles under attack (4010c): forged, replayed, foreign and
//! over-long records against the receive gates, through the JSON face. The
//! real signed records come from the vector file (house-roles.json); the
//! signature checks are the core's own account card, as in the app.

use std::cell::Cell;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-roles.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

/// A record a case made (its answer).
fn made(doc: &Value, name: &str) -> Value {
    let c = doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"));
    serde_json::from_str(c["ret"].as_str().unwrap()).unwrap()
}

fn id(doc: &Value, who: &str) -> Value {
    doc["people"][who]["id"].clone()
}

/// Counts of what the core asked.
#[derive(Default)]
struct Asked {
    chain: Cell<usize>,
    approval: Cell<usize>,
}

/// One roles question; card 2's checks answered by the account card, a
/// retired key by `retired`.
fn roles(op: &str, args: Value, asked: &Asked, retired: &dyn Fn(&Value) -> bool) -> Value {
    let account = model();
    let m = model();
    let mut answers = Map::new();
    for _ in 0..64 {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("clock".into(), json!("1792584000000"));
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ "roles": q })).expect("the core answers");
        let Some(need) = done.get("need").filter(|_| done.is_object()) else {
            return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
        };
        for n in need.as_array().unwrap() {
            let a: Vec<Value> = n["args"].as_array().unwrap().clone();
            let named = |names: &[&str]| -> Map<String, Value> { names.iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect() };
            let ans = match n["fn"].as_str().unwrap() {
                "chain" => {
                    asked.chain.set(asked.chain.get() + 1);
                    let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"]);
                    q.insert("q".into(), json!("chain"));
                    q.insert("stored".into(), json!(true));
                    account.query(Card::Account, json!({ "cert": q })).unwrap()
                }
                "approval" => {
                    asked.approval.set(asked.approval.get() + 1);
                    let mut q = named(&["approval", "urkunde", "keys"]);
                    q.insert("q".into(), json!("approval"));
                    account.query(Card::Account, json!({ "founder": q })).unwrap()
                }
                "retired" => json!(retired(&serde_json::from_str(a[0].as_str().unwrap()).unwrap())),
                "dateParse" => Value::Null,
                f => panic!("{op}: unexpected need {f}"),
            };
            answers.insert(n["key"].as_str().unwrap().into(), ans);
        }
    }
    panic!("{op}: still asking")
}

fn no_retired(_: &Value) -> bool {
    false
}

fn with(v: &Value, k: &str, x: Value) -> Value {
    let mut o = v.as_object().unwrap().clone();
    o.insert(k.into(), x);
    Value::Object(o)
}

const NOW: f64 = 1_792_584_000_000.0;

#[test]
fn a_signature_never_carries_over_to_another_kind_of_record() {
    let doc = vectors();
    let (grant, del, mx) = (made(&doc, "grant: the founder makes a member admin"), made(&doc, "delegation: the founder to a role manager"), made(&doc, "matrix: the founder signs, admin switch on"));
    let a = Asked::default();
    // The grant's signature on a delegation, the delegation's on a matrix: the prefixes differ.
    let forged_del = with(&del, "account_signature", grant["account_signature"].clone());
    assert_eq!(roles("verifyRoleDelegation", json!({ "delegation": forged_del, "expected": { "spaceId": del["space_id"], "founderId": del["founder_id"] } }), &a, &no_retired), json!(false));
    let forged_mx = with(&mx, "account_signature", del["account_signature"].clone());
    let ex = json!({ "spaceId": mx["space_id"], "founderId": mx["founder_id"], "now": NOW, "customRoles": doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == "matrix: the founder signs, admin switch on").map(|c| serde_json::from_str::<Value>(c["args"]["args"].as_str().unwrap()).unwrap()["customRoles"].clone()).unwrap() });
    assert_eq!(roles("verifyRoleMatrixGrant", json!({ "grant": mx, "expected": ex.clone() }), &a, &no_retired), json!(true));
    assert_eq!(roles("verifyRoleMatrixGrant", json!({ "grant": forged_mx, "expected": ex }), &a, &no_retired), json!(false));
}

#[test]
fn a_delegate_cannot_hand_on_his_power_nor_sign_as_founder() {
    let doc = vectors();
    let del = made(&doc, "delegation: the founder to a role manager");
    let grant = made(&doc, "grant: the delegate gives a role");
    let a = Asked::default();
    let ex = json!({ "spaceId": grant["space_id"], "founderId": grant["founder_id"], "now": NOW });
    // A delegation „from" the delegate himself (his id as founder) does not stand.
    let own = with(&del, "founder_id", id(&doc, "D"));
    assert_eq!(roles("verifyRoleDelegation", json!({ "delegation": own, "expected": { "spaceId": del["space_id"], "founderId": id(&doc, "D") } }), &a, &no_retired), json!(false));
    // His grant without the issuer becomes a founder grant — the chain fails against the founder.
    let mut no_issuer = grant.as_object().unwrap().clone();
    no_issuer.remove("issuer_id");
    no_issuer.remove("delegation");
    assert_eq!(roles("verifyRoleGrant", json!({ "grant": no_issuer, "expected": ex.clone() }), &a, &no_retired), json!(false));
    // His grant with another delegate's delegation does not stand.
    let other = made(&doc, "delegation: both rights, ten days");
    assert_eq!(roles("verifyRoleGrant", json!({ "grant": with(&grant, "delegation", other), "expected": ex }), &a, &no_retired), json!(false));
}

#[test]
fn a_withdrawal_left_out_of_the_payload_still_holds_and_a_retired_key_hands_out_nothing() {
    let doc = vectors();
    let (del, revoke) = (made(&doc, "delegation: the founder to a role manager"), made(&doc, "delegation: a withdrawal"));
    let late = made(&doc, "grant: the delegate after the withdrawal");
    let a = Asked::default();
    let founder = del["founder_id"].clone();
    // The sender leaves the withdrawal out: the merge kept it, the gate knows it.
    let merged = roles("mergeRoleDelegations", json!({ "spaceId": del["space_id"], "founderId": founder, "local": [revoke.clone()], "incoming": [del.clone()] }), &a, &no_retired);
    assert_eq!(merged.as_array().unwrap().len(), 1);
    assert_eq!(merged[0]["capabilities"], json!([]));
    let ex = json!({ "spaceId": late["space_id"], "founderId": founder, "now": NOW, "knownDelegations": merged });
    assert_eq!(roles("verifyRoleGrant", json!({ "grant": late, "expected": ex }), &a, &no_retired), json!(false));
    // A new delegation signed with a retired account key is refused; its withdrawal still counts.
    let out = roles("mergeRoleDelegations", json!({ "spaceId": del["space_id"], "founderId": founder, "incoming": [del.clone()] }), &a, &|_| true);
    assert_eq!(out, json!([]));
    let out = roles("mergeRoleDelegations", json!({ "spaceId": del["space_id"], "founderId": founder, "incoming": [revoke] }), &a, &|_| true);
    assert_eq!(out.as_array().unwrap().len(), 1);
}

#[test]
fn a_flood_of_delegations_is_capped_before_any_check() {
    let doc = vectors();
    let del = made(&doc, "delegation: the founder to a role manager");
    let flood: Vec<Value> = (0..20_000).map(|i| with(&with(&del, "delegate_device_id", json!(format!("x{i}"))), "issued_at", json!(i))).collect();
    let a = Asked::default();
    let out = roles("mergeRoleDelegations", json!({ "spaceId": del["space_id"], "founderId": del["founder_id"], "incoming": flood }), &a, &no_retired);
    assert_eq!(out, json!([]));
    assert!(a.chain.get() <= 200, "{} chain checks", a.chain.get());
}

#[test]
fn a_hand_over_chain_is_capped_and_a_stranger_cannot_take_the_house() {
    let doc = vectors();
    let keys = doc["approvalKeys"].clone();
    let t = made(&doc, "hand-over: founder to the next");
    let stranger = made(&doc, "hand-over: a stranger hands over a house not his");
    let a = Asked::default();
    let flood: Vec<Value> = (0..5000).map(|i| with(&with(&t, "transferred_at", json!(i)), "account_signature", json!(format!("s{i}")))).collect();
    let out = roles("resolveIncomingFounderId", json!({ "args": { "spaceId": t["space_id"], "localFounderId": t["old_founder_id"], "incomingFounderId": t["new_founder_id"], "incomingChain": flood, "now": NOW, "approvalKeys": keys } }), &a, &no_retired);
    assert_eq!(out["changed"], json!(false));
    assert!(a.approval.get() <= 32, "{} approval checks", a.approval.get());
    // The stranger signed his own hand-over: no approval from us, not the founder.
    let out = roles("resolveIncomingFounderId", json!({ "args": { "spaceId": t["space_id"], "localFounderId": t["old_founder_id"], "incomingFounderId": stranger["new_founder_id"], "incomingTransfer": stranger, "now": NOW, "approvalKeys": keys } }), &a, &no_retired);
    assert_eq!(out["founderId"], t["old_founder_id"]);
}

#[test]
fn a_future_dated_record_is_refused_and_one_just_inside_the_tolerance_taken() {
    let doc = vectors();
    let grant = made(&doc, "grant: the founder makes a member admin");
    let at = grant["granted_at"].as_f64().unwrap();
    let a = Asked::default();
    let check = |now: f64| roles("verifyRoleGrant", json!({ "grant": grant, "expected": { "spaceId": grant["space_id"], "founderId": grant["founder_id"], "now": now } }), &a, &no_retired);
    assert_eq!(check(at - 5.0 * 60_000.0 - 1.0), json!(false));
    assert_eq!(check(at - 5.0 * 60_000.0), json!(true));
}

#[test]
fn a_foreign_house_or_a_matrix_changed_around_its_signature_never_comes_in() {
    let doc = vectors();
    let mx = made(&doc, "matrix: the founder signs, admin switch on");
    let a = Asked::default();
    let base = json!({ "spaceId": mx["space_id"], "founderId": mx["founder_id"], "now": NOW, "localCustomRoles": [] });
    let incoming = |roles_: Value, grant: Value| with(&with(&base, "incomingCustomRoles", roles_), "incomingGrant", grant);
    // One role more around the signed matrix.
    let extra = json!([{ "id": "evil", "name": "Evil", "permissions": { "manageRoles": true } }]);
    assert_eq!(roles("resolveIncomingRoleMatrix", json!({ "args": incoming(extra, mx.clone()) }), &a, &no_retired)["via"], json!("local"));
    // The same grant for another house.
    let other = with(&base, "spaceId", json!("space-anderes"));
    assert_eq!(roles("resolveIncomingRoleMatrix", json!({ "args": with(&with(&other, "incomingCustomRoles", json!([])), "incomingGrant", mx.clone()) }), &a, &no_retired)["via"], json!("local"));
    // A matrix of 201 roles has no canonical form.
    let big: Vec<Value> = (0..201).map(|i| json!({ "id": format!("r{i}") })).collect();
    assert_eq!(roles("canonicalRoleMatrix", json!({ "customRoles": big }), &a, &no_retired), Value::Null);
}

#[test]
fn a_stray_founder_role_never_survives_the_roster() {
    let doc = vectors();
    let f = id(&doc, "F");
    let members = json!([{ "deviceId": "m", "role": "founder", "roles": ["founder"] }, { "deviceId": f, "role": "guest" }]);
    let args = json!({ "founderId": f, "bestGrants": { "$map": [] }, "localById": { "$map": [["m", { "deviceId": "m", "roles": ["founder"] }]] } });
    let a = Asked::default();
    let out = roles("applyRosterRoles", json!({ "members": members, "args": args }), &a, &no_retired);
    assert_eq!(out[0]["roles"], json!(["guest"]));
    assert_eq!(out[1]["roles"], json!(["founder"]));
}

/// 5957: a role the founder gave itself (role manager, „Helfer") survives the
/// roster on every receiver — before, the founder was pinned to `founder`
/// alone, so a report to „Helfer" never went to the founder. Only the
/// founder's own grant counts; a delegate's grant never touches the founder.
#[test]
fn the_founder_keeps_a_role_it_gave_itself() {
    let doc = vectors();
    let f = id(&doc, "F");
    let members = json!([{ "deviceId": f, "role": "founder", "roles": ["founder"] }, { "deviceId": "b", "role": "Helfer", "roles": ["Helfer"] }]);
    let own = json!({ "v": 1, "target_device_id": f, "founder_id": f, "roles": ["founder", "Helfer"], "granted_at": 1 });
    let local = json!({ "$map": [["b", { "deviceId": "b", "roles": ["Helfer"] }]] });
    let a = Asked::default();
    let args = json!({ "founderId": f, "bestGrants": { "$map": [[f, own]] }, "localById": local });
    let out = roles("applyRosterRoles", json!({ "members": members, "args": args }), &a, &no_retired);
    assert_eq!(out[0]["roles"], json!(["founder", "Helfer"]));
    assert_eq!(out[0]["role"], json!("founder"));
    assert_eq!(out[0]["roleGrant"]["roles"], json!(["founder", "Helfer"]));
    assert_eq!(out[1]["roles"], json!(["Helfer"]));
    // The founder took the role back: the grant names `founder` alone and
    // still travels, so the newer removal reaches the others.
    let back = json!({ "v": 1, "target_device_id": f, "founder_id": f, "roles": ["founder"], "granted_at": 2 });
    let args = json!({ "founderId": f, "bestGrants": { "$map": [[f, back]] }, "localById": local });
    let out = roles("applyRosterRoles", json!({ "members": members, "args": args }), &a, &no_retired);
    assert_eq!(out[0]["roles"], json!(["founder"]));
    assert_eq!(out[0]["roleGrant"]["granted_at"], json!(2));
    // A delegate's grant for the founder adds nothing and does not stay.
    let delegate = json!({ "v": 1, "target_device_id": f, "founder_id": f, "issuer_id": "d", "roles": ["admin", "Helfer"], "granted_at": 3 });
    let args = json!({ "founderId": f, "bestGrants": { "$map": [[f, delegate]] }, "localById": local });
    let out = roles("applyRosterRoles", json!({ "members": members, "args": args }), &a, &no_retired);
    assert_eq!(out[0]["roles"], json!(["founder"]));
    assert!(out[0].get("roleGrant").is_none());
}
