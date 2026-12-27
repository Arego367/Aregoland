//! Which own device holds the bytes of which medium (3835bm; TS
//! `src/app/lib/media-holders.ts`, 1830; card 10 10.46).
//!
//! The chat mirror carries a message to every own device, the bytes only
//! live and large files not at all. A device that misses them needs to know
//! whom to ask: this pot. Each device keeps 64 buckets (FNV-1a over the id's
//! UTF-16 units); a bucket holds the ids whose full original that device
//! holds, and is written by that device alone — two devices never change the
//! same entry, and „newer wins" loses nothing.
//!
//! * **Write side**: noted at the store point, not by the screens. A stamp is
//!   always younger than the bucket's last (a clock that went back still
//!   moves forward). What does not lie in the store is not reported.
//! * **Remote side**: a sibling's bucket is taken only in its exact shape
//!   (whole bucket number in range, at most 20 000 ids of at most 64 units,
//!   each in this bucket, a readable stamp) and only when newer. This
//!   device's own buckets are never taken back from a sibling — what it
//!   holds, it knows itself.
//! * **Read side**: the holders of an id, without this device, and only
//!   devices of the account roster. An empty roster names nobody.
//! * **Reconcile**: own claims the media stores no longer hold go; what they
//!   hold unclaimed is claimed (from the attachment store at once, from the
//!   chat media store after a look at the bytes — that look is the web's).
//!
//! A stamp is read in the forms the app writes (ISO); another form counts as
//! unreadable — a sibling's bucket with it is refused, the closed side.

use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::transport::sync::json::{iso, parse_iso};
use crate::viewmodel::Context;

use super::index::js_string;

pub const BUCKETS: u32 = 64;
const MAX_IDS_PER_BUCKET: usize = 20_000;
const MAX_ID_LENGTH: usize = 64;

/// The names `in` finds on any object (`Object.prototype`).
const PROTOTYPE: [&str; 12] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `mediaHolderBucketOf`: FNV-1a over the UTF-16 units.
pub fn bucket_of(id: &str) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for u in id.encode_utf16() {
        h ^= u as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h % BUCKETS
}

fn key_of(device: &str, bucket: u32) -> String {
    format!("{device}|{bucket}")
}

thread_local! {
    /// The last text read and its parse (P10): every bubble without bytes asks
    /// for its holders every 4 s — without it, the whole list would be parsed
    /// again per bubble per tick. Valid while the stored text is the same.
    static LAST: std::cell::RefCell<Option<(Vec<u8>, crate::transport::sync::json::JsObject<Jv>)>> = const { std::cell::RefCell::new(None) };
}

/// `readStore`: the stored object, with a refused write waiting on the shelf
/// (6916: past it, the next note dropped the refused one); broken, missing or
/// not an object → empty.
fn read(cx: &Context) -> crate::transport::sync::json::JsObject<Jv> {
    let raw = match cx.store.get(&keys::AREGOLAND_MEDIA_HOLDERS) {
        Ok(Some(b)) if !b.is_empty() => b,
        _ => return Jv::obj(),
    };
    if let Some(hit) = LAST.with(|l| l.borrow().as_ref().filter(|(r, _)| *r == raw).map(|(_, o)| o.clone())) {
        return hit;
    }
    let parsed = match Jv::parse(&String::from_utf8_lossy(&raw)) {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    };
    LAST.with(|l| *l.borrow_mut() = Some((raw, parsed.clone())));
    parsed
}

/// `writeStore`: `false` = it does not lie there.
fn write(cx: &Context, store: &crate::transport::sync::json::JsObject<Jv>) -> bool {
    cx.store.put(&keys::AREGOLAND_MEDIA_HOLDERS, Jv::Obj(store.clone()).text().as_bytes()).is_ok()
}

