//! The device's MLS key packages (4930d), moved into the core from
//! `src/app/lib/mls/key-package.ts` (1216/379e/381/3301/4407). The packages
//! themselves are made by the core's MLS module and the texts stay in the
//! page's storage; what is decided here, on the stored texts:
//!
//! * **the private halves** (`aregoland_mls_private_packages`,
//!   `{byPublic: {public → private}}`): a half is found by its public form,
//!   taken once (the taking removes it and the public form leaves every own
//!   pool — a private half is spent once, whoever offered it), stored beside
//!   the others; of the halves in no own pool only the newest [`LOOSE_CAP`]
//!   stay (6943);
//! * **the own pool** offered in the id handshake: the stored list's texts
//!   (non-empty texts only), the single package of the 379e days as its
//!   start for the page's own pool (a further identity's pool has none, 3301),
//!   only packages whose private half is still here, [`POOL_TARGET`] of them —
//!   what is missing is made anew;
//! * **the learned packages** of other devices (`aregoland_mls_learned_keypackages`,
//!   device id → list, a single text of the 379e days read as a list of one):
//!   what a handshake brings is merged in (old first, no doubles, no empty
//!   text), at most [`LEARNED_CAP`] kept — the newest; an unchanged pool is
//!   not written (4407); an MLS add takes the oldest one (first in, first
//!   out) and a device without any is skipped.
//!
//! Stored texts are read and written as JavaScript's `JSON.parse` /
//! `JSON.stringify` do (member order included). A device id or public form
//! that names a member every JavaScript object has (`constructor`, …) is no
//! entry here — the web looked such a name up on the object's prototype.

use std::cell::RefCell;

use serde_json::{json, Value};

use super::gossip::bad;
use crate::transport::sync::json::array_index;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// `HANDSHAKE_POOL_TARGET`: unspent own packages offered at once.
pub const POOL_TARGET: f64 = 8.0;
/// `LEARNED_POOL_CAP`: learned packages kept per other device.
pub const LEARNED_CAP: usize = 32;
/// 6943: private halves kept that stand in no own pool. Such a half waits for
/// one answer: a package offered to a house's node (a new one every half hour
/// and after every start while this device is outside the group), a founding or
/// a handover under way. Nothing took back the ones nobody answered: ~2,200
/// stored characters each, 636,000 on one test device, a quarter of an
/// iPhone's whole key store.
pub const LOOSE_CAP: usize = 16;
/// `KEY_PACKAGE_BATCH_SIZE`: packages made at once when no count is asked.
pub const BATCH_SIZE: f64 = 20.0;

fn type_err() -> CoreError {
    crate::jsv::jv::type_error("key packages")
}

/// The learned store's last parse, by its text (4407: a handshake brings the
/// same pool again and again — one parse per new text, not per frame).
#[derive(Debug, Default)]
pub struct KeyPackages {
    learned: RefCell<Option<(String, Jv)>>,
}

fn text_arg(a: &Jv, k: &str) -> Option<String> {
    match a.get(k) {
        Some(Jv::Str(u)) => Some(lossy(u)),
        _ => None,
    }
}

fn non_empty_text(v: &Jv) -> bool {
    matches!(v, Jv::Str(u) if !u.is_empty())
}

// ── the private halves ──────────────────────────────────────────────────────

/// `readBag()`: `JSON.parse(text ?? '{}')`, a text that does not parse is an empty bag.
fn read_bag(text: Option<String>) -> Jv {
    let t = text.unwrap_or_else(|| "{}".into());
    Jv::parse(&t).unwrap_or_else(|| {
        let mut o = Jv::obj();
        o.set("byPublic", Jv::Obj(Jv::obj()));
        Jv::Obj(o)
    })
}

/// `bag.byPublic?.[pub] ?? null` (a bag of `null` throws as on the web).
fn peek(bag: &Jv, public: &str) -> Result<Jv, CoreError> {
    let by = match bag {
        Jv::Null => return Err(type_err()),
        Jv::Obj(o) => o.get("byPublic"),
        _ => None,
    };
    Ok(match by {
        Some(Jv::Obj(m)) => m.get(public).cloned().filter(|v| !matches!(v, Jv::Null)).unwrap_or(Jv::Null),
        // A list as the map: its elements by their index.
        Some(Jv::Arr(l)) => array_index(public).and_then(|i| l.get(i as usize)).cloned().unwrap_or(Jv::Null),
        _ => Jv::Null,
    })
}

