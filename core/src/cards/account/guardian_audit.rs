//! Card 2, guardian side part 4a (3900d, N2 3642o): the two audit logs and
//! their labels — the web app's `guardian-audit-local.ts`,
//! `child-guardian-audit.ts` and `child-audit-labels.ts` before they ran on
//! the core.
//!
//! * **The guardian's own log** `aregoland_guardian_audit_detail`: what *I*
//!   did as a guardian, insert-only (dedupe by `id`), at most 200, the oldest
//!   first out; entries from the time it was only an attachment to the
//!   server's rows (`auditId`) are lifted on reading to `srv:<auditId>` and
//!   written back, so the same entry has one id on every device.
//! * **The child's log** `aregoland_child_guardian_audit`: what guardians did
//!   at this account, insert-only, no cap and no deadline, the id computed
//!   from the action itself (`guardian|kategorie|aktion|timestamp`), never
//!   overwritten; the child's own action, an action whose package was checked
//!   elsewhere, and the two kinds of notes that travel on their own — a single
//!   note signed with the ACTION's own signature (unlink, the account anchor,
//!   the export) and the rebind of several notes to a replacement device under
//!   one signature over the whole list (all or nothing).
//! * **The labels**: the text key of each kind of entry, `null` for a kind
//!   without one (the check run turns red on it, the screen shows the raw id).
//!
//! The web keeps who is a guardian of this account (`isMyGuardianDevice`,
//! `wasEverVerwalter`), resolving the guardian's key (contacts, learned keys,
//! a self-certifying carried key), the own device id (`loadIdentity`), the
//! sync pots `guardian_audit` / `child_guardian_audit`, the events and the
//! console lines. A note is checked here (`noteCheck`), the web answers who
//! the sender is and resolves his key, and the core checks the signature and
//! stores it (`noteAccept`, which runs the check again).
//!
//! Times are read as `Date.parse` reads the forms the app writes (ISO, a bare
//! date); a legacy form only V8's own parser takes counts as no time here —
//! no writer of these stores feeds one.

use serde_json::{json, Value};

use crate::cards::account::guardian_notes;
use crate::cards::cooking::jsx::v8_sort;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The guardian log's cap (TS `MAX_ENTRIES`).
const MAX_GUARDIAN: usize = 200;