fn ids_of(item: &Jv) -> Vec<Jv> {
    match item.get("ids") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// `nextStamp`: now, or one millisecond after the bucket's last when that is
/// not older than now.
fn next_stamp(prev: Option<&Jv>, now: i64) -> String {
    let before = match prev {
        Some(Jv::Str(s)) if !s.is_empty() => parse_iso(&lossy(s)),
        Some(p) if p.truthy() => None,
        _ => Some(0),
    };
    iso(match before {
        Some(b) if b >= now => b + 1,
        _ => now,
    })
}

fn bucket_jv(device: &str, bucket: u32, ids: Vec<Jv>, at: Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("deviceId", Jv::s(device));
    o.set("bucket", Jv::Num(bucket as f64));
    o.set("ids", Jv::Arr(ids));
    o.set("updatedAt", at);
    Jv::Obj(o)
}

/// `noteMediaHolding`: does this device hold `id`? `Some(bucket)` when the
/// stored text changed and the bucket is to be told to the siblings.
pub fn note(cx: &Context, me: Option<&str>, id: &str, held: bool, now: i64) -> Option<u32> {
    let me = me.filter(|m| !m.is_empty())?;
    let mut store = read(cx);
    let bucket = note_in(&mut store, me, id, held, now)?;
    // Does not lie there → nothing reported that is not true (P16).
    write(cx, &store).then_some(bucket)
}

/// One note on the store in memory: `Some(bucket)` when the bucket changed.
fn note_in(store: &mut crate::transport::sync::json::JsObject<Jv>, me: &str, id: &str, held: bool, now: i64) -> Option<u32> {
    if id.is_empty() || units(id) > MAX_ID_LENGTH {
        return None;
    }
    let bucket = bucket_of(id);
    let key = key_of(me, bucket);
    let cur = store.get(&key).cloned();
    let ids = cur.as_ref().map(ids_of).unwrap_or_default();
    let has = ids.iter().any(|x| x.is_str(id));
    if has == held {
        return None;
    }
    let ids: Vec<Jv> = if held { ids.into_iter().chain([Jv::s(id)]).collect() } else { ids.into_iter().filter(|x| !x.is_str(id)).collect() };
    let at = next_stamp(cur.as_ref().and_then(|c| c.get("updatedAt")), now);
    store.set(&key, bucket_jv(me, bucket, ids, Jv::s(&at)));
    Some(bucket)
}

/// 5441: many notes at once (the start reconcile) — one read, one write. The
/// changed buckets, each once in first-change order; empty when nothing
/// changed or the store did not take the write (P16).
pub fn note_many(cx: &Context, me: Option<&str>, notes: &[(String, bool)], now: i64) -> Vec<u32> {
    let Some(me) = me.filter(|m| !m.is_empty()) else { return Vec::new() };
    let mut store = read(cx);
    let mut changed: Vec<u32> = Vec::new();
    for (id, held) in notes {
        if let Some(b) = note_in(&mut store, me, id, *held, now) {
            if !changed.contains(&b) {
                changed.push(b);
            }
        }
    }
    if changed.is_empty() || !write(cx, &store) {
        return Vec::new();
    }
    changed
}

/// This device's buckets `buckets`, for the siblings (`flushMediaHolders`).
pub fn own(cx: &Context, me: &str, buckets: &[u32]) -> Vec<Jv> {
    let store = read(cx);
    buckets.iter().filter_map(|b| store.get(&key_of(me, *b)).cloned()).collect()
}

/// `normalize`: a sibling's bucket in its exact shape, or `None`.
pub fn normalize(item: &Jv) -> Option<Jv> {
    let Jv::Obj(_) = item else { return None };
    let device = match item.get("deviceId") {
        Some(Jv::Str(s)) if !s.is_empty() => lossy(s),
        _ => return None,
    };
    let bucket = match item.get("bucket") {
        Some(Jv::Num(n)) if n.fract() == 0.0 && *n >= 0.0 && *n < BUCKETS as f64 => *n as u32,
        _ => return None,
    };
    let Some(Jv::Arr(ids)) = item.get("ids") else { return None };
    if ids.len() > MAX_IDS_PER_BUCKET {
        return None;
    }
    let at = match item.get("updatedAt") {
        Some(Jv::Str(s)) if parse_iso(&lossy(s)).is_some() => Jv::Str(s.clone()),
        _ => return None,
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let Jv::Str(s) = id else { return None };
        if s.is_empty() || s.len() > MAX_ID_LENGTH {
            return None;
        }
        // A bucket holds only what falls into it — else the search never finds it.
        if bucket_of(&lossy(s)) != bucket {
            return None;
        }
        out.push(id.clone());
    }
    Some(bucket_jv(&device, bucket, out, at))
}

/// `idOf`: `<device>|<bucket>` as JavaScript prints both, `""` without a device.
pub fn id_of(item: &Jv) -> String {
    match item.get("deviceId") {
        Some(d) if d.truthy() => format!("{}|{}", js_string(Some(d)), js_string(item.get("bucket"))),
        _ => String::new(),
    }
}

/// `applyUpsert`: a sibling's bucket, taken when it is in shape, not this
/// device's own and newer than what lies here.
pub fn apply_upsert(cx: &Context, me: Option<&str>, raw: &Jv) -> bool {
    let Some(item) = normalize(raw) else { return false };
    let device = lossy(item.get("deviceId").and_then(Jv::as_str).unwrap_or(&[]));
    if Some(device.as_str()) == me {
        return false;
    }
    let key = id_of(&item);
    let mut store = read(cx);
    let stamp = |v: &Jv| v.get("updatedAt").and_then(Jv::as_str).and_then(|s| parse_iso(&lossy(s)));
    if let Some(cur) = store.get(&key) {
        // `Date.parse(cur) >= Date.parse(item)`: an unreadable stored stamp compares false.
        if let (Some(c), Some(i)) = (stamp(cur), stamp(&item)) {
            if c >= i {
                return false;
            }
        }
    }
    store.set(&key, item);
    write(cx, &store)
}

/// `applyRemove`: `id in store` — its own members and the names every object has.
pub fn apply_remove(cx: &Context, id: &str) -> bool {
    let mut store = read(cx);
    if !store.contains(id) && !PROTOTYPE.contains(&id) {
        return false;
    }
    store.remove(id);
    write(cx, &store)
}

/// `readState`: every bucket, in the store's order.
pub fn state(cx: &Context) -> Vec<Jv> {
    read(cx).iter().map(|(_, v)| v.clone()).collect()
}

/// `mediaHoldersOf`: the devices that report `id`, without this one, only
/// those of the roster.
pub fn holders_of(cx: &Context, me: Option<&str>, id: &str, roster: &[String]) -> Vec<String> {
    let bucket = bucket_of(id) as f64;
    let mut out = Vec::new();
    for (_, item) in read(cx).iter() {
        let device = match item.get("deviceId") {
            Some(Jv::Str(s)) => lossy(s),
            _ => continue,
        };
        if !matches!(item.get("bucket"), Some(Jv::Num(b)) if *b == bucket) || Some(device.as_str()) == me {
            continue;
        }
        if !roster.contains(&device) {
            continue;
        }
        if ids_of(item).iter().any(|x| x.is_str(id)) {
            out.push(device);
        }
    }
    out
}

/// `mediaHolderReconcilePlan`: `drop` own claims not present, then each
/// present id not claimed — `hold` from the attachment store, `check` else.
pub fn reconcile_plan(cx: &Context, me: &str, present: &[String], attachments: &[String]) -> Vec<(String, &'static str)> {
    let mut claimed: Vec<String> = Vec::new();
    for (_, item) in read(cx).iter() {
        if item.get("deviceId").is_some_and(|d| d.is_str(me)) {
            for id in ids_of(item) {
                let id = lossy(id.as_str().unwrap_or(&[]));
                if !claimed.contains(&id) {
                    claimed.push(id);
                }
            }
        }
    }
    let mut plan: Vec<(String, &'static str)> = claimed.iter().filter(|id| !present.contains(id)).map(|id| (id.clone(), "drop")).collect();
    let mut seen: Vec<&String> = Vec::new();
    for id in present {
        if seen.contains(&id) {
            continue;
        }
        seen.push(id);
        if claimed.contains(id) {
            continue;
        }
        plan.push((id.clone(), if attachments.contains(id) { "hold" } else { "check" }));
    }
    plan
}
