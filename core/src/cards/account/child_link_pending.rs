//! The child link's pending requests (card 2.5.8; 3642o guardian side part
//! 3b, 3900ae), moved into the core from `src/app/lib/child-link-pending.ts`
//! (the child's side: its signed, still unconfirmed request to a guardian
//! `aregoland_child_link_pending` — one per guardian, cleared, declined, the
//! anchor set at scan time released once after its 24 hours, the frames it
//! resends with the questions to the guardians the account already has, a
//! consent or a decline attached only for exactly this request) and
//! `src/app/lib/child-link-requests.ts` (the guardian's side: the requests
//! that reached this device `aregoland_child_link_requests` — checked: for
//! this device, not from it, fresh, not one confirmed in this run or already
//! my child, the child's key certifying its id, its signature over the
//! request with the ticket, the ticket claimed by this child, a consent of
//! the existing guardian checked —, read with the expired ones written away,
//! removed; the confirm and decline strings and which server answers drop a
//! request; a decline arriving at the child checked).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! inbox listener and the family screen ask from the start.
//!
//! Since 4456as also the rules the web had kept: the 24-hour lifetime of a
//! request (no longer handed in), the travelling shape, the pot id and the
//! last change as the pot's time, the mirror's diff, which copy wins against a
//! sister device, the request a pot id names, the anchors due with „is a
//! guardian" (never released then) and the body of `POST /child-link`.
//!
//! What stays on the web: the relay, the call to `/child-link`, signing,
//! revoking an unused anchor and reading the guardians list, „one of my
//! children" (card 4), the sync engine's calls, the events.

use serde_json::{json, Value};

