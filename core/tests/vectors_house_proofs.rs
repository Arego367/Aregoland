//! The house cloud's signed forms against the web app's vectors
//! (house-proofs.json, 3835cp card 10; writer
//! `scripts/native-shared/vectors/house-proofs.ts`, written before the web ran
//! them on the core): every proof, grant and folder policy the app made is
//! checked by the core with the app's answer for every bent copy; the
//! drafts, the marker store, the incoming and combined lists and the
//! forwarding answers are the same.

use std::sync::Arc;

use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-proofs.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new(now: i64) -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) });
        Rig { m, store }
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseProofs": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Cloud, json!({ "houseProofs": a })).unwrap()
    }
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_else(|| panic!("no text: {v}"))
}

/// The app's text of a value, or none for `null`.
fn opt(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

#[test]
fn proofs_drafts_and_canonical_values() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    let me = s(&v["me"]);
    for c in v["values"].as_array().unwrap() {
        let q = json!({ "houseProofs": { "q": "canonicalValue", "value": c["json"] } });
        if s(&c["text"]).contains("\\ud800") {
            // A member name with half a surrogate pair has no canonical form on the core (3835cp).
            assert!(r.m.query(Card::Cloud, q).is_err(), "half a pair in a member name is refused");
            continue;
        }
        assert_eq!(r.ask(q["houseProofs"].clone()), c["canonical"], "canonical of {}", c["text"]);
    }
    for c in v["write"].as_array().unwrap() {
        let got = r.ask(json!({ "q": "verifyWrite", "record": c["record"], "spaceId": c["spaceId"], "kind": c["kind"], "now": c["now"] }));
        let want = if c["ret"] == "null" { Value::Null } else { c["ret"].clone() };
        assert_eq!(got, want, "write proof: {}", c["name"]);
    }
    for c in v["writeDrafts"].as_array().unwrap() {
        let ok = r.ask(json!({ "q": "writeDraftOk", "record": c["record"], "kind": c["kind"] }));
        assert_eq!(ok, json!(c["ret"] != "null"), "write draft: {}", c["name"]);
    }
    for c in v["create"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "verifyCreate", "record": c["record"], "spaceId": c["spaceId"], "kind": c["kind"] })), c["ret"], "creation proof: {}", c["name"]);
    }
    for c in v["createDrafts"].as_array().unwrap() {
        let ok = r.ask(json!({ "q": "createDraftOk", "record": c["record"], "kind": c["kind"], "me": me }));
        assert_eq!(ok, json!(c["ret"] != "null"), "creation draft: {}", c["name"]);
    }
    for c in v["deletes"].as_array().unwrap() {
        let e = &c["expected"];
        let q = json!({ "q": "verifyDelete", "proof": c["proof"], "spaceId": e["spaceId"], "kind": e.get("kind"), "recordId": e.get("recordId"), "now": e["now"] });
        assert_eq!(r.ask(q), c["ret"], "delete proof: {}", c["name"]);
    }
    for c in v["deleteDrafts"].as_array().unwrap() {
        let a: Value = serde_json::from_str(s(&c["args"])).unwrap();
        let q = json!({ "q": "deleteDraftOk", "spaceId": a["spaceId"], "kind": a["kind"], "recordId": a["recordId"], "deletedAt": a["deletedAt"] });
        assert_eq!(r.ask(q), json!(c["ret"] != "null"), "delete draft: {}", c["name"]);
        if c["ret"] != "null" {
            let p: Value = serde_json::from_str(s(&c["ret"])).unwrap();
            let check = json!({ "q": "verifyDelete", "proof": c["ret"], "spaceId": p["space_id"], "now": v["now"] });
            assert_eq!(r.ask(check), json!(true), "the app's delete proof holds: {}", c["name"]);
        }
    }
}

