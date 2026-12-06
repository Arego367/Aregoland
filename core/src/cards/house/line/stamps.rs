//! 5937 (6:P27): the house's plain fields carry their own change stamps.
//!
//! The house version is a counter for the WHOLE state, not a causal clock. The
//! founder edits the description while offline (v+1), an admin makes a chat
//! meanwhile (v+1, v+2 …); back online the admin's state is strictly newer,
//! and the full-sync merge took every plain field of it — the admin's old
//! description overwrote the founder's edit at the founder, and from there
//! everywhere (dev 5922f run 1: lost at B, C and, after a reload, at A).
//!
//! Now a device that changes one of these fields itself stamps it
//! (`Space.fieldStamps`, field → ISO time of the edit, travels to members in
//! the house sync), and a sync takes a field only when it carries the newer
//! edit of it:
//!
//! * both stamped: the later stamp wins; equal stamps fall back to the
//!   version decision (`fallbackTake`);
//! * only the incoming one stamped: it is an edit this device never saw — take;
//! * only the local one stamped: the sender never saw this device's edit —
//!   keep the local value;
//! * neither (houses from before the stamps): the version decision as before.
//!
//! A stamp from the future (a wrong clock, a forged packet) counts as `now`,
//! so it cannot pin a value against every later edit; a stamp that is no
//! well-formed ISO time counts as none. The sender's right to change the
//! field (`may(group)`, `spaceSyncSenderMay`) still comes first — a field it
//! may not change is never taken (`gated`, 3004).
//!
//! `ownNewer` says that a sync the version would have let win carried an
//! older value of a field this device edited later: the sender has not seen
//! that edit, and nobody would ever ask for it (the device took the sender's
//! version). The listener then counts one own change and shows its state to
//! the members.

use serde_json::Value;

use super::super::js::{self, R};
use super::super::sync::ask::{Ask, Run};
use super::super::sync::members::{dot, opt, truthy};
use super::gated::founder_gone_action;
use crate::cards::house::store;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;

/// The stamped fields and the right (`spaceSyncSenderMay`) each belongs to.
pub const STAMPED: [(&str, &str); 10] = [
    ("name", "identity"),
    ("description", "identity"),
    ("template", "identity"),
    ("color", "identity"),
    ("tags", "tags"),
    ("visibility", "visibility"),
    ("features", "features"),
    ("restrictReactions", "restrictReactions"),
    ("joinIdentityRequirement", "joinIdentity"),
    ("founderGoneAction", "founderGoneAction"),
];

/// The field's value in the form both sides compare (as `gated` does).
fn norm(field: &str, v: Option<&Jv>) -> String {
    let text_or = |fallback: &str| match v {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(fallback),
    };
    let j = match field {
        "template" => text_or("community"),
        "visibility" => text_or("private"),
        "joinIdentityRequirement" => text_or("displayName"),
        "tags" => match v {
            Some(a @ Jv::Arr(_)) => a.clone(),
            _ => Jv::Arr(Vec::new()),
        },
        "features" => store::features(v),
        "restrictReactions" => Jv::Bool(matches!(v, Some(Jv::Bool(true)))),
        "founderGoneAction" => founder_gone_action(v),
        _ => text_or(""),
    };
    j.text()
}

/// A well-formed stamp `YYYY-MM-DDTHH:MM:SS.sssZ` (what `toISOString` writes)
/// — the only form that orders as text.
pub fn stamp_ok(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 24 {
        return false;
    }
    b.iter().enumerate().all(|(i, c)| match i {
        4 | 7 => *c == b'-',
        10 => *c == b'T',
        13 | 16 => *c == b':',
        19 => *c == b'.',
        23 => *c == b'Z',
        _ => c.is_ascii_digit(),
    })
}

/// The stamp of `field` in `space.fieldStamps`, if well-formed.
fn stamp_of(space: Option<&Jv>, field: &str) -> R<Option<String>> {
    // 4014ag: a house this device does not hold yet (`local` undefined) has
    // no stamps — reading it with `dot` threw, and every first house sync to
    // a device without the house was dropped (a second own device, 6:P43).
    let stamps = opt(space, "fieldStamps")?;
    Ok(match stamps.as_ref().and_then(|s| s.get(field)) {
        Some(Jv::Str(u)) => Some(lossy(u)).filter(|s| stamp_ok(s)),
        _ => None,
    })
}

/// The well-formed stamps of a space, unknown keys dropped.
fn stamps_of(space: Option<&Jv>) -> R<Vec<(&'static str, String)>> {
    let mut out = Vec::new();
    for (f, _) in STAMPED {
        if let Some(s) = stamp_of(space, f)? {
            out.push((f, s));
        }
    }
    Ok(out)
}

