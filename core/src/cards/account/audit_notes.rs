//! Card 2, guardian side part 4b (3900al, N2 3642o): the guardian's audit
//! notes to the child and their rebind — the web app's
//! `guardian-audit-notify.ts` before it ran on the core.
//!
//! * **A guardian action in both logs** (`notePlan`): the guardian's own entry
//!   and, for the kinds without a package of their own (the signature and the
//!   signed time handed in), one note per device of the child-PERSON — every
//!   device of the child the action names (`loadLinkedChildPersons`), the
//!   named id alone when none is known.
//! * **The rebind** of notes held for a lost device onto a new one: the
//!   pending marks `aregoland_audit_rebind_pending`, the devices already served
//!   `aregoland_audit_rebind_done` (at most 500), and the orphans
//!   `aregoland_audit_rebind_orphans` — the notes of a REMOVED device, rescued
//!   before its outbox is cleared, with what tells their child later (the
//!   AL-ID, the siblings known then, the removed device itself). Which notes a
//!   device lacks (`null` = its child is not known yet — wait, never „none"),
//!   marks derived from the state, orphans dropped once no linked child is left
//!   to take them (never on a cache that reads empty while the server names
//!   children) or once every device of the child is served, and the farewell
//!   when a link is undone: collect first, sign, then clear and send.
//!
//! The web keeps signing (a touch prompt, the locked-phone retry), the
//! outbox's ways out (`sendGuardianDelivery`, `clearGuardianDeliveriesForChild`,
//! `removeGuardianDelivery` — they relay and log), the guardian's own log
//! write (part `guardianAudit`) and the console lines. The core reads the
//! outbox and the child persons itself.

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::cards::account::{guardian_notes, guardian_outbox};
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The done memory's cap (TS `list.slice(-500)`).
const MAX_DONE: usize = 500;
const NOTE: &str = "guardian_audit_note";

