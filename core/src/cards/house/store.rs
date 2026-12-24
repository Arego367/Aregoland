//! The houses `aregoland_spaces` (card 6 6.2, 6.64), moved into the core from
//! `src/app/lib/spaces-domain.ts` (3901b): the loader, the save, the two
//! migrations that run when the web file loads, the „seen" reports and the
//! own order of the houses.
//!
//! **The loader** (`loadSpaces`) reads the record past the web's shelf
//! (`localStorage.getItem`) and lifts every older form into today's, each
//! house as `{...house, <lifts>}` then the pay state, the succession fields
//! taken out:
//! * `fsk` 18 where none is stored; `posts`, `channels`, `reports` an empty
//!   list where none is; `rooms` from the old `subrooms`;
//! * an event without the web flag gets an explicit one (3399k: on the web
//!   only if it was a guest event of a public house);
//! * a member: the old child flag goes (3404), `joinedAt` from the house's
//!   `createdAt`, the role list from `role` with the old label `member` read
//!   as `guest`, the primary role derived (187i);
//! * a custom role: every right named, off unless stored (225e, 2912am, 2702);
//! * the features filled up „all on" (1170a, wishes off: 2702), `rooms` from
//!   the old `subrooms`;
//! * the join requirement `displayName` where none is stored (415);
//! * the pay state as the switched-off payment reads it (`ensureSpacePayState`
//!   with `PAY_ENFORCEMENT_ENABLED` false: active, no end, `autoRenew` kept);
//! * the succession fields of 1617 dropped, and the founder's last-seen
//!   stamp (6189: no device keeps when somebody was in a house).
//!
//! As in JavaScript, one stored house the lifts cannot read (a `null`, a
//! member list that is no list) makes the whole answer an empty list — the web
//! caught that throw and answered `[]`.
//!
//! What stays on the web: the change event after a save, the one-time removal
//! of `aregoland_space_anchor_claims` (a key the store door does not declare
//! any more; the migration removes it with the platform's own call).

use serde_json::{json, Value};

use super::js::{self, nullish, or, s, R};
use crate::cards::people::js::{self as pjs, prop, type_err};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `ALL_FEATURES_ON`, in its order.
pub const FEATURES: [(&str, bool); 11] = [
    ("channels", true),
    ("rooms", true),
    ("tasks", true),
    ("events", true),
    ("news", true),
    ("timetable", true),
    ("absence", true),
    ("customRoles", true),
    ("fsk", true),
    ("publicVisibility", true),
    ("wishes", false),
];

/// The rights of a custom role, in the order the loader writes them; `false`
/// where a stored right is missing. `visibleSettingsSections` is a list and
/// `moderateBlocks`/`moderateWishes` count only when exactly `true`.
const RIGHTS: [&str; 13] = [
    "inviteMembers",
    "removeMembers",
    "manageChats",
    "postNews",
    "createEvents",
    "reactNews",
    "viewSettings",
    "visibleSettingsSections",
    "manageSchedule",
    "reportAbsence",
    "viewAbsenceDetails",
    "manageBookingSlots",
    "moderateCalls",
];

/// `ERBFOLGE_ALTFELDER` (1617).
pub const SUCCESSION_FIELDS: [&str; 4] = ["heirOrder", "heirEligibility", "inactivitySuccessionDays", "founderDeletion"];

/// The founder's last-seen stamp, dropped on every load since 6189.
const FOUNDER_STAMP: &str = "founderLastSeen";

/// The house list as the app meant to store it (6904): a refused write waits on
/// the shelf and counts. Read past it, a member the founder had just taken in
/// was missing, and the next save, built on the older list, replaced the
/// shelved one — the member was lost for good.
fn spaces_text(cx: &Context) -> Option<String> {
    pjs::read(cx, &keys::AREGOLAND_SPACES)
}

// ── the loader ──────────────────────────────────────────────────────────────

/// `normalizeFeatures(value, ALL_FEATURES_ON)`.
pub fn features(value: Option<&Jv>) -> Jv {
    features_or(value, None)
}

