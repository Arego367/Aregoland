//! Card 6's founding and closing against the web app's vectors
//! (house-founding.json, 4009z; writer
//! `scripts/native-shared/vectors/house-founding.ts`, written before the web
//! ran them on the core): every case replays through the JSON face the way
//! the adapter calls it — the core asks for each other file's function by its
//! name, in order, and is answered from the case's script — and gives the
//! same answer byte for byte and asks exactly the calls the web code made,
//! with the same arguments (the death proof, which stays on the web, put
//! back where the web passes it).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-founding.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(t: &str) -> Value {
    serde_json::from_str(t).unwrap()
}

struct Case<'a> {
    c: &'a Value,
    /// The web's calls in order, [fn, args].
    calls: Vec<(String, Value)>,
    at: usize,
    /// What each scripted function still answers.
    script: Map<String, Value>,
}

impl Case<'_> {
    fn next(&mut self, f: &str) -> Value {
        let q = self.script.get_mut(f).and_then(Value::as_array_mut).unwrap_or_else(|| panic!("{}: {f} not scripted", self.c["name"]));
        assert!(!q.is_empty(), "{}: {f} asked more often than the web called it", self.c["name"]);
        q.remove(0)
    }

    fn expect(&mut self, f: &str, args: Value) {
        let name = &self.c["name"];
        assert!(self.at < self.calls.len(), "{name}: {f} the web never called");
        let (want_f, want_args) = self.calls[self.at].clone();
        assert_eq!(f, want_f, "{name}: call {}", self.at + 1);
        assert_eq!(args, want_args, "{name}: {f}'s arguments");
        self.at += 1;
    }

    fn answer(&mut self, need: &Value) -> Value {
        let f = need["fn"].as_str().unwrap();
        let args: Vec<Value> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(parsed).unwrap_or(Value::Null)).collect();
        let fails = |v: &Value| v.get("rejects").is_some() || v.get("throws").is_some();
        match f {
            "canSign" => self.c["canSign"].clone(),
            "ownShareableNameAs" => {
                assert_eq!(args, vec![parsed(self.c["args"]["o"].as_str().unwrap())["founderId"].clone()]);
                self.c["ownName"].clone()
            }
            "createSpaceId" | "makeInitialSpacePayState" | "isSpaceDead" => {
                self.expect(f, Value::Array(args));
                self.next(f)
            }
            "createSpaceDeath" => {
                self.expect(f, Value::Array(args));
                let d = self.next(f);
                self.script.insert("__death".into(), d.clone());
                if d.is_null() { Value::Null } else { json!(true) }
            }
            "recordSpaceDeath" => {
                let death = self.script["__death"].clone();
                self.expect(f, json!([death]));
                self.next(f)
            }
            "broadcastSpaceDeath" => {
                let mut a = args[0].clone();
                a["death"] = self.script["__death"].clone();
                let want = parsed(&self.calls[self.at].1.to_string());
                // The web passes {death, members, myDeviceId}: compared as values.
                assert_eq!(a, want[0], "{}: the broadcast", self.c["name"]);
                self.expect(f, want);
                self.next(f);
                Value::Null
            }
            "flushSpacePurges" => {
                self.expect(f, json!([args[0]]));
                let outcome = self.next(f);
                let id = args[0]["onlySpaceId"].as_str().unwrap().to_string();
                // The fallback runs once the outcome is in (beside the close).
                let held = !fails(&outcome) && outcome.get(&id).and_then(Value::as_str) != Some("done");
                self.script.insert("__fallback".into(), json!(args[1] == json!(true) && held));
                Value::Null
            }
            "rememberClosedSpace" | "setPurgePending" | "purgeSpaceData" => {
                self.expect(f, Value::Array(args));
                self.next(f);
                Value::Null
            }
            f => panic!("{}: unknown need {f}", self.c["name"]),
        }
    }
}

fn run(m: &mut AppModel, case: &mut Case, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..64 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ "server": q }))?;
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "asked twice: {k}");
                    let a = case.answer(n);
                    // A function that failed: the adapter's rule threw, the call threw with it.
                    if a.get("rejects").is_some() {
                        return Ok(json!(format!("throws Error: {}", a["rejects"].as_str().unwrap())));
                    }
                    answers.insert(k, a);
                }
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 64 rounds")
}

#[test]
fn house_founding_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 30, "house-founding.json: {} cases", cases.len());
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        let at = c["at"].as_f64().unwrap();
        let cx = Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) };
        let mut m = AppModel::new(cx);
        let op = c["op"].as_str().unwrap();
        let rec = c["args"].as_object().unwrap();
        let mut args = Map::new();
        args.insert("at".into(), json!(at.to_string()));
        if op == "newHouseRecord" {
            args.insert("o".into(), rec["o"].clone());
        } else {
            let space = parsed(rec["space"].as_str().unwrap());
            args.insert("space".into(), rec["space"].clone());
            args.insert("deviceId".into(), json!(c["identity"]["deviceId"].to_string()));
            // The adapter's default: the house's place in the stored list.
            let index = match rec.get("listIndex") {
                Some(t) => parsed(t.as_str().unwrap()),
                None => {
                    let stored: Value = c["stored"].as_str().map(parsed).unwrap_or(json!([]));
                    json!(stored.as_array().unwrap().iter().position(|h| h["id"] == space["id"]).map(|i| i as i64).unwrap_or(-1))
                }
            };
            args.insert("listIndex".into(), json!(index.to_string()));
        }
        let calls: Vec<(String, Value)> = c["calls"].as_array().unwrap().iter().map(|x| (x[0].as_str().unwrap().to_string(), parsed(x[1].as_str().unwrap()))).collect();
        let mut case = Case { c, calls, at: 0, script: c["script"].as_object().unwrap().clone() };
        let got = match run(&mut m, &mut case, op, &args) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(other) => panic!("{}: answer {other}", c["name"]),
            Err(e) => panic!("{}: {e:?}", c["name"]),
        };
        assert_eq!(got, c["ret"], "{}: answer", c["name"]);
        // What the web ran after the close: the directory fallback, exactly when due.
        let rest: Vec<&str> = case.calls[case.at..].iter().map(|(f, _)| f.as_str()).collect();
        let fallback = case.script.get("__fallback") == Some(&json!(true));
        assert_eq!(rest, if fallback { vec!["unregisterPublicSpace"] } else { vec![] }, "{}: calls after the close", c["name"]);
        if fallback {
            assert_eq!(case.calls[case.at].1, json!([parsed(rec["space"].as_str().unwrap())["id"], c["identity"]["deviceId"]]), "{}: the fallback", c["name"]);
        }
    }
}
