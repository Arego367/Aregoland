//! The Nest upload queue (card 10.22 ff., 2916c/d; TS
//! `src/app/lib/nest/nest-upload-queue.ts`): what this device still owes to
//! which Nest, and how far each upload stands there.
//!
//! ```text
//! aregoland_nest_upload_queue = JSON [ { hash, area, name, mime, sizeBytes, auto, drop,
//!                                        targets: { <nest address>: { uploadId?, full?, tries, lastTryAt? } },
//!                                        addedAt }, … ]          (at most 2000, the oldest fall out)
//! ```
//!
//! The bytes are not here — they lie in the local Nest store
//! (`nest-byte-store.ts`). A target is done when it is gone from `targets`;
//! an entry without targets is gone. Every save announces
//! `aregoland-nest-queue-changed` (the Nest cards show „Nest ist voll" and
//! how many files wait), also when the store refused it, as the web did.
//!
//! The changes the transport makes to one entry (`nest-byte-transport.ts`)
//! are actions of their own here — the target's state machine is the core's:
//! `dropTarget` (no longer a holder), `peerTried` (an own device over the
//! mesh), `uploadId` (resume point), `outcome` (an upload's end: ok, full,
//! rejected, interrupted/failed).
//!
//! The web code's coercions are kept: stored text that is no JSON, or no
//! list, reads as an empty queue; an entry counts only when it is truthy, has
//! a text `hash` and truthy `targets`. Writing into `targets` that are not an
//! object throws the `TypeError` strict-mode JavaScript threw (an array as
//! `targets` throws here too, where JavaScript set a member `JSON.stringify`
//! then dropped — a clone finding, kept).

use crate::doors::keys;
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::transport::sync::json::iso;
use crate::viewmodel::{Context, CoreError};

/// The event the Nest cards listen to.
pub const CHANGED: &str = "aregoland-nest-queue-changed";

/// At most this many entries; above it the oldest fall out (their bytes stay).
const CAP: usize = 2000;

/// One run over the queue: the answers' events.
pub struct Queue<'a> {
    cx: &'a Context,
    pub events: Vec<&'static str>,
}

/// `item && typeof item.hash === "string" && item.targets`.
fn counts(i: &Jv) -> bool {
    i.truthy() && matches!(i.get("hash"), Some(Jv::Str(_))) && i.get("targets").is_some_and(Jv::truthy)
}

/// `a === b` for the hash, which is a text on both sides.
fn same_hash(i: &Jv, hash: &str) -> bool {
    i.get("hash").is_some_and(|h| h.is_str(hash))
}

/// `t[k] = v` where `t` must be an object (strict mode).
fn targets_mut<'v>(item: &'v mut Jv, what: &str) -> Result<&'v mut crate::js::JsObject<Jv>, CoreError> {
    let Jv::Obj(o) = item else { return Err(type_error("item is no object")) };
    match o.get_mut("targets") {
        Some(Jv::Obj(t)) => Ok(t),
        Some(other) => Err(type_error(&format!("Cannot create property '{what}' on {}", kind_of(other)))),
        None => Err(type_error(&format!("Cannot set properties of undefined (setting '{what}')"))),
    }
}

fn kind_of(v: &Jv) -> &'static str {
    match v {
        Jv::Str(_) => "string",
        Jv::Num(_) => "number",
        Jv::Bool(_) => "boolean",
        Jv::Arr(_) => "array",
        _ => "value",
    }
}

/// `obj[k] = v` where `v` may be `undefined` (then `JSON.stringify` drops the
/// member — it is removed here).
fn assign(o: &mut crate::js::JsObject<Jv>, k: &str, v: Option<Jv>) {
    match v {
        Some(v) => o.set(k, v),
        None => {
            o.remove(k);
        }
    }
}

/// `a && b` (JavaScript's: the first falsy operand, else the last).
fn and(a: Option<&Jv>, b: Option<&Jv>) -> Option<Jv> {
    match a {
        Some(x) if x.truthy() => b.cloned(),
        other => other.cloned(),
    }
}

/// `a < b` for the `at` stamps (texts as the app writes them; anything else
/// as JavaScript's relational comparison of primitives).
fn less(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x < y,
        _ => {
            let n = |v: Option<&Jv>| match v {
                None => f64::NAN,
                Some(Jv::Null) => 0.0,
                Some(Jv::Bool(b)) => f64::from(u8::from(*b)),
                Some(Jv::Num(n)) => *n,
                Some(Jv::Str(s)) => {
                    let t = lossy(s);
                    let t = t.trim();
                    if t.is_empty() { 0.0 } else { t.parse().unwrap_or(f64::NAN) }
                }
                Some(_) => f64::NAN,
            };
            n(a) < n(b)
        }
    }
}

/// One upload's end at one Nest (`NestUploadOutcome`).
pub enum Outcome {
    Ok,
    /// The Nest said „voll", with its numbers (`NestFullInfo`).
    Full(Jv),
    /// It got other bytes than announced — start again.
    Rejected,
    /// Broke off or failed; resumes at the Nest's upload id.
    Other(Option<Jv>),
}

