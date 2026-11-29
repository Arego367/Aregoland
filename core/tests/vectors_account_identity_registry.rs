//! The account card's identity registry part (cover 4455 piece 5457) against
//! the web app's vectors (account-identity-registry.json; writer
//! `scripts/native-shared/vectors/account-identity-registry.ts`, written
//! before the web asked the core): every step goes through card 2's JSON face
//! as the adapters (`identities/registry.ts`, `haus-identity.ts`,
//! `join-profile.ts`, `identity-account-key.ts`, `identity-recovery.ts`) ask
//! it, with the facts the step recorded as handed in (`in`). What the adapter
//! makes of the core's answers must be the web's answer — or its throw — and
//! the lists and keys it writes must be the very bytes the web stored, with
//! the same change events.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const IDS: &str = "aregoland_identities";
const BINDS: &str = "aregoland_identity_bindings";
const LKEYS: &str = "aregoland_identity_keys_profile-L";
const CHANGED: &str = "aregoland-identities-changed";
const ACCOUNT_CHANGED: &str = "aregoland-identity-account-changed";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-identity-registry.json", env!("CARGO_MANIFEST_DIR"));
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

/// A stored list as `readLocalList` reads it, as JSON text.
fn list_of(stored: Option<&str>) -> String {
    match stored.and_then(Jv::parse) {
        Some(Jv::Arr(a)) => Jv::Arr(a).text(),
        _ => "[]".to_string(),
    }
}

fn idx(v: &Value) -> usize {
    v.as_u64().expect("a position") as usize
}

fn iso(ms: f64) -> String {
    aregoland_core::transport::sync::json::iso(ms as i64)
}

struct Face {
    m: AppModel,
}

impl Face {
    fn ask(&self, q: &str, mut body: Value) -> Result<Value, CoreError> {
        body["q"] = json!(q);
        self.m.query(Card::Account, json!({ "identityRegistry": body }))
    }

    fn get(&self, q: &str, body: Value) -> Value {
        self.ask(q, body).unwrap_or_else(|e| panic!("{q}: {e:?}"))
    }
}

/// The two lists as the adapter sees them during one step, and what it fired.
struct St<'a> {
    f: &'a Face,
    ids: String,
    binds: String,
    full: bool,
    now: String,
    events: Vec<&'static str>,
}

impl St<'_> {
    /// `writeLocalList`: an empty list is dropped (always taken); a full store refuses, the shelf keeps it.
    fn write(&mut self, key: &str, text: &str) -> bool {
        if key == IDS {
            self.ids = text.to_string();
        } else {
            self.binds = text.to_string();
        }
        text == "[]" || !self.full
    }

    fn write_ids(&mut self, text: &str) -> bool {
        let ok = self.write(IDS, text);
        if ok {
            self.events.push(CHANGED);
        }
        ok
    }

    fn update(&mut self, id: &Value, change: Value, order: &[&str]) -> bool {
        let next = self.f.get("update", json!({ "list": self.ids, "id": id, "change": change.to_string(), "order": order, "now": self.now }));
        next.as_str().is_some_and(|t| {
            let t = t.to_string();
            self.write_ids(&t)
        })
    }

    fn binding_for(&self, kind: &Value, place: &Value) -> Value {
        parse(&self.f.get("bindingFor", json!({ "list": self.binds, "kind": kind, "ref": place })))
    }

    fn bind(&mut self, identity: &Value, kind: &Value, place: &Value) -> bool {
        let plan = self.f.get("bind", json!({ "identities": self.ids, "bindings": self.binds, "identity": identity, "kind": kind, "ref": place }));
        if plan.is_null() || !self.write(BINDS, plan["bindings"].as_str().unwrap()) {
            return false;
        }
        self.update(identity, json!({ "leftAt": null, "leftPlace": null }), &["leftAt", "leftPlace"]);
        if !plan["touch"].is_null() {
            self.update(&parse(&plan["touch"]), json!({}), &[]);
        }
        true
    }

    fn unbind(&mut self, kind: &Value, place: &Value) -> bool {
        let plan = self.f.get("unbind", json!({ "list": self.binds, "kind": kind, "ref": place }));
        if plan.is_null() {
            return true;
        }
        if !self.write(BINDS, plan["bindings"].as_str().unwrap()) {
            return false;
        }
        if !plan["touch"].is_null() {
            self.update(&parse(&plan["touch"]), json!({}), &[]);
        }
        true
    }
}