use super::child_consent::{certified_and_signed, claim, expired, expired_text, member, raw_list, save, text, verify_consent, Who, REQUEST_TTL_MS};
use crate::transport::delivery::json::{iso, parse_iso};
use super::child_link::{signed_units, ticket_shape};
use crate::doors::keys;
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The requests confirmed in this run (TS `confirmedThisSession`): `child|timestamp`.
#[derive(Debug, Default)]
pub struct Pending {
    confirmed: Vec<String>,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `loadPendingChildLinks`, as JSON text.
    Pending,
    /// TS `isChildLinkExpired` of one entry (JSON text).
    Expired { entry: String, ttl: f64 },
    /// TS `openEntries` → `sendOne`: the frames to send, in order (`{target, message}`).
    Frames { ttl: f64 },
    /// The entries whose scan anchor is due for release (their guardian ids).
    DueAnchors { ttl: f64 },
    /// TS `childLinkSignedData` — the child's request with its ticket.
    LinkData { child: String, parent: String, timestamp: String, ticket: String },
    /// The guardian's confirm string (`…child_link_confirm…`).
    ConfirmData { guardian: String, child: String, timestamp: String, guardian_ts: String },
    /// The guardian's decline string (`…child_link_declined…`).
    DeclineData { guardian: String, child: String, timestamp: String },
    /// Which server answer drops the request at the guardian.
    DropsRequest { code: String },
    /// TS `verifyChildLinkDecline`: the guardian's id, or null.
    VerifyDecline { message: Value, me: String, ttl: f64 },
    /// The requests in the travelling shape (a string guardian and moment), as JSON text.
    Travelling,
    /// The pot id of anything the sync hands in (`""` = not a request).
    PotId { entry: String },
    /// The pot's time: the request's last change as ISO text, `""` for none.
    UpdatedAt { entry: String },
    /// The mirror's diff against the texts last mirrored (`mirrored`, JSON text of `{id: text}`).
    MirrorPlan { mirrored: String },
    /// Does a sister device's copy win against this device's?
    Adopts { entry: String },
    /// The guardian of the request a pot id names, or null.
    ForgetParent { pot_id: String },
    /// Does this device still hold the request a pot id names?
    Holds { pot_id: String },
    /// The anchors due for release, each `[id, is a guardian]` (`guardians` from the web).
    AnchorRevokes { guardians: Vec<Value> },
    /// The body of `POST /child-link` (`request`, `key` as JSON text; no `key` = none).
    ConfirmBody { request: String, me: String, key: Option<String>, signature: String, timestamp: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `savePendingChildLink` (`entry` as JSON text).
    Save { entry: String },
    /// TS `clearAllPendingChildLinks`.
    ClearAll,
    /// TS `clearPendingChildLink`.
    Clear { parent: String },
    /// TS `markPendingChildLinkDeclined`.
    MarkDeclined { parent: String },
    /// TS `releaseExpiredChildLinkAnchors`' bookkeeping, after the web revoked them.
    AnchorsReleased { ttl: f64 },
    /// TS `attachChildLinkConsent` (`consent` as JSON text).
    Attach { parent: String, consent: String, child_ts: Option<String> },
    /// TS `markChildLinkConsentDeclined`.
    ConsentDeclined { parent: String, guardian: String, child_ts: Option<String> },
    /// TS `loadIncomingChildLinkRequests`: the live ones, the expired written away.
    LoadRequests { ttl: f64 },
    /// TS `removeIncomingChildLinkRequest`.
    RemoveRequest { child: String },
    /// TS `acceptIncomingChildLinkRequest` (`message` as JSON text; `my_child` asked by the web).
    /// `who`: what the child said of itself in the sealed part, opened by the web ([`Who`]).
    AcceptRequest { message: String, me: String, my_child: bool, who: Option<Who>, ttl: f64 },
    /// 7105: the guardian behind the code said its name (its question who asks, `child_link_name_ask`):
    /// kept at the request, for the question to a guardian the account already has.
    ParentNamed { parent: String, who: Who },
    /// TS `confirmedThisSession.add`.
    Confirmed { child: String, timestamp: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "child link pending question")?;
        let out = match q.as_str() {
            "pending" => Query::Pending,
            "expired" => Query::Expired { entry: m.string("entry")?, ttl: REQUEST_TTL_MS },
            "frames" => Query::Frames { ttl: REQUEST_TTL_MS },
            "dueAnchors" => Query::DueAnchors { ttl: REQUEST_TTL_MS },
            "linkData" => Query::LinkData { child: m.string("child")?, parent: m.string("parent")?, timestamp: m.string("timestamp")?, ticket: m.string("ticket")? },
            "confirmData" => Query::ConfirmData { guardian: m.string("guardian")?, child: m.string("child")?, timestamp: m.string("timestamp")?, guardian_ts: m.string("guardianTs")? },
            "declineData" => Query::DeclineData { guardian: m.string("guardian")?, child: m.string("child")?, timestamp: m.string("timestamp")? },
            "dropsRequest" => Query::DropsRequest { code: m.string("code")? },
            "verifyDecline" => Query::VerifyDecline { message: m.required("message")?, me: m.string("me")?, ttl: REQUEST_TTL_MS },
            "travelling" => Query::Travelling,
            "potId" => Query::PotId { entry: m.string("entry")? },
            "updatedAt" => Query::UpdatedAt { entry: m.string("entry")? },
            "mirrorPlan" => Query::MirrorPlan { mirrored: m.string("mirrored")? },
            "adopts" => Query::Adopts { entry: m.string("entry")? },
            "forgetParent" => Query::ForgetParent { pot_id: m.string("potId")? },
            "holds" => Query::Holds { pot_id: m.string("potId")? },
            "anchorRevokes" => Query::AnchorRevokes { guardians: m.list("guardians")? },
            "confirmBody" => Query::ConfirmBody { request: m.string("request")?, me: m.string("me")?, key: m.opt_string("key")?, signature: m.string("signature")?, timestamp: m.string("timestamp")? },
            other => return Err(format!("child link pending question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "child link pending action")?;
        let out = match op.as_str() {
            "save" => Action::Save { entry: m.string("entry")? },
            "clearAll" => Action::ClearAll,
            "clear" => Action::Clear { parent: m.string("parent")? },
            "markDeclined" => Action::MarkDeclined { parent: m.string("parent")? },
            "anchorsReleased" => Action::AnchorsReleased { ttl: REQUEST_TTL_MS },
            "attach" => Action::Attach { parent: m.string("parent")?, consent: m.string("consent")?, child_ts: m.opt_string("childTs")? },
            "consentDeclined" => Action::ConsentDeclined { parent: m.string("parent")?, guardian: m.string("guardian")?, child_ts: m.opt_string("childTs")? },
            "loadRequests" => Action::LoadRequests { ttl: REQUEST_TTL_MS },
            "removeRequest" => Action::RemoveRequest { child: m.string("child")? },
            "acceptRequest" => Action::AcceptRequest { message: m.string("message")?, me: m.string("me")?, my_child: m.bool("myChild")?, who: Who::opt(&mut m)?, ttl: REQUEST_TTL_MS },
            "parentNamed" => Action::ParentNamed { parent: m.string("parent")?, who: Who::opt(&mut m)?.unwrap_or_default() },
            "confirmed" => Action::Confirmed { child: m.string("child")?, timestamp: m.string("timestamp")? },
            other => return Err(format!("child link pending action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// `e.parentId === id` (a `null` entry throws as it did).
fn is_parent(e: &Jv, id: &str) -> Result<bool, CoreError> {
    Ok(member(e, "parentId")?.is_some_and(|p| p.is_str(id)))
}

/// TS `isChildLinkExpired`.
fn link_expired(cx: &Context, e: &Jv, ttl: f64) -> Result<bool, CoreError> {
    Ok(expired(cx, member(e, "timestamp")?, ttl))
}

fn truthy(e: &Jv, k: &str) -> bool {
    e.get(k).is_some_and(Jv::truthy)
}

/// The guardian ids whose scan anchor is due: expired, not released yet.
fn due_anchors(cx: &Context, ttl: f64) -> Result<Vec<Value>, CoreError> {
    let mut out = Vec::new();
    for e in raw_list(cx, &keys::AREGOLAND_CHILD_LINK_PENDING) {
        if !member(&e, "anchorReleasedAt")?.is_some_and(Jv::truthy) && link_expired(cx, &e, ttl)? {
            out.push(e.get("parentId").map_or(Value::Null, Jv::to_value));
        }
    }
    Ok(out)
}

/// TS `openEntries`: neither declined nor expired.
fn open_entries(cx: &Context, ttl: f64) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in raw_list(cx, &keys::AREGOLAND_CHILD_LINK_PENDING) {
        if !member(&e, "declinedAt")?.is_some_and(Jv::truthy) && !link_expired(cx, &e, ttl)? {
            out.push(e);
        }
    }
    Ok(out)
}

/// `{...}` built member by member, `undefined` ones left out as `JSON.stringify` leaves them.
fn obj(members: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// TS `sendOne`: the request to its guardian, then the questions to the existing ones.
/// 7105: `about` stands beside a message, never in it: the web seals it for the target.
fn frames_of(e: &Jv) -> Result<Vec<Jv>, CoreError> {
    let g = |k: &str| e.get(k).cloned();
    let consent = e.get("consent").filter(|c| c.truthy()).cloned();
    let mut members = vec![
        ("type", Some(Jv::s("child_link_request"))),
        ("parent_id", g("parentId")),
        ("child_id", g("childId")),
        ("child_public_key_jwk", g("publicKeyJwk")),
        ("signature", g("signature")),
        ("timestamp", g("timestamp")),
        ("link_ticket", g("ticket")),
    ];
    if let Some(c) = &consent {
        members.push(("existing_guardian_id", c.get("guardianId").cloned()));
        members.push(("existing_guardian_public_key_jwk", c.get("publicKeyJwk").cloned()));
        members.push(("existing_guardian_signature", c.get("signature").cloned()));
        members.push(("existing_guardian_timestamp", c.get("timestamp").cloned()));
    }
    // 7105: an existing guardian is asked and I cannot say yet who the new one
    // is — his device then names itself although my request names me already.
    let asks_one = matches!(e.get("consentRequests"), Some(Jv::Arr(a)) if !a.is_empty());
    if asks_one && consent.is_none() && Who::of(e, "parentName", "parentAlId").is_none() {
        members.push(("ask_back", Some(Jv::Bool(true))));
    }
    let mut out = vec![obj(vec![("target", g("parentId")), ("message", Some(obj(members)))])];
    if consent.is_some() || truthy(e, "consentDeclinedBy") {
        return Ok(out);
    }
    let asks = match e.get("consentRequests") {
        None | Some(Jv::Null) => Vec::new(),
        Some(a) => a.iterate()?,
    };
    for ask in asks {
        out.push(obj(vec![
            ("target", member(&ask, "guardianId")?.cloned()),
            ("message", Some(obj(vec![
                ("type", Some(Jv::s("child_link_consent_request"))),
                ("guardian_id", ask.get("guardianId").cloned()),
                ("child_id", g("childId")),
                ("parent_id", g("parentId")),
                ("child_timestamp", g("timestamp")),
                ("child_public_key_jwk", g("publicKeyJwk")),
                ("signature", ask.get("signature").cloned()),
            ]))),
            ("about", Who::of(e, "parentName", "parentAlId").map(|w| w.to_jv("displayName", "alId"))),
        ]));
    }
    Ok(out)
}

/// TS `isAnswerForThisRequest`.
fn answers_this(e: &Jv, guardian: &str, child_ts: Option<&str>) -> Result<bool, CoreError> {
    let asks = match e.get("consentRequests") {
        None | Some(Jv::Null) => Vec::new(),
        Some(a) => a.iterate()?,
    };
    let mut asked = false;
    for r in &asks {
        if member(r, "guardianId")?.is_some_and(|g| g.is_str(guardian)) {
            asked = true;
            break;
        }
    }
    if !asked {
        return Ok(false);
    }
    Ok(child_ts.is_none_or(|ts| e.get("timestamp").is_some_and(|t| t.is_str(ts))))
}

fn find_parent(items: &[Jv], parent: &str) -> Result<Option<usize>, CoreError> {
    for (n, e) in items.iter().enumerate() {
        if is_parent(e, parent)? {
            return Ok(Some(n));
        }
    }
    Ok(None)
}

/// `{saved, stored, text}` of a pending write (`writeLocalList`: stored only).
fn save_pending(cx: &Context, items: &[Jv]) -> Value {
    save(cx, &keys::AREGOLAND_CHILD_LINK_PENDING, items)
}

/// `new Date(ms).toISOString()` for a positive time; `None` where JavaScript throws.
fn iso_string(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms > 8.64e15 {
        return None;
    }
    let text = iso(ms.trunc() as i64);
    let (year, rest) = text.split_at(text.find('-').unwrap_or(0));
    Some(if year.len() > 4 { format!("+{year:0>6}{rest}") } else { text })
}

/// The parse of the web's `Date.parse` (a text) or a number as it is — else NaN.
fn stamp_ms(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).unwrap_or(f64::NAN),
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

/// The last real change of a request — its signing, a consent, a decline, the anchor's release.
fn changed_at(e: &Jv) -> f64 {
    let consent_ts = e.get("consent").and_then(|c| c.get("timestamp"));
    [stamp_ms(e.get("timestamp")), stamp_ms(consent_ts), stamp_ms(e.get("declinedAt")), stamp_ms(e.get("anchorReleasedAt"))]
        .into_iter()
        .filter(|n| n.is_finite())
        .fold(0.0, f64::max)
}

/// A request in the travelling shape: something with a string guardian and moment.
fn travels(e: &Jv) -> bool {
    e.truthy() && e.get("parentId").is_some_and(|p| p.as_str().is_some()) && e.get("timestamp").is_some_and(|t| t.as_str().is_some())
}

fn travelling(cx: &Context) -> Vec<Jv> {
    raw_list(cx, &keys::AREGOLAND_CHILD_LINK_PENDING).into_iter().filter(travels).collect()
}

/// `${parentId}/${timestamp}` of a travelling request.
fn pot_id(e: &Jv) -> String {
    let t = |k: &str| e.get(k).and_then(Jv::as_str).map(lossy).unwrap_or_default();
    format!("{}/{}", t("parentId"), t("timestamp"))
}

fn parse_text(what: &str, text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format(format!("child link pending: `{what}` is no JSON text")))
}

/// The mirror's diff: changed requests (by their text), the ids gone, the texts to remember.
fn mirror_plan(cx: &Context, mirrored: &Jv) -> Jv {
    let mut next = match mirrored {
        Jv::Obj(o) => o.clone(),
        _ => Jv::obj(),
    };
    // `new Map(...)`: the last of one id wins, at the place of the first.
    let mut now: Vec<(String, Jv)> = Vec::new();
    for e in travelling(cx) {
        let id = pot_id(&e);
        match now.iter_mut().find(|(i, _)| *i == id) {
            Some(slot) => slot.1 = e,
            None => now.push((id, e)),
        }
    }
    let mut upserts = Vec::new();
    for (id, e) in &now {
        let text = e.text();
        if next.get(id).is_some_and(|t| t.is_str(&text)) {
            continue;
        }
        next.set(id, Jv::s(&text));
        upserts.push(e.clone());
    }
    let gone: Vec<String> = next.keys().filter(|k| !now.iter().any(|(i, _)| i == k)).map(str::to_string).collect();
    for id in &gone {
        next.remove(id);
    }
    obj(vec![("upserts", Some(Jv::Arr(upserts))), ("removes", Some(Jv::Arr(gone.iter().map(|g| Jv::s(g)).collect()))), ("mirrored", Some(Jv::Obj(next)))])
}

/// Does a sister's copy win: a request at all, and not older or knowing less than mine.
fn adopts(cx: &Context, entry: &Jv) -> bool {
    let nonempty = |k: &str| entry.get(k).and_then(Jv::as_str).is_some_and(|s| !s.is_empty());
    if !entry.truthy() || !nonempty("parentId") || !nonempty("timestamp") {
        return false;
    }
    let parent = entry.get("parentId").cloned().unwrap_or(Jv::Null);
    let local = travelling(cx).into_iter().find(|e| e.get("parentId").is_some_and(|p| p.strict_eq(&parent)));
    if let Some(local) = local {
        let (mine, theirs) = (local.get("timestamp").cloned().unwrap_or(Jv::Null), entry.get("timestamp").cloned().unwrap_or(Jv::Null));
        if stamp_ms(Some(&mine)) > stamp_ms(Some(&theirs)) {
            return false; // a newer request stands
        }
        if mine.strict_eq(&theirs) && changed_at(&local) >= changed_at(entry) {
            return false; // knows as much or more
        }
    }
    true
}

/// The body of `POST /child-link`: the child's request, the guardian's yes, the existing guardian's consent.
fn confirm_body(req: &Jv, me: &str, key: Option<Jv>, signature: &str, timestamp: &str) -> Jv {
    let g = |k: &str| req.get(k).cloned();
    let mut members = vec![
        ("child_id", g("childId")),
        ("parent_id", Some(Jv::s(me))),
        ("child_public_key_jwk", g("childPublicKeyJwk")),
        ("signature", g("signature")),
        ("timestamp", g("timestamp")),
        ("link_ticket", g("ticket")),
        ("guardian_signature", Some(Jv::s(signature))),
        ("guardian_timestamp", Some(Jv::s(timestamp))),
        ("guardian_public_key_jwk", key),
    ];
    if let Some(c) = req.get("consent").filter(|c| c.truthy()) {
        members.push(("existing_guardian_id", c.get("guardianId").cloned()));
        members.push(("existing_guardian_public_key_jwk", c.get("publicKeyJwk").cloned()));
        members.push(("existing_guardian_signature", c.get("signature").cloned()));
        members.push(("existing_guardian_timestamp", c.get("timestamp").cloned()));
    }
    obj(members)
}

const DROPS: [&str; 5] = ["link_request_spent", "timestamp_expired", "child_is_adult", "link_ticket_required", "account_deleted"];

pub fn query(_mem: &Pending, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Pending => json!(Jv::Arr(raw_list(cx, &keys::AREGOLAND_CHILD_LINK_PENDING)).text()),
        Query::Expired { entry, ttl } => {
            let e = Jv::parse(&entry).ok_or_else(|| CoreError::Format("child link pending: `entry` is no JSON text".into()))?;
            json!(link_expired(cx, &e, ttl)?)
        }
        Query::Frames { ttl } => {
            let mut out = Vec::new();
            for e in open_entries(cx, ttl)? {
                out.extend(frames_of(&e)?);
            }
            json!(Jv::Arr(out).text())
        }
        Query::DueAnchors { ttl } => json!(due_anchors(cx, ttl)?),
        Query::LinkData { child, parent, timestamp, ticket } => json!(Jv::Str(signed_units(u16s(&child), u16s(&parent), u16s(&timestamp), u16s(&ticket))).text()),
        Query::ConfirmData { guardian, child, timestamp, guardian_ts } => json!(format!("{guardian}child_link_confirm{child}{timestamp}{guardian_ts}")),
        Query::DeclineData { guardian, child, timestamp } => json!(format!("{guardian}child_link_declined{child}{timestamp}")),
        Query::DropsRequest { code } => json!(DROPS.contains(&code.as_str())),
        Query::VerifyDecline { message, me, ttl } => {
            let (parent, child, signature, ts) = (text(&message, "parent_id"), text(&message, "child_id"), text(&message, "signature"), text(&message, "timestamp"));
            let jwk = message.get("guardian_public_key_jwk").cloned().unwrap_or(Value::Null);
            if parent.is_empty() || signature.is_empty() || ts.is_empty() || !jwk.is_object() || child != me || expired_text(cx, &ts, ttl) {
                return Ok(Value::Null);
            }
            if !certified_and_signed(&parent, &jwk, &signature, &format!("{parent}child_link_declined{child}{ts}")) {
                return Ok(Value::Null);
            }
            json!(parent)
        }
        Query::Travelling => json!(Jv::Arr(travelling(cx)).text()),
        Query::PotId { entry } => {
            let e = parse_text("entry", &entry)?;
            json!(if travels(&e) { pot_id(&e) } else { String::new() })
        }
        Query::UpdatedAt { entry } => {
            let at = changed_at(&parse_text("entry", &entry)?);
            if at > 0.0 {
                json!(iso_string(at).ok_or_else(|| CoreError::Format("child link pending: invalid time value".into()))?)
            } else {
                json!("")
            }
        }
        Query::MirrorPlan { mirrored } => json!(mirror_plan(cx, &parse_text("mirrored", &mirrored)?).text()),
        Query::Adopts { entry } => json!(adopts(cx, &parse_text("entry", &entry)?)),
        Query::ForgetParent { pot_id: id } => travelling(cx).iter().find(|e| pot_id(e) == id).and_then(|e| e.get("parentId")).map_or(Value::Null, Jv::to_value),
        Query::Holds { pot_id: id } => json!(travelling(cx).iter().any(|e| pot_id(e) == id)),
        Query::AnchorRevokes { guardians } => {
            let out: Vec<Value> = due_anchors(cx, REQUEST_TTL_MS)?.into_iter().map(|id| json!([id.clone(), guardians.contains(&id)])).collect();
            json!(out)
        }
        Query::ConfirmBody { request, me, key, signature, timestamp } => {
            let key = key.map(|k| parse_text("key", &k)).transpose()?;
            json!(confirm_body(&parse_text("request", &request)?, &me, key, &signature, &timestamp).text())
        }
    })
}

pub fn act(mem: &mut Pending, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let pk = &keys::AREGOLAND_CHILD_LINK_PENDING;
    let rk = &keys::AREGOLAND_CHILD_LINK_REQUESTS;
    let answer = match a {
        Action::Save { entry } => {
            let e = Jv::parse(&entry).ok_or_else(|| CoreError::Format("child link pending: `entry` is no JSON text".into()))?;
            let mut items = Vec::new();
            for i in raw_list(cx, pk) {
                // `e.parentId !== entry.parentId`.
                let same = match (member(&i, "parentId")?, e.get("parentId")) {
                    (None, None) => true,
                    (Some(x), Some(y)) => x.strict_eq(y),
                    _ => false,
                };
                if !same {
                    items.push(i);
                }
            }
            items.push(e);
            save_pending(cx, &items)
        }
        Action::ClearAll => {
            if raw_list(cx, pk).is_empty() { Value::Null } else { save_pending(cx, &[]) }
        }
        Action::Clear { parent } => {
            let before = raw_list(cx, pk);
            let mut after = Vec::new();
            for e in &before {
                if !is_parent(e, &parent)? {
                    after.push(e.clone());
                }
            }
            if after.len() != before.len() { save_pending(cx, &after) } else { Value::Null }
        }
        Action::MarkDeclined { parent } => {
            let mut items = raw_list(cx, pk);
            match find_parent(&items, &parent)? {
                Some(n) if !truthy(&items[n], "declinedAt") => {
                    if let Jv::Obj(o) = &mut items[n] {
                        o.set("declinedAt", Jv::Num(cx.clock.now() as f64));
                    }
                    save_pending(cx, &items)
                }
                _ => Value::Null,
            }
        }
        Action::AnchorsReleased { ttl } => {
            let mut items = raw_list(cx, pk);
            let mut due = false;
            let now = cx.clock.now() as f64;
            for e in items.iter_mut() {
                if !member(e, "anchorReleasedAt")?.is_some_and(Jv::truthy) && link_expired(cx, e, ttl)? {
                    due = true;
                    if let Jv::Obj(o) = e {
                        o.set("anchorReleasedAt", Jv::Num(now));
                    }
                }
            }
            if due { save_pending(cx, &items) } else { Value::Null }
        }
        Action::Attach { parent, consent, child_ts } => {
            let consent = Jv::parse(&consent).ok_or_else(|| CoreError::Format("child link pending: `consent` is no JSON text".into()))?;
            let guardian = consent.get("guardianId").map(|g| lossy(g.as_str().unwrap_or(&[]))).unwrap_or_default();
            let mut items = raw_list(cx, pk);
            let Some(n) = find_parent(&items, &parent)? else { return Ok((json!({ "attached": false }), false)) };
            if truthy(&items[n], "consent") || !answers_this(&items[n], &guardian, child_ts.as_deref())? {
                return Ok((json!({ "attached": false }), false));
            }
            if let Jv::Obj(o) = &mut items[n] {
                o.set("consent", consent);
                // `hit.consentDeclinedBy = undefined`: left out of the stored text.
                o.remove("consentDeclinedBy");
            }
            let mut out = save_pending(cx, &items);
            out["attached"] = json!(true);
            out
        }
        Action::ConsentDeclined { parent, guardian, child_ts } => {
            let mut items = raw_list(cx, pk);
            let Some(n) = find_parent(&items, &parent)? else { return Ok((Value::Null, false)) };
            if truthy(&items[n], "consent") || truthy(&items[n], "consentDeclinedBy") || !answers_this(&items[n], &guardian, child_ts.as_deref())? {
                return Ok((Value::Null, false));
            }
            if let Jv::Obj(o) = &mut items[n] {
                o.set("consentDeclinedBy", Jv::s(&guardian));
            }
            save_pending(cx, &items)
        }
        Action::LoadRequests { ttl } => {
            let all = raw_list(cx, rk);
            let mut live = Vec::new();
            for e in &all {
                if !expired(cx, member(e, "timestamp")?, ttl) {
                    live.push(e.clone());
                }
            }
            let saved = if live.len() != all.len() { save(cx, rk, &live) } else { Value::Null };
            json!({ "live": Jv::Arr(live).text(), "saved": saved })
        }
        Action::RemoveRequest { child } => {
            let before = raw_list(cx, rk);
            let mut after = Vec::new();
            for e in &before {
                if !member(e, "childId")?.is_some_and(|c| c.is_str(&child)) {
                    after.push(e.clone());
                }
            }
            if after.len() != before.len() { save(cx, rk, &after) } else { Value::Null }
        }
        Action::AcceptRequest { message: text_in, me, my_child, who, ttl } => {
            let refused = json!({ "accepted": false });
            let msg: Value = serde_json::from_str(&text_in).map_err(|_| CoreError::Format("child link pending: `message` is no JSON text".into()))?;
            let ordered = Jv::parse(&text_in).unwrap_or(Jv::Null);
            let (child, parent, signature, ts, ticket) = (text(&msg, "child_id"), text(&msg, "parent_id"), text(&msg, "signature"), text(&msg, "timestamp"), text(&msg, "link_ticket"));
            let jwk = msg.get("child_public_key_jwk").cloned().unwrap_or(Value::Null);
            if child.is_empty() || parent.is_empty() || signature.is_empty() || ts.is_empty() || ticket.is_empty() || !jwk.is_object() {
                return Ok((refused, false));
            }
            if parent != me || child == me || expired_text(cx, &ts, ttl) {
                return Ok((refused, false));
            }
            if mem.confirmed.contains(&format!("{child}|{ts}")) || my_child {
                return Ok((refused, false));
            }
            let data = lossy(&signed_units(u16s(&child), u16s(&parent), u16s(&ts), u16s(&ticket)));
            if !certified_and_signed(&child, &jwk, &signature, &data) {
                return Ok((refused, false));
            }
            let c = claim(cx, &ticket, &child, ticket_shape(&ticket), ttl)?;
            if c["claimed"] != json!(true) || (c.get("write").is_some() && c["stored"] != json!(true)) {
                return Ok((refused, false));
            }
            // `readConsentFields(msg)` then `verifyChildLinkConsent` — the existing guardian's yes.
            let (g, gs, gt) = (text(&msg, "existing_guardian_id"), text(&msg, "existing_guardian_signature"), text(&msg, "existing_guardian_timestamp"));
            let gk = ordered.get("existing_guardian_public_key_jwk").filter(|k| matches!(k, Jv::Obj(_))).cloned();
            let consent = match gk {
                Some(k) if !g.is_empty() && !gs.is_empty() && !gt.is_empty() => {
                    let c = json!({ "guardianId": g, "publicKeyJwk": k.to_value(), "signature": gs, "timestamp": gt });
                    if verify_consent(cx, &child, &parent, &ts, &c, ttl).is_null() {
                        None
                    } else {
                        Some(obj(vec![("guardianId", Some(Jv::s(&g))), ("publicKeyJwk", Some(k)), ("signature", Some(Jv::s(&gs))), ("timestamp", Some(Jv::s(&gt)))]))
                    }
                }
                _ => None,
            };
            // 7105: a copy without the sealed part (sent before the child knew my
            // key) does not take the name away that another copy brought.
            let list = raw_list(cx, rk);
            let who = who.or_else(|| {
                let had = list.iter().find(|e| e.get("childId").is_some_and(|c| c.is_str(&child)))?;
                Who::of(had, "childName", "childAlId")
            });
            let named = who.is_some();
            let mut entry = obj(vec![
                ("childId", Some(Jv::s(&child))),
                ("parentId", Some(Jv::s(&parent))),
                ("childPublicKeyJwk", ordered.get("child_public_key_jwk").cloned()),
                ("signature", Some(Jv::s(&signature))),
                ("timestamp", Some(Jv::s(&ts))),
                ("ticket", Some(Jv::s(&ticket))),
                ("receivedAt", Some(Jv::Num(cx.clock.now() as f64))),
                ("consent", consent),
            ]);
            if let (Some(w), Jv::Obj(o)) = (&who, &mut entry) {
                w.put(o, "childName", "childAlId");
            }
            let mut next = Vec::new();
            for e in list {
                if !member(&e, "childId")?.is_some_and(|c| c.is_str(&child)) {
                    next.push(e);
                }
            }
            next.push(entry);
            let mut out = save(cx, rk, &next);
            out["accepted"] = json!(true);
            out["named"] = json!(named);
            out["ticket"] = c;
            out
        }
        Action::ParentNamed { parent, who } => {
            let mut items = raw_list(cx, pk);
            match find_parent(&items, &parent)? {
                Some(n) if Who::of(&items[n], "parentName", "parentAlId").as_ref() != Some(&who) => {
                    if let Jv::Obj(o) = &mut items[n] {
                        who.put(o, "parentName", "parentAlId");
                    }
                    save_pending(cx, &items)
                }
                _ => Value::Null,
            }
        }
        Action::Confirmed { child, timestamp } => {
            let k = format!("{child}|{timestamp}");
            if !mem.confirmed.contains(&k) {
                mem.confirmed.push(k);
            }
            Value::Null
        }
    };
    Ok((answer, false))
}
