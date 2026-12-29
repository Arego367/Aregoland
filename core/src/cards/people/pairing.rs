//! The pairing send rules (card 4 4.17 pairing, 343a request, 343b
//! recommendation, 366x/374 sealed names, 1859 proof, 3711 asked-for-key;
//! cover 4458 piece y), moved into the core from `src/app/lib/contact-pairing.ts`.
//! The web posts, signs, seals and reads the stores; what it does is asked here:
//!
//! * **A contact request** — a deadline anew unless the outbox sends it; an
//!   unverified account asks nobody but a contact its guardian approved
//!   (441i/478); the key that seals it: the one learned live, else the one the
//!   caller handed, else the saved contact's — each only when it fits the
//!   target id (374, 3301, 3347j); the house it comes from, else the queued
//!   job's (1377f); without a key it is queued and counts as sent, a touch
//!   account's own send marks that it asked for the key (3711); the
//!   job keeps the key it was handed (3301, 7101).
//! * **After a request went out** — a wake when it was taken but not handed
//!   live (746, 1377f; at most once a day, the outbox's claim); the answer:
//!   sent, „takes no requests" (403 `requests_disabled`, 343c) or failed.
//! * **A recommendation** — a locked child recommends nobody (2943 C6); the
//!   recommended person's key: the one handed, else my contact's, else the
//!   learned one (1377f); the sealed content: my name only when the target may
//!   see „personal" (2943 K2), the AL-ID trimmed and only when there is one.
//! * **A pairing** — the saved contact's key when the job has none (2943 H10);
//!   the proof of a redeemed code (1859); the background resend after
//!   `delivered:false`, or `null` for an account that signs without a touch
//!   (448bw, 456).
//! * **A heal ask that arrives** (4936ax, 6853) — a contact I still hold is
//!   answered; the proof of one of my codes connects like any pairing; my own
//!   earlier ask alone does NOT: a heal ask rides beside the sender's own
//!   request and says „I have no contact with you", never „yes" to mine.
//!   6660: from somebody who stands in a group with me it is shown as the
//!   contact request it rides beside — the switch does not hold for a co-member.
//! * **What the server sees** — the payload without name and AL-ID, valid 24
//!   hours; the sealed own name (`displayName`, `al_id`, `pairing_proof`).
//! * **A request that waits on the relay mailbox** (6682bj, Aras Q2046; card
//!   4.132) — only one out of a house ([`mailed`]): its payload valid
//!   [`MAIL_TTL_MS`], as long as the relay holds a parcel. The server attested
//!   nothing about it, so the receiver checks more than on the line: it names
//!   a house, the payload is its author's own, and it was laid after the
//!   receiver last removed that contact. Whether the author stands in that
//!   house is asked of the house card (`gate` `isSpaceMemberDevice`).
//! * **The answer waits there too** (6682bp, Aras Q2095) — the pairing back
//!   to an accepted request out of a house: the same checks, but it names no
//!   house. That I asked exactly this person is the evidence (`offers`
//!   `judge`); without it the answer changes nothing.
//! * **The asked-for-key window** (3711, 60 s) and which send path a queued
//!   job takes again.

use serde_json::{json, Value};

use super::js;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// A share payload's lifetime on these paths (24 h).
pub const PAYLOAD_TTL_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// The same for a request that waits on the relay mailbox (7 days, the relay's own limit).
pub const MAIL_TTL_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// How far a sender's clock may run ahead.
const MAIL_CLOCK_MS: f64 = 60.0 * 60.0 * 1000.0;
/// How long the answer to a touch account's key question still belongs to its send (3711).
pub const ASKED_FOR_KEY_MS: f64 = 60_000.0;
/// A post's waits before its second and third try (371c).
pub const BACKOFF_MS: [f64; 3] = [500.0, 1500.0, 4500.0];
/// The pairing's background resend: the gaps after the first post (448bw, ~22 s).
pub const SYM_GAPS_MS: [f64; 5] = [1500.0, 2500.0, 5000.0, 7000.0, 6000.0];
/// The kinds the timed resend carries (2955bw), in its order.
pub const RESENT_KINDS: [&str; 2] = ["contact-request", "sym-pairing"];
/// What the target's answer — its pairing — ends (1377f): never a recommendation.
pub const ANSWER_ENDS: [&str; 2] = ["sym-pairing", "contact-request"];
/// Offline, the timed resend looks again after this (the schedule stays).
pub const OFFLINE_LOOK_MS: f64 = 30_000.0;
/// No timer of the drain or the timed resend runs sooner than this.
pub const TIMER_FLOOR_MS: f64 = 1000.0;
/// The window the server counts a sender's posts in.
pub const POST_WINDOW_MS: f64 = 60_000.0;