/// `who(UserIdentity | null)` of the writer: only its device id is the core's.
fn device_of(who: &Value, page: &Value, here: &Value) -> Value {
    match who {
        Value::String(s) if s == "page" => page.clone(),
        Value::Null => Value::Null,
        n => here["keys"][idx(n)][1].clone(),
    }
}

/// `heldSig`: `"undefined"` stands for both null and an absent signature (the writer's `?? 'undefined'`).
fn held(f: &Face, keys: &str, slot: &str) -> Value {
    let h = f.get("held", json!({ "keys": keys, "slot": slot }));
    match h.get("sig") {
        Some(s) => {
            let v = parse(s);
            if v.is_null() { json!("undefined") } else { v }
        }
        None => json!("undefined"),
    }
}

/// The hello's cert, checked by the account card's `cert` part as the adapter asks it.
fn cert_ok(f: &Face, h: &Value) -> bool {
    let q = json!({ "cert": {
        "q": "certificate", "actor": false,
        "deviceId": h["deviceId"].to_string(), "identity": h["publicKeyJwk"].to_string(),
        "account": h["accountKeyJwk"].to_string(), "cert": h["cert"].to_string(),
    } });
    f.m.query(Card::Account, q).unwrap() == json!(true)
}

/// `takeIdentityAccountHello` after the speak gate: `(outcome, keys written, events, sends)`.
fn replay_hello(f: &Face, input: &Value, sends: &mut Vec<String>, events: &mut Vec<&'static str>) -> (String, Option<String>) {
    let h = parse(&input["hello"]);
    let speaks = f.get("speaks", json!({ "here": input["here"], "identity": h["identityId"] }));
    if speaks != json!(true) {
        return ("ignored".into(), None);
    }
    let keys_text = input["keys"].as_str().unwrap();
    let keys = parse(&input["keys"]);
    let local = keys["accountKey"].clone();
    assert!(!local.is_null(), "the vectors' hellos meet a key");
    if h["deviceId"] == keys["deviceId"] || !cert_ok(f, &h) {
        return ("ignored".into(), None);
    }
    let plan = f.get("hello", json!({
        "keys": keys_text, "local": Jv::parse(keys_text).unwrap().get("accountKey").unwrap().text(), "hello": input["hello"],
        "helloAt": input["helloAt"], "localAt": input["localAt"],
    }));
    let outcome = plan["outcome"].as_str().unwrap().to_string();
    let mut written = None;
    match outcome.as_str() {
        "kept" => {
            written = Some(plan["keys"].as_str().unwrap().to_string());
            if plan["changed"] == json!(true) {
                events.push(ACCOUNT_CHANGED);
            }
        }
        "gave" => sends.push(format!("to from-device key {}", h["deviceId"].as_str().unwrap())),
        _ => {}
    }
    if h.get("reply").is_none_or(|r| r != &json!(true)) {
        let after = written.clone().unwrap_or_else(|| keys_text.to_string());
        assert_ne!(held(f, &after, "accountKeyCert"), json!("undefined"), "the reply needs the cert here");
        sends.push(format!("to from-device hello {} reply", keys["deviceId"].as_str().unwrap()));
    }
    (outcome, written)
}

/// `takeIdentityAccountKeyGift` (no channel: its announce says nothing).
fn replay_gift(f: &Face, input: &Value, gift: &Value, events: &mut Vec<&'static str>) -> (bool, Option<String>) {
    let speaks = f.get("speaks", json!({ "here": input["here"], "identity": gift["identityId"] }));
    let keys = parse(&input["keys"]);
    if speaks != json!(true) || keys.is_null() || gift["deviceId"] != keys["deviceId"] {
        return (false, None);
    }
    if Jv::parse(input["sealed"].as_str().unwrap()).is_none() {
        return (false, None);
    }
    let plan = f.get("gift", json!({ "keys": input["keys"], "incoming": input["incoming"], "incomingAt": input["incomingAt"], "localAt": input["localAt"] }));
    if plan.is_null() {
        return (false, None);
    }
    let written = plan["keys"].as_str().unwrap().to_string();
    events.push(ACCOUNT_CHANGED);
    // `ensureIdentityDeviceBinding`: the vectors hold a binding of the new key.
    assert_ne!(held(f, &written, "deviceBinding"), json!("undefined"), "the gift's key has its binding here");
    (true, Some(written))
}