/// `normalizeFeatures(value, fallback)`: a missing feature from `fallback`
/// (`ALL_FEATURES_ON` where none is given).
pub fn features_or(value: Option<&Jv>, fallback: Option<&Jv>) -> Jv {
    let v = |k: &str| js::opt(value, k);
    let mut o = JsObject::new();
    for (k, on) in FEATURES {
        let got = if k == "rooms" {
            let r = v("rooms");
            if nullish(r.as_ref()) { v("subrooms") } else { r }
        } else {
            v(k)
        };
        let fb = match fallback {
            None => Jv::Bool(on),
            // `fallback.k` — a missing one is `undefined`, which JSON leaves out.
            Some(f) => match js::opt(Some(f), k) {
                Some(x) => x,
                None => {
                    if nullish(got.as_ref()) {
                        continue;
                    }
                    Jv::Null
                }
            },
        };
        o.set(k, or(got.as_ref(), fb));
    }
    Jv::Obj(o)
}

/// `primaryRole(roles)`: founder > admin > the first other than guest > the
/// first > guest.
pub fn primary_role(roles: &[Jv]) -> Jv {
    for r in ["founder", "admin"] {
        if roles.iter().any(|x| x.is_str(r)) {
            return s(r);
        }
    }
    if let Some(c) = roles.iter().find(|x| !x.is_str("guest")) {
        return c.clone();
    }
    roles.first().cloned().unwrap_or_else(|| s("guest"))
}

/// The old label `member` is `guest`.
fn legacy(r: Jv) -> Jv {
    if r.is_str("member") { s("guest") } else { r }
}

/// `normalizeMemberRoles(member)` on the member's object.
pub fn normalize_roles(mut m: JsObject<Jv>) -> JsObject<Jv> {
    let roles: Vec<Jv> = match m.get("roles") {
        Some(Jv::Arr(a)) if !a.is_empty() => {
            // `Array.from(new Set(…))`: the first of each value stays.
            let mut out: Vec<Jv> = Vec::new();
            for r in a.iter().cloned().map(legacy) {
                if !out.iter().any(|x| js::same(x, &r)) {
                    out.push(r);
                }
            }
            out
        }
        _ => vec![legacy(or(m.get("role"), s("guest")))],
    };
    let primary = primary_role(&roles);
    m.set("roles", Jv::Arr(roles));
    m.set("role", primary);
    m
}

/// `migrateEventWebPublic(posts, visibility)`: `posts` must be a list; any
/// `null` in it throws.
fn event_web_flag(posts: Jv, visibility: Option<&Jv>) -> R<Jv> {
    let Jv::Arr(list) = &posts else { return Err(type_err()) };
    let mut any = false;
    for p in list {
        if pjs::is_text(prop(Some(p), "badge")?, "event") && prop(Some(p), "webPublic")?.is_none() {
            any = true;
        }
    }
    if !any {
        return Ok(posts);
    }
    let public_house = visibility.is_some_and(|v| v.is_str("public"));
    let out = list
        .iter()
        .map(|p| {
            if p.get("badge").is_some_and(|b| b.is_str("event")) && p.get("webPublic").is_none() {
                let on = matches!(p.get("public"), Some(Jv::Bool(true))) && public_house;
                pjs::with_member(p, "webPublic", Jv::Bool(on))
            } else {
                p.clone()
            }
        })
        .collect();
    Ok(Jv::Arr(out))
}

