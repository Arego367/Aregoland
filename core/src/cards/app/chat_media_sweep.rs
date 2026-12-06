//! The orphan sweep of chat media (4933i, part 4 of `chat-media.ts`), moved
//! into the core from `collectReferencedMediaIds` and the decision of
//! `sweepOrphanedChatMedia` in `src/app/lib/chat-media.ts` (2943, 4352b).
//! Asked as card App part `chatmediasweep`:
//!
//! * **whether it runs** (`due`): at most once a day by the swept marker —
//!   the web hands `Date.parse` of the marker (`null` where it is NaN);
//! * **what is read** (`reads`): every `aregoland_msg_*` key in the order the
//!   key store lists them (1:1 and group histories), then the delivery queue,
//!   the house chats and the house chat's pending-decrypt buffer;
//! * **which media are referenced** (`collect`): the truthy `mediaId` of every
//!   message of a history (a key that reads nothing is `[]`), of every
//!   channel of the house chats and of the buffer (`Object.values` — `null`
//!   throws), and the `order.mediaId` of every `file` order in the queue;
//!   broken JSON throws, so nothing is swept rather than everything. Only the
//!   two real histories count as a source — a listed `aregoland_msg_*` key
//!   for `direct`, a non-empty house chats text for `space`; the buffer never;
//! * **what falls** (`decide`): of the media listed for an origin with a
//!   source, one no message names is noted with the time it was first seen
//!   so (the orphan map; a broken one, a list or no object starts the grace
//!   again) and falls only once it stood so for 30 days; then the marker is
//!   written, then the orphan map.
//!
//! Texts cross as they are stored and are parsed here as `JSON.parse` does
//! (a lone surrogate stays). The key store, the media store, `Date.parse`,
//! the clock and the deletion stay on the web.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};

use crate::js::{iso, js_number, JsObject};
use crate::jsv::jv::{lossy, write_str, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The prefix of a 1:1 or group history key.
pub const HISTORY_PREFIX: &str = "aregoland_msg_";
pub const QUEUE_KEY: &str = "aregoland_delivery_queue";
pub const SPACE_KEY: &str = "aregoland_space_chats";
pub const PENDING_KEY: &str = "aregoland_space_chat_pending_decrypt";
/// When this device last swept.
pub const SWEEP_KEY: &str = "aregoland_chat_media_swept";
/// Media without a message → when first seen so (ms).
pub const ORPHAN_KEY: &str = "aregoland_chat_media_orphans";
/// At most once a day.
pub const SWEEP_INTERVAL_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// How long a medium without a message stays before it falls.
pub const ORPHAN_GRACE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// What `Object.prototype` answers for a member an object does not own — a
/// function (or the prototype itself for `__proto__`): never a number.
const INHERITED: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("chatmediasweep: {why}"))
}

/// `Number.isFinite(last) && now - last < SWEEP_INTERVAL_MS` is "not due".
pub fn due(last: Option<f64>, now: f64) -> bool {
    !last.is_some_and(|l| l.is_finite() && now - l < SWEEP_INTERVAL_MS)
}

/// The keys `collectReferencedMediaIds` reads, in its order.
pub fn reads(keys: &[String]) -> Vec<String> {
    let mut out: Vec<String> = keys.iter().filter(|k| k.starts_with(HISTORY_PREFIX)).cloned().collect();
    out.extend([QUEUE_KEY, SPACE_KEY, PENDING_KEY].map(String::from));
    out
}

/// What the reference scan found.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Scan {
    /// The text ids named (a truthy non-text `mediaId` never matches a
    /// stored medium's id, so it is not kept).
    pub ids: Vec<Vec<u16>>,
    pub direct: bool,
    pub space: bool,
}

/// What `JSON.parse` or `Object.values` threw.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Throws {
    Syntax,
    Type,
}

impl Throws {
    pub fn name(self) -> &'static str {
        match self {
            Throws::Syntax => "SyntaxError",
            Throws::Type => "TypeError",
        }
    }
}

fn parse(text: &[u16]) -> Result<Jv, Throws> {
    Jv::parse(&lossy(text)).ok_or(Throws::Syntax)
}