#[derive(Debug, Clone)]
pub enum Query {
    /// A history entry's id `<guardian>|<category>|<action>|<time>` (4456bu).
    EntryId { guardian: String, kategorie: String, aktion: String, timestamp: String },
    /// An action is noted only with an id, a category and an action.
    Admits { guardian: String, kategorie: String, aktion: String },
    /// Who may write a child's history: a guardian of it now, or one it ever had.
    WriterMay { current: bool, former: bool },
    /// The pot id (`String(id ?? "")`) and time (`zeitstempel ?? ""`) of an entry.
    PotId { entry: Value },
    PotAt { entry: Value },
    /// TS `loadChildGuardianAudit`, as JSON text.
    ChildLog,
    /// TS `loadChildGuardianAuditNewestFirst`, as JSON text.
    ChildNewestFirst,
    /// TS `noteSignedData` — the signed string, `null` for a kind that never travels as a note.
    NoteData { child: String, aktion: String, timestamp: String },
    /// The checks of `acceptGuardianAuditNote` before the sender and his key:
    /// `{refused}` or `{guardianId, fallback}` (the carried key as JSON text, or null).
    NoteCheck { me: String, payload: String },
    /// The same for `acceptGuardianAuditRebind`.
    RebindCheck { me: String, payload: String },
    /// TS `auditEntryLabelKey`.
    LabelKey { kategorie: String, aktion: String },
    /// TS `isValidEntry` of the child log (the sync pot's `accept`; `entry` as JSON text).
    ChildValid { entry: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `loadGuardianAuditEntries` (lifts and writes back): `{entries}` as JSON text.
    GuardianLoad,
    /// TS `insertLocal` of the guardian log (`entry` as JSON text): `{inserted}`.
    GuardianInsert { entry: String },
    /// TS `recordOwnAuditEntry`: `{inserted, entry}`.
    RecordOwn { me: String, kategorie: String, aktion: String },
    /// TS `recordVerifiedGuardianAction`: `{inserted, entry}`.
    RecordVerified { guardian: String, kategorie: String, aktion: String, timestamp: String },
    /// 4476hw: an entry of the child log from another own device (`entry` as
    /// JSON text): `{taken, refused}`; an id already here stays as it is,
    /// `refused` = the store did not take it.
    ChildTake { entry: String },
    /// 4476hw: the entry of the child log with this id goes: `true` when one went.
    ChildDrop { id: String },
    /// The rest of `acceptGuardianAuditNote` with the resolved key (JSON text):
    /// `{accepted: true, inserted, entry}` or `{refused}`.
    NoteAccept { me: String, payload: String, jwk: String },
    /// The rest of `acceptGuardianAuditRebind`: `{accepted: true, inserted: [entry]}` or `{refused}`.
    RebindAccept { me: String, payload: String, jwk: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian audit question")?;
        Ok(match q.as_str() {
            "childLog" => Query::ChildLog,
            "childNewestFirst" => Query::ChildNewestFirst,
            "noteData" => Query::NoteData { child: m.string("child")?, aktion: m.string("aktion")?, timestamp: m.string("timestamp")? },
            "noteCheck" => Query::NoteCheck { me: m.string("me")?, payload: m.string("payload")? },
            "rebindCheck" => Query::RebindCheck { me: m.string("me")?, payload: m.string("payload")? },
            "labelKey" => Query::LabelKey { kategorie: m.string("kategorie")?, aktion: m.string("aktion")? },
            "entryId" => Query::EntryId { guardian: m.string("guardian")?, kategorie: m.string("kategorie")?, aktion: m.string("aktion")?, timestamp: m.string("timestamp")? },
            "admits" => Query::Admits { guardian: m.string("guardian")?, kategorie: m.string("kategorie")?, aktion: m.string("aktion")? },
            "writerMay" => Query::WriterMay { current: m.bool("current")?, former: m.bool("former")? },
            "potId" => Query::PotId { entry: m.required("entry")? },
            "potAt" => Query::PotAt { entry: m.required("entry")? },
            "childValid" => Query::ChildValid { entry: m.string("entry")? },
            other => return Err(format!("guardian audit question: unknown variant `{other}`")),
        })
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian audit action")?;
        Ok(match op.as_str() {
            "guardianLoad" => Action::GuardianLoad,
            "guardianInsert" => Action::GuardianInsert { entry: m.string("entry")? },
            "recordOwn" => Action::RecordOwn { me: m.string("me")?, kategorie: m.string("kategorie")?, aktion: m.string("aktion")? },
            "recordVerified" => Action::RecordVerified { guardian: m.string("guardian")?, kategorie: m.string("kategorie")?, aktion: m.string("aktion")?, timestamp: m.string("timestamp")? },
            "childTake" => Action::ChildTake { entry: m.string("entry")? },
            "childDrop" => Action::ChildDrop { id: m.string("id")? },
            "noteAccept" => Action::NoteAccept { me: m.string("me")?, payload: m.string("payload")?, jwk: m.string("jwk")? },
            "rebindAccept" => Action::RebindAccept { me: m.string("me")?, payload: m.string("payload")?, jwk: m.string("jwk")? },
            other => return Err(format!("guardian audit action: unknown variant `{other}`")),
        })
    }
}

// ── the store ───────────────────────────────────────────────────────────────

/// `readLocal(key)` parsed — `None` for nothing, an empty text or no JSON.
fn read(cx: &Context, key: &LocalKey) -> Result<Option<Jv>, ()> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Ok(None);
    }
    Jv::parse(&raw).map(Some).ok_or(())
}

fn write(cx: &Context, key: &LocalKey, list: &[Jv]) {
    let _ = cx.store.put(key, Jv::Arr(list.to_vec()).text().as_bytes());
}

fn is_text(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

fn nonempty(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

fn text_or_empty(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Str(s)) => Jv::Str(s.clone()),
        _ => Jv::s(""),
    }
}

/// `new Date(v).getTime()` of a stored value: the app's ISO forms, a number
/// as a time value, `null` as 0, a boolean as 0 or 1; `None` is NaN.
fn date_ms(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Str(s)) => crate::js::parse_iso(&lossy(s)).map(|ms| ms as f64),
        Some(Jv::Num(n)) if n.is_finite() && n.abs() <= 8.64e15 => Some(n.trunc() + 0.0),
        Some(Jv::Null) => Some(0.0),
        Some(Jv::Bool(b)) => Some(*b as u8 as f64),
        _ => None,
    }
}

