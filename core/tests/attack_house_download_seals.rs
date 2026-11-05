//! Attacks on the download area's signatures (4015b,
//! `core/src/cards/house/download_seals.rs`). A seal rides in every download
//! record and onto the public page; an entitlement travels through other
//! members' devices to the account it names. Anyone on the way can change a
//! field, move a signature from one record to another, replay a delegate's
//! record after his delegation was withdrawn, offer one house's record in
//! another or swap the wrapped key for his own. None of it may pass the check.
//! The signed records are the web's own (the vector file's fixtures), checked
//! by the core's account card (card 2).

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const DAY: f64 = 86_400_000.0;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-download-seals.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Fx {
    doc: Value,
    account: AppModel,
    model: AppModel,
}

impl Fx {
    fn new() -> Fx {
        let mk = || AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        Fx { doc: doc(), account: mk(), model: mk() }
    }

    /// The record a named case of the vector file made.
    fn made(&self, name: &str) -> Value {
        let c = self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"));
        serde_json::from_str(c["ret"].as_str().unwrap()).unwrap()
    }

    fn person(&self, k: &str) -> Value {
        self.doc["people"][k].clone()
    }

    fn ask(&self, op: &str, args: Value, now: f64) -> Value {
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = Map::new();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            for (k, v) in args.as_object().unwrap() {
                q.insert(k.clone(), json!(v.to_string()));
            }
            let out = self.model.query(Card::House, json!({ "roles": q })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                return serde_json::from_str(out.as_str().unwrap()).unwrap();
            };
            for n in need {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let v = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "dateParse" => Value::Null,
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }

    fn now(&self) -> f64 {
        self.doc["cases"][0]["now"].as_f64().unwrap()
    }

    fn expected(&self) -> Value {
        json!({ "spaceId": "space-4015-downloads", "founderId": self.person("F")["id"], "now": self.now() })
    }

    fn seal_ok(&self, seal: &Value, ex: Value) -> bool {
        self.ask("verifySpaceDownloadSeal", json!({ "seal": seal, "expected": ex }), self.now()) == json!(true)
    }

    fn grant_ok(&self, ent: &Value, ex: Value) -> bool {
        self.ask("verifySpaceDownloadEntitlement", json!({ "ent": ent, "expected": ex }), self.now()) == json!(true)
    }
}

fn with(v: &Value, k: &str, x: Value) -> Value {
    let mut o = v.clone();
    o[k] = x;
    o
}

#[test]
fn a_seal_holds_only_for_exactly_its_file() {
    let f = Fx::new();
    let seal = f.made("seal: the founder");
    assert!(f.seal_ok(&seal, f.expected()), "the real seal must hold");
    // Every field the seal binds, changed on the way.
    for (k, v) in [
        ("content_hash", json!("cd".repeat(32))), ("size_bytes", json!(1)), ("file_name", json!("Plan.pdf.exe")), ("version", json!("9")),
        ("access", json!("bound")), ("entry_id", json!("dl-other")), ("sealed_at", json!("2026-10-21T11:59:00.000Z")), ("founder_id", json!(f.person("X")["id"])),
    ] {
        assert!(!f.seal_ok(&with(&seal, k, v.clone()), f.expected()), "a forged {k} passed");
    }
    // The record beside it claiming another file.
    let mut ex = f.expected();
    ex["contentHash"] = json!("cd".repeat(32));
    assert!(!f.seal_ok(&seal, ex));
    // A signature moved over from another real seal.
    let other = f.made("seal: the founder, bound, a name with quotes and umlauts");
    assert!(!f.seal_ok(&with(&seal, "account_signature", other["account_signature"].clone()), f.expected()));
    // The signer's keys swapped for a stranger's.
    assert!(!f.seal_ok(&with(&seal, "founder_account_key_jwk", f.person("X")["accountJwk"].clone()), f.expected()));
}

#[test]
fn a_withdrawn_or_expired_delegate_cannot_replay() {
    let f = Fx::new();
    let seal = f.made("seal: the delegate with the room power");
    let ent = f.made("grant: the delegate with the room power");
    assert!(f.seal_ok(&seal, f.expected()) && f.grant_ok(&ent, f.expected()));
    // His withdrawal is known: a new record from him no longer passes …
    let revoke = serde_json::from_str::<Value>(f.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == "seal verify: the delegate's, his withdrawal known").unwrap()["args"]["expected"].as_str().unwrap()).unwrap()["knownDelegations"].clone();
    let mut ex = f.expected();
    ex["knownDelegations"] = revoke.clone();
    assert!(!f.seal_ok(&seal, ex.clone()) && !f.grant_ok(&ent, ex.clone()));
    // … one kept from before stays (S15).
    ex["grandfathered"] = json!(true);
    assert!(f.seal_ok(&seal, ex.clone()) && f.grant_ok(&ent, ex));
    // Past its end he cannot sign anew; his delegation stripped or swapped never helps.
    let mut late = f.expected();
    late["now"] = json!(f.now() + 40.0 * DAY);
    assert!(!f.seal_ok(&seal, late));
    let mut bare = seal.clone();
    bare.as_object_mut().unwrap().remove("delegation");
    assert!(!f.seal_ok(&bare, f.expected()));
    // Read as if the founder had signed: the chain does not open.
    let mut as_founder = seal.clone();
    as_founder.as_object_mut().unwrap().remove("issuer_id");
    assert!(!f.seal_ok(&as_founder, f.expected()));
    // The role power alone never seals.
    assert!(!f.seal_ok(&f.made("seal: a delegate with the role power only signs (and is refused later)"), f.expected()));
}

