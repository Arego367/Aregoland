//! The batched questions under a flood (4011j / 4011v): a run that asks the
//! web 50 000 different questions — one per entry of an over-long member list
//! — notes each once, in its order, and stays linear. Both the house parts'
//! `sync::ask` (start module) and the circle's `ask` (both modules) deduped by
//! scanning the whole list per question before: a 50 000-entry list took ten
//! minutes in the house ownership check (4011j).

use std::time::{Duration, Instant};

use aregoland_core::cards::circle::ask::Ask as CircleAsk;
use aregoland_core::cards::house::sync::ask::{Ask as HouseAsk, Halt};
use aregoland_core::jsv::jv::{u16s, Jv};
use serde_json::{json, Value};

const N: usize = 50_000;
const BOUND: Duration = Duration::from_secs(5);

fn needs(done: Value) -> Vec<Value> {
    done["need"].as_array().cloned().unwrap_or_default()
}

#[test]
fn the_house_questions_stay_linear_under_a_flood() {
    let mut ask = HouseAsk::new(None).unwrap();
    let t = Instant::now();
    for i in 0..N {
        let args = vec![Value::String(format!("m-{i}"))];
        assert!(ask.rule("proven", args.clone()).is_none());
        // The same question again in the same run is not noted twice.
        assert!(ask.rule("proven", args).is_none());
        if i % 5_000 == 0 {
            assert!(t.elapsed() < BOUND, "past the bound after {i} questions: {:?}", t.elapsed());
        }
    }
    let need = needs(ask.finish(Ok::<Value, Halt>(Value::Null)).unwrap());
    assert!(t.elapsed() < BOUND, "took {:?}", t.elapsed());
    assert_eq!(need.len(), N);
    assert_eq!(need[0]["args"][0], json!("m-0"));
    assert_eq!(need[N - 1]["args"][0], json!(format!("m-{}", N - 1)));
}

#[test]
fn the_circle_questions_stay_linear_under_a_flood() {
    let mut ask = CircleAsk::new(None).unwrap();
    let me = Jv::Str(u16s("me"));
    let t = Instant::now();
    for i in 0..N {
        let id = Jv::Str(u16s(&format!("m-{i}")));
        assert!(!ask.account_proven(Some(&id), Some(&me)));
        assert!(!ask.account_proven(Some(&id), Some(&me)));
        if i % 5_000 == 0 {
            assert!(t.elapsed() < BOUND, "past the bound after {i} questions: {:?}", t.elapsed());
        }
    }
    let need = needs(ask.finish(Ok(Value::Null)).unwrap());
    assert!(t.elapsed() < BOUND, "took {:?}", t.elapsed());
    assert_eq!(need.len(), N);
    assert_eq!(need[0]["args"][0], json!("\"m-0\""));
    assert_eq!(need[N - 1]["args"][1], json!("\"me\""));
}

#[test]
fn an_answered_question_is_not_asked_again() {
    let mut answers = serde_json::Map::new();
    let key = Value::Array(vec![json!("accountProven"), json!("\"m-1\""), json!("\"me\"")]).to_string();
    answers.insert(key, json!(true));
    let mut ask = CircleAsk::new(Some(Value::Object(answers))).unwrap();
    assert!(ask.account_proven(Some(&Jv::Str(u16s("m-1"))), Some(&Jv::Str(u16s("me")))));
    assert!(!ask.account_proven(Some(&Jv::Str(u16s("m-2"))), Some(&Jv::Str(u16s("me")))));
    let need = needs(ask.finish(Ok(Value::Null)).unwrap());
    assert_eq!(need.len(), 1, "only the unanswered one is asked");
}
