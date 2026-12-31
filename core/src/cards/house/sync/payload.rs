//! What a house sync carries to whom (`spaces-domain.ts`, 814/1274/1291/
//! 3404/3510bh), moved into the core (4007a; carried onto main by 4090): the full state of a house
//! (`buildSyncPayload`), cut to the guest list for a non-member of a listed
//! house and to nothing for anyone else (`syncPayloadForRecipient`,
//! `guestSyncPayload` with `GUEST_SYNC_FIELDS`, `spaceIsListed`), the pre-key
//! bundles per roster row (`memberBundleField` with `deviceBundlesField`),
//! and the reader of an incoming attachment-storage pointer
//! (`sanitizeAttachmentCloudFolder`).
//!
//! The rules in words:
//!
//! * The roster, the posts, the channels, the rooms, the reports, a child's
//!   configurations go through the recipient filters of [`super::audience`];
//!   a row of the roster carries a fixed set of members (local-only fields
//!   stay home), a member's reward ledger only to that member, its known
//!   guardians and my own devices (`mayReceiveChildData`, 3404).
//! * The removal tombstones go to a member (or a proven sibling device), the
//!   role delegations only to a recipient that is itself a roster row's own
//!   device id (the old rule, kept: a sibling device gets `[]`).
//! * A member (any proven device of one) gets the whole state; a non-member
//!   gets the guest list when the house is listed (`visibility` `"public"`),
//!   with `customRoles` `[]` and the version meta without the changer's name —
//!   and nothing at all when it is not listed.
//! * A roster row's bundle: my own entry (the page's identity or a further
//!   one) the fresh offer of exactly that identity, any other the bundle
//!   that arrived checked. Its other devices (at most 16 the proof lists,
//!   never the row's own id): for an entry of my account my own from the
//!   mirror and every sibling's from the account roster; for any other what
//!   arrived checked under exactly that id. JavaScript's `out[id] = …` is kept:
//!   `__proto__` writes nothing, a name the stored value only has from its
//!   prototype (`toString` on an object, `map` on a list, `length` on a
//!   string) counts as a key but leaves JSON.
//! * The attachment pointer passes only as a folder id (1–200 units) and up
//!   to 16 of the first 16 entries with a safe-integer position and a plain
//!   provider name (1–64 units), sorted by position; anything else is
//!   `undefined`.
//!
//! The lines drawn: this device's stores are the web's — the adapter reads
//! them first and hands them over (`appearance`, `imageRefs`, `me`,
//! `templates`, `timetable`, `holidays`, `configs`, `version`; a store value
//! that is a function crosses as the mark `{"\u0000f":1}`). Per roster row the
//! core asks `ownOffer(id)` (`null` = not mine, else the JSON text of
//! `ownBundleOffer(ownIdentityForDevice(id), loadLocalSignalBundle(id))`),
//! `rosterOffer(id)` (the JSON text of the account roster's checked offer, or
//! `null`) and `guardians(childId)`. Offers cross as text so their members
//! keep the order JavaScript wrote them in. `localChildDataAudience` and `answerSpaceSyncRequest`
//! (`space-sync-answer.ts`: find the house, build, send) stay web glue — a
//! store read with a function in it, and a send.

use serde_json::Value;

use super::ask::{arg_text, Ask, Run};
use super::audience;
use super::members::{self as mb, dot, elements, opt, same, truthy};
use super::{arg, text};
use crate::cards::house::js::{self as hjs, answer};
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// The ops of this part (`None` = not one of them).
pub fn run(_cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    let r = match op {
        "buildSyncPayload" => build_op(ask, m),
        "guestSyncPayload" => (|| -> Run<Value> {
            let full = arg(m, "full")?;
            let src = Full::of(full.as_ref())?;
            Ok(text(Jv::Obj(guest(&src)?)))
        })(),
        "spaceIsListed" => (|| -> Run<Value> { Ok(Value::Bool(listed(arg(m, "visibility")?.as_ref()))) })(),
        "syncPayloadForRecipient" => (|| -> Run<Value> {
            let (members, visibility, rec) = (arg(m, "members")?, arg(m, "visibility")?, arg(m, "recipientId")?);
            Ok(answer(verdict(members.as_ref(), visibility.as_ref(), rec.as_ref())?.map(Jv::s)))
        })(),
        "memberBundleField" => (|| -> Run<Value> {
            let (row, me) = (arg(m, "m")?, arg(m, "me")?);
            let mut o = Jv::obj();
            bundle_field(ask, row.as_ref(), me.as_ref(), &mut o)?;
            Ok(text(Jv::Obj(o)))
        })(),
        "sanitizeAttachmentCloudFolder" => (|| -> Run<Value> { Ok(answer(sanitize_folder(arg(m, "raw")?.as_ref())?)) })(),
        _ => return None,
    };
    Some(r)
}