#[derive(Debug, Clone)]
pub enum Query {
    /// A note goes out only with a guardian, a child, a category and an action (4456bv).
    NoteAdmits { has: bool, child: String, kategorie: String, aktion: String },
    /// A farewell that cannot be signed without a touch: the child's held
    /// packages that go (`items`: childId, key, type), all but its history notes.
    FarewellDrops { child: String, items: Vec<Value> },
    /// What one rebind step comes to (`next`: the answer of `rebindNext`): wait, done, nothing, sign.
    RebindStep { next: Value },
    /// TS `auditNoteDeliveryKey`.
    DeliveryKey { aktion: String, timestamp: String },
    /// TS `hasAuditRebindPending`.
    HasPending,
    /// What `runAuditRebind` does for one marked device: `{entries}` (JSON
    /// text, or null when its child is not known yet), `anyOpen`, and the
    /// string to sign when there is something to rebind.
    RebindNext { child: String, guardian: String },
    /// The marked devices (TS `readRebindPending`).
    Pending,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `noteGuardianAction`, decided: `{entry, deliveries}` — or null when it does nothing.
    NotePlan { guardian: String, jwk: Option<String>, child: String, kategorie: String, aktion: String, detail: Option<String>, signature: Option<String>, signed_at: Option<String>, devices: Option<Vec<String>> },
    /// TS `dropUnreachableAuditOrphans`.
    DropOrphans { server_children: f64 },
    /// TS `markDeviceForAuditRebind`.
    Mark { device: String },
    /// TS `syncAuditRebindFromState`.
    SyncFromState,
    /// TS `rescueAuditNotesBeforeDeviceRemoval`.
    Rescue { device: String },
    /// The synchronous half of `farewellAuditAndClear`: `{entries, targets, affected, data}`.
    FarewellCollect { device: String, guardian: String },
    /// The orphans of the affected child dropped (`waisenVerwerfen`; `affected` as JSON text).
    DropOrphansFor { affected: String },
    /// The rebind packages for these devices: `[{child, key, message}]`.
    RebindMessages { targets: Vec<String>, guardian: String, entries: String, signature: String, jwk: Option<String> },
    /// A device found with nothing to rebind (`markRebindDone`).
    RebindNothing { child: String },
    /// A device served (`markRebindDone` + `waisenAufraeumenWennAlleBedient`).
    RebindServed { child: String },
    /// The marks done, against the list as it stands now.
    PendingDrop { ids: Vec<String> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "audit notes question")?;
        Ok(match q.as_str() {
            "noteAdmits" => Query::NoteAdmits { has: m.bool("has")?, child: m.string("child")?, kategorie: m.string("kategorie")?, aktion: m.string("aktion")? },
            "farewellDrops" => Query::FarewellDrops { child: m.string("child")?, items: m.list("items")? },
            "rebindStep" => Query::RebindStep { next: m.required("next")? },
            "deliveryKey" => Query::DeliveryKey { aktion: m.string("aktion")?, timestamp: m.string("timestamp")? },
            "hasPending" => Query::HasPending,
            "rebindNext" => Query::RebindNext { child: m.string("child")?, guardian: m.string("guardian")? },
            "pending" => Query::Pending,
            other => return Err(format!("audit notes question: unknown variant `{other}`")),
        })
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "audit notes action")?;
        Ok(match op.as_str() {
            "notePlan" => Action::NotePlan {
                guardian: m.string("guardian")?,
                jwk: m.opt_string("jwk")?,
                child: m.string("child")?,
                kategorie: m.string("kategorie")?,
                aktion: m.string("aktion")?,
                detail: m.opt_string("detail")?,
                signature: m.opt_string("signature")?,
                signed_at: m.opt_string("signedTimestamp")?,
                devices: match m.opt_value("devices")? {
                    None | Some(Value::Null) => None,
                    Some(Value::Array(a)) => Some(a.into_iter().map(|d| match d {
                        Value::String(s) => s,
                        other => crate::js::js_string(&other),
                    }).collect()),
                    Some(_) => return Err("audit notes action: `devices` is no list".into()),
                },
            },
            "dropOrphans" => Action::DropOrphans { server_children: m.value("serverChildren").map(|v| crate::js::js_number(&v)).unwrap_or(f64::NAN) },
            "mark" => Action::Mark { device: m.string("device")? },
            "syncFromState" => Action::SyncFromState,
            "rescue" => Action::Rescue { device: m.string("device")? },
            "farewellCollect" => Action::FarewellCollect { device: m.string("device")?, guardian: m.string("guardian")? },
            "dropOrphansFor" => Action::DropOrphansFor { affected: m.string("affected")? },
            "rebindMessages" => Action::RebindMessages { targets: m.strings("targets")?, guardian: m.string("guardian")?, entries: m.string("entries")?, signature: m.string("signature")?, jwk: m.opt_string("jwk")? },
            "rebindNothing" => Action::RebindNothing { child: m.string("child")? },
            "rebindServed" => Action::RebindServed { child: m.string("child")? },
            "pendingDrop" => Action::PendingDrop { ids: m.strings("ids")? },
            other => return Err(format!("audit notes action: unknown variant `{other}`")),
        })
    }
}

// ── JavaScript's ways with values ──────────────────────────────────────────

/// `String(v)` (`undefined` for a missing member).
fn js_str(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Str(s)) => lossy(s),
        Some(other) => crate::js::js_string(&other.to_value()),
    }
}

/// `${n.kategorie}.${n.aktion}@${n.timestamp}` — `n.x` of null throws.
fn note_key(n: &Jv) -> Result<String, CoreError> {
    if matches!(n, Jv::Null) {
        return Err(crate::jsv::jv::type_error("Cannot read properties of null (reading 'kategorie')"));
    }
    Ok(format!("{}.{}@{}", js_str(n.get("kategorie")), js_str(n.get("aktion")), js_str(n.get("timestamp"))))
}

/// `arr.includes(v)` (SameValueZero — for these values `===`).
fn includes(arr: Option<&Jv>, v: &Jv) -> bool {
    matches!(arr, Some(Jv::Arr(a)) if a.iter().any(|x| x.strict_eq(v)))
}

