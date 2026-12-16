//! Sending sender keys and rotating them (4930h), moved into the core from
//! `src/app/lib/sender-key-distribution.ts` and `sender-key-reader-watch.ts`
//! (1175c/1221/1262/1273/182i/182j/3510cf/3510co). The key itself, the Olm
//! sealing, the proof's signature and the posts stay on the web; asked here:
//!
//! * **who reads a channel** (`canRead`, 182i): not kept out by name, and one
//!   of the member's roles (the whole list, else `[role]`) sees it;
//! * **a channel's reader devices** (`readers`, 1221/3510co): every device of
//!   every reading member (its own id first, then its device list, each once),
//!   and the house's nodes;
//! * **a distribution's targets** (`split`): the house's nodes take the key
//!   their own way; never this device;
//! * **the share's proof string** (`proofString`, 1273):
//!   `space-sender-key-share|<house>|<sender>|<target>|<ts>`, an absent house
//!   as an empty text — the server rebuilds the same;
//! * **the share's inner form** (`inner`) and an incoming share's gates
//!   (`incoming`: never from this device, only with an Olm message;
//!   `incomingInner`: `v` 1, a text key and a channel);
//! * **per channel** (`plan`, 3510cf/182i): skipped when this device does not
//!   read it; rotated when asked or when a device my key went to no longer
//!   reads it (a key from before the list existed takes the readers as its
//!   list, and nothing rotates for it now); else distributed;
//! * **revoked readers** (`revoked`, 182j): the channels a reader dropped out
//!   of between before and after (a new channel takes nobody's access);
//! * **the reader watch's pass** (`watch`, 3510cf): every stored house with an
//!   id, its own and its rooms' channels with a text id;
//! * **how a share is carried** (`shareCopy`, `shareResult`, 5644a/5645a,
//!   5986f) — one rule for a channel key to a member and an Olm message to the
//!   house's node (`key-share-route.ts`): the house line gets a copy always
//!   when our server is out of reach, after an answer for a member only when
//!   the server took it, for the node unless the server refused it (below
//!   400); a member share counts when the server took it or, out of reach,
//!   when the line took the copy (else it failed); a node share counts when
//!   the server said it put it on the node's line or the line took the copy.

use std::collections::HashSet;

use serde_json::{json, Value};

use super::gossip::{bad, to_str};
use super::sender_key_ask::can_read;
use crate::cards::house::line::admission::is_node_id;
use crate::cards::house::sync::members::{device_ids, has_device};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

/// A list without doubles in first-seen order (JavaScript's `Set` of texts).
struct Ordered {
    seen: HashSet<Vec<u16>>,
    out: Vec<Jv>,
}

impl Ordered {
    fn new() -> Ordered {
        Ordered { seen: HashSet::new(), out: Vec::new() }
    }
    fn push(&mut self, id: Jv) {
        if self.seen.insert(to_str(Some(&id))) {
            self.out.push(id);
        }
    }
}

/// `channelReaderDevices(channel, members, nodes)`.
fn readers(channel: &Jv, members: &[Jv], nodes: &[Jv]) -> Result<Vec<Jv>, CoreError> {
    let mut set = Ordered::new();
    for m in members {
        if !can_read(m, channel)? {
            continue;
        }
        // Card 6's one rule (`memberDeviceIds`, 5307).
        for id in device_ids(m)?.into_iter().flatten() {
            if id.truthy() {
                set.push(id);
            }
        }
    }
    for n in nodes {
        set.push(n.clone());
    }
    Ok(set.out)
}

fn find_me(members: &[Jv], me: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for m in members {
        if has_device(m, me)? {
            return Ok(Some(m.clone()));
        }
    }
    Ok(None)
}

/// `ownKeyHolderLeft(channel, readers, me)` on the own key's entry.
fn holder_left(own: Option<&Jv>, readers: &[Jv], me: Option<&Jv>) -> (bool, Option<Vec<Jv>>) {
    let Some(own) = own.filter(|o| o.truthy()) else { return (false, None) };
    let set: HashSet<Vec<u16>> = readers.iter().map(|r| to_str(Some(r))).collect();
    match own.get("sharedWith") {
        Some(l @ Jv::Arr(_)) => {
            let left = list(Some(l)).iter().any(|id| !set.contains(&to_str(Some(id))));
            (left, None)
        }
        Some(v) if v.truthy() => (false, None),
        _ => (false, Some(readers.iter().filter(|r| !me.is_some_and(|me| r.strict_eq(me))).cloned().collect())),
    }
}

