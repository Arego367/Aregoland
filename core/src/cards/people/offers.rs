//! The pairing evidence (card 4 4.17, 1859) `aregoland_pairing_offers`,
//! moved into the core from `src/app/lib/pairing-offers.ts` (3882b).
//!
//! A pairing makes the receiver store the sender as a MUTUAL contact at once,
//! so it connects only when this device can show WHY:
//!
//! 1. **The sender redeemed my code.** Each code this device shows carries a
//!    secret sealed into it; whoever redeems it keeps the secret for that
//!    issuer and proves it in his pairing — an HMAC over both ids
//!    (`aregoland-pairing-proof:v1|<sender>|<target>`). A secret proves its
//!    first prover only.
//! 2. **The sender answers my request.** A request this device sent is noted;
//!    the answer's frame is attested by the server. A request a further own
//!    identity sent counts only for that identity (3301 H4d).
//!
//! Beside the evidence stands who asked me (`askedMe`, 6660): a locked child
//! hands a request on to its guardians and shows nothing; when the guardian
//! says yes, the child knows from this note that its pairing is the answer to
//! that request and that it has to ask nothing itself. It proves nothing and
//! connects nobody.
//!
//! Everything else is no connection (`none`, never a throw). Evidence is kept
//! as long as the redeemer's outbox tries (seven days) plus a day for clocks
//! that disagree, my own ask a week longer (its request may have waited, 6682bp); at most 500 issued, 200 redeemed, 200 asked, 200 who asked me. The evidence
//! stays on the device it is addressed to (`stays: "secret"`).
//!
//! What stays on the web: the random secret (drawn by the platform, handed
//! in), whether an id is a further own identity (card 6's identities, handed
//! in).

use serde_json::{json, Value};

use super::js;
use crate::crypto;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// The outbox's seven days plus one.
pub const EVIDENCE_MS: f64 = 8.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// How long my own ask lets the answer connect (6682bp): the request may wait
/// seven days (its outbox, the relay mailbox), the answer seven more, plus one.
/// Read as „sent" it still ends after [`EVIDENCE_MS`].
pub const ASKED_MS: f64 = 15.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const MAX_ISSUED: usize = 500;
const MAX_REDEEMED: usize = 200;
const MAX_ASKED: usize = 200;
const MAX_ASKED_ME: usize = 200;
/// How long a refused request's note still judges the answer to its heal ask.
const REFUSED_MS: f64 = 10.0 * 60.0 * 1000.0;
const PROOF_DOMAIN: &str = "aregoland-pairing-proof:v1|";

#[derive(Debug, Clone)]
pub enum OffersAction {
    /// `mintIssuedPairingKey(now)` — the secret drawn by the platform.
    Mint { secret: String, now: f64 },
    /// `rememberRedeemedPairingKey(issuer, k, now)` — `k` as JSON text.
    Remember { issuer: String, k: String, now: f64 },
    /// `noteAskedContact(target, now, by)`.
    Asked { target: String, by: Option<String>, now: f64 },
    /// The server refused the request (6660w): the note no longer says „sent".
    /// For a few minutes it still judges an answer — the heal ask beside the
    /// request reaches a target that still holds me, and its pairing back
    /// (4936ax) needs the evidence.
    Refused { target: String, by: Option<String>, now: f64 },
    /// `noteAskedMe(from, now)` (6660): `from` asked this device for contact.
    AskedMe { from: String, now: f64 },
    /// `takeAskedMe(from, now)`: had `from` asked, and would my pairing still
    /// connect there? The note goes with the answer.
    TakeAskedMe { from: String, now: f64 },
    /// `adoptAskedNotes(raw, by)` — `raw` as JSON text.
    Adopt { raw: String, by: String, now: f64 },
    /// `judgePairing(sender, myId, proof, now)`: `further` = `myId` is a
    /// further own identity; `proof` as JSON text. `removed` (6682bp) = when I
    /// last removed that contact, 0 = never: an ask from before proves nothing.
    Judge { sender: String, my: String, proof: String, further: bool, removed: f64, now: f64 },
}

