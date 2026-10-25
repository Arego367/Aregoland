//! The Nest placements and their distribution (3835m; TS
//! `src/app/lib/nest/nest-placement-sync.ts`, `nest-distribution.ts`). Every
//! device announces its choice per area — `all` (holds and is a holder for
//! the others), `only-this` (holds, sends nothing out, is no holder),
//! `not-this` (pushes to the holders, then drops) — over the device sync; the
//! map `aregoland_nest_placements` keeps one entry per device,
//! last-write-wins by `updatedAt`. Only the owning device writes its own
//! entry. The send gate for the two metadata areas is card 0's
//! (`cards/app/nest_gate.rs`, start module), and so is [`placement_for`].
//!
//! What stays on the web: the identity, the roster and the cluster answer
//! (handed in), the change event, the sync engine's pot, the announcement.

use crate::cards::app::nest_gate::{area_for_pot, placement_for};
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::Context;

/// `loadMap`: the stored map; `{}` when absent, broken or no object
/// (an array stays — `typeof [] === "object"`).
pub fn load_map(cx: &Context) -> Jv {
    let raw = cx.store.get(&keys::AREGOLAND_NEST_PLACEMENTS).ok().flatten();
    let text = raw.map(|r| String::from_utf8_lossy(&r).into_owned()).unwrap_or_else(|| "{}".into());
    match Jv::parse(&text) {
        Some(v @ (Jv::Obj(_) | Jv::Arr(_))) => v,
        _ => Jv::Obj(Jv::obj()),
    }
}

/// `saveMap`: `false` when the store refused it.
fn save_map(cx: &Context, map: &Jv) -> bool {
    cx.store.put(&keys::AREGOLAND_NEST_PLACEMENTS, map.text().as_bytes()).is_ok()
}

/// `map[id]` (an array's members by index).
fn member<'a>(map: &'a Jv, id: &str) -> Option<&'a Jv> {
    match map {
        Jv::Obj(o) => o.get(id),
        Jv::Arr(a) => id.parse::<usize>().ok().filter(|i| i.to_string() == id).and_then(|i| a.get(i)),
        _ => None,
    }
}

/// `map[id] = v` — on an array a non-index member is lost by `JSON.stringify`.
fn set_member(map: &mut Jv, id: &str, v: Jv) {
    if let Jv::Obj(o) = map {
        o.set(id, v);
    }
}

/// `Object.keys(map)`.
fn keys_of(map: &Jv) -> Vec<String> {
    match map {
        Jv::Obj(o) => o.keys().map(str::to_string).collect(),
        Jv::Arr(a) => (0..a.len()).map(|i| i.to_string()).collect(),
        _ => Vec::new(),
    }
}

fn entry(own: &str, placements: Jv, at: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("deviceId", Jv::s(own));
    o.set("placements", placements);
    o.set("updatedAt", Jv::s(at));
    Jv::Obj(o)
}

/// `Date.parse` of a stamp: ISO only (the app writes `toISOString`).
fn stamp(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).map_or(f64::NAN, |m| m as f64),
        _ => f64::NAN,
    }
}

// ── reading ─────────────────────────────────────────────────────────────────

/// `getOwnPlacement`.
pub fn own_placement(cx: &Context, own: Option<&str>, area: &str) -> Jv {
    match own.filter(|o| !o.is_empty()) {
        Some(o) => placement_for(&load_map(cx), o, area),
        None => Jv::s("all"),
    }
}

/// `getNestKnownDeviceIds`: the roster, this device, every entry — once each.
pub fn known_ids(cx: &Context, own: Option<&str>, roster: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |id: &str| {
        if !out.iter().any(|x| x == id) {
            out.push(id.to_string());
        }
    };
    roster.iter().for_each(|id| add(id));
    if let Some(o) = own.filter(|o| !o.is_empty()) {
        add(o);
    }
    keys_of(&load_map(cx)).iter().for_each(|id| add(id));
    out
}

/// The pot's state: `Object.values(map)` after making sure of the own entry.
pub fn values(cx: &Context, own: Option<&str>, at: &str) -> Jv {
    ensure_self(cx, own, at);
    match load_map(cx) {
        Jv::Obj(o) => Jv::Arr(o.iter().map(|(_, v)| v.clone()).collect()),
        Jv::Arr(a) => Jv::Arr(a),
        _ => Jv::Arr(Vec::new()),
    }
}

// ── the own entry ───────────────────────────────────────────────────────────

/// `ensureSelf`: the own entry, made (as „all") when missing; none when no
/// identity or the store refused the new one.
pub fn ensure_self(cx: &Context, own: Option<&str>, at: &str) -> Option<Jv> {
    let own = own.filter(|o| !o.is_empty())?;
    let mut map = load_map(cx);
    if let Some(rec) = member(&map, own) {
        return Some(rec.clone());
    }
    let rec = entry(own, Jv::Obj(Jv::obj()), at);
    set_member(&mut map, own, rec.clone());
    // Nothing stored ⇒ nothing to announce (1409f).
    save_map(cx, &map).then_some(rec)
}

