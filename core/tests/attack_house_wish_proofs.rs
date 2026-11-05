//! Attacks on the Wünsche write proof and the house's moderation rules (4016a,
//! `core/src/cards/house/wishes_proof.rs`, `wishes_rules.rs`). A Wünsche
//! record travels in other members' snapshots and through house nodes; anyone
//! on the way can change its text, status or vote, move a proof from one
//! record onto another, replay a record into another house or under another
//! kind, date it ahead so it wins every newest-wins comparison, or claim a
//! node's power with his own key. None of it may pass. And the founder's rules
//! come in as a record too: a ladder that lets the smaller offence lock
//! longer, or a flood of categories, must be refused. The signed records are
//! the web's own (the vector file's fixtures), the chain checked by the core's
//! account card (card 2).

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-4016-wuensche";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-proofs.json", env!("CARGO_MANIFEST_DIR"));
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

    fn case(&self, name: &str) -> &Value {
        self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
    }

    /// An argument a named case was called with.
    fn arg(&self, name: &str, k: &str) -> Value {
        serde_json::from_str(self.case(name)["args"][k].as_str().unwrap()).unwrap()
    }

    fn now(&self) -> f64 {
        self.doc["cases"][0]["now"].as_f64().unwrap()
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

    fn expected(&self, kind: &str) -> Value {
        json!({ "spaceId": S, "kind": kind, "now": self.now() })
    }

    fn member_ok(&self, rec: &Value, ex: Value) -> bool {
        self.ask("verifyWishWriteProof", json!({ "record": rec, "expected": ex }), self.now()) == json!(true)
    }

    fn node_ok(&self, rec: &Value, ex: Value) -> bool {
        self.ask("verifyWishNodeProof", json!({ "record": rec, "expected": ex }), self.now()) == json!(true)
    }

    fn node_expected(&self) -> Value {
        self.arg("verify node: the node's verdict", "expected")
    }

    fn valid(&self, rules: &Value) -> bool {
        self.ask("wishRulesAreValid", json!({ "v": rules }), self.now()) == json!(true)
    }
}

fn with(v: &Value, k: &str, x: Value) -> Value {
    let mut o = v.clone();
    o[k] = x;
    o
}

fn with_proof(v: &Value, k: &str, x: Value) -> Value {
    let mut o = v.clone();
    o["writeProof"][k] = x;
    o
}

#[test]
fn a_member_s_record_holds_only_as_it_was_signed() {
    let f = Fx::new();
    let wish = f.arg("verify: a wish", "record");
    assert!(f.member_ok(&wish, f.expected("wish")), "the real record must hold");
    // Every field of the record, changed on the way — the proof covers the whole record.
    for (k, v) in [("text", json!("Etwas anderes")), ("status", json!("gebaut")), ("category", json!("Fehler")), ("authorId", json!("al-other")), ("createdAt", json!("2020-01-01T00:00:00.000Z")), ("updatedAt", json!("2026-10-20T12:00:00.001Z")), ("id", json!("w-9")), ("spaceId", json!("space-other"))] {
        assert!(!f.member_ok(&with(&wish, k, v), f.expected("wish")), "a forged {k} passed");
    }
    // A field added that the writer never wrote.
    assert!(!f.member_ok(&with(&wish, "extra", json!(true)), f.expected("wish")));
    // The vote inside a ballot, flipped.
    let ballot = f.arg("verify: a ballot", "record");
    assert!(f.member_ok(&ballot, f.expected("ballot")));
    let mut flipped = ballot.clone();
    flipped["votes"]["w-1"] = json!("nein");
    assert!(!f.member_ok(&flipped, f.expected("ballot")), "a flipped vote passed");
}

#[test]
fn a_proof_never_moves_to_another_record_house_kind_or_author() {
    let f = Fx::new();
    let wish = f.arg("verify: a wish", "record");
    let other = f.arg("verify: another member's wish", "record");
    // Another member's whole proof on this record, and this proof on his.
    assert!(!f.member_ok(&with(&wish, "writeProof", other["writeProof"].clone()), f.expected("wish")));
    assert!(!f.member_ok(&with(&other, "writeProof", wish["writeProof"].clone()), f.expected("wish")));
    // The signature of another real record.
    let ballot = f.arg("verify: a ballot", "record");
    assert!(!f.member_ok(&with_proof(&wish, "account_signature", ballot["writeProof"]["account_signature"].clone()), f.expected("wish")));
    // Replayed in the neighbour house or read as another kind.
    let mut ex = f.expected("wish");
    ex["spaceId"] = json!("space-4016-nebenan");
    assert!(!f.member_ok(&wish, ex));
    assert!(!f.member_ok(&wish, f.expected("ballot")));
    assert!(!f.member_ok(&with_proof(&wish, "record_kind", json!("ballot")), f.expected("ballot")));
    // Claimed for another author with his keys.
    let b = &f.doc["people"]["B"];
    let claimed = with_proof(&with_proof(&with_proof(&wish, "signer_id", b["id"].clone()), "signer_identity_public_key_jwk", b["publicJwk"].clone()), "signer_account_key_jwk", b["accountJwk"].clone());
    assert!(!f.member_ok(&claimed, f.expected("wish")));
}