fn stamps_value(list: &[(&str, String)]) -> Value {
    if list.is_empty() {
        return Value::Null;
    }
    let mut o = serde_json::Map::new();
    for (f, s) in list {
        o.insert((*f).to_string(), Value::String(s.clone()));
    }
    Value::Object(o)
}

fn now_of(args: Option<&Jv>) -> R<String> {
    Ok(match dot(args, "now")? {
        Some(Jv::Str(u)) => lossy(&u),
        _ => String::new(),
    })
}

/// `plainFieldStamps({before, after, now})`: the stamps `after` is stored
/// with — every stamped field whose value differs from `before` and that no
/// one stamped for this change gets `now`. `null` = none. Without `before`
/// (a new house) the stamps of `after` stay as they are.
pub fn run_stamp(m: &mut Members) -> Run<Value> {
    let args = js::arg(m, "args")?;
    Ok(stamp(args.as_ref())?)
}

pub fn stamp(args: Option<&Jv>) -> R<Value> {
    let before = dot(args, "before")?;
    let after = dot(args, "after")?;
    let now = now_of(args)?;
    let mut list = stamps_of(after.as_ref())?;
    if !truthy(before.as_ref()) || !stamp_ok(&now) {
        return Ok(stamps_value(&list));
    }
    for (f, _) in STAMPED {
        let changed = norm(f, opt(before.as_ref(), f)?.as_ref()) != norm(f, opt(after.as_ref(), f)?.as_ref());
        if !changed || stamp_of(before.as_ref(), f)? != stamp_of(after.as_ref(), f)? {
            continue;
        }
        list.retain(|(k, _)| *k != f);
        list.push((f, now.clone()));
    }
    Ok(stamps_value(&list))
}

/// The caller's `may(group)`; a missing answer counts as „may" until the web
/// has answered (the run is asked again).
fn may(ask: &mut Ask, group: &str) -> bool {
    match ask.rule("may", vec![Value::String(Jv::s(group).text())]) {
        Some(Value::Bool(b)) => b,
        Some(Value::Null) => false,
        Some(_) => true,
        None => true,
    }
}

/// `plainFieldsPick({local, incoming, fallbackTake, now})` → `{take, stamps,
/// ownNewer}`: the fields to take from the incoming sync, the stamps to store
/// with the result (`null` = none) and whether this device holds a newer own
/// edit the sender lacks (see the module text).
pub fn run_pick(ask: &mut Ask, m: &mut Members) -> Run<Value> {
    let args = js::arg(m, "args")?;
    Ok(pick(ask, args.as_ref())?)
}