/// `GUEST_SYNC_FIELDS` (1274) — THE POSITIVE LIST: what a non-member of a
/// listed house may get of its state.
///
/// A positive list, not a block list: a block list guards only the fields
/// someone thought of; the next field of the payload would leak quietly
/// (that is how the finding arose — timetable with the teacher's name, the
/// children's OGS and bus times, the succession, the rights matrix, the
/// payment state went to anyone who knew a house id). What is not here does
/// not go to a stranger, even when it is invented tomorrow; whoever opens a
/// field for guests adds it here and says why.
///
/// What is in it: the shop window a listed house shows anyway — the fields
/// the server publishes for it in the directory (name, description, tags,
/// founder, FSK, join requirement), the look, and the lists the recipient
/// filters have already cut to guest level (public channels, posts, rooms;
/// roster, tombstones and reports come out empty there). On purpose in:
/// `fskGrant` and `alIdGrant` (public key material, the value and the
/// founder's signature — without `fskGrant` a guest device stays at 18). On
/// purpose out: `visibility` (a private house that tells a stranger „I am
/// private" has said too much). The list holds only for a LISTED house
/// (step J): who decides is [`verdict`].
///
/// The web had `keyof SpaceSyncPayload` catch a typo here; nothing catches one
/// in the core: whoever adds a field checks its name against the payload.
pub const GUEST_SYNC_FIELDS: [&str; 22] = [
    "space_id",
    // the shop window
    "name", "description", "template", "color", "founderId", "tags", "appearance", "spaceImages",
    // already cut to guest level by the recipient filters
    "members", "removedMembers", "channels", "posts", "rooms", "reports",
    // which parts the house has, and whether public things may be reacted to
    "features", "restrictReactions",
    // the age rating (without it a guest stays at the strictest level)
    "fsk", "fskLevels", "fskGrant",
    // the house's public id (readable only with its signature)
    "alIdGrant",
    // what the founder asks for joining — made for the asker, before joining
    "joinIdentityRequirement",
];

/// `MAX_DEVICE_BUNDLES` (3510bh).
pub const MAX_DEVICE_BUNDLES: usize = 16;

/// The mark of a store value that was a function (`{"\u0000f":1}`).
fn is_fn_mark(v: Option<&Jv>) -> bool {
    match v {
        Some(Jv::Obj(o)) => o.len() == 1 && o.get("\u{0}f").is_some(),
        _ => false,
    }
}

/// The version meta of a payload: a value, or a function (truthy, but
/// absent from JSON).
#[derive(Clone)]
enum Version {
    Val(Jv),
    Fn,
}

/// A payload as the guest cut reads it: its members, and the version meta
/// apart (it may be a function).
struct Full {
    o: JsObject<Jv>,
    version: Option<Version>,
    /// `null`/`undefined` read throws; a primitive or a list has no member.
    plain: bool,
}

impl Full {
    fn of(v: Option<&Jv>) -> Run<Full> {
        match v {
            None | Some(Jv::Null) => Err(pjs_type_err().into()),
            Some(Jv::Obj(o)) => {
                let v = o.get("versionMeta");
                let version = if is_fn_mark(v) { Some(Version::Fn) } else { v.cloned().map(Version::Val) };
                Ok(Full { o: o.clone(), version, plain: true })
            }
            Some(_) => Ok(Full { o: JsObject::new(), version: None, plain: false }),
        }
    }
}

fn pjs_type_err() -> crate::viewmodel::CoreError {
    crate::cards::people::js::type_err()
}

/// `guestSyncPayload(full)`.
fn guest(full: &Full) -> Run<JsObject<Jv>> {
    let mut out = Jv::obj();
    if full.plain {
        for key in GUEST_SYNC_FIELDS {
            if let Some(v) = full.o.get(key) {
                out.set(key, v.clone());
            }
        }
    }
    out.set("customRoles", Jv::Arr(Vec::new()));
    match &full.version {
        Some(Version::Val(v)) if v.truthy() => {
            let mut meta = v.spread();
            meta.set("lastChangedBy", Jv::s(""));
            out.set("versionMeta", Jv::Obj(meta));
        }
        Some(Version::Fn) => {
            let mut meta = Jv::obj();
            meta.set("lastChangedBy", Jv::s(""));
            out.set("versionMeta", Jv::Obj(meta));
        }
        _ => {}
    }
    Ok(out)
}