/// One stored house as the loader gives it; `Err` where JavaScript threw.
fn lift(h: &Jv) -> R<Jv> {
    let m = |k: &str| prop(Some(h), k).map(|v| v.cloned());
    let mut o = h.spread();
    o.set("fsk", or(m("fsk")?.as_ref(), Jv::Num(18.0)));
    let posts = or(m("posts")?.as_ref(), Jv::Arr(Vec::new()));
    o.set("posts", event_web_flag(posts, m("visibility")?.as_ref())?);
    o.set("channels", or(m("channels")?.as_ref(), Jv::Arr(Vec::new())));
    let rooms = m("rooms")?;
    let rooms = if nullish(rooms.as_ref()) { m("subrooms")? } else { rooms };
    o.set("rooms", or(rooms.as_ref(), Jv::Arr(Vec::new())));
    o.set("reports", or(m("reports")?.as_ref(), Jv::Arr(Vec::new())));

    let created = m("createdAt")?;
    let members = or(m("members")?.as_ref(), Jv::Arr(Vec::new()));
    let Jv::Arr(members) = members else { return Err(type_err()) };
    let mut lifted = Vec::with_capacity(members.len());
    for x in &members {
        // `({ is_child, ...m })` — destructuring `null` throws.
        if nullish(Some(x)) {
            return Err(type_err());
        }
        let mut one = js::rest(x, &["is_child"]);
        let joined = one.get("joinedAt").cloned();
        let joined = if nullish(joined.as_ref()) { created.clone() } else { joined };
        match joined {
            Some(v) => one.set("joinedAt", v),
            // `joinedAt: undefined` — JSON leaves the member out.
            None => {
                one.remove("joinedAt");
            }
        }
        lifted.push(Jv::Obj(normalize_roles(one)));
    }
    o.set("members", Jv::Arr(lifted));

    let roles = or(m("customRoles")?.as_ref(), Jv::Arr(Vec::new()));
    let Jv::Arr(roles) = roles else { return Err(type_err()) };
    let mut custom = Vec::with_capacity(roles.len());
    for cr in &roles {
        let perms = prop(Some(cr), "permissions")?.cloned();
        let p = |k: &str| if nullish(perms.as_ref()) { None } else { js::opt(perms.as_ref(), k) };
        let mut r = JsObject::new();
        for k in RIGHTS {
            let fallback = if k == "visibleSettingsSections" { Jv::Arr(Vec::new()) } else { Jv::Bool(false) };
            r.set(k, or(p(k).as_ref(), fallback));
        }
        r.set("manageRoles", or(p("manageRoles").as_ref(), Jv::Bool(false)));
        for k in ["moderateBlocks", "moderateWishes"] {
            r.set(k, Jv::Bool(matches!(p(k), Some(Jv::Bool(true)))));
        }
        custom.push(pjs::with_member(cr, "permissions", Jv::Obj(r)));
    }
    o.set("customRoles", Jv::Arr(custom));
    o.set("features", features(m("features")?.as_ref()));
    o.set("joinIdentityRequirement", or(m("joinIdentityRequirement")?.as_ref(), s("displayName")));

    // `ensureSpacePayState` with the payment switched off.
    o.set("paidUntil", Jv::Null);
    let renew = or(o.get("autoRenew"), Jv::Bool(true));
    o.set("autoRenew", renew);
    o.set("payStatus", s("active"));
    for k in SUCCESSION_FIELDS {
        o.remove(k);
    }
    o.remove(FOUNDER_STAMP);
    Ok(Jv::Obj(o))
}

/// `loadSpaces()`.
pub fn load(cx: &Context) -> Vec<Jv> {
    let raw = spaces_text(cx).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(list)) = pjs::parse_stored(&raw) else { return Vec::new() };
    list.iter().map(lift).collect::<R<Vec<Jv>>>().unwrap_or_default()
}

// ── the migrations at load ─────────────────────────────────────────────────

/// `migrateSpaceFeaturesV1()`: once per device, houses from before 1170a get
/// every feature on. The marker is written only when no throw came first.
fn migrate_features(cx: &Context) {
    if pjs::committed(cx, &keys::AREGOLAND_SPACE_FEATURES_INIT_V1_DONE).as_deref() == Some("1") {
        return;
    }
    if let Some(raw) = spaces_text(cx).filter(|r| !r.is_empty()) {
        let Some(mut spaces) = pjs::parse_stored(&raw) else { return };
        let mut changed = false;
        match &mut spaces {
            Jv::Arr(list) => {
                for h in list.iter_mut() {
                    match h {
                        Jv::Obj(o) => {
                            if !pjs::truthy(o.get("features")) {
                                o.set("features", features(None));
                                changed = true;
                            }
                        }
                        // A named member on an array: JSON does not show it.
                        Jv::Arr(_) => changed = true,
                        // `null.features` / a member set on a primitive throw.
                        _ => return,
                    }
                }
            }
            // A string's characters: a member set on a primitive throws.
            Jv::Str(t) if !t.is_empty() => return,
            Jv::Str(_) => {}
            _ => return,
        }
        if changed {
            pjs::write(cx, &keys::AREGOLAND_SPACES, &spaces.text());
        }
    }
    pjs::write(cx, &keys::AREGOLAND_SPACE_FEATURES_INIT_V1_DONE, "1");
}