/// `takePrivatePackage`: the half and the bag's new text (`null` = not written).
fn take(bag_text: Option<String>, public: &str) -> Result<Value, CoreError> {
    let mut bag = read_bag(bag_text);
    let half = peek(&bag, public)?;
    if !half.truthy() {
        return Ok(json!({ "half": half.to_value(), "bag": null }));
    }
    if let Jv::Obj(o) = &mut bag {
        match o.get_mut("byPublic") {
            Some(Jv::Obj(m)) => {
                m.remove(public);
            }
            // `delete list[i]` leaves a hole, which `JSON.stringify` writes as null.
            Some(Jv::Arr(l)) => {
                if let Some(slot) = array_index(public).and_then(|i| l.get_mut(i as usize)) {
                    *slot = Jv::Null;
                }
            }
            _ => {}
        }
    }
    Ok(json!({ "half": half.to_value(), "bag": bag.text() }))
}

/// 6943: the halves in no own pool beyond the newest [`LOOSE_CAP`] go; `true`
/// when some went. `pools` are the stored texts of every own pool. A bag keeps
/// its halves in the order they were stored, so the first ones are the oldest.
fn trim_loose(bag: &mut Jv, pools: Option<&Jv>) -> bool {
    let Some(Jv::Arr(pools)) = pools else { return false };
    let mut offered = std::collections::HashSet::new();
    for t in pools {
        let Jv::Str(u) = t else { continue };
        let text = lossy(u);
        match Jv::parse(&text) {
            Some(Jv::Arr(l)) => offered.extend(l.iter().filter_map(|p| match p {
                Jv::Str(u) => Some(lossy(u)),
                _ => None,
            })),
            // The single package of the 379e days is no JSON.
            _ => {
                offered.insert(text);
            }
        }
    }
    let Jv::Obj(o) = bag else { return false };
    let Some(Jv::Obj(m)) = o.get_mut("byPublic") else { return false };
    let loose: Vec<String> = m.keys().filter(|k| !offered.contains(*k)).map(str::to_string).collect();
    let over = loose.len().saturating_sub(LOOSE_CAP);
    for k in &loose[..over] {
        m.remove(k);
    }
    over > 0
}

/// `sweepPrivatePackages`: the bag's new text, `null` when nothing went.
fn sweep(bag_text: Option<String>, pools: Option<&Jv>) -> Value {
    let mut bag = read_bag(bag_text);
    if trim_loose(&mut bag, pools) {
        Value::String(bag.text())
    } else {
        Value::Null
    }
}

/// `storePrivatePackages`: the bag's new text.
fn store(bag_text: Option<String>, packages: Option<&Jv>, pools: Option<&Jv>) -> Result<String, CoreError> {
    let mut bag = read_bag(bag_text);
    // `for (const p of packages)`: a list by its elements, a text by its characters, else not iterable.
    let list: Vec<Jv> = match packages {
        Some(Jv::Arr(l)) => l.clone(),
        Some(Jv::Str(u)) => u.iter().map(|&c| Jv::Str(vec![c])).collect(),
        _ => return Err(type_err()),
    };
    match &mut bag {
        Jv::Obj(o) => {
            if !o.get("byPublic").is_some_and(Jv::truthy) {
                o.set("byPublic", Jv::Obj(Jv::obj()));
            }
            match o.get_mut("byPublic") {
                Some(Jv::Obj(m)) => {
                    for p in &list {
                        // `p.encodedPublic` of null throws; of a text or a number is undefined.
                        if matches!(p, Jv::Null) {
                            return Err(type_err());
                        }
                        let k = match p.get("encodedPublic") {
                            Some(Jv::Str(u)) => lossy(u),
                            Some(v) => crate::cards::people::js::key_of(Some(v)),
                            None => "undefined".into(),
                        };
                        // An undefined half is a member `JSON.stringify` leaves out.
                        match p.get("encodedPrivate") {
                            Some(v) => m.set(&k, v.clone()),
                            None => {
                                m.remove(&k);
                            }
                        }
                    }
                }
                // A list as the halves' map: its named members never reach the text.
                Some(Jv::Arr(_)) => {}
                _ => return Err(type_err()),
            }
        }
        // `bag.byPublic = {}` on a list: dropped by `JSON.stringify`.
        Jv::Arr(_) => {}
        _ => return Err(type_err()),
    }
    trim_loose(&mut bag, pools);
    Ok(bag.text())
}

// ── the own pool ────────────────────────────────────────────────────────────