/// `spaceIsListed(space)` on its `visibility`.
fn listed(visibility: Option<&Jv>) -> bool {
    !hjs::nullish(visibility) && visibility.is_some_and(|v| v.is_str("public"))
}

/// `syncPayloadForRecipient`'s decision: `"member"` (the whole state),
/// `"guest"` (the guest list) or `None` (nothing).
fn verdict(members: Option<&Jv>, visibility: Option<&Jv>, rec: Option<&Jv>) -> Run<Option<&'static str>> {
    if mb::is_member_device(members, rec)? {
        return Ok(Some("member"));
    }
    Ok(listed(visibility).then_some("guest"))
}

// ── the bundles of a roster row ────────────────────────────────────────────

const OBJECT_PROTO: [&str; 12] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];
const ARRAY_PROTO: [&str; 38] = [
    "at", "concat", "copyWithin", "fill", "find", "findIndex", "findLast", "findLastIndex", "lastIndexOf", "pop",
    "push", "reverse", "shift", "unshift", "slice", "sort", "splice", "includes", "indexOf", "join", "keys",
    "entries", "values", "forEach", "filter", "flat", "flatMap", "map", "every", "some", "reduce", "reduceRight",
    "toReversed", "toSorted", "toSpliced", "with", "toLocaleString", "toString",
];
const STRING_PROTO: [&str; 51] = [
    "anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith",
    "fontcolor", "fontsize", "fixed", "includes", "indexOf", "isWellFormed", "italics", "lastIndexOf", "link",
    "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll",
    "search", "slice", "small", "split", "strike", "sub", "substr", "substring", "sup", "startsWith", "toString",
    "toWellFormed", "trim", "trimStart", "trimLeft", "trimEnd", "trimRight", "toLocaleLowerCase",
    "toLocaleUpperCase", "toLowerCase", "toUpperCase", "valueOf", "constructor",
];
const NUMBER_PROTO: [&str; 6] = ["toExponential", "toFixed", "toPrecision", "toString", "valueOf", "toLocaleString"];
const BOOLEAN_PROTO: [&str; 2] = ["toString", "valueOf"];

/// `v?.[k]` on a parsed value, the prototype included: `Ok(None)` undefined,
/// `Some(None)` a function (truthy, absent from JSON), `Some(Some(x))` a value.
fn lookup(v: Option<&Jv>, k: &str) -> Run<Option<Option<Jv>>> {
    if hjs::nullish(v) {
        return Ok(None);
    }
    let own = dot(v, k)?;
    if own.is_some() {
        return Ok(Some(own));
    }
    let named = match v {
        Some(Jv::Obj(_)) => false,
        Some(Jv::Arr(_)) => ARRAY_PROTO.contains(&k),
        Some(Jv::Str(_)) => STRING_PROTO.contains(&k),
        Some(Jv::Num(_)) => NUMBER_PROTO.contains(&k),
        Some(Jv::Bool(_)) => BOOLEAN_PROTO.contains(&k),
        _ => false,
    };
    Ok((named || OBJECT_PROTO.contains(&k)).then_some(None))
}

/// The web's answer to `ownOffer(id)`: `None` = not mine, `Some(offer)` =
/// mine, with the offer of exactly that identity (`None` = it has none).
fn own_offer(ask: &mut Ask, id: Option<&Jv>) -> Option<Option<Jv>> {
    match id {
        Some(Jv::Str(s)) if !s.is_empty() => match ask.rule("ownOffer", vec![arg_text(id)])? {
            // The offer as JSON text, so its members keep their order.
            Value::String(t) => Some(Jv::parse(&t).filter(|v| *v != Jv::Null)),
            _ => None,
        },
        _ => None,
    }
}