fn text(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

fn nonempty(v: Option<&Jv>) -> String {
    text(v).unwrap_or_default()
}

// ── the stores ──────────────────────────────────────────────────────────────

/// TS `readLocalList`.
fn read_list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// TS `writeLocalList`: an empty list removes the key.
fn write_list(cx: &Context, key: &LocalKey, list: &[Jv]) {
    if list.is_empty() {
        let _ = cx.store.remove(key);
    } else {
        let _ = cx.store.put(key, Jv::Arr(list.to_vec()).text().as_bytes());
    }
}

/// The marks of a list of device ids (texts, not empty).
fn read_ids(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    read_list(cx, key).into_iter().filter(|x| matches!(x, Jv::Str(s) if !s.is_empty())).collect()
}

/// TS `readOrphans`.
fn orphans(cx: &Context) -> Vec<Jv> {
    read_list(cx, &keys::AREGOLAND_AUDIT_REBIND_ORPHANS)
        .into_iter()
        .filter(|w| w.truthy() && matches!(w.get("removed"), Some(Jv::Str(_))) && matches!(w.get("entries"), Some(Jv::Arr(_))) && matches!(w.get("siblings"), Some(Jv::Arr(_))))
        .collect()
}

fn entries_of(w: &Jv) -> Vec<Jv> {
    match w.get("entries") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// TS `entfernteGeraete`.
fn removed_devices(cx: &Context) -> Vec<Jv> {
    orphans(cx).iter().filter_map(|w| w.get("removed").cloned()).collect()
}

/// `loadLinkedChildPersons()` — `None` when it throws.
fn persons(cx: &Context) -> Option<Vec<Jv>> {
    match crate::cards::people::family::persons(cx) {
        Ok(Jv::Arr(a)) => Some(a),
        Ok(_) => Some(Vec::new()),
        Err(_) => None,
    }
}

fn device_ids(p: &Jv) -> Vec<Jv> {
    match p.get("deviceIds") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// `personen.find((k) => k.deviceIds.includes(id))`.
fn person_of(list: &[Jv], id: &str) -> Option<Jv> {
    let v = Jv::s(id);
    list.iter().find(|k| includes(k.get("deviceIds"), &v)).cloned()
}

/// TS `waisenPassenZu`.
fn matches_child(w: &Jv, person: &Jv) -> bool {
    if let (Some(a), Some(b)) = (w.get("alId"), person.get("alId")) {
        if a.truthy() && b.truthy() && a.strict_eq(b) {
            return true;
        }
    }
    let ids = device_ids(person);
    if ids.iter().any(|id| includes(w.get("siblings"), id)) {
        return true;
    }
    w.get("removed").is_some_and(|r| ids.iter().any(|id| id.strict_eq(r)))
}

fn deliveries(cx: &Context) -> Vec<Jv> {
    guardian_outbox::load(cx)
}

fn is_note(item: &Jv) -> bool {
    item.get("message").and_then(|m| m.get("type")).is_some_and(|t| t.is_str(NOTE))
}

fn for_device(item: &Jv, id: &str) -> bool {
    item.get("childId").is_some_and(|c| c.is_str(id))
}

fn note(k: String, a: String, t: String) -> Jv {
    let mut o = Jv::obj();
    o.set("kategorie", Jv::s(&k));
    o.set("aktion", Jv::s(&a));
    o.set("timestamp", Jv::s(&t));
    Jv::Obj(o)
}

/// TS `notizenFuerGeraet`.
fn notes_for(cx: &Context, id: &str) -> Vec<Jv> {
    deliveries(cx)
        .iter()
        .filter(|i| for_device(i, id) && is_note(i))
        .filter_map(|i| {
            let m = i.get("message")?;
            let (k, a, t) = (nonempty(m.get("kategorie")), nonempty(m.get("aktion")), nonempty(m.get("timestamp")));
            (!k.is_empty() && !a.is_empty() && !t.is_empty()).then(|| note(k, a, t))
        })
        .collect()
}

/// TS `readRebindDone` contains `id`.
fn done_has(cx: &Context, id: &str) -> bool {
    read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_DONE).iter().any(|x| x.is_str(id))
}

/// TS `markRebindDone`.
fn mark_done(cx: &Context, id: &str) {
    let mut list = read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_DONE);
    if list.iter().any(|x| x.is_str(id)) {
        return;
    }
    list.push(Jv::s(id));
    let from = list.len().saturating_sub(MAX_DONE);
    write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_DONE, &list[from..]);
}