fn valid_time(s: &str) -> bool {
    crate::js::parse_iso(s).is_some()
}

// ── the guardian's log ──────────────────────────────────────────────────────

/// TS `isValidEntry` of `guardian-audit-local.ts`.
fn guardian_valid(e: &Jv) -> bool {
    matches!(e, Jv::Obj(_))
        && nonempty(e.get("id"))
        && ["childId", "guardianId", "kategorie", "aktion", "detail", "zeitstempel"].iter().all(|k| is_text(e.get(k)))
}

/// TS `liftLegacy`.
fn lift(raw: &Jv) -> Option<Jv> {
    let Some(Jv::Num(n)) = raw.get("auditId") else { return None };
    let mut o = Jv::obj();
    o.set("id", Jv::s(&format!("srv:{}", crate::js::js_num(*n))));
    for k in ["childId", "guardianId", "kategorie", "aktion", "detail", "zeitstempel"] {
        o.set(k, text_or_empty(raw.get(k)));
    }
    Some(Jv::Obj(o))
}

/// TS `loadGuardianAuditEntries`: the log in today's form, written back when
/// something was lifted.
fn guardian_load(cx: &Context) -> Vec<Jv> {
    let raw = match read(cx, &keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL) {
        Err(()) => return Vec::new(),
        Ok(Some(Jv::Arr(a))) => a,
        Ok(_) => Vec::new(),
    };
    let mut lifted = false;
    let mut list = Vec::new();
    for item in &raw {
        if guardian_valid(item) {
            list.push(item.clone());
        } else if let Some(l) = lift(item) {
            list.push(l);
            lifted = true;
        }
    }
    if lifted {
        write(cx, &keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL, &list);
    }
    list
}

/// TS `insertLocal` of the guardian log.
fn guardian_insert(cx: &Context, entry: &Jv) -> bool {
    if !guardian_valid(entry) {
        return false;
    }
    let mut list = guardian_load(cx);
    let id = entry.get("id");
    if list.iter().any(|e| strict(e.get("id"), id)) {
        return false;
    }
    list.push(entry.clone());
    if list.len() > MAX_GUARDIAN {
        list.drain(..list.len() - MAX_GUARDIAN);
    }
    write(cx, &keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL, &list);
    true
}

fn strict(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => x.strict_eq(y),
        (None, None) => true,
        _ => false,
    }
}

// ── the child's log ─────────────────────────────────────────────────────────

/// TS `loadChildGuardianAudit`: the stored list as it lies.
fn child_load(cx: &Context) -> Vec<Jv> {
    match read(cx, &keys::AREGOLAND_CHILD_GUARDIAN_AUDIT) {
        Ok(Some(Jv::Arr(a))) => a,
        _ => Vec::new(),
    }
}

/// TS `isValidEntry` of `child-guardian-audit.ts`.
fn child_valid(e: &Jv) -> bool {
    matches!(e, Jv::Obj(_))
        && nonempty(e.get("id"))
        && is_text(e.get("guardianId"))
        && nonempty(e.get("kategorie"))
        && nonempty(e.get("aktion"))
        && matches!(e.get("zeitstempel"), Some(Jv::Str(s)) if valid_time(&lossy(s)))
}

/// TS `insertLocal` of the child log: only the five fields are kept, an id
/// already there is never overwritten. A `null` in the stored list throws
/// (`e.id` of null) — as before.
fn child_insert(cx: &Context, entry: &Jv) -> Result<bool, CoreError> {
    if !child_valid(entry) {
        return Ok(false);
    }
    let mut list = child_load(cx);
    let id = entry.get("id");
    for e in &list {
        if matches!(e, Jv::Null) {
            return Err(crate::jsv::jv::type_error("Cannot read properties of null (reading 'id')"));
        }
        if strict(e.get("id"), id) {
            return Ok(false);
        }
    }
    let mut o = Jv::obj();
    for k in ["id", "guardianId", "kategorie", "aktion", "zeitstempel"] {
        o.set(k, entry.get(k).cloned().unwrap_or(Jv::Null));
    }
    list.push(Jv::Obj(o));
    write(cx, &keys::AREGOLAND_CHILD_GUARDIAN_AUDIT, &list);
    Ok(true)
}

/// TS `childAuditEntryId`.
fn entry_id(guardian: &str, kategorie: &str, aktion: &str, timestamp: &str) -> String {
    format!("{guardian}|{kategorie}|{aktion}|{timestamp}")
}