/// `readHandshakePool(deviceId)`: `raw` the stored list, `legacy` the 379e
/// single package, `main` whether it is the page's own pool.
fn read_pool(raw: Option<String>, legacy: Option<String>, main: bool) -> Vec<Jv> {
    if let Some(r) = raw.filter(|r| !r.is_empty()) {
        match Jv::parse(&r) {
            Some(Jv::Arr(l)) => return l.into_iter().filter(non_empty_text).collect(),
            Some(_) => {}
            // `JSON.parse` threw: the catch gives nothing.
            None => return Vec::new(),
        }
    }
    if !main {
        return Vec::new();
    }
    match legacy.filter(|l| !l.is_empty()) {
        Some(l) => vec![Jv::s(&l)],
        None => Vec::new(),
    }
}

/// The pool's packages whose private half is still in the bag.
fn unspent(pool: Vec<Jv>, bag: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for p in pool {
        let k = match &p {
            Jv::Str(u) => lossy(u),
            _ => continue,
        };
        if !matches!(peek(bag, &k)?, Jv::Null) {
            out.push(p);
        }
    }
    Ok(out)
}

/// `pruneFromHandshakePool(public)`: the new text of the page's pool (`null`
/// = unchanged) and of each further identity's pool that held it, in the
/// order given; an identity pool that does not parse ends the walk (the web's
/// one `catch`).
fn prune(a: &Jv, public: &Jv) -> Value {
    let pool = read_pool(text_arg(a, "raw"), text_arg(a, "legacy"), true);
    let next: Vec<Jv> = pool.iter().filter(|p| !p.strict_eq(public)).cloned().collect();
    let main = if next.len() != pool.len() { Value::String(Jv::Arr(next).text()) } else { Value::Null };
    let mut writes = Vec::new();
    if let Some(Jv::Arr(others)) = a.get("others") {
        for o in others {
            let (Some(Jv::Str(k)), t) = (o.get("key"), o.get("text")) else { continue };
            let text = match t {
                Some(Jv::Str(u)) => lossy(u),
                _ => "[]".into(),
            };
            let Some(parsed) = Jv::parse(&text) else { break };
            if let Jv::Arr(l) = parsed {
                // `includes` is SameValueZero; for a text the same as `===`.
                if l.iter().any(|p| p.strict_eq(public)) {
                    let rest: Vec<Jv> = l.into_iter().filter(|p| !p.strict_eq(public)).collect();
                    writes.push(json!({ "key": lossy(k), "text": Jv::Arr(rest).text() }));
                }
            }
        }
    }
    json!({ "main": main, "others": writes })
}

// ── the learned packages ────────────────────────────────────────────────────

/// `readLearned()` on a text: each member a list of non-empty texts (a
/// single text of the 379e days a list of one, anything else dropped).
fn read_learned(text: &str) -> Jv {
    let mut out = Jv::obj();
    let entries: Vec<(String, Jv)> = match Jv::parse(text) {
        Some(Jv::Obj(o)) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        Some(Jv::Arr(l)) => l.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        Some(Jv::Str(u)) => u.iter().enumerate().map(|(i, &c)| (i.to_string(), Jv::Str(vec![c]))).collect(),
        _ => Vec::new(),
    };
    for (k, v) in entries {
        match v {
            Jv::Arr(l) => out.set(&k, Jv::Arr(l.into_iter().filter(non_empty_text).collect())),
            v @ Jv::Str(_) if non_empty_text(&v) => out.set(&k, Jv::Arr(vec![v])),
            _ => {}
        }
    }
    Jv::Obj(out)
}

impl KeyPackages {
    fn learned_of(&self, text: Option<String>) -> Jv {
        let t = text.unwrap_or_else(|| "{}".into());
        if let Some((raw, map)) = &*self.learned.borrow() {
            if *raw == t {
                return map.clone();
            }
        }
        let map = read_learned(&t);
        *self.learned.borrow_mut() = Some((t, map.clone()));
        map
    }

    fn remember(&self, text: &str, map: &Jv) {
        *self.learned.borrow_mut() = Some((text.to_string(), map.clone()));
    }