#[derive(Debug, Clone)]
pub enum Query {
    Tables,
    Request { from_outbox: bool, profile: bool, unverified: bool, approved: bool, touch: bool, learned: bool, handed: bool, saved: bool, space: Option<String>, queued_space: Option<String> },
    RequestAfter { ok: bool, status: f64, error: Option<String>, delivered: Value },
    Share { from_outbox: bool, locked: bool },
    RecKey { passed: bool, contact: bool, learned: bool },
    /// `name`, `recName`, `recKey`: JSON text (a key's members keep their order; `null` for none).
    /// `recSealCert` (6473n): the recommended person's seal cert as the recommender keeps it (JSON text), or absent.
    ShareSealed { personal: bool, name: String, rec_id: String, rec_name: String, rec_key: String, rec_al_id: Option<String>, rec_seal_cert: Option<String> },
    /// `held`: the sender stands in my contacts with that key; `evidence`: `offers` `judge`'s word;
    /// `group`: the sender stands in a group with me, by my own vouched member list (6660).
    HealAsk { held: bool, evidence: String, group: bool },
    Sym { active: bool },
    SymAfter { active: bool, ok: bool, delivered: Value, touch: bool },
    Deliver { kind: String, has_key: bool },
    SealName { payload: String, proof: Option<String> },
    Strip { payload: String },
    /// TS `encryptStringWithCode` (short-code-crypto.ts, 599d): `text` sealed
    /// with the six-character code alone, `enc:sc1:…` (formats::pins, 4477dh).
    CodeSeal { code: String, text: String },
    /// TS `decryptStringWithCode`: the text, or `null` when the code does not open it.
    CodeOpen { code: String, stored: String },
    /// A mailed request's packet payload, from the parcel's author; `removed_at`: when I last removed that contact (0 = never).
    /// `answer` (6682bp): the pairing back to a request of mine, which names no house.
    Mailed { payload: String, from: String, now: f64, removed_at: f64, answer: bool },
    AskedForKey { at: Option<f64>, now: f64, learned: bool },
    Redeliver { kind: String, profile: bool, has_key: bool, has_recommended: bool },
    /// One answer of a post (`status` none = no answer), its try (0-based), the last status seen.
    PostAnswer { attempt: f64, status: Option<f64>, delivered: Value, error: Value, last: f64 },
    /// The pairing's background resend after one more post.
    SymRetry { delivered: Value, status: f64 },
    /// What a post's answer does to its job, and whether a job parked for it goes again.
    Settle { ok: bool, status: f64, delivered: Value, parked: bool },
    /// The drain's held jobs (their kinds and when each kind's minute frees a slot).
    DrainHeld { touch: bool, held: Vec<String>, frees: Vec<f64>, now: f64 },
    /// The posts counted in the minute after one more at `now`.
    Count { posts: Vec<f64>, now: f64 },
    /// Whether the timed resend runs for this account.
    Resends { touch: bool },
    /// A peer in the pair room: which of its jobs (their kinds) go again. None ends (7101).
    Present { touch: bool, kinds: Vec<String> },
    /// Whether a target that came online gets its jobs now.
    Online { touch: bool, taken: bool },
    /// The 1:1 room of two devices (`deriveRoomId`; the delivery's pair room) —
    /// the native shell asks it for the chat row of an accepted request (4477as).
    Room { a: String, b: String },
    /// The name I introduce myself with to somebody new ([`asked_name`]).
    AskedName { name: String, nickname: Option<String> },
    /// The share payload I send (`createSharePayload` for the page's identity,
    /// 4477ba): `publicKeyJwk` JSON text; my name only when „personal" is open
    /// to a new contact and it is no device id (711, 2943 K2), the AL-ID only
    /// then; valid [`PAYLOAD_TTL_MS`] from `now`; `n` the caller's random hex.
    /// `nickname`: the profile's, for a person who set no other name ([`asked_name`]).
    Payload { device_id: String, name: String, nickname: Option<String>, public_key_jwk: String, al_id: Option<String>, personal: bool, now: f64, n: String },
}