fn entry(guardian: &str, kategorie: &str, aktion: &str, zeitstempel: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("id", Jv::s(&entry_id(guardian, kategorie, aktion, zeitstempel)));
    o.set("guardianId", Jv::s(guardian));
    o.set("kategorie", Jv::s(kategorie));
    o.set("aktion", Jv::s(aktion));
    o.set("zeitstempel", Jv::s(zeitstempel));
    Jv::Obj(o)
}

fn inserted(cx: &Context, e: Jv) -> Result<Value, CoreError> {
    let done = child_insert(cx, &e)?;
    Ok(json!({ "inserted": done, "entry": e.text() }))
}

/// TS `loadChildGuardianAuditNewestFirst`: V8's sort with `new Date(b) - new
/// Date(a)` (NaN is „equal"); a `null` entry throws once compared.
fn newest_first(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    let mut list = child_load(cx);
    if list.len() > 1 && list.iter().any(|e| matches!(e, Jv::Null)) {
        return Err(crate::jsv::jv::type_error("Cannot read properties of null (reading 'zeitstempel')"));
    }
    let t = |e: &Jv| date_ms(e.get("zeitstempel")).unwrap_or(f64::NAN);
    v8_sort(&mut list, &mut |a, b| t(b) - t(a) < 0.0);
    Ok(list)
}

// ── the notes ───────────────────────────────────────────────────────────────

fn signed(cx: &Context, kind: &str, args: &[&str]) -> Result<String, CoreError> {
    let q = guardian_notes::Query::Signed { kind: kind.into(), args: args.iter().map(|s| s.to_string()).collect() };
    Ok(guardian_notes::query(cx, q)?.as_str().unwrap_or_default().to_string())
}

/// TS `noteSignedData`.
fn note_data(cx: &Context, child: &str, aktion: &str, timestamp: &str) -> Result<Option<String>, CoreError> {
    let kind = match aktion {
        "removed_by_guardian" => "childUnlink",
        "account_anchor_read" | "account_anchor_created" => "childAccountAnchor",
        "art20_export" => "childExport",
        _ => return Ok(None),
    };
    signed(cx, kind, &[child, timestamp]).map(Some)
}

/// `typeof payload[k] === "string" ? payload[k] : ""`.
fn field(p: &Jv, k: &str) -> String {
    match p.get(k) {
        Some(Jv::Str(s)) => lossy(s),
        _ => String::new(),
    }
}

fn is_me(p: &Jv, me: &str) -> bool {
    matches!(p.get("child_id"), Some(Jv::Str(s)) if *s == u16s(me))
}

/// The carried key: an object (or array) member, else none.
fn fallback(p: &Jv) -> Value {
    match p.get("guardian_public_key_jwk") {
        Some(j @ (Jv::Obj(_) | Jv::Arr(_))) => json!(j.text()),
        _ => Value::Null,
    }
}

fn payload(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("guardian audit: `payload` is no JSON text".into()))
}

/// The checks of a single note before the sender: `Err(reason)` or the signed string.
fn note_check(cx: &Context, me: &str, p: &Jv) -> Result<Result<String, &'static str>, CoreError> {
    if !is_me(p, me) {
        return Ok(Err("other-child"));
    }
    let (guardian, kategorie, aktion, timestamp, signature) = (field(p, "guardian_id"), field(p, "kategorie"), field(p, "aktion"), field(p, "timestamp"), field(p, "signature"));
    if guardian.is_empty() || kategorie.is_empty() || aktion.is_empty() || timestamp.is_empty() || signature.is_empty() {
        return Ok(Err("incomplete"));
    }
    if !valid_time(&timestamp) {
        return Ok(Err("bad-time"));
    }
    Ok(note_data(cx, me, &aktion, &timestamp)?.ok_or("unknown-action"))
}

fn verify(jwk: &str, signature: &str, data: &str) -> bool {
    let Ok(v) = serde_json::from_str::<Value>(jwk) else { return false };
    crate::formats::account::public_from_jwk(&v).is_some_and(|k| crate::formats::account::verify_any_identity_signature(&k, signature, data))
}

