//! A report about a house's public page (4457g) against the web app's vectors
//! (page-report.json; writer `scripts/native-shared/vectors/page-report.ts`,
//! written before the web ran its rules on the core): cleaning, the node's
//! signature, the reported words, the canonical form and fingerprint, the
//! bodies, the handover and the readable lines are the very answers — and
//! the very errors — the web gave.

use aregoland_core::jsv::jv::Jv;
use aregoland_core::page_report::query;
use serde_json::Value;

#[test]
fn the_page_report_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/page-report.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let mut checked = 0;
    for (n, step) in steps.iter().enumerate() {
        let (op, input) = (step["op"].as_str().unwrap(), step["input"].as_str().unwrap());
        let at = format!("page-report step {n} {op} {}", step["label"]);
        if input.contains("\"web\":true") {
            // The fragment's own checks (prefix, size, base64url, gzip) are the web's.
            assert_eq!(step["ret"], Value::String("null".into()), "{at}");
            checked += 1;
            continue;
        }
        match query(op, input) {
            Ok(text) => {
                assert!(step["error"].is_null(), "{at}: the web threw {}", step["error"]);
                let want = Jv::parse(step["ret"].as_str().unwrap()).unwrap();
                assert_eq!(Jv::parse(&text).unwrap().text(), want.text(), "{at}");
            }
            Err(e) => {
                let e = e.to_string();
                let name = ["TypeError", "RangeError"].into_iter().find(|k| e.contains(k)).unwrap_or_else(|| panic!("{at}: {e}"));
                assert_eq!(step["error"].as_str(), Some(format!("threw {name}").as_str()), "{at}: {e}");
            }
        }
        checked += 1;
    }
    assert_eq!(checked, steps.len());
}