/// `collectReferencedMediaIds` over the texts read for [`reads`] of `keys`.
pub fn collect(keys: &[String], texts: &[Option<Vec<u16>>]) -> Result<Scan, Throws> {
    let order = reads(keys);
    assert_eq!(order.len(), texts.len(), "collect: the texts are not those of `reads`");
    let mut scan = Scan::default();
    let mut seen: HashSet<Vec<u16>> = HashSet::new();
    let mut add = |scan: &mut Scan, id: &Jv| {
        if let Jv::Str(s) = id {
            if !s.is_empty() && seen.insert(s.clone()) {
                scan.ids.push(s.clone());
            }
        }
    };
    // `take(msgs)`: every truthy `m?.mediaId` of a list.
    let take = |scan: &mut Scan, add: &mut dyn FnMut(&mut Scan, &Jv), msgs: &Jv| {
        if let Jv::Arr(a) = msgs {
            for m in a {
                if let Some(id) = m.get("mediaId") {
                    add(scan, id);
                }
            }
        }
    };
    for (key, text) in order.iter().zip(texts) {
        if key.starts_with(HISTORY_PREFIX) {
            scan.direct = true;
            let v = match text {
                Some(t) => parse(t)?,
                None => Jv::Arr(Vec::new()),
            };
            take(&mut scan, &mut add, &v);
            continue;
        }
        let Some(text) = text.as_ref().filter(|t| !t.is_empty()) else { continue };
        if key == QUEUE_KEY {
            if let Jv::Arr(orders) = parse(text)? {
                for o in &orders {
                    if o.get("family").is_some_and(|f| f.is_str("file")) {
                        if let Some(id) = o.get("order").and_then(|x| x.get("mediaId")) {
                            add(&mut scan, id);
                        }
                    }
                }
            }
            continue;
        }
        if key == SPACE_KEY {
            scan.space = true;
        }
        // `Object.values(JSON.parse(raw))`.
        match parse(text)? {
            Jv::Null => return Err(Throws::Type),
            Jv::Obj(o) => {
                for (_, msgs) in o.iter() {
                    take(&mut scan, &mut add, msgs);
                }
            }
            Jv::Arr(a) => {
                for msgs in &a {
                    take(&mut scan, &mut add, msgs);
                }
            }
            _ => {}
        }
    }
    Ok(scan)
}

/// The orphan map as read: an object, else empty (broken, a list, `null`,
/// anything else — the grace starts again).
pub fn seen_map(text: Option<&[u16]>) -> JsObject<Jv> {
    let text = text.map(<[u16]>::to_vec).unwrap_or_else(|| "{}".encode_utf16().collect());
    match parse(&text) {
        Ok(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

/// What `decide` answers.
#[derive(Debug, Clone, PartialEq)]
pub struct Decision {
    /// The media to delete, in the order listed.
    pub doomed: Vec<Vec<u16>>,
    /// `new Date(now).toISOString()` for the marker.
    pub marker: String,
    /// `JSON.stringify(next)` for the orphan map.
    pub orphans: String,
}

/// The decision of `sweepOrphanedChatMedia` over the media listed per origin
/// that has a source (the web lists only those).
pub fn decide(now: i64, seen: &JsObject<Jv>, ids: &[Vec<u16>], listed: &[Vec<Vec<u16>>]) -> Decision {
    let named: HashSet<&[u16]> = ids.iter().map(Vec::as_slice).collect();
    let own: HashMap<&str, &Jv> = seen.iter().collect();
    let nowf = now as f64;
    let mut doomed = Vec::new();
    // `next`, as `JSON.stringify` writes it: members in insertion order with
    // the array indexes first — one place per id.
    // Keyed by the id's own units: a lone surrogate is written as it is.
    let mut next: Vec<(Vec<u16>, Jv)> = Vec::new();
    let mut at: HashMap<Vec<u16>, usize> = HashMap::new();
    for id in listed.iter().flatten() {
        if named.contains(id.as_slice()) {
            continue;
        }
        let key = lossy(id);
        // `seen[meta.id] ?? now`.
        let since = match own.get(key.as_str()) {
            Some(Jv::Null) => Jv::Num(nowf),
            Some(v) => (*v).clone(),
            // An inherited function: `now - fn` is NaN, never past the grace,
            // and `JSON.stringify` drops a function member.
            None if INHERITED.contains(&key.as_str()) => continue,
            None => Jv::Num(nowf),
        };
        let n = match &since {
            Jv::Num(n) => *n,
            other => js_number(&other.to_value()),
        };
        if nowf - n >= ORPHAN_GRACE_MS {
            doomed.push(id.clone());
        } else if key != "__proto__" {
            // `next.__proto__ = v` sets the prototype, never a member.
            match at.get(id) {
                Some(&i) => next[i].1 = since,
                None => {
                    at.insert(id.clone(), next.len());
                    next.push((id.clone(), since));
                }
            }
        }
    }
    let index = |k: &str| k.parse::<u32>().ok().filter(|n| *n != u32::MAX && n.to_string() == k);
    let mut ints: Vec<(u32, Vec<u16>, Jv)> = Vec::new();
    let mut rest: Vec<(Vec<u16>, Jv)> = Vec::new();
    for (k, v) in next {
        match index(&lossy(&k)) {
            Some(n) => ints.push((n, k, v)),
            None => rest.push((k, v)),
        }
    }
    ints.sort_by_key(|(n, _, _)| *n);
    let mut orphans = String::from("{");
    for (i, (k, v)) in ints.into_iter().map(|(_, k, v)| (k, v)).chain(rest).enumerate() {
        if i > 0 {
            orphans.push(',');
        }
        write_str(&k, &mut orphans);
        orphans.push(':');
        orphans.push_str(&v.text());
    }
    orphans.push('}');
    Decision { doomed, marker: iso(now), orphans }
}

fn args(v: &Value) -> Result<(String, Jv), CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "chatmediasweep question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a = Jv::parse(&a).ok_or_else(|| bad("the arguments are no JSON".into()))?;
    if !a.is_obj() {
        return Err(bad("the arguments are no object".into()));
    }
    Ok((q, a))
}

fn need<'a>(a: &'a Jv, k: &str) -> Result<&'a Jv, CoreError> {
    a.get(k).ok_or_else(|| bad(format!("`{k}` is missing")))
}

