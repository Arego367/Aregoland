//! The relay mailbox (6595, native 6607; card 4.132): sealed sends for a
//! person without a Nest, laid by the sender's app on
//! `relay.aregoland.eu:8443/mailbox/v1` and taken by the recipient device
//! on wake-up and on open. Everything the web (`relay-mailbox.ts`) and the
//! native app must agree on, so both speak to the same service alike:
//!
//! * `limits` — the service's address, the parcel cap and the timing, also
//!   when a deposit that failed goes again and how long it is kept (6826);
//! * `waits` — whether a kept deposit's message still waits in the queue: only
//!   then it is laid again (a deleted or delivered one is not);
//! * `box` — the blinded address of a device's mailbox, from its sealing key:
//!   `sha256hex("aregoland/relay-mailbox/v1|" + x + "|" + y)`;
//! * `parcelId` — `sha256hex("aregoland/relay-mailbox/v1/parcel|" + mailId)`;
//! * `proof` — what opens a box at `at` without a signature (a passkey would
//!   prompt, a locked key store cannot sign on a wake-up): `K =
//!   HKDF-SHA256(ECDH(opening key, relay key), salt 32×0, info
//!   "aregoland/relay-mailbox/v1/proof")`, `proof = hex HMAC-SHA256(K,
//!   "aregoland/relay-mailbox/v1/open|" + box + "|" + at)`;
//! * `requestId` — the mail id of a contact request out of a house (6682bj) or of its answer (6682bp):
//!   the same for every resend of one job, so it lies there once, and secret
//!   to the relay, which could else try out who asks whom: `hex
//!   HMAC-SHA256(HKDF-SHA256(ECDH(my opening key, the target's sealing key),
//!   salt 32×0, info "aregoland/relay-mailbox/v1/request"), key)`;
//! * `verdict` — what a deposit's HTTP answer means (`stored`, `again`,
//!   `full`, `too-large`, `later` = the service is busy, `refused`);
//! * `parcel` (action: a fresh seal) — the Nest mail's item `{id, from, jwk,
//!   inner, sig, to, kind, at}`, sealed PWv1 to the recipient device, base64;
//!   none above the cap;
//! * `take` — one fetched parcel opened with this device's opening key and
//!   checked as a Nest mail item with THIS device in the Nest's place (form,
//!   `from` the fingerprint of `jwk`, the signature over `mailSigned`, the
//!   parcel id of the item's id) and its packet (`innerPacket`): the packet
//!   to file, or `drop` with the reason — a parcel that does not hold never
//!   will, so it goes off the relay.
//!
//! What stays on the platforms: the requests, the sink and the log lines.

use serde_json::{json, Value};

use super::nest_carry::same_device;
use super::Obj;
use crate::crypto::{self, P256Public, P256Secret};
use crate::formats::account;
use crate::formats::cross_owner;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// The service (kz-neu `deploy/hosts/relay-mailbox/relay-mailbox.py`).
pub const RELAY_MAILBOX_URL: &str = "https://relay.aregoland.eu:8443/mailbox/v1";
/// The service's `PARCEL_MAX`: an 8 MiB file in base64 inside the send, sealed.
pub const RELAY_PARCEL_MAX: f64 = 12.0 * 1024.0 * 1024.0;
/// A body this small is sent so that it still leaves when the app ends right after.
pub const RELAY_KEEPALIVE_MAX: f64 = 60.0 * 1024.0;
/// After a wake-up, ask once more a little later: the sender's deposit can trail its wake-up.
pub const RELAY_WAKE_RETAKE_MS: f64 = 10_000.0;
/// On open / coming to the front, at most this often.
pub const RELAY_OPEN_TAKE_GAP_MS: f64 = 30_000.0;

/// A deposit that failed (no answer, or `later`) goes again after these waits,
/// the last one repeated: the queue itself never lays a send twice while the
/// recipient is away (6826).
pub const RELAY_RETRY_MS: [f64; 5] = [5_000.0, 30_000.0, 120_000.0, 600_000.0, 1_800_000.0];
/// A deposit not through yet is kept across an app restart for as long as the
/// service would hold the parcel (its `KEEP_SECONDS`).
pub const RELAY_KEEP_MS: f64 = 7.0 * 24.0 * 3_600_000.0;
/// Failed deposits held for that: at most this many, at most this many bytes of sends.
pub const RELAY_RETRY_MAX: f64 = 50.0;
pub const RELAY_RETRY_BYTES: f64 = 24.0 * 1024.0 * 1024.0;