/// A rebind's entries in their order, or the reason the whole list goes.
fn rebind_entries(cx: &Context, me: &str, p: &Jv) -> Result<Result<Vec<(String, String, String)>, &'static str>, CoreError> {
    if !is_me(p, me) {
        return Ok(Err("other-child"));
    }
    let raw = match p.get("entries") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    if field(p, "guardian_id").is_empty() || field(p, "signature").is_empty() || raw.is_empty() {
        return Ok(Err("incomplete"));
    }
    let mut out = Vec::new();
    for e in &raw {
        if !matches!(e, Jv::Obj(_) | Jv::Arr(_)) {
            return Ok(Err("not-an-object"));
        }
        let (k, a, t) = (field(e, "kategorie"), field(e, "aktion"), field(e, "timestamp"));
        if k.is_empty() || a.is_empty() || !valid_time(&t) {
            return Ok(Err("unreadable"));
        }
        if note_data(cx, me, &a, &t)?.is_none() {
            return Ok(Err("unknown-action"));
        }
        out.push((k, a, t));
    }
    Ok(Ok(out))
}

// ── the labels ──────────────────────────────────────────────────────────────

/// TS `auditEntryLabelKey`.
fn label_key(kategorie: &str, aktion: &str) -> Option<&'static str> {
    Some(match kategorie {
        // 4616c: what the child reported back on a revoke.
        "contact_approval" => match aktion {
            "revoke_removed" => "settings.childAuditKindContactRemoved",
            "revoke_self" => "settings.childAuditKindContactNotRemoved",
            _ => "settings.childAuditKindContact",
        },
        "calendar_sub_approval" => {
            if aktion == "revoke_calendar_sub" {
                "settings.childAuditKindCalendarSubRevoked"
            } else {
                "settings.childAuditKindCalendarSub"
            }
        }
        "space_join_approval" => "settings.childAuditKindSpaceJoin",
        "group_join_approval" => "settings.childAuditKindGroupJoin",
        "group_create_approval" => "settings.childAuditKindGroupCreate",
        "calendar_invite_approval" => "settings.childAuditKindCalendarInvite",
        "language" => "settings.childAuditKindLanguage",
        "start_screen" => "settings.childAuditKindStartScreen",
        "notifications" => "settings.childAuditKindNotifications",
        "quiet_hours" => "settings.childAuditKindQuietHours",
        "visible_spaces" => "settings.childAuditKindVisibleSpaces",
        "fsk" => "settings.childAuditKindFsk",
        "room_likes" => "settings.childAuditKindRoomLikes",
        "call_votes" => "settings.childAuditKindCallVotes",
        "world" => "settings.childAuditKindWorld",
        "calls" => "settings.childAuditKindCalls",
        "allow_links" => "settings.childAuditKindAllowLinks",
        "space_search" => "settings.childAuditKindSpaceSearch",
        "strangers" => "settings.childAuditKindStrangers",
        "rewards" => "settings.childAuditKindRewards",
        "konto" => match aktion {
            "account_anchor_created" => "settings.childAuditKindAnchorCreated",
            "account_anchor_read" => "settings.childAuditKindAnchorRead",
            _ => return None,
        },
        "guardian_link" => match aktion {
            "removed_by_child" => "settings.childAuditKindGuardianRemoved",
            "removed_by_guardian" => "settings.childAuditKindGuardianLeft",
            _ => return None,
        },
        "export" => "settings.childAuditKindExport",
        "visibility" => "settings.childAuditKindVisibility",
        "guardian_access" => {
            if aktion == "deactivated" {
                "settings.childAuditKindGuardianAccessOff"
            } else {
                "settings.childAuditKindGuardianAccessOn"
            }
        }
        _ => return None,
    })
}

