//! The app's name, room and recipient rules (4931c), moved into the core
//! from `src/app/lib/app-helpers.ts` (320a/419/424h/439k/711/732/757ae/1101a/
//! 1188/2038/2837e/2943/3301/3336/3495/3510hb/4012z/4703w/4.9). Asked as card
//! App part `names`:
//!
//! * **who a device is called** (`known`, the cascade of 419): my own local
//!   nickname first (732; never for a name that leaves the device), then a
//!   linked child's real name (not its id, not its AL-ID), the contact's
//!   name, the name the contact shared (its display name, then its nickname),
//!   a 1:1 chat's name — every one of them only when it is no device id
//!   (439k/711) —, then the child's or the contact's AL-ID as the readable
//!   last resort, else nothing (`null`; the web adds „Unbekannt");
//! * the own name (`ownKnown`, 757ae: the identity's name unless it is a
//!   device id, else the AL-ID), as a further identity (`ownAs`, 3301 H5c:
//!   that profile's nickname, never the page's name; `ownAlIdAs`, 3510hb),
//!   the main profile's label (`mainLabel`, 4012z), a member's name
//!   (`memberKnown`, 3749f: every own device is me), whether a row stands
//!   for a device (`hasLocalRow`, 2038: a known name that is not the AL-ID),
//!   a group message's sender (`groupSender`, Forgejo #98: own → known →
//!   the wire's name → the group's roster → AL-ID → „Unbekannt"), a peer's
//!   name from a snapshot (`peerName`, 961/3336), a member's shareable name
//!   (`memberShareable`, 3301dr), a peer's label (`peerLabel`, 2837e), the
//!   AL-ID (`contactAlId`, 439j), a request's name (`requestKnown`, 363z;
//!   6958: with nothing else known the AL-ID the request itself brought),
//!   the contact detail's name (`detailName`, 442/4133, 4477t);
//! * **rooms** (`peerFromRoom`; `canonicalRoom`, 506/4703w: the proven
//!   person index first, then the device rosters);
//! * **recipients** (`groupRecipients`, 1188/2943 K5: never me, never a
//!   blocked member; `content`, 3495: and never my own other devices);
//! * **a stranger at a child under 12** (`childLock`, 4.9/2943ai/3404i/
//!   2943cz): intercepted or not, dropped when the guardian switched
//!   strangers off, else forwarded with the best name known;
//! * the notification settings over their defaults (`notif`).
//!
//! The stores stay the web's: a question names the facts it still needs
//! (`{"need": [...]}`) and the web asks again with them; the answer is
//! `{"v": ...}`. Facts are asked in the cascade's groups, so a name decided
//! early costs no further reads. Answers are JSON texts with JavaScript's
//! bytes.

use serde_json::Value;

use crate::cards::account::identity::is_device_id;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("names: {why}"))
}

/// Why a question stops: facts it still needs, or a throw.
enum Stop {
    Need(Vec<&'static str>),
    Err(CoreError),
}

impl From<CoreError> for Stop {
    fn from(e: CoreError) -> Stop {
        Stop::Err(e)
    }
}

type R<T> = Result<T, Stop>;

/// The longest AL-ID, in UTF-16 units (`AL_ID_SHAPE`, identity.ts).
const AL_ID_MAX: usize = 37;

/// The facts read together: what the cascade reads up to the contact, then the rest; the
/// child lock's two gates; the roster and learned names; the own name and AL-ID.
const GROUPS: &[&[&str]] = &[&["nick", "child", "contact"], &["shared", "chat"], &["screened", "strangersOff"], &["roster", "learned"], &["identityName", "alId"]];

struct Facts<'a>(Option<&'a Jv>);

