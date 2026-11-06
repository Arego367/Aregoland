//! The house's Wünsche, slice d, against the web app's vectors
//! (house-wish-writes.json, 4016d; writer
//! `scripts/native-shared/vectors/house-wish-writes.ts`, written before the
//! web ran them on the core). Every case replays the way the adapter runs it
//! — `wishWrite` (queried until nothing is missing, then acted), the proof
//! (`createWishWriteProof`, answered from what the web read of the device and
//! the strings it signed), `attachWishProof`; a decision with its hide and
//! the ladder's lock; a lock with its private reason — and must answer the
//! web's answer byte for byte, change exactly the stores it changed and fire
//! the unsigned event as often. Card 2's chain is the core's own.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const KEYS: [&str; 12] = [
    "aregoland_space_wishes", "aregoland_space_wish_points", "aregoland_space_wish_comments", "aregoland_space_wish_ballots",
    "aregoland_space_wish_verdicts", "aregoland_space_wish_hides", "aregoland_space_wish_rules", "aregoland_space_wish_reports",
    "aregoland_space_wish_decisions", "aregoland_space_wish_locks", "aregoland_space_wish_lock_notes", "aregoland_space_wish_nodes",
];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-writes.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn jv(t: &str) -> Jv {
    Jv::parse(t).unwrap()
}

fn get(v: &Jv, k: &str) -> Jv {
    v.get(k).cloned().unwrap_or(Jv::Null)
}

struct Rig {
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
    now: f64,
    case: Value,
    me: String,
    unsigned: u64,
}

impl Rig {
    fn new(doc: &Value, c: &Value) -> Rig {
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        let put = |k: &str, v: &Value| {
            if let Some(t) = v.as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        };
        for k in KEYS {
            put(k, &doc["store"][k]);
            put(k, &c["store"][k]);
        }
        put("aregoland_spaces", &doc["spaces"]);
        let mk = |s: Arc<MemoryStore>, at: f64| AppModel::new(Context { store: s, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        let m = mk(store.clone(), now);
        let me = c["me"].as_str().unwrap_or("").to_string();
        Rig { store, m, account: mk(Arc::new(MemoryStore::default()), 0.0), now, case: c.clone(), me, unsigned: 0 }
    }

    fn stores(&self) -> Map<String, Value> {
        KEYS.iter().filter_map(|k| self.store.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| ((*k).to_string(), Value::String(String::from_utf8(b).unwrap())))).collect()
    }

    fn answer(&self, n: &Value) -> Value {
        let a: Vec<Value> = n["args"].as_array().unwrap().clone();
        match n["fn"].as_str().unwrap() {
            "chain" => {
                let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                q.insert("q".into(), json!("chain"));
                q.insert("stored".into(), json!(true));
                self.account.query(Card::Account, json!({ "cert": q })).unwrap()
            }
            "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap_or("")).map(|ms| json!(ms as f64)).unwrap_or(Value::Null),
            "newId" => self.case["ids"][0].clone(),
            "signer" => self.case["device"]["signer"].clone(),
            "cert" => self.case["device"]["cert"].clone(),
            "sign" => {
                let canonical = parsed(&a[0]);
                self.case["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{}: the web never signed {canonical}", self.case["name"]))[1].clone()
            }
            f => panic!("unknown need {f}"),
        }
    }