    /// `storeLearnedKeyPackages(peer, add)`: the store's new text, `null` when unchanged.
    ///
    /// 7095: what a device offers now IS its pool — it offers every package
    /// whose private half it still holds. A learned one it offers no more is
    /// spent; before, the lists were joined and the oldest was taken first, so a
    /// second founder (chrome's Testhaus, then edge's) added a device with the
    /// package the first one had used up, and its Welcome opened nothing.
    fn learn(&self, text: Option<String>, peer: Option<&Jv>, add: Option<&Jv>) -> Value {
        let Some(peer) = peer.filter(|p| p.truthy()) else { return Value::Null };
        let add = match add {
            Some(Jv::Arr(l)) if !l.is_empty() => l.clone(),
            // `before.concat(text)` takes a text as one element.
            Some(t @ Jv::Str(u)) if !u.is_empty() => vec![t.clone()],
            _ => return Value::Null,
        };
        let peer = crate::cards::people::js::key_of(Some(peer));
        let mut map = self.learned_of(text);
        let before: Vec<Jv> = match map.get(&peer) {
            Some(Jv::Arr(l)) => l.clone(),
            _ => Vec::new(),
        };
        let mut merged: Vec<Jv> = Vec::new();
        for kp in add.iter() {
            if !kp.truthy() || merged.iter().any(|m| same_value_zero(m, kp)) {
                continue;
            }
            merged.push(kp.clone());
        }
        let next: Vec<Jv> = merged.split_off(merged.len().saturating_sub(LEARNED_CAP));
        if next.len() == before.len() && next.iter().zip(&before).all(|(a, b)| a.strict_eq(b)) {
            return Value::Null;
        }
        if let Jv::Obj(o) = &mut map {
            o.set(&peer, Jv::Arr(next));
        }
        let out = map.text();
        self.remember(&out, &map);
        Value::String(out)
    }

    /// `fetchKeyPackageForUser(device)`: the oldest learned package and the store's new text.
    fn take_learned(&self, text: Option<String>, device: Option<&Jv>) -> Value {
        let device = crate::cards::people::js::key_of(device);
        let mut map = self.learned_of(text);
        let mut pool = match map.get(&device) {
            Some(Jv::Arr(l)) if !l.is_empty() => l.clone(),
            _ => return json!({ "kp": null, "text": null }),
        };
        let kp = pool.remove(0);
        if let Jv::Obj(o) = &mut map {
            if pool.is_empty() {
                o.remove(&device);
            } else {
                o.set(&device, Jv::Arr(pool));
            }
        }
        let out = map.text();
        self.remember(&out, &map);
        json!({ "kp": kp.to_value(), "text": out })
    }

    pub fn query(&self, v: &Value) -> Result<Value, CoreError> {
        let (q, mut m) = Members::tagged(v.clone(), "q", "key package question").map_err(bad)?;
        let a = m.string("a").map_err(bad)?;
        m.done().map_err(bad)?;
        let a = match Jv::parse(&a) {
            Some(v @ Jv::Obj(_)) => v,
            _ => return Err(bad("the arguments are no object".into())),
        };
        let public = |k: &str| match a.get(k) {
            Some(Jv::Str(u)) => lossy(u),
            Some(v) => crate::cards::people::js::key_of(Some(v)),
            None => "undefined".into(),
        };
        Ok(match q.as_str() {
            "peek" => peek(&read_bag(text_arg(&a, "bag")), &public("public"))?.to_value(),
            "take" => take(text_arg(&a, "bag"), &public("public"))?,
            "store" => Value::String(store(text_arg(&a, "bag"), a.get("packages"), a.get("pools"))?),
            "sweep" => sweep(text_arg(&a, "bag"), a.get("pools")),
            "offer" => {
                let main = a.get("main").is_some_and(Jv::truthy);
                let pool = read_pool(text_arg(&a, "raw"), text_arg(&a, "legacy"), main);
                let bag = read_bag(text_arg(&a, "bag"));
                let left = unspent(pool, &bag)?;
                let missing = POOL_TARGET - left.len() as f64;
                json!({ "pool": Jv::Arr(left).to_value(), "missing": missing })
            }
            "prune" => prune(&a, a.get("public").unwrap_or(&Jv::Null)),
            "learn" => self.learn(text_arg(&a, "text"), a.get("peer"), a.get("add")),
            "takeLearned" => self.take_learned(text_arg(&a, "text"), a.get("device")),
            "caps" => json!({ "target": POOL_TARGET as u64, "cap": LEARNED_CAP, "batch": BATCH_SIZE as u64, "loose": LOOSE_CAP }),
            other => return Err(bad(format!("kp: no question `{other}`"))),
        })
    }
}

/// `Set`'s SameValueZero for the values a store holds.
fn same_value_zero(a: &Jv, b: &Jv) -> bool {
    match (a, b) {
        (Jv::Num(x), Jv::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        (Jv::Obj(_), _) | (Jv::Arr(_), _) => false,
        _ => a.strict_eq(b),
    }
}
