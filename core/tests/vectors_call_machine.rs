//! The 1:1 call's state machine against the web app's own answers
//! (`call-machine.json`, N2 step "P2P and calls", fourth part): every
//! scenario's events fed one by one, the commands and the view after each as
//! the web's machine gave them.

use aregoland_core::calls::one_to_one::{commands_json, CallMachine, Event};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-machine.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_scenario_runs_as_it_ran_on_the_web() {
    let v = vectors();
    let scenarios = v["scenarios"].as_array().unwrap();
    assert!(scenarios.len() >= 40, "the file holds the scenarios");
    let mut steps = 0;
    for s in scenarios {
        let label = s["label"].as_str().unwrap();
        let mut m = CallMachine::new();
        if let Some(ids) = s["ids"].as_array() {
            m.set_device_ids(ids[0].as_str().unwrap(), ids[1].as_str().unwrap());
        }
        for (i, st) in s["steps"].as_array().unwrap().iter().enumerate() {
            // Through the machine's own JSON face, as the web and the apps reach it.
            let event = Event::from_json(&st["event"].to_string()).unwrap_or_else(|e| panic!("{label}, step {i}: event {e}"));
            let commands: Value = serde_json::from_str(&commands_json(&m.act(event))).unwrap();
            assert_eq!(commands, st["commands"], "{label}, step {i}: commands");
            let view: Value = serde_json::from_str(&m.read().json()).unwrap();
            assert_eq!(view, st["view"], "{label}, step {i}: view");
            steps += 1;
        }
    }
    assert!(steps >= 280, "every step was run ({steps})");
}