/// `migrateErbfolgeRausV1()` without the old key's removal (the web's).
fn migrate_succession(cx: &Context) {
    let Some(raw) = spaces_text(cx).filter(|r| !r.is_empty()) else { return };
    let Some(Jv::Arr(mut list)) = pjs::parse_stored(&raw) else { return };
    let mut changed = false;
    for h in list.iter_mut() {
        if let Jv::Obj(o) = h {
            for k in SUCCESSION_FIELDS {
                if o.remove(k).is_some() {
                    changed = true;
                }
            }
        }
    }
    if changed {
        pjs::write(cx, &keys::AREGOLAND_SPACES, &Jv::Arr(list).text());
    }
}

// ── seen reports, own order ────────────────────────────────────────────────

/// `loadReportSeen()`: whatever JSON stands there, `{}` where it is none.
fn seen(cx: &Context) -> Jv {
    let raw = pjs::committed(cx, &keys::AREGOLAND_SPACE_REPORT_SEEN).unwrap_or_else(|| "{}".into());
    pjs::parse_stored(&raw).unwrap_or_else(|| Jv::Obj(JsObject::new()))
}

/// `applyOrder(spaces)` over the houses' ids: the positions in the new
/// order. A house id is `None` where it is `undefined`; `truthy[i]` is
/// whether house `i` itself is (`if (s)`).
pub fn order(cx: &Context, ids: &[Option<Jv>], truthy: &[bool]) -> Vec<usize> {
    let all: Vec<usize> = (0..ids.len()).collect();
    let raw = pjs::committed(cx, &keys::AREGOLAND_SPACES_ORDER).unwrap_or_else(|| "[]".into());
    let wanted: Vec<Jv> = match pjs::parse_stored(&raw) {
        Some(Jv::Arr(a)) if !a.is_empty() => a,
        Some(t @ Jv::Str(_)) if !matches!(&t, Jv::Str(u) if u.is_empty()) => t.iterate().unwrap_or_default(),
        // `null.length` throws, `{length: n}` is not iterable, anything else
        // has no length: the houses as they are.
        _ => return all,
    };
    // `new Map(spaces.map(s => [s.id, s]))`: a later house with the same id
    // takes the earlier one's place.
    let mut map: Vec<(Option<Jv>, usize)> = Vec::new();
    for (i, id) in ids.iter().enumerate() {
        let same = |k: &Option<Jv>| match (k, id) {
            (None, None) => true,
            (Some(a), Some(b)) => js::same(a, b),
            _ => false,
        };
        match map.iter_mut().find(|(k, _)| same(k)) {
            Some(slot) => slot.1 = i,
            None => map.push((id.clone(), i)),
        }
    }
    let mut out = Vec::with_capacity(ids.len());
    for w in &wanted {
        if let Some(at) = map.iter().position(|(k, _)| k.as_ref().is_some_and(|k| js::same(k, w))) {
            let i = map[at].1;
            if truthy.get(i).copied().unwrap_or(true) {
                out.push(i);
                map.remove(at);
            }
        }
    }
    out.extend(map.into_iter().map(|(_, i)| i));
    out
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        "spaces" => json!(Jv::Arr(load(cx)).text()),
        "features" => {
            let value = js::arg(m, "value")?;
            let fallback = js::arg(m, "fallback")?;
            json!(features_or(value.as_ref(), fallback.as_ref()).text())
        }
        "normalizeRoles" => {
            let member = js::need(m, "member")?;
            if nullish(Some(&member)) {
                return Err(type_err());
            }
            json!(Jv::Obj(normalize_roles(member.spread())).text())
        }
        "primaryRole" => {
            let roles = js::need(m, "roles")?;
            let Jv::Arr(roles) = roles else { return Err(super::bad("house store: `roles` is no list".into())) };
            json!(primary_role(&roles).text())
        }
        "eventWebFlag" => {
            // `null`: nothing to lift — the web hands back the same list.
            let posts = js::need(m, "posts")?;
            let visibility = js::arg(m, "visibility")?;
            let before = posts.text();
            let after = event_web_flag(posts, visibility.as_ref())?.text();
            if after == before { Value::Null } else { json!(after) }
        }
        // 4713e: is `peer` a fellow member of a house `me` is in (both in
        // the same stored roster, a proven sibling device counts)? The P2P
        // frame filter lets a co-member's house frames through.
        "coMember" => {
            let (peer, me) = (js::arg(m, "peer")?, js::arg(m, "me")?);
            let text = |v: &Option<Jv>| matches!(v, Some(Jv::Str(x)) if !x.is_empty());
            if !text(&peer) || !text(&me) || peer.as_ref().and_then(Jv::as_str) == me.as_ref().and_then(Jv::as_str) {
                return Ok(json!(false));
            }
            let mut found = false;
            for space in load(cx) {
                let members = js::opt(Some(&space), "members");
                if super::sync::members::is_member_device(members.as_ref(), peer.as_ref())?
                    && super::sync::members::is_member_device(members.as_ref(), me.as_ref())?
                {
                    found = true;
                    break;
                }
            }
            json!(found)
        }
        "seenAll" => json!(seen(cx).text()),
        "seen" => {
            let id = js::string(m, "id")?;
            let map = seen(cx);
            json!(matches!(pjs::index(Some(&map), &id)?, Some(Jv::Bool(true))))
        }
        "order" => {
            let ids = match js::need(m, "ids")? {
                Jv::Arr(a) => a.into_iter().map(|x| if is_undef_mark(&x) { None } else { Some(x) }).collect::<Vec<_>>(),
                _ => return Err(super::bad("house store: `ids` is no list".into())),
            };
            let truthy = match m.value("truthy") {
                Some(Value::Array(a)) => a.iter().map(|x| x.as_bool().unwrap_or(true)).collect(),
                _ => Vec::new(),
            };
            json!(order(cx, &ids, &truthy))
        }
        _ => return Err(super::unknown("store", op)),
    })
}