#[derive(Debug, Clone)]
pub enum OffersQuery {
    /// `redeemedPairingKeyFor(issuer, now)`.
    RedeemedFor { issuer: String, now: f64 },
    /// `pairingProof(k, sender, target)`.
    Proof { k: String, sender: String, target: String },
    /// `hasAskedContact(target, by, now)` (6513): does this device still hold
    /// the note that it asked `target` (as `by`, absent = the page), and may it
    /// read as „sent" (`reads_sent`)? The lifetime is the one an answer is
    /// judged by — the house member row reads it so „sent" survives a reload.
    /// `removed` (7075) = when the contact was last removed, 0 = never: an ask
    /// from before that is over, the person may ask again at once.
    Asked { target: String, by: Option<String>, removed: f64, now: f64 },
}

fn secret(v: Option<&Jv>) -> bool {
    js::as_str(v).is_some_and(|s| s.len() == 64 && s.iter().all(|&u| matches!(u, 0x30..=0x39 | 0x61..=0x66)))
}

fn fresh(v: Option<&Jv>, now: f64) -> bool {
    matches!(v, Some(Jv::Num(at)) if now - at < EVIDENCE_MS)
}

fn within(v: Option<&Jv>, now: f64, ms: f64) -> bool {
    matches!(v, Some(Jv::Num(at)) if now - at < ms)
}

struct Store {
    issued: Vec<Jv>,
    redeemed: Vec<Jv>,
    asked: Vec<Jv>,
    asked_me: Vec<Jv>,
}