/// `deviceBundlesField(m)`: the bundles of the entry's other devices (3510bh).
fn device_bundles(ask: &mut Ask, m: Option<&Jv>, me: Option<&Jv>) -> Run<Option<JsObject<Option<Jv>>>> {
    let devices = opt(dot(m, "memberDevices")?.as_ref(), "devices")?;
    let all: Vec<Jv> = match devices {
        None | Some(Jv::Null) => Vec::new(),
        d => elements(d.as_ref())?.clone(),
    };
    let own_id = dot(m, "deviceId")?;
    let mut listed: Vec<Jv> = Vec::new();
    for d in &all {
        let id = opt(Some(d), "deviceId")?;
        if let Some(Jv::Str(s)) = &id {
            if !s.is_empty() && !same(id.as_ref(), own_id.as_ref()) {
                listed.push(id.clone().unwrap());
            }
        }
    }
    listed.truncate(MAX_DEVICE_BUNDLES);
    if listed.is_empty() {
        return Ok(None);
    }
    let mut out: JsObject<Option<Jv>> = JsObject::new();
    let mut string_proto = false;
    let mine = truthy(me) && (same(own_id.as_ref(), me) || listed.iter().any(|id| same(Some(id), me)));
    for id in &listed {
        let key = lossy(id.as_str().unwrap_or(&[]));
        // `out["__proto__"] = x` sets the prototype: no member.
        let skip = key == "__proto__";
        if mine {
            if same(Some(id), me) {
                if let Some(Some(offer)) = own_offer(ask, Some(id)) {
                    if offer.truthy() && !skip {
                        out.set(&key, Some(offer));
                    }
                }
                continue;
            }
            if let Some(Value::String(t)) = ask.rule("rosterOffer", vec![arg_text(Some(id))]) {
                if let Some(offer) = Jv::parse(&t).filter(Jv::truthy) {
                    if !skip {
                        out.set(&key, Some(offer));
                    }
                }
            }
        } else {
            let bundles = dot(m, "deviceBundles")?;
            if skip && matches!(&bundles, Some(Jv::Str(s)) if !s.is_empty()) {
                // `out.__proto__ = String.prototype`: from here on its
                // read-only `length` makes `out.length = …` throw (strict code).
                string_proto = true;
            }
            if key == "length" && string_proto && lookup(bundles.as_ref(), &key)?.is_some_and(|v| v.as_ref().is_none_or(Jv::truthy)) {
                return Err(pjs_type_err().into());
            }
            match lookup(bundles.as_ref(), &key)? {
                Some(Some(v)) if v.truthy() && !skip => out.set(&key, Some(v)),
                Some(None) if !skip => out.set(&key, None),
                _ => {}
            }
        }
    }
    Ok((!out.is_empty()).then_some(out))
}

/// `memberBundleField(m)` (1291, 3301): `signalBundle` and `deviceBundles`
/// set on `o` in that order.
fn bundle_field(ask: &mut Ask, m: Option<&Jv>, me: Option<&Jv>, o: &mut JsObject<Jv>) -> Run<()> {
    let devices = device_bundles(ask, m, me)?;
    let id = dot(m, "deviceId")?;
    match own_offer(ask, id.as_ref()) {
        Some(offer) => {
            if let Some(b) = offer.filter(Jv::truthy) {
                o.set("signalBundle", b);
            }
        }
        None => {
            let b = dot(m, "signalBundle")?;
            if truthy(b.as_ref()) {
                o.set("signalBundle", b.unwrap());
            }
        }
    }
    if let Some(d) = devices {
        let mut out = Jv::obj();
        for (k, v) in d.iter() {
            if let Some(v) = v {
                out.set(k, v.clone());
            }
        }
        o.set("deviceBundles", Jv::Obj(out));
    }
    Ok(())
}

// ── the full state ─────────────────────────────────────────────────────────

/// `ALL_FEATURES_ON` (1170a, 2702).
fn all_features_on() -> Jv {
    let mut o = Jv::obj();
    for k in ["channels", "rooms", "tasks", "events", "news", "timetable", "absence", "customRoles", "fsk", "publicVisibility"] {
        o.set(k, Jv::Bool(true));
    }
    o.set("wishes", Jv::Bool(false));
    Jv::Obj(o)
}

/// `o.k = v` for a value read off a record (`undefined` stays out of JSON).
fn put(o: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    if let Some(v) = v {
        o.set(k, v);
    }
}

/// The members of `from` named in `keys`, read in order, onto a new object.
fn pick(from: &Jv, keys: &[&str]) -> Run<JsObject<Jv>> {
    let mut o = Jv::obj();
    for k in keys {
        put(&mut o, k, dot(Some(from), k)?);
    }
    Ok(o)
}