#[test]
fn delegation_grants() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    assert_eq!(r.ask(json!({ "q": "verifyGrant", "grant": v["grant"], "founderFits": true })), json!(true));
    for c in v["grantVerify"].as_array().unwrap() {
        // The adapter's answer to the expected founder: an id equal to the grant's founder.
        let g: Value = serde_json::from_str(s(&c["grant"])).unwrap();
        let fits = c["founder"].as_str().is_some_and(|f| !f.is_empty() && g.get("founder_id").and_then(Value::as_str) == Some(f));
        assert_eq!(r.ask(json!({ "q": "verifyGrant", "grant": c["grant"], "founderFits": fits })), c["ret"], "grant: {}", c["name"]);
    }
    assert_eq!(r.ask(json!({ "q": "verifyGrant", "grant": v["grant"], "founderFits": v["grantByFunction"]["fits"] })), json!(true));
    assert_eq!(r.ask(json!({ "q": "verifyGrant", "grant": v["grant"], "founderFits": v["grantByFunction"]["refuses"] })), json!(false));
    for c in v["grantDrafts"].as_array().unwrap() {
        let a: Value = serde_json::from_str(s(&c["args"])).unwrap();
        let made: Value = serde_json::from_str(s(&c["ret"])).unwrap();
        let caps: Vec<Value> = a["capabilities"].as_array().unwrap().clone();
        let d = r.ask(json!({ "q": "grantDraft", "spaceId": made["space_id"], "grantee": made["grantee_device_id"], "caps": caps, "ttlDays": a.get("ttlDays"), "now": v["now"] }));
        let body: Value = serde_json::from_str(s(&d["body"])).unwrap();
        for k in ["space_id", "grantee_device_id", "capabilities", "issued_at", "expires_at"] {
            assert_eq!(body[k], made[k], "grant draft {}: {k}", c["name"]);
        }
        assert_eq!(r.ask(json!({ "q": "verifyGrant", "grant": c["ret"], "founderFits": true })), json!(true), "the app's grant holds: {}", c["name"]);
        assert_eq!(d["canonical"], r.ask(json!({ "q": "grantCanonical", "grant": c["ret"] })));
    }
    for c in v["usable"].as_array().unwrap() {
        let q = json!({ "q": "grantUsable", "grant": c["grant"], "spaceId": c["spaceId"], "grantee": c["grantee"], "cap": c["cap"], "now": c["now"] });
        assert_eq!(r.ask(q), c["ret"], "usable: {}", c["name"]);
    }
}