// ── the face ────────────────────────────────────────────────────────────────

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::ChildLog => json!(Jv::Arr(child_load(cx)).text()),
        Query::ChildNewestFirst => json!(Jv::Arr(newest_first(cx)?).text()),
        Query::NoteData { child, aktion, timestamp } => json!(note_data(cx, &child, &aktion, &timestamp)?),
        Query::NoteCheck { me, payload: text } => {
            let p = payload(&text)?;
            match note_check(cx, &me, &p)? {
                Err(reason) => json!({ "refused": reason }),
                Ok(_) => json!({ "guardianId": field(&p, "guardian_id"), "fallback": fallback(&p) }),
            }
        }
        Query::RebindCheck { me, payload: text } => {
            let p = payload(&text)?;
            match rebind_entries(cx, &me, &p)? {
                Err(reason) => json!({ "refused": reason }),
                Ok(_) => json!({ "guardianId": field(&p, "guardian_id"), "fallback": fallback(&p) }),
            }
        }
        Query::LabelKey { kategorie, aktion } => json!(label_key(&kategorie, &aktion)),
        Query::EntryId { guardian, kategorie, aktion, timestamp } => json!(format!("{guardian}|{kategorie}|{aktion}|{timestamp}")),
        Query::Admits { guardian, kategorie, aktion } => json!(!guardian.is_empty() && !kategorie.is_empty() && !aktion.is_empty()),
        Query::WriterMay { current, former } => json!(current || former),
        Query::PotId { entry } => json!(match entry.get("id") {
            None | Some(Value::Null) => String::new(),
            Some(v) => crate::js::js_string(v),
        }),
        Query::PotAt { entry } => match entry.get("zeitstempel") {
            None | Some(Value::Null) => json!(""),
            Some(v) => v.clone(),
        },
        Query::ChildValid { entry } => json!(Jv::parse(&entry).is_some_and(|e| child_valid(&e))),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::GuardianLoad => json!({ "entries": Jv::Arr(guardian_load(cx)).text() }),
        Action::GuardianInsert { entry } => json!({ "inserted": Jv::parse(&entry).is_some_and(|e| guardian_insert(cx, &e)) }),
        Action::RecordOwn { me, kategorie, aktion } => {
            if me.is_empty() {
                json!({ "inserted": false })
            } else {
                let now = crate::transport::delivery::json::iso(cx.clock.now());
                inserted(cx, entry(&me, &kategorie, &aktion, &now))?
            }
        }
        Action::RecordVerified { guardian, kategorie, aktion, timestamp } => {
            if guardian.is_empty() || kategorie.is_empty() || aktion.is_empty() {
                json!({ "inserted": false })
            } else {
                let at = if valid_time(&timestamp) { timestamp } else { crate::transport::delivery::json::iso(cx.clock.now()) };
                inserted(cx, entry(&guardian, &kategorie, &aktion, &at))?
            }
        }
        Action::ChildTake { entry } => {
            let e = payload(&entry)?;
            let taken = child_insert(cx, &e)?;
            let lies = taken && child_load(cx).iter().any(|x| strict(x.get("id"), e.get("id")));
            json!({ "taken": lies, "refused": taken && !lies })
        }
        Action::ChildDrop { id } => {
            let list = child_load(cx);
            let is = |e: &Jv| matches!(e.get("id"), Some(Jv::Str(s)) if *s == u16s(&id));
            let left: Vec<Jv> = list.iter().filter(|e| !is(e)).cloned().collect();
            let went = left.len() != list.len();
            if went {
                write(cx, &keys::AREGOLAND_CHILD_GUARDIAN_AUDIT, &left);
            }
            json!(went && !child_load(cx).iter().any(is))
        }
        Action::NoteAccept { me, payload: text, jwk } => {
            let p = payload(&text)?;
            match note_check(cx, &me, &p)? {
                Err(reason) => json!({ "refused": reason }),
                Ok(data) if !verify(&jwk, &field(&p, "signature"), &data) => json!({ "refused": "bad-signature" }),
                Ok(_) => {
                    let e = entry(&field(&p, "guardian_id"), &field(&p, "kategorie"), &field(&p, "aktion"), &field(&p, "timestamp"));
                    let mut out = inserted(cx, e)?;
                    out["accepted"] = json!(true);
                    out
                }
            }
        }
        Action::RebindAccept { me, payload: text, jwk } => {
            let p = payload(&text)?;
            match rebind_entries(cx, &me, &p)? {
                Err(reason) => json!({ "refused": reason }),
                Ok(list) => {
                    let guardian = field(&p, "guardian_id");
                    let q = guardian_notes::Query::RebindList { entries: list.clone() };
                    let liste = guardian_notes::query(cx, q)?.as_str().unwrap_or_default().to_string();
                    let data = signed(cx, "guardianAuditRebind", &[&me, &guardian, &liste])?;
                    if !verify(&jwk, &field(&p, "signature"), &data) {
                        json!({ "refused": "bad-signature" })
                    } else {
                        let mut done = Vec::new();
                        for (k, a, t) in &list {
                            let e = entry(&guardian, k, a, t);
                            if child_insert(cx, &e)? {
                                done.push(json!(e.text()));
                            }
                        }
                        json!({ "accepted": true, "inserted": done })
                    }
                }
            }
        }
    };
    Ok((answer, false))
}
