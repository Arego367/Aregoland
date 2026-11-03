//! A circle group moving onto a bound id (4012f, card 6 6.141 part 5f, for
//! card 11.36) — `group-move.ts`: moving the content of an id, my own move
//! (1414/1450), following somebody else's (1414f/2950e), the start run, the
//! announcements still owed and their hook, whether a sender may tell me of a
//! move (1414bb/bn) and the proof an announcement carries, and the redirect of
//! a remembered id.
//!
//! THE ORDER IS THE RULE. The book first (a second attempt gets the same
//! target), the stamm data before any content (without a meta every pot holds
//! an orphan), the founder proof before the announcement, every content pot in
//! the order the purge clears them, the old id taken down only after the new
//! one has a home; a follow moves only what lies on this device, only from an
//! old id to a bound one, and the book's first target wins. Three grounds let
//! a sender tell me of a move — he is the owner entry, both are my own
//! devices, or the account-signed proof over exactly this move and announcer
//! with the owner device's certificate; the account key comes from the checked
//! founder proof, never from the packet.
//!
//! EVERY READ AND WRITE of another module — the stores, the book, the
//! signature checks, the signing — is asked of the web one at a time in the
//! order the web function made it (`GroupMoveDeps`), each with the number of
//! writes before it as its last argument (the turn, as in 4012e). The text
//! that is signed is the core's ([`canonical`]).

use serde_json::Value;

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 8] = [
    "moveGroupContentLocal", "followGroupMove", "migrateGroupsToBoundIds", "pendingGroupMoveAnnouncements",
    "markGroupMoveAnnounced", "currentGroupId", "mayAnnounceGroupMove", "buildGroupMoveProof",
];

/// The content pots, in the order the purge clears them (`purgeGroupContentLocal`).
const POTS: [&str; 13] = ["moments", "pinboard", "polls", "bring", "food", "timetable", "costs", "budget", "areaState", "settings", "attachments", "chatMove", "pendingFiles"];

/// The drafts that hang on a group id (as in `group-teardown.ts`).
const DRAFT_KEYS: [&str; 5] = ["chat:", "chat-editing:", "kreis-pinboard:", "kreis-pinboard-link:", "kreis-moment:"];

struct D<'r, 'a> {
    r: &'r mut Run<'a>,
    turn: u32,
}

fn t(v: &Jv) -> Value {
    arg_text(Some(v))
}

fn s(text: &str) -> Jv {
    Jv::Str(u16s(text))
}

impl D<'_, '_> {
    fn ask(&mut self, f: &str, mut args: Vec<Value>) -> S<Option<Jv>> {
        args.push(t(&Jv::Num(self.turn as f64)));
        match self.r.ask.rule(f, args).ok_or(Stop::Wait)? {
            Value::Null => Ok(None),
            Value::String(text) => Ok(Some(Jv::parse(&text).unwrap_or(Jv::Null))),
            other => Ok(Some(Jv::from_value(&other))),
        }
    }
    fn read(&mut self, f: &str, args: Vec<Value>) -> S<Option<Jv>> {
        self.ask(f, args)
    }
    fn write(&mut self, f: &str, args: Vec<Value>) -> S<Option<Jv>> {
        let out = self.ask(f, args)?;
        self.turn += 1;
        Ok(out)
    }
}

fn put(o: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    match v {
        Some(v) => o.set(k, v),
        None => {
            o.remove(k);
        }
    }
}

/// `v ?? fallback`.
fn or(v: Option<Jv>, fallback: Option<Jv>) -> Option<Jv> {
    match v {
        None | Some(Jv::Null) => fallback,
        v => v,
    }
}

/// What `for (const x of v)` and `v.some`/`v.find` walk.
fn list(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        _ => Err(pjs::type_err().into()),
    }
}

/// `v.length > 0` / `v.length === 0` (`null`/`undefined` throw).
fn len(v: Option<&Jv>) -> S<f64> {
    Ok(pjs::number(dot(v, "length")?.as_ref()))
}

fn len_zero(v: Option<&Jv>) -> S<bool> {
    Ok(matches!(dot(v, "length")?, Some(Jv::Num(n)) if n == 0.0))
}

/// `a.includes(x)` / `new Set(a).has(x)` over a list answer.
fn holds(v: Option<&Jv>, x: Option<&Jv>) -> S<bool> {
    Ok(list(v)?.iter().any(|e| same(Some(e), x)))
}