fn flag(m: &mut Members, k: &str) -> Result<bool, String> {
    Ok(matches!(m.value(k), Some(Value::Bool(true))))
}

fn opt_text(m: &mut Members, k: &str) -> Option<String> {
    match m.value(k) {
        Some(Value::String(s)) => Some(s),
        _ => None,
    }
}

fn numbers(m: &mut Members, k: &str) -> Result<Vec<f64>, String> {
    m.list(k)?.iter().map(|v| v.as_f64().ok_or_else(|| format!("`{k}` holds no number"))).collect()
}

fn delivered_of(v: &Value) -> Option<bool> {
    v.as_bool()
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "tables" => Query::Tables,
        "request" => Query::Request {
            from_outbox: flag(m, "fromOutbox")?, profile: flag(m, "profile")?, unverified: flag(m, "unverified")?, approved: flag(m, "approved")?,
            touch: flag(m, "touch")?, learned: flag(m, "learned")?, handed: flag(m, "handed")?, saved: flag(m, "saved")?,
            space: opt_text(m, "space"), queued_space: opt_text(m, "queuedSpace"),
        },
        "requestAfter" => Query::RequestAfter { ok: flag(m, "ok")?, status: m.number("status")?, error: opt_text(m, "error"), delivered: m.value("delivered").unwrap_or(Value::Null) },
        "healAsk" => Query::HealAsk { held: flag(m, "held")?, evidence: m.string("evidence")?, group: flag(m, "group")? },
        "share" => Query::Share { from_outbox: flag(m, "fromOutbox")?, locked: flag(m, "locked")? },
        "recKey" => Query::RecKey { passed: flag(m, "passed")?, contact: flag(m, "contact")?, learned: flag(m, "learned")? },
        "shareSealed" => Query::ShareSealed {
            personal: flag(m, "personal")?, name: m.string("name")?, rec_id: m.string("recId")?,
            rec_name: m.string("recName")?, rec_key: m.string("recKey")?, rec_al_id: opt_text(m, "recAlId"),
            rec_seal_cert: opt_text(m, "recSealCert"),
        },
        "sym" => Query::Sym { active: flag(m, "active")? },
        "symAfter" => Query::SymAfter { active: flag(m, "active")?, ok: flag(m, "ok")?, delivered: m.value("delivered").unwrap_or(Value::Null), touch: flag(m, "touch")? },
        "deliver" => Query::Deliver { kind: m.string("kind")?, has_key: flag(m, "hasKey")? },
        "sealName" => Query::SealName { payload: m.string("payload")?, proof: opt_text(m, "proof") },
        "strip" => Query::Strip { payload: m.string("payload")? },
        "codeSeal" => Query::CodeSeal { code: m.string("code")?, text: m.string("text")? },
        "codeOpen" => Query::CodeOpen { code: m.string("code")?, stored: m.string("stored")? },
        "mailed" => Query::Mailed { payload: m.string("payload")?, from: m.string("from")?, now: m.number("now")?, removed_at: m.number("removedAt")?, answer: flag(m, "answer")? },
        "askedForKey" => Query::AskedForKey { at: m.opt_number("at")?, now: m.number("now")?, learned: flag(m, "learned")? },
        "postAnswer" => Query::PostAnswer { attempt: m.number("attempt")?, status: m.opt_number("status")?, delivered: m.value("delivered").unwrap_or(Value::Null), error: m.value("error").unwrap_or(Value::Null), last: m.number("last")? },
        "symRetry" => Query::SymRetry { delivered: m.value("delivered").unwrap_or(Value::Null), status: m.number("status")? },
        "settle" => Query::Settle { ok: flag(m, "ok")?, status: m.number("status")?, delivered: m.value("delivered").unwrap_or(Value::Null), parked: flag(m, "parked")? },
        "drainHeld" => Query::DrainHeld { touch: flag(m, "touch")?, held: m.strings("held")?, frees: numbers(m, "frees")?, now: m.number("now")? },
        "count" => Query::Count { posts: numbers(m, "posts")?, now: m.number("now")? },
        "resends" => Query::Resends { touch: flag(m, "touch")? },
        "present" => Query::Present { touch: flag(m, "touch")?, kinds: m.strings("kinds")? },
        "online" => Query::Online { touch: flag(m, "touch")?, taken: flag(m, "taken")? },
        "room" => Query::Room { a: m.string("a")?, b: m.string("b")? },
        "askedName" => Query::AskedName { name: m.string("name")?, nickname: opt_text(m, "nickname") },
        "payload" => Query::Payload {
            device_id: m.string("deviceId")?, name: m.string("name")?, nickname: opt_text(m, "nickname"), public_key_jwk: m.string("publicKeyJwk")?,
            al_id: opt_text(m, "alId"), personal: flag(m, "personal")?, now: m.number("now")?, n: m.string("n")?,
        },
        "redeliver" => Query::Redeliver { kind: m.string("kind")?, profile: flag(m, "profile")?, has_key: flag(m, "hasKey")?, has_recommended: flag(m, "hasRecommended")? },
        other => return Err(format!("people query: unknown variant `pairing.{other}`")),
    })
}

