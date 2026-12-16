//! The Welcome outbox's rules beside its stored text (5986d, card 0 §0.134.8):
//! what `mls/welcome-pending.ts` decided itself, asked through
//! `mls/welcome-travel.ts` (4351e/4354m).
//!
//! * **Which room travels** (`welcomeTravelTarget`): a pair room `a:b` that
//!   holds this device; the other device is the Welcome's target, never this
//!   device itself.
//! * **The pot id** (`welcomePotId`, `welcomePotSplit`): `<target>|<key>`, cut
//!   at the first bar.
//! * **The mirror** (`welcomeMirrorDiff`): a Welcome new or changed goes up, one
//!   no longer held goes away.
//! * **A sister's Welcome** (`welcomeAdoptShape`, `welcomeAdoptNewer`,
//!   `welcomeHeld`): taken only with a target that is not this device, a key
//!   and a Welcome text; over one held here only with a later epoch.
//! * **The Nest order** (`welcomeReceipt`, `welcomeOrder`): receipt
//!   `mls:<house>:<epoch>` (`Number(epoch) || 0`), the older epochs of the
//!   same house it replaces, its tombstone id `<target>|<receipt>`.

use super::js;
use super::roles::S;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 9] = [
    "welcomeTravelTarget",
    "welcomePotId",
    "welcomePotSplit",
    "welcomeMirrorDiff",
    "welcomeAdoptShape",
    "welcomeAdoptNewer",
    "welcomeHeld",
    "welcomeReceipt",
    "welcomeOrder",
];

fn text(v: &Option<Jv>) -> Option<&[u16]> {
    match v {
        Some(Jv::Str(s)) => Some(s),
        _ => None,
    }
}

fn truthy(v: &Option<Jv>) -> bool {
    v.as_ref().is_some_and(Jv::truthy)
}

fn s(u: &[u16]) -> Jv {
    Jv::Str(u.to_vec())
}

/// `welcomeTravelTarget(roomId, me)`.
pub fn travel_target(room: &[u16], me: &[u16]) -> Option<U16> {
    if me.is_empty() {
        return None;
    }
    let parts: Vec<&[u16]> = room.split(|c| *c == u16::from(b':')).collect();
    if parts.len() != 2 || !parts.iter().any(|p| *p == me) {
        return None;
    }
    let target = if parts[0] == me { parts[1] } else { parts[0] };
    if target.is_empty() || target == me {
        return None;
    }
    Some(target.to_vec())
}

/// `welcomePotSplit(potId, me)`: `{target, key}` or `None`.
pub fn pot_split(pot: &[u16], me: &[u16]) -> Option<Jv> {
    let cut = pot.iter().position(|c| *c == u16::from(b'|'))?;
    if me.is_empty() || cut == 0 {
        return None;
    }
    let mut o = Jv::obj();
    o.set("target", s(&pot[..cut]));
    o.set("key", s(&pot[cut + 1..]));
    Some(Jv::Obj(o))
}