impl<'a> Facts<'a> {
    fn get(&self, k: &'static str) -> R<&'a Jv> {
        if let Some(v) = self.0.and_then(|f| f.get(k)) {
            return Ok(v);
        }
        let group = GROUPS.iter().find(|g| g.contains(&k)).map(|g| g.to_vec()).unwrap_or_else(|| vec![k]);
        Err(Stop::Need(group.into_iter().filter(|n| self.0.and_then(|f| f.get(n)).is_none()).collect()))
    }
}

fn nullish(v: Option<&Jv>) -> bool {
    matches!(v, None | Some(Jv::Null))
}

/// `v?.trim()` (`None` = undefined); a value without `trim` throws.
fn trim_opt(v: Option<&Jv>) -> Result<Option<U16>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Str(u)) => Ok(Some(trim(u).to_vec())),
        Some(_) => Err(type_error("trim is not a function")),
    }
}

/// `isDeviceId(v)` of a value the web holds as a text.
fn is_dev(v: &Jv) -> Result<bool, CoreError> {
    match v {
        Jv::Null => Ok(false),
        Jv::Str(u) => Ok(is_device_id(u)),
        _ => Err(type_error("value.trim is not a function")),
    }
}

fn s(u: &[u16]) -> Jv {
    Jv::Str(u.to_vec())
}


fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

// ── the cascade ─────────────────────────────────────────────────────────────

/// `localContactNickname(id)`: the trimmed own nickname when it is no device id, else "".
fn nick(id: &Jv, f: &Facts) -> R<U16> {
    if !id.truthy() {
        return Ok(Vec::new());
    }
    // `getContactNote(id)?.nickname?.trim()`: the fact is the note (or null).
    let n = trim_opt(f.get("nick")?.get("nickname"))?;
    Ok(match n {
        Some(n) if !n.is_empty() && !is_device_id(&n) => n,
        _ => Vec::new(),
    })
}

/// The child's name and AL-ID as `resolveKnownSenderName` reads them.
fn child(f: &Facts) -> R<(Option<U16>, Option<U16>)> {
    let c = f.get("child")?;
    let name = trim_opt(c.get("displayName"))?;
    let al = trim_opt(c.get("alId"))?.filter(|a| !a.is_empty());
    Ok((name, al))
}

/// `resolveKnownSenderName(id, { withLocalNickname })`.
fn known(id: &Jv, with_nick: bool, f: &Facts) -> R<Jv> {
    if with_nick {
        let n = nick(id, f)?;
        if !n.is_empty() {
            return Ok(Jv::Str(n));
        }
    }
    let (child_name, child_al) = child(f)?;
    if let Some(n) = child_name.as_ref().filter(|n| !n.is_empty()) {
        if !is_device_id(n) && Some(n) != child_al.as_ref() {
            return Ok(s(n));
        }
    }
    let contact = f.get("contact")?;
    if let Some(n) = contact.get("displayName").filter(|n| n.truthy()) {
        if !is_dev(n)? {
            return Ok(n.clone());
        }
    }
    let shared = f.get("shared")?;
    for k in ["displayName", "nickname"] {
        if let Some(n) = shared.get(k).filter(|n| n.truthy()) {
            if !is_dev(n)? {
                return Ok(n.clone());
            }
        }
    }
    // `loadPersistedChats().find((c) => !c.isGroup && c.id === id)`: the fact is the chats of that id.
    let chat = match f.get("chat")? {
        Jv::Arr(l) => l.iter().find(|c| !c.get("isGroup").is_some_and(Jv::truthy)).cloned(),
        _ => None,
    };
    if let Some(n) = chat.as_ref().and_then(|c| c.get("name")).filter(|n| n.truthy()) {
        if !is_dev(n)? {
            return Ok(n.clone());
        }
    }
    if let Some(al) = child_al {
        return Ok(Jv::Str(al));
    }
    if let Some(al) = contact.get("alId").filter(|a| a.truthy()) {
        return Ok(al.clone());
    }
    Ok(Jv::Null)
}

