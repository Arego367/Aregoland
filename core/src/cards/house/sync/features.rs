//! A house's features and templates (`spaces-domain.ts`, 880/1140/1170a/
//! 1171a/1266/2996r/3306/3382cg/3399/4680b; moved into the core in 5329):
//! a member's wake wish (`memberWakePref`), the high role (`isHighRole`), an
//! event on the web (`isEventOnWeb`), a house's FSK levels
//! (`spaceFskLevels`), a feature set from its keys (`featuresFromKeys`,
//! `featuresWithProtection`), the templates — which one an id names, its
//! default features, which are offered, the roles it starts with
//! (`templateOf`, `templateFeatures`, `offeredTemplates`, `templateRoles`) —,
//! a house's global chat (`createGlobalChannel`) and whether switching a
//! feature off would hide content (`featureHasContent`).
//!
//! The rules in words:
//!
//! * A member's wake wish is its `wake` when that is `all`, `mentions` or
//!   `muted`, else `mentions` — an unknown member too (880).
//! * The high role is `admin`.
//! * An event is on the web only with both flags exactly `true`
//!   (`public` and `webPublic`, 3399).
//! * A house's FSK levels are its `fskLevels` when they name a known level,
//!   else the set from `fsk` upwards (no `fsk`: 18) (1140). An `fsk` that is
//!   no whole number is refused, as the FSK card refuses it.
//! * A feature set from keys: every feature off, the legacy keys
//!   (`channels`, `customRoles`) on, the named keys on; with protection
//!   `fsk` too (1266).
//! * The templates, in the picker's order: family, school, club, work,
//!   government, community, custom; an id that is none of them is custom.
//!   Family is not offered any more (3306). Family, school, club and work
//!   start with rooms on (2996r).
//! * School, club and work start with custom roles (4680b): their name key,
//!   colour and rights; the name's text and the role's id are the web's.
//! * The global chat: `ch-global-<house id>`, „Global", read by founder,
//!   admin and guest, written by founder and admin, public (1171a), created
//!   now, nothing unread.
//! * Switching a feature off hides content when the house has rooms, posts
//!   that are events, posts that are news or announcements, an FSK set
//!   beyond 18, public visibility — or, from the stores outside card 6,
//!   room tasks, timetable entries, absences or wishes. The legacy keys
//!   hide nothing (3382cg).
//!
//! The lines drawn: the texts (template names, role names) and the look
//! (icons, colours of the picker) stay on the web. The stores outside card 6
//! are asked in the batched way of [`ask`](super::ask): `roomTasks`,
//! `timetable`, `absences` (their counts) and `wishes` (whether there are
//! any), each with the house's id.

use serde_json::Value;

use super::super::js::{self as hjs, R};
use super::super::store::FEATURES;
use super::ask::{arg_text, Ask, Run};
use super::members::dot;
use super::{arg, text};
use crate::cards::app::fsk::{fsk_levels_from_floor, normalize_fsk_levels};
use crate::cards::people::js::{self as pjs, type_err, OBJECT_PROTOTYPE};
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The feature keys that are no switch any more (3382cg).
const LEGACY_FEATURE_KEYS: [&str; 2] = ["channels", "customRoles"];

/// The templates in the picker's order and the features each starts with
/// (beside `fsk` and the legacy keys).
const TEMPLATES: [(&str, &[&str]); 7] = [
    ("family", &["rooms", "tasks", "events", "absence", "news"]),
    ("school", &["rooms", "timetable", "tasks", "events", "news", "absence"]),
    ("club", &["rooms", "events", "tasks", "news", "absence"]),
    ("work", &["rooms", "tasks", "news", "absence"]),
    ("government", &["news", "events", "publicVisibility"]),
    ("community", &["news", "events", "publicVisibility"]),
    ("custom", &[]),
];

/// The template no longer offered (3306).
const NOT_OFFERED: &str = "family";