    /// One op with its arguments as core values; `act` = a writer of part `wishes`.
    fn call(&mut self, op: &str, args: &[(&str, Jv)], act: bool) -> Jv {
        let base: Map<String, Value> = args.iter().map(|(k, v)| ((*k).to_string(), json!(v.text()))).collect();
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            let out = self.m.query(Card::House, json!({ "roles": q.clone() })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                let out = if act {
                    q.remove("q");
                    q.insert("op".into(), json!(op));
                    self.m.act(Card::House, json!({ "wishes": q })).unwrap()
                } else {
                    out
                };
                return out.as_str().map(jv).unwrap_or(Jv::Null);
            };
            for n in need.clone() {
                let v = self.answer(&n);
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }

    fn me(&self) -> Jv {
        Jv::Str(self.me.encode_utf16().collect())
    }

    /// `writeOwn` as the adapter runs it.
    fn write_own(&mut self, writer: &str, kind: &str, space: &Jv, input: Jv) -> Jv {
        let me = self.me();
        let out = self.call("wishWrite", &[("writer", jv(&format!("\"{writer}\""))), ("spaceId", space.clone()), ("input", input), ("me", me)], true);
        if !matches!(out.get("ok"), Some(Jv::Bool(true))) {
            return out;
        }
        let record = get(&out, "record");
        let k = jv(&format!("\"{kind}\""));
        let proof = self.call("createWishWriteProof", &[("kind", k.clone()), ("record", record.clone())], false);
        if matches!(proof, Jv::Null) {
            self.unsigned += 1;
            return out;
        }
        self.call("attachWishProof", &[("kind", k), ("record", record.clone()), ("proof", proof.clone())], true);
        let mut signed = record;
        if let Jv::Obj(o) = &mut signed {
            o.set("writeProof", proof);
        }
        let mut res = Jv::obj();
        res.set("ok", Jv::Bool(true));
        res.set("record", signed);
        Jv::Obj(res)
    }

    fn set_lock(&mut self, space: &Jv, person: Jv, days: Jv, reason: Jv) -> Jv {
        let t = self.call("wishLockTimes", &[("days", days)], false);
        if matches!(t, Jv::Null) {
            return jv(r#"{"ok":false,"reason":"invalid"}"#);
        }
        let mut note = Jv::obj();
        note.set("personId", person.clone());
        note.set("lockSetAt", get(&t, "setAt"));
        note.set("reason", reason);
        let n = self.write_own("setWishLockNote", "lockNote", space, Jv::Obj(note));
        if !matches!(n.get("ok"), Some(Jv::Bool(true))) {
            return n;
        }
        let mut lock = Jv::obj();
        lock.set("personId", person);
        lock.set("setAt", get(&t, "setAt"));
        lock.set("until", get(&t, "until"));
        self.write_own("setWishLock", "lock", space, Jv::Obj(lock))
    }

    fn obj(pairs: &[(&str, Jv)]) -> Jv {
        let mut o = Jv::obj();
        for (k, v) in pairs {
            o.set(k, v.clone());
        }
        Jv::Obj(o)
    }

    /// The web function of the case, as the adapter runs it.
    fn run(&mut self) -> Jv {
        let args: Map<String, Value> = self.case["args"].as_object().unwrap().clone();
        let a = |k: &str| args.get(k).and_then(Value::as_str).map(jv).unwrap_or(Jv::Null);
        let space = a("spaceId");
        let fun = self.case["fn"].as_str().unwrap().to_string();
        match fun.as_str() {
            "postWish" => self.write_own("postWish", "wish", &space, a("input")),
            "addWishPoint" => self.write_own("addWishPoint", "point", &space, Rig::obj(&[("wishId", a("wishId")), ("text", a("text"))])),
            "addWishComment" => self.write_own("addWishComment", "comment", &space, Rig::obj(&[("wishId", a("wishId")), ("text", a("text"))])),
            "castWishVote" => self.write_own("castWishVote", "ballot", &space, Rig::obj(&[("itemId", a("itemId")), ("vote", a("vote"))])),
            "setWishVerdicts" => {
                let mut out = Vec::new();
                if let Jv::Arr(items) = a("items") {
                    for it in items {
                        out.push(self.write_own("setWishVerdict", "verdict", &space, Rig::obj(&[("itemId", get(&it, "itemId")), ("itemKind", get(&it, "itemKind")), ("status", a("status")), ("reason", a("reason"))])));
                    }
                }
                Jv::Arr(out)
            }
            "setWishHidden" => self.write_own("setWishHidden", "hide", &space, Rig::obj(&[("targetId", a("targetId")), ("targetKind", a("targetKind")), ("hidden", a("hidden")), ("reason", a("reason"))])),
            "setWishRules" => self.write_own("setWishRules", "rules", &space, Rig::obj(&[("values", a("values"))])),
            "setWishNode" => self.write_own("setWishNode", "node", &space, a("input")),
            "reportWishItem" => self.write_own("reportWishItem", "report", &space, Rig::obj(&[("targetId", a("targetId")), ("targetKind", a("targetKind")), ("offence", a("offence"))])),
            "decideWishReport" => {
                let input = a("input");
                let res = self.write_own("decideWishReport", "decision", &space, Rig::obj(&[("targetId", get(&input, "targetId")), ("targetKind", get(&input, "targetKind")), ("offence", get(&input, "offence")), ("outcome", get(&input, "outcome"))]));
                let ok = matches!(res.get("ok"), Some(Jv::Bool(true)));
                let outcome = get(&input, "outcome").text();
                if ok && outcome != "\"no-violation\"" {
                    self.write_own("setWishHidden", "hide", &space, Rig::obj(&[("targetId", get(&input, "targetId")), ("targetKind", get(&input, "targetKind")), ("hidden", Jv::Bool(true)), ("reason", get(&input, "hideReason"))]));
                }
                if ok && outcome == "\"violation\"" {
                    let person = get(&get(&res, "record"), "personId");
                    let days = self.call("wishLockAfterDecision", &[("spaceId", space.clone()), ("personId", person.clone())], false);
                    if matches!(days, Jv::Num(d) if d > 0.0) {
                        self.set_lock(&space, person, days, get(&input, "hideReason"));
                    }
                }
                res
            }
            "setWishLock" => self.set_lock(&space, a("personId"), a("days"), a("reason")),
            "liftWishLock" => self.write_own("liftWishLock", "lock", &space, Rig::obj(&[("personId", a("personId"))])),
            "revokeWishPoints" => self.write_own("revokeWishPoints", "decision", &space, Rig::obj(&[("targetId", a("targetId"))])),
            "ownBallot" => {
                let me = self.me();
                self.call("ownBallot", &[("spaceId", space), ("me", me)], false)
            }
            "ownWishLockNotice" => {
                let me = self.me();
                let mut p = vec![("spaceId", space), ("me", me)];
                if args.contains_key("now") {
                    p.push(("now", a("now")));
                }
                self.call("ownWishLockNotice", &p, false)
            }
            "wishNodeGrant" => self.call("wishNodeGrant", &[("spaceId", space), ("nodeId", a("nodeId"))], false),
            "verdictAudience" => self.call("verdictAudience", &[("spaceId", space), ("itemIds", a("itemIds")), ("exceptMemberId", a("exceptMemberId"))], false),
            f @ ("readWishRules" | "spaceHasWishes") => self.call(f, &[("spaceId", space)], false),
            f => panic!("unknown fn {f}"),
        }
    }
}

#[test]
fn house_wish_writes_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 80, "house-wish-writes.json: {} cases", cases.len());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let mut rig = Rig::new(&doc, c);
        let before = rig.stores();
        let got = rig.run();
        assert_eq!(Value::String(got.text()), c["ret"], "{name}: answer");
        let after = rig.stores();
        let changed: Map<String, Value> = KEYS.iter().filter(|k| after.get(**k) != before.get(**k)).map(|k| ((*k).to_string(), after.get(*k).cloned().unwrap_or(Value::Null))).collect();
        assert_eq!(Value::Object(changed), c["after"], "{name}: the stores it changed");
        assert_eq!(json!(rig.unsigned), c["unsigned"], "{name}: unsigned events");
    }
}