/// `setOwnPlacement`: `true` when the choice changed and was stored (the web
/// then tells the screens and announces).
pub fn set_own(cx: &Context, own: Option<&str>, area: &str, placement: &str, at: &str) -> bool {
    let Some(own) = own.filter(|o| !o.is_empty()) else { return false };
    let mut map = load_map(cx);
    let current = member(&map, own).and_then(|c| c.get("placements")).cloned().unwrap_or(Jv::Obj(Jv::obj()));
    let now = match current.get(area) {
        None | Some(Jv::Null) => Jv::s("all"),
        Some(v) => v.clone(),
    };
    if now.is_str(placement) {
        return false;
    }
    let mut placements = current.spread();
    placements.set(area, Jv::s(placement));
    set_member(&mut map, own, entry(own, Jv::Obj(placements), at));
    save_map(cx, &map)
}

// ── incoming entries ────────────────────────────────────────────────────────

/// `mergeRecord`: takes another device's entry by last-write-wins.
pub fn merge(cx: &Context, own: Option<&str>, record: &Jv) -> bool {
    let (Some(id), Some(at)) = (record.get("deviceId").filter(|v| v.truthy()), record.get("updatedAt").filter(|v| v.truthy())) else { return false };
    let placements = match record.get("placements") {
        Some(p @ (Jv::Obj(_) | Jv::Arr(_) | Jv::Null)) => p.clone(),
        _ => return false,
    };
    let id_text = match id {
        Jv::Str(s) => lossy(s),
        other => other.text(),
    };
    // The own entry is never overwritten from outside.
    if own.is_some_and(|o| o == id_text) {
        return false;
    }
    let incoming = stamp(Some(at));
    if !incoming.is_finite() {
        return false;
    }
    let mut map = load_map(cx);
    if let Some(existing) = member(&map, &id_text) {
        let prev = stamp(existing.get("updatedAt"));
        if prev.is_finite() && prev >= incoming {
            return false;
        }
    }
    let mut o = Jv::obj();
    o.set("deviceId", id.clone());
    o.set("placements", placements);
    o.set("updatedAt", at.clone());
    set_member(&mut map, &id_text, Jv::Obj(o));
    save_map(cx, &map)
}

/// `pruneUnlinked` once the cluster answered with this device listed: drops
/// the entries of devices not in it. `true` when something went (the web
/// tells the screens even if the write was refused, as before).
pub fn prune(cx: &Context, own: Option<&str>, allowed: &[String]) -> bool {
    let mut map = load_map(cx);
    let keep = |id: &str| allowed.iter().any(|a| a == id) || own.is_some_and(|o| !o.is_empty() && o == id);
    let changed = match &mut map {
        Jv::Obj(o) => {
            let before = o.len();
            o.retain(|k, _| keep(k));
            o.len() != before
        }
        // `delete arr[i]` leaves a hole, which `JSON.stringify` writes as null.
        Jv::Arr(a) => {
            let mut changed = false;
            for (i, v) in a.iter_mut().enumerate() {
                if !keep(&i.to_string()) {
                    *v = Jv::Null;
                    changed = true;
                }
            }
            changed
        }
        _ => false,
    };
    if changed {
        let _ = save_map(cx, &map);
    }
    changed
}

/// `forgetNestPlacement` (2958iv): drops a replaced device's entry, never the own.
pub fn forget(cx: &Context, own: Option<&str>, id: &str) -> bool {
    if id.is_empty() || own.is_some_and(|o| o == id) {
        return false;
    }
    let mut map = load_map(cx);
    let gone = match &mut map {
        Jv::Obj(o) => o.remove(id).is_some(),
        _ => false,
    };
    gone && save_map(cx, &map)
}

// ── distribution (pure, over a handed-in map) ───────────────────────────────

/// `holdsLocally`: `all` and `only-this` hold.
pub fn holds(p: &Jv) -> bool {
    p.is_str("all") || p.is_str("only-this")
}

/// `emits`: everything but `only-this` sends.
pub fn emits(p: &Jv) -> bool {
    !p.is_str("only-this")
}

/// `dropAfterPush`: only `not-this` drops after pushing.
pub fn drops(p: &Jv) -> bool {
    p.is_str("not-this")
}

/// `holderDeviceIds`: the known devices that chose `all` for the area.
pub fn holders(map: &Jv, area: &str, known: &[String]) -> Vec<String> {
    known.iter().filter(|id| placement_for(map, id, area).is_str("all")).cloned().collect()
}

/// `pushTargets`: the holders but this device.
pub fn targets(map: &Jv, area: &str, own: &str, known: &[String]) -> Vec<String> {
    holders(map, area, known).into_iter().filter(|id| id != own).collect()
}

/// `routingPlan`: what this device does with an area's data.
pub fn plan(map: &Jv, area: &str, own: &str, known: &[String]) -> Jv {
    let p = placement_for(map, own, area);
    let mut o = Jv::obj();
    // The TS literal's order: area, placement, hold, emit, drop, targets.
    o.set("area", Jv::s(area));
    o.set("placement", p.clone());
    o.set("hold", Jv::Bool(holds(&p)));
    o.set("emit", Jv::Bool(emits(&p)));
    o.set("drop", Jv::Bool(drops(&p)));
    o.set("targets", Jv::Arr(targets(map, area, own, known).iter().map(|t| Jv::s(t)).collect()));
    Jv::Obj(o)
}

/// `nestGateAreaForPot` (card 0's rule).
pub fn gate_area(pot: &str) -> Option<&'static str> {
    area_for_pot(pot)
}
