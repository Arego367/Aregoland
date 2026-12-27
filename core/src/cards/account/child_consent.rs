//! The child link's consent, errors and tickets (card 2.5.8; 3642o guardian
//! side part 3a, 3900c), moved into the core from
//! `src/app/lib/child-link-consent.ts` (when a child already has a guardian,
//! a second guardian is only linked with the first one's signed yes: the
//! requests a guardian device holds `aregoland_child_link_consent_requests`,
//! their expiry, the checks of an incoming request — this guardian, one of my
//! children, a fresh request, the child's key certifying its id, the child's
//! signature —, the decision recorded, the checks of a consent and of a
//! decline arriving at the child, and the three signed strings),
//! `src/app/lib/child-link-error.ts` (which text an error code of the server
//! names) and `src/app/lib/child-link-tickets.ts` (the one-time part of a
//! guardian's code `aregoland_child_link_tickets`: issued, claimed by one
//! child, expiring, at most 64).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! inbox listener and the code screen ask from the start.
//!
//! What stays on the web: drawing a ticket (randomness), signing a decision,
//! the relay, whether a child is mine (card 4), the ticket's shape
//! (`isChildLinkTicket`), the link request's own store and what happens to it
//! (part 3b), the events.

use serde_json::{json, Value};

use crate::doors::keys;
use crate::formats::account::{key_self_certifies, public_from_jwk, verify_any_identity_signature};
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::delivery::json::parse_iso;
use crate::viewmodel::{Context, CoreError};

/// How long a signed child link request (and with it its ticket and the
/// existing guardian's consent) lives — the mirror of `CHILD_LINK_REQUEST_TTL_MS`
/// in `signaling-server/server.js`, which decides; the app only shows an expired
/// request instead of sending it into the void. The core's since 4456as (the web
/// handed it in before).
pub(crate) const REQUEST_TTL_MS: f64 = 86_400_000.0;

/// 7105: what a person said of itself in the sealed part of a link request or
/// of the question to the existing guardian — its own word, shown as such. A
/// part that was opened but names nothing (the person keeps its name back) is
/// kept as an empty name: it was asked, and is not asked again.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Who {
    pub name: String,
    pub al_id: String,
}

impl Who {
    /// `name` and `alId` of an action; neither handed in = no sealed part.
    pub(crate) fn opt(m: &mut Members) -> Result<Option<Who>, String> {
        let (name, al_id) = (m.opt_string("name")?, m.opt_string("alId")?);
        Ok((name.is_some() || al_id.is_some()).then(|| Who { name: name.unwrap_or_default(), al_id: al_id.unwrap_or_default() }))
    }

    /// What a stored entry says under these two members, if it was ever said.
    pub(crate) fn of(e: &Jv, name: &str, al_id: &str) -> Option<Who> {
        let t = |k: &str| e.get(k).and_then(Jv::as_str).map(crate::jsv::jv::lossy);
        t(name).map(|n| Who { name: n, al_id: t(al_id).unwrap_or_default() })
    }

    pub(crate) fn put(&self, o: &mut JsObject<Jv>, name: &str, al_id: &str) {
        o.set(name, Jv::s(&self.name));
        if self.al_id.is_empty() {
            o.remove(al_id);
        } else {
            o.set(al_id, Jv::s(&self.al_id));
        }
    }

    pub(crate) fn to_jv(&self, name: &str, al_id: &str) -> Jv {
        let mut o = Jv::obj();
        self.put(&mut o, name, al_id);
        Jv::Obj(o)
    }
}

