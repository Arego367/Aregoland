//! Card 6's house store and the stores beside it, against the web app's
//! vectors (house-store.json, 3901b; writer
//! `scripts/native-shared/vectors/house-store.ts`, written before the web ran
//! them on the core): every step replays through the JSON face the way the
//! adapters (`spaces-domain.ts`, `space-list-*.ts`, `space-id.ts`,
//! `space-custom-emojis.ts`, `space-look.ts`, `space-text-color.ts`,
//! `space-helper.ts`) call it, gives the same answer — byte for byte where the
//! answer is a record — fires the same change events and leaves the same
//! stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(r: &Rig, part: &str, q: Value) -> Result<Value, CoreError> {
    r.m.query(Card::House, json!({ part: q }))
}

fn act(r: &mut Rig, part: &str, a: Value) -> Result<Value, CoreError> {
    r.m.act(Card::House, json!({ part: a }))
}

/// The adapter's error for a refusal: the TypeError JavaScript threw, the
/// `Error` of a founder id `createSpaceId` cannot use.
fn caught(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Err(CoreError::Refused("house-founder-id")) => Err(json!({ "throws": "Error" })),
        other => thrown(other),
    }
}

/// The step's members (the JSON texts of its arguments), `op` dropped.
fn members(st: &Value, keep: &[&str]) -> Value {
    let mut out = serde_json::Map::new();
    for k in keep {
        if let Some(v) = st.get(*k) {
            out.insert((*k).to_string(), v.clone());
        }
    }
    Value::Object(out)
}

fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}

/// A JSON-text answer of the core as the web's `text(…)`.
fn as_text(r: Result<Value, Value>) -> Value {
    ret_text(r)
}

/// A boolean or list answer of the core as the web's `text(…)`.
fn as_json(r: Result<Value, Value>) -> Value {
    ret_of(r)
}

/// The houses the step hands `applyOrder`: their ids (`undefined` marked)
/// and whether each house is truthy.
fn order_args(houses: &str) -> (Value, Value) {
    let Some(Jv::Arr(list)) = Jv::parse(houses) else { panic!("houses") };
    let ids: Vec<Jv> = list
        .iter()
        .map(|h| match h.get("id") {
            Some(v) => v.clone(),
            None => Jv::parse("{\"\\u0000u\":1}").unwrap(),
        })
        .collect();
    let truthy: Vec<bool> = list.iter().map(Jv::truthy).collect();
    (Value::String(Jv::Arr(ids).text()), json!(truthy))
}