const CHANNEL_KEYS: [&str; 9] = ["id", "spaceId", "name", "isGlobal", "readRoles", "writeRoles", "public", "excludedMemberIds", "createdAt"];

fn channel_row(ch: &Jv) -> Run<Jv> {
    let mut o = pick(ch, &CHANNEL_KEYS)?;
    let (at, by) = mb::newest_post(ch)?;
    put(&mut o, "lastMessageTime", at);
    if truthy(by.as_ref()) {
        put(&mut o, "lastMessageBy", by);
    }
    Ok(Jv::Obj(o))
}

fn room_row(sr: &Jv) -> Run<Jv> {
    let mut o = pick(sr, &["id", "spaceId", "name", "creatorId", "moderatorId", "memberIds", "parentRoomId", "orgVisibility", "visibleRoles", "cloudFolderId", "cloudFolderSetAt"])?;
    let channels = dot(Some(sr), "channels")?;
    let rows = elements(channels.as_ref())?.iter().map(channel_row).collect::<Run<Vec<Jv>>>()?;
    o.set("channels", Jv::Arr(rows));
    put(&mut o, "createdAt", dot(Some(sr), "createdAt")?);
    Ok(Jv::Obj(o))
}

/// One roster row as it travels.
fn member_row(ask: &mut Ask, m: &Jv, rec: Option<&Jv>, members: Option<&Jv>, me: Option<&Jv>) -> Run<Jv> {
    let mut o = pick(m, &["deviceId", "displayName", "role"])?;
    o.set("roles", mb::role_list(m)?);
    put(&mut o, "joinedAt", dot(Some(m), "joinedAt")?);
    // 6177: the sign of life `lastSeen` no longer travels (Aras).
    let v = dot(Some(m), "updatedAt")?;
    if truthy(v.as_ref()) {
        put(&mut o, "updatedAt", v);
    }
    for (a, b) in [("wake", "wakeAt"), ("alId", "alIdAt")] {
        let x = dot(Some(m), a)?;
        if truthy(x.as_ref()) {
            let y = dot(Some(m), b)?;
            if truthy(y.as_ref()) {
                put(&mut o, a, x);
                put(&mut o, b, y);
            }
        }
    }
    let at = dot(Some(m), "displayNameAt")?;
    if truthy(at.as_ref()) {
        put(&mut o, "displayNameAt", at);
    }
    let awards = dot(Some(m), "rewardAwards")?;
    if truthy(opt(awards.as_ref(), "length")?.as_ref()) {
        let child = dot(Some(m), "deviceId")?;
        if audience::may_receive_child_data(ask, child.as_ref(), rec, members, me)? {
            put(&mut o, "rewardAwards", awards);
        }
    }
    for k in ["roleGrant", "memberDevices"] {
        let v = dot(Some(m), k)?;
        if truthy(v.as_ref()) {
            put(&mut o, k, v);
        }
    }
    bundle_field(ask, Some(m), me, &mut o)?;
    Ok(Jv::Obj(o))
}

/// `x?.length` truthy.
fn has_length(v: Option<&Jv>) -> Run<bool> {
    Ok(truthy(opt(v, "length")?.as_ref()))
}

/// The web's store values the adapter handed over.
struct Stores {
    appearance: Jv,
    image_refs: Jv,
    me: Option<Jv>,
    templates: Option<Jv>,
    timetable: Option<Jv>,
    holidays: Option<Jv>,
    configs: Option<Jv>,
    version: Option<Version>,
}

fn build_op(ask: &mut Ask, m: &mut Members) -> Run<Value> {
    let space = arg(m, "space")?;
    let rec = arg(m, "recipientId")?;
    let version = arg(m, "version")?;
    let st = Stores {
        // A function (an `Object.prototype` name as the house id) reads as `{}`.
        appearance: arg(m, "appearance")?.unwrap_or_else(|| Jv::Obj(Jv::obj())),
        image_refs: arg(m, "imageRefs")?.unwrap_or_else(|| Jv::Obj(Jv::obj())),
        me: arg(m, "me")?,
        templates: arg(m, "templates")?,
        timetable: arg(m, "timetable")?,
        holidays: arg(m, "holidays")?,
        configs: arg(m, "configs")?,
        version: if is_fn_mark(version.as_ref()) { Some(Version::Fn) } else { version.map(Version::Val) },
    };
    // Nothing goes out: `null` (the web function's own answer, not `undefined`).
    let out = build(ask, space.as_ref(), rec.as_ref(), st)?;
    Ok(text(out.map_or(Jv::Null, Jv::Obj)))
}