/// TS `markDeviceForAuditRebind`.
fn mark(cx: &Context, id: &str) {
    if id.is_empty() || done_has(cx, id) {
        return;
    }
    let mut list = read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_PENDING);
    if list.iter().any(|x| x.is_str(id)) {
        return;
    }
    list.push(Jv::s(id));
    write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_PENDING, &list);
}

/// TS `offeneNotizenFuerGeschwister`: `None` = the device's child is not known yet.
fn open_for_siblings(cx: &Context, id: &str) -> Result<Option<Vec<Jv>>, CoreError> {
    let Some(list) = persons(cx) else { return Ok(None) };
    let Some(person) = person_of(&list, id) else { return Ok(None) };
    let siblings: Vec<Jv> = device_ids(&person).into_iter().filter(|d| !d.is_str(id)).collect();
    if removed_devices(cx).iter().any(|r| r.is_str(id)) {
        return Ok(Some(Vec::new()));
    }
    let waisen: Vec<Jv> = orphans(cx).iter().filter(|w| matches_child(w, &person)).flat_map(entries_of).collect();
    if siblings.is_empty() && waisen.is_empty() {
        return Ok(Some(Vec::new()));
    }
    let items = deliveries(cx);
    let own: HashSet<String> = items
        .iter()
        .filter(|i| for_device(i, id) && is_note(i))
        .map(|i| {
            let m = i.get("message");
            let s = |k: &str| match m.and_then(|m| m.get(k)) {
                None | Some(Jv::Null) => String::new(),
                v => js_str(v),
            };
            format!("{}.{}@{}", s("kategorie"), s("aktion"), s("timestamp"))
        })
        .collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for i in &items {
        if !i.get("childId").is_some_and(|c| siblings.iter().any(|s| s.strict_eq(c))) || !is_note(i) {
            continue;
        }
        let m = i.get("message");
        let (k, a, t) = (nonempty(m.and_then(|m| m.get("kategorie"))), nonempty(m.and_then(|m| m.get("aktion"))), nonempty(m.and_then(|m| m.get("timestamp"))));
        if k.is_empty() || a.is_empty() || t.is_empty() {
            continue;
        }
        let key = format!("{k}.{a}@{t}");
        if seen.contains(&key) || own.contains(&key) {
            continue;
        }
        seen.insert(key);
        out.push(note(k, a, t));
    }
    for w in &waisen {
        let key = note_key(w)?;
        if seen.contains(&key) || own.contains(&key) {
            continue;
        }
        seen.insert(key);
        let mut o = Jv::obj();
        for f in ["kategorie", "aktion", "timestamp"] {
            if let Some(v) = w.get(f) {
                o.set(f, v.clone());
            }
        }
        out.push(Jv::Obj(o));
    }
    Ok(Some(out))
}

/// TS `irgendeineNotizOffen`.
fn any_open(cx: &Context) -> bool {
    orphans(cx).iter().any(|w| !entries_of(w).is_empty()) || deliveries(cx).iter().any(is_note)
}