fn list(r: Option<&Jv>, k: &str) -> Vec<Jv> {
    match r.and_then(|r| r.get(k)) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

fn load(cx: &Context, now: f64) -> Store {
    let raw = js::read(cx, &keys::AREGOLAND_PAIRING_OFFERS).unwrap_or_else(|| "null".into());
    let r = js::parse_stored(&raw).filter(|v| matches!(v, Jv::Obj(_) | Jv::Arr(_)));
    Store {
        issued: list(r.as_ref(), "issued").into_iter().filter(|o| o.truthy() && secret(o.get("k")) && fresh(o.get("at"), now)).collect(),
        redeemed: list(r.as_ref(), "redeemed")
            .into_iter()
            .filter(|o| o.truthy() && js::as_str(o.get("issuer")).is_some_and(|s| !s.is_empty()) && secret(o.get("k")) && fresh(o.get("at"), now))
            .collect(),
        asked: list(r.as_ref(), "asked").into_iter().filter(|o| o.truthy() && js::as_str(o.get("target")).is_some_and(|s| !s.is_empty()) && within(o.get("at"), now, ASKED_MS)).collect(),
        asked_me: list(r.as_ref(), "askedMe").into_iter().filter(|o| o.truthy() && js::as_str(o.get("from")).is_some_and(|s| !s.is_empty()) && fresh(o.get("at"), now)).collect(),
    }
}

fn refused(o: &Jv) -> bool {
    js::truthy(o.get("refused"))
}

/// Whether the note may read as „sent" (6853). Until 6660w the server called a
/// request it dropped at the switch delivered, so an older note, without the
/// mark `open`, may stand for one that never arrived: its row lets the person
/// ask again. As evidence for an answer it counts as before.
fn reads_sent(o: &Jv) -> bool {
    js::truthy(o.get("open")) && !refused(o)
}

fn tail(v: &[Jv], n: usize) -> Vec<Jv> {
    v[v.len().saturating_sub(n)..].to_vec()
}

fn save(cx: &Context, s: &Store) {
    let mut o = JsObject::new();
    o.set("issued", Jv::Arr(tail(&s.issued, MAX_ISSUED)));
    o.set("redeemed", Jv::Arr(tail(&s.redeemed, MAX_REDEEMED)));
    o.set("asked", Jv::Arr(tail(&s.asked, MAX_ASKED)));
    if !s.asked_me.is_empty() {
        o.set("askedMe", Jv::Arr(tail(&s.asked_me, MAX_ASKED_ME)));
    }
    js::write(cx, &keys::AREGOLAND_PAIRING_OFFERS, &Jv::Obj(o).text());
}

fn entry(pairs: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `parseInt(two chars, 16)` as the web read a secret's byte (NaN = 0 in a
/// `Uint8Array`).
fn hex_byte(s: &[u16]) -> u8 {
    let mut v: u32 = 0;
    let mut any = false;
    for &u in s {
        let d = match u {
            0x30..=0x39 => u - 0x30,
            0x41..=0x46 => u - 0x41 + 10,
            0x61..=0x66 => u - 0x61 + 10,
            _ => break,
        };
        any = true;
        v = v * 16 + d as u32;
    }
    if any { v as u8 } else { 0 }
}

/// `pairingProof(k, sender, target)`: HMAC-SHA256 under the 32 bytes of the
/// secret, over the domain and both ids — it proves nothing for another
/// sender and nothing towards another target.
pub fn proof(k: &str, sender: &str, target: &str) -> String {
    let units: Vec<u16> = k.encode_utf16().collect();
    let key: Vec<u8> = (0..32).map(|i| hex_byte(units.get(i * 2..(i * 2 + 2).min(units.len())).unwrap_or(&[]))).collect();
    let text = format!("{PROOF_DOMAIN}{sender}|{target}");
    crypto::hex(&crypto::hmac_sha256(&key, &[text.as_bytes()]))
}

pub fn act(cx: &Context, a: OffersAction) -> Result<Value, CoreError> {
    Ok(match a {
        OffersAction::Mint { secret: k, now } => {
            let mut s = load(cx, now);
            s.issued.push(entry(vec![("k", Jv::s(&k)), ("at", Jv::Num(now))]));
            save(cx, &s);
            json!(k)
        }
        OffersAction::Remember { issuer, k, now } => {
            let k = js::parse(&k)?;
            if issuer.is_empty() || !secret(Some(&k)) {
                return Ok(Value::Null);
            }
            let mut s = load(cx, now);
            s.redeemed.retain(|o| !js::is_text(o.get("issuer"), &issuer));
            s.redeemed.push(entry(vec![("issuer", Jv::s(&issuer)), ("k", k), ("at", Jv::Num(now))]));
            save(cx, &s);
            Value::Null
        }
        OffersAction::Asked { target, by, now } => {
            if target.is_empty() {
                return Ok(Value::Null);
            }
            let by = by.unwrap_or_default();
            let mut s = load(cx, now);
            s.asked.retain(|o| !(js::is_text(o.get("target"), &target) && by_of(o).strict_eq(&Jv::s(&by))));
            let mut e = vec![("target", Jv::s(&target)), ("at", Jv::Num(now)), ("open", Jv::Bool(true))];
            if !by.is_empty() {
                e.push(("by", Jv::s(&by)));
            }
            s.asked.push(entry(e));
            save(cx, &s);
            Value::Null
        }
        OffersAction::Refused { target, by, now } => {
            let by = Jv::s(&by.unwrap_or_default());
            let mut s = load(cx, now);
            for o in &mut s.asked {
                if js::is_text(o.get("target"), &target) && by_of(o).strict_eq(&by) {
                    if let Jv::Obj(m) = o {
                        m.set("refused", Jv::Bool(true));
                    }
                }
            }
            save(cx, &s);
            Value::Null
        }
        OffersAction::AskedMe { from, now } => {
            if from.is_empty() {
                return Ok(Value::Null);
            }
            let mut s = load(cx, now);
            s.asked_me.retain(|o| !js::is_text(o.get("from"), &from));
            s.asked_me.push(entry(vec![("from", Jv::s(&from)), ("at", Jv::Num(now))]));
            save(cx, &s);
            Value::Null
        }
        OffersAction::TakeAskedMe { from, now } => {
            let mut s = load(cx, now);
            let before = s.asked_me.len();
            s.asked_me.retain(|o| !js::is_text(o.get("from"), &from));
            let had = s.asked_me.len() != before;
            if had {
                save(cx, &s);
            }
            json!(had)
        }
        OffersAction::Adopt { raw, by, now } => {
            if by.is_empty() {
                return Ok(json!(false));
            }
            let raw = js::parse(&raw)?;
            let r = Some(&raw).filter(|v| matches!(v, Jv::Obj(_) | Jv::Arr(_)));
            let mut mine = load(cx, now);
            for o in list(r, "asked") {
                let target = o.get("target");
                if o.truthy() && !refused(&o) && js::as_str(target).is_some() && within(o.get("at"), now, ASKED_MS)
                    && !mine.asked.iter().any(|a| js::same(a.get("target"), target) && js::is_text(a.get("by"), &by))
                {
                    let mut e = vec![("target", target.cloned().unwrap_or(Jv::Null)), ("at", o.get("at").cloned().unwrap_or(Jv::Null)), ("by", Jv::s(&by))];
                    if reads_sent(&o) {
                        e.push(("open", Jv::Bool(true)));
                    }
                    mine.asked.push(entry(e));
                }
            }
            for o in list(r, "issued") {
                if o.truthy() && secret(o.get("k")) && fresh(o.get("at"), now) && !mine.issued.iter().any(|x| js::same(x.get("k"), o.get("k"))) {
                    mine.issued.push(o);
                }
            }
            for o in list(r, "redeemed") {
                if o.truthy() && secret(o.get("k")) && fresh(o.get("at"), now) && !mine.redeemed.iter().any(|x| js::same(x.get("k"), o.get("k"))) {
                    mine.redeemed.push(o);
                }
            }
            save(cx, &mine);
            json!(true)
        }
        OffersAction::Judge { sender, my, proof: p, further, removed, now } => {
            if sender.is_empty() || my.is_empty() {
                return Ok(json!("none"));
            }
            let mut s = load(cx, now);
            let p = js::parse(&p)?;
            if secret(Some(&p)) {
                let given = js::as_str(Some(&p)).map(crate::jsv::jv::lossy).unwrap_or_default();
                for i in 0..s.issued.len() {
                    let peer = s.issued[i].get("peer");
                    if js::truthy(peer) && !js::is_text(peer, &sender) {
                        continue;
                    }
                    let k = js::as_str(s.issued[i].get("k")).map(crate::jsv::jv::lossy).unwrap_or_default();
                    if proof(&k, &sender, &my) != given {
                        continue;
                    }
                    if !js::truthy(peer) {
                        // From now on it proves nobody else.
                        if let Jv::Obj(o) = &mut s.issued[i] {
                            o.set("peer", Jv::s(&sender));
                        }
                        save(cx, &s);
                    }
                    return Ok(json!("code"));
                }
            }
            // Asked BY the id the answer is for (an entry without `by` is the page's).
            let asked = s.asked.iter().any(|o| {
                js::is_text(o.get("target"), &sender)
                    && matches!(o.get("at"), Some(Jv::Num(at)) if *at > removed)
                    && (!refused(o) || matches!(o.get("at"), Some(Jv::Num(at)) if now - at < REFUSED_MS))
                    && match o.get("by") {
                        None => !further,
                        Some(b) => b.is_str(&my),
                    }
            });
            json!(if asked { "asked" } else { "none" })
        }
    })
}

/// `(o.by ?? "")`.
fn by_of(o: &Jv) -> Jv {
    match o.get("by") {
        None | Some(Jv::Null) => Jv::s(""),
        Some(b) => b.clone(),
    }
}

pub fn query(cx: &Context, q: OffersQuery) -> Result<Value, CoreError> {
    Ok(match q {
        OffersQuery::RedeemedFor { issuer, now } => {
            if issuer.is_empty() {
                return Ok(Value::Null);
            }
            match load(cx, now).redeemed.iter().find(|o| js::is_text(o.get("issuer"), &issuer)).and_then(|o| o.get("k").cloned()) {
                // `?.k ?? null`: the stored secret (a string — the loader checked it).
                Some(k) => k.to_value(),
                None => Value::Null,
            }
        }
        OffersQuery::Proof { k, sender, target } => json!(proof(&k, &sender, &target)),
        OffersQuery::Asked { target, by, removed, now } => {
            if target.is_empty() {
                return Ok(json!(false));
            }
            let by = Jv::s(&by.unwrap_or_default());
            let since = |o: &Jv| matches!(o.get("at"), Some(Jv::Num(at)) if *at > removed) && fresh(o.get("at"), now);
            json!(load(cx, now).asked.iter().any(|o| reads_sent(o) && since(o) && js::is_text(o.get("target"), &target) && by_of(o).strict_eq(&by)))
        }
    })
}
