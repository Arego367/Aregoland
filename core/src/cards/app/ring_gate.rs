//! Who may ring the locked device (4932e), moved into the core from
//! `src/app/lib/native-call-gate.ts` (550q/905a/1650/1654/3301/3509p). Asked
//! as card App part `ringgate`:
//!
//! * **whose call rooms are allowed** (`pairs`): without an own device id
//!   none; every contact with a device id that is not blocked, from this
//!   device; every contact of a further own identity (a profile's 1:1, 3301
//!   H4e) with a device id, not blocked, from that identity's own device —
//!   none where the identity has no device id. The answer is the pairs
//!   (own device, peer) whose narrow call targets (`calltargets`, S13) give
//!   the rooms; blocked contacts never ring the locked device (parity with
//!   the web gate, which asks the block first);
//! * **whose group rooms admit a group ring** (`owners`, `groupPairs`,
//!   3509p): a group rings from its profile's device when it has one, else
//!   from this device; only a group that really is mine; of it every member
//!   with a device id that is not that own device and not blocked;
//! * **the mirror for the shell** (`payload`): the stranger flag, the rooms
//!   and the group rooms, the text `CallContactsStore` reads;
//! * **may a call wake for this room** (`allowed`): with strangers allowed
//!   always; never without a room; when the room is allowed; a group ring
//!   also when it is a group room.
//!
//! The contacts, the blocks, the identities, the groups and the targets are
//! other cards' answers; the web hands them in and unites the rooms.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("ringgate: {why}"))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn pair(own: &Jv, peer: &Jv) -> Jv {
    Jv::Arr(vec![own.clone(), peer.clone()])
}

fn list<'a>(a: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match a.get(k) {
        Some(Jv::Arr(l)) => Ok(l),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

/// `allowedCallRooms()`'s pairs.
pub fn pairs(me: Option<&Jv>, contacts: &[Jv], identities: &[Jv]) -> Vec<Jv> {
    let Some(me) = me.filter(|m| m.truthy()) else { return Vec::new() };
    let mut out = Vec::new();
    for c in contacts {
        let Some(peer) = c.get("deviceId").filter(|d| d.truthy()) else { continue };
        if truthy(c.get("blocked")) {
            continue;
        }
        out.push(pair(me, peer));
    }
    for c in identities {
        let Some(peer) = c.get("deviceId").filter(|d| d.truthy()) else { continue };
        if truthy(c.get("blocked")) {
            continue;
        }
        let Some(own) = c.get("own").filter(|o| o.truthy()) else { continue };
        out.push(pair(own, peer));
    }
    out
}

/// `kreisDeviceId(groupId) ?? me`.
pub fn owner(kreis: Option<&Jv>, me: &Jv) -> Jv {
    match kreis {
        None | Some(Jv::Null) => me.clone(),
        Some(k) => k.clone(),
    }
}

/// `groupCallRooms()`'s pairs.
pub fn group_pairs(me: Option<&Jv>, groups: &[Jv]) -> Vec<Jv> {
    if !me.is_some_and(Jv::truthy) {
        return Vec::new();
    }
    let mut out = Vec::new();
    for g in groups {
        if !truthy(g.get("mine")) {
            continue;
        }
        let own = g.get("own").cloned().unwrap_or(Jv::Null);
        let members = match g.get("members") {
            Some(Jv::Arr(l)) => l.as_slice(),
            _ => &[],
        };
        for m in members {
            let Some(peer) = m.get("deviceId").filter(|d| d.truthy()) else { continue };
            if peer.strict_eq(&own) || truthy(m.get("blocked")) {
                continue;
            }
            out.push(pair(&own, peer));
        }
    }
    out
}

fn has(rooms: &[Jv], room: &Jv) -> bool {
    rooms.iter().any(|r| r.strict_eq(room))
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"ringgate": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "ringgate question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "pairs" => Value::String(Jv::Arr(pairs(a.get("me"), list(&a, "contacts")?, list(&a, "identities")?)).text()),
        "owners" => {
            let me = a.get("me").cloned().unwrap_or(Jv::Null);
            Value::String(Jv::Arr(list(&a, "kreis")?.iter().map(|k| owner(Some(k), &me)).collect()).text())
        }
        "groupPairs" => Value::String(Jv::Arr(group_pairs(a.get("me"), list(&a, "groups")?)).text()),
        "payload" => {
            let mut o = Jv::obj();
            if let Some(s) = a.get("strangers") {
                o.set("allowStrangers", s.clone());
            }
            o.set("rooms", Jv::Arr(list(&a, "rooms")?.to_vec()));
            o.set("groupRooms", Jv::Arr(list(&a, "groupRooms")?.to_vec()));
            Value::String(Jv::Obj(o).text())
        }
        "allowed" => {
            if truthy(a.get("strangers")) {
                json!(true)
            } else {
                match a.get("room").filter(|r| r.truthy()) {
                    None => json!(false),
                    Some(room) => json!(has(list(&a, "rooms")?, room) || (truthy(a.get("groupRing")) && has(list(&a, "groupRooms")?, room))),
                }
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
