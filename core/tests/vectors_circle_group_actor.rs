//! A circle group's actor proofs against the web app's vectors
//! (circle-group-actor.json, 4010w; writer
//! `scripts/native-shared/vectors/circle-group-actor.ts`, written before the
//! web ran it on the core). Each case replays the adapter's way: the op with
//! what the web answered from the case's stores (this device's identity,
//! account key, certificate and roster, the group member lists), card 2's
//! checks on the core's own account card, the strings the web signed, and the
//! web's build caches as the cases fill and reset them. The answer, the proven
//! pairs and the proven founder actors after each case are the web's.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const CERT_DOMAIN: &str = "aregoland-account-key-cert:v1:";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-group-actor.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn jv(c: &Value, k: &str) -> Option<Jv> {
    c[k].as_str().and_then(Jv::parse)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

struct Rig<'a> {
    account: &'a AppModel,
    c: &'a Value,
    cache: &'a mut HashMap<String, Value>,
    founder_cache: &'a mut HashMap<String, Value>,
}

impl Rig<'_> {
    fn my_id(&self) -> Option<Jv> {
        jv(self.c, "identity").and_then(|i| i.get("deviceId").cloned())
    }

    fn answer(&mut self, need: &Value) -> Value {
        let a: Vec<Value> = need["args"].as_array().unwrap().clone();
        let c = self.c;
        let name = c["name"].as_str().unwrap();
        let text = |v: Option<Jv>| v.map_or(Value::Null, |v| json!(v.text()));
        match need["fn"].as_str().unwrap() {
            "me" => match jv(c, "identity") {
                Some(i) => {
                    let mut o = Jv::obj();
                    o.set("deviceId", i.get("deviceId").cloned().unwrap_or(Jv::Null));
                    if let Some(k) = i.get("publicKeyJwk") {
                        o.set("publicKeyJwk", k.clone());
                    }
                    json!(Jv::Obj(o).text())
                }
                None => Value::Null,
            },
            "further" => Value::Null,
            "members" => {
                let group = parsed(&a[0]);
                let all = jv(c, "groups");
                text(Some(all.and_then(|g| g.get(group.as_str().unwrap_or("")).cloned()).unwrap_or(Jv::Arr(Vec::new()))))
            }
            "accountKey" => {
                let who = Jv::parse(a[0].as_str().unwrap()).unwrap_or(Jv::Null);
                if self.my_id().is_some_and(|me| me.strict_eq(&who)) { text(jv(c, "account").and_then(|r| r.get("publicKeyJwk").cloned())) } else { Value::Null }
            }
            "lineage" => json!("[]"),
            "roster" => {
                let list: Vec<Jv> = match jv(c, "roster") {
                    Some(Jv::Obj(o)) => o.iter().map(|(_, v)| v.clone()).collect(),
                    _ => Vec::new(),
                };
                json!(Jv::Arr(list).text())
            }
            "actorCertSig" | "certSig" => {
                let account = jv(c, "account").and_then(|r| r.get("publicKeyJwk").cloned());
                let stored = jv(c, "cert");
                let canonical = account.as_ref().map(|k| {
                    let mut o = Jv::obj();
                    for f in ["kty", "crv", "x", "y"] {
                        o.set(f, k.get(f).cloned().unwrap_or(Jv::Null));
                    }
                    Jv::Obj(o).text()
                });
                if let (Some(s), Some(p)) = (&stored, &canonical) {
                    if s.get("pub").and_then(Jv::as_str).map(|u| String::from_utf16_lossy(u)) == Some(p.clone()) {
                        return s.get("sig").map_or(Value::Null, |v| v.to_value());
                    }
                }
                if need["fn"] == "certSig" {
                    return Value::Null;
                }
                // A software account key makes it without a touch: the web signed it in this case.
                let made = canonical.and_then(|p| c["signed"].as_array().unwrap().iter().find(|s| s[0] == json!(format!("{CERT_DOMAIN}{p}"))).map(|s| s[1].clone()));
                made.unwrap_or(Value::Null)
            }
            "cached" => self.cache.get(parsed(&a[0]).as_str().unwrap()).cloned().unwrap_or(Value::Null),
            "founderCached" => self.founder_cache.get(parsed(&a[0]).as_str().unwrap()).cloned().unwrap_or(Value::Null),
            "remember" => {
                let key = parsed(&a[0]).as_str().unwrap().to_string();
                self.founder_cache.insert(key, a[1].clone());
                Value::Null
            }
            "deviceCert" | "actorCert" => {
                let mut q = named(&["deviceId", "identity", "account", "cert", "lineage"], &a);
                q.insert("q".into(), json!("certificate"));
                q.insert("actor".into(), json!(need["fn"] == "actorCert"));
                self.account.query(Card::Account, json!({ "cert": q })).unwrap()
            }
            "judgePin" => {
                let mut q = Map::new();
                q.insert("q".into(), json!("judge"));
                q.insert("pin".into(), parsed(&a[0]));
                if let Some(t) = a[1].as_str() {
                    q.insert("candidate".into(), json!(t));
                }
                self.account.query(Card::Account, json!({ "lineage": q })).unwrap()
            }
            "sign" => {
                let canonical = parsed(&a[0]);
                c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
            }
            "absorb" => json!(0),
            f => panic!("{name}: unknown need {f}"),
        }
    }

    fn run(&mut self, m: &mut AppModel, op: &str, args: &Map<String, Value>, write: bool) -> Value {
        let name = self.c["name"].as_str().unwrap().to_string();
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = args.clone();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!("1792584000000"));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let v = m.query(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            if let Some(need) = v.get("need").filter(|_| v.is_object()) {
                for n in need.as_array().unwrap().clone() {
                    let k = n["key"].as_str().unwrap().to_string();
                    let a = self.answer(&n);
                    answers.insert(k, a);
                }
                continue;
            }
            if !write {
                return v;
            }
            let mut q = args.clone();
            q.insert("op".into(), json!(op));
            q.insert("clock".into(), json!("1792584000000"));
            q.insert("answers".into(), Value::Object(answers));
            return m.act(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        }
        panic!("{name}: still asking");
    }

    /// The adapter's build: the proof, remembered under its key.
    fn build(&mut self, m: &mut AppModel, op: &str, group: &Value) -> Value {
        let mut a = Map::new();
        a.insert("groupId".into(), group.clone());
        let out = self.run(m, op, &a, false);
        let w: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
        if w.is_null() {
            return json!("null");
        }
        let proof_text = json!(Jv::parse(out.as_str().unwrap()).unwrap().get("proof").unwrap().text());
        if let Some(k) = w["key"].as_str() {
            let cache = if op == "buildGroupActorProof" { &mut *self.cache } else { &mut *self.founder_cache };
            cache.insert(k.to_string(), proof_text.clone());
        }
        proof_text
    }
}

