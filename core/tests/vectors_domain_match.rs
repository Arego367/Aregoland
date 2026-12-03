//! Vault entry matching against the web app's vectors (domain-match.json,
//! 4460f; writer `scripts/native-shared/vectors/domain-match.ts`, written
//! before the web ran it on the core): card 13's part `domain` finds the host
//! of a text, the registrable domain over the public suffix list with its
//! private section, and which entry belongs to a page or an app exactly as
//! `passwords/domain-match.ts` did — and throws where the web threw. The
//! table of host characters (`host_chars.rs`) is the one JavaScript's
//! `/^[\p{L}\p{N}.-]$/u` took when the file was written.

mod vault_rig;

use aregoland_core::cards::passwords::host_chars::HOST_CHARS;
use serde_json::{json, Value};
use vault_rig::{rig, vectors, Rig};

/// One step through the core as the adapter asks it.
fn run(r: &Rig, s: &Value) -> Value {
    let mut q = json!({ "q": s["op"] });
    for k in ["value", "host", "hint", "web", "pkg"] {
        if let Some(a) = s.get(k) {
            q[k] = a.clone();
        }
    }
    match r.ask("domain", q) {
        Ok(v) => v,
        Err(e) => {
            let e = e.to_string();
            assert!(e.contains("TypeError"), "an error that is no TypeError: {e}");
            json!({ "throws": "TypeError" })
        }
    }
}

#[test]
fn every_step_as_the_web_answered() {
    let v = vectors("domain-match.json");
    let r = rig();
    let mut n = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for s in sc["steps"].as_array().unwrap() {
            assert_eq!(run(&r, s), s["ret"], "{}: {s}", sc["name"]);
            n += 1;
        }
    }
    assert!(n >= 250, "the steps were replayed ({n})");
}

#[test]
fn the_host_characters_are_javascripts() {
    let v = vectors("domain-match.json");
    let want: Vec<(u32, u32)> = v["hostChars"].as_array().unwrap().iter().map(|p| (p[0].as_u64().unwrap() as u32, p[1].as_u64().unwrap() as u32)).collect();
    assert_eq!(HOST_CHARS, want.as_slice());
}