#[test]
fn folder_marker_and_signed_policies() {
    let v = vectors();
    let mut r = Rig::new(v["now"].as_i64().unwrap());
    let (space, me) = (s(&v["space"]), s(&v["me"]));
    let key = |folder: &str| aregoland_core::doors::families::AREGOLAND_SPACE_FOLDER_SHARE_.key(&format!("{space}:{folder}"));
    for c in v["markers"].as_array().unwrap() {
        r.store.put(&key("fo-m"), s(&c["text"]).as_bytes()).unwrap();
        let got = r.ask(json!({ "q": "marker", "spaceId": space, "folderId": "fo-m" }));
        assert_eq!(opt(&got), if c["ret"] == "null" { None } else { opt(&c["ret"]) }, "marker: {}", c["name"]);
    }
    r.act(json!({ "op": "clearMarker", "spaceId": space, "folderId": "fo-m" }));
    assert_eq!(r.ask(json!({ "q": "marker", "spaceId": space, "folderId": "fo-m" })), Value::Null);
    assert_eq!(v["markerMissing"], "null");

    for c in v["shareDrafts"].as_array().unwrap() {
        let a: Value = serde_json::from_str(s(&c["args"])).unwrap();
        let founder = a.get("founderId").and_then(Value::as_str).unwrap_or(me);
        let folder = a.get("folderId").and_then(Value::as_str).unwrap_or("fo-1");
        // A founder that is not this device (and no sibling persona) gets nothing — the adapter's check.
        let d = if founder != me {
            Value::Null
        } else {
            let text = |k: &str| a.get(k).map(|x| Value::String(x.to_string()));
            let now = a.get("issuedAt").cloned().unwrap_or(v["now"].clone());
            r.ask(json!({ "q": "shareDraft", "spaceId": space, "folderId": folder, "founderId": founder, "mode": a["mode"].as_str().unwrap_or("?"),
                "roles": text("roles"), "members": text("memberDeviceIds"), "previous": a.get("previousIssuedAt"), "now": now }))
        };
        if c["ret"] == "null" {
            assert_eq!(d, Value::Null, "share draft: {}", c["name"]);
            continue;
        }
        let made: Value = serde_json::from_str(s(&c["ret"])).unwrap();
        let body: Value = serde_json::from_str(s(&d["body"])).unwrap();
        for k in ["space_id", "folder_id", "founder_id", "issued_at", "mode", "roles", "member_device_ids"] {
            assert_eq!(body[k], made[k], "share draft {}: {k}", c["name"]);
        }
        assert_eq!(d["canonical"], r.ask(json!({ "q": "shareCanonical", "policy": c["ret"] })), "share canonical: {}", c["name"]);
    }
    for c in v["shareVerify"].as_array().unwrap() {
        let e: Value = serde_json::from_str(s(&c["expected"])).unwrap();
        let q = json!({ "q": "shareVerify", "policy": c["policy"], "spaceId": e["spaceId"], "founderId": e.get("founderId"), "now": e["now"] });
        assert_eq!(r.ask(q), c["ret"], "share verify: {}", c["name"]);
    }
    for c in v["incoming"].as_array().unwrap() {
        let at = r.ask(json!({ "q": "shareCandidates", "spaceId": space, "founderId": c["founderId"], "local": c["local"], "incoming": c["incoming"] }));
        let inc: Value = serde_json::from_str(s(&c["incoming"])).unwrap();
        let list: Vec<Value> = at.as_array().unwrap().iter().map(|i| inc[i.as_u64().unwrap() as usize].clone()).collect();
        let kept: Vec<Value> = list
            .into_iter()
            .filter(|p| r.ask(json!({ "q": "shareVerify", "policy": p.to_string(), "spaceId": space, "founderId": c["founderId"], "now": v["now"] })) == json!(true))
            .collect();
        let want: Vec<Value> = serde_json::from_str(s(&c["ret"])).unwrap();
        assert_eq!(kept, want, "incoming: {}", c["name"]);
    }
    for c in v["combine"].as_array().unwrap() {
        let at = r.ask(json!({ "q": "shareCombine", "local": c["local"], "accepted": c["accepted"], "spaceId": space }));
        let local: Value = serde_json::from_str(s(&c["local"])).unwrap();
        let accepted: Value = serde_json::from_str(s(&c["accepted"])).unwrap();
        let all: Vec<Value> = local.as_array().cloned().unwrap_or_default().into_iter().chain(accepted.as_array().cloned().unwrap_or_default()).collect();
        let got: Vec<Value> = at.as_array().unwrap().iter().map(|i| all[i.as_u64().unwrap() as usize].clone()).collect();
        let want: Vec<Value> = serde_json::from_str(s(&c["ret"])).unwrap();
        assert_eq!(got, want, "combine: {}", c["name"]);
    }
    for c in v["forward"].as_array().unwrap() {
        let folder = s(&c["folder"]);
        match c["marker"].as_str() {
            Some(m) if m != "null" => r.store.put(&key(folder), m.as_bytes()).unwrap(),
            _ => r.store.remove(&key(folder)).unwrap(),
        }
        let base = json!({ "spaceId": space, "folderId": folder, "list": c["policies"] });
        let with = |q: &str, extra: Value| {
            let mut o = base.clone();
            o["q"] = json!(q);
            for (k, x) in extra.as_object().unwrap() {
                o[k] = x.clone();
            }
            r.ask(o)
        };
        assert_eq!(with("shareForward", json!({ "requester": c["requester"], "roles": c["roles"] })), c["allowed"], "forward: {}", c["name"]);
        assert_eq!(with("shareRestricted", json!({})), c["restricted"], "restricted: {}", c["name"]);
        let at = r.ask(json!({ "q": "shareNewest", "list": c["policies"], "spaceId": space, "folderId": folder }));
        let list: Value = serde_json::from_str(s(&c["policies"])).unwrap();
        let newest = at.as_u64().map(|i| list[i as usize].clone()).unwrap_or(Value::Null);
        let want: Value = serde_json::from_str(s(&c["newest"])).unwrap();
        assert_eq!(newest, want, "newest: {}", c["name"]);
        r.store.remove(&key(folder)).unwrap();
    }
    // What the founder's device published verifies on the core.
    for c in v["publish"].as_array().unwrap() {
        let list: Value = serde_json::from_str(c["policies"].as_str().unwrap_or("null")).unwrap();
        for p in list.as_array().into_iter().flatten() {
            let q = json!({ "q": "shareVerify", "policy": p.to_string(), "spaceId": space, "founderId": me, "now": v["now"] });
            assert_eq!(r.ask(q), json!(true), "published policy holds after: {}", c["name"]);
        }
    }
}