#[test]
fn an_entitlement_binds_its_account_and_its_key() {
    let f = Fx::new();
    let ent = f.made("grant: the founder");
    assert!(f.grant_ok(&ent, f.expected()));
    // The wrapped key swapped for the carrier's own.
    assert!(!f.grant_ok(&with(&ent, "wrapped_key", json!("Y2FycmllcidzIG93bg==")), f.expected()));
    // The account key swapped, the id kept — and both swapped.
    let x = f.person("X");
    assert!(!f.grant_ok(&with(&ent, "account_public_key_jwk", x["accountJwk"].clone()), f.expected()));
    let both = with(&with(&ent, "account_public_key_jwk", x["accountJwk"].clone()), "account_id", x["id"].clone());
    assert!(!f.grant_ok(&both, f.expected()));
    // Asked for another account, or another entry.
    let mut ex = f.expected();
    ex["accountId"] = x["id"].clone();
    assert!(!f.grant_ok(&ent, ex));
    // Expired, its expiry removed, made unlimited.
    let timed = f.made("grant: the founder, with an expiry");
    let mut later = f.expected();
    later["now"] = json!(f.now() + 11.0 * DAY);
    assert!(!f.grant_ok(&timed, later));
    assert!(!f.grant_ok(&with(&timed, "expires_at", Value::Null), f.expected()));
    let mut gone = timed.clone();
    gone.as_object_mut().unwrap().remove("expires_at");
    assert!(!f.grant_ok(&gone, f.expected()));
}

#[test]
fn one_kind_or_one_house_is_never_another() {
    let f = Fx::new();
    let seal = f.made("seal: the founder");
    let ent = f.made("grant: the founder");
    assert!(!f.grant_ok(&seal, f.expected()));
    assert!(!f.seal_ok(&ent, f.expected()));
    // The entitlement's signature on a seal of the same house.
    assert!(!f.seal_ok(&with(&seal, "account_signature", ent["account_signature"].clone()), f.expected()));
    // Offered in the neighbour house.
    let mut ex = f.expected();
    ex["spaceId"] = json!("space-4015-nebenan");
    assert!(!f.seal_ok(&seal, ex.clone()) && !f.grant_ok(&ent, ex));
    // A seal that leans on a stamp from far in the future.
    let mut early = f.expected();
    early["now"] = json!(f.now() - 3.0 * DAY);
    assert!(!f.seal_ok(&seal, early));
}

#[test]
fn over_long_and_odd_input_stays_bounded() {
    let f = Fx::new();
    let seal = f.made("seal: the founder");
    // A megabyte name, a hundred thousand known delegations: refused, in time.
    let t = Instant::now();
    assert!(!f.seal_ok(&with(&seal, "file_name", json!("a".repeat(1 << 20))), f.expected()));
    let mut ex = f.expected();
    ex["knownDelegations"] = Value::Array((0..100_000).map(|i| json!({ "delegate_device_id": format!("d{i}"), "issued_at": 1, "expires_at": 2, "capabilities": [] })).collect());
    let del = f.made("seal: the delegate with the room power");
    assert!(f.seal_ok(&del, ex));
    assert!(t.elapsed() < Duration::from_secs(60), "{:?}", t.elapsed());
    // Values of every other shape are a plain no.
    for v in [json!(null), json!(5), json!("seal"), json!([seal.clone()]), json!({}), json!({ "v": 1 })] {
        assert!(!f.seal_ok(&v, f.expected()), "{v}");
        assert!(!f.grant_ok(&v, f.expected()), "{v}");
    }
}