impl<'a> Queue<'a> {
    pub fn new(cx: &'a Context) -> Queue<'a> {
        Queue { cx, events: Vec::new() }
    }

    /// `loadNestQueue`: read with a refused write's shelf (`readLocal`).
    pub fn load(&self) -> Vec<Jv> {
        let Some(b) = self.cx.store.get(&keys::AREGOLAND_NEST_UPLOAD_QUEUE).ok().flatten() else { return Vec::new() };
        match Jv::parse(&String::from_utf8_lossy(&b)) {
            Some(Jv::Arr(a)) => a.into_iter().filter(counts).collect(),
            _ => Vec::new(),
        }
    }

    /// `saveNestQueue`: the newest 2000; announced whether the store took it or not.
    fn save(&mut self, mut items: Vec<Jv>) {
        if items.len() > CAP {
            items.drain(..items.len() - CAP);
        }
        let _ = self.cx.store.put(&keys::AREGOLAND_NEST_UPLOAD_QUEUE, Jv::Arr(items).text().as_bytes());
        self.events.push(CHANGED);
    }

    /// `enqueueNestUpload`: a new entry, or more Nest addresses for an entry
    /// that is there (its `drop` follows the newest offer, `auto` stays only
    /// while both say so).
    pub fn enqueue(&mut self, item: &Jv, urls: &[String]) -> Result<(), CoreError> {
        if urls.is_empty() {
            return Ok(());
        }
        let mut all = self.load();
        let hash = item.prop("hash")?.cloned();
        let at = all.iter().position(|i| match &hash {
            Some(h) => i.get("hash").is_some_and(|x| x.strict_eq(h)),
            None => false,
        });
        match at {
            Some(i) => {
                let existing = &mut all[i];
                {
                    let t = targets_mut(existing, urls.first().map(String::as_str).unwrap_or(""))?;
                    for u in urls {
                        // `??=`: a missing or `null` slot gets a fresh state.
                        if matches!(t.get(u), None | Some(Jv::Null)) {
                            t.set(u, tries_zero());
                        }
                    }
                }
                let auto = and(existing.get("auto"), item.get("auto"));
                let drop = item.get("drop").cloned();
                let Jv::Obj(o) = existing else { unreachable!("a counted entry is an object") };
                assign(o, "drop", drop);
                assign(o, "auto", auto);
            }
            None => {
                let mut targets = Jv::obj();
                for u in urls {
                    targets.set(u, tries_zero());
                }
                let mut out = item.spread();
                out.set("targets", Jv::Obj(targets));
                out.set("addedAt", Jv::s(&iso(self.cx.clock.now())));
                all.push(Jv::Obj(out));
            }
        }
        self.save(all);
        Ok(())
    }

    /// `updateNestQueueItem`: the entry read fresh, changed by `change`; it
    /// stays when `change` says so and it still has a target, else it goes.
    fn update(&mut self, hash: &str, change: impl FnOnce(&mut Jv) -> Result<bool, CoreError>) -> Result<(), CoreError> {
        let mut all = self.load();
        let Some(idx) = all.iter().position(|i| same_hash(i, hash)) else { return Ok(()) };
        let keep = change(&mut all[idx])?;
        let has_targets = match all[idx].get("targets") {
            Some(Jv::Obj(t)) => !t.is_empty(),
            Some(Jv::Arr(a)) => !a.is_empty(),
            Some(Jv::Str(s)) => !s.is_empty(),
            _ => false,
        };
        if !(keep && has_targets) {
            all.remove(idx);
        }
        self.save(all);
        Ok(())
    }

    /// `removeNestQueueItem`: the bytes are gone (or it is done everywhere).
    pub fn remove(&mut self, hash: &str) -> Result<(), CoreError> {
        self.update(hash, |_| Ok(false))
    }

    /// The address is no holder of the area any more: `delete targets[url]`.
    pub fn drop_target(&mut self, hash: &str, url: &str) -> Result<(), CoreError> {
        self.update(hash, |i| {
            delete(i, url)?;
            Ok(true)
        })
    }

    /// An own device over the mesh took it (`sent`) — done there; or not:
    /// one more try counted at `now`.
    pub fn peer_tried(&mut self, hash: &str, url: &str, sent: bool) -> Result<(), CoreError> {
        let now = iso(self.cx.clock.now());
        self.update(hash, |i| {
            if sent {
                delete(i, url)?;
            } else if let Some(t) = target_mut(i, url)? {
                bump(t)?;
                set_member(t, "lastTryAt", Jv::s(&now))?;
            }
            Ok(true)
        })
    }

    /// The Nest's upload id, to resume there.
    pub fn upload_id(&mut self, hash: &str, url: &str, id: Option<Jv>) -> Result<(), CoreError> {
        self.update(hash, |i| {
            if let Some(t) = target_mut(i, url)? {
                let Jv::Obj(o) = t else { return Err(type_error("Cannot create property 'uploadId'")) };
                assign(o, "uploadId", id);
            }
            Ok(true)
        })
    }

    /// One upload's end at `url`. „Voll" holds only while the Nest says it
    /// (2916d): every other answer lifts it.
    pub fn outcome(&mut self, hash: &str, url: &str, outcome: Outcome) -> Result<(), CoreError> {
        let now = iso(self.cx.clock.now());
        self.update(hash, |i| {
            if target_mut(i, url)?.is_none() {
                return Ok(true);
            }
            if matches!(outcome, Outcome::Ok) {
                delete(i, url)?;
                return Ok(true);
            }
            let t = target_mut(i, url)?.expect("looked up above");
            let Jv::Obj(o) = t else { return Err(type_error("Cannot create property 'lastTryAt'")) };
            o.set("lastTryAt", Jv::s(&now));
            if !matches!(outcome, Outcome::Full(_)) {
                o.remove("full");
            }
            match outcome {
                Outcome::Full(info) => {
                    let mut full = info.spread();
                    full.set("at", Jv::s(&now));
                    o.set("full", Jv::Obj(full));
                    o.set("uploadId", Jv::Null);
                }
                Outcome::Rejected => {
                    o.set("uploadId", Jv::Null);
                    bump(t)?;
                }
                Outcome::Other(id) => {
                    assign(o, "uploadId", id);
                    bump(t)?;
                }
                Outcome::Ok => unreachable!("handled above"),
            }
            Ok(true)
        })
    }

    /// `nestWaitingCount`: how many entries still owe something to `url`.
    pub fn waiting(&self, url: &str) -> usize {
        self.load().iter().filter(|i| i.get("targets").and_then(|t| t.get(url)).is_some_and(Jv::truthy)).count()
    }

    /// `nestFullReports`: the addresses that said „voll", each with its
    /// newest report — `[[url, full], …]` in the order a `Map` keeps.
    pub fn full_reports(&self) -> Result<Jv, CoreError> {
        let mut out: Vec<(String, Jv)> = Vec::new();
        for item in self.load() {
            let Some(Jv::Obj(targets)) = item.get("targets") else { continue };
            for (url, t) in targets.iter() {
                let Some(full) = t.prop("full")? else { continue };
                if !full.truthy() {
                    continue;
                }
                match out.iter_mut().find(|(u, _)| u == url) {
                    None => out.push((url.to_string(), full.clone())),
                    Some((_, have)) => {
                        if less(have.prop("at")?, full.prop("at")?) {
                            *have = full.clone();
                        }
                    }
                }
            }
        }
        Ok(Jv::Arr(out.into_iter().map(|(u, f)| Jv::Arr(vec![Jv::s(&u), f])).collect()))
    }
}

fn tries_zero() -> Jv {
    let mut t = Jv::obj();
    t.set("tries", Jv::Num(0.0));
    Jv::Obj(t)
}

/// `delete item.targets[url]`.
fn delete(item: &mut Jv, url: &str) -> Result<(), CoreError> {
    match item.get("targets") {
        Some(Jv::Obj(_)) => {
            targets_mut(item, url)?.remove(url);
            Ok(())
        }
        // `delete` on a primitive's or an array's missing member is a no-op.
        Some(Jv::Null) | None => Err(type_error(&format!("Cannot convert undefined or null to object (deleting '{url}')"))),
        Some(_) => Ok(()),
    }
}

/// `item.targets[url]` when it is truthy.
fn target_mut<'v>(item: &'v mut Jv, url: &str) -> Result<Option<&'v mut Jv>, CoreError> {
    match item.get("targets") {
        Some(Jv::Obj(_)) => Ok(targets_mut(item, url)?.get_mut(url).filter(|t| t.truthy())),
        Some(Jv::Null) | None => Err(type_error(&format!("Cannot read properties of undefined (reading '{url}')"))),
        Some(_) => Ok(None),
    }
}

/// `t.tries += 1` (a missing count becomes NaN, written as `null`).
fn bump(t: &mut Jv) -> Result<(), CoreError> {
    let Jv::Obj(o) = t else { return Err(type_error("Cannot create property 'tries'")) };
    let next = match o.get("tries") {
        Some(Jv::Num(n)) => Jv::Num(n + 1.0),
        Some(Jv::Str(s)) => {
            let mut s = s.clone();
            s.push(u16::from(b'1'));
            Jv::Str(s)
        }
        Some(Jv::Null) => Jv::Num(1.0),
        Some(Jv::Bool(b)) => Jv::Num(f64::from(u8::from(*b)) + 1.0),
        _ => Jv::Num(f64::NAN),
    };
    o.set("tries", next);
    Ok(())
}

fn set_member(t: &mut Jv, k: &str, v: Jv) -> Result<(), CoreError> {
    let Jv::Obj(o) = t else { return Err(type_error(&format!("Cannot create property '{k}'"))) };
    o.set(k, v);
    Ok(())
}
