//! The vault's passkeys, the 2FA scanner's link readers and the password
//! generator, against the web app's vectors (vault-keys.json, 3828c; writer
//! `scripts/native-shared/vectors/vault-keys.ts`, written before the web ran
//! them on the core): card 13 replays every step through the JSON face
//! exactly as the web's adapters (`passkeys.ts`, `otpauth.ts`,
//! `generator.ts`) call it, and gives the same answers, fires the same change
//! events, stores the same bytes and draws the same passwords from the same
//! random bytes.

mod vault_rig;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use vault_rig::{rig, t, text_or_null, threw, vectors, Rig};

const KEY: &str = "aregoland_vault_passkeys";

fn v() -> Value {
    vectors("vault-keys.json")
}

fn list(r: &Rig) -> String {
    r.ask("passkeys", json!({ "q": "list" })).unwrap()["text"].as_str().unwrap().to_string()
}

#[test]
fn constants_match_the_web() {
    let r = rig();
    assert_eq!(r.ask("generator", json!({ "q": "constants" })).unwrap(), v()["constants"], "GENERATOR_MIN/MAX/DEFAULTS");
}

#[test]
fn every_passkey_step_as_the_web_did_it() {
    let v = v();
    let mut r = rig();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        r.reset(&[KEY]);
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("{name} step {i} ({})", step["op"]);
            r.at(step["now"].as_i64().unwrap());
            let mut events = 0;
            let ret: Value = match step["op"].as_str().unwrap() {
                "raw" => {
                    r.set_raw(KEY, &step["value"]);
                    Value::Null
                }
                "refuse" => {
                    r.refuse(step["on"].as_bool().unwrap());
                    Value::Null
                }
                "add" => {
                    let res = r.act("passkeys", json!({ "op": "add", "input": step["input"] }));
                    match threw(&res) {
                        Some(x) => x,
                        None => {
                            let done = res.unwrap();
                            events += done["wrote"].as_bool().unwrap() as u64;
                            text_or_null(&done["entry"])
                        }
                    }
                }
                "remove" => {
                    let done = r.act("passkeys", json!({ "op": "remove", "id": t(&step["id"]) })).unwrap();
                    events += done["wrote"].as_bool().unwrap() as u64;
                    done["removed"].clone()
                }
                "removeOf" => {
                    let done = r.act("passkeys", json!({ "op": "removeOf", "entryId": t(&step["entryId"]) })).unwrap();
                    events += done["wrote"].as_bool().unwrap() as u64;
                    done["ok"].clone()
                }
                "of" => json!(r.ask("passkeys", json!({ "q": "of", "entryId": t(&step["entryId"]) })).unwrap()["text"]),
                other => panic!("{at}: no op {other}"),
            };
            assert_eq!(ret, step["ret"], "{at}: answer");
            assert_eq!(json!(events), step["events"], "{at}: change events");
            assert_eq!(r.committed(KEY), step["after"]["store"], "{at}: stored bytes");
            assert_eq!(json!(list(&r)), step["after"]["loaded"], "{at}: read back");
        }
    }
}

#[test]
fn passkey_shapes_and_lists() {
    let v = v();
    let r = rig();
    for s in v["passkeys"].as_array().unwrap() {
        assert_eq!(r.ask("passkeys", json!({ "q": "isPasskey", "value": s["value"] })).unwrap(), s["ok"], "isVaultPasskey({})", s["value"]);
    }
    for l in v["of"]["lists"].as_array().unwrap() {
        let got = r.ask("passkeys", json!({ "q": "of", "entryId": t(&l["entryId"]), "list": v["of"]["list"] })).unwrap();
        assert_eq!(got["text"], l["got"], "passkeysOf({})", l["entryId"]);
    }
}

fn ask_otp(r: &Rig, q: Value) -> Value {
    r.ask("otpauth", q).unwrap()
}

#[test]
fn otpauth_links_as_the_web_reads_and_builds_them() {
    let v = v();
    let r = rig();
    for u in v["uris"].as_array().unwrap() {
        let got = ask_otp(&r, json!({ "q": "parse", "text": u["uri"] }));
        assert_eq!(got, u["result"], "parseOtpauthUri({})", u["uri"]);
    }
    for b in v["built"].as_array().unwrap() {
        let got = ask_otp(&r, json!({ "q": "build", "account": b["account"] }));
        let want = if b["uri"].is_object() { json!({ "threw": "URIError" }) } else { json!({ "uri": serde_json::from_str::<String>(b["uri"].as_str().unwrap()).unwrap() }) };
        assert_eq!(got, want, "buildOtpauthUri({})", b["account"]);
    }
}

#[test]
fn the_google_transfer_as_the_web_reads_it() {
    let v = v();
    let r = rig();
    for m in v["migrations"].as_array().unwrap() {
        let got = ask_otp(&r, json!({ "q": "migration", "text": m["uri"] }));
        assert_eq!(text_or_null(&got), m["part"], "parseMigrationUri({})", m["uri"]);
    }
    let parts: Vec<Value> = v["migrations"].as_array().unwrap().iter().map(|m| m["part"].clone()).collect();
    for run in v["collect"].as_array().unwrap() {
        let mut state: Option<String> = None;
        for (i, step) in run["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("collector {} step {i}", run["order"]);
            let part = parts[step["part"].as_u64().unwrap() as usize].as_str().unwrap();
            if part == "null" {
                assert!(step["added"].is_null(), "{at}: no part to add");
            } else {
                let mut q = json!({ "q": "collect", "part": part });
                if let Some(s) = &state {
                    q["state"] = json!(s);
                }
                let done = ask_otp(&r, q);
                assert_eq!(done["added"], step["added"], "{at}: added");
                state = Some(done["state"].as_str().unwrap().to_string());
            }
            let mut q = json!({ "q": "collected" });
            if let Some(s) = &state {
                q["state"] = json!(s);
            }
            let got = ask_otp(&r, q);
            for k in ["read", "total", "complete", "accounts", "refused"] {
                assert_eq!(got[k], step[k], "{at}: {k}");
            }
        }
    }
}

/// `env.ts`'s `Stream`: SHA-256(`<label>|<n>`) block after block.
fn stream(label: &str, n: usize) -> String {
    let mut out = Vec::with_capacity(n + 32);
    let mut i = 0;
    while out.len() < n {
        out.extend(Sha256::digest(format!("{label}|{i}").as_bytes()));
        i += 1;
    }
    out.truncate(n);
    out.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn the_generator_draws_what_the_web_drew() {
    let v = v();
    let r = rig();
    let mut drawn = 0;
    for g in v["generator"].as_array().unwrap() {
        let label = g["stream"].as_str().unwrap();
        let got = r.ask("generator", json!({ "q": "generate", "opts": g["opts"], "random": stream(label, 4096) })).unwrap();
        assert_eq!(json!(t(&got["password"])), g["password"], "generatePassword({}) from {label}", g["opts"]);
        if !got["password"].is_null() {
            drawn += 1;
        }
    }
    assert!(drawn >= 40, "the passwords were drawn");
}