/// `groupMoveCanonical(newGroupId, movedFrom, announcer)` — the text an
/// account signs, with its own kind mark.
pub fn canonical(group: Option<&Jv>, from: Option<&Jv>, announcer: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    o.set("t", s("group_move"));
    put(&mut o, "group_id", group.cloned());
    put(&mut o, "moved_from", from.cloned());
    put(&mut o, "announcer", announcer.cloned());
    Jv::Str(u16s(&Jv::Obj(o).text()))
}

/// `moveGroupContentLocal(from, to)`.
fn move_content(d: &mut D, from: Option<&Jv>, to: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(from) || !truthy(to) || same(from, to) {
        return Ok(None);
    }
    for pot in POTS {
        d.write(pot, vec![arg_text(from), arg_text(to)])?;
    }
    if truthy(d.read("muted", vec![arg_text(from)])?.as_ref()) {
        d.write("setMuted", vec![arg_text(to), t(&Jv::Bool(true))])?;
        d.write("setMuted", vec![arg_text(from), t(&Jv::Bool(false))])?;
    }
    let (f, to_s) = (js::string_of(from), js::string_of(to));
    for k in DRAFT_KEYS {
        let key = |id: &U16| -> Jv { Jv::Str([u16s(k), id.clone()].concat()) };
        let text = d.read("readDraft", vec![t(&key(&f))])?;
        if !truthy(text.as_ref()) {
            continue;
        }
        d.write("writeDraft", vec![t(&key(&to_s)), arg_text(text.as_ref())])?;
        d.write("clearDraft", vec![t(&key(&f))])?;
    }
    Ok(None)
}

/// `{id, name, avatar, createdAt, …}` — the stamm data under the new id.
fn moved_meta(to: Option<&Jv>, meta: Option<&Jv>, from: Option<&Jv>, arrival_first: bool) -> S<Jv> {
    let mut m = Jv::obj();
    put(&mut m, "id", to.cloned());
    put(&mut m, "name", dot(meta, "name")?);
    put(&mut m, "avatar", dot(meta, "avatar")?);
    put(&mut m, "createdAt", dot(meta, "createdAt")?);
    if arrival_first {
        put(&mut m, "arrival", dot(meta, "arrival")?);
        put(&mut m, "movedFrom", from.cloned());
    } else {
        put(&mut m, "movedFrom", from.cloned());
        put(&mut m, "arrival", dot(meta, "arrival")?);
    }
    Ok(Jv::Obj(m))
}

/// The old id taken down after the move (stamm data without a delete note,
/// pending events, what could not come along) and the book's step done.
fn take_down(d: &mut D, old: Option<&Jv>) -> S<()> {
    for f in ["deleteMembers", "deleteMeta", "removePending", "purge", "finish"] {
        d.write(f, vec![arg_text(old)])?;
    }
    Ok(())
}

/// `moveOwnGroup(oldId, targetId?)`.
fn move_own(d: &mut D, old: Option<&Jv>, target: Option<&Jv>) -> S<Option<Jv>> {
    let new_id = match target {
        None | Some(Jv::Null) => d.read("derive", vec![arg_text(old)])?,
        Some(v) => Some(v.clone()),
    };
    if !truthy(new_id.as_ref()) {
        return Ok(None);
    }
    let to = d.write("begin", vec![arg_text(old), arg_text(new_id.as_ref())])?;
    if !truthy(to.as_ref()) {
        return Ok(None);
    }
    let to = to.as_ref();
    let meta = d.read("meta", vec![arg_text(old)])?;
    let members = d.read("members", vec![arg_text(old)])?;
    if truthy(meta.as_ref()) && !truthy(d.read("meta", vec![arg_text(to)])?.as_ref()) {
        let m = moved_meta(to, meta.as_ref(), old, false)?;
        d.write("saveMeta", vec![t(&m)])?;
    }
    if len(members.as_ref())? > 0.0 && len_zero(d.read("members", vec![arg_text(to)])?.as_ref())? {
        d.write("saveMembers", vec![arg_text(to), arg_text(members.as_ref())])?;
    }
    let now = d.read("members", vec![arg_text(to)])?;
    d.write("refreshProof", vec![arg_text(to), arg_text(now.as_ref())])?;
    move_content(d, old, to)?;
    take_down(d, old)?;
    let live = d.read("meta", vec![arg_text(to)])?;
    let name = or(opt(live.as_ref(), "name")?, or(opt(meta.as_ref(), "name")?, Some(s(""))));
    let mut out = Jv::obj();
    put(&mut out, "from", old.cloned());
    put(&mut out, "to", to.cloned());
    put(&mut out, "name", name);
    Ok(Some(Jv::Obj(out)))
}