/// The contact detail's name (`ContactDetailModal` `sharedName`, 442/4133;
/// 4477t): what the contact shares, else the row's [name] — when it is a name,
/// not a device id and not the AL-ID —, else the name I gave my own child
/// (`ownChildGivenName`, the fact `givenName`), the AL-ID, „Unbekannt".
fn detail_name(name: Option<&Jv>, unknown: &Jv, f: &Facts) -> R<Jv> {
    let shared = f.get("shared")?;
    let contact = f.get("contact")?;
    let raw = match shared.get("displayName").filter(|n| n.truthy()) {
        Some(n) => Some(n.clone()),
        None => name.cloned(),
    };
    let al = contact.get("alId").cloned();
    if let Some(r) = raw.filter(|r| r.truthy()) {
        if !is_dev(&r)? && !same(Some(&r), al.as_ref()) {
            return Ok(r);
        }
    }
    let given = f.get("givenName")?;
    if given.truthy() {
        return Ok(given.clone());
    }
    Ok(match al.filter(|a| a.truthy()) {
        Some(a) => a,
        None => unknown.clone(),
    })
}

/// `resolveContactAlId(id)`.
fn contact_al(f: &Facts) -> R<Jv> {
    let child_al = trim_opt(f.get("child")?.get("alId"))?.filter(|a| !a.is_empty());
    if let Some(al) = child_al {
        return Ok(Jv::Str(al));
    }
    let al = trim_opt(f.get("contact")?.get("alId"))?;
    Ok(match al {
        Some(a) if !a.is_empty() => Jv::Str(a),
        _ => Jv::Null,
    })
}

/// `ownKnownDisplayName()`.
fn own_known(f: &Facts) -> R<Jv> {
    let name = trim_opt(Some(f.get("identityName")?))?;
    if let Some(n) = name.filter(|n| !n.is_empty() && !is_device_id(n)) {
        return Ok(Jv::Str(n));
    }
    let al = f.get("alId")?.clone();
    Ok(if al.truthy() { al } else { Jv::Null })
}

fn or_unknown(v: Jv, unknown: &Jv) -> Jv {
    if matches!(v, Jv::Null) { unknown.clone() } else { v }
}

/// `resolvePeerName(id, wireName)`.
fn peer_name(id: &Jv, wire: Option<&Jv>, unknown: &Jv, f: &Facts) -> R<Jv> {
    let snapshot = match wire {
        Some(Jv::Str(u)) => trim(u).to_vec(),
        _ => Vec::new(),
    };
    if !snapshot.is_empty() && !id.is_str_units(&snapshot) && !is_device_id(&snapshot) {
        let al = contact_al(f)?;
        if !al.is_str_units(&snapshot) {
            return Ok(Jv::Str(snapshot));
        }
    }
    Ok(or_unknown(known(id, false, f)?, unknown))
}

trait Units {
    fn is_str_units(&self, u: &[u16]) -> bool;
}

impl Units for Jv {
    fn is_str_units(&self, u: &[u16]) -> bool {
        matches!(self, Jv::Str(x) if x == u)
    }
}

/// `[a, b].sort().join(':')` of two texts (UTF-16 order).
fn pair_room(a: &[u16], b: &[u16]) -> U16 {
    let (x, y) = if a <= b { (a, b) } else { (b, a) };
    let mut out = x.to_vec();
    out.push(b':' as u16);
    out.extend_from_slice(y);
    out
}

fn text_of(v: Option<&Jv>) -> Result<U16, CoreError> {
    match v {
        Some(Jv::Str(u)) => Ok(u.clone()),
        _ => Err(bad("a text is missing".into())),
    }
}

/// `getPeerIdFromRoomId(roomId, myId)`.
fn peer_from_room(room: &[u16], me: Option<&Jv>) -> Jv {
    let Some(me) = me.filter(|m| m.truthy()) else { return Jv::Null };
    if !room.contains(&(b':' as u16)) {
        return Jv::Null;
    }
    room.split(|&u| u == b':' as u16).find(|p| !me.is_str_units(p)).map_or(Jv::Null, s)
}

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

