//! The guardian side's notes and strings (card 2.5.8; 3642o guardian side
//! part 2d, 3900t), moved into the core from
//! `src/app/lib/guardian-grant-signing.ts` (the rest of the signed strings:
//! the approvals of a contact, a house, a group, an appointment and a group
//! creation, the unlink, the co-guardian removal, the account anchor, the
//! export, the audit rebind with its sorted list), `guardian-witness.ts`
//! (which guardians the server names are witnessed here), `guardian-drop-note.ts`
//! (`aregoland_guardian_drop_note`: the claimed guardians this device could not
//! witness), `guardian-drop.ts` (whether the dropped-guardian notice shows),
//! `guardian-bitten.ts` (`aregoland_child_guardian_bitten`: the child's own
//! requests to its guardians — added, reached, withdrawn, dropped),
//! `guardian-bitte-state.ts` (each open request's sign, against the relay
//! store) and `guardian-bridge-diag.ts` (the diagnosis kinds and lines).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! child's family screen, the relay and the inbox ask from the start.
//!
//! What stays on the web: the inputs that live in other stores (who is
//! witnessed, which guardian is anchored, which request is answered), the
//! AL-ID's Unicode normalisation (`normalizeAlId`: the web hands the core its
//! answer for every raw AL-ID in the store), the shelf question, the events,
//! the diagnosis probe itself.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::{Context, CoreError};

use super::guardian_relay;

/// The longest id the guardian queue takes (`MAX_ID_LEN` of `parent-inbox.ts`).
const BITTE_ID_MAX: usize = 64;