/// TS `waisenAufraeumenWennAlleBedient`.
fn cleanup_when_all_served(cx: &Context, id: &str) {
    let Some(list) = persons(cx) else { return };
    let Some(person) = person_of(&list, id) else { return };
    let removed = removed_devices(cx);
    let open: Vec<Jv> = device_ids(&person).into_iter().filter(|d| !removed.iter().any(|r| r.strict_eq(d))).collect();
    let done = read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_DONE);
    if open.is_empty() || !open.iter().all(|d| done.iter().any(|x| x.strict_eq(d))) {
        return;
    }
    let rest: Vec<Jv> = orphans(cx).into_iter().filter(|w| !matches_child(w, &person)).collect();
    write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_ORPHANS, &rest);
}

/// `guardianAuditRebindSignedData(child, guardian, guardianAuditRebindListe(entries))`.
fn rebind_data(cx: &Context, child: &str, guardian: &str, entries: &[Jv]) -> Result<String, CoreError> {
    let list = entries.iter().map(|e| (js_str(e.get("kategorie")), js_str(e.get("aktion")), js_str(e.get("timestamp")))).collect();
    let liste = guardian_notes::query(cx, guardian_notes::Query::RebindList { entries: list })?;
    let q = guardian_notes::Query::Signed { kind: "guardianAuditRebind".into(), args: vec![child.into(), guardian.into(), liste.as_str().unwrap_or_default().into()] };
    Ok(guardian_notes::query(cx, q)?.as_str().unwrap_or_default().to_string())
}

fn jwk_member(o: &mut crate::js::JsObject<Jv>, jwk: &Option<String>) {
    if let Some(j) = jwk.as_deref().and_then(Jv::parse) {
        o.set("guardian_public_key_jwk", j);
    }
}

