//! Wallet files into the vault and the autofill markers, against the web
//! app's vectors (vault-wallet.json, 3828d; writer
//! `scripts/native-shared/vectors/vault-wallet.ts`, written before the web ran
//! them on the core): card 13 reads every `pass.json` as the web's
//! `readPassJson` did, given the local day and time the platform made of its
//! date texts, joins a bundle's passes as `readWalletFile` did, and keeps the
//! autofill markers as `autofill-prefs.ts` did. The zip container stays the
//! web's (`zip-reader.ts`, the platform's inflater) — only bundles whose every
//! pass is recorded are joined here.

mod vault_rig;

use serde_json::{json, Value};
use vault_rig::{rig, vectors, Rig};

const CHROME: &str = "aregoland_autofill_chrome_ticked";
const HINT: &str = "aregoland_autofill_hint_dismissed";

fn v() -> Value {
    vectors("vault-wallet.json")
}

fn ask(r: &Rig, q: Value) -> Value {
    r.ask("pkpass", q).unwrap()
}

/// The adapter's way: which date texts, their local day (here: as recorded), then the reading.
fn read(r: &Rig, pass: &str, when: &Value) -> Value {
    let dates = ask(r, json!({ "q": "dates", "pass": pass }));
    let mut wanted: Vec<String> = dates.as_array().unwrap().iter().map(|d| d.as_str().unwrap().to_string()).collect();
    let mut recorded: Vec<String> = when.as_object().unwrap().keys().cloned().collect();
    wanted.sort();
    recorded.sort();
    assert_eq!(wanted, recorded, "the date texts of {pass}");
    ask(r, json!({ "q": "read", "pass": pass, "when": when.to_string() }))
}

#[test]
fn constants_match_the_web() {
    let r = rig();
    assert_eq!(ask(&r, json!({ "q": "constants" })), v()["constants"], "MAX_PKPASS_BYTES");
}

#[test]
fn every_pass_as_the_web_read_it() {
    let v = v();
    let r = rig();
    for p in v["passes"].as_array().unwrap() {
        let got = read(&r, p["pass"].as_str().unwrap(), &p["when"]);
        assert_eq!(got, p["result"], "readPassJson({})", p["pass"]);
    }
}

#[test]
fn a_bundle_as_the_web_joined_it() {
    let v = v();
    let r = rig();
    let mut joined = 0;
    for w in v["wallets"].as_array().unwrap() {
        let Some(inner) = w["inner"].as_array() else { continue };
        if inner.is_empty() || inner.len() > 20 {
            continue; // the container's rules (no pass, too many) stay the web's
        }
        let results: Vec<String> = inner
            .iter()
            .map(|i| match i["pass"].as_str() {
                None => i["result"].as_str().unwrap().to_string(),
                Some(pass) => {
                    let got = read(&r, pass, &i["when"]);
                    assert_eq!(got, i["result"], "{}: an inner pass", w["name"]);
                    got.as_str().unwrap().to_string()
                }
            })
            .collect();
        let got = ask(&r, json!({ "q": "bundle", "results": results }));
        assert_eq!(got, w["result"], "readWalletFile({})", w["name"]);
        joined += 1;
    }
    assert!(joined >= 12, "the bundles were joined");
}

#[test]
fn the_autofill_markers_as_the_web_kept_them() {
    let v = v();
    let mut r = rig();
    for (i, step) in v["prefs"].as_array().unwrap().iter().enumerate() {
        let at = format!("step {i} ({})", step["op"]);
        let ret = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set_raw(step["key"].as_str().unwrap(), &step["value"]);
                Value::Null
            }
            "refuse" => {
                r.refuse(step["on"].as_bool().unwrap());
                Value::Null
            }
            "chrome" => r.ask("autofill", json!({ "q": "chrome" })).unwrap(),
            "hint" => r.ask("autofill", json!({ "q": "hint" })).unwrap(),
            "setChrome" => {
                r.act("autofill", json!({ "op": "setChrome", "on": step["on"] })).unwrap();
                Value::Null
            }
            "dismiss" => {
                r.act("autofill", json!({ "op": "dismissHint" })).unwrap();
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}: answer");
        assert_eq!(r.committed(CHROME), step["after"]["chrome"], "{at}: Chrome marker");
        assert_eq!(r.committed(HINT), step["after"]["hint"], "{at}: hint marker");
    }
}