/// `followGroupMove(from, to)`.
fn follow(d: &mut D, from: Option<&Jv>, to: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(from) || !truthy(to) || same(from, to) {
        return Ok(None);
    }
    if !truthy(d.read("isRoom", vec![arg_text(from)])?.as_ref())
        || truthy(d.read("isBound", vec![arg_text(from)])?.as_ref())
        || !truthy(d.read("isBound", vec![arg_text(to)])?.as_ref())
    {
        return Ok(None);
    }
    // 2950e: the book may already send this id elsewhere — that move stands.
    if !same(d.write("begin", vec![arg_text(from), arg_text(to)])?.as_ref(), to) {
        return Ok(None);
    }
    let mut followed = false;
    for m in list(d.read("allMoves", vec![])?.as_ref())? {
        if same(dot(Some(&m), "from")?.as_ref(), from) && truthy(dot(Some(&m), "done")?.as_ref()) {
            followed = true;
            break;
        }
    }
    if followed && !truthy(d.read("meta", vec![arg_text(from)])?.as_ref()) && len_zero(d.read("members", vec![arg_text(from)])?.as_ref())? {
        return Ok(None);
    }
    // Only my own local state under the old id moves — nothing from the wire.
    let source_meta = d.read("meta", vec![arg_text(from)])?;
    let source_members = d.read("members", vec![arg_text(from)])?;
    if truthy(source_meta.as_ref()) && !truthy(d.read("meta", vec![arg_text(to)])?.as_ref()) {
        let m = moved_meta(to, source_meta.as_ref(), from, true)?;
        d.write("saveMeta", vec![t(&m)])?;
    }
    if len(source_members.as_ref())? > 0.0 && len_zero(d.read("members", vec![arg_text(to)])?.as_ref())? {
        d.write("saveMembers", vec![arg_text(to), arg_text(source_members.as_ref())])?;
    }
    move_content(d, from, to)?;
    take_down(d, from)?;
    // The trigger passed on to my own devices (1414f), my own verdict.
    let meta = d.read("meta", vec![arg_text(to)])?;
    if !truthy(meta.as_ref()) {
        return Ok(None);
    }
    let m = meta.as_ref();
    if !same(dot(m, "movedFrom")?.as_ref(), from) {
        let mut next = m.map(Jv::spread).unwrap_or_default();
        put(&mut next, "movedFrom", from.cloned());
        d.write("saveMeta", vec![t(&Jv::Obj(next))])?;
    }
    // The card's name comes from the meta (1414e).
    let chat = d.read("chat", vec![arg_text(to)])?;
    if truthy(chat.as_ref()) {
        let c = chat.as_ref();
        let picture = or(dot(m, "avatar")?, dot(c, "avatarUrl")?);
        if !same(dot(c, "name")?.as_ref(), dot(m, "name")?.as_ref()) || !same(dot(c, "avatarUrl")?.as_ref(), picture.as_ref()) {
            let mut next = c.map(Jv::spread).unwrap_or_default();
            put(&mut next, "name", dot(m, "name")?);
            put(&mut next, "avatarUrl", picture);
            d.write("saveChat", vec![t(&Jv::Obj(next))])?;
        }
    }
    Ok(None)
}

/// `ownUnboundGroupIds(myDeviceId)` — the old-kind ids I found, account-wide.
fn own_unbound(d: &mut D, me: Option<&Jv>) -> S<Vec<Jv>> {
    let mut out = Vec::new();
    for id in list(d.read("memberGroupIds", vec![])?.as_ref())? {
        let i = Some(&id);
        if !truthy(d.read("isRoom", vec![arg_text(i)])?.as_ref()) || truthy(d.read("isBound", vec![arg_text(i)])?.as_ref()) {
            continue;
        }
        if truthy(d.read("movedTo", vec![arg_text(i)])?.as_ref()) {
            continue;
        }
        if truthy(opt(d.read("meta", vec![arg_text(i)])?.as_ref(), "system")?.as_ref()) {
            continue;
        }
        // 3301 (H5c): a profile's group never moves.
        if !matches!(d.read("kreisIdentity", vec![arg_text(i)])?, Some(Jv::Null)) || matches!(d.read("kreisDevice", vec![arg_text(i)])?, Some(Jv::Null)) {
            continue;
        }
        if !truthy(d.read("mine", vec![arg_text(i), arg_text(me)])?.as_ref()) {
            continue;
        }
        // 2950e: a second owner beside me came from the wire — no move on its own.
        if truthy(d.read("foreignOwner", vec![arg_text(i), arg_text(me)])?.as_ref()) {
            continue;
        }
        out.push(id);
    }
    Ok(out)
}