/// A custom role's rights, in the order a new role writes them.
const ROLE_RIGHTS: [&str; 16] = [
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
    "manageRoles",
    "moderateBlocks",
    "moderateWishes",
];

/// A template role: its name key, colour and the rights it holds.
type TemplateRole = (&'static str, &'static str, &'static [&'static str]);

/// The roles a template starts with (4680b).
const TEMPLATE_ROLES: [(&str, &[TemplateRole]); 3] = [
    (
        "school",
        &[
            ("templateRole_teacher", "blue", &["postNews", "createEvents", "reactNews", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "manageBookingSlots", "moderateCalls"]),
            ("templateRole_parent", "green", &["reactNews", "reportAbsence"]),
            ("templateRole_pupil", "amber", &["reactNews"]),
        ],
    ),
    (
        "club",
        &[
            ("templateRole_coach", "blue", &["postNews", "createEvents", "reactNews", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "moderateCalls"]),
            ("templateRole_member", "green", &["reactNews", "reportAbsence"]),
        ],
    ),
    (
        "work",
        &[
            ("templateRole_lead", "indigo", &["inviteMembers", "postNews", "createEvents", "reactNews", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "moderateCalls"]),
            ("templateRole_staff", "teal", &["reactNews", "reportAbsence"]),
        ],
    ),
];

/// The ops of this part (`None` = not one of them).
pub fn run(cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    match dispatch(cx, ask, op, m) {
        Ok(None) => None,
        Ok(Some(v)) => Some(Ok(v)),
        Err(e) => Some(Err(e.into())),
    }
}