const BOX_PREFIX: &str = "aregoland/relay-mailbox/v1|";
const PARCEL_PREFIX: &str = "aregoland/relay-mailbox/v1/parcel|";
const PROOF_INFO: &[u8] = b"aregoland/relay-mailbox/v1/proof";
const REQUEST_INFO: &[u8] = b"aregoland/relay-mailbox/v1/request";
const OPEN_PREFIX: &str = "aregoland/relay-mailbox/v1/open|";

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn sha256hex(text: &str) -> String {
    crypto::hex(&crypto::sha256(&[text.as_bytes()]))
}

/// The blinded address of the mailbox of the device whose sealing key is (`x`, `y`).
pub fn box_of(x: &str, y: &str) -> String {
    sha256hex(&format!("{BOX_PREFIX}{x}|{y}"))
}

/// The parcel's name on the relay for the mail `mail_id`.
pub fn parcel_id_of(mail_id: &str) -> String {
    sha256hex(&format!("{PARCEL_PREFIX}{mail_id}"))
}

/// The proof that opens `box` at `at` (ms, as the decimal the request carries).
pub fn open_proof(opening: &P256Secret, relay: &P256Public, boxed: &str, at: &str) -> Option<String> {
    let shared = opening.ecdh(relay);
    let k = crypto::hkdf_sha256(&shared[..], &[0u8; 32], PROOF_INFO, 32).ok()?;
    Some(crypto::hex(&crypto::hmac_sha256(&k, &[format!("{OPEN_PREFIX}{boxed}|{at}").as_bytes()])))
}

/// The mail id of a contact request: `key` names the job (target, house, when it was first asked; for an answer `answer`, target, when it was accepted).
pub fn request_id(opening: &P256Secret, target: &P256Public, key: &str) -> Option<String> {
    let shared = opening.ecdh(target);
    let k = crypto::hkdf_sha256(&shared[..], &[0u8; 32], REQUEST_INFO, 32).ok()?;
    Some(crypto::hex(&crypto::hmac_sha256(&k, &[key.as_bytes()])))
}

/// A deposit's HTTP status, read.
pub fn verdict(status: f64) -> &'static str {
    match status as i64 {
        201 => "stored",
        200 => "again",
        507 => "full",
        413 => "too-large",
        429 | 500 | 502 | 503 | 504 => "later",
        _ => "refused",
    }
}

/// Whether a kept deposit's message still waits: one of the receipts it clears
/// is an order of the queue. One part of a send that travels in several
/// carries the order's id with `#<n>/<total>` behind it.
pub fn waits(ids: &[String], orders: &[String]) -> bool {
    ids.iter().any(|id| {
        let whole = match id.rsplit_once('#') {
            Some((order, part)) if part.split_once('/').is_some_and(|(n, t)| n.parse::<u32>().is_ok() && t.parse::<u32>().is_ok()) => order,
            _ => id.as_str(),
        };
        !whole.is_empty() && orders.iter().any(|o| o == id || o == whole)
    })
}

fn get<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

fn key_of(text: &str) -> Option<Value> {
    serde_json::from_str::<Value>(text).ok().filter(Value::is_object)
}

/// A whole number as JavaScript writes it (`String(Date.now())`).
fn decimal(v: Option<Jv>) -> Option<String> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && n >= 0.0 && n <= 9_007_199_254_740_991.0 => Some(format!("{}", n as u64)),
        _ => None,
    }
}

