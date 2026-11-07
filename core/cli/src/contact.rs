//! Becoming contacts (3640i), the way the web app does it
//! (`contact-pairing.ts`, `pairing-offers.ts`, `contact-accept.ts`):
//!
//! * asking: `POST /contact-request/<target>` with the payload (no name),
//!   the own name sealed for the target (`enc:pw1:`), and the ownership
//!   signature `contact-request|<me>|<target>|<ts>`;
//! * answering a request: `POST /sym-pairing/<asker>` the same way — the
//!   asker connects because it asked (no pairing proof needed);
//! * taking an answer: an attested `sym_pairing` frame from a device we asked,
//!   whose key certifies its id and whose bundle checks out.
//!
//! The target's key comes from the presence answer (`keys`, `sealCerts`),
//! which dev gives for a pair of test roles.

use crate::bundle::{decode_payload, share_payload, verify_peer};
use crate::crypto::{is_self_certifying, open_string, seal_string, verify};
use crate::state::{now_ms, Contact, State};
use crate::ws::Line;
use serde_json::{json, Value};

pub type Result<T> = std::result::Result<T, String>;

pub fn http_base() -> String {
    std::env::var("AREGOLAND_HTTP").unwrap_or_else(|_| "https://dev.aregoland.eu".into())
}

/// The key to seal for: a checked seal certificate's key if the presence
/// answer carries one (hardware-account devices), else the identity key.
pub fn sealing_key(target: &str, identity_jwk: &Value, seal_cert: Option<&Value>) -> Value {
    if let Some(c) = seal_cert {
        let jwk = &c["jwk"];
        let canonical = json!({ "kty": jwk["kty"], "crv": jwk["crv"], "x": jwk["x"], "y": jwk["y"] }).to_string();
        let payload = format!("aregoland-seal-key:v1|{target}|{canonical}|{}", c["at"]);
        if c["sig"].as_str().is_some_and(|sig| verify(identity_jwk, &payload, sig)) {
            return jwk.clone();
        }
    }
    identity_jwk.clone()
}

/// The target's identity key and its sealing key, from what the line was told.
pub fn learned_key(line: &Line, target: &str) -> Option<(Value, Value)> {
    let k = line.auth_ok["keys"].get(target)?.clone();
    if !is_self_certifying(target, &k) {
        return None;
    }
    let seal = sealing_key(target, &k, line.auth_ok["sealCerts"].get(target));
    Some((k, seal))
}

async fn post(kind: &str, s: &State, target: &str, seal_jwk: &Value) -> Result<Value> {
    let ts = now_ms();
    let me = s.device_id();
    let body = json!({
        "payload": share_payload(s),
        "sealed": seal_string(target, seal_jwk, &json!({ "displayName": s.display_name }).to_string())?,
        "signature": s.device_key().sign(&format!("{kind}|{me}|{target}|{ts}")),
        "timestamp": ts,
    });
    let url = format!("{}/{kind}/{target}", http_base());
    let r = reqwest::Client::new().post(&url).json(&body).send().await.map_err(|e| format!("{url}: {e}"))?;
    let status = r.status();
    let answer: Value = r.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(format!("{kind}: HTTP {status} {answer}"));
    }
    Ok(answer)
}

pub async fn send_request(s: &mut State, target: &str, seal_jwk: &Value) -> Result<Value> {
    let answer = post("contact-request", s, target, seal_jwk).await?;
    s.asked.insert(target.to_string(), now_ms());
    s.save()?;
    Ok(answer)
}

/// Reads a `contact_request` / `sym_pairing` frame into the sender's contact.
fn contact_from(s: &State, msg: &Value, how: &str) -> Result<Contact> {
    let p = decode_payload(msg["payload"].as_str().ok_or("no payload")?).ok_or("payload unreadable")?;
    let id = p["deviceId"].as_str().unwrap().to_string();
    let jwk = p["publicKeyJwk"].clone();
    if !is_self_certifying(&id, &jwk) {
        return Err(format!("{id}: the key does not certify the id"));
    }
    let bundle = p.get("signalBundle").filter(|b| verify_peer(&id, &jwk, b)).cloned();
    let name = msg["sealed"]
        .as_str()
        .and_then(|sealed| open_string(&s.device_key(), &s.device_id(), sealed).ok())
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["displayName"].as_str().map(str::to_string))
        .unwrap_or_default();
    Ok(Contact { device_id: id, display_name: name, public_key_jwk: jwk, bundle, added_at: now_ms(), how: how.into() })
}

/// What a frame did, for the log.
#[derive(Debug)]
pub enum Outcome {
    Accepted(String),
    Answered(String),
    Ignored(String),
}

/// Handles one frame: a request is answered (the CLI says yes to every
/// attested request — it is a test partner), an answer to our request makes
/// the contact. Anything not attested by the server is ignored.
pub async fn handle(s: &mut State, msg: &Value, attested: bool) -> Result<Option<Outcome>> {
    let kind = msg["type"].as_str().unwrap_or("");
    if kind != "contact_request" && kind != "sym_pairing" {
        return Ok(None);
    }
    if !attested {
        return Ok(Some(Outcome::Ignored(format!("{kind} without a valid server attestation"))));
    }
    if kind == "contact_request" {
        let c = contact_from(s, msg, "accepted")?;
        let seal = sealing_key(&c.device_id, &c.public_key_jwk, None);
        post("sym-pairing", s, &c.device_id, &seal).await?;
        let id = c.device_id.clone();
        s.contacts.insert(id.clone(), c);
        s.save()?;
        return Ok(Some(Outcome::Accepted(id)));
    }
    let c = contact_from(s, msg, "request-accepted")?;
    if !s.asked.contains_key(&c.device_id) && !s.contacts.contains_key(&c.device_id) {
        return Ok(Some(Outcome::Ignored(format!("sym_pairing from {} which we never asked", c.device_id))));
    }
    let id = c.device_id.clone();
    s.asked.remove(&id);
    s.contacts.insert(id.clone(), c);
    s.save()?;
    Ok(Some(Outcome::Answered(id)))
}