fn dispatch(cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> R<Option<Value>> {
    Ok(Some(match op {
        "memberWakePref" => {
            let member = arg(m, "member")?;
            let wake = hjs::opt(member.as_ref(), "wake");
            text(Jv::s(super::super::line::wake::normalize(wake.as_ref())))
        }
        "isHighRole" => text(Jv::Bool(matches!(arg(m, "role")?, Some(r) if r.is_str("admin")))),
        "isEventOnWeb" => text(Jv::Bool(on_web(arg(m, "post")?.as_ref())?)),
        "spaceFskLevels" => text(levels_jv(levels(arg(m, "space")?.as_ref())?)),
        "featuresFromKeys" | "featuresWithProtection" => {
            let keys = arg(m, "keys")?;
            let keys = hjs::arr(keys.as_ref()).ok_or_else(|| CoreError::Format("house sync: `keys` is no list".into()))?;
            let mut f = features(op == "featuresWithProtection");
            for k in keys {
                hjs::assign(&mut f, &pjs::key_of(Some(k)), Jv::Bool(true))?;
            }
            text(f)
        }
        "templateOf" => text(Jv::s(template_of(arg(m, "template")?.as_ref()).0)),
        "templateFeatures" => {
            let mut f = features(true);
            for k in template_of(arg(m, "template")?.as_ref()).1 {
                hjs::assign(&mut f, k, Jv::Bool(true))?;
            }
            text(f)
        }
        "offeredTemplates" => text(Jv::Arr(TEMPLATES.iter().filter(|(id, _)| *id != NOT_OFFERED).map(|(id, _)| Jv::s(id)).collect())),
        "templateRoles" => text(Jv::Arr(template_roles(arg(m, "template")?.as_ref())?)),
        "createGlobalChannel" => text(global_channel(arg(m, "spaceId")?, cx.clock.now())),
        "featureHasContent" => {
            let (space, key) = (arg(m, "space")?, arg(m, "key")?);
            match has_content(ask, space.as_ref(), key.as_ref())? {
                Some(b) => text(Jv::Bool(b)),
                None => Value::Null,
            }
        }
        _ => return Ok(None),
    }))
}

/// `isEventOnWeb(post)` (3399, 4009bl): the web flag alone. Since 4009bl the
/// house appointment window's switch „Auf der Webseite zeigen" writes
/// `webPublic` without `public` — guests in the app still never see a house
/// appointment (Q803); an old post carries both and stays as it was.
fn on_web(post: Option<&Jv>) -> R<bool> {
    // The guest flag is still read: a post whose `public` getter would throw keeps throwing.
    let _ = pjs::prop(post, "public")?;
    Ok(matches!(pjs::prop(post, "webPublic")?, Some(Jv::Bool(true))))
}

/// `normalizeFskLevels(space.fskLevels) ?? fskLevelsFromFloor(space.fsk ?? 18)`.
pub fn levels(space: Option<&Jv>) -> R<Vec<i64>> {
    let set = dot(space, "fskLevels")?.map(|v| v.to_value()).unwrap_or(Value::Null);
    if let Some(l) = normalize_fsk_levels(&set) {
        return Ok(l);
    }
    match dot(space, "fsk")? {
        None | Some(Jv::Null) => Ok(fsk_levels_from_floor(18)),
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 => Ok(fsk_levels_from_floor(n as i64)),
        // The FSK card takes only a whole number as a floor.
        _ => Err(CoreError::Format("fsk: a floor is a whole number".into())),
    }
}

fn levels_jv(l: Vec<i64>) -> Jv {
    Jv::Arr(l.into_iter().map(|n| Jv::Num(n as f64)).collect())
}

/// Every feature off, the legacy keys on; with protection `fsk` on too.
fn features(protect: bool) -> Jv {
    let mut o = JsObject::new();
    for (k, _) in FEATURES {
        let on = LEGACY_FEATURE_KEYS.contains(&k) || (protect && k == "fsk");
        o.set(k, Jv::Bool(on));
    }
    Jv::Obj(o)
}

/// The template an id names (`TEMPLATES.find(t => t.id === id)`), else custom.
fn template_of(id: Option<&Jv>) -> (&'static str, &'static [&'static str]) {
    TEMPLATES.iter().copied().find(|(t, _)| matches!(id, Some(v) if v.is_str(t))).unwrap_or(TEMPLATES[TEMPLATES.len() - 1])
}

/// `(TEMPLATE_ROLES[template] ?? []).map(...)`: a name the record's prototype
/// answers is no list (TypeError).
fn template_roles(template: Option<&Jv>) -> R<Vec<Jv>> {
    let key = pjs::key_of(template);
    if OBJECT_PROTOTYPE.contains(&key.as_str()) {
        return Err(type_err());
    }
    let specs = TEMPLATE_ROLES.iter().find(|(t, _)| *t == key).map(|(_, r)| *r).unwrap_or(&[]);
    Ok(specs
        .iter()
        .map(|(name_key, color, rights)| {
            let mut p = JsObject::new();
            for r in ROLE_RIGHTS {
                p.set(r, if r == "visibleSettingsSections" { Jv::Arr(vec![]) } else { Jv::Bool(rights.contains(&r)) });
            }
            let mut o = JsObject::new();
            o.set("nameKey", Jv::s(name_key));
            o.set("color", Jv::s(color));
            o.set("permissions", Jv::Obj(p));
            Jv::Obj(o)
        })
        .collect())
}

/// `createGlobalChannel(spaceId)` at `now`.
fn global_channel(space_id: Option<Jv>, now: i64) -> Jv {
    let mut id = u16s("ch-global-");
    id.extend(hjs::string_of(space_id.as_ref()));
    let roles = |r: &[&str]| Jv::Arr(r.iter().map(|x| Jv::s(x)).collect());
    let mut o = JsObject::new();
    o.set("id", Jv::Str(id));
    if let Some(s) = space_id {
        o.set("spaceId", s);
    }
    o.set("name", Jv::s("Global"));
    o.set("isGlobal", Jv::Bool(true));
    o.set("readRoles", roles(&["founder", "admin", "guest"]));
    o.set("writeRoles", roles(&["founder", "admin"]));
    o.set("public", Jv::Bool(true));
    o.set("createdAt", Jv::s(&crate::transport::delivery::json::iso(now)));
    o.set("unreadCount", Jv::Num(0.0));
    Jv::Obj(o)
}

/// `(v ?? []).length > 0`.
fn has_length(v: Option<Jv>) -> R<bool> {
    let list = v.filter(|x| !matches!(x, Jv::Null)).unwrap_or(Jv::Arr(vec![]));
    Ok(match pjs::index(Some(&list), "length")? {
        None => false,
        n => pjs::number(n.as_ref()) > 0.0,
    })
}

/// `(space.posts ?? []).some(p => test(p.badge))`.
fn some_badge(space: Option<&Jv>, test: impl Fn(&Jv) -> bool) -> R<bool> {
    let posts = dot(space, "posts")?.filter(|x| !matches!(x, Jv::Null)).unwrap_or(Jv::Arr(vec![]));
    let Jv::Arr(posts) = posts else { return Err(type_err()) };
    for p in &posts {
        if let Some(b) = pjs::index(Some(p), "badge")? {
            if test(&b) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// A store outside card 6 asked with the house's id (stand-in: nothing).
fn store(ask: &mut Ask, space: Option<&Jv>, f: &str) -> R<Option<Value>> {
    let id = dot(space, "id")?;
    Ok(ask.rule(f, vec![arg_text(id.as_ref())]))
}

/// `featureHasContent(space, key)` — `None` for a key that is none.
fn has_content(ask: &mut Ask, space: Option<&Jv>, key: Option<&Jv>) -> R<Option<bool>> {
    let Some(Jv::Str(k)) = key else { return Ok(None) };
    let key = String::from_utf16_lossy(k);
    let count = |v: Option<Value>| v.is_some_and(|v| crate::js::js_number(&v) > 0.0);
    Ok(Some(match key.as_str() {
        "channels" | "customRoles" => false,
        "rooms" => has_length(dot(space, "rooms")?)?,
        "tasks" => count(store(ask, space, "roomTasks")?),
        "events" => some_badge(space, |b| b.is_str("event"))?,
        "news" => some_badge(space, |b| b.is_str("news") || b.is_str("announcement"))?,
        "timetable" => count(store(ask, space, "timetable")?),
        "absence" => count(store(ask, space, "absences")?),
        "fsk" => levels(space)?.iter().any(|&l| l != 18),
        "publicVisibility" => matches!(dot(space, "visibility")?, Some(v) if v.is_str("public")),
        "wishes" => store(ask, space, "wishes")?.is_some_and(|v| crate::js::truthy(Some(&v))),
        _ => return Ok(None),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(t: &str) -> Jv {
        Jv::from_value(&serde_json::from_str(t).unwrap())
    }

    #[test]
    fn a_store_that_holds_something_shows_content() {
        let space = obj(r#"{"id":"s1"}"#);
        for (key, f) in [("tasks", "roomTasks"), ("timetable", "timetable"), ("absence", "absences"), ("wishes", "wishes")] {
            let mut ask = Ask::new(None).unwrap();
            assert_eq!(has_content(&mut ask, Some(&space), Some(&Jv::s(key))).unwrap(), Some(false));
            let answer = if f == "wishes" { serde_json::json!(true) } else { serde_json::json!(2) };
            let key_text = serde_json::json!([f, "\"s1\""]).to_string();
            let mut ask = Ask::new(Some(serde_json::json!({ key_text: answer }))).unwrap();
            assert_eq!(has_content(&mut ask, Some(&space), Some(&Jv::s(key))).unwrap(), Some(true), "{key}");
        }
    }

    #[test]
    fn the_templates_offer_all_but_family() {
        assert_eq!(TEMPLATES.iter().filter(|(id, _)| *id != NOT_OFFERED).count(), 6);
        assert_eq!(template_of(Some(&Jv::s("Family"))).0, "custom");
    }
}