/// `buildGroupRecipients` (with `content`: `buildGroupContentRecipients`).
fn recipients(me: &Jv, members: &[Jv], f: &Facts, content: bool) -> R<Jv> {
    let blocked = list(Some(f.get("blocked")?));
    let mut out = Vec::new();
    for (i, m) in members.iter().enumerate() {
        let dev = m.get("deviceId").cloned().unwrap_or(Jv::Null);
        if same(Some(&dev), Some(me)) || blocked.get(i).is_some_and(Jv::truthy) {
            continue;
        }
        out.push((i, dev));
    }
    if content {
        let own = list(Some(f.get("ownPeer")?));
        out.retain(|(i, _)| !own.get(*i).is_some_and(Jv::truthy));
    }
    let me_u = text_of(Some(me))?;
    let mut l = Vec::new();
    for (_, dev) in out {
        let mut o = Jv::obj();
        let d = text_of(Some(&dev)).unwrap_or_else(|_| crate::cards::app::gossip::to_str(Some(&dev)));
        o.set("deviceId", dev);
        o.set("roomId", Jv::Str(pair_room(&me_u, &d)));
        l.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(l))
}

fn answer(q: &str, a: &Jv) -> R<Jv> {
    let f = Facts(a.get("f"));
    let id = a.get("id").cloned().unwrap_or(Jv::Null);
    let unknown = a.get("unknown").cloned().unwrap_or(Jv::Null);
    Ok(match q {
        "nick" => Jv::Str(nick(&id, &f)?),
        "known" => known(&id, !a.get("noNick").is_some_and(Jv::truthy), &f)?,
        "contactAlId" => contact_al(&f)?,
        "detailName" => detail_name(a.get("name"), &unknown, &f)?,
        "ownKnown" => own_known(&f)?,
        "ownShareable" => {
            let v = own_known(&f)?;
            if matches!(v, Jv::Null) { Jv::s("") } else { v }
        }
        "ownAs" => {
            // `furtherIdentityOfDevice(id)` is a fact: the further identity's nickname, or no further identity.
            let further = f.get("further")?;
            if !further.truthy() {
                let v = own_known(&f)?;
                return Ok(if matches!(v, Jv::Null) { Jv::s("") } else { v });
            }
            match trim_opt(Some(f.get("furtherNick")?))? {
                Some(n) if !n.is_empty() && !is_device_id(&n) => Jv::Str(n),
                _ => Jv::s(""),
            }
        }
        "ownAlIdAs" => {
            let further = f.get("further")?;
            if further.truthy() { f.get("furtherAlId")?.clone() } else { f.get("alId")?.clone() }
        }
        "mainLabel" => {
            let own = or_unknown(own_known(&f)?, &unknown);
            let al = f.get("alId")?.clone();
            let mut parts: Vec<U16> = Vec::new();
            for p in [own, al] {
                if !p.truthy() {
                    continue;
                }
                let t = crate::cards::app::gossip::to_str(Some(&p));
                if !parts.contains(&t) {
                    parts.push(t);
                }
            }
            Jv::Str(parts.join(&u16s(" · ")[..]))
        }
        "memberKnown" => {
            let me = a.get("me");
            if id.truthy() {
                let mine = same(Some(&id), me) || list(Some(f.get("ownDevices")?)).iter().any(|d| d.strict_eq(&id));
                if mine {
                    return own_known(&f);
                }
            }
            known(&id, true, &f)?
        }
        "hasLocalRow" => {
            if !id.truthy() {
                return Ok(Jv::Bool(false));
            }
            let local = known(&id, true, &f)?;
            if !local.truthy() {
                return Ok(Jv::Bool(false));
            }
            Jv::Bool(!local.strict_eq(&contact_al(&f)?))
        }
        "groupSender" => {
            let me = a.get("me");
            if id.truthy() && me.is_some_and(Jv::truthy) && same(Some(&id), me) {
                return Ok(or_unknown(own_known(&f)?, &unknown));
            }
            let (al, local) = if id.truthy() { (contact_al(&f)?, known(&id, true, &f)?) } else { (Jv::Null, Jv::Null) };
            if local.truthy() && !local.strict_eq(&al) {
                return Ok(local);
            }
            let wire = trim_opt(a.get("wire"))?;
            if let Some(w) = wire.filter(|w| !w.is_empty()) {
                if !is_device_id(&w) && !id.is_str_units(&w) {
                    return Ok(Jv::Str(w));
                }
            }
            if a.get("groupId").is_some_and(Jv::truthy) && id.truthy() {
                // `loadGroupMembers(groupId).find((m) => m.deviceId === id)?.displayName?.trim()`: the fact is that member.
                let member = trim_opt(f.get("member")?.get("displayName"))?;
                if let Some(m) = member.filter(|m| !m.is_empty()) {
                    if !is_device_id(&m) && !id.is_str_units(&m) {
                        return Ok(Jv::Str(m));
                    }
                }
            }
            if local.truthy() {
                return Ok(local);
            }
            unknown
        }
        "peerName" => peer_name(&id, a.get("wire"), &unknown, &f)?,
        "memberShareable" => {
            let named = peer_name(&id, a.get("wire"), &unknown, &f)?;
            if !named.strict_eq(&unknown) {
                return Ok(named);
            }
            match a.get("alId") {
                Some(Jv::Str(u)) if !trim(u).is_empty() => s(trim(u)),
                _ => named,
            }
        }
        "peerLabel" => {
            let n = nick(&id, &f)?;
            if !n.is_empty() {
                return Ok(Jv::Str(n));
            }
            let named = peer_name(&id, a.get("wire"), &unknown, &f)?;
            if !named.strict_eq(&unknown) && !named.strict_eq(&contact_al(&f)?) {
                return Ok(named);
            }
            let roster = f.get("roster")?;
            if matches!(roster, Jv::Null) { named } else { roster.clone() }
        }
        "requestKnown" => {
            let n = nick(&id, &f)?;
            if !n.is_empty() {
                return Ok(Jv::Str(n));
            }
            if let Some(Jv::Str(d)) = a.get("displayName") {
                let t = trim(d);
                if !t.is_empty() && !id.is_str_units(d) && !is_device_id(t) {
                    return Ok(s(&t[..t.len().min(100)]));
                }
            }
            let local = known(&id, true, &f)?;
            if local.truthy() {
                return Ok(local);
            }
            // 6958: the AL-ID the request brought — the sender's own word like its name, so
            // whatever this device knows goes first. Its shape is the caller's (`normalizeAlId`).
            match a.get("alId") {
                Some(Jv::Str(u)) if !trim(u).is_empty() && trim(u).len() <= AL_ID_MAX && !is_device_id(trim(u)) => s(trim(u)),
                _ => local,
            }
        }
        "peerFromRoom" => peer_from_room(&text_of(a.get("room"))?, a.get("me")),
        "canonicalRoom" => {
            let room = text_of(a.get("room"))?;
            let me = a.get("me");
            let Some(me) = me.filter(|m| m.truthy()) else { return Ok(s(&room)) };
            let peer = peer_from_room(&room, Some(me));
            if !peer.truthy() {
                return Ok(s(&room));
            }
            let me_u = text_of(Some(me))?;
            // The person index (`buildPersonIndex({ provenOnly: true }).personIdOf(peer)`), `null` when it threw.
            let person = f.get("person")?;
            if !matches!(person, Jv::Null) {
                let contacts = list(Some(f.get("contactIds")?));
                let has = |id: &Jv| contacts.iter().any(|c| c.strict_eq(id));
                if !person.strict_eq(&peer) && has(person) {
                    return Ok(Jv::Str(pair_room(&me_u, &text_of(Some(person))?)));
                }
                if person.strict_eq(&peer) && has(&peer) {
                    return Ok(s(&room));
                }
            }
            // `findContactByDevice(peer)`: the contact whose device roster holds the peer.
            let roster = f.get("deviceRoster")?;
            if roster.truthy() && !roster.strict_eq(&peer) {
                return Ok(Jv::Str(pair_room(&me_u, &text_of(Some(roster))?)));
            }
            s(&room)
        }
        "groupRecipients" => recipients(&a.get("me").cloned().unwrap_or(Jv::Null), &list(a.get("members")), &f, false)?,
        "contentRecipients" => recipients(&a.get("me").cloned().unwrap_or(Jv::Null), &list(a.get("members")), &f, true)?,
        "childLock" => {
            // `false`: the normal path; `true`: intercepted, nothing goes on; `{name}`: forwarded with this name.
            if !f.get("screened")?.truthy() {
                return Ok(Jv::Bool(false));
            }
            if f.get("strangersOff")?.truthy() {
                return Ok(Jv::Bool(true));
            }
            let given = match a.get("senderName") {
                Some(n @ Jv::Str(u)) if !trim(u).is_empty() && !n.strict_eq(&unknown) && !is_device_id(trim(u)) => Some(n.clone()),
                _ => None,
            };
            let name = match given {
                Some(n) => n,
                None => {
                    let k = known(&id, false, &f)?;
                    if !matches!(k, Jv::Null) {
                        k
                    } else {
                        let roster = f.get("roster")?;
                        let learned = || f.get("learned");
                        // `wireName(v)`: a text as it is, anything else none.
                        let wire = |v: &Jv| if matches!(v, Jv::Str(_)) { v.clone() } else { Jv::s("") };
                        if !matches!(roster, Jv::Null) {
                            wire(roster)
                        } else {
                            let l = learned()?;
                            if !matches!(l, Jv::Null) { wire(l) } else { Jv::s("") }
                        }
                    }
                }
            };
            let mut o = Jv::obj();
            o.set("name", name);
            Jv::Obj(o)
        }
        "notif" => {
            let push = a.get("push").cloned().unwrap_or(Jv::Null);
            let mut o = Jv::obj();
            o.set("push", push.clone());
            for k in ["messages", "calls", "sounds"] {
                o.set(k, Jv::Bool(true));
            }
            let stored = match a.get("stored") {
                Some(Jv::Str(u)) => crate::jsv::jv::lossy(u),
                _ => "{}".to_string(),
            };
            match Jv::parse(&stored) {
                Some(v) => {
                    // `{...defaults, ...JSON.parse(stored)}`
                    if !nullish(Some(&v)) {
                        for (k, x) in v.spread().iter() {
                            o.set(k, x.clone());
                        }
                    }
                    Jv::Obj(js_order(o))
                }
                None => Jv::Obj(o),
            }
        }
        other => return Err(Stop::Err(bad(format!("no question `{other}`")))),
    })
}