pub fn pick(ask: &mut Ask, args: Option<&Jv>) -> R<Value> {
    let local = dot(args, "local")?;
    let incoming = dot(args, "incoming")?;
    let fallback = truthy(dot(args, "fallbackTake")?.as_ref());
    let now = now_of(args)?;
    let mut take = Vec::new();
    let mut list = stamps_of(local.as_ref())?;
    let mut own_newer = false;
    for (f, group) in STAMPED {
        if !may(ask, group) {
            continue;
        }
        let present = !matches!(opt(incoming.as_ref(), f)?, None | Some(Jv::Null));
        let li = stamp_of(local.as_ref(), f)?;
        // a stamp from the future counts as now
        let ii = stamp_of(incoming.as_ref(), f)?.map(|s| if stamp_ok(&now) && s > now { now.clone() } else { s });
        if !present {
            // a payload without the field says nothing about it; the
            // listener's own fallbacks apply as before
            if fallback {
                take.push(f);
            }
            continue;
        }
        let taken = match (&ii, &li) {
            (Some(i), Some(l)) => i > l || (i == l && fallback),
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => fallback,
        };
        if taken {
            take.push(f);
            list.retain(|(k, _)| *k != f);
            if let Some(i) = ii {
                list.push((f, i));
            }
            continue;
        }
        let differs = norm(f, opt(incoming.as_ref(), f)?.as_ref()) != norm(f, opt(local.as_ref(), f)?.as_ref());
        if fallback && differs && li.is_some() {
            own_newer = true;
        }
    }
    let mut out = serde_json::Map::new();
    out.insert("take".into(), Value::Array(take.into_iter().map(|f| Value::String(f.into())).collect()));
    out.insert("stamps".into(), stamps_value(&list));
    out.insert("ownNewer".into(), Value::Bool(own_newer));
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jv(t: &str) -> Jv {
        Jv::parse(t).expect("json")
    }

    fn pick_all_may(args: &str) -> Value {
        let mut ask = Ask::default();
        pick(&mut ask, Some(&jv(args))).expect("pick")
    }

    const OLD: &str = "2026-12-05T10:00:00.000Z";
    const NEW: &str = "2026-12-05T11:00:00.000Z";
    const NOW: &str = "2026-12-05T12:00:00.000Z";

    #[test]
    fn stamp_marks_a_changed_field_with_now() {
        let a = format!(r#"{{"before":{{"description":"a"}},"after":{{"description":"a 2"}},"now":"{NOW}"}}"#);
        let v = stamp(Some(&jv(&a))).unwrap();
        assert_eq!(v["description"], NOW);
        assert!(v.get("name").is_none());
    }

    #[test]
    fn stamp_keeps_a_stamp_the_change_brought() {
        let a = format!(r#"{{"before":{{"description":"a"}},"after":{{"description":"b","fieldStamps":{{"description":"{OLD}"}}}},"now":"{NOW}"}}"#);
        assert_eq!(stamp(Some(&jv(&a))).unwrap()["description"], OLD);
    }

    #[test]
    fn stamp_leaves_a_new_house_alone() {
        let a = format!(r#"{{"after":{{"description":"b"}},"now":"{NOW}"}}"#);
        assert_eq!(stamp(Some(&jv(&a))).unwrap(), Value::Null);
    }

    #[test]
    fn a_newer_sync_does_not_take_an_older_unedited_field() {
        // the founder's offline edit against the admin's strictly newer state
        let a = format!(r#"{{"local":{{"description":"x 2","fieldStamps":{{"description":"{NEW}"}}}},"incoming":{{"description":"x","name":"N"}},"fallbackTake":true,"now":"{NOW}"}}"#);
        let v = pick_all_may(&a);
        let take: Vec<&str> = v["take"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
        assert!(!take.contains(&"description"));
        assert!(take.contains(&"name"));
        assert_eq!(v["ownNewer"], true);
        assert_eq!(v["stamps"]["description"], NEW);
    }

    #[test]
    fn a_later_stamp_wins_also_on_a_not_newer_sync() {
        let a = format!(r#"{{"local":{{"description":"x","fieldStamps":{{"description":"{OLD}"}}}},"incoming":{{"description":"x 2","fieldStamps":{{"description":"{NEW}"}}}},"fallbackTake":false,"now":"{NOW}"}}"#);
        let v = pick_all_may(&a);
        assert_eq!(v["take"], serde_json::json!(["description"]));
        assert_eq!(v["stamps"]["description"], NEW);
        assert_eq!(v["ownNewer"], false);
    }

    #[test]
    fn unstamped_fields_follow_the_version_as_before() {
        let a = format!(r#"{{"local":{{"description":"x"}},"incoming":{{"description":"y"}},"fallbackTake":false,"now":"{NOW}"}}"#);
        assert_eq!(pick_all_may(&a)["take"], serde_json::json!([]));
        let b = format!(r#"{{"local":{{"description":"x"}},"incoming":{{"description":"y"}},"fallbackTake":true,"now":"{NOW}"}}"#);
        let v = pick_all_may(&b);
        assert!(v["take"].as_array().unwrap().iter().any(|x| x == "description"));
        assert_eq!(v["ownNewer"], false);
    }

    #[test]
    fn a_future_stamp_counts_as_now() {
        let a = format!(r#"{{"local":{{"description":"x"}},"incoming":{{"description":"y","fieldStamps":{{"description":"2099-01-01T00:00:00.000Z"}}}},"fallbackTake":true,"now":"{NOW}"}}"#);
        assert_eq!(pick_all_may(&a)["stamps"]["description"], NOW);
    }

    #[test]
    fn a_malformed_stamp_counts_as_none() {
        assert!(!stamp_ok("yesterday"));
        assert!(!stamp_ok("2026-12-05T11:00:00Z"));
        assert!(stamp_ok(NEW));
    }

    /// 4014ag (6:P43): the first house sync to a device that does not hold
    /// the house yet — `local` is undefined. It threw (`dot` on undefined) and
    /// the whole sync was dropped; now every present field is taken.
    #[test]
    fn pick_without_a_local_house_takes_the_incoming_fields() {
        let a = format!(r#"{{"incoming":{{"name":"P43 Haus","description":"d","fieldStamps":{{"name":"{OLD}"}}}},"fallbackTake":true,"now":"{NOW}"}}"#);
        let v = pick_all_may(&a);
        let take: Vec<&str> = v["take"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
        assert!(take.contains(&"name") && take.contains(&"description"));
        assert_eq!(v["stamps"]["name"], OLD);
        assert_eq!(v["ownNewer"], false);
        // the not-newer path without a local house reads it the same way
        let b = format!(r#"{{"incoming":{{"name":"x"}},"fallbackTake":false,"now":"{NOW}"}}"#);
        assert_eq!(pick_all_may(&b)["ownNewer"], false);
    }

    /// The same for the stamps of a change without `before` or `after`.
    #[test]
    fn stamp_without_a_house_is_none() {
        let a = format!(r#"{{"now":"{NOW}"}}"#);
        assert_eq!(stamp(Some(&jv(&a))).unwrap(), Value::Null);
    }
}