/// `migrateGroupsToBoundIds(myDeviceId)`: resume, then my own unbound groups.
fn migrate(d: &mut D, me: Option<&Jv>) -> S<Option<Jv>> {
    let mut done = Vec::new();
    if !truthy(me) {
        return Ok(Some(Jv::Arr(done)));
    }
    for open in list(d.read("openMoves", vec![])?.as_ref())? {
        let (from, to) = (dot(Some(&open), "from")?, dot(Some(&open), "to")?);
        // A move resumes on its own target (`targetId ?? derive`).
        if let Some(r) = move_own(d, from.as_ref(), to.as_ref())? {
            done.push(r);
        }
    }
    for id in own_unbound(d, me)? {
        if let Some(r) = move_own(d, Some(&id), None)? {
            done.push(r);
        }
    }
    Ok(Some(Jv::Arr(done)))
}

/// `ownFoundedGroup(to, myDeviceId)`: the owner entry is me or one of my own devices.
fn own_founded(d: &mut D, to: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    let mut founder: Option<Jv> = None;
    for m in list(d.read("members", vec![arg_text(to)])?.as_ref())? {
        if same(dot(Some(&m), "role")?.as_ref(), Some(&s("owner"))) {
            founder = opt(Some(&m), "deviceId")?;
            break;
        }
    }
    let founder = or(founder, Some(s("")));
    if !truthy(founder.as_ref()) {
        return Ok(false);
    }
    if same(founder.as_ref(), me) {
        return Ok(true);
    }
    holds(d.read("ownLinked", vec![])?.as_ref(), founder.as_ref())
}

/// `pendingGroupMoveAnnouncements(myDeviceId)`.
fn pending(d: &mut D, me: Option<&Jv>) -> S<Option<Jv>> {
    let mut out = Vec::new();
    if !truthy(me) {
        return Ok(Some(Jv::Arr(out)));
    }
    for entry in list(d.read("unannounced", vec![])?.as_ref())? {
        let (from, to) = (dot(Some(&entry), "from")?, dot(Some(&entry), "to")?);
        if !own_founded(d, to.as_ref(), me)? {
            continue;
        }
        let meta = d.read("meta", vec![arg_text(to.as_ref())])?;
        if !truthy(meta.as_ref()) {
            continue;
        }
        let mut o = Jv::obj();
        put(&mut o, "from", from);
        put(&mut o, "to", to);
        put(&mut o, "name", dot(meta.as_ref(), "name")?);
        out.push(Jv::Obj(o));
    }
    Ok(Some(Jv::Arr(out)))
}

/// `mayAnnounceGroupMove(args)` — the one question about a move.
fn may_announce(d: &mut D, a: Option<&Jv>) -> S<Option<Jv>> {
    let no = Ok(Some(Jv::Bool(false)));
    let from = dot(a, "movedFrom")?;
    let group = dot(a, "newGroupId")?;
    let sender = dot(a, "senderDeviceId")?;
    let owners = dot(a, "ownerDeviceIds")?;
    let proof = dot(a, "proof")?;
    let key = dot(a, "founderAccountKeyJwk")?;
    if !truthy(from.as_ref()) || !truthy(group.as_ref()) || !truthy(sender.as_ref()) || len_zero(owners.as_ref())? {
        return no;
    }
    // (1) + (2): I know the sender myself as the owner.
    for id in list(owners.as_ref())? {
        if same(Some(&id), sender.as_ref()) {
            return Ok(Some(Jv::Bool(true)));
        }
        if truthy(Some(&id)) && truthy(sender.as_ref()) {
            let own = d.read("ownLinked", vec![])?;
            if holds(own.as_ref(), Some(&id))? && holds(own.as_ref(), sender.as_ref())? {
                return Ok(Some(Jv::Bool(true)));
            }
        }
    }
    // (3) The proof — worthless without the key from the CHECKED founder proof.
    if !truthy(proof.as_ref()) || !truthy(key.as_ref()) {
        return no;
    }
    let p = proof.as_ref();
    if !same(dot(p, "movedFrom")?.as_ref(), from.as_ref()) || !same(dot(p, "announcer")?.as_ref(), sender.as_ref()) {
        return no;
    }
    let text = canonical(group.as_ref(), from.as_ref(), sender.as_ref());
    let signed = d.read("verifySignature", vec![arg_text(key.as_ref()), arg_text(dot(p, "signature")?.as_ref()), t(&text)])?;
    if !truthy(signed.as_ref()) {
        return no;
    }
    let owner = dot(p, "owner")?;
    if !truthy(owner.as_ref()) || !holds(owners.as_ref(), dot(owner.as_ref(), "deviceId")?.as_ref())? {
        return no;
    }
    let o = owner.as_ref();
    let mut cert = Jv::obj();
    put(&mut cert, "deviceId", dot(o, "deviceId")?);
    put(&mut cert, "identityPublicKeyJwk", dot(o, "publicKeyJwk")?);
    put(&mut cert, "accountKeyJwk", key);
    put(&mut cert, "accountKeyCert", dot(o, "accountKeyCert")?);
    d.read("verifyCert", vec![t(&Jv::Obj(cert))])
}