/// An object's members in JavaScript's own order: array indexes first, ascending, then the rest as they came.
fn js_order(o: crate::js::JsObject<Jv>) -> crate::js::JsObject<Jv> {
    let index = |k: &str| -> Option<u32> {
        let n: u32 = k.parse().ok()?;
        (n.to_string() == k && n != u32::MAX).then_some(n)
    };
    let mut idx: Vec<(u32, String, Jv)> = Vec::new();
    let mut rest: Vec<(String, Jv)> = Vec::new();
    for (k, v) in o.iter() {
        match index(k) {
            Some(n) => idx.push((n, k.to_string(), v.clone())),
            None => rest.push((k.to_string(), v.clone())),
        }
    }
    idx.sort_by_key(|x| x.0);
    let mut out = Jv::obj();
    for (_, k, v) in idx {
        out.set(&k, v);
    }
    for (k, v) in rest {
        out.set(&k, v);
    }
    out
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"names": {"q": "…", "a": "<arguments and facts as JSON text>"}}` →
/// `{"v": …}` or `{"need": [...]}` as a JSON text.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "names question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let mut out = Jv::obj();
    match answer(&q, &a) {
        Ok(v) => out.set("v", v),
        Err(Stop::Need(n)) => out.set("need", Jv::Arr(n.into_iter().map(Jv::s).collect())),
        Err(Stop::Err(e)) => return Err(e),
    }
    Ok(Value::String(Jv::Obj(out).text()))
}