/// The answer's status: `None` = our server out of reach.
fn status_of(a: &Jv) -> Option<f64> {
    match a.get("status") {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `keyShareCopy(way, status)`.
pub fn share_copy(node: bool, status: Option<f64>) -> bool {
    match status {
        None => true,
        Some(s) if node => s < 400.0,
        Some(s) => (200.0..300.0).contains(&s),
    }
}

/// `keyShareResult(args)`: `delivered`, `skipped` or `failed`.
pub fn share_result(node: bool, status: Option<f64>, copied: bool, server: bool) -> &'static str {
    let ok = status.is_some_and(|s| (200.0..300.0).contains(&s));
    let either = |yes: bool| if yes { "delivered" } else { "skipped" };
    if node {
        return if ok { either(server || copied) } else { either(copied) };
    }
    match status {
        None => if copied { "delivered" } else { "failed" },
        Some(_) => either(ok),
    }
}

fn text(v: Option<&Jv>) -> String {
    lossy(&to_str(v))
}

pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "sender-key distribution question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "canRead" => json!(can_read(a.get("member").unwrap_or(&Jv::Null), a.get("channel").unwrap_or(&Jv::Null))?),
        "readers" => {
            let r = readers(a.get("channel").unwrap_or(&Jv::Null), &list(a.get("members")), &list(a.get("nodes")))?;
            Jv::Arr(r).to_value()
        }
        "split" => {
            let me = a.get("me").cloned().unwrap_or(Jv::Null);
            let ids = list(a.get("memberIds"));
            let nodes: Vec<Value> = ids.iter().filter(|id| is_node_id(Some(id))).map(Jv::to_value).collect();
            let recipients: Vec<Value> = ids.iter().filter(|id| !id.strict_eq(&me) && !is_node_id(Some(id))).map(Jv::to_value).collect();
            json!({ "nodes": nodes, "recipients": recipients })
        }
        "proofString" => {
            let space = match a.get("spaceId") {
                None | Some(Jv::Null) => String::new(),
                s => text(s),
            };
            Value::String(format!("space-sender-key-share|{space}|{}|{}|{}", text(a.get("sender")), text(a.get("target")), text(a.get("ts"))))
        }
        "inner" => {
            let mut o = Jv::obj();
            o.set("v", Jv::Num(1.0));
            for k in ["channelId", "spaceId", "keyBase64", "generatedAt"] {
                if let Some(v) = a.get(k) {
                    o.set(k, v.clone());
                }
            }
            Value::String(Jv::Obj(o).text())
        }
        "incoming" => {
            let env = a.get("envelope");
            let from_me = crate::cards::people::js::same(env.and_then(|e| e.get("sender_device_id")), a.get("me"));
            json!(!from_me && env.and_then(|e| e.get("olm_message")).is_some_and(Jv::truthy))
        }
        "incomingInner" => {
            let inner = a.get("inner");
            let ok = inner.and_then(|i| i.get("v")).is_some_and(|v| matches!(v, Jv::Num(n) if *n == 1.0))
                && matches!(inner.and_then(|i| i.get("keyBase64")), Some(Jv::Str(_)))
                && inner.and_then(|i| i.get("channelId")).is_some_and(Jv::truthy);
            if ok {
                let i = inner.unwrap();
                json!({ "channelId": i.get("channelId").map(Jv::to_value), "keyBase64": i.get("keyBase64").map(Jv::to_value) })
            } else {
                Value::Null
            }
        }
        "plan" => {
            let members = list(a.get("members"));
            let channel = a.get("channel").cloned().unwrap_or(Jv::Null);
            let me = find_me(&members, a.get("me"))?;
            let reads = match &me {
                Some(m) => can_read(m, &channel)?,
                None => false,
            };
            if !reads {
                return Ok(json!({ "action": "skip" }));
            }
            let r = readers(&channel, &members, &list(a.get("nodes")))?;
            let rotate = a.get("rotate").is_some_and(Jv::truthy);
            // `args.rotate || ownKeyHolderLeft(…)`: the holder check only when no rotation is asked.
            let (left, note) = if rotate { (false, None) } else { holder_left(a.get("own"), &r, a.get("me")) };
            let action = if rotate || left { "rotate" } else if a.get("onlyLeft").is_some_and(Jv::truthy) { "none" } else { "distribute" };
            json!({ "action": action, "readers": Jv::Arr(r).to_value(), "note": note.map(|n| Jv::Arr(n).to_value()) })
        }
        "revoked" => {
            let (before, after) = (a.get("before"), a.get("after"));
            let bc = list(before.and_then(|b| b.get("channels")));
            let bm = list(before.and_then(|b| b.get("members")));
            let am = list(after.and_then(|b| b.get("members")));
            let mut out = Vec::new();
            for (i, ch) in list(after.and_then(|b| b.get("channels"))).iter().enumerate() {
                // `new Map(channels.map(c => [c.id, c]))`: the last channel of an id wins.
                let Some(old) = bc.iter().rev().find(|c| crate::cards::people::js::same(c.get("id"), ch.get("id"))) else { continue };
                let was = readers(old, &bm, &[])?;
                let now: HashSet<Vec<u16>> = readers(ch, &am, &[])?.iter().map(|r| to_str(Some(r))).collect();
                if was.iter().any(|id| !now.contains(&to_str(Some(id)))) {
                    out.push(json!(i));
                }
            }
            Value::Array(out)
        }
        "watch" => {
            let parsed = match a.get("text") {
                Some(Jv::Str(u)) => Jv::parse(&lossy(u)),
                _ => Jv::parse("[]"),
            };
            let houses = match parsed {
                Some(Jv::Arr(l)) => l,
                _ => Vec::new(),
            };
            let mut out = Vec::new();
            for h in houses {
                let Some(id) = h.get("id").filter(|i| i.truthy()) else { continue };
                let mut chans: Vec<Jv> = list(h.get("channels"));
                for r in list(h.get("rooms")) {
                    chans.extend(list(r.get("channels")));
                }
                let chans: Vec<Value> = chans.into_iter().filter(|c| matches!(c.get("id"), Some(Jv::Str(u)) if !u.is_empty())).map(|c| c.to_value()).collect();
                out.push(json!({ "id": id.to_value(), "channels": chans, "members": h.get("members").map(Jv::to_value).unwrap_or(json!([])) }));
            }
            Value::Array(out)
        }
        "shareCopy" => json!(share_copy(a.get("way").is_some_and(|w| w.is_str("node")), status_of(&a))),
        "shareResult" => {
            let node = a.get("way").is_some_and(|w| w.is_str("node"));
            let copied = a.get("copied").is_some_and(Jv::truthy);
            let server = a.get("serverDelivered").is_some_and(Jv::truthy);
            json!(share_result(node, status_of(&a), copied, server))
        }
        other => return Err(bad(format!("skdist: no question `{other}`"))),
    })
}
