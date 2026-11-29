//! A shared profile and the profiles' cards (cover 4455 piece 5455) against
//! the web app's vectors (people-profile-share.json; writer
//! `scripts/native-shared/vectors/people-profile-share.ts`, written before the
//! web asked the core): card 4's part `profileShare` answers every step the
//! way the web did. Each step's inputs are what the adapter reads just before
//! the call — the stores as the step before left them — and its answer must
//! give the stores and the answer the web recorded.

mod people_rig;

use aregoland_core::jsv::jv::Jv;
use people_rig::*;
use serde_json::{json, Value};

const K: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";

/// A recorded JSON text as a value (through the core's own parser: the
/// vectors carry lone surrogates, which serde_json refuses; they read as
/// U+FFFD on both sides of a comparison).
fn parse(t: &Value) -> Value {
    t.as_str().map_or(Value::Null, |s| Jv::parse(s).expect("a recorded JSON text").to_value())
}

/// `readLocal(key)` after a step: the shelf before the committed store.
fn read<'a>(after: &'a Value, key: &str) -> &'a Value {
    let shelf = &after["shelf"][key];
    if shelf.is_null() && !after["shelf"].as_object().is_some_and(|o| o.contains_key(key)) {
        &after["store"][key]
    } else {
        shelf
    }
}

fn list(after: &Value, key: &str) -> Vec<Value> {
    parse(read(after, key)).as_array().cloned().unwrap_or_default()
}

fn refused(r: &Result<Value, aregoland_core::viewmodel::CoreError>) -> bool {
    matches!(r, Err(aregoland_core::viewmodel::CoreError::Refused("people-type-error")))
}