// ── the face ────────────────────────────────────────────────────────────────

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::NoteAdmits { has, child, kategorie, aktion } => json!(has && !child.is_empty() && !kategorie.is_empty() && !aktion.is_empty()),
        Query::FarewellDrops { child, items } => json!(items
            .iter()
            .filter(|i| i.get("childId").and_then(Value::as_str) == Some(child.as_str()) && i.get("type").and_then(Value::as_str) != Some("guardian_audit_note"))
            .map(|i| i.get("key").cloned().unwrap_or(Value::Null))
            .collect::<Vec<_>>()),
        Query::RebindStep { next } => json!(match next.get("entries") {
            None | Some(Value::Null) => if next.get("anyOpen").and_then(Value::as_bool) == Some(true) { "wait" } else { "done" },
            Some(_) => if next.get("data").is_none() { "nothing" } else { "sign" },
        }),
        Query::DeliveryKey { aktion, timestamp } => json!(format!("audit:{aktion}:{timestamp}")),
        Query::HasPending => json!(!read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_PENDING).is_empty()),
        Query::Pending => json!(Jv::Arr(read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_PENDING)).text()),
        Query::RebindNext { child, guardian } => match open_for_siblings(cx, &child)? {
            None => json!({ "entries": null, "anyOpen": any_open(cx) }),
            Some(list) if list.is_empty() => json!({ "entries": "[]" }),
            Some(list) => json!({ "entries": Jv::Arr(list.clone()).text(), "data": rebind_data(cx, &child, &guardian, &list)? }),
        },
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::NotePlan { guardian, jwk, child, kategorie, aktion, detail, signature, signed_at, devices } => {
            if child.is_empty() || kategorie.is_empty() || aktion.is_empty() {
                Value::Null
            } else {
                let at = signed_at.clone().unwrap_or_else(|| crate::transport::delivery::json::iso(cx.clock.now()));
                let mut e = Jv::obj();
                e.set("id", Jv::s(&format!("{guardian}|{child}|{kategorie}|{aktion}|{at}")));
                e.set("childId", Jv::s(&child));
                e.set("guardianId", Jv::s(&guardian));
                e.set("kategorie", Jv::s(&kategorie));
                e.set("aktion", Jv::s(&aktion));
                e.set("detail", Jv::s(detail.as_deref().unwrap_or("")));
                e.set("zeitstempel", Jv::s(&at));
                let mut out: Vec<Value> = Vec::new();
                if let (Some(sig), Some(_)) = (signature.as_deref().filter(|s| !s.is_empty()), signed_at.as_deref().filter(|s| !s.is_empty())) {
                    let targets: Vec<String> = match devices {
                        Some(d) => d,
                        None => match persons(cx).and_then(|l| person_of(&l, &child)).map(|p| device_ids(&p)).filter(|d| !d.is_empty()) {
                            Some(d) => d.iter().map(|x| js_str(Some(x))).collect(),
                            None => vec![child.clone()],
                        },
                    };
                    for t in targets.into_iter().filter(|t| !t.is_empty()) {
                        let mut m = Jv::obj();
                        m.set("type", Jv::s(NOTE));
                        m.set("child_id", Jv::s(&t));
                        m.set("guardian_id", Jv::s(&guardian));
                        m.set("kategorie", Jv::s(&kategorie));
                        m.set("aktion", Jv::s(&aktion));
                        m.set("timestamp", Jv::s(&at));
                        m.set("signature", Jv::s(sig));
                        jwk_member(&mut m, &jwk);
                        out.push(json!({ "child": t, "key": format!("audit:{aktion}:{at}"), "message": Jv::Obj(m).text() }));
                    }
                }
                json!({ "entry": Jv::Obj(e).text(), "deliveries": out })
            }
        }
        Action::DropOrphans { server_children } => {
            let list = orphans(cx);
            if !list.is_empty() {
                if let Some(people) = persons(cx) {
                    if !(server_children > 0.0 && people.is_empty()) {
                        let rest: Vec<Jv> = list.iter().filter(|w| people.iter().any(|p| matches_child(w, p))).cloned().collect();
                        if rest.len() != list.len() {
                            write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_ORPHANS, &rest);
                        }
                    }
                }
            }
            Value::Null
        }
        Action::Mark { device } => {
            mark(cx, &device);
            Value::Null
        }
        Action::SyncFromState => {
            if let Some(people) = persons(cx) {
                for p in &people {
                    for d in device_ids(p) {
                        let id = js_str(Some(&d));
                        if open_for_siblings(cx, &id)?.is_some_and(|o| !o.is_empty()) {
                            mark(cx, &id);
                        }
                    }
                }
            }
            Value::Null
        }
        Action::Rescue { device } => {
            if !device.is_empty() {
                let notes = notes_for(cx, &device);
                if !notes.is_empty() {
                    let (mut al_id, mut siblings) = (Jv::Null, Vec::new());
                    if let Some(p) = persons(cx).and_then(|l| person_of(&l, &device)) {
                        al_id = match p.get("alId") {
                            None | Some(Jv::Null) => Jv::Null,
                            Some(v) => v.clone(),
                        };
                        siblings = device_ids(&p).into_iter().filter(|d| !d.is_str(&device)).collect();
                    }
                    let mut list = orphans(cx);
                    let at = list.iter().position(|w| w.get("removed").is_some_and(|r| r.is_str(&device)));
                    let mut target = match at {
                        Some(i) => list[i].clone(),
                        None => {
                            let mut o = Jv::obj();
                            o.set("removed", Jv::s(&device));
                            o.set("alId", al_id.clone());
                            o.set("siblings", Jv::Arr(siblings.clone()));
                            o.set("entries", Jv::Arr(Vec::new()));
                            Jv::Obj(o)
                        }
                    };
                    let Jv::Obj(o) = &mut target else { unreachable!() };
                    if at.is_some() {
                        if matches!(o.get("alId"), None | Some(Jv::Null)) {
                            o.set("alId", al_id.clone());
                        }
                        let mut s: Vec<Jv> = Vec::new();
                        let old = match o.get("siblings") { Some(Jv::Arr(a)) => a.clone(), _ => Vec::new() };
                        for x in old.into_iter().chain(siblings.iter().cloned()) {
                            if !s.iter().any(|y| y.strict_eq(&x)) {
                                s.push(x);
                            }
                        }
                        o.set("siblings", Jv::Arr(s));
                    }
                    let mut entries = match o.get("entries") { Some(Jv::Arr(a)) => a.clone(), _ => Vec::new() };
                    let mut seen: HashSet<String> = HashSet::new();
                    for e in &entries {
                        seen.insert(note_key(e)?);
                    }
                    for n in notes {
                        if seen.insert(note_key(&n)?) {
                            entries.push(n);
                        }
                    }
                    o.set("entries", Jv::Arr(entries));
                    match at {
                        Some(i) => list[i] = target,
                        None => list.push(target),
                    }
                    write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_ORPHANS, &list);
                    for s in &siblings {
                        mark(cx, &js_str(Some(s)));
                    }
                }
            }
            Value::Null
        }
        Action::FarewellCollect { device, guardian } => {
            let person = persons(cx).and_then(|l| person_of(&l, &device));
            let removed = removed_devices(cx);
            let all: Vec<Jv> = person.as_ref().map(device_ids).unwrap_or_else(|| vec![Jv::s(&device)]);
            let targets: Vec<Jv> = all.iter().filter(|d| !removed.iter().any(|r| r.strict_eq(d))).cloned().collect();
            let affected = person.clone().unwrap_or_else(|| {
                let mut o = Jv::obj();
                o.set("alId", Jv::Null);
                o.set("deviceIds", Jv::Arr(all.clone()));
                Jv::Obj(o)
            });
            let mut seen: HashSet<String> = HashSet::new();
            let mut entries: Vec<Jv> = Vec::new();
            for d in &all {
                for n in notes_for(cx, &js_str(Some(d))) {
                    if seen.insert(note_key(&n)?) {
                        entries.push(n);
                    }
                }
            }
            for w in orphans(cx).iter().filter(|w| matches_child(w, &affected)) {
                for n in entries_of(w) {
                    if seen.insert(note_key(&n)?) {
                        entries.push(n);
                    }
                }
            }
            let data = if entries.is_empty() || targets.is_empty() { Value::Null } else { json!(rebind_data(cx, &device, &guardian, &entries)?) };
            json!({ "entries": Jv::Arr(entries).text(), "targets": targets.iter().map(|t| js_str(Some(t))).collect::<Vec<_>>(), "affected": affected.text(), "data": data })
        }
        Action::DropOrphansFor { affected } => {
            let person = Jv::parse(&affected).ok_or_else(|| CoreError::Format("audit notes: `affected` is no JSON text".into()))?;
            let rest: Vec<Jv> = orphans(cx).into_iter().filter(|w| !matches_child(w, &person)).collect();
            write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_ORPHANS, &rest);
            Value::Null
        }
        Action::RebindMessages { targets, guardian, entries, signature, jwk } => {
            let list = Jv::parse(&entries).ok_or_else(|| CoreError::Format("audit notes: `entries` is no JSON text".into()))?;
            let out: Vec<Value> = targets
                .iter()
                .map(|t| {
                    let mut m = Jv::obj();
                    m.set("type", Jv::s("guardian_audit_rebind"));
                    m.set("child_id", Jv::s(t));
                    m.set("guardian_id", Jv::s(&guardian));
                    m.set("entries", list.clone());
                    m.set("signature", Jv::s(&signature));
                    jwk_member(&mut m, &jwk);
                    json!({ "child": t, "key": format!("audit-rebind:{t}"), "message": Jv::Obj(m).text() })
                })
                .collect();
            json!(out)
        }
        Action::RebindNothing { child } => {
            mark_done(cx, &child);
            Value::Null
        }
        Action::RebindServed { child } => {
            mark_done(cx, &child);
            cleanup_when_all_served(cx, &child);
            Value::Null
        }
        Action::PendingDrop { ids } => {
            let rest: Vec<Jv> = read_ids(cx, &keys::AREGOLAND_AUDIT_REBIND_PENDING).into_iter().filter(|x| !ids.iter().any(|i| x.is_str(i))).collect();
            write_list(cx, &keys::AREGOLAND_AUDIT_REBIND_PENDING, &rest);
            Value::Null
        }
    };
    Ok((answer, false))
}