#[test]
fn a_record_dated_ahead_cannot_win_for_good() {
    let f = Fx::new();
    let ahead = f.arg("verify: four minutes ahead", "record");
    assert!(f.member_ok(&ahead, f.expected("wish")));
    // Read two minutes earlier it lies six minutes ahead: refused, and no
    // stamp can be cut without breaking the signature.
    let mut early = f.expected("wish");
    early["now"] = json!(f.now() - 120_000.0);
    assert!(!f.member_ok(&ahead, early));
    assert!(!f.member_ok(&with(&ahead, "updatedAt", json!("2026-10-21T12:00:00.000Z")), f.expected("wish")));
}

#[test]
fn only_the_named_node_with_its_own_key_signs_as_a_node() {
    let f = Fx::new();
    let rec = f.arg("verify node: the node's verdict", "record");
    assert!(f.node_ok(&rec, f.node_expected()));
    // A node proof signed by another key, or checked against another node.
    assert!(!f.node_ok(&f.arg("verify node: signed with another key", "record"), f.node_expected()));
    let mut ex = f.node_expected();
    ex["nodeId"] = json!("node-other");
    assert!(!f.node_ok(&rec, ex));
    // The verdict changed on the way; a member's proof offered as a node's.
    assert!(!f.node_ok(&with(&rec, "status", json!("abgelehnt")), f.node_expected()));
    let wish = f.arg("verify: a wish", "record");
    let mut wex = f.node_expected();
    wex["kind"] = json!("wish");
    assert!(!f.node_ok(&wish, wex));
    // A node proof offered as a member's never holds either.
    assert!(!f.member_ok(&rec, f.expected("verdict")));
    // A WebAuthn hull, a private key handed in as the node's.
    let sig = rec["writeProof"]["node_signature"].as_str().unwrap().to_string();
    assert!(!f.node_ok(&with_proof(&rec, "node_signature", json!(format!("WA1:{sig}"))), f.node_expected()));
    let mut private = f.node_expected();
    private["nodeKeyJwk"]["d"] = json!("AAAA");
    assert!(!f.node_ok(&rec, private));
}

#[test]
fn rules_that_punish_the_smaller_offence_harder_are_refused() {
    let f = Fx::new();
    let rules = f.arg("valid: the defaults", "v");
    assert!(f.valid(&rules));
    assert!(!f.valid(&with(&rules, "ladder", json!([{ "from": 2, "days": 30 }, { "from": 4, "days": 1 }]))));
    assert!(!f.valid(&with(&rules, "ladder", json!([{ "from": 4, "days": 1 }, { "from": 2, "days": 7 }]))));
    assert!(!f.valid(&with(&rules, "spamPoints", json!(1e300))));
    assert!(!f.valid(&with(&rules, "banSuggestAt", json!(-1))));
    // The same category twice under another case is no second category
    // (lower case, not case folding: „Straße" and „STRASSE" stay two).
    assert!(!f.valid(&with(&rules, "categories", json!(["Idee", "IDEE"]))));
    assert!(f.valid(&with(&rules, "categories", json!(["Straße", "STRASSE"]))));
}

#[test]
fn over_long_and_odd_input_stays_bounded() {
    let f = Fx::new();
    let wish = f.arg("verify: a wish", "record");
    let t = Instant::now();
    // A megabyte of text in the record: refused (it is not what was signed), in time.
    assert!(!f.member_ok(&with(&wish, "text", json!("a".repeat(1 << 20))), f.expected("wish")));
    // A deeply nested and a wide record.
    let mut deep = json!(1);
    for _ in 0..200 {
        deep = json!({ "x": deep });
    }
    assert!(!f.member_ok(&with(&wish, "nest", deep), f.expected("wish")));
    // (5,000 members: the core's JSON object reader is quadratic in width.)
    assert!(!f.member_ok(&with(&wish, "wide", Value::Object((0..5_000).map(|i| (format!("k{i}"), json!(i))).collect())), f.expected("wish")));
    // A hundred thousand categories, a thousand-step ladder: a plain no.
    let rules = f.arg("valid: the defaults", "v");
    assert!(!f.valid(&with(&rules, "categories", Value::Array((0..100_000).map(|i| json!(format!("K{i}"))).collect()))));
    assert!(!f.valid(&with(&rules, "ladder", Value::Array((1..=1000).map(|i| json!({ "from": i, "days": i })).collect()))));
    assert!(t.elapsed() < Duration::from_secs(60), "{:?}", t.elapsed());
    // Values of every other shape are a plain no.
    for v in [json!(null), json!(5), json!("wish"), json!([wish.clone()]), json!({}), json!({ "writeProof": { "v": 1 } })] {
        assert!(!f.member_ok(&v, f.expected("wish")), "{v}");
        assert!(!f.node_ok(&v, f.node_expected()), "{v}");
        assert!(!f.valid(&v), "{v}");
    }
}