/// `buildSyncPayload(space, recipientId)`: the payload for the recipient, or
/// `None` (nothing goes out).
fn build(ask: &mut Ask, space: Option<&Jv>, rec: Option<&Jv>, st: Stores) -> Run<Option<JsObject<Jv>>> {
    let id = dot(space, "id")?;
    let app = Some(&st.appearance);
    let mut inline = Jv::obj();
    let icon = dot(app, "icon")?;
    if opt(icon.as_ref(), "type")?.is_some_and(|t| t.is_str("emoji")) {
        put(&mut inline, "icon", icon);
    }
    for k in ["banner", "textColor", "look"] {
        let v = dot(app, k)?;
        if truthy(v.as_ref()) {
            put(&mut inline, k, v);
        }
    }
    let refs = Some(&st.image_refs);
    let (ri, re) = (dot(refs, "icon")?, dot(refs, "emojiBundle")?);
    let images = if truthy(ri.as_ref()) || truthy(re.as_ref()) {
        let mut o = Jv::obj();
        put(&mut o, "icon", ri);
        put(&mut o, "emojiBundle", re);
        Some(Jv::Obj(o))
    } else {
        None
    };
    let me = st.me.as_ref();
    let members = dot(space, "members")?;
    let mem = members.as_ref();
    let g = |k: &str| dot(space, k);

    let mut full = Jv::obj();
    put(&mut full, "space_id", id);
    for k in ["name", "description", "template", "color", "founderId"] {
        put(&mut full, k, g(k)?);
    }
    let roster = audience::members(mem, rec)?;
    let mut rows = Vec::new();
    for row in elements(Some(&roster))? {
        rows.push(member_row(ask, row, rec, mem, me)?);
    }
    full.set("members", Jv::Arr(rows));
    let member = mb::is_member_device(mem, rec)?;
    let removed = if member { hjs::or(g("removedMembers")?.as_ref(), Jv::Arr(Vec::new())) } else { Jv::Arr(Vec::new()) };
    full.set("removedMembers", removed);
    // 4012ax: what this device deleted of the lists travels to members, so a
    // deletion no longer hangs on an earlier showing having arrived (only when
    // there is one — every older payload stays as it was).
    if member {
        let deleted = crate::cards::house::lists::deleted_ids(g("listDeletedIds")?.as_ref());
        if !deleted.is_empty() {
            full.set("listDeletedIds", Jv::Arr(deleted.into_iter().map(Jv::Str).collect()));
        }
    }
    // 5937: the plain fields' edit stamps travel to members (only when there
    // are any — every older payload stays as it was), so a sync takes a field
    // only with the newer edit of it (`line/stamps.rs`).
    if member {
        let stamps = g("fieldStamps")?;
        if matches!(&stamps, Some(Jv::Obj(o)) if !o.is_empty()) {
            put(&mut full, "fieldStamps", stamps);
        }
    }
    let channels = audience::channels(g("channels")?.as_ref(), rec, mem)?;
    full.set("channels", Jv::Arr(elements(Some(&channels))?.iter().map(channel_row).collect::<Run<Vec<Jv>>>()?));
    for k in ["customRoles", "roleMatrix", "alIdGrant"] {
        put(&mut full, k, g(k)?);
    }
    full.set("posts", audience::posts(g("posts")?.as_ref(), rec, mem)?);
    let rooms = audience::rooms(g("rooms")?.as_ref(), rec, mem, g("founderId")?.as_ref())?;
    full.set("rooms", Jv::Arr(elements(Some(&rooms))?.iter().map(room_row).collect::<Run<Vec<Jv>>>()?));
    full.set("tags", hjs::or(g("tags")?.as_ref(), Jv::Arr(Vec::new())));
    put(&mut full, "visibility", g("visibility")?);
    if !inline.is_empty() {
        full.set("appearance", Jv::Obj(inline));
    }
    put(&mut full, "spaceImages", images);
    full.set("paidUntil", hjs::or(g("paidUntil")?.as_ref(), Jv::Null));
    full.set("autoRenew", hjs::or(g("autoRenew")?.as_ref(), Jv::Bool(true)));
    put(&mut full, "payStatus", g("payStatus")?);
    full.set("features", hjs::or(g("features")?.as_ref(), all_features_on()));
    full.set("restrictReactions", hjs::or(g("restrictReactions")?.as_ref(), Jv::Bool(false)));
    full.set("fsk", hjs::or(g("fsk")?.as_ref(), Jv::Num(18.0)));
    let levels = g("fskLevels")?;
    if truthy(levels.as_ref()) {
        put(&mut full, "fskLevels", levels);
    }
    put(&mut full, "fskGrant", g("fskGrant")?);
    full.set("joinIdentityRequirement", hjs::or(g("joinIdentityRequirement")?.as_ref(), Jv::s("displayName")));
    full.set("reports", audience::reports(g("reports")?.as_ref(), rec, mem)?);
    put(&mut full, "taskTemplates", st.templates);
    put(&mut full, "timetableEntries", st.timetable);
    put(&mut full, "schoolHolidays", st.holidays);
    full.set("childScheduleConfigs", audience::child_configs(ask, st.configs.as_ref(), rec, mem, me)?);
    let gone = g("founderGoneAction")?.is_some_and(|v| v.is_str("dissolve"));
    full.set("founderGoneAction", Jv::s(if gone { "dissolve" } else { "transfer" }));
    full.set("attachmentCloudFolder", hjs::or(g("attachmentCloudFolder")?.as_ref(), Jv::Null));
    put(&mut full, "founderTransfer", g("founderTransfer")?);
    for k in ["founderTransferChain", "folderSharePolicies", "nodeGrants"] {
        let v = g(k)?;
        if has_length(v.as_ref())? {
            put(&mut full, k, v);
        }
    }
    let mut own_row = false;
    for row in mb::or_empty(mem)? {
        if same(dot(Some(&row), "deviceId")?.as_ref(), rec) {
            own_row = true;
            break;
        }
    }
    full.set("roleDelegations", if own_row { hjs::or(g("roleDelegations")?.as_ref(), Jv::Arr(Vec::new())) } else { Jv::Arr(Vec::new()) });
    if let Some(Version::Val(v)) = &st.version {
        full.set("versionMeta", v.clone());
    }

    match verdict(mem, g("visibility")?.as_ref(), rec)? {
        Some("member") => Ok(Some(full)),
        Some(_) => Ok(Some(guest(&Full { o: full, version: st.version, plain: true })?)),
        None => Ok(None),
    }
}

