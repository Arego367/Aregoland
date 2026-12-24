//! The sender-key stores (4930g), moved into the core from
//! `src/app/lib/sender-keys.ts` (1175c/1262/3510cf). The texts stay in the
//! page's storage; what is decided here, on the stored texts:
//!
//! * **own keys** (`aregoland_sender_keys`, channel → key): found, saved
//!   (replacing), the devices a key went to noted — only for the key still
//!   current under that channel, the list sorted, an unchanged list not
//!   written — and deleted;
//! * **received keys** (`aregoland_received_sender_keys`, sender → channel →
//!   key), behind **the bar** (1262): a key is handed out only while its
//!   sender may be read in the channel's house (`judgeChannelSender`, card 6,
//!   asked here directly) — a sender proven removed by a tombstone is also
//!   dropped, a merely unknown one kept but not read; a key of a proven-removed
//!   sender is refused when it arrives; a channel's keys and a sender's keys
//!   are cleared; every proven-removed sender's keys are pruned (the count
//!   answered); a key of no house (a group call's) is left alone;
//! * **call keys** (`call:<house>`, `call:group:<id>`) serve one call: what a
//!   call left behind (house gone, page ended in the call) goes a day later
//!   (6897) — a key of a house still listed stays; the global channel's key
//!   (`ch-global-<house>`) of a house on the cleared list goes with it;
//! * **ready** for encrypted sending: an own key, and a received key of every
//!   other member.
//!
//! Stored texts are read and written as JavaScript's `JSON.parse`/`stringify`
//! do (member order; a stored `null` or a number where the web threw a
//! `TypeError` throws one here too). A channel or sender id naming a member
//! every JavaScript object has (`constructor`, …) is no entry in the core —
//! the web looked such a name up on the prototype; no id can have that form.

use serde_json::{json, Value};

use super::gossip::{bad, to_str};
use crate::cards::house::gate::judge;
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