fn list<'a>(a: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match need(a, k)? {
        Jv::Arr(x) => Ok(x),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

fn texts(v: &[Jv], what: &str) -> Result<Vec<Vec<u16>>, CoreError> {
    v.iter().map(|x| x.as_str().map(<[u16]>::to_vec).ok_or_else(|| bad(format!("{what} is no text")))).collect()
}

fn now_of(a: &Jv) -> Result<i64, CoreError> {
    match need(a, "now")? {
        Jv::Num(n) if n.fract() == 0.0 && (0.0..=253_402_300_799_999.0).contains(n) => Ok(*n as i64),
        _ => Err(bad("`now` is no time".into())),
    }
}

/// A list of ids as its `JSON.stringify` text, so an id with a lone
/// surrogate comes back as it went in.
fn ids_text(ids: &[Vec<u16>]) -> String {
    Jv::Arr(ids.iter().map(|i| Jv::Str(i.clone())).collect()).text()
}

/// `{"chatmediasweep": {"q": "…", "a": "<arguments as JSON text>"}}`.
///
/// Ids go back as one `JSON.stringify` text: `collect`'s `ids` is handed to
/// `decide` as it came, `decide`'s `doomed` is `JSON.parse`d for the
/// deletion — so an id with a lone surrogate comes back as it went in.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, a) = args(v)?;
    Ok(match q.as_str() {
        "due" => {
            let last = match need(&a, "last")? {
                Jv::Null => None,
                Jv::Num(n) => Some(*n),
                _ => return Err(bad("`last` is neither a number nor null".into())),
            };
            let now = match need(&a, "now")? {
                Jv::Num(n) => *n,
                _ => return Err(bad("`now` is no number".into())),
            };
            json!(due(last, now))
        }
        "reads" => {
            let keys: Vec<String> = texts(list(&a, "keys")?, "a key")?.iter().map(|k| lossy(k)).collect();
            json!(reads(&keys))
        }
        "collect" => {
            let keys: Vec<String> = texts(list(&a, "keys")?, "a key")?.iter().map(|k| lossy(k)).collect();
            let read = list(&a, "texts")?
                .iter()
                .map(|t| match t {
                    Jv::Null => Ok(None),
                    Jv::Str(s) => Ok(Some(s.clone())),
                    _ => Err(bad("a text is neither text nor null".into())),
                })
                .collect::<Result<Vec<_>, _>>()?;
            if read.len() != reads(&keys).len() {
                return Err(bad("the texts are not those of `reads`".into()));
            }
            match collect(&keys, &read) {
                Ok(s) => {
                    let mut origins = Vec::new();
                    if s.direct {
                        origins.push("direct");
                    }
                    if s.space {
                        origins.push("space");
                    }
                    json!({ "ids": ids_text(&s.ids), "origins": origins })
                }
                Err(t) => json!({ "throws": t.name() }),
            }
        }
        "decide" => {
            let now = now_of(&a)?;
            let seen = match need(&a, "seen")? {
                Jv::Null => None,
                Jv::Str(s) => Some(s.clone()),
                _ => return Err(bad("`seen` is neither text nor null".into())),
            };
            let ids = match need(&a, "ids")? {
                Jv::Str(t) => match Jv::parse(&lossy(t)) {
                    Some(Jv::Arr(x)) => texts(&x, "an id")?,
                    _ => return Err(bad("`ids` is no list text".into())),
                },
                _ => return Err(bad("`ids` is no text".into())),
            };
            let mut listed = Vec::new();
            for l in list(&a, "listed")? {
                let Jv::Arr(pair) = l else { return Err(bad("a listing is no pair".into())) };
                let [origin, metas] = pair.as_slice() else { return Err(bad("a listing is no pair".into())) };
                if !origin.is_str("direct") && !origin.is_str("space") {
                    return Err(bad("a listing names no origin".into()));
                }
                let Jv::Arr(metas) = metas else { return Err(bad("a listing's ids are no list".into())) };
                listed.push(texts(metas, "a listed id")?);
            }
            let d = decide(now, &seen_map(seen.as_deref()), &ids, &listed);
            json!({ "doomed": ids_text(&d.doomed), "writes": [[SWEEP_KEY, d.marker], [ORPHAN_KEY, d.orphans]] })
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