// ── the attachment-storage pointer ─────────────────────────────────────────

/// `Number.isSafeInteger(n)`.
fn safe_integer(n: f64) -> bool {
    n.is_finite() && n.trunc() == n && n.abs() <= 9_007_199_254_740_991.0
}

/// `sanitizeAttachmentCloudFolder(raw)`: `None` = `undefined`.
fn sanitize_folder(raw: Option<&Jv>) -> Run<Option<Jv>> {
    if !truthy(raw) || !hjs::is_object(raw) {
        return Ok(None);
    }
    let folder = dot(raw, "folderId")?;
    match &folder {
        Some(Jv::Str(s)) if !s.is_empty() && s.len() <= 200 => {}
        _ => return Ok(None),
    }
    let Some(Jv::Arr(list)) = dot(raw, "providers")? else { return Ok(None) };
    let mut providers: Vec<(f64, Jv)> = Vec::new();
    for q in list.iter().take(16) {
        if !q.truthy() {
            continue;
        }
        let Some(Jv::Num(pos)) = dot(Some(q), "position")? else { continue };
        if !safe_integer(pos) {
            continue;
        }
        let provider = dot(Some(q), "provider")?;
        match &provider {
            Some(Jv::Str(s)) if !s.is_empty() && s.len() <= 64 => providers.push((pos, provider.unwrap())),
            _ => continue,
        }
    }
    if providers.is_empty() {
        return Ok(None);
    }
    // `a.position - b.position` is a consistent order: any stable sort is V8's.
    providers.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let rows = providers
        .into_iter()
        .map(|(pos, provider)| {
            let mut o = Jv::obj();
            o.set("position", Jv::Num(pos));
            o.set("provider", provider);
            Jv::Obj(o)
        })
        .collect();
    let mut o = Jv::obj();
    put(&mut o, "folderId", folder);
    o.set("providers", Jv::Arr(rows));
    Ok(Some(Jv::Obj(o)))
}