/// A request's plan before anything goes out.
pub fn request(from_outbox: bool, profile: bool, unverified: bool, approved: bool, touch: bool, learned: bool, handed: bool, saved: bool, space: Option<&str>, queued_space: Option<&str>) -> Value {
    let restart = !from_outbox;
    if unverified && !approved {
        return json!({ "restart": restart, "refuse": true, "ret": { "ok": false, "reason": "failed" } });
    }
    let key = if learned { Some("learned") } else if handed { Some("handed") } else if saved { Some("saved") } else { None };
    // `opts.spaceId || queued?.spaceId`: an empty house falls through.
    let space = space.filter(|s| !s.is_empty()).or(queued_space);
    match key {
        None => json!({
            "restart": restart, "refuse": false, "key": null, "space": space, "queue": true,
            "askMark": !from_outbox && !profile && touch, "ret": { "ok": true },
        }),
        Some(k) => json!({ "restart": restart, "refuse": false, "key": k, "space": space, "queue": false, "keepHanded": handed }),
    }
}

/// After a request's post: wake (once the outbox's daily claim holds) and the answer.
pub fn request_after(ok: bool, status: f64, error: Option<&str>, delivered: &Value) -> Value {
    let ret = if ok {
        json!({ "ok": true })
    } else if status == 403.0 && error == Some("requests_disabled") {
        json!({ "ok": false, "reason": "requests_disabled" })
    } else {
        json!({ "ok": false, "reason": "failed" })
    };
    json!({ "wake": ok && *delivered != Value::Bool(true), "ret": ret })
}

/// What a heal ask does here (4936ax): `answer` it with a pairing back,
/// `connect` as any proven pairing, show it as a contact `request`, or `drop`
/// it unseen.
///
/// 6660 (rule 277): `request` — the sender stands in a group with me. The
/// server drops the request itself at my switch and cannot know the group
/// (it must not); the heal ask beside it always arrives, and this device
/// answers from its OWN member list. Nothing in the frame claims a group.
///
/// 6853: `asked` drops. Every contact request brings a heal ask along, so two
/// people who asked each other while both requests were refused each hold an
/// „asked" note for the other. Read as evidence, the later ask stored its
/// sender here as a contact while nothing went back — one side had the
/// contact, the other had none. A real yes to my ask is a pairing WITHOUT the
/// heal mark, sent by a side that has stored me first.
pub fn heal_ask(held: bool, evidence: &str, group: bool) -> &'static str {
    if held {
        "answer"
    } else if evidence == "code" {
        "connect"
    } else if group {
        "request"
    } else {
        "drop"
    }
}