#[derive(Debug, Clone)]
pub enum Query {
    /// Does an id fit the guardian queue (4456bu)?
    BitteFits { id: String },
    /// What one contact ask comes to (`f`: deviceId, displayName, alId, sent, waits).
    BittePlan { f: Value },
    /// An ask's id.
    BitteId { device: String },
    /// The asks already answered: approved, or a contact already (`contacts`: their ids).
    BitteAnswered { contacts: Vec<String>, norm: HashMap<String, Option<String>> },
    /// A child's key: the contact's when it holds one, else the learned one (both JSON text or absent).
    ChildKey { contact: Option<String>, learned: Option<String> },
    /// The guardian ids this device witnessed for a child (4456bt): itself, its
    /// own devices, the family round's and the consented ones under the child
    /// (`keys[0]`) and its proven aliases.
    Witnessed { f: Value },
    /// The claimed guardians worth asking about: non-empty texts.
    ClaimCandidates { claimed: Vec<Value> },
    /// One of the signed strings: `args[0] + tag + args[1..]`.
    Signed { kind: String, args: Vec<String> },
    /// TS `guardianAuditRebindListe`: `kategorie.aktion@timestamp`, sorted as JavaScript sorts, joined by `|`.
    RebindList { entries: Vec<(String, String, String)> },
    /// TS `splitWitnessedGuardians` with the web's witnessed set.
    Split { known: Vec<String>, server: Value },
    /// TS `loadDroppedGuardians`.
    Dropped,
    /// TS `isGuardianDropShown` (guardian-drop.ts, 4456b): a child account
    /// (`child`, as the web knows it) with no guardian and a note.
    DropShown { child: bool },
    /// TS `repairDroppedGuardians`' choice (4456b): the noted ids that are
    /// anchored now (`anchored` = card 4's anchor ids) — never one the note
    /// does not name.
    Adoptable { anchored: Vec<String> },
    /// The raw AL-IDs in the requests' store, for the web to normalise.
    AlIds,
    /// TS `loadGuardianBitten`, as JSON text.
    Bitten { norm: HashMap<String, Option<String>> },
    /// TS `withdrawnGuardianBitte`.
    Withdrawn { id: String, norm: HashMap<String, Option<String>> },
    /// TS `relayKind`.
    RelayKind { payload: Value },
    /// TS `deliveryKind`.
    DeliveryKind { message: Value },
    /// The diagnosis line of `logGuardianOut` / `In` / `AnswerOut` / `AnswerIn`.
    Line { dir: String, kind: String, result: String, detail: Option<String>, devices: Option<f64> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `noteClaimedGuardians`; `anchored` = those of `claimed` the web found anchored.
    NoteClaimed { claimed: Value, anchored: Vec<String> },
    /// TS `clearDroppedGuardians`.
    ClearDropped,
    /// TS `forgetDroppedGuardian`.
    ForgetDropped { id: String },
    /// TS `addGuardianBitte` (`bitte` as JSON text, in its order).
    Add { bitte: String, norm: HashMap<String, Option<String>> },
    /// TS `noteGuardianBitteReached`.
    Reached { relay_id: String, norm: HashMap<String, Option<String>> },
    /// TS `withdrawGuardianBitte`.
    Withdraw { id: String, norm: HashMap<String, Option<String>> },
    /// TS `dropGuardianBitten`.
    DropBitten { ids: Vec<String>, norm: HashMap<String, Option<String>> },
    /// TS `openGuardianBitten`; `answered` = the device ids the web found answered.
    Open { answered: Vec<String>, norm: HashMap<String, Option<String>> },
}

fn norm(m: &mut Members) -> Result<HashMap<String, Option<String>>, String> {
    let Value::Object(o) = m.required("norm")? else { return Err("guardian notes: `norm` is no object".into()) };
    o.into_iter()
        .map(|(k, v)| match v {
            Value::Null => Ok((k, None)),
            Value::String(s) => Ok((k, Some(s))),
            _ => Err("guardian notes: a normalised AL-ID is no text".to_string()),
        })
        .collect()
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian notes question")?;
        let out = match q.as_str() {
            "signed" => Query::Signed { kind: m.string("kind")?, args: m.strings("args")? },
            "rebindList" => Query::RebindList {
                entries: m
                    .list("entries")?
                    .into_iter()
                    .map(|e| {
                        let mut e = Members::object(e, "guardian notes rebind entry")?;
                        let out = (e.string("kategorie")?, e.string("aktion")?, e.string("timestamp")?);
                        e.done()?;
                        Ok(out)
                    })
                    .collect::<Result<_, String>>()?,
            },
            "bitteFits" => Query::BitteFits { id: m.string("id")? },
            "bittePlan" => Query::BittePlan { f: m.required("f")? },
            "bitteId" => Query::BitteId { device: m.string("device")? },
            "bitteAnswered" => Query::BitteAnswered { contacts: m.strings("contacts")?, norm: norm(&mut m)? },
            "childKey" => Query::ChildKey { contact: m.opt_string("contact")?, learned: m.opt_string("learned")? },
            "witnessed" => Query::Witnessed { f: m.required("f")? },
            "claimCandidates" => Query::ClaimCandidates { claimed: m.list("claimed")? },
            "split" => Query::Split { known: m.strings("known")?, server: m.required("server")? },
            "dropped" => Query::Dropped,
            "dropShown" => Query::DropShown { child: m.bool("child")? },
            "adoptable" => Query::Adoptable { anchored: m.strings("anchored")? },
            "alIds" => Query::AlIds,
            "bitten" => Query::Bitten { norm: norm(&mut m)? },
            "withdrawn" => Query::Withdrawn { id: m.string("id")?, norm: norm(&mut m)? },
            "relayKind" => Query::RelayKind { payload: m.opt_value("payload")?.unwrap_or(Value::Null) },
            "deliveryKind" => Query::DeliveryKind { message: m.opt_value("message")?.unwrap_or(Value::Null) },
            "line" => Query::Line { dir: m.string("dir")?, kind: m.string("kind")?, result: m.string("result")?, detail: m.opt_string("detail")?, devices: m.opt_number("devices")? },
            other => return Err(format!("guardian notes question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian notes action")?;
        let out = match op.as_str() {
            "noteClaimed" => Action::NoteClaimed { claimed: m.required("claimed")?, anchored: m.strings("anchored")? },
            "clearDropped" => Action::ClearDropped,
            "forgetDropped" => Action::ForgetDropped { id: m.string("id")? },
            "add" => Action::Add { bitte: m.string("bitte")?, norm: norm(&mut m)? },
            "reached" => Action::Reached { relay_id: m.string("relayId")?, norm: norm(&mut m)? },
            "withdraw" => Action::Withdraw { id: m.string("id")?, norm: norm(&mut m)? },
            "dropBitten" => Action::DropBitten { ids: m.strings("ids")?, norm: norm(&mut m)? },
            "open" => Action::Open { answered: m.strings("answered")?, norm: norm(&mut m)? },
            other => return Err(format!("guardian notes action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── The signed strings ──────────────────────────────────────────────────────

/// The tag each signed string carries after its child id, and how many parts follow.
fn tag(kind: &str) -> Option<(&'static str, usize)> {
    Some(match kind {
        "contactApproval" => ("approve_contact", 3),
        "spaceJoinApproval" => ("approve_space_join", 5),
        "groupJoinApproval" => ("approve_group_join", 3),
        "calendarInviteApproval" => ("approve_calendar_invite", 3),
        "groupCreateApproval" => ("approve_group_create", 3),
        "childUnlink" => ("child_unlink", 1),
        "childRemoveCoGuardian" => ("child_remove_co_guardian", 2),
        "childAccountAnchor" => ("child_account_anchor", 1),
        "childExport" => ("export", 1),
        "guardianAuditRebind" => ("guardian_audit_rebind", 2),
        _ => return None,
    })
}

/// JavaScript's default `sort`: by UTF-16 code units.
fn js_sort(list: &mut [String]) {
    list.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
}

// ── The dropped-guardian note ───────────────────────────────────────────────

/// `getVerwalter().length > 0`, from the identity part.
fn has_guardian(cx: &Context) -> Result<bool, CoreError> {
    let text = super::identity::query(cx, super::identity::Query::Guardians)?;
    Ok(text.as_str().and_then(Jv::parse).is_some_and(|v| matches!(v, Jv::Arr(a) if !a.is_empty())))
}

fn dropped(cx: &Context) -> Vec<String> {
    let raw = cx.store.get(&keys::AREGOLAND_GUARDIAN_DROP_NOTE).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a.iter().filter_map(|g| match g {
            Jv::Str(s) if !s.is_empty() => Some(lossy(s)),
            _ => None,
        }).collect(),
        _ => Vec::new(),
    }
}

/// TS `save`: `false` when unchanged; `true` when the note was written; `"clear"` when it is
/// to go — the web takes it out of `localStorage` itself, as it always did (no store event).
/// Either way the web then sends its own event.
fn save_dropped(cx: &Context, ids: &[String]) -> Value {
    if dropped(cx) == ids {
        return json!(false);
    }
    if ids.is_empty() {
        return json!("clear");
    }
    let _ = cx.store.put(&keys::AREGOLAND_GUARDIAN_DROP_NOTE, json!(ids).to_string().as_bytes());
    json!(true)
}

// ── The child's own requests ────────────────────────────────────────────────

/// TS `guardianBitteId`.
fn bitte_id(b: &Jv) -> String {
    let device = match b.get("deviceId") {
        Some(Jv::Str(s)) => lossy(s),
        _ => "undefined".into(),
    };
    format!("contact:{device}")
}

fn raw_bitten(cx: &Context) -> Option<Jv> {
    let raw = cx.store.get(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return None;
    }
    Jv::parse(&raw)
}

/// TS `parse`: a request with its relay id, kind `contact` and a device id; the rest dropped.
fn parse_bitte(raw: &Jv, norm: &HashMap<String, Option<String>>) -> Option<Jv> {
    if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let Some(relay @ Jv::Str(_)) = raw.get("relayId") else { return None };
    let mut o = JsObject::new();
    o.set("relayId", relay.clone());
    o.set("askedAt", match raw.get("askedAt") {
        Some(Jv::Num(n)) if n.is_finite() => Jv::Num(*n),
        _ => Jv::Num(0.0),
    });
    if matches!(raw.get("reached"), Some(Jv::Bool(true))) {
        o.set("reached", Jv::Bool(true));
    }
    if matches!(raw.get("withdrawn"), Some(Jv::Bool(true))) {
        o.set("withdrawn", Jv::Bool(true));
    }
    if !raw.get("kind").is_some_and(|k| k.is_str("contact")) {
        return None;
    }
    let Some(device @ Jv::Str(d)) = raw.get("deviceId") else { return None };
    if d.is_empty() {
        return None;
    }
    o.set("kind", Jv::s("contact"));
    o.set("deviceId", device.clone());
    o.set("displayName", match raw.get("displayName") {
        Some(n @ Jv::Str(_)) => n.clone(),
        _ => Jv::s(""),
    });
    if let Some(Jv::Str(a)) = raw.get("alId") {
        if let Some(Some(n)) = norm.get(&lossy(a)) {
            if !n.is_empty() {
                o.set("alId", Jv::s(n));
            }
        }
    }
    Some(Jv::Obj(o))
}

/// TS `loadGuardianBitten`: one per id, the first kept.
fn bitten(cx: &Context, norm: &HashMap<String, Option<String>>) -> Vec<Jv> {
    let Some(Jv::Arr(list)) = raw_bitten(cx) else { return Vec::new() };
    let mut out: Vec<Jv> = Vec::new();
    for item in &list {
        if let Some(b) = parse_bitte(item, norm) {
            if !out.iter().any(|o| bitte_id(o) == bitte_id(&b)) {
                out.push(b);
            }
        }
    }
    out
}

/// TS `save`: `{saved, stored, text}` — the web asks the shelf and sends its event.
fn save_bitten(cx: &Context, list: &[Jv]) -> Value {
    if list.is_empty() {
        let _ = cx.store.remove(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN);
        return json!({ "saved": true, "stored": true, "text": Value::Null });
    }
    let t = Jv::Arr(list.to_vec()).text();
    json!({ "saved": true, "stored": cx.store.put(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN, t.as_bytes()).is_ok(), "text": t })
}

fn flag(b: &Jv, k: &str) -> bool {
    matches!(b.get(k), Some(Jv::Bool(true)))
}

fn with_flag(b: &Jv, k: &str) -> Jv {
    let mut o = b.spread();
    o.set(k, Jv::Bool(true));
    Jv::Obj(o)
}

fn relay_of(b: &Jv) -> String {
    match b.get("relayId") {
        Some(Jv::Str(s)) => lossy(s),
        _ => String::new(),
    }
}

/// TS `guardianBitteSign`.
fn sign(cx: &Context, b: &Jv) -> Result<Value, CoreError> {
    if flag(b, "reached") {
        return Ok(json!("delivered"));
    }
    let relay = relay_of(b);
    if relay.is_empty() {
        return Ok(Value::Null);
    }
    let w = guardian_relay::waiting(cx, &relay)?;
    if w.is_null() {
        return Ok(Value::Null);
    }
    if w["reached"] == json!(true) {
        return Ok(json!("delivered"));
    }
    Ok(json!(if w["unsealed"].as_u64().unwrap_or(0) > 0 { "not-out" } else { "in-delivery" }))
}

/// TS `dropGuardianBitten`: `None` when nothing went.
fn drop_bitten(cx: &Context, ids: &[String], norm: &HashMap<String, Option<String>>) -> Option<Value> {
    if ids.is_empty() {
        return None;
    }
    let list = bitten(cx, norm);
    let next: Vec<Jv> = list.iter().filter(|b| !ids.contains(&bitte_id(b))).cloned().collect();
    (next.len() != list.len()).then(|| save_bitten(cx, &next))
}

// ── The diagnosis ───────────────────────────────────────────────────────────

/// TS `relayKind`: only the shape of a kind's name goes into the shareable log.
fn relay_kind(payload: &Value) -> String {
    let Some(t) = payload.as_object().and_then(|o| o.get("t")).and_then(Value::as_str).filter(|t| !t.is_empty()) else { return "?".into() };
    let mut c = t.chars();
    let ok = c.next().is_some_and(|f| f.is_ascii_lowercase()) && t.len() <= 48 && c.all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || x == '_');
    if ok { t.into() } else { "(ungültige Sorte)".into() }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Signed { kind, args } => {
            let Some((t, rest)) = tag(&kind) else { return Err(CoreError::Format(format!("guardian notes: no signed string `{kind}`"))) };
            if args.len() != rest + 1 {
                return Err(CoreError::Format(format!("guardian notes: `{kind}` takes {} parts", rest + 1)));
            }
            json!(format!("{}{t}{}", args[0], args[1..].concat()))
        }
        Query::RebindList { entries } => {
            let mut list: Vec<String> = entries.iter().map(|(k, a, t)| format!("{k}.{a}@{t}")).collect();
            js_sort(&mut list);
            json!(list.join("|"))
        }
        Query::BitteFits { id } => json!(!id.is_empty() && id.encode_utf16().count() <= BITTE_ID_MAX),
        Query::BittePlan { f } => {
            let device: Vec<u16> = f.get("deviceId").and_then(Value::as_str).unwrap_or("").encode_utf16().collect();
            let sent = f.get("sent").and_then(Value::as_str).unwrap_or("");
            let waits = f.get("waits").and_then(Value::as_bool) == Some(true);
            let name = match f.get("displayName") {
                None | Some(Value::Null) => String::new(),
                Some(v) => crate::js::js_string(v),
            };
            let mut bitte = Jv::obj();
            bitte.set("kind", Jv::s("contact"));
            bitte.set("deviceId", Jv::Str(device.clone()));
            bitte.set("displayName", Jv::s(&name));
            if let Some(al) = f.get("alId").and_then(Value::as_str).filter(|a| !a.is_empty()) {
                bitte.set("alId", Jv::s(al));
            }
            let mut payload = Jv::obj();
            payload.set("t", Jv::s("contact_scan_request"));
            payload.set("from_device_id", Jv::Str(device[..device.len().min(BITTE_ID_MAX)].to_vec()));
            json!({ "record": waits || sent == "silent", "relayless": sent == "silent", "payload": Jv::Obj(payload).text(), "bitte": Jv::Obj(bitte).text() })
        }
        Query::BitteId { device } => json!(format!("contact:{device}")),
        Query::BitteAnswered { contacts, norm } => {
            let approved = super::guardian_lock::approved_texts(cx);
            let ids: Vec<String> = bitten(cx, &norm)
                .iter()
                .filter_map(|b| b.get("deviceId").and_then(Jv::as_str).map(lossy))
                .filter(|d| approved.contains(d) || contacts.contains(d))
                .collect();
            json!(ids)
        }
        Query::ChildKey { contact, learned } => {
            let parse = |t: Option<String>| t.and_then(|t| Jv::parse(&t)).filter(Jv::truthy);
            parse(contact).or_else(|| learned.and_then(|t| Jv::parse(&t))).map_or(Value::Null, |k| json!(k.text()))
        }
        Query::Witnessed { f } => {
            let text = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or("").to_string();
            let list = |v: Option<&Value>| -> Vec<String> { v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
            let child = text(f.get("child"));
            if child.is_empty() {
                return Ok(json!([]));
            }
            let mut ids: Vec<String> = Vec::new();
            let mut add = |g: String| {
                if !ids.contains(&g) {
                    ids.push(g);
                }
            };
            let me = text(f.get("me"));
            if !me.is_empty() {
                add(me);
            }
            for own in list(f.get("own")) {
                add(own);
            }
            for (i, k) in f.get("keys").and_then(Value::as_array).into_iter().flatten().enumerate() {
                let id = text(k.get("id"));
                let proven = k.get("proven").and_then(Value::as_bool) == Some(true);
                if i > 0 && !(!id.is_empty() && id != child && proven) {
                    continue;
                }
                for g in list(k.get("round")).into_iter().chain(list(k.get("consents"))) {
                    add(g);
                }
            }
            ids.retain(|g| !g.is_empty());
            json!(ids)
        }
        Query::ClaimCandidates { claimed } => json!(claimed.iter().filter_map(Value::as_str).filter(|g| !g.is_empty()).collect::<Vec<_>>()),
        Query::Split { known, server } => {
            let (mut witnessed, mut unwitnessed): (Vec<String>, Vec<String>) = (Vec::new(), Vec::new());
            for g in Jv::from_value(&server).iterate()? {
                let Jv::Str(s) = g else { continue };
                if s.is_empty() {
                    continue;
                }
                let g = lossy(&s);
                if witnessed.contains(&g) || unwitnessed.contains(&g) {
                    continue;
                }
                if known.contains(&g) { witnessed.push(g) } else { unwitnessed.push(g) }
            }
            json!({ "witnessed": witnessed, "unwitnessed": unwitnessed })
        }
        Query::Dropped => json!(dropped(cx)),
        Query::DropShown { child } => json!(child && !has_guardian(cx)? && !dropped(cx).is_empty()),
        Query::Adoptable { anchored } => json!(dropped(cx).into_iter().filter(|g| !g.is_empty() && anchored.contains(g)).collect::<Vec<_>>()),
        Query::AlIds => {
            let mut out: Vec<String> = Vec::new();
            if let Some(Jv::Arr(list)) = raw_bitten(cx) {
                for item in &list {
                    if let Some(Jv::Str(a)) = item.get("alId") {
                        let a = lossy(a);
                        if !out.contains(&a) {
                            out.push(a);
                        }
                    }
                }
            }
            json!(out)
        }
        Query::Bitten { norm } => json!(Jv::Arr(bitten(cx, &norm)).text()),
        Query::Withdrawn { id, norm } => json!(bitten(cx, &norm).iter().find(|b| bitte_id(b) == id).is_some_and(|b| flag(b, "withdrawn"))),
        Query::RelayKind { payload } => json!(relay_kind(&payload)),
        Query::DeliveryKind { message } => json!(message.as_object().and_then(|o| o.get("type")).and_then(Value::as_str).filter(|t| !t.is_empty()).unwrap_or("?")),
        Query::Line { dir, kind, result, detail, devices } => {
            let arrow = match dir.as_str() {
                "out" => "child→guardian",
                "in" => "guardian←child",
                "answerOut" => "guardian→child",
                "answerIn" => "child←guardian",
                other => return Err(CoreError::Format(format!("guardian notes: no line `{other}`"))),
            };
            let text = if dir == "answerOut" {
                match devices {
                    Some(n) => format!("{result} · devices={}", crate::js::js_string(&crate::jsv::jv::num_value(n))),
                    None => result,
                }
            } else {
                match detail.filter(|d| !d.is_empty()) {
                    Some(d) => format!("{result} · {d}"),
                    None => result,
                }
            };
            json!({ "title": format!("{arrow} {kind}"), "text": text })
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::NoteClaimed { claimed, anchored } => {
            let mut out: Vec<String> = Vec::new();
            for g in Jv::from_value(&claimed).iterate()? {
                let Jv::Str(s) = g else { continue };
                let g = lossy(&s);
                if !g.is_empty() && !anchored.contains(&g) && !out.contains(&g) {
                    out.push(g);
                }
            }
            save_dropped(cx, &out)
        }
        Action::ClearDropped => save_dropped(cx, &[]),
        Action::ForgetDropped { id } => {
            let ids = dropped(cx);
            if ids.contains(&id) {
                let rest: Vec<String> = ids.into_iter().filter(|g| *g != id).collect();
                save_dropped(cx, &rest)
            } else {
                json!(false)
            }
        }
        Action::Add { bitte, norm } => {
            let Some(b @ Jv::Obj(_)) = Jv::parse(&bitte) else { return Err(CoreError::Format("guardian notes: `bitte` is no object".into())) };
            let id = bitte_id(&b);
            let mut list: Vec<Jv> = bitten(cx, &norm).into_iter().filter(|o| bitte_id(o) != id).collect();
            let mut fresh = b.spread();
            fresh.remove("reached");
            fresh.remove("withdrawn");
            list.push(Jv::Obj(fresh));
            save_bitten(cx, &list)
        }
        Action::Reached { relay_id, norm } => {
            let list = bitten(cx, &norm);
            if !list.iter().any(|b| relay_of(b) == relay_id && !flag(b, "reached")) {
                Value::Null
            } else {
                let next: Vec<Jv> = list.iter().map(|b| if relay_of(b) == relay_id { with_flag(b, "reached") } else { b.clone() }).collect();
                save_bitten(cx, &next)
            }
        }
        Action::Withdraw { id, norm } => {
            let list = bitten(cx, &norm);
            match list.iter().find(|o| bitte_id(o) == id) {
                None => Value::Null,
                Some(b) if flag(b, "withdrawn") => Value::Null,
                Some(_) => {
                    let next: Vec<Jv> = list.iter().map(|o| if bitte_id(o) == id { with_flag(o, "withdrawn") } else { o.clone() }).collect();
                    save_bitten(cx, &next)
                }
            }
        }
        Action::DropBitten { ids, norm } => drop_bitten(cx, &ids, &norm).unwrap_or(Value::Null),
        Action::Open { answered, norm } => {
            let mut settled: Vec<String> = Vec::new();
            let mut open: Vec<Value> = Vec::new();
            for b in bitten(cx, &norm) {
                let device = match b.get("deviceId") {
                    Some(Jv::Str(s)) => lossy(s),
                    _ => String::new(),
                };
                if answered.contains(&device) {
                    settled.push(bitte_id(&b));
                    continue;
                }
                if flag(&b, "withdrawn") {
                    let relay = relay_of(&b);
                    if relay.is_empty() || guardian_relay::waiting(cx, &relay)?.is_null() {
                        settled.push(bitte_id(&b));
                    }
                    continue;
                }
                let s = sign(cx, &b)?;
                open.push(json!({ "bitte": b.text(), "sign": s }));
            }
            json!({ "open": open, "saved": drop_bitten(cx, &settled, &norm) })
        }
    };
    Ok((answer, false))
}