fn te() -> CoreError {
    type_error("sender keys")
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `JSON.parse(text ?? '{}')`, a text that does not parse is `{}`.
fn read(text: Option<&Jv>) -> Jv {
    let t = match text {
        Some(Jv::Str(u)) => lossy(u),
        _ => "{}".into(),
    };
    Jv::parse(&t).unwrap_or_else(|| Jv::Obj(Jv::obj()))
}

fn key(v: Option<&Jv>) -> String {
    lossy(&to_str(v))
}

/// `map[k]` on what `JSON.parse` gave: an object's own member; `null` throws.
fn member(map: &Jv, k: &str) -> Result<Option<Jv>, CoreError> {
    match map {
        Jv::Null => Err(te()),
        Jv::Obj(o) => Ok(o.get(k).cloned()),
        Jv::Arr(l) => Ok(crate::transport::sync::json::array_index(k).and_then(|i| l.get(i as usize)).cloned()),
        _ => Ok(None),
    }
}

/// `map[k] = v` on what `JSON.parse` gave (strict mode: a primitive throws).
fn assign(map: &mut Jv, k: &str, v: Jv) -> Result<(), CoreError> {
    match map {
        Jv::Obj(o) => {
            o.set(k, v);
            Ok(())
        }
        // Named members of a list never reach `JSON.stringify`; an index does.
        Jv::Arr(l) => {
            if let Some(i) = crate::transport::sync::json::array_index(k) {
                let i = i as usize;
                if i >= l.len() {
                    l.resize(i + 1, Jv::Null);
                }
                l[i] = v;
            }
            Ok(())
        }
        _ => Err(te()),
    }
}

/// `k in map` (a primitive throws), and the `delete` after it.
fn has_in(map: &Jv, k: &str) -> Result<bool, CoreError> {
    match map {
        Jv::Obj(o) => Ok(o.get(k).is_some()),
        Jv::Arr(l) => Ok(crate::transport::sync::json::array_index(k).is_some_and(|i| (i as usize) < l.len()) || k == "length"),
        _ => Err(te()),
    }
}

fn remove(map: &mut Jv, k: &str) {
    match map {
        Jv::Obj(o) => {
            o.remove(k);
        }
        Jv::Arr(l) => {
            if let Some(i) = crate::transport::sync::json::array_index(k) {
                if let Some(slot) = l.get_mut(i as usize) {
                    *slot = Jv::Null;
                }
            }
        }
        _ => {}
    }
}

/// `Object.keys(v).length` of what a store holds.
fn key_count(v: &Jv) -> usize {
    match v {
        Jv::Obj(o) => o.len(),
        Jv::Arr(l) => l.len(),
        Jv::Str(u) => u.len(),
        _ => 0,
    }
}

fn keys_of(v: &Jv) -> Vec<String> {
    match v {
        Jv::Obj(o) => o.keys().map(str::to_string).collect(),
        Jv::Arr(l) => (0..l.len()).map(|i| i.to_string()).collect(),
        Jv::Str(u) => (0..u.len()).map(|i| i.to_string()).collect(),
        _ => Vec::new(),
    }
}

fn text_or_null(v: Option<Jv>) -> Value {
    match v {
        None | Some(Jv::Null) => Value::Null,
        Some(v) => Value::String(v.text()),
    }
}

/// A received key behind the bar: `entry` (text or null), and the store's new
/// text when a proven-removed sender's key was dropped.
fn recv_get(cx: &Context, text: Option<&Jv>, sender: Option<&Jv>, channel: Option<&Jv>) -> Result<Value, CoreError> {
    let map = read(text);
    let (s, c) = (key(sender), key(channel));
    let entry = match member(&map, &s)? {
        Some(by) if !matches!(by, Jv::Null) => member(&by, &c)?,
        _ => None,
    };
    let Some(entry) = entry.filter(|e| e.truthy()) else { return Ok(json!({ "entry": null, "text": null })) };
    let verdict = judge(cx, channel, sender);
    if verdict != "removed" && verdict != "unknown" {
        return Ok(json!({ "entry": entry.text(), "text": null }));
    }
    if verdict == "removed" {
        // `dropReceivedSenderKey`: read afresh, gone when the sender has no channel left.
        let mut map = read(text);
        let Some(mut by) = member(&map, &s)?.filter(Jv::truthy) else { return Ok(json!({ "entry": null, "text": null })) };
        if !has_in(&by, &c)? {
            return Ok(json!({ "entry": null, "text": null }));
        }
        remove(&mut by, &c);
        if key_count(&by) == 0 {
            remove(&mut map, &s);
        } else {
            assign(&mut map, &s, by)?;
        }
        return Ok(json!({ "entry": null, "text": map.text() }));
    }
    Ok(json!({ "entry": null, "text": null }))
}

/// A call's key is swept this long after it was made (6897).
pub const CALL_KEY_KEEP_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

/// The houses and the time a sweep is given.
struct Sweep {
    /// The houses this device lists.
    houses: Vec<Jv>,
    /// The houses it cleared (the re-creation guard).
    cleared: Vec<Jv>,
    now: f64,
}

/// 6897: is this the key of a call that is over, or of a cleared house? A
/// `call:` channel of no listed house, or the global channel of a house on the
/// cleared list; older than a day. No readable time: kept.
fn leftover(channel: &str, entry: Option<&Jv>, stamp: &str, w: &Sweep) -> bool {
    let has = |list: &[Jv], id: &str| list.iter().any(|h| h.is_str(id));
    let gone = if let Some(id) = channel.strip_prefix("call:") {
        !has(&w.houses, id)
    } else if let Some(id) = channel.strip_prefix("ch-global-") {
        has(&w.cleared, id) && !has(&w.houses, id)
    } else {
        false
    };
    if !gone {
        return false;
    }
    let at = match entry.and_then(|e| e.get(stamp)) {
        Some(Jv::Str(t)) => crate::transport::sync::json::parse_iso(&lossy(t)),
        _ => None,
    };
    at.is_some_and(|at| w.now - at as f64 > CALL_KEY_KEEP_MS)
}

/// All three must be there.
fn sweep_args(a: &Jv) -> Result<Sweep, CoreError> {
    match (a.get("houses"), a.get("cleared"), a.get("now")) {
        (Some(Jv::Arr(h)), Some(Jv::Arr(c)), Some(Jv::Num(n))) => Ok(Sweep { houses: h.clone(), cleared: c.clone(), now: *n }),
        _ => Err(bad("skstore: a sweep needs `houses`, `cleared` and `now`".into())),
    }
}

pub fn query(cx: &Context, v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "sender-key store question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let t = a.get("text");
    Ok(match q.as_str() {
        "ownGet" => text_or_null(member(&read(t), &key(a.get("channel")))?),
        "ownSave" => {
            let mut map = read(t);
            let entry = a.get("entry").cloned().unwrap_or(Jv::Null);
            let ch = key(entry.get("channelId"));
            if matches!(entry, Jv::Null) {
                return Err(te());
            }
            assign(&mut map, &ch, entry)?;
            Value::String(map.text())
        }
        "ownShared" => {
            let mut map = read(t);
            let ch = key(a.get("channel"));
            let Some(entry) = member(&map, &ch)?.filter(Jv::truthy) else { return Ok(Value::Null) };
            if !crate::cards::people::js::same(entry.get("keyBase64"), a.get("key")) {
                return Ok(Value::Null);
            }
            let before_list = entry.get("sharedWith").cloned();
            let mut shared: Vec<Jv> = Vec::new();
            let push = |v: Jv, shared: &mut Vec<Jv>| {
                if !shared.iter().any(|x| x.strict_eq(&v)) {
                    shared.push(v);
                }
            };
            match &before_list {
                None | Some(Jv::Null) => {}
                Some(l) => {
                    for x in l.iterate().map_err(|_| te())? {
                        push(x, &mut shared);
                    }
                }
            }
            let before = shared.len();
            if let Some(Jv::Arr(ids)) = a.get("devices") {
                for id in ids {
                    if id.truthy() {
                        push(id.clone(), &mut shared);
                    }
                }
            }
            if before_list.as_ref().is_some_and(Jv::truthy) && shared.len() == before {
                return Ok(Value::Null);
            }
            // `[...shared].sort()`: by the texts' UTF-16 units.
            shared.sort_by(|x, y| to_str(Some(x)).cmp(&to_str(Some(y))));
            let mut next = entry.spread();
            next.set("sharedWith", Jv::Arr(shared));
            assign(&mut map, &ch, Jv::Obj(next))?;
            Value::String(map.text())
        }
        "ownDelete" => {
            let mut map = read(t);
            let ch = key(a.get("channel"));
            if !has_in(&map, &ch)? {
                return Ok(Value::Null);
            }
            remove(&mut map, &ch);
            Value::String(map.text())
        }
        "ownCallSweep" => {
            let w = sweep_args(&a)?;
            let mut map = read(t);
            let gone: Vec<String> = match &map {
                Jv::Obj(o) => o.keys().filter(|c| leftover(c, o.get(c), "generatedAt", &w)).map(str::to_string).collect(),
                _ => Vec::new(),
            };
            if gone.is_empty() {
                return Ok(Value::Null);
            }
            for c in &gone {
                remove(&mut map, c);
            }
            Value::String(map.text())
        }
        "recvCallSweep" => {
            let w = sweep_args(&a)?;
            let mut map = read(t);
            let senders = if matches!(map, Jv::Obj(_)) { keys_of(&map) } else { Vec::new() };
            let mut changed = false;
            for s in senders {
                let Some(mut by @ Jv::Obj(_)) = member(&map, &s)? else { continue };
                let gone: Vec<String> = keys_of(&by).into_iter().filter(|c| leftover(c, by.get(c), "receivedAt", &w)).collect();
                if gone.is_empty() {
                    continue;
                }
                for c in &gone {
                    remove(&mut by, c);
                }
                if key_count(&by) == 0 {
                    remove(&mut map, &s);
                } else {
                    assign(&mut map, &s, by)?;
                }
                changed = true;
            }
            if changed { Value::String(map.text()) } else { Value::Null }
        }
        "recvGet" => recv_get(cx, t, a.get("sender"), a.get("channel"))?,
        "recvSave" => {
            let entry = a.get("entry").cloned().unwrap_or(Jv::Null);
            if judge(cx, entry.get("channelId"), entry.get("senderDeviceId")) == "removed" {
                return Ok(Value::Null);
            }
            let mut map = read(t);
            let (s, c) = (key(entry.get("senderDeviceId")), key(entry.get("channelId")));
            let mut by = match member(&map, &s)? {
                Some(b) if b.truthy() => b,
                _ => Jv::Obj(Jv::obj()),
            };
            assign(&mut by, &c, entry)?;
            assign(&mut map, &s, by)?;
            Value::String(map.text())
        }
        "recvDeleteChannel" => {
            let mut map = read(t);
            let ch = key(a.get("channel"));
            let mut changed = false;
            for s in keys_of(&map) {
                let Some(mut by) = member(&map, &s)? else { continue };
                if has_in(&by, &ch)? {
                    remove(&mut by, &ch);
                    assign(&mut map, &s, by)?;
                    changed = true;
                }
            }
            if changed { Value::String(map.text()) } else { Value::Null }
        }
        "recvPrune" => {
            let mut map = read(t);
            let mut dropped = 0u64;
            if matches!(map, Jv::Null) {
                return Err(te());
            }
            for s in keys_of(&map) {
                let Some(mut by) = member(&map, &s)? else { continue };
                if !by.truthy() || !matches!(by, Jv::Obj(_) | Jv::Arr(_)) {
                    continue;
                }
                for c in keys_of(&by) {
                    if judge(cx, Some(&Jv::s(&c)), Some(&Jv::s(&s))) != "removed" {
                        continue;
                    }
                    remove(&mut by, &c);
                    dropped += 1;
                }
                if key_count(&by) == 0 {
                    remove(&mut map, &s);
                } else {
                    assign(&mut map, &s, by)?;
                }
            }
            json!({ "dropped": dropped, "text": if dropped > 0 { Value::String(map.text()) } else { Value::Null } })
        }
        "recvDropOf" => {
            let mut map = read(t);
            let s = key(a.get("sender"));
            if !member(&map, &s)?.is_some_and(|b| b.truthy()) {
                return Ok(Value::Null);
            }
            remove(&mut map, &s);
            Value::String(map.text())
        }
        "ready" => {
            let ch = key(a.get("channel"));
            let own = member(&read(a.get("own")), &ch)?;
            if !own.is_some_and(|o| o.truthy()) {
                return Ok(json!(false));
            }
            let me = a.get("me").cloned().unwrap_or(Jv::Null);
            let others: Vec<Jv> = match a.get("members") {
                Some(Jv::Arr(l)) => l.iter().filter(|id| !id.strict_eq(&me)).cloned().collect(),
                _ => return Err(te()),
            };
            if others.is_empty() {
                return Ok(json!(false));
            }
            let received = read(t);
            let mut all = true;
            for id in &others {
                let has = match member(&received, &key(Some(id)))? {
                    Some(by) if !matches!(by, Jv::Null) => member(&by, &ch)?.is_some_and(|e| e.truthy()),
                    _ => false,
                };
                if !has {
                    all = false;
                    break;
                }
            }
            json!(all)
        }
        other => return Err(bad(format!("skstore: no question `{other}`"))),
    })
}