/// The adapter's mark of `undefined` in a list (`{"\u0000u":1}`).
pub fn is_undef_mark(v: &Jv) -> bool {
    matches!(v, Jv::Obj(o) if o.len() == 1 && o.contains("\u{0}u"))
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        // `saveSpaces(spaces)` — the change event is the web's.
        "save" => {
            let spaces = js::need(m, "spaces")?;
            json!(pjs::write(cx, &keys::AREGOLAND_SPACES, &spaces.text()))
        }
        // `migrateSpaceFeaturesV1()` / `migrateErbfolgeRausV1()` — the web
        // runs each where its file loads; without `only` both, in that order.
        "migrate" => {
            let only = m.opt_string("only").map_err(super::bad)?;
            if only.as_deref() != Some("succession") {
                migrate_features(cx);
            }
            if only.as_deref() != Some("features") {
                migrate_succession(cx);
            }
            Value::Null
        }
        "markSeen" => {
            let id = js::string(m, "id")?;
            let mut map = seen(cx);
            js::assign(&mut map, &id, Jv::Bool(true))?;
            pjs::write(cx, &keys::AREGOLAND_SPACE_REPORT_SEEN, &map.text());
            Value::Null
        }
        // `saveOrder(spaces)` — the ids as `JSON.stringify` made them.
        "saveOrder" => {
            let ids = js::need(m, "ids")?;
            pjs::write(cx, &keys::AREGOLAND_SPACES_ORDER, &ids.text());
            Value::Null
        }
        _ => return Err(super::unknown("store", op)),
    })
}

