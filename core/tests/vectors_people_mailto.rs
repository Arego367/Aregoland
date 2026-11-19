//! The e-mail link of a public page and a page report (4458k) against the web
//! app's vectors (people-mailto.json; writer
//! `scripts/native-shared/vectors/people-mailto.ts`, written before the web
//! ran the rule on the core's page module): every field links — or stays
//! text, or throws — as the web's `mailtoHref` did.

use aregoland_core::jsv::jv::Jv;
use aregoland_core::page_report::query;
use serde_json::Value;

#[test]
fn the_mailto_link_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/people-mailto.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() >= 40);
    for (n, step) in steps.iter().enumerate() {
        let (op, input) = (step["op"].as_str().unwrap(), step["input"].as_str().unwrap());
        let at = format!("people-mailto step {n} {input}");
        match query(op, input) {
            Ok(text) => {
                assert!(step["error"].is_null(), "{at}: the web threw {}", step["error"]);
                let want = Jv::parse(step["ret"].as_str().unwrap()).unwrap();
                assert_eq!(Jv::parse(&text).unwrap().text(), want.text(), "{at}");
            }
            Err(e) => {
                assert!(e.to_string().contains("TypeError"), "{at}: {e}");
                assert_eq!(step["error"].as_str(), Some("threw TypeError"), "{at}");
            }
        }
    }
}