/// One opened parcel, checked: `Ok((from, packet))` or `Err(reason)`.
fn take_one(opening_text: &str, me: &str, sealed_b64: &str, parcel: &str) -> Result<(String, Value), &'static str> {
    let opening = key_of(opening_text).ok_or("no-opening-key")?;
    let d = get(&opening, "d").ok_or("no-opening-key")?;
    let secret = P256Secret::from_jwk_d(d).map_err(|_| "no-opening-key")?;
    let blob = crypto::b64_decode(sealed_b64).map_err(|_| "seal")?;
    let plain = cross_owner::open(&secret, me, &blob).map_err(|_| "seal")?;
    let item: Value = serde_json::from_slice(&plain[..]).map_err(|_| "seal")?;
    // The item's form, as `nestMailTake` `itemShape`.
    let (id, from, inner, sig) = match (get(&item, "id"), get(&item, "from"), get(&item, "inner"), get(&item, "sig")) {
        (Some(a), Some(b), Some(c), Some(e)) => (a, b, c, e),
        _ => return Err("signature"),
    };
    let jwk = item.get("jwk").ok_or("signature")?;
    if get(jwk, "kty") != Some("EC") || get(jwk, "crv") != Some("P-256") {
        return Err("signature");
    }
    let (x, y) = (get(jwk, "x").ok_or("signature")?, get(jwk, "y").ok_or("signature")?);
    let author = P256Public::from_jwk(x, y).map_err(|_| "signature")?;
    if !same_device(Some(&account::device_id(&author)), Some(from)) {
        return Err("signature");
    }
    let signed = super::nest_mail::mail_signed(me, from, id, &sha256hex(inner));
    let sig = crypto::b64_decode(sig).map_err(|_| "signature")?;
    if !author.verify(signed.as_bytes(), &sig) {
        return Err("signature");
    }
    if parcel_id_of(id) != parcel {
        return Err("parcel-id");
    }
    let packet: Value = serde_json::from_str(inner).map_err(|_| "packet")?;
    match (get(&packet, "tag"), get(&packet, "payload")) {
        (Some(tag), Some(payload)) => Ok((from.to_string(), json!({ "tag": tag, "payload": payload }))),
        _ => Err("packet"),
    }
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    Ok(match q {
        "limits" => json!({
            "url": RELAY_MAILBOX_URL,
            "parcelMax": RELAY_PARCEL_MAX,
            "keepaliveMax": RELAY_KEEPALIVE_MAX,
            "wakeRetakeMs": RELAY_WAKE_RETAKE_MS,
            "openGapMs": RELAY_OPEN_TAKE_GAP_MS,
            "retryMs": RELAY_RETRY_MS,
            "retryMax": RELAY_RETRY_MAX,
            "retryBytes": RELAY_RETRY_BYTES,
            "keepMs": RELAY_KEEP_MS,
        }),
        "box" => {
            let (x, y) = (s(m, "x")?, s(m, "y")?);
            Value::String(box_of(&x, &y))
        }
        "parcelId" => Value::String(parcel_id_of(&s(m, "mailId")?)),
        "proof" => {
            let (my, relay, boxed) = (s(m, "my")?, s(m, "relay")?, s(m, "box")?);
            let at = decimal(m.value("at"));
            let opening = key_of(&my).and_then(|k| get(&k, "d").and_then(|d| P256Secret::from_jwk_d(d).ok()));
            let relay = key_of(&relay).and_then(|k| P256Public::from_jwk(get(&k, "x")?, get(&k, "y")?).ok());
            match (opening, relay, at) {
                (Some(o), Some(r), Some(at)) => open_proof(&o, &r, &boxed, &at).map(Value::String).unwrap_or(Value::Null),
                _ => Value::Null,
            }
        }
        "requestId" => {
            let (my, target, key) = (s(m, "my")?, s(m, "target")?, s(m, "key")?);
            let opening = key_of(&my).and_then(|k| get(&k, "d").and_then(|d| P256Secret::from_jwk_d(d).ok()));
            let target = key_of(&target).and_then(|k| P256Public::from_jwk(get(&k, "x")?, get(&k, "y")?).ok());
            match (opening, target) {
                (Some(o), Some(t)) => request_id(&o, &t, &key).map(Value::String).unwrap_or(Value::Null),
                _ => Value::Null,
            }
        }
        "verdict" => {
            let status = match m.value("status") {
                Some(Jv::Num(n)) => n,
                _ => 0.0,
            };
            Value::String(verdict(status).into())
        }
        "take" => {
            let (my, me, sealed, parcel) = (s(m, "my")?, s(m, "me")?, s(m, "sealed")?, s(m, "parcel")?);
            match take_one(&my, &me, &sealed, &parcel) {
                Ok((from, packet)) => json!({ "from": from, "packet": packet }),
                Err(why) => json!({ "drop": why }),
            }
        }
        "waits" => Value::Bool(waits(&m.strings("ids").map_err(bad)?, &m.strings("orders").map_err(bad)?)),
        other => return Err(bad(format!("cloud relayMailbox question: unknown variant `{other}`"))),
    })
}

/// `parcel`: the item sealed to the recipient device, base64; null above the cap or without a key.
pub(super) fn parcel(m: &mut Obj) -> Result<Value, CoreError> {
    let (device, jwk, item) = (m.string("deviceId").map_err(bad)?, m.string("jwk").map_err(bad)?, m.string("item").map_err(bad)?);
    let Some(key) = key_of(&jwk).and_then(|k| P256Public::from_jwk(get(&k, "x")?, get(&k, "y")?).ok()) else { return Ok(Value::Null) };
    if serde_json::from_str::<Value>(&item).ok().filter(Value::is_object).is_none() {
        return Ok(Value::Null);
    }
    let Ok(blob) = cross_owner::seal(&device, &key, item.as_bytes()) else { return Ok(Value::Null) };
    if blob.len() as f64 > RELAY_PARCEL_MAX {
        return Ok(Value::Null);
    }
    Ok(Value::String(crypto::b64(&blob)))
}