#[test]
fn house_store_vectors() {
    let d = doc();
    let binds: Vec<Value> = d["binds"].as_array().unwrap().clone();
    let mut steps = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-store", &name, i, st);
                continue;
            }
            let op = st["op"].as_str().unwrap();
            let mut events: Vec<String> = Vec::new();
            let got = match op {
                "spaces" => as_text(caught(ask(&r, "store", json!({ "q": "spaces" })))),
                "save" => {
                    let out = as_json(caught(act(&mut r, "store", with(members(st, &["spaces"]), "op", json!("save")))));
                    events.push("aregoland:spaces-changed".into());
                    out
                }
                "migrate" => {
                    caught(act(&mut r, "store", json!({ "op": "migrate" }))).unwrap();
                    Value::Null
                }
                // `eventWebFlag` answers `null` for „nothing to lift": the posts as given.
                "eventWebFlag" => match as_text(caught(ask(&r, "store", with(members(st, &["posts", "visibility"]), "q", json!(op))))) {
                    Value::Null => Value::String(Jv::parse(st["posts"].as_str().unwrap()).unwrap().text()),
                    v => v,
                },
                "features" | "normalizeRoles" | "primaryRole" => {
                    as_text(caught(ask(&r, "store", with(members(st, &["value", "fallback", "member", "roles", "posts", "visibility"]), "q", json!(op)))))
                }
                "seenAll" => as_text(caught(ask(&r, "store", json!({ "q": "seenAll" })))),
                "seen" => as_json(caught(ask(&r, "store", json!({ "q": "seen", "id": st["id"] })))),
                "markSeen" => match caught(act(&mut r, "store", json!({ "op": "markSeen", "id": st["id"] }))) {
                    Ok(_) => Value::Null,
                    Err(t) => t,
                },
                "order" => {
                    let (ids, truthy) = order_args(st["houses"].as_str().unwrap());
                    as_json(caught(ask(&r, "store", json!({ "q": "order", "ids": ids, "truthy": truthy }))))
                }
                "saveOrder" => {
                    // `JSON.stringify(spaces.map(s => s.id))`.
                    let Some(Jv::Arr(list)) = Jv::parse(st["houses"].as_str().unwrap()) else { panic!() };
                    let ids = Jv::Arr(list.iter().map(|h| h.get("id").cloned().unwrap_or(Jv::Null)).collect());
                    caught(act(&mut r, "store", json!({ "op": "saveOrder", "ids": ids.text() }))).unwrap();
                    Value::Null
                }
                // `null` = a member of `Object.prototype`, which the adapter
                // reads off a plain object (a function: `text` gives `null`;
                // the prototype itself: `{}`).
                "appearance" => match as_text(caught(ask(&r, "look", json!({ "q": "appearance", "id": st["id"] })))) {
                    Value::Null if st["id"] == json!("__proto__") => json!("{}"),
                    v => v,
                },
                "saveAppearance" => as_json(caught(act(&mut r, "look", json!({ "op": "save", "id": st["id"], "app": st["app"] })))),
                "sanitizeAppearance" => as_text(caught(ask(&r, "look", with(members(st, &["raw"]), "q", json!("sanitize"))))),
                "textColor" => as_text(caught(ask(&r, "look", json!({ "q": "textColor", "id": st["id"] })))),
                "look" => as_text(caught(ask(&r, "look", json!({ "q": "look", "id": st["id"] })))),
                "sanitizeLook" => as_text(caught(ask(&r, "look", with(members(st, &["raw"]), "q", json!("sanitizeLook"))))),
                "toTextColor" => as_text(caught(ask(&r, "look", with(members(st, &["raw"]), "q", json!("toTextColor"))))),
                "lookOff" => as_json(caught(ask(&r, "look", json!({ "q": "off", "id": st["id"] })))),
                "setLookOff" => match caught(act(&mut r, "look", json!({ "op": "setOff", "id": st["id"], "off": st["off"] }))) {
                    Ok(_) => Value::Null,
                    Err(t) => t,
                },
                "noteDeleted" | "deletedSet" | "without" | "roomsWithout" | "newToDevice" | "idsOf" | "knownToSender" | "recordKnownBy" | "gained" | "knownByChanged" => {
                    let keep = [
                        "prev", "ids", "record", "list", "rooms", "deleted", "localChannels", "localRooms", "incomingChannels", "incomingRooms", "channels",
                        "removed", "knownBy", "sender", "may", "incoming", "held", "next",
                    ];
                    let mut q = with(members(st, &keep), "q", json!(op));
                    if op == "gained" {
                        // The step names them `was`/`is` (`after` is the stored texts).
                        q["before"] = st["was"].clone();
                        q["after"] = st["is"].clone();
                    }
                    if op == "gained" || op == "knownByChanged" {
                        as_json(caught(ask(&r, "lists", q)))
                    } else {
                        if op == "recordKnownBy" && q.get("may").is_none() {
                            q["may"] = json!(false);
                        }
                        as_text(caught(ask(&r, "lists", q)))
                    }
                }
                "spaceId" => {
                    let rand = st["rand"].clone();
                    let got = as_json(caught(ask(&r, "ids", json!({ "q": "spaceId", "founder": st["founder"], "rand": rand.as_str().unwrap_or("0".repeat(32).as_str()) }))));
                    if let Value::String(id) = &got {
                        let made: String = serde_json::from_str(id).unwrap();
                        for (k, f) in binds.iter().enumerate() {
                            let b = ask(&r, "ids", json!({ "q": "bindsTo", "id": Value::String(made.clone()).to_string(), "founder": f.to_string() })).unwrap();
                            assert_eq!(b, st["binds"][k], "house-store {name} step {i}: bindsTo {f}");
                        }
                    }
                    got
                }
                "bound" => {
                    for (k, f) in binds.iter().enumerate() {
                        let b = ask(&r, "ids", json!({ "q": "bindsTo", "id": st["id"], "founder": f.to_string() })).unwrap();
                        assert_eq!(b, st["binds"][k], "house-store {name} step {i}: bindsTo {f}");
                    }
                    as_json(caught(ask(&r, "ids", json!({ "q": "bound", "id": st["id"] }))))
                }
                "itemId" => as_json(caught(ask(&r, "ids", json!({ "q": "itemId", "kind": st["kind"], "rand": st["rand"] })))),
                "emojis" => match as_text(caught(ask(&r, "emojis", json!({ "q": "list", "id": st["id"] })))) {
                    Value::Null if st["id"] == json!("__proto__") => json!("{}"),
                    v => v,
                },
                "addEmoji" | "deleteEmoji" | "replaceEmojis" => {
                    let a = match op {
                        "addEmoji" => json!({ "op": "add", "emoji": st["emoji"] }),
                        "deleteEmoji" => json!({ "op": "delete", "spaceId": st["spaceId"], "emojiId": st["emojiId"] }),
                        _ => json!({ "op": "replace", "spaceId": st["spaceId"], "list": st["list"] }),
                    };
                    match caught(act(&mut r, "emojis", a)) {
                        Ok(v) => {
                            if v["told"] == json!(true) {
                                events.push("aregoland:space-custom-emojis-changed".into());
                            }
                            Value::String(v["ok"].to_string())
                        }
                        Err(t) => t,
                    }
                }
                "sanitizeEmojis" => {
                    // The space id crosses as JSON text; the step holds it plain.
                    let q = with(with(members(st, &["raw"]), "q", json!("sanitize")), "spaceId", Value::String(st["spaceId"].to_string()));
                    as_text(caught(ask(&r, "emojis", q)))
                }
                // `emojiDataUrlMime` answers `null`, which `text` writes.
                "mime" => match as_json(caught(ask(&r, "emojis", json!({ "q": "mime", "url": st["url"] })))) {
                    Value::Null => json!("null"),
                    v => v,
                },
                "helper" => as_text(caught(ask(&r, "helper", json!({ "q": "config", "id": st["id"] })))),
                "helperEnabled" => as_json(caught(ask(&r, "helper", json!({ "q": "enabled" })))),
                "setHelper" | "setMobile" => {
                    let o = if op == "setHelper" { "setEnabled" } else { "setMobileData" };
                    match caught(act(&mut r, "helper", json!({ "op": o, "id": st["id"], "on": st["on"] }))) {
                        Ok(_) => {
                            events.push(format!("aregoland-helper-changed {}", json!({ "spaceId": st["id"] })));
                            Value::Null
                        }
                        Err(t) => t,
                    }
                }
                other => panic!("house-store: no op {other}"),
            };
            assert_eq!(got, st["ret"], "house-store {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(|e| s(e)).collect();
            assert_eq!(events, want, "house-store {name} step {i} ({op}): events");
            r.check_after("house-store", &name, i, st);
            steps += 1;
        }
    }
    assert!(steps > 400, "house-store: only {steps} steps replayed");
}