#[test]
fn profile_share_vectors() {
    let v = vectors("profile-share");
    let r = rig();
    let ask = |q: Value| r.ask("profileShare", q);
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let empty = json!({ "store": {}, "shelf": {} });
        let mut prior = empty.clone();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("profile-share {} step {i} {}", sc["name"], st["op"]);
            let after = &st["after"];
            let ret = &st["ret"];
            let throws = ret.get("throws").is_some();
            match st["op"].as_str().unwrap() {
                "sender" => {
                    let a = parse(&st["args"]);
                    let got = ask(json!({ "q": "sender", "peer": a["transportPeer"], "claimed": a["claimedSender"] })).unwrap();
                    assert_eq!(got, parse(ret), "{at}");
                }
                "alId" => {
                    let a = parse(&st["args"]);
                    // `normalizeAlId` stays on the web: the step records what it handed in.
                    let got = ask(json!({ "q": "alId", "incoming": st["in"]["incoming"], "known": a["known"], "fresher": a["fresher"] })).unwrap();
                    assert_eq!(got, parse(ret), "{at}");
                }
                "ownApply" => {
                    let previous = read(&prior, "aregoland_profile").clone();
                    let plan = ask(json!({ "q": "ownApply", "value": st.get("value"), "previous": previous })).unwrap();
                    let now = read(after, "aregoland_profile");
                    let events = st["events"].as_array().unwrap();
                    if plan["clear"] == json!(true) {
                        assert!(now.is_null(), "{at}: the profile stays after a deletion");
                    } else if plan["skip"] == json!(true) {
                        assert_eq!(now, &previous, "{at}: skipped, yet written");
                        assert!(events.is_empty(), "{at}: skipped, yet announced");
                    } else {
                        let writes = plan["writes"].as_array().unwrap();
                        assert_eq!(now, writes.last().unwrap(), "{at}: the stored profile");
                        assert!(events.contains(&json!("aregoland-profile-updated")), "{at}");
                        let id_before = parse(read(&prior, "aregoland_identity"));
                        let id_after = parse(read(after, "aregoland_identity"));
                        if plan["takeName"] == json!(true) {
                            let name = parse(&plan["name"]);
                            if name.is_string() {
                                assert_eq!(id_after["displayName"], name, "{at}: the identity's name");
                            }
                        } else {
                            assert_eq!(id_after, id_before, "{at}: the identity's name moved");
                        }
                    }
                }
                "ownClear" => {
                    let withdrawn = read(&prior, "aregoland_profile").is_null() && !read(&prior, "aregoland_profile_deleted_at").is_null();
                    let name_cleared = read(&prior, "aregoland_identity") != read(after, "aregoland_identity");
                    let plan = ask(json!({ "q": "ownClear", "withdrawn": withdrawn, "nameCleared": name_cleared })).unwrap();
                    let marked = read(&prior, "aregoland_profile_deleted_at") != read(after, "aregoland_profile_deleted_at");
                    assert_eq!(plan["mark"], json!(marked), "{at}: the withdrawal");
                    let told = st["events"].as_array().unwrap().contains(&json!("aregoland-profile-updated"));
                    assert_eq!(plan["dispatch"], json!(told), "{at}: the page told");
                }
                "cardShare" => {
                    let id = st["id"].as_str().unwrap();
                    let record = list(&prior, "aregoland_identities").into_iter().find(|x| x["id"] == json!(id)).unwrap_or(Value::Null);
                    let share = ask(json!({ "q": "cardShare", "record": record.to_string() })).unwrap();
                    let at_ = ask(json!({ "q": "cardAt", "record": record.to_string() })).unwrap();
                    assert_eq!(json!({ "share": parse(&share), "at": at_ }), parse(ret), "{at}");
                }
                "cardSet" => {
                    let id = st["id"].as_str().unwrap();
                    let record = list(&prior, "aregoland_identities").into_iter().find(|x| x["id"] == json!(id)).unwrap_or(Value::Null);
                    let plan = ask(json!({ "q": "cardEdit", "record": record.to_string(), "card": st["card"] })).unwrap();
                    let ok = parse(ret) == json!(true);
                    if plan["take"] == json!(false) {
                        assert!(!ok, "{at}: refused, yet taken");
                    } else if plan["same"] == json!(true) {
                        assert!(ok, "{at}");
                        assert_eq!(read(&prior, "aregoland_identities"), read(after, "aregoland_identities"), "{at}: unchanged, yet written");
                    } else if ok {
                        let card = parse(&plan["card"]);
                        let now = list(after, "aregoland_identities").into_iter().find(|x| x["id"] == json!(id)).unwrap();
                        assert_eq!(now["nickname"], card["nickname"], "{at}");
                        assert_eq!(now["avatar"], card.get("avatar").cloned().unwrap_or(Value::Null), "{at}");
                        let bindings = list(&prior, "aregoland_identity_bindings");
                        let houses = ask(json!({ "q": "cardHouses", "identity": id, "bindings": Value::Array(bindings).to_string() })).unwrap();
                        let houses: Vec<&str> = houses.as_array().unwrap().iter().map(|h| h.as_str().unwrap()).collect();
                        for (space, name) in st["houses"].as_object().unwrap() {
                            let told = name.as_str().is_some_and(|n| n.ends_with(" @"));
                            // A Haus not bound is never told; a bound one is stamped when its name changes.
                            assert!(!told || houses.contains(&space.as_str()), "{at}: Haus {space} told unbound");
                            if houses.contains(&space.as_str()) && now["nickname"] != json!("Pia") {
                                assert!(told, "{at}: bound Haus {space} not told");
                            }
                        }
                    }
                }
                "cardName" => {
                    let got = ask(json!({ "q": "cardName", "profile": st.get("profile") }));
                    if throws {
                        assert!(refused(&got), "{at}: {got:?}");
                    } else {
                        assert_eq!(parse(&got.unwrap()), parse(ret), "{at}");
                    }
                }
                "cardApply" => {
                    let identity = st["identityId"].as_str().unwrap();
                    let sender = st["senderId"].as_str().unwrap();
                    let find = |after: &Value| list(after, "aregoland_identity_contacts").into_iter().find(|c| c["identityId"] == json!(identity) && c["deviceId"] == json!(sender));
                    let row_of = |after: &Value| list(after, "aregoland_chats").into_iter().find(|c| c["identityId"] == json!(identity) && c["peerId"] == json!(sender));
                    let known = find(&prior);
                    let row = row_of(&prior);
                    let plan = ask(json!({
                        "q": "cardApply",
                        "known": known.as_ref().map(Value::to_string),
                        "share": st["share"],
                        "alId": st["in"]["alId"],
                        "shareAt": st["in"]["shareAt"],
                        "knownAt": st["in"]["knownAt"],
                        "row": row.as_ref().map(|r| json!({ "name": r["name"], "avatarUrl": r["avatarUrl"] }).to_string()),
                    }));
                    if throws {
                        assert!(refused(&plan), "{at}: {plan:?}");
                    } else {
                        let plan = plan.unwrap();
                        let committed = |a: &Value, key: &str| parse(&a["store"][key]);
                        let saved_contact = committed(&prior, "aregoland_identity_contacts") != committed(after, "aregoland_identity_contacts");
                        let saved_chat = committed(&prior, "aregoland_chats") != committed(after, "aregoland_chats");
                        if plan["skip"] == json!(true) {
                            assert!(!saved_contact && !saved_chat, "{at}: skipped, yet written");
                            assert_eq!(parse(ret), json!(false), "{at}");
                        } else {
                            if plan["contact"].is_null() {
                                assert!(!saved_contact, "{at}: unchanged contact written");
                            } else if let Some(now) = find(after) {
                                let want = parse(&plan["contact"]);
                                if sender != K {
                                    for k in ["displayName", "cardAt", "alId"] {
                                        assert_eq!(now.get(k), want.get(k), "{at}: contact {k}");
                                    }
                                }
                            }
                            if plan["chat"].is_null() {
                                assert!(!saved_chat, "{at}: unchanged chat written");
                            } else if let Some(now) = row_of(after) {
                                let want = parse(&plan["chat"]);
                                assert_eq!(now.get("name"), want.get("name"), "{at}: chat name");
                                assert_eq!(now.get("avatarUrl"), want.get("avatarUrl"), "{at}: chat picture");
                            }
                            let dirty = (saved_contact && plan["named"] == json!(true)) || (plan["fresher"] == json!(true) && saved_chat);
                            assert_eq!(json!(dirty), parse(ret), "{at}: the answer");
                        }
                    }
                }
                "seed" | "full" | "setup" | "fields" => {}
                other => panic!("{at}: no op {other}"),
            }
            checked += 1;
            prior = after.clone();
        }
    }
    assert!(checked >= 150, "too few steps: {checked}");
}