fn s(v: &Value) -> Map<String, Value> {
    v.as_object().unwrap().clone()
}

#[test]
fn circle_group_actor_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 50, "circle-group-actor.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
    let (mut cache, mut founder_cache) = (HashMap::new(), HashMap::new());
    let ids: Vec<Value> = ["M", "D", "X"].iter().map(|k| doc["people"][*k]["id"].clone()).collect();
    let groups = [json!("group-111111111111111111111111"), json!("group-222222222222222222222222"), doc["bound"].clone()];
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let mut rig = Rig { account: &account, c, cache: &mut cache, founder_cache: &mut founder_cache };
        let args = s(&c["args"]);
        let got = match c["fn"].as_str().unwrap() {
            "resetGroupActorProofCacheForTests" => {
                rig.cache.clear();
                json!("null")
            }
            "clearProvenFounderActors" => {
                rig.founder_cache.clear();
                rig.run(&mut m, "clearProvenFounderActors", &Map::new(), false);
                json!("null")
            }
            "buildGroupActorProof" | "buildFounderActorProof" => rig.build(&mut m, c["fn"].as_str().unwrap(), &args["groupId"]),
            "groupPacketJson" => {
                let group = args.get("groupId").cloned();
                let proof = group.as_ref().map(|g| rig.build(&mut m, "buildGroupActorProof", g)).unwrap_or(json!("null"));
                let founder = match (&group, args.get("opts").map(parsed)) {
                    (Some(g), Some(o)) if o["asFounder"] == true => rig.build(&mut m, "buildFounderActorProof", g),
                    _ => json!("null"),
                };
                let mut a = Map::new();
                a.insert("msg".into(), args["msg"].clone());
                a.insert("proof".into(), proof);
                a.insert("founder".into(), founder);
                rig.run(&mut m, "groupPacket", &a, false)
            }
            "absorbGroupActorProof" => {
                rig.run(&mut m, "absorbGroupActorProof", &args, true);
                json!("null")
            }
            "primeOwnFounderActor" => rig.run(&mut m, "primeOwnFounderActor", &args, true),
            f => rig.run(&mut m, f, &args, false),
        };
        let got = if got.is_null() { json!("null") } else { got };
        let want = if c["ret"].is_null() { json!("null") } else { c["ret"].clone() };
        assert_eq!(got, want, "{name}: answer");
        let pairs = rig.run(&mut m, "provenKinshipPairs", &Map::new(), false);
        assert_eq!(pairs, c["pairs"], "{name}: proven pairs");
        let mut founders = Vec::new();
        for g in &groups {
            for d in &ids {
                let mut a = Map::new();
                a.insert("groupId".into(), json!(g.to_string()));
                a.insert("deviceId".into(), json!(d.to_string()));
                if rig.run(&mut m, "isProvenFounderActor", &a, false) == json!("true") {
                    founders.push(json!([g, d]));
                }
            }
        }
        assert_eq!(json!(Value::Array(founders).to_string()), c["founders"], "{name}: proven founder actors");
    }
}