#[test]
fn identity_registry_vectors() {
    let v = vectors();
    let f = Face { m: model() };
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let mut full = false;
        // The join's undo closures: (binding before, profile, Haus).
        let mut undo: Option<(Value, Value, Value)> = None;
        let mut undo2: Option<(Value, Value, Value)> = None;
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("identity registry {} step {i} {}", sc["name"], st["op"]);
            let op = st["op"].as_str().unwrap();
            let ret_text = st["ret"].as_str().map(str::to_string);
            let ret = parse(&st["ret"]);
            let throws = st["ret"].get("throws").is_some();
            let input = &st["in"];
            let here = input.get("here").map(parse).unwrap_or(Value::Null);
            let arg = |k: &str| st.get(k).cloned().unwrap_or(Value::Null);
            let mut s = St {
                f: &f,
                ids: input.get("identities").or(input.get("list")).and_then(Value::as_str).unwrap_or("[]").to_string(),
                binds: input.get("bindings").or(input.get("list")).and_then(Value::as_str).unwrap_or("[]").to_string(),
                full,
                now: iso(st["now"].as_f64().unwrap()),
                events: Vec::new(),
            };
            let mut sends: Vec<String> = Vec::new();
            let mut account_events: Vec<&'static str> = Vec::new();
            // Which stored lists this op's replay stands for.
            let mut compare: Vec<&str> = Vec::new();
            let mut lkeys: Option<String> = None;
            let mut keyed = false;
            match op {
                "seed" | "setup" | "separated" | "lkeys" | "token" => continue,
                "full" => {
                    full = st["on"] == json!(true);
                    continue;
                }
                "list" => {
                    let got = f.get("list", json!({ "list": input["list"] }));
                    assert_eq!(got.as_str().map(str::to_string), ret_text, "{at}");
                }
                "get" => {
                    let got = f.get("get", json!({ "list": input["list"], "id": arg("id") }));
                    assert_eq!(got.as_str().map(str::to_string).unwrap_or("null".into()), ret_text.unwrap(), "{at}");
                }
                "fields" => {
                    let q = match st.get("raw") {
                        None => json!({}),
                        Some(r) => json!({ "raw": r.to_string() }),
                    };
                    let got = f.get("fields", q);
                    // `undefined` is written as no text.
                    assert_eq!(got.as_str().map(str::to_string), ret_text, "{at}");
                }
                "put" => {
                    let keep = st.get("keep").is_some_and(|k| k == &json!(true));
                    let next = f.get("put", json!({ "list": input["list"], "record": input["record"], "order": input["order"], "keep": keep, "now": s.now }));
                    let ok = s.write_ids(next.as_str().unwrap());
                    assert_eq!(json!(ok), ret, "{at}");
                    compare.push(IDS);
                }
                "update" => {
                    let next = f.get("update", json!({ "list": input["list"], "id": arg("id"), "change": input["change"], "order": input["order"], "now": s.now }));
                    let ok = next.as_str().is_some_and(|t| {
                        let t = t.to_string();
                        s.write_ids(&t)
                    });
                    assert_eq!(json!(ok), ret, "{at}");
                    compare.push(IDS);
                }
                "forget" => {
                    let plan = f.get("forget", json!({ "identities": s.ids, "bindings": s.binds, "id": arg("id") }));
                    let b = plan["bindings"].is_null() || s.write(BINDS, plan["bindings"].as_str().unwrap());
                    let r = plan["records"].is_null() || s.write(IDS, plan["records"].as_str().unwrap());
                    s.events.push(CHANGED);
                    assert_eq!(json!(b && r), ret, "{at}");
                    compare.extend([IDS, BINDS]);
                }
                "bindings" => {
                    let got = f.get("bindings", json!({ "list": input["list"] }));
                    assert_eq!(got.as_str().map(str::to_string), ret_text, "{at}");
                }
                "bindingFor" => {
                    let got = f.get("bindingFor", json!({ "list": input["list"], "kind": arg("kind"), "ref": arg("ref") }));
                    assert_eq!(got.as_str().map(str::to_string).unwrap_or("null".into()), ret_text.unwrap(), "{at}");
                }
                "bind" => {
                    let ok = s.bind(&arg("identity"), &arg("kind"), &arg("ref"));
                    assert_eq!(json!(ok), ret, "{at}");
                    compare.extend([IDS, BINDS]);
                }
                "unbind" => {
                    let ok = s.unbind(&arg("kind"), &arg("ref"));
                    assert_eq!(json!(ok), ret, "{at}");
                    compare.extend([IDS, BINDS]);
                }
                "leave" => {
                    let before = s.binding_for(&arg("kind"), &arg("ref"));
                    let ok = if !s.unbind(&arg("kind"), &arg("ref")) {
                        false
                    } else if before.is_null() {
                        true
                    } else {
                        let next = f.get("left", json!({ "identities": s.ids, "bindings": s.binds, "id": before["identityId"], "name": arg("name"), "now": s.now }));
                        next.as_str().is_none_or(|t| {
                            let t = t.to_string();
                            s.write_ids(&t)
                        })
                    };
                    assert_eq!(json!(ok), ret, "{at}");
                    compare.extend([IDS, BINDS]);
                }
                "replace" => {
                    let got = f.ask("replace", json!({ "list": input["list"], "identity": arg("identity"), "incoming": input["incoming"] }));
                    if throws {
                        assert!(matches!(got, Err(CoreError::Refused("identity-type-error"))), "{at}: {got:?}");
                        continue;
                    }
                    let ok = match got.unwrap() {
                        Value::Null => true,
                        Value::String(t) => {
                            let ok = s.write(BINDS, &t);
                            if ok {
                                s.events.push(CHANGED);
                            }
                            ok
                        }
                        other => panic!("{at}: {other}"),
                    };
                    assert_eq!(json!(ok), ret, "{at}");
                    compare.push(BINDS);
                }
                "haus" => {
                    let space = arg("space");
                    let page = &input["page"];
                    let who = if crate_truthy(&space) { f.get("haus", json!({ "here": input["here"], "space": space })) } else { json!("page") };
                    let device = device_of(&who, page, &here);
                    assert_eq!(ret["me"]["deviceId"].clone(), device, "{at}: me");
                    assert_eq!(ret["device"], device, "{at}: device");
                    let scope = f.get("scope", json!({ "here": input["here"], "page": page, "device": device }));
                    let scope = match &scope {
                        Value::Number(_) => here["keys"][idx(&scope)][0].clone(),
                        _ => here["active"].clone(),
                    };
                    assert_eq!(ret["scope"], scope, "{at}: scope");
                    let token = match &who {
                        Value::Number(_) if here["keys"][idx(&who)][0] == json!("profile-P") => input["token"].clone(),
                        _ => Value::Null,
                    };
                    assert_eq!(ret["token"], token, "{at}: token");
                    assert_eq!(ret["meInP"], json!(device == json!("b2b2b2b2b2b2b2b2b2b2b2b2")), "{at}: me in");
                }
                "scope" => {
                    let device = arg("device");
                    let who = f.get("scope", json!({ "here": input["here"], "page": input["page"], "device": device }));
                    let (scope, store) = match &who {
                        Value::Null => (json!("undefined"), here["active"].clone()),
                        Value::String(_) => (here["active"].clone(), here["active"].clone()),
                        n => (here["keys"][idx(n)][0].clone(), here["keys"][idx(n)][0].clone()),
                    };
                    assert_eq!(ret, json!({ "scope": scope, "store": store }), "{at}");
                }
                "room" | "device" => {
                    let (q, k) = if op == "room" { ("room", "room") } else { ("device", "device") };
                    let val = arg(k);
                    let got = if op == "room" && !crate_truthy(&val) {
                        Ok(json!("page"))
                    } else {
                        f.ask(q, json!({ "here": input["here"], "page": input["page"], k: val }))
                    };
                    if throws {
                        assert!(matches!(got, Err(CoreError::Refused("identity-type-error"))), "{at}: {got:?}");
                        continue;
                    }
                    let device = device_of(&got.unwrap(), &input["page"], &here);
                    assert_eq!(ret.get("deviceId").cloned().unwrap_or(Value::Null), device, "{at}");
                }
                "own" => {
                    let got = f.get("ownDevice", json!({ "here": input["here"], "device": arg("device") }));
                    assert_eq!(got, ret, "{at}");
                }
                "ready" | "exists" => {
                    let at_ = f.get("ready", json!({ "here": input["here"] }));
                    let ready: Vec<Value> = at_.as_array().unwrap().iter().map(|i| {
                        let r = &here["identities"][idx(i)];
                        json!({ "id": r["id"], "nickname": r["nickname"] })
                    }).collect();
                    if op == "ready" {
                        assert_eq!(json!(ready), ret, "{at}");
                    } else {
                        assert_eq!(json!(arg("canCreate") == json!(true) || !ready.is_empty()), ret, "{at}");
                    }
                }
                "pick" => {
                    let c = arg("choice");
                    let got = f.get("pick", json!({ "here": input["here"], "pick": c["pick"], "canCreate": arg("canCreate") == json!(true) }));
                    let got = if got == json!("neu") { got } else { here["identities"][idx(&got)]["id"].clone() };
                    assert_eq!(got, ret, "{at}");
                }
                "join" => {
                    let c = arg("choice");
                    let space = arg("space");
                    let plan = f.get("join", json!({
                        "here": input["here"], "useMain": c["useMain"], "pick": c["pick"], "nick": c["nick"],
                        "canCreate": arg("canCreate") == json!(true), "space": space, "page": input["page"], "eudi": input["eudi"],
                    }));
                    let got = match plan["do"].as_str().unwrap() {
                        "none" => json!({ "status": "none" }),
                        "failed" => json!({ "status": "failed" }),
                        "make" => panic!("{at}: the vectors make no profile"),
                        _ => {
                            let profile = here["identities"][idx(&plan["record"])]["id"].clone();
                            let before = s.binding_for(&json!("haus"), &space);
                            let known = !f.get("get", json!({ "list": s.ids, "id": profile })).is_null();
                            if !known || !s.bind(&profile, &json!("haus"), &space) {
                                json!({ "status": "failed" })
                            } else {
                                undo2 = undo.take();
                                undo = Some((before, profile.clone(), space.clone()));
                                json!({ "status": "bound", "profileId": profile })
                            }
                        }
                    };
                    if got["status"] != json!("bound") {
                        undo2 = undo.take();
                    }
                    assert_eq!(got, ret, "{at}");
                    compare.extend([IDS, BINDS]);
                }
                "undo" | "undo2" => {
                    let u = if op == "undo" { undo.clone() } else { undo2.clone() };
                    if let Some((before, profile, space)) = &u {
                        if before.is_null() {
                            s.unbind(&json!("haus"), space);
                        } else if &before["identityId"] != profile {
                            s.bind(&before["identityId"], &json!("haus"), space);
                        }
                    }
                    assert_eq!(json!(u.is_some()), ret, "{at}");
                    compare.extend([IDS, BINDS]);
                }
                "akeys" => {
                    let keys = input["keys"].as_str().unwrap();
                    assert_eq!(held(&f, keys, "accountKeyCert"), ret["cert"], "{at}: cert");
                    assert_eq!(held(&f, keys, "deviceBinding"), ret["binding"], "{at}: binding");
                    let sib = f.ask("siblings", json!({ "keys": keys }));
                    if ret["siblings"].get("throws").is_some() {
                        assert!(matches!(sib, Err(CoreError::Refused("identity-type-error"))), "{at}: {sib:?}");
                    } else {
                        let k = parse(&input["keys"]);
                        let got: Vec<Value> = sib.unwrap().as_array().unwrap().iter().map(|i| k["siblingCerts"][idx(i)].clone()).collect();
                        assert_eq!(json!(got), ret["siblings"], "{at}: siblings");
                    }
                }
                "hello" => {
                    let (outcome, written) = replay_hello(&f, input, &mut sends, &mut account_events);
                    assert_eq!(json!(outcome), ret, "{at}");
                    keyed = true;
                    lkeys = written;
                }
                "gift" => {
                    let g = arg("gift");
                    let (ok, written) = replay_gift(&f, input, &g, &mut account_events);
                    assert_eq!(json!(ok), ret, "{at}");
                    keyed = true;
                    lkeys = written;
                }
                "event" => {
                    let kind = f.get("event", json!({ "payload": input["payload"] }));
                    let written = match kind.as_str() {
                        Some("hello") => replay_hello(&f, input, &mut sends, &mut account_events).1,
                        Some("key") => replay_gift(&f, input, &parse(&input["payload"]), &mut account_events).1,
                        _ => None,
                    };
                    keyed = true;
                    lkeys = written;
                }
                "recoveryPublic" => {
                    let got = f.get("recoveryPublic", json!({ "jwk": arg("jwk").to_string() }));
                    assert_eq!(parse(&got), ret, "{at}");
                }
                "vault" => {
                    let got = f.get("vault", json!({ "entries": input["entries"] }));
                    assert_eq!(got.as_str().map(str::to_string), ret_text, "{at}");
                }
                other => panic!("{at}: no replay for {other}"),
            }
            let after = &st["after"];
            let stored = |k: &str| after["shelf"].get(k).or_else(|| after["store"].get(k)).and_then(Value::as_str).map(str::to_string);
            for k in &compare {
                let mine = if *k == IDS { &s.ids } else { &s.binds };
                assert_eq!(list_of(Some(mine)), list_of(stored(k).as_deref()), "{at}: {k} written");
            }
            if let Some(l) = &lkeys {
                assert_eq!(Some(l.clone()), stored(LKEYS), "{at}: the keys written");
            }
            let fired: Vec<&str> = st["events"].as_array().unwrap().iter().filter_map(Value::as_str).filter(|e| *e == CHANGED || *e == ACCOUNT_CHANGED).collect();
            let mut want: Vec<&str> = s.events.clone();
            want.extend(account_events.iter());
            if !compare.is_empty() || keyed {
                assert_eq!(fired, want, "{at}: events");
            }
            if let Some(sent) = st.get("sent") {
                if keyed {
                    assert_eq!(json!(sends), *sent, "{at}: sent");
                }
            }
            checked += 1;
        }
    }
    assert!(checked > 200, "only {checked} steps");
}

