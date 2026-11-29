//! The account card's identity places part (cover 4455 piece 5456) against
//! the web app's vectors (account-identity-places.json; writer
//! `scripts/native-shared/vectors/account-identity-places.ts`, written before
//! the web asked the core): every step goes through card 2's JSON face as the
//! adapters (`identities/resolver.ts`, `item-identity.ts`,
//! `hidden-identities.ts`, `kreis-identity.ts`, `identity-place.ts`,
//! `one-view.ts`, `identity-contacts.ts`, `unused-profile.ts`) ask it, with
//! the facts the step recorded as handed in (`in`), and what the adapter makes
//! of the core's answer must be the web's answer — or its throw. The contact
//! store's writes must be the very bytes the web stored.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-identity-places.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    AppModel::new(cx)
}

/// A recorded JSON text as a value (through the core's own parser: lone surrogates).
fn parse(t: &Value) -> Value {
    t.as_str().map_or(Value::Null, |s| Jv::parse(s).expect("a recorded JSON text").to_value())
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn idx(v: &Value) -> usize {
    v.as_u64().expect("a position") as usize
}

struct Face {
    m: AppModel,
}

impl Face {
    fn ask(&self, q: &str, mut body: Value) -> Result<Value, CoreError> {
        body["q"] = json!(q);
        self.m.query(Card::Account, json!({ "identityPlaces": body }))
    }
}

/// The adapter's `{ …: undefined }` members dropped as `JSON.stringify` drops them.
fn defined(v: &Value, keys: &[&str]) -> Value {
    let mut m = Map::new();
    for k in keys {
        if let Some(x) = v.get(*k) {
            m.insert((*k).to_string(), x.clone());
        }
    }
    Value::Object(m)
}

#[test]
fn identity_places_vectors() {
    let v = vectors();
    let f = Face { m: model() };
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let mut prior = json!({ "store": {} });
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("identity places {} step {i} {}", sc["name"], st["op"]);
            let ret = parse(&st["ret"]);
            let throws = st["ret"].get("throws").is_some();
            let input = &st["in"];
            let here = input.get("here").map(parse).unwrap_or(Value::Null);
            let keys = |i: usize| here["keys"][i].clone();
            match st["op"].as_str().unwrap() {
                "for" => {
                    let (kind, place) = (st.get("kind").cloned().unwrap_or(Value::Null), st.get("ref").cloned().unwrap_or(Value::Null));
                    let mut got = here["active"].clone();
                    if truthy(&kind) && truthy(&place) {
                        let b = f.ask("speaker", json!({ "here": input["here"], "kind": kind, "ref": place })).unwrap();
                        if !b.is_null() {
                            got = here["bindings"][idx(&b)]["identityId"].clone();
                        }
                    }
                    assert_eq!(got, ret, "{at}");
                }
                "item" | "itemOf" => {
                    let (ids, arrived) = if st["op"] == "item" {
                        (st["ids"].as_array().unwrap().iter().map(|x| if x.is_string() { x.clone() } else { Value::Null }).collect::<Vec<_>>(), st.get("arrivedAs").cloned().unwrap_or(Value::Null))
                    } else {
                        // `idsOfItem` and `arrivedAsOf` read the item on the web.
                        let it = &st["item"];
                        let mut ids: Vec<Value> = vec![it["invitedBy"].clone(), it["organizerDeviceId"].clone()];
                        ids.extend(it["invitedMembers"].as_array().into_iter().flatten().map(|m| m["deviceId"].clone()));
                        let ids = ids.into_iter().filter(truthy).map(|x| if x.is_string() { x } else { Value::Null }).collect();
                        let a = it["arrivedAs"].clone();
                        (ids, if a.as_str().is_some_and(|s| !s.is_empty()) { a } else { Value::Null })
                    };
                    let page = st["page"].clone();
                    let who = f.ask("item", json!({ "here": input["here"], "ids": ids, "page": page, "arrivedAs": arrived, "linked": input["linked"] })).unwrap();
                    let got = match &who {
                        Value::String(s) if s == "page" => page.clone(),
                        Value::Null => json!(""),
                        n => keys(idx(n))[1].clone(),
                    };
                    assert_eq!(got, ret, "{at}");
                }
                "hidden" => {
                    let at_ = f.ask("hidden", json!({ "here": input["here"] })).unwrap();
                    let ids: Vec<Value> = at_.as_array().unwrap().iter().map(|i| here["identities"][idx(i)]["id"].clone()).collect();
                    let id = st.get("id").cloned().unwrap_or(Value::Null);
                    let is = truthy(&id) && ids.contains(&id);
                    assert_eq!(json!({ "ids": ids, "is": is }), ret, "{at}");
                }
                "hiddenMatcher" | "matcher" | "matcherRec" => {
                    let mut q = json!({ "here": input["here"], "groups": input["groups"] });
                    if let Some(r) = input.get("records") {
                        q["records"] = r.clone();
                    }
                    let markers = f.ask("markers", q).unwrap();
                    let got = if markers.is_null() {
                        Value::Null
                    } else {
                        let list: Vec<String> = parse(&markers).as_array().unwrap().iter().map(|m| m.as_str().unwrap().to_string()).collect();
                        json!(st["texts"].as_array().unwrap().iter().map(|t| list.iter().any(|m| t.as_str().unwrap().contains(m.as_str()))).collect::<Vec<_>>())
                    };
                    assert_eq!(got, ret, "{at}");
                }
                "hiddenRow" => {
                    let row = defined(&st["row"], &["identityId", "id", "spaceId"]);
                    let got = f.ask("hiddenRow", json!({ "here": input["here"], "groups": input["groups"], "row": row.to_string() }));
                    if throws {
                        assert!(matches!(got, Err(CoreError::Refused("identity-type-error"))), "{at}: {got:?}");
                    } else {
                        assert_eq!(got.unwrap(), ret, "{at}");
                    }
                }
                "kreis" => {
                    let who = f.ask("kreis", json!({ "here": input["here"], "group": st["group"], "page": input["page"], "tag": input["tag"], "members": input["members"] })).unwrap();
                    let me = match &who {
                        Value::String(s) if s == "page" => input["page"].clone(),
                        Value::Null => Value::Null,
                        n => keys(idx(n))[1].clone(),
                    };
                    assert_eq!(me, ret["me"]["deviceId"].clone(), "{at}: me");
                    assert_eq!(me, ret["device"], "{at}: device");
                    let id = f.ask("kreisId", json!({ "here": input["here"], "me": me, "page": input["page"] })).unwrap();
                    let id = if id.is_null() { Value::Null } else { keys(idx(&id))[0].clone() };
                    assert_eq!(id, ret["id"], "{at}: id");
                }
                "place" => {
                    let id = st.get("id").cloned().unwrap_or(Value::Null);
                    let a = if truthy(&id) { f.ask("place", json!({ "here": input["here"], "identity": id, "spaces": input["spaces"] })).unwrap() } else { Value::Null };
                    if a.is_null() {
                        assert_eq!(ret, json!({ "place": null, "shown": null, "conversation": null }), "{at}");
                    } else {
                        let place = &ret["place"];
                        assert_eq!(place["identityId"], id, "{at}");
                        assert_eq!(place["nickname"], here["identities"][idx(&a["record"])]["nickname"], "{at}: nickname");
                        let space_id = if a["binding"].is_null() { Value::Null } else { here["bindings"][idx(&a["binding"])]["ref"].clone() };
                        assert_eq!(place["spaceId"], space_id, "{at}: Haus");
                        assert_eq!(place["spaceName"].is_null(), a["space"].is_null(), "{at}: Haus here");
                        if !a["space"].is_null() {
                            assert_eq!(truthy(&place["spaceName"]), input["spaces"][idx(&a["space"])]["named"] == json!(true), "{at}: named");
                        }
                        assert_eq!(ret["shown"].is_null(), a["shown"] != json!(true), "{at}: shown");
                        if a["shown"] == json!(true) {
                            assert_eq!(&ret["shown"], place, "{at}");
                        }
                        assert_eq!(&ret["conversation"], place, "{at}");
                    }
                }
                "conv" => {
                    let id = st.get("id").cloned().unwrap_or(Value::Null);
                    if !truthy(&id) {
                        assert_eq!(Value::Null, ret, "{at}");
                    } else {
                        let a = f.ask("conversation", json!({ "here": input["here"], "id": id }));
                        if throws {
                            assert!(matches!(a, Err(CoreError::Refused("identity-type-error"))), "{at}: {a:?}");
                        } else {
                            let a = a.unwrap();
                            let got = if a.is_null() { Value::Null } else { here["identities"][idx(&a)]["id"].clone() };
                            assert_eq!(got, ret, "{at}");
                        }
                    }
                }
                "returnTo" => {
                    let back = f.ask("back", json!({ "active": input["active"], "listed": input["listed"] })).unwrap();
                    let got = if back != json!(true) {
                        "stay"
                    } else if f.ask("mainOf", json!({ "active": input["active"], "candidates": input["candidates"] })).unwrap().is_null() {
                        "stay"
                    } else {
                        "switched"
                    };
                    assert_eq!(json!(got), ret, "{at}");
                }
                "merge" => {
                    let wait = f.ask("standsWait", json!({ "active": input["active"], "listed": input["listed"] })).unwrap();
                    let mut stands: Vec<Value> = Vec::new();
                    if wait != json!(true) {
                        let plan = f.ask("standsPlan", json!({ "active": input["active"], "metas": input["metas"], "stands": input["stands"], "known": input["known"] })).unwrap();
                        stands = plan.as_array().unwrap().iter().map(|p| input["stands"][idx(&p["stand"])].clone()).collect();
                    }
                    let mut done: Vec<Value> = ret["merged"].as_array().unwrap().clone();
                    done.extend(ret["waiting"].as_array().unwrap().iter().cloned());
                    done.sort_by_key(|x| x.to_string());
                    stands.sort_by_key(|x| x.to_string());
                    assert_eq!(stands, done, "{at}");
                }
                "cList" | "cFind" => {
                    let mut q = json!({ "list": input["list"] });
                    if let Some(id) = st.get("identity").filter(|x| truthy(x)) {
                        q["identity"] = id.clone();
                    }
                    let list = parse(&f.ask("contacts", q).unwrap());
                    let got = if st["op"] == "cList" {
                        list
                    } else {
                        list.as_array().unwrap().iter().find(|c| c["deviceId"] == st["device"]).cloned().unwrap_or(Value::Null)
                    };
                    assert_eq!(got, ret, "{at}");
                }
                "cSave" => {
                    // The contact's text and `Object.keys` as the adapter handed them (the
                    // file's own members are sorted).
                    let own = st.get("own").cloned().unwrap_or(json!([]));
                    let plan = f.ask("contactSave", json!({ "list": input["list"], "contact": input["contact"], "order": input["order"], "own": own, "now": input["now"] })).unwrap();
                    let after = &st["after"]["store"]["aregoland_identity_contacts"];
                    if plan.is_null() {
                        assert_eq!(ret, json!(false), "{at}: refused, yet saved");
                    } else if ret == json!(true) {
                        assert_eq!(after, &plan["next"], "{at}: the stored list");
                    } else {
                        assert_eq!(after, &prior["store"]["aregoland_identity_contacts"], "{at}: refused write, yet stored");
                    }
                }
                "cRemove" | "cForget" => {
                    let plan = if st["op"] == "cRemove" {
                        f.ask("contactRemove", json!({ "list": input["list"], "identity": st["identity"], "device": st["device"] })).unwrap()
                    } else {
                        f.ask("contactForget", json!({ "list": input["list"], "identity": st["identity"] })).unwrap()
                    };
                    let after = &st["after"]["store"]["aregoland_identity_contacts"];
                    if plan.is_null() {
                        assert_eq!(ret, json!(true), "{at}");
                        assert_eq!(after, &prior["store"]["aregoland_identity_contacts"], "{at}: nothing went, yet written");
                    } else if ret == json!(true) {
                        assert_eq!(after, &plan["next"], "{at}: the stored list");
                    } else {
                        assert_eq!(after, &prior["store"]["aregoland_identity_contacts"], "{at}");
                    }
                }
                "due" => {
                    let due = f.ask("due", json!({ "here": input["here"], "now": st["now"], "stamps": input["stamps"] })).unwrap();
                    if due.is_null() {
                        assert_eq!(ret, Value::Null, "{at}");
                    } else {
                        let r = &here["identities"][idx(&due["record"])];
                        assert_eq!(ret["identityId"], r["id"], "{at}");
                        assert_eq!(ret["nickname"], r["nickname"], "{at}");
                        let place = if due["placed"] == json!(true) { r.get("leftPlace").cloned().unwrap_or(Value::Null) } else { Value::Null };
                        assert_eq!(ret["place"], place, "{at}: place");
                        assert!(ret["months"].as_u64().is_some_and(|m| m >= 6), "{at}: months");
                    }
                }
                "lastUse" => {
                    let a = f.ask("lastUse", json!({ "stamps": input["stamps"], "inHaus": st["inHaus"] })).unwrap();
                    let got = if a.is_null() { Value::Null } else { input["stamps"][idx(&a)][0].clone() };
                    assert_eq!(got, ret, "{at}");
                }
                "seed" | "full" | "setup" | "separated" => {}
                other => panic!("{at}: no op {other}"),
            }
            checked += 1;
            prior = st["after"].clone();
        }
    }
    assert!(checked >= 285, "too few steps: {checked}");
}
