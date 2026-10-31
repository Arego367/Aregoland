//! Card 6's member continue under attack, the founder's apply and the
//! member's answer (4010z): a forged statement, the founder's own id passed
//! off as a member's, a replayed statement and a statement for a removed id,
//! no answer from the server, an over-long name, and on the member's device an
//! answer from someone other than the founder or to another statement —
//! through the JSON face, on the real statements and houses of the vector file
//! (house-member-continue-apply.json). The chain check is card 2's own.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-continue-apply.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case<'a>(doc: &'a Value, name: &str) -> &'a Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
}

fn arg(c: &Value, k: &str) -> Value {
    serde_json::from_str(c["args"][k].as_str().unwrap()).unwrap()
}

/// What the web answers: the server's word, this device a founder device.
struct Web {
    blocks: Value,
    confirm: &'static str,
    founder_device: bool,
}

impl Default for Web {
    fn default() -> Web {
        Web { blocks: json!([]), confirm: "ok", founder_device: true }
    }
}

struct W {
    m: AppModel,
    account: AppModel,
    store: Arc<MemoryStore>,
    now: f64,
    web: Web,
}

impl W {
    fn new(c: &Value) -> W {
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        if let Some(t) = c["seed"]["aregoland_spaces"].as_str() {
            store.put(&keys::AREGOLAND_SPACES, t.as_bytes()).unwrap();
        }
        if let Some(t) = c["seed"]["aregoland_space_continue_pending"].as_str() {
            store.put(&keys::AREGOLAND_SPACE_CONTINUE_PENDING, t.as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        W { m, account, store, now, web: Web::default() }
    }

    fn spaces(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_SPACES).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    fn pending(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_SPACE_CONTINUE_PENDING).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    fn put_spaces(&self, v: &Value) {
        self.store.put(&keys::AREGOLAND_SPACES, v.to_string().as_bytes()).unwrap();
    }

    fn call(&mut self, op: &str, args: Value) -> Result<Value, CoreError> {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q }))?;
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                let mut q = base.clone();
                q.insert("clock".into(), json!(self.now.to_string()));
                q.insert("op".into(), json!(op));
                q.insert("answers".into(), Value::Object(answers));
                let out = self.m.act(Card::House, json!({ "roles": q }))?;
                return Ok(out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let ans = match n["fn"].as_str().unwrap() {
                    "fullChain" => {
                        let mut q = Map::new();
                        for (k, v) in ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a) {
                            if v.is_string() {
                                q.insert((*k).to_string(), v.clone());
                            }
                        }
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(false));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "blocks" => self.web.blocks.clone(),
                    "confirm" => json!(self.web.confirm),
                    "alId" => Value::Null,
                    "learnBundle" | "mlsReg" | "rebind" | "grant" => Value::Null,
                    "founderDevice" => json!(self.web.founder_device),
                    f => panic!("{op}: unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }

    fn apply(&mut self, msg: &Value, me: &Value) -> Value {
        self.call("applyContinuation", json!({ "msg": msg, "me": me, "acts": true })).unwrap()
    }
}

const APPLIED: &str = "apply: applied: an admin keeps the role, a fresh grant";

/// A statement whose date moved is refused as invalid; the house stays as it was.
#[test]
fn a_forged_statement_is_refused() {
    let doc = vectors();
    let c = case(&doc, APPLIED);
    let mut w = W::new(c);
    let before = w.spaces();
    let mut msg = arg(c, "msg");
    msg["at"] = json!(msg["at"].as_f64().unwrap() + 1.0);
    let out = w.apply(&msg, &c["me"]);
    assert_eq!((out["ret"].as_str(), out["reason"].as_str()), (Some("refused"), Some("invalid")));
    assert_eq!(w.spaces(), before, "a forged statement changed the house");
}

/// The founder's own id passed off as a member's continuation is refused.
#[test]
fn the_founder_is_no_member_to_continue() {
    let doc = vectors();
    let c = case(&doc, APPLIED);
    let mut w = W::new(c);
    let msg = arg(c, "msg");
    let mut houses: Value = serde_json::from_str(c["seed"]["aregoland_spaces"].as_str().unwrap()).unwrap();
    houses[0]["founderId"] = msg["old"]["device_id"].clone();
    w.put_spaces(&houses);
    let before = w.spaces();
    let out = w.apply(&msg, &c["me"]);
    assert_eq!((out["ret"].as_str(), out["reason"].as_str()), (Some("refused"), Some("founder")));
    assert_eq!(w.spaces(), before, "the founder's seat was moved by a member's statement");
}

/// Sent again, a statement is only confirmed; a statement for an id that was
/// removed does not bring it back.
#[test]
fn a_replay_is_only_confirmed_and_a_removed_id_stays_out() {
    let doc = vectors();
    let c = case(&doc, APPLIED);
    let mut w = W::new(c);
    let msg = arg(c, "msg");
    assert_eq!(w.apply(&msg, &c["me"])["ret"], "applied");
    let after = w.spaces();
    let again = w.apply(&msg, &c["me"]);
    assert_eq!((again["ret"].as_str(), again["reply"].as_str()), (Some("confirmed-again"), Some("done")));
    assert_eq!(w.spaces(), after, "a replay changed the house again");
    let mut w = W::new(c);
    let mut houses: Value = serde_json::from_str(c["seed"]["aregoland_spaces"].as_str().unwrap()).unwrap();
    houses[0]["removedMembers"] = json!([{ "deviceId": msg["next"]["device_id"], "removedAt": "2026-01-01T00:00:00.000Z" }]);
    w.put_spaces(&houses);
    let before = w.spaces();
    let out = w.apply(&msg, &c["me"]);
    assert_eq!(out["reason"], "taken");
    assert_eq!(w.spaces(), before, "a removed id came back through a swap");
}

/// Without an answer about blocks or from the server nothing is applied; a
/// device that is no founder device of the house as it stands writes nothing.
#[test]
fn no_answer_and_no_founder_device_apply_nothing() {
    let doc = vectors();
    let c = case(&doc, APPLIED);
    let msg = arg(c, "msg");
    for web in [Web { blocks: Value::Null, ..Web::default() }, Web { confirm: "unconfirmed", ..Web::default() }, Web { founder_device: false, ..Web::default() }] {
        let mut w = W::new(c);
        w.web = web;
        let before = w.spaces();
        let out = w.apply(&msg, &c["me"]);
        assert!(out["ret"] == "retry-later" || out["ret"] == "ignored", "applied without an answer: {out}");
        assert!(out.get("reply").is_none(), "answered the member without an answer: {out}");
        assert_eq!(w.spaces(), before, "the house changed without an answer");
    }
    let mut w = W::new(c);
    w.web.blocks = json!([{ "id": "b1", "status": "active" }]);
    assert_eq!(w.apply(&msg, &c["me"])["reason"], "blocked");
}

/// An over-long name is cut to 200 units; junk never takes the core down.
#[test]
fn over_long_and_junk_input() {
    let doc = vectors();
    let c = case(&doc, APPLIED);
    let mut w = W::new(c);
    let mut msg = arg(c, "msg");
    msg["next_name"] = json!(format!("  {}  ", "N".repeat(10_000)));
    // The name is outside the signature: the statement still holds.
    assert_eq!(w.apply(&msg, &c["me"])["ret"], "applied");
    let houses: Value = serde_json::from_str(&w.spaces().unwrap()).unwrap();
    let row = houses[0]["members"].as_array().unwrap().iter().find(|m| m["deviceId"] == msg["next"]["device_id"]).unwrap().clone();
    assert_eq!(row["displayName"].as_str().unwrap().len(), 200, "the name was not cut");
    let mut w = W::new(c);
    for junk in [json!({ "space_id": "space-4010z" }), json!({ "space_id": "space-4010z", "old": null, "next": {} })] {
        let out = w.call("applyContinuation", json!({ "msg": junk, "me": c["me"], "acts": true }));
        assert!(out.is_err() || out.as_ref().unwrap()["ret"] != "applied", "junk was applied");
    }
}

/// On the member's device: only this house's founder answers, only the
/// statement kept pending; anything else moves nothing.
#[test]
fn a_foreign_answer_moves_nothing() {
    let doc = vectors();
    let c = case(&doc, "answer: done: the house knows the profile");
    let reply = arg(c, "msg");
    let founder = arg(c, "senderDeviceId");
    let stranger = json!("0123456789abcdef01234567");
    for (msg, sender) in [
        (reply.clone(), stranger.clone()),
        (json!({ "kind": reply["kind"], "space_id": reply["space_id"], "old_id": reply["old_id"], "new_id": reply["new_id"], "at": reply["at"].as_f64().unwrap() + 1.0, "status": "done" }), founder.clone()),
        (json!({ "kind": reply["kind"], "space_id": reply["space_id"], "old_id": reply["new_id"], "new_id": reply["old_id"], "at": reply["at"], "status": "done" }), founder.clone()),
        (json!({ "kind": reply["kind"], "space_id": reply["space_id"], "old_id": reply["old_id"], "new_id": reply["new_id"], "at": reply["at"], "status": "refused", "reason": "blocked" }), stranger.clone()),
    ] {
        let mut w = W::new(c);
        let (spaces, pending) = (w.spaces(), w.pending());
        let out = w.call("applyContinued", json!({ "msg": msg, "senderDeviceId": sender })).unwrap();
        assert_eq!(out["ret"], false, "a foreign answer was taken: {msg}");
        assert_eq!((w.spaces(), w.pending()), (spaces, pending), "a foreign answer changed the stores");
    }
    let mut w = W::new(c);
    let out = w.call("applyContinued", json!({ "msg": reply, "senderDeviceId": founder })).unwrap();
    assert_eq!(out["ret"], true, "the founder's own answer was refused");
}