/// `buildGroupMoveProof(args)`: `undefined` when something is missing.
fn build_proof(d: &mut D, a: Option<&Jv>) -> S<Option<Jv>> {
    let from = dot(a, "movedFrom")?;
    let group = dot(a, "newGroupId")?;
    let announcer = dot(a, "announcer")?;
    let owner = dot(a, "ownerDeviceId")?;
    if !truthy(from.as_ref()) || !truthy(group.as_ref()) || !truthy(announcer.as_ref()) || !truthy(owner.as_ref()) {
        return Ok(None);
    }
    let entry = d.read("rosterEntry", vec![arg_text(owner.as_ref())])?;
    let jwk = opt(entry.as_ref(), "publicKeyJwk")?;
    if !truthy(jwk.as_ref()) || !truthy(dot(entry.as_ref(), "accountKeyCert")?.as_ref()) {
        return Ok(None);
    }
    let text = canonical(group.as_ref(), from.as_ref(), announcer.as_ref());
    let signature = d.read("sign", vec![t(&text)])?;
    if !truthy(signature.as_ref()) {
        return Ok(None);
    }
    let mut o = Jv::obj();
    put(&mut o, "movedFrom", from);
    put(&mut o, "announcer", announcer);
    put(&mut o, "signature", signature);
    let mut w = Jv::obj();
    put(&mut w, "deviceId", owner);
    put(&mut w, "publicKeyJwk", jwk);
    put(&mut w, "accountKeyCert", dot(entry.as_ref(), "accountKeyCert")?);
    o.set("owner", Jv::Obj(w));
    Ok(Some(Jv::Obj(o)))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let (x, y) = match op {
        "moveGroupContentLocal" | "followGroupMove" => (a("from")?, a("to")?),
        "migrateGroupsToBoundIds" | "pendingGroupMoveAnnouncements" => (a("myDeviceId")?, None),
        "markGroupMoveAnnounced" => (a("from")?, None),
        "currentGroupId" => (a("id")?, None),
        "mayAnnounceGroupMove" | "buildGroupMoveProof" => (a("args")?, None),
        _ => return Err(super::unknown("roles", op).into()),
    };
    let d = &mut D { r, turn: 0 };
    let (x, y) = (x.as_ref(), y.as_ref());
    match op {
        "moveGroupContentLocal" => move_content(d, x, y),
        "followGroupMove" => follow(d, x, y),
        "migrateGroupsToBoundIds" => migrate(d, x),
        "pendingGroupMoveAnnouncements" => pending(d, x),
        "markGroupMoveAnnounced" => {
            d.write("finishAnnounce", vec![arg_text(x)])?;
            Ok(None)
        }
        "currentGroupId" => {
            if !truthy(x) {
                return Ok(x.cloned());
            }
            let to = d.read("movedTo", vec![arg_text(x)])?;
            Ok(if truthy(to.as_ref()) { to } else { x.cloned() })
        }
        "mayAnnounceGroupMove" => may_announce(d, x),
        _ => build_proof(d, x),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_signed_text_carries_its_kind() {
        let text = canonical(Some(&s("group-gx")), Some(&s("group-old")), Some(&s("dev")));
        assert_eq!(text, s(r#"{"v":1,"t":"group_move","group_id":"group-gx","moved_from":"group-old","announcer":"dev"}"#));
    }
}