fn pairs(v: &Option<Jv>) -> Vec<(Jv, Jv)> {
    match v {
        Some(Jv::Arr(a)) => a
            .iter()
            .map(|p| match p {
                Jv::Arr(x) => (x.first().cloned().unwrap_or(Jv::Null), x.get(1).cloned().unwrap_or(Jv::Null)),
                _ => (Jv::Null, Jv::Null),
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// `welcomeMirrorDiff(now, mirrored)`: `{upsert, remove}`.
pub fn mirror_diff(now: &Option<Jv>, mirrored: &Option<Jv>) -> Jv {
    let now = pairs(now);
    let was = pairs(mirrored);
    // `new Map(mirrored)`: the last entry of an id wins.
    let was_text = |id: &Jv| was.iter().rev().find(|(k, _)| k == id).map(|(_, t)| t.clone());
    let upsert: Vec<Jv> = now.iter().filter(|(id, t)| was_text(id).as_ref() != Some(t)).map(|(id, _)| id.clone()).collect();
    let remove: Vec<Jv> = was.iter().filter(|(id, _)| !now.iter().any(|(k, _)| k == id)).map(|(id, _)| id.clone()).collect();
    let mut o = Jv::obj();
    o.set("upsert", Jv::Arr(upsert));
    o.set("remove", Jv::Arr(remove));
    Jv::Obj(o)
}

/// `welcomeAdoptShape(me, w)`.
pub fn adopt_shape(me: &Option<Jv>, w: &Option<Jv>) -> bool {
    if !truthy(me) || !truthy(w) {
        return false;
    }
    let w = w.as_ref().expect("truthy");
    let target = w.get("target");
    let Some(Jv::Str(t)) = target else { return false };
    if t.is_empty() || Some(t.as_slice()) == text(me) {
        return false;
    }
    match w.get("key") {
        Some(Jv::Str(k)) if !k.is_empty() => {}
        _ => return false,
    }
    let Some(inner) = w.get("inner") else { return false };
    if !inner.truthy() || !matches!(inner, Jv::Obj(_) | Jv::Arr(_)) {
        return false;
    }
    matches!(inner.get("welcome"), Some(Jv::Str(x)) if !x.is_empty())
}

/// `i.inner?.epoch` of a held item.
fn epoch_of(item: &Jv) -> Option<&Jv> {
    match item.get("inner") {
        None | Some(Jv::Null) => None,
        Some(inner) => inner.get("epoch"),
    }
}

fn items(v: &Option<Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

/// `i.key === key`.
fn key_is(item: &Jv, key: &Option<Jv>) -> bool {
    pjs::same(item.get("key"), key.as_ref())
}

/// `welcomeAdoptNewer(items, key, epoch)`.
pub fn adopt_newer(list: &Option<Jv>, key: &Option<Jv>, epoch: &Option<Jv>) -> bool {
    match items(list).iter().find(|i| key_is(i, key)) {
        None => true,
        Some(here) => !(pjs::number(epoch_of(here)) >= pjs::number(epoch.as_ref())),
    }
}

/// `welcomeHeld(items, key[, {epoch}])`.
pub fn held(list: &Option<Jv>, key: &Option<Jv>, epoch: &Option<Jv>) -> bool {
    items(list).iter().any(|i| {
        key_is(i, key)
            && match epoch {
                None => true,
                Some(e) => pjs::number(epoch_of(i)) == pjs::number(e.get("epoch")),
            }
    })
}

/// `` `mls:${spaceId}:${Number(epoch) || 0}` ``.
pub fn receipt(space: Option<&Jv>, epoch: Option<&Jv>) -> U16 {
    let n = pjs::number(epoch);
    let n = if n.is_nan() || n == 0.0 { 0.0 } else { n };
    let mut out = u16s("mls:");
    out.extend(js::string_of(space));
    out.push(u16::from(b':'));
    out.extend(js::string_of(Some(&Jv::Num(n))));
    out
}

/// `welcomeOrder(target, inner, receipts)`.
pub fn order(target: &Option<Jv>, inner: &Option<Jv>, receipts: &Option<Jv>) -> Option<Jv> {
    if !truthy(target) {
        return None;
    }
    let inner = inner.as_ref().filter(|i| !matches!(i, Jv::Null))?;
    let space = inner.get("spaceId");
    if !space.is_some_and(Jv::truthy) {
        return None;
    }
    let mut prefix = u16s("mls:");
    prefix.extend(js::string_of(space));
    prefix.push(u16::from(b':'));
    let r = receipt(space, inner.get("epoch"));
    let list: Vec<&U16> = items(receipts).iter().filter_map(|x| match x {
        Jv::Str(s) => Some(s),
        _ => None,
    }).collect();
    let held = list.iter().any(|x| **x == r);
    let older: Vec<Jv> = list.iter().filter(|x| x.starts_with(&prefix) && ***x != r).map(|x| Jv::Str((*x).clone())).collect();
    let mut tomb = js::string_of(target.as_ref());
    tomb.push(u16::from(b'|'));
    tomb.extend(r.iter().copied());
    let mut o = Jv::obj();
    o.set("receipt", Jv::Str(r));
    o.set("held", Jv::Bool(held));
    o.set("older", Jv::Arr(older));
    o.set("tombstone", Jv::Str(tomb));
    Some(Jv::Obj(o))
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let empty: &[u16] = &[];
    Ok(match op {
        "welcomeTravelTarget" => {
            let (room, me) = (a("roomId")?, a("me")?);
            travel_target(text(&room).unwrap_or(empty), text(&me).unwrap_or(empty)).map(Jv::Str).or(Some(Jv::Null))
        }
        "welcomePotId" => {
            let (t, k) = (a("target")?, a("key")?);
            let mut out = js::string_of(t.as_ref());
            out.push(u16::from(b'|'));
            out.extend(js::string_of(k.as_ref()));
            Some(Jv::Str(out))
        }
        "welcomePotSplit" => {
            let (pot, me) = (a("potId")?, a("me")?);
            Some(pot_split(text(&pot).unwrap_or(empty), text(&me).unwrap_or(empty)).unwrap_or(Jv::Null))
        }
        "welcomeMirrorDiff" => {
            let (now, was) = (a("now")?, a("mirrored")?);
            Some(mirror_diff(&now, &was))
        }
        "welcomeAdoptShape" => {
            let (me, w) = (a("me")?, a("w")?);
            Some(Jv::Bool(adopt_shape(&me, &w)))
        }
        "welcomeAdoptNewer" => {
            let (list, key, epoch) = (a("items")?, a("key")?, a("epoch")?);
            Some(Jv::Bool(adopt_newer(&list, &key, &epoch)))
        }
        "welcomeHeld" => {
            let (list, key, epoch) = (a("items")?, a("key")?, a("epoch")?);
            Some(Jv::Bool(held(&list, &key, &epoch)))
        }
        "welcomeReceipt" => {
            let inner = a("inner")?;
            let inner = inner.as_ref();
            Some(Jv::Str(receipt(inner.and_then(|i| i.get("spaceId")), inner.and_then(|i| i.get("epoch")))))
        }
        "welcomeOrder" => {
            let (t, inner, receipts) = (a("target")?, a("inner")?, a("receipts")?);
            Some(order(&t, &inner, &receipts).unwrap_or(Jv::Null))
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}