fn crate_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// The link proof text and the join's „make" answer, which the vectors reach
/// only through server calls and fresh keys.
#[test]
fn identity_registry_unwritten_answers() {
    let f = Face { m: model() };
    let t = f.get("linkProof", json!({ "device": "dev", "eudi": "eu", "root": "root", "at": "2026-01-01T00:00:00.000Z" }));
    assert_eq!(t, json!("identity_link_profile_recoverdeveuroot2026-01-01T00:00:00.000Z"));
    let t = f.get("linkProof", json!({ "device": "dev", "eudi": "eu", "at": 5 }));
    assert_eq!(t, json!("identity_link_profile_recoverdeveuundefined5"));
    let here = json!({ "active": null, "identities": [], "bindings": [], "keys": [] }).to_string();
    let plan = f.get("join", json!({ "here": here, "useMain": false, "pick": "neu", "nick": "  Neu  ", "canCreate": true, "space": "s", "page": true, "eudi": true }));
    assert_eq!(plan, json!({ "do": "make", "nick": "\"Neu\"" }));
    for (page, eudi) in [(false, true), (true, false)] {
        let plan = f.get("join", json!({ "here": here, "useMain": false, "pick": "neu", "nick": "Neu", "canCreate": true, "space": "s", "page": page, "eudi": eudi }));
        assert_eq!(plan, json!({ "do": "failed" }));
    }
    let keys = json!({ "identityId": "i", "deviceId": "d", "accountKey": null }).to_string();
    let key = json!({ "publicKeyJwk": { "kty": "EC", "crv": "P-256", "x": "a", "y": "b" }, "privateKeyJwk": { "d": "z" }, "createdAt": "t" }).to_string();
    let fresh = f.get("fresh", json!({ "keys": keys, "key": key }));
    assert_eq!(parse(&fresh["keys"])["siblingCerts"], json!([]));
    assert_eq!(parse(&fresh["keys"])["accountKeyCert"], Value::Null);
    let with_key = parse(&fresh["keys"]).to_string();
    assert!(f.get("fresh", json!({ "keys": with_key, "key": key })).is_null(), "a key that lies there stays");
    let jwk = json!({ "kty": "EC", "crv": "P-256", "x": "a", "y": "b" }).to_string();
    let stamped = f.get("stamp", json!({ "keys": with_key, "key": jwk, "slot": "accountKeyCert", "sig": "S" }));
    assert_eq!(parse(&stamped["keys"])["accountKeyCert"], json!({ "pub": "{\"kty\":\"EC\",\"crv\":\"P-256\",\"x\":\"a\",\"y\":\"b\"}", "sig": "S" }));
    let other = json!({ "kty": "EC", "crv": "P-256", "x": "c", "y": "b" }).to_string();
    assert!(f.get("stamp", json!({ "keys": with_key, "key": other, "slot": "deviceBinding", "sig": "S" })).is_null(), "a moved key is not stamped");
}