/// A request taken from the relay mailbox: the house it names and the frame to
/// show, or why it never will be shown.
pub fn mailed(payload: &str, from: &str, now: f64, removed_at: f64, answer: bool) -> Result<(String, Value), &'static str> {
    let frame: Value = serde_json::from_str(payload).map_err(|_| "form")?;
    let text = |k: &str| frame.get(k).and_then(Value::as_str).filter(|t| !t.is_empty());
    let space = match text("space_id") {
        Some(s) => s.to_string(),
        None if answer => String::new(),
        None => return Err("no-house"),
    };
    let share = crate::crypto::b64_decode(text("payload").ok_or("form")?).map_err(|_| "form")?;
    let share: Value = serde_json::from_slice(&share).map_err(|_| "form")?;
    if from.is_empty() || share.get("deviceId").and_then(Value::as_str) != Some(from) {
        return Err("not-the-author");
    }
    let exp = share.get("exp").and_then(Value::as_f64).ok_or("form")?;
    if exp < now || exp > now + MAIL_TTL_MS + MAIL_CLOCK_MS {
        return Err("expired");
    }
    if removed_at > 0.0 && exp - MAIL_TTL_MS <= removed_at {
        return Err("removed-since");
    }
    Ok((space, frame))
}

/// Which key the recommended person's card carries.
pub fn rec_key(passed: bool, contact: bool, learned: bool) -> Value {
    if passed { json!("passed") } else if contact { json!("contact") } else if learned { json!("learned") } else { Value::Null }
}

/// The sealed content of a recommendation, in the web's member order.
pub fn share_sealed(personal: bool, name: &str, rec_id: &str, rec_name: &str, rec_key: &str, rec_al_id: Option<&str>, rec_seal_cert: Option<&str>) -> Result<String, CoreError> {
    let mut o = crate::js::JsObject::new();
    o.set("fromDisplayName", if personal { js::parse(name)? } else { Jv::s("") });
    o.set("recId", Jv::s(rec_id));
    o.set("recName", js::parse(rec_name)?);
    let key = js::parse(rec_key)?;
    let has_key = !matches!(key, Jv::Null);
    if has_key {
        o.set("recKey", key);
    }
    if let Some(a) = rec_al_id.map(|a| String::from_utf16_lossy(&js::trim(&crate::jsv::jv::u16s(a)))).filter(|a| !a.is_empty()) {
        o.set("recAlId", Jv::s(&a));
    }
    // 6473n: only beside the key it was verified for — the receiver verifies it again against `recKey`.
    if has_key {
        if let Some(c) = rec_seal_cert.map(js::parse).transpose()?.filter(Jv::truthy) {
            o.set("recSealCert", c);
        }
    }
    Ok(Jv::Obj(o).text())
}

/// The sealed own name of a request or pairing: `displayName`, then `al_id` and `pairing_proof` when there.
pub fn seal_name(payload: &str, proof: Option<&str>) -> Result<String, CoreError> {
    let p = js::parse(payload)?;
    let mut o = crate::js::JsObject::new();
    o.set("displayName", p.get("displayName").cloned().unwrap_or(Jv::Null));
    if let Some(a) = p.get("al_id").filter(|a| a.truthy()) {
        o.set("al_id", a.clone());
    }
    if let Some(pr) = proof.filter(|p| !p.is_empty()) {
        o.set("pairing_proof", Jv::s(pr));
    }
    Ok(Jv::Obj(o).text())
}

/// 6958: the name a request, a code or a link carries: the identity's (first
/// and last name), else the profile's nickname — the same order as the shared
/// profile (`buildMyProfileShare`, 711). A device id is no name; none: "".
pub fn asked_name<'a>(name: &'a str, nickname: Option<&'a str>) -> &'a str {
    let real = |n: &&str| !n.trim().is_empty() && !crate::formats::account::is_device_id(n);
    Some(name).filter(real).or(nickname.filter(real)).unwrap_or("")
}

