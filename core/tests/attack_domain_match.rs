//! Attacks on card 13's entry matching (4460f): a page that only looks like
//! the entry's site, another person's site on a shared host, an app carrying
//! the name, and texts that try to smuggle another host past the parser must
//! never get the entry offered — and nothing a page hands in may break the
//! core (no panic, a TypeError at most).

mod vault_rig;

use serde_json::{json, Value};
use vault_rig::{rig, Rig};

fn matches(r: &Rig, hint: Value, web: Value, pkg: Value) -> Value {
    let t = |v: &Value| v.to_string();
    r.ask("domain", json!({ "q": "matches", "hint": t(&hint), "web": t(&web), "pkg": t(&pkg) })).unwrap()
}

#[test]
fn look_alikes_get_nothing() {
    let r = rig();
    for (hint, web) in [
        ("github.com", "github.com.evil.example"),
        ("github.com", "evilgithub.com"),
        ("github.com", "github.com@evil.example"),
        ("github.com", "https://evil.example/github.com"),
        ("github.com", "https://evil.example?github.com"),
        ("github.com", "https://evil.example#.github.com"),
        ("alice.github.io", "mallory.github.io"),
        ("alice.herokuapp.com", "mallory.herokuapp.com"),
        ("github.io", "alice.github.io"),
        ("example.co.uk", "evil.co.uk"),
        ("bank.example", "bank.example\u{2024}evil.example"),
        ("bank.example", "bank\u{3002}example"),
    ] {
        assert_eq!(matches(&r, json!(hint), json!(web), json!("com.android.chrome")), json!("false"), "{hint} offered to {web}");
    }
}

#[test]
fn an_app_carrying_the_name_gets_nothing() {
    let r = rig();
    for (hint, pkg) in [("sparkasse.de", "com.fake.sparkasse"), ("github.com", "com.githubfake.android"), ("alice.github.io", "io.github.app"), ("github.com", "com.githu")] {
        assert_eq!(matches(&r, json!(hint), Value::Null, json!(pkg)), json!("false"), "{hint} offered to {pkg}");
    }
}

#[test]
fn odd_input_never_breaks_the_core() {
    let r = rig();
    let long = "a.".repeat(2_000) + "com";
    let texts = [json!(long), json!("\u{0}.\u{0}"), json!("...."), json!("*.ck"), json!("!www.ck"), json!(""), json!([]), json!({}), json!(1e308), json!(true)];
    for x in &texts {
        for q in ["host", "registrable", "registrableOrNull"] {
            let key = if q == "host" { "value" } else { "host" };
            match r.ask("domain", json!({ "q": q, key: x.to_string() })) {
                Ok(v) => assert!(v.is_string(), "{q}({x}) answers JSON text"),
                Err(e) => assert!(e.to_string().contains("TypeError"), "{q}({x}): {e}"),
            }
        }
        let _ = r.ask("domain", json!({ "q": "matches", "hint": x.to_string(), "web": x.to_string(), "pkg": x.to_string() }));
    }
    // An argument that is no JSON text is refused, not read.
    assert!(r.ask("domain", json!({ "q": "host", "value": "{" })).is_err());
    assert!(r.ask("domain", json!({ "q": "nope" })).is_err());
}