/// At most this many issued tickets are kept (`MAX_TICKETS`).
const MAX_TICKETS: usize = 64;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `childLinkErrorMessage`: the text key, and whether it takes `{status}`.
    ErrorKey { code: String },
    /// TS `childLinkConsentSignedData`.
    ConsentData { guardian: String, child: String, new_parent: String, child_ts: String, ts: String },
    /// TS `childLinkConsentRequestSignedData`.
    RequestData { child: String, guardian: String, new_parent: String, child_ts: String },
    /// TS `childLinkConsentDeclineSignedData`.
    DeclineData { guardian: String, child: String, new_parent: String, child_ts: String, ts: String },
    /// TS `readConsentFields`.
    ReadConsent { message: Value },
    /// TS `verifyChildLinkConsent`.
    VerifyConsent { child: String, new_parent: String, child_ts: String, consent: Value, ttl: f64 },
    /// TS `applyIncomingChildLinkConsent`'s checks: `{newParent, childTs, consent}` or null.
    IncomingConsent { message: Value, me: String, ttl: f64 },
    /// TS `applyIncomingChildLinkConsentDecline`'s checks: `{newParent, guardian, childTs}` or null.
    IncomingDecline { message: Value, me: String, ttl: f64 },
    /// TS `consentedCoGuardianIds` (co-guardian-consents.ts, 4456b).
    CoGuardians { child: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `loadIncomingConsentRequests`: the live, undecided ones (expired ones written away).
    Load { ttl: f64 },
    /// TS `acceptIncomingConsentRequest`, `my_child` asked by the web; `message` as JSON
    /// text, so the child's key is stored in the order it came.
    /// `who`: the new guardian, from the sealed part the web opened (7105).
    Accept { message: String, me: String, my_child: bool, who: Option<Who>, ttl: f64 },
    /// TS `decide`: the decision recorded on its request (`decision` as JSON text).
    Decide { child: String, new_parent: String, child_ts: String, decision: String },
    /// TS `issueChildLinkTicket` with the ticket the web drew.
    Issue { ticket: String, ttl: f64 },
    /// TS `claimChildLinkTicket`; `valid` = the ticket's shape as the web checked it.
    Claim { ticket: String, child: String, valid: bool, ttl: f64 },
    /// TS `rememberCoGuardianConsent` with the time the web read (4456b):
    /// `{saved, stored}` — `saved` false = nothing was written.
    RememberCoGuardian { child: String, guardian: String, at: String },
    /// 4616a: the yeses of children that left this guardian go — `drop` names
    /// the children to forget, `keep` (when given) the only children that stay:
    /// `{changed}`.
    ForgetCoGuardianChildren { drop: Vec<String>, keep: Option<Vec<String>> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "child consent question")?;
        let out = match q.as_str() {
            "errorKey" => Query::ErrorKey { code: m.string("code")? },
            "consentData" => Query::ConsentData { guardian: m.string("guardian")?, child: m.string("child")?, new_parent: m.string("newParent")?, child_ts: m.string("childTs")?, ts: m.string("ts")? },
            "requestData" => Query::RequestData { child: m.string("child")?, guardian: m.string("guardian")?, new_parent: m.string("newParent")?, child_ts: m.string("childTs")? },
            "declineData" => Query::DeclineData { guardian: m.string("guardian")?, child: m.string("child")?, new_parent: m.string("newParent")?, child_ts: m.string("childTs")?, ts: m.string("ts")? },
            "readConsent" => Query::ReadConsent { message: m.required("message")? },
            "verifyConsent" => Query::VerifyConsent { child: m.string("child")?, new_parent: m.string("newParent")?, child_ts: m.string("childTs")?, consent: m.required("consent")?, ttl: REQUEST_TTL_MS },
            "incomingConsent" => Query::IncomingConsent { message: m.required("message")?, me: m.string("me")?, ttl: REQUEST_TTL_MS },
            "incomingDecline" => Query::IncomingDecline { message: m.required("message")?, me: m.string("me")?, ttl: REQUEST_TTL_MS },
            "coGuardians" => Query::CoGuardians { child: m.string("child")? },
            other => return Err(format!("child consent question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "child consent action")?;
        let out = match op.as_str() {
            "load" => Action::Load { ttl: REQUEST_TTL_MS },
            "accept" => Action::Accept { message: m.string("message")?, me: m.string("me")?, my_child: m.bool("myChild")?, who: Who::opt(&mut m)?, ttl: REQUEST_TTL_MS },
            "decide" => Action::Decide { child: m.string("child")?, new_parent: m.string("newParent")?, child_ts: m.string("childTs")?, decision: m.string("decision")? },
            "issue" => Action::Issue { ticket: m.string("ticket")?, ttl: REQUEST_TTL_MS },
            "claim" => Action::Claim { ticket: m.string("ticket")?, child: m.string("child")?, valid: m.bool("valid")?, ttl: REQUEST_TTL_MS },
            "rememberCoGuardian" => Action::RememberCoGuardian { child: m.string("child")?, guardian: m.string("guardian")?, at: m.string("at")? },
            "forgetCoGuardianChildren" => Action::ForgetCoGuardianChildren { drop: m.opt_strings("drop")?.unwrap_or_default(), keep: m.opt_strings("keep")? },
            other => return Err(format!("child consent action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── The error codes ─────────────────────────────────────────────────────────

/// TS `childLinkErrorMessage`'s switch.
fn error_key(code: &str) -> (&'static str, bool) {
    match code {
        "max_parents" => ("qrScreen.childLinkErrMaxParents", false),
        "timestamp_expired" => ("qrScreen.childLinkErrTimestamp", false),
        "guardian_timestamp_expired" => ("qrScreen.childLinkErrGuardianClock", false),
        "invalid_signature" | "invalid_guardian_signature" | "key_id_mismatch" => ("qrScreen.childLinkErrSignature", false),
        "guardian_confirmation_required" => ("qrScreen.childLinkErrGuardianRequired", false),
        "child_is_adult" => ("qrScreen.childLinkErrChildIsAdult", false),
        "link_request_spent" => ("qrScreen.childLinkErrSpent", false),
        "link_ticket_required" => ("qrScreen.childLinkErrTicketRequired", false),
        "account_deleted" => ("qrScreen.childLinkErrAccountDeleted", false),
        "existing_guardian_consent_required" => ("qrScreen.childLinkErrConsentRequired", false),
        "existing_guardian_not_guardian" | "existing_guardian_is_self" | "existing_guardian_timestamp_expired" | "invalid_existing_guardian_signature" => ("qrScreen.childLinkErrConsentInvalid", false),
        _ => ("qrScreen.childLinkErrGeneric", true),
    }
}

// ── The signed strings ──────────────────────────────────────────────────────

fn consent_data(guardian: &str, child: &str, new_parent: &str, child_ts: &str, ts: &str) -> String {
    format!("{guardian}child_link_consent{child}{new_parent}{child_ts}{ts}")
}

fn request_data(child: &str, guardian: &str, new_parent: &str, child_ts: &str) -> String {
    format!("{child}child_link_consent_request{guardian}{new_parent}{child_ts}")
}

fn decline_data(guardian: &str, child: &str, new_parent: &str, child_ts: &str, ts: &str) -> String {
    format!("{guardian}child_link_consent_declined{child}{new_parent}{child_ts}{ts}")
}

// ── The checks ──────────────────────────────────────────────────────────────

/// `typeof msg[k] === "string" ? msg[k] : ""`.
pub(crate) fn text(m: &Value, k: &str) -> String {
    m.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// `new Date(x).getTime()` for what a stored or sent timestamp can be.
pub(crate) fn date_ms(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Str(s)) => parse_iso(&crate::jsv::jv::lossy(s)).unwrap_or(f64::NAN),
        Some(Jv::Num(n)) => *n,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => f64::from(u8::from(*b)),
        _ => f64::NAN,
    }
}

/// TS `isExpired`: not readable, or older than the request's lifetime.
pub(crate) fn expired(cx: &Context, ts: Option<&Jv>, ttl: f64) -> bool {
    let age = cx.clock.now() as f64 - date_ms(ts);
    !age.is_finite() || age > ttl
}

pub(crate) fn expired_text(cx: &Context, ts: &str, ttl: f64) -> bool {
    expired(cx, Some(&Jv::s(ts)), ttl)
}

/// `isKeySelfCertifying(id, jwk)` and `verifyAnyIdentitySignature(jwk, sig, data)` together.
pub(crate) fn certified_and_signed(id: &str, jwk: &Value, signature: &str, data: &str) -> bool {
    let Some(key) = jwk.is_object().then(|| public_from_jwk(jwk)).flatten() else { return false };
    !id.is_empty() && key_self_certifies(id, &key) && verify_any_identity_signature(&key, signature, data)
}

/// TS `verifyChildLinkConsent`.
pub(crate) fn verify_consent(cx: &Context, child: &str, new_parent: &str, child_ts: &str, consent: &Value, ttl: f64) -> Value {
    if !consent.is_object() {
        return Value::Null;
    }
    let (guardian, signature, ts) = (text(consent, "guardianId"), text(consent, "signature"), text(consent, "timestamp"));
    let jwk = consent.get("publicKeyJwk").cloned().unwrap_or(Value::Null);
    if guardian.is_empty() || signature.is_empty() || ts.is_empty() || !jwk.is_object() {
        return Value::Null;
    }
    if guardian == new_parent || guardian == child || expired_text(cx, child_ts, ttl) {
        return Value::Null;
    }
    if !certified_and_signed(&guardian, &jwk, &signature, &consent_data(&guardian, child, new_parent, child_ts, &ts)) {
        return Value::Null;
    }
    consent.clone()
}

// ── The co-guardians this device consented to (1752, 4456b) ────────────────

/// A child has two guardians at most; this reaches far (R6).
const MAX_CO_GUARDIAN_CONSENTS: usize = 32;

fn nonempty_str(e: &Jv, k: &str) -> bool {
    e.get(k).and_then(Jv::as_str).is_some_and(|s| !s.is_empty())
}

/// TS `readAll`: read RAW (what the store committed, no shelf) — a witness is
/// a permission, not a queue. Only entries with both ids as non-empty texts.
fn co_guardian_consents(cx: &Context) -> Vec<Jv> {
    consent_list(cx.store.get_committed(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS).ok().flatten())
}

/// The yeses a save builds on, with a refused write waiting on the shelf
/// (6916): built on the stored ones alone, a new yes would drop the shelved
/// one, and forgetting a child would miss it — it came into force once there
/// was room.
fn consents_to_save(cx: &Context) -> Vec<Jv> {
    consent_list(cx.store.get(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS).ok().flatten())
}

fn consent_list(raw: Option<Vec<u8>>) -> Vec<Jv> {
    let parsed = match raw.and_then(|b| String::from_utf8(b).ok()) {
        None => Some(Jv::Arr(Vec::new())),
        Some(t) => Jv::parse(&t),
    };
    match parsed {
        Some(Jv::Arr(a)) => a.into_iter().filter(|e| e.truthy() && nonempty_str(e, "childId") && nonempty_str(e, "guardianId")).collect(),
        _ => Vec::new(),
    }
}

fn co_guardians(cx: &Context, child: &str) -> Vec<Jv> {
    if child.is_empty() {
        return Vec::new();
    }
    co_guardian_consents(cx).into_iter().filter(|e| e.get("childId").is_some_and(|c| c.is_str(child))).filter_map(|e| e.get("guardianId").cloned()).collect()
}

fn remember_co_guardian(cx: &Context, child: &str, guardian: &str, at: &str) -> Value {
    if child.is_empty() || guardian.is_empty() {
        return json!({ "saved": false, "stored": false });
    }
    let mut rest: Vec<Jv> = consents_to_save(cx)
        .into_iter()
        .filter(|e| !(e.get("childId").is_some_and(|c| c.is_str(child)) && e.get("guardianId").is_some_and(|g| g.is_str(guardian))))
        .collect();
    let mut o = Jv::obj();
    o.set("childId", Jv::s(child));
    o.set("guardianId", Jv::s(guardian));
    o.set("at", Jv::s(at));
    rest.push(Jv::Obj(o));
    let keep = rest.split_off(rest.len().saturating_sub(MAX_CO_GUARDIAN_CONSENTS));
    let stored = cx.store.put(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS, Jv::Arr(keep).text().as_bytes()).is_ok();
    json!({ "saved": true, "stored": stored })
}

/// 4616a: a yes is a witness for THIS guardian's child; once the child left
/// this guardian (unlinked, removed), it witnesses nothing any more (R6). The
/// entries of the named children go; with `keep`, every child outside it goes.
/// Nothing written when nothing changes.
fn forget_co_guardian_children(cx: &Context, drop: &[String], keep: Option<&[String]>) -> Value {
    let all = consents_to_save(cx);
    let total = all.len();
    let rest: Vec<Jv> = all
        .into_iter()
        .filter(|e| {
            let c = e.get("childId");
            let dropped = c.is_some_and(|c| drop.iter().any(|d| c.is_str(d)));
            let outside = keep.is_some_and(|k| !c.is_some_and(|c| k.iter().any(|x| c.is_str(x))));
            !dropped && !outside
        })
        .collect();
    if rest.len() == total {
        return json!({ "changed": false });
    }
    let stored = if rest.is_empty() {
        cx.store.remove(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS).is_ok()
    } else {
        cx.store.put(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS, Jv::Arr(rest).text().as_bytes()).is_ok()
    };
    json!({ "changed": stored })
}

// ── The requests a guardian device holds ────────────────────────────────────

pub(crate) fn raw_list(cx: &Context, key: &crate::doors::LocalKey) -> Vec<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `e.k` of a stored entry — a `null` entry throws as it did.
pub(crate) fn member<'a>(e: &'a Jv, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    e.prop(k)
}

/// TS `writeAll`: `{saved, stored, text}` — the web sends its event and asks the shelf.
pub(crate) fn save(cx: &Context, key: &crate::doors::LocalKey, items: &[Jv]) -> Value {
    if items.is_empty() {
        let _ = cx.store.remove(key);
        return json!({ "saved": true, "stored": true, "text": Value::Null });
    }
    let t = Jv::Arr(items.to_vec()).text();
    json!({ "saved": true, "stored": cx.store.put(key, t.as_bytes()).is_ok(), "text": t })
}

fn live(cx: &Context, all: &[Jv], ttl: f64) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in all {
        if !expired(cx, member(e, "childTimestamp")?, ttl) {
            out.push(e.clone());
        }
    }
    Ok(out)
}

fn same_request(e: &Jv, child: &str, new_parent: &str, child_ts: &str) -> bool {
    e.get("childId").is_some_and(|v| v.is_str(child)) && e.get("newParentId").is_some_and(|v| v.is_str(new_parent)) && e.get("childTimestamp").is_some_and(|v| v.is_str(child_ts))
}

// ── The tickets ─────────────────────────────────────────────────────────────

/// TS `isLive`.
fn ticket_live(cx: &Context, e: &Jv, ttl: f64) -> Result<bool, CoreError> {
    let issued = member(e, "issuedAt")?.map_or(f64::NAN, |v| crate::js::js_number(&v.to_value()));
    let age = cx.clock.now() as f64 - issued;
    Ok(age.is_finite() && age >= 0.0 && age <= ttl)
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::ErrorKey { code } => {
            let (key, status) = error_key(&code);
            json!({ "key": key, "status": status })
        }
        Query::ConsentData { guardian, child, new_parent, child_ts, ts } => json!(consent_data(&guardian, &child, &new_parent, &child_ts, &ts)),
        Query::RequestData { child, guardian, new_parent, child_ts } => json!(request_data(&child, &guardian, &new_parent, &child_ts)),
        Query::DeclineData { guardian, child, new_parent, child_ts, ts } => json!(decline_data(&guardian, &child, &new_parent, &child_ts, &ts)),
        Query::ReadConsent { message } => {
            let (guardian, signature, ts) = (text(&message, "existing_guardian_id"), text(&message, "existing_guardian_signature"), text(&message, "existing_guardian_timestamp"));
            match message.get("existing_guardian_public_key_jwk") {
                Some(jwk) if jwk.is_object() && !guardian.is_empty() && !signature.is_empty() && !ts.is_empty() => {
                    json!({ "guardianId": guardian, "publicKeyJwk": jwk, "signature": signature, "timestamp": ts })
                }
                _ => Value::Null,
            }
        }
        Query::VerifyConsent { child, new_parent, child_ts, consent, ttl } => verify_consent(cx, &child, &new_parent, &child_ts, &consent, ttl),
        Query::IncomingConsent { message, me, ttl } => {
            let (child, new_parent, child_ts) = (text(&message, "child_id"), text(&message, "parent_id"), text(&message, "child_timestamp"));
            if child != me || new_parent.is_empty() || child_ts.is_empty() {
                return Ok(Value::Null);
            }
            let mut consent = json!({ "guardianId": text(&message, "guardian_id"), "signature": text(&message, "signature"), "timestamp": text(&message, "timestamp") });
            if let Some(j) = message.get("guardian_public_key_jwk") {
                consent["publicKeyJwk"] = j.clone();
            }
            let v = verify_consent(cx, &child, &new_parent, &child_ts, &consent, ttl);
            if v.is_null() { Value::Null } else { json!({ "newParent": new_parent, "childTs": child_ts, "consent": v }) }
        }
        Query::IncomingDecline { message, me, ttl } => {
            let (child, new_parent, child_ts) = (text(&message, "child_id"), text(&message, "parent_id"), text(&message, "child_timestamp"));
            let (guardian, signature, ts) = (text(&message, "guardian_id"), text(&message, "signature"), text(&message, "timestamp"));
            if child != me || new_parent.is_empty() || child_ts.is_empty() || guardian.is_empty() || signature.is_empty() || ts.is_empty() {
                return Ok(Value::Null);
            }
            let jwk = message.get("guardian_public_key_jwk").cloned().unwrap_or(Value::Null);
            if !jwk.is_object() || expired_text(cx, &child_ts, ttl) {
                return Ok(Value::Null);
            }
            if !certified_and_signed(&guardian, &jwk, &signature, &decline_data(&guardian, &child, &new_parent, &child_ts, &ts)) {
                return Ok(Value::Null);
            }
            json!({ "newParent": new_parent, "guardian": guardian, "childTs": child_ts })
        }
        Query::CoGuardians { child } => Value::Array(co_guardians(cx, &child).iter().map(Jv::to_value).collect()),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let key = &keys::AREGOLAND_CHILD_LINK_CONSENT_REQUESTS;
    let answer = match a {
        Action::Load { ttl } => {
            let all = raw_list(cx, key);
            let alive = live(cx, &all, ttl)?;
            let saved = if alive.len() != all.len() { save(cx, key, &alive) } else { Value::Null };
            let open: Vec<Jv> = alive.into_iter().filter(|e| !e.get("decision").is_some_and(Jv::truthy)).collect();
            json!({ "open": Jv::Arr(open).text(), "saved": saved })
        }
        Action::Accept { message: text_in, me, my_child, who, ttl } => {
            let refused = json!({ "verdict": "refused" });
            let message: Value = serde_json::from_str(&text_in).map_err(|_| CoreError::Format("child consent: `message` is no JSON text".into()))?;
            let ordered = Jv::parse(&text_in).unwrap_or(Jv::Null);
            let (guardian, child, new_parent, child_ts, signature) = (text(&message, "guardian_id"), text(&message, "child_id"), text(&message, "parent_id"), text(&message, "child_timestamp"), text(&message, "signature"));
            let jwk = message.get("child_public_key_jwk").cloned().unwrap_or(Value::Null);
            if guardian.is_empty() || child.is_empty() || new_parent.is_empty() || child_ts.is_empty() || signature.is_empty() || !jwk.is_object() {
                return Ok((refused, false));
            }
            if guardian != me || !my_child || new_parent == me || new_parent == child || expired_text(cx, &child_ts, ttl) {
                return Ok((refused, false));
            }
            if !certified_and_signed(&child, &jwk, &signature, &request_data(&child, &guardian, &new_parent, &child_ts)) {
                return Ok((refused, false));
            }
            let mut items = live(cx, &raw_list(cx, key), ttl)?;
            if let Some(known) = items.iter_mut().find(|e| same_request(e, &child, &new_parent, &child_ts)) {
                if known.get("decision").is_some_and(Jv::truthy) {
                    return Ok((json!({ "verdict": "relay", "request": known.text() }), false));
                }
                // 7105: the first copy leaves before the child knows the new
                // guardian's name; a later one brings it.
                if let (Some(w), Jv::Obj(o)) = (&who, &mut *known) {
                    if Who::of(&Jv::Obj(o.clone()), "newParentName", "newParentAlId").as_ref() != Some(w) {
                        w.put(o, "newParentName", "newParentAlId");
                        let mut out = save(cx, key, &items);
                        out["verdict"] = json!("stored");
                        return Ok((out, false));
                    }
                }
                return Ok((json!({ "verdict": "known" }), false));
            }
            let mut e = Jv::obj();
            e.set("childId", Jv::s(&child));
            e.set("newParentId", Jv::s(&new_parent));
            e.set("childTimestamp", Jv::s(&child_ts));
            e.set("childPublicKeyJwk", ordered.get("child_public_key_jwk").cloned().unwrap_or_else(|| Jv::from_value(&jwk)));
            e.set("receivedAt", Jv::Num(cx.clock.now() as f64));
            if let Some(w) = &who {
                w.put(&mut e, "newParentName", "newParentAlId");
            }
            let mut next = items;
            next.push(Jv::Obj(e));
            let mut out = save(cx, key, &next);
            out["verdict"] = json!("stored");
            out
        }
        Action::Decide { child, new_parent, child_ts, decision } => {
            let decision = Jv::parse(&decision).ok_or_else(|| CoreError::Format("child consent: `decision` is no JSON text".into()))?;
            let mut items = raw_list(cx, key);
            let mut hit = false;
            for e in items.iter_mut() {
                member(e, "childId")?;
                if same_request(e, &child, &new_parent, &child_ts) {
                    if let Jv::Obj(o) = e {
                        o.set("decision", decision);
                        hit = true;
                    }
                    break;
                }
            }
            if hit { save(cx, key, &items) } else { Value::Null }
        }
        Action::Issue { ticket, ttl } => {
            let tk = &keys::AREGOLAND_CHILD_LINK_TICKETS;
            let mut next = Vec::new();
            for e in raw_list(cx, tk) {
                if ticket_live(cx, &e, ttl)? {
                    next.push(e);
                }
            }
            let mut fresh = Jv::obj();
            fresh.set("ticket", Jv::s(&ticket));
            fresh.set("issuedAt", Jv::Num(cx.clock.now() as f64));
            next.push(Jv::Obj(fresh));
            let from = next.len().saturating_sub(MAX_TICKETS);
            save(cx, tk, &next[from..])
        }
        Action::Claim { ticket, child, valid, ttl } => claim(cx, &ticket, &child, valid, ttl)?,
        Action::RememberCoGuardian { child, guardian, at } => remember_co_guardian(cx, &child, &guardian, &at),
        Action::ForgetCoGuardianChildren { drop, keep } => forget_co_guardian_children(cx, &drop, keep.as_deref()),
    };
    Ok((answer, false))
}

/// TS `claimChildLinkTicket` (also asked by an incoming link request, `childLinkPending`):
/// `{claimed}`, and `{write, stored}` when it was written.
pub(crate) fn claim(cx: &Context, ticket: &str, child: &str, valid: bool, ttl: f64) -> Result<Value, CoreError> {
    let (ticket, child) = (ticket.to_string(), child.to_string());
            let tk = &keys::AREGOLAND_CHILD_LINK_TICKETS;
            if !valid || child.is_empty() {
                return Ok(json!({ "claimed": false }));
            }
            let mut all = raw_list(cx, tk);
            let mut at = None;
            for (n, e) in all.iter().enumerate() {
                if member(e, "ticket")?.is_some_and(|t| t.is_str(&ticket)) {
                    at = Some(n);
                    break;
                }
            }
            let Some(n) = at else { return Ok(json!({ "claimed": false })) };
            if !ticket_live(cx, &all[n], ttl)? {
                return Ok(json!({ "claimed": false }));
            }
            let used = all[n].get("usedBy").filter(|u| u.truthy()).cloned();
            Ok(match used {
                Some(u) if !u.is_str(&child) => json!({ "claimed": false }),
                Some(_) => json!({ "claimed": true }),
                None => {
                    if let Jv::Obj(o) = &mut all[n] {
                        o.set("usedBy", Jv::s(&child));
                    }
                    let mut keep = Vec::new();
                    for e in &all {
                        if ticket_live(cx, e, ttl)? {
                            keep.push(e.clone());
                        }
                    }
                    let mut out = save(cx, tk, &keep);
                    out["claimed"] = json!(true);
                    out["write"] = json!(true);
                    out
                }
            })
}