/// `createSharePayload` (page identity, no Signal bundle or account key —
/// the caller has none yet): `{v, deviceId, displayName, publicKeyJwk, exp, n, al_id?}`.
pub fn payload(device_id: &str, name: &str, nickname: Option<&str>, public_key_jwk: &str, al_id: Option<&str>, personal: bool, now: f64, n: &str) -> Result<String, CoreError> {
    let share_name = if personal { asked_name(name, nickname) } else { "" };
    let mut o = crate::js::JsObject::new();
    o.set("v", Jv::Num(1.0));
    o.set("deviceId", Jv::s(device_id));
    o.set("displayName", Jv::s(share_name));
    o.set("publicKeyJwk", js::parse(public_key_jwk)?);
    o.set("exp", Jv::Num(now + PAYLOAD_TTL_MS));
    o.set("n", Jv::s(n));
    if let Some(a) = al_id.filter(|a| !a.is_empty() && personal) {
        o.set("al_id", Jv::s(a));
    }
    Ok(Jv::Obj(o).text())
}

/// The payload the server reads: the name emptied in its place, no AL-ID.
pub fn strip(payload: &str) -> Result<String, CoreError> {
    let mut p = js::parse(payload)?;
    if let Jv::Obj(o) = &mut p {
        o.set("displayName", Jv::s(""));
        o.remove("al_id");
    }
    Ok(p.text())
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Tables => json!({
            "payloadTtl": PAYLOAD_TTL_MS, "mailTtl": MAIL_TTL_MS, "askedForKeyMs": ASKED_FOR_KEY_MS, "backoffMs": BACKOFF_MS, "symGapsMs": SYM_GAPS_MS,
            "resentKinds": RESENT_KINDS, "offlineLookMs": OFFLINE_LOOK_MS, "timerFloorMs": TIMER_FLOOR_MS, "answerEnds": ANSWER_ENDS,
        }),
        Query::PostAnswer { attempt, status, delivered, error, last } => match status {
            // `res.ok`: a 2xx ends it; `delivered` counts only as a boolean.
            Some(s) if (200.0..300.0).contains(&s) => json!({ "result": { "ok": true, "status": s, "error": null, "delivered": delivered_of(&delivered) } }),
            // Own fault, a retry is no use: the server's `error` when it is a text.
            Some(s) if (400.0..500.0).contains(&s) => json!({ "result": { "ok": false, "status": s, "error": error.as_str(), "delivered": null } }),
            other => {
                let last = other.unwrap_or(last);
                let n = attempt as usize;
                if n + 1 < BACKOFF_MS.len() {
                    json!({ "wait": BACKOFF_MS[n], "last": last })
                } else {
                    json!({ "result": { "ok": false, "status": last, "error": null, "delivered": null } })
                }
            }
        },
        Query::SymRetry { delivered, status } => {
            let what = if delivered == Value::Bool(true) || super::outbox::final_rejection(status) {
                "remove"
            } else if status == 429.0 || status == 408.0 {
                // The rate is full or the time ran out: the job stays for the drain.
                "stop"
            } else {
                "again"
            };
            json!(what)
        }
        Query::Settle { ok, status, delivered, parked } => {
            let o = super::outbox::outcome(ok, status, delivered_of(&delivered));
            let word = match o {
                super::outbox::Outcome::End => "end",
                super::outbox::Outcome::Keep => "keep",
                super::outbox::Outcome::None => "none",
            };
            json!({ "outcome": word, "remove": parked && o == super::outbox::Outcome::None })
        }
        Query::DrainHeld { touch, held, frees, now } => {
            // A touch account keeps its rest for its next own connect (456);
            // a held contact request goes with the timed resend.
            let rest: Vec<usize> = if touch { Vec::new() } else { held.iter().enumerate().filter(|(_, k)| k.as_str() != "contact-request").map(|(i, _)| i).collect() };
            let at = rest.iter().filter_map(|i| frees.get(*i).copied()).fold(f64::INFINITY, f64::min);
            json!({ "rest": rest, "delayMs": if rest.is_empty() { Value::Null } else { json!(TIMER_FLOOR_MS.max(at - now)) } })
        }
        Query::Count { posts, now } => {
            let mut kept: Vec<f64> = posts.into_iter().skip_while(|t| *t <= now - POST_WINDOW_MS).collect();
            kept.push(now);
            json!(kept)
        }
        Query::Resends { touch } => json!(!touch),
        Query::Present { touch, kinds } => {
            // 7101: sitting in the pair room says only that the target is there, not
            // that it holds me: a house or group co-member and a stranger's chat row
            // keep that room too. Until 7101 the pairing and the request ended here
            // unsent, and a request asked while the target was away was lost the
            // moment it opened its app. Nothing ends; everything goes again, and with
            // the pair room the server says honestly whether it was handed over.
            let resend: Vec<usize> = if touch { Vec::new() } else { (0..kinds.len()).collect() };
            json!({ "resend": resend })
        }
        Query::Online { touch, taken } => json!(!touch || taken),
        Query::Request { from_outbox, profile, unverified, approved, touch, learned, handed, saved, space, queued_space } => {
            request(from_outbox, profile, unverified, approved, touch, learned, handed, saved, space.as_deref(), queued_space.as_deref())
        }
        Query::RequestAfter { ok, status, error, delivered } => request_after(ok, status, error.as_deref(), &delivered),
        Query::HealAsk { held, evidence, group } => json!(heal_ask(held, &evidence, group)),
        Query::Share { from_outbox, locked } => json!({ "restart": !from_outbox, "refuse": locked }),
        Query::RecKey { passed, contact, learned } => rec_key(passed, contact, learned),
        Query::ShareSealed { personal, name, rec_id, rec_name, rec_key, rec_al_id, rec_seal_cert } => {
            json!(share_sealed(personal, &name, &rec_id, &rec_name, &rec_key, rec_al_id.as_deref(), rec_seal_cert.as_deref())?)
        }
        Query::Sym { active } => json!({ "restart": active }),
        Query::SymAfter { active, ok, delivered, touch } => {
            let again = delivered == Value::Bool(false) || (delivered.is_null() && !touch);
            json!({ "retry": active && ok && again })
        }
        Query::Deliver { kind, has_key } => json!({ "lookContact": !has_key && kind == "sym-pairing", "proof": kind == "sym-pairing" }),
        Query::SealName { payload, proof } => json!(seal_name(&payload, proof.as_deref())?),
        Query::Strip { payload } => json!(strip(&payload)?),
        Query::CodeSeal { code, text } => json!(crate::formats::pins::short_code_seal(&code, &text)
            .map_err(|_| CoreError::Format("pairing: the short code could not seal".into()))?),
        Query::CodeOpen { code, stored } => crate::formats::pins::short_code_open(&code, &stored).map_or(Value::Null, |t| json!(t)),
        Query::Mailed { payload, from, now, removed_at, answer } => match mailed(&payload, &from, now, removed_at, answer) {
            Ok((space, frame)) => json!({ "space": space, "frame": frame }),
            Err(why) => json!({ "drop": why }),
        },
        Query::AskedForKey { at, now, learned } => match at {
            None => json!({ "take": false, "drop": false }),
            Some(at) if now - at >= ASKED_FOR_KEY_MS => json!({ "take": false, "drop": true }),
            // An answer without the key leaves the mark for the next one.
            Some(_) => json!({ "take": learned, "drop": learned }),
        },
        Query::AskedName { name, nickname } => json!(asked_name(&name, nickname.as_deref())),
        Query::Payload { device_id, name, nickname, public_key_jwk, al_id, personal, now, n } => json!(payload(&device_id, &name, nickname.as_deref(), &public_key_jwk, al_id.as_deref(), personal, now, &n)?),
        Query::Room { a, b } => json!(crate::transport::delivery::rule::pair_room(&a, &b)),
        Query::Redeliver { kind, has_key, has_recommended, .. } => match kind.as_str() {
            "sym-pairing" => json!({ "path": "sym", "passKey": true }),
            // 7101: the key the person's tap had goes with every resend — a target
            // the server knows no key of was else never asked again.
            "contact-request" => json!({ "path": "request", "passKey": has_key }),
            "contact-share" if has_recommended => json!({ "path": "share", "passKey": false }),
            _ => json!({ "path": null, "passKey": false }),
        },
    })
}
