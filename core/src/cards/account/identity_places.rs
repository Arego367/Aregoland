//! Card 2, the identity places (cover 4455 piece 5456, N2 3642o): which own
//! identity speaks for a place, an item, a Kreis group or a conversation,
//! what hidden identities conceal, the start into the one view, the profile
//! contact store and the 6-month unused question — the web app's
//! `identities/resolver.ts`, `item-identity.ts`, `hidden-identities.ts`,
//! `kreis-identity.ts`, `identity-place.ts`, `one-view.ts`,
//! `identity-contacts.ts` and `unused-profile.ts` before they ran on the core.
//!
//! * **A place** (3301 F1): a place bound to an identity that is still in the
//!   list speaks as it; every other place as the page's own identity. Only
//!   the first binding of a place counts.
//! * **A shared item** (3301 H5c rule A, 3005x): the identity it ARRIVED
//!   under decides (an id that is no profile's is the page's); without that
//!   record the item's ids decide, never against the page — the page (or one
//!   of its linked devices) named: the page; exactly one profile named: that
//!   profile's device here, or nobody when its keys are not here; several
//!   profiles named: nobody.
//! * **Hidden identities** (3301 H5b): their ids; the markers of an entry —
//!   the identity's id, its device ids, its key's device here, its AL-ID, the
//!   places bound to it and the Kreis groups one of its devices is a member
//!   of, never one shorter than 8 UTF-16 units; a conversation row is a hidden
//!   identity's by its tag, by `<peer>@<identity>` at the end of its id, by a
//!   Haus bound to one, or as a Kreis group with a hidden member. A row id
//!   that is a number, a boolean or an object throws as `id.lastIndexOf` did.
//! * **Me in a Kreis group** (3301 H5c): the chat row's tag first (a profile's
//!   tag speaks as that profile's device here, or nobody); else the member
//!   list — the page, a profile whose key device is a member, a profile one
//!   of whose devices is a member (its device here, or nobody); else the page.
//! * **Where a conversation comes from** (3301 H4/U4): the identity, its
//!   first Haus binding and that Haus here; shown only when the Haus has a
//!   name and the identity is not hidden; the identity at the end of a
//!   conversation id `<peer>@<identity>`.
//! * **The one view's start** (3301 H5e, 3347f): only a separated active
//!   profile goes back, to the first main profile whose stand lies here;
//!   every stand but the active one is merged, separated as its listing says
//!   or else as the identity list knows it.
//! * **The profile contact store** (3301 H4c/H5g): an entry has an identity
//!   id, a device id and a key object; an update keeps the first `addedAt`
//!   and stamps `updatedAt`; never one of the person's own devices; removal
//!   and forgetting write only when something goes.
//! * **The unused question** (3301 U5): never for a hidden profile or one
//!   kept; for a profile in no Haus, from the latest of left, card changed
//!   and made; due once the web's 6 calendar months have passed.
//!
//! The web keeps every store (reads, writes, the sync pots, the events), the
//! closures (`text.includes(marker)`), the identities it hands back, and the
//! calendar (`Date.parse`, `setMonth` in the device's zone). Its facts cross
//! as one JSON text `here` — the active profile's identity, the identity list
//! and its bindings as the registry reads them, the identity keys here with
//! their devices — and the core answers with POSITIONS in the lists it was
//! handed, so an id goes back exactly as it was stored. Records cross as JSON
//! text (lone surrogates keep their bytes).

use serde_json::{json, Value};

use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::CoreError;

/// What the adapter throws a `TypeError` for.
pub const TYPE_ERROR: &str = "identity-type-error";
/// `HAUS_KIND` of `identities/haus-identity.ts`.
const HAUS_KIND: &str = "haus";
/// A marker shorter than this could stand anywhere (`hidden-identities.ts`).
const MARKER_MIN: usize = 8;

#[derive(Debug, Clone)]
pub enum Query {
    /// `identityFor({kind, ref})`: the binding's position, or null for the page.
    Speaker { here: String, kind: Value, place: Value },
    /// `itemSpeaker(ids, pageId, arrivedAs)`: `"page"`, a key's position, or null (nobody).
    Item { here: String, ids: Vec<Option<String>>, page: Value, arrived: Option<Value>, linked: Vec<String> },
    /// `hiddenIdentityIds()`: the positions of the hidden records.
    Hidden { here: String },
    /// `identityMatcher(records)` (the hidden ones without `records`): the markers as JSON text, or null.
    Markers { here: String, records: Option<String>, groups: Value },
    /// `isHiddenConversation(row)` (the row as JSON text).
    HiddenRow { here: String, row: String, groups: Value },
    /// `kreisIdentity(groupId)`: `"page"`, a key's position, or null (nobody).
    Kreis { here: String, group: Value, page: Option<String>, tag: Option<String>, members: Vec<String> },
    /// `kreisIdentityId`: the key's position of the further identity, or null.
    KreisId { here: String, me: Option<String>, page: Option<String> },
    /// `identityPlaceOf` / `shownPlaceOf`: positions of the record, its binding and its Haus.
    Place { here: String, identity: Value, spaces: Value },
    /// `identityIdOfConversation(id)`: the record's position, or null.
    Conversation { here: String, id: Value },
    /// `returnToMainNamespace`, first gate: may the page go back at all?
    Back { active: Option<String>, listed: Value },
    /// The same gate of `mergeProfileStandsIntoOneView` (no active profile needed).
    StandsWait { active: Option<String>, listed: Value },
    /// `returnToMainNamespace`: the position of the main profile to go back to, or null.
    MainOf { active: Option<String>, candidates: Value },
    /// `mergeProfileStandsIntoOneView`: the stands to merge, each with how separated it is.
    StandsPlan { active: Option<String>, metas: Value, stands: Vec<String>, known: Vec<String> },
    /// `listIdentityContacts(identityId)`: the entries as JSON text.
    Contacts { list: String, identity: Value },
    /// `saveIdentityContact`: `{next, entry}` (JSON texts), or null when refused.
    ContactSave { list: String, contact: String, order: Vec<String>, own: Vec<Value>, now: String },
    /// `removeIdentityContact`: `{next}`, or null when nothing goes.
    ContactRemove { list: String, identity: Value, device: Value },
    /// `forgetIdentityContacts`: `{next}`, or null when nothing goes.
    ContactForget { list: String, identity: Value },
    /// `lastUseOf(record, inHaus)`: the stamp's position, or null.
    LastUse { stamps: Value, in_haus: Value },
    /// `dueUnusedProfile(now)`: `{record, stamp, placed}`, or null.
    Due { here: String, now: f64, stamps: Value },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "identity places question")?;
        let out = match q.as_str() {
            "speaker" => Query::Speaker { here: m.string("here")?, kind: val(&mut m, "kind")?, place: val(&mut m, "ref")? },
            "item" => Query::Item {
                here: m.string("here")?,
                ids: opt_strings(m.list("ids")?)?,
                page: val(&mut m, "page")?,
                arrived: m.opt_value("arrivedAs")?,
                linked: m.strings("linked")?,
            },
            "hidden" => Query::Hidden { here: m.string("here")? },
            "markers" => Query::Markers { here: m.string("here")?, records: m.opt_string("records")?, groups: m.required("groups")? },
            "hiddenRow" => Query::HiddenRow { here: m.string("here")?, row: m.string("row")?, groups: m.required("groups")? },
            "kreis" => Query::Kreis {
                here: m.string("here")?,
                group: val(&mut m, "group")?,
                page: m.opt_string("page")?,
                tag: m.opt_string("tag")?,
                members: m.strings("members")?,
            },
            "kreisId" => Query::KreisId { here: m.string("here")?, me: m.opt_string("me")?, page: m.opt_string("page")? },
            "place" => Query::Place { here: m.string("here")?, identity: val(&mut m, "identity")?, spaces: m.required("spaces")? },
            "conversation" => Query::Conversation { here: m.string("here")?, id: val(&mut m, "id")? },
            "back" => Query::Back { active: m.opt_string("active")?, listed: m.required("listed")? },
            "standsWait" => Query::StandsWait { active: m.opt_string("active")?, listed: m.required("listed")? },
            "mainOf" => Query::MainOf { active: m.opt_string("active")?, candidates: m.required("candidates")? },
            "standsPlan" => Query::StandsPlan {
                active: m.opt_string("active")?,
                metas: m.required("metas")?,
                stands: m.strings("stands")?,
                known: m.strings("known")?,
            },
            "contacts" => Query::Contacts { list: m.string("list")?, identity: val(&mut m, "identity")? },
            "contactSave" => Query::ContactSave {
                list: m.string("list")?,
                contact: m.string("contact")?,
                order: m.strings("order")?,
                own: m.list("own")?,
                now: m.string("now")?,
            },
            "contactRemove" => Query::ContactRemove { list: m.string("list")?, identity: val(&mut m, "identity")?, device: val(&mut m, "device")? },
            "contactForget" => Query::ContactForget { list: m.string("list")?, identity: val(&mut m, "identity")? },
            "lastUse" => Query::LastUse { stamps: m.required("stamps")?, in_haus: val(&mut m, "inHaus")? },
            "due" => Query::Due { here: m.string("here")?, now: number(Some(&m.required("now")?)), stamps: m.required("stamps")? },
            other => return Err(format!("identity places question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// A member the web compared with `===`: any JSON value (absent = `undefined` = null).
fn val(m: &mut Members, k: &str) -> Result<Value, String> {
    Ok(m.opt_value(k)?.unwrap_or(Value::Null))
}

/// A value as a JavaScript text, if it is one.
fn text_value(v: &Value) -> Option<U16> {
    v.as_str().map(u16s)
}

fn opt_strings(list: Vec<Value>) -> Result<Vec<Option<String>>, String> {
    list.into_iter()
        .map(|v| match v {
            Value::String(s) => Ok(Some(s)),
            Value::Null => Ok(None),
            _ => Err("identity places question: an id is no text".to_string()),
        })
        .collect()
}

fn format(what: &str) -> CoreError {
    CoreError::Format(format!("identity places: {what}"))
}

fn parse(text: &str, what: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| format(&format!("{what} is no JSON")))
}

fn text_of(v: &Jv) -> Option<U16> {
    v.as_str().map(<[u16]>::to_vec)
}

fn opt_u16(s: &Option<String>) -> Option<U16> {
    s.as_deref().map(u16s)
}

// ── the facts ───────────────────────────────────────────────────────────────

/// One identity record as the registry reads it.
#[derive(Debug, Clone)]
pub(crate) struct Record {
    pub(crate) id: U16,
    pub(crate) device_ids: Vec<U16>,
    al_id: Option<U16>,
    pub(crate) hidden: bool,
    kept: bool,
    left: bool,
}

impl Record {
    fn of(v: &Jv) -> Record {
        let strs = |k: &str| match v.get(k) {
            Some(Jv::Arr(a)) => a.iter().filter_map(text_of).collect(),
            _ => Vec::new(),
        };
        Record {
            id: v.get("id").and_then(text_of).unwrap_or_default(),
            device_ids: strs("deviceIds"),
            al_id: v.get("alId").and_then(text_of).filter(|s| !s.is_empty()),
            hidden: matches!(v.get("hidden"), Some(Jv::Bool(true))),
            kept: v.get("keptAt").is_some_and(Jv::truthy),
            left: v.get("leftAt").is_some_and(Jv::truthy),
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Binding {
    pub(crate) identity: U16,
    pub(crate) kind: U16,
    pub(crate) place: U16,
}

/// `here`: the active identity, the identity list, its bindings, the keys here.
#[derive(Debug, Clone)]
pub(crate) struct Here {
    pub(crate) active: Option<U16>,
    pub(crate) records: Vec<Record>,
    pub(crate) bindings: Vec<Binding>,
    pub(crate) keys: Vec<(U16, Option<U16>)>,
}

impl Here {
    pub(crate) fn parse(text: &str) -> Result<Here, CoreError> {
        let v = parse(text, "`here`")?;
        let list = |k: &str| match v.get(k) {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let field = |b: &Jv, k: &str| b.get(k).and_then(text_of).unwrap_or_default();
        Ok(Here {
            active: v.get("active").and_then(text_of),
            records: list("identities").iter().map(Record::of).collect(),
            bindings: list("bindings").iter().map(|b| Binding { identity: field(b, "identityId"), kind: field(b, "kind"), place: field(b, "ref") }).collect(),
            keys: list("keys")
                .iter()
                .filter_map(|k| match k {
                    Jv::Arr(p) => Some((p.first().and_then(text_of).unwrap_or_default(), p.get(1).and_then(text_of))),
                    _ => None,
                })
                .collect(),
        })
    }

    pub(crate) fn is_active(&self, id: &[u16]) -> bool {
        self.active.as_deref() == Some(id)
    }

    /// `getIdentity(id)`: the first record with this id.
    pub(crate) fn record(&self, id: &[u16]) -> Option<usize> {
        self.records.iter().position(|r| r.id == id)
    }

    /// `readIdentityKeys(id)?.deviceId`.
    fn key_device(&self, id: &[u16]) -> Option<&U16> {
        self.keys.iter().find(|(k, _)| k == id).and_then(|(_, d)| d.as_ref())
    }

    /// The position of the key of `id` whose device is known — what the web speaks under.
    pub(crate) fn key_of(&self, id: &[u16]) -> Option<usize> {
        self.keys.iter().position(|(k, d)| k == id && d.is_some())
    }

    fn hidden_ids(&self) -> Vec<&U16> {
        self.records.iter().filter(|r| r.hidden).map(|r| &r.id).collect()
    }

    /// `bindingFor(kind, ref)`: the first binding of the place.
    pub(crate) fn binding_for(&self, kind: &[u16], place: &[u16]) -> Option<usize> {
        self.bindings.iter().position(|b| b.kind == kind && b.place == place)
    }
}

/// The Kreis groups' member device ids (`[[groupId, [deviceId…]]…]`).
fn groups_of(v: &Value) -> Vec<(U16, Vec<U16>)> {
    let Value::Array(a) = v else { return Vec::new() };
    a.iter()
        .filter_map(|e| {
            let Value::Array(p) = e else { return None };
            let gid = p.first()?.as_str()?;
            let devs = match p.get(1) {
                Some(Value::Array(d)) => d.iter().filter_map(|x| x.as_str()).filter(|s| !s.is_empty()).map(u16s).collect(),
                _ => Vec::new(),
            };
            Some((u16s(gid), devs))
        })
        .collect()
}

/// The groups one of these records' devices (or key devices here) is a member of.
fn groups_with(here: &Here, records: &[Record], groups: &[(U16, Vec<U16>)]) -> Vec<U16> {
    let mut devices: Vec<U16> = Vec::new();
    for r in records {
        devices.extend(r.device_ids.iter().cloned());
        if let Some(d) = here.key_device(&r.id) {
            devices.push(d.clone());
        }
    }
    devices.retain(|d| !d.is_empty());
    if devices.is_empty() {
        return Vec::new();
    }
    groups.iter().filter(|(_, list)| list.iter().any(|d| devices.contains(d))).map(|(g, _)| g.clone()).collect()
}

/// `markersOf(record)`: id, devices, key device, AL-ID, bound places, groups; ≥ 8 units.
fn markers_of(here: &Here, r: &Record, groups: &[(U16, Vec<U16>)]) -> Vec<U16> {
    let mut out: Vec<U16> = Vec::new();
    let mut add = |s: &U16| {
        if !out.contains(s) {
            out.push(s.clone());
        }
    };
    add(&r.id);
    r.device_ids.iter().for_each(&mut add);
    if let Some(d) = here.key_device(&r.id).filter(|d| !d.is_empty()) {
        add(d);
    }
    if let Some(a) = &r.al_id {
        add(a);
    }
    for b in &here.bindings {
        if b.identity == r.id {
            add(&b.place);
        }
    }
    for g in groups_with(here, std::slice::from_ref(r), groups) {
        add(&g);
    }
    out.retain(|m| m.len() >= MARKER_MIN);
    out
}

fn last_index_of_at(s: &[u16]) -> Option<usize> {
    s.iter().rposition(|&c| c == u16::from(b'@'))
}

/// `isHiddenConversation(row)`.
fn hidden_row(here: &Here, row: &Jv, groups: &[(U16, Vec<U16>)]) -> Result<bool, CoreError> {
    let hidden = here.hidden_ids();
    if hidden.is_empty() {
        return Ok(false);
    }
    let is_hidden = |s: &[u16]| hidden.iter().any(|h| h.as_slice() == s);
    if let Some(Jv::Str(t)) = row.get("identityId") {
        if !t.is_empty() && is_hidden(t) {
            return Ok(true);
        }
    }
    let id = row.get("id");
    match id {
        None | Some(Jv::Null) | Some(Jv::Arr(_)) => {}
        Some(Jv::Str(s)) => {
            if let Some(at) = last_index_of_at(s).filter(|&at| at > 0) {
                if is_hidden(&s[at + 1..]) {
                    return Ok(true);
                }
            }
        }
        // `row.id?.lastIndexOf('@')` of a number, a boolean or an object.
        Some(_) => return Err(CoreError::Refused(TYPE_ERROR)),
    }
    if let Some(Jv::Str(space)) = row.get("spaceId") {
        if !space.is_empty() {
            if let Some(b) = here.binding_for(&u16s(HAUS_KIND), space) {
                if is_hidden(&here.bindings[b].identity) {
                    return Ok(true);
                }
            }
        }
    }
    if let Some(Jv::Str(s)) = id {
        if !s.is_empty() {
            let records: Vec<Record> = here.records.iter().filter(|r| r.hidden).cloned().collect();
            if groups_with(here, &records, groups).iter().any(|g| g == s) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Who speaks: the page, a key's device here, or nobody.
enum Speak {
    Page,
    Key(usize),
    Nobody,
}

impl Speak {
    fn value(self) -> Value {
        match self {
            Speak::Page => json!("page"),
            Speak::Key(i) => json!(i),
            Speak::Nobody => Value::Null,
        }
    }
}

/// `itemSpeaker(ids, pageId, arrivedAs)`.
fn item(here: &Here, ids: &[Option<String>], page: &Value, arrived: Option<&Value>, linked: &[String]) -> Speak {
    let records: Vec<&Record> = here.records.iter().filter(|r| !here.is_active(&r.id)).collect();
    let profile_of = |id: &[u16]| records.iter().position(|r| here.key_device(&r.id).is_some_and(|d| d == id) || r.device_ids.iter().any(|d| d == id));
    let speak_as = |i: usize| here.key_of(&records[i].id).map_or(Speak::Nobody, Speak::Key);
    // Where it arrived decides; a recorded id that is no text is no profile's.
    if let Some(a) = arrived.filter(|a| truthy(a)) {
        return a.as_str().and_then(|a| profile_of(&u16s(a))).map_or(Speak::Page, speak_as);
    }
    if records.is_empty() {
        return Speak::Page;
    }
    // A page id that is no text equals none of the item's texts.
    let page_ids: Vec<U16> = text_value(page).into_iter().chain(linked.iter().map(|l| u16s(l))).collect();
    let mut named: Vec<usize> = Vec::new();
    let mut page_named = false;
    for id in ids.iter().flatten().filter(|s| !s.is_empty()) {
        let id = u16s(id);
        if page_ids.contains(&id) {
            page_named = true;
            continue;
        }
        if let Some(r) = profile_of(&id) {
            if !named.contains(&r) {
                named.push(r);
            }
        }
    }
    if page_named || named.is_empty() {
        return Speak::Page;
    }
    if named.len() == 1 {
        speak_as(named[0])
    } else {
        Speak::Nobody
    }
}

/// `kreisIdentity(groupId)`.
fn kreis(here: &Here, group: &Value, page: Option<U16>, tag: Option<U16>, members: &[String]) -> Speak {
    if !truthy(group) {
        return Speak::Page;
    }
    if let Some(t) = tag.filter(|t| !t.is_empty() && !here.is_active(t)) {
        return here.key_of(&t).map_or(Speak::Nobody, Speak::Key);
    }
    let members: Vec<U16> = members.iter().map(|m| u16s(m)).collect();
    if members.is_empty() {
        return Speak::Page;
    }
    if page.as_ref().is_some_and(|p| members.contains(p)) {
        return Speak::Page;
    }
    for (i, (id, dev)) in here.keys.iter().enumerate() {
        if here.is_active(id) {
            continue;
        }
        if dev.as_ref().is_some_and(|d| !d.is_empty() && members.contains(d)) {
            return Speak::Key(i);
        }
    }
    for r in &here.records {
        if here.is_active(&r.id) || !r.device_ids.iter().any(|d| members.contains(d)) {
            continue;
        }
        return here.key_of(&r.id).map_or(Speak::Nobody, Speak::Key);
    }
    Speak::Page
}

/// `[{id, …}]` with the member `k` of each, the id as JS holds it.
fn metas(v: &Value, k: &str) -> Vec<(Value, Value)> {
    match v {
        Value::Array(a) => a.iter().map(|e| (e.get("id").cloned().unwrap_or(Value::Null), e.get(k).cloned().unwrap_or(Value::Null))).collect(),
        _ => Vec::new(),
    }
}

fn truthy(v: &Value) -> bool {
    crate::js::truthy(Some(v))
}

/// `listProfiles().find((p) => p.id === active)?.isSeparated` truthy.
fn active_separated(active: &Option<String>, listed: &Value) -> bool {
    let active = active.as_ref().map_or(Value::Null, |a| json!(a));
    metas(listed, "separated").iter().find(|(id, _)| *id == active).is_some_and(|(_, s)| truthy(s))
}

// ── the profile contact store ───────────────────────────────────────────────

/// `isEntry` of `identity-contacts.ts`.
fn is_entry(v: &Jv) -> bool {
    let filled = |k: &str| matches!(v.get(k), Some(Jv::Str(s)) if !s.is_empty());
    v.is_obj() && filled("identityId") && filled("deviceId") && matches!(v.get("publicKeyJwk"), Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

fn entries(list: &str) -> Result<Vec<Jv>, CoreError> {
    match parse(list, "the contact list")? {
        Jv::Arr(a) => Ok(a.into_iter().filter(is_entry).collect()),
        _ => Ok(Vec::new()),
    }
}

fn same_contact(c: &Jv, identity: &[u16], device: &[u16]) -> bool {
    c.get("identityId").and_then(Jv::as_str) == Some(identity) && c.get("deviceId").and_then(Jv::as_str) == Some(device)
}

fn list_text(list: Vec<Jv>) -> String {
    Jv::Arr(list).text()
}

/// `saveIdentityContact(contact, own)` — `order` is `Object.keys(contact)`: a
/// member it names that the JSON text lacks was `undefined`.
fn contact_save(list: &str, contact: &str, order: &[String], own: &[Value], now: &str) -> Result<Value, CoreError> {
    let all = entries(list)?;
    let contact = parse(contact, "the contact")?;
    let device = contact.get("deviceId").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
    if !is_entry(&contact) || own.iter().any(|o| text_value(o).as_ref() == Some(&device)) {
        return Ok(Value::Null);
    }
    let identity = contact.get("identityId").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
    let idx = all.iter().position(|c| same_contact(c, &identity, &device));
    let mut entry: JsObject<Option<Jv>> = JsObject::new();
    if let Some(i) = idx {
        for (k, v) in all[i].spread().iter() {
            entry.set(k, Some(v.clone()));
        }
    }
    // `{...a, ...b}` takes b's members in b's order; one set to `undefined`
    // keeps its place there and drops out when the list is written.
    for k in order {
        entry.set(k, contact.get(k).cloned());
    }
    if let Some(i) = idx {
        let kept = all[i].get("addedAt").filter(|a| a.truthy()).cloned();
        let added = kept.or_else(|| contact.get("addedAt").cloned());
        entry.set("addedAt", added);
    }
    entry.set("updatedAt", Some(Jv::s(now)));
    let mut out = Jv::obj();
    for (k, v) in entry.iter() {
        if let Some(v) = v {
            out.set(k, v.clone());
        }
    }
    let entry = Jv::Obj(out);
    let mut next = all;
    match idx {
        Some(i) => next[i] = entry.clone(),
        None => next.push(entry.clone()),
    }
    Ok(json!({ "next": list_text(next), "entry": entry.text() }))
}

// ── the unused question ─────────────────────────────────────────────────────

/// A number as it crossed: a JSON number, or the text of NaN / ±Infinity.
fn number(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => match s.as_str() {
            "Infinity" => f64::INFINITY,
            "-Infinity" => f64::NEG_INFINITY,
            _ => f64::NAN,
        },
        _ => f64::NAN,
    }
}

/// `[iso, Date.parse(iso), addMonths(iso, 6)]` of left, card changed, made.
fn stamps_of(v: &Value) -> Vec<(bool, f64, f64)> {
    match v {
        Value::Array(a) => a
            .iter()
            .map(|s| {
                let filled = s.get(0).and_then(Value::as_str).is_some_and(|t| !t.is_empty());
                (filled, number(s.get(1)), number(s.get(2)))
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// `lastUseOf(record, inHaus)`: the latest readable stamp (the first of equals).
fn last_use(stamps: &[(bool, f64, f64)], in_haus: bool) -> Option<usize> {
    if in_haus {
        return None;
    }
    let mut best: Option<usize> = None;
    for (i, (filled, ms, _)) in stamps.iter().enumerate() {
        if !filled || ms.is_nan() {
            continue;
        }
        best = match best {
            Some(b) if stamps[b].1 >= *ms => Some(b),
            _ => Some(i),
        };
    }
    best
}

/// `identityFor({kind, ref})` with both texts: the position of the place's
/// first binding when its identity is still in the list (else the page's).
pub(crate) fn speaker(here: &Here, kind: &[u16], place: &[u16]) -> Option<usize> {
    here.binding_for(kind, place).filter(|&b| here.record(&here.bindings[b].identity).is_some())
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Speaker { here, kind, place } => {
            // `kind && ref`; a value that is no text is no binding's.
            if !truthy(&kind) || !truthy(&place) {
                return Ok(Value::Null);
            }
            let (Some(kind), Some(place)) = (text_value(&kind), text_value(&place)) else { return Ok(Value::Null) };
            let here = Here::parse(&here)?;
            speaker(&here, &kind, &place).map_or(Value::Null, |b| json!(b))
        }
        Query::Item { here, ids, page, arrived, linked } => item(&Here::parse(&here)?, &ids, &page, arrived.as_ref(), &linked).value(),
        Query::Hidden { here } => {
            let here = Here::parse(&here)?;
            json!(here.records.iter().enumerate().filter(|(_, r)| r.hidden).map(|(i, _)| i).collect::<Vec<_>>())
        }
        Query::Markers { here, records, groups } => {
            let here = Here::parse(&here)?;
            let records: Vec<Record> = match records {
                Some(t) => match parse(&t, "the records")? {
                    Jv::Arr(a) => a.iter().map(Record::of).collect(),
                    _ => return Err(format("the records are no list")),
                },
                None => here.records.iter().filter(|r| r.hidden).cloned().collect(),
            };
            if records.is_empty() {
                return Ok(Value::Null);
            }
            let groups = groups_of(&groups);
            let markers: Vec<Jv> = records.iter().flat_map(|r| markers_of(&here, r, &groups)).map(Jv::Str).collect();
            if markers.is_empty() {
                Value::Null
            } else {
                json!(Jv::Arr(markers).text())
            }
        }
        Query::HiddenRow { here, row, groups } => json!(hidden_row(&Here::parse(&here)?, &parse(&row, "the row")?, &groups_of(&groups))?),
        Query::Kreis { here, group, page, tag, members } => kreis(&Here::parse(&here)?, &group, opt_u16(&page), opt_u16(&tag), &members).value(),
        Query::KreisId { here, me, page } => {
            let Some(me) = opt_u16(&me) else { return Ok(Value::Null) };
            if opt_u16(&page).as_ref() == Some(&me) {
                return Ok(Value::Null);
            }
            let here = Here::parse(&here)?;
            here.keys.iter().position(|(id, dev)| !here.is_active(id) && dev.as_ref() == Some(&me)).map_or(Value::Null, |i| json!(i))
        }
        Query::Place { here, identity, spaces } => {
            let Some(identity) = text_value(&identity).filter(|s| !s.is_empty()) else { return Ok(Value::Null) };
            let here = Here::parse(&here)?;
            let Some(record) = here.record(&identity) else { return Ok(Value::Null) };
            let binding = here.bindings.iter().position(|b| b.identity == identity && b.kind == u16s(HAUS_KIND));
            let spaces: Vec<(U16, bool)> = match &spaces {
                Value::Array(a) => a.iter().map(|s| (s.get("id").and_then(Value::as_str).map(u16s).unwrap_or_default(), s.get("named").is_some_and(truthy))).collect(),
                _ => Vec::new(),
            };
            let space = binding.and_then(|b| spaces.iter().position(|(id, _)| *id == here.bindings[b].place));
            let hidden = here.hidden_ids().iter().any(|h| **h == identity);
            let shown = space.is_some_and(|s| spaces[s].1) && !hidden;
            json!({ "record": record, "binding": binding, "space": space, "shown": shown })
        }
        Query::Conversation { here, id } => {
            let id = match id {
                Value::String(s) if !s.is_empty() => u16s(&s),
                // `id.lastIndexOf('@')` of an array finds an element; its slice is no identity's.
                Value::Null | Value::String(_) | Value::Array(_) => return Ok(Value::Null),
                Value::Bool(false) => return Ok(Value::Null),
                Value::Number(n) if n.as_f64() == Some(0.0) => return Ok(Value::Null),
                _ => return Err(CoreError::Refused(TYPE_ERROR)),
            };
            let Some(at) = last_index_of_at(&id).filter(|&at| at > 0) else { return Ok(Value::Null) };
            let here = Here::parse(&here)?;
            here.record(&id[at + 1..]).map_or(Value::Null, |i| json!(i))
        }
        Query::Back { active, listed } => json!(active.as_ref().is_some_and(|a| !a.is_empty()) && active_separated(&active, &listed)),
        Query::StandsWait { active, listed } => json!(active_separated(&active, &listed)),
        Query::MainOf { active, candidates } => {
            let Value::Array(c) = candidates else { return Err(format("the candidates are no list")) };
            let active = active.map_or(Value::Null, Value::String);
            c.iter()
                .position(|p| !p.get("separated").is_some_and(truthy) && p.get("id").cloned().unwrap_or(Value::Null) != active && p.get("stand").is_some_and(truthy))
                .map_or(Value::Null, |i| json!(i))
        }
        Query::StandsPlan { active, metas: m, stands, known } => {
            let m = metas(&m, "separated");
            let plan: Vec<Value> = stands
                .iter()
                .enumerate()
                .filter(|(_, id)| active.as_deref() != Some(id.as_str()))
                .map(|(i, id)| {
                    // `new Map(…)`: the last listing of an id counts.
                    let listed = m.iter().rev().find(|(mid, _)| mid.as_str() == Some(id.as_str())).map(|(_, s)| s.clone()).filter(|s| !s.is_null());
                    json!({ "stand": i, "separated": listed.unwrap_or_else(|| json!(known.contains(id))) })
                })
                .collect();
            json!(plan)
        }
        Query::Contacts { list, identity } => {
            let mut all = entries(&list)?;
            if truthy(&identity) {
                let id = text_value(&identity);
                all.retain(|c| id.is_some() && c.get("identityId").and_then(Jv::as_str) == id.as_deref());
            }
            json!(list_text(all))
        }
        Query::ContactSave { list, contact, order, own, now } => contact_save(&list, &contact, &order, &own, &now)?,
        Query::ContactRemove { list, identity, device } => {
            let all = entries(&list)?;
            let n = all.len();
            let next: Vec<Jv> = match (text_value(&identity), text_value(&device)) {
                (Some(i), Some(d)) => all.into_iter().filter(|c| !same_contact(c, &i, &d)).collect(),
                _ => all,
            };
            if next.len() == n { Value::Null } else { json!({ "next": list_text(next) }) }
        }
        Query::ContactForget { list, identity } => {
            let all = entries(&list)?;
            let n = all.len();
            let id = text_value(&identity);
            let next: Vec<Jv> = all.into_iter().filter(|c| id.is_none() || c.get("identityId").and_then(Jv::as_str) != id.as_deref()).collect();
            if next.len() == n { Value::Null } else { json!({ "next": list_text(next) }) }
        }
        Query::LastUse { stamps, in_haus } => last_use(&stamps_of(&stamps), truthy(&in_haus)).map_or(Value::Null, |i| json!(i)),
        Query::Due { here, now, stamps } => {
            let here = Here::parse(&here)?;
            let stamps: Vec<Vec<(bool, f64, f64)>> = match &stamps {
                Value::Array(a) => a.iter().map(stamps_of).collect(),
                _ => Vec::new(),
            };
            let haus = u16s(HAUS_KIND);
            let in_haus: Vec<&U16> = here.bindings.iter().filter(|b| b.kind == haus).map(|b| &b.identity).collect();
            for (i, r) in here.records.iter().enumerate() {
                if r.hidden || r.kept {
                    continue;
                }
                let own = stamps.get(i).map(Vec::as_slice).unwrap_or(&[]);
                let Some(since) = last_use(own, in_haus.contains(&&r.id)) else { continue };
                // `addMonths(since, 6) > now` (NaN is never later).
                if own[since].2 > now {
                    continue;
                }
                return Ok(json!({ "record": i, "stamp": since, "placed": r.left }));
            }
            Value::Null
        }
    })
}
