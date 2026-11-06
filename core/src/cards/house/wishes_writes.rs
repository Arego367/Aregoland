//! The house's Wünsche, slice d (card 6 6.141 part 9d, 4016d): the writers —
//! the decisions of the writing half of `space-wishes.ts` (2702, 2702an,
//! 2702x, 3004).
//!
//! * **The one way an own record leaves the device** (`writeOwn`): the house
//!   this device holds, the area switched on (a node's grant stays writable
//!   with it off — renaming or removing a node must reach its grant), this
//!   device a member, no running lock for a wish, sub-point, comment or vote,
//!   the record of exactly its form, the right to write it, then the store
//!   with its bound — refused as „full" at the bound, „unchanged" otherwise.
//!   Stamps run at least 1 ms after the record's previous one (a lagging clock
//!   must not lose an own change).
//! * **Each writer's record**: a wish in a category of the house's list (both
//!   trimmed), a sub-point, a comment, the one ballot per person (Ja/Nein in
//!   `votes`, „Egal" in its own list — an „Egal" still in `votes` moves there,
//!   a vote taken back leaves both), the answer per item, a hide, the
//!   founder's rules, a node's grant (its key reduced to `kty`, `crv`, `x`,
//!   `y`, its label trimmed and cut to 120 units), a report, a moderator's
//!   decision about the item's REAL author with the points the house rules
//!   give and their expiry, a lock's private reason and the lock, lifting it,
//!   taking points back.
//! * **What follows a decision**: the lock the ladder gives at the new total —
//!   a running longer lock is not shortened; and **what the screens read**:
//!   the house rules (or our defaults; a record from before categories keeps
//!   the default list), my ballot, my lock notice with the points counting
//!   now, whether a house has Wünsche, a node's grant, who hears of an answer.
//! * **The proof on the stored record** (`attachProof`): put on only while
//!   the stored record is still exactly the one that was signed.
//!
//! Signing, sending, the wake call of an answer and bringing a switched-on
//! node up to date stay web; a new record's id is asked of it (`newId`)
//! exactly where the record is built. The writers are the
//! action of part `wishes`.

use super::js;
use super::roles::{Run, Stop, S};
use super::store;
use super::sync::ask::iso_of;
use super::sync::members::{dot, opt, same, truthy};
use super::wishes::{self, member_id};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::type_err;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 10] = [
    "wishWrite", "attachWishProof", "wishLockTimes", "wishLockAfterDecision", "readWishRules", "ownBallot", "ownWishLockNotice",
    "spaceHasWishes", "wishNodeGrant", "verdictAudience",
];

/// The writers (the action of part `wishes`).
pub const WRITERS: [&str; 2] = ["wishWrite", "attachWishProof"];

const DAY_MS: f64 = 86_400_000.0;
/// `WISH_RULE_DEFAULTS` as the web holds them.
const DEFAULTS: &str = r#"{"spamPoints":1,"insultPoints":2,"windowDays":90,"ladder":[{"from":2,"days":1},{"from":4,"days":7},{"from":6,"days":30}],"banSuggestAt":10,"categories":["Allgemein","Idee","Fehler","Sonstiges"]}"#;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

fn lossy(t: &[u16]) -> String {
    crate::jsv::jv::lossy(t)
}

/// `s.trim()` — anything but a text throws.
fn clean(v: Option<&Jv>) -> S<Jv> {
    match v {
        Some(Jv::Str(t)) => Ok(Jv::Str(trim(t).to_vec())),
        _ => Err(type_err().into()),
    }
}

fn result(ok: bool, reason: Option<&str>, until: Option<Jv>, record: Option<Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("ok", Some(Jv::Bool(ok)));
    if let Some(r) = reason {
        o.set("reason", Some(s(r)));
    }
    if let Some(u) = until {
        o.set("until", Some(u));
    }
    if let Some(r) = record {
        o.set("record", Some(r));
    }
    o.done()
}

fn refused(reason: &str) -> Jv {
    result(false, Some(reason), None, None)
}

fn space_of(r: &Run, id: Option<&Jv>) -> S<Option<Jv>> {
    for sp in store::load(r.cx) {
        if same(dot(Some(&sp), "id")?.as_ref(), id) {
            return Ok(Some(sp));
        }
    }
    Ok(None)
}

/// `stampAfter(prev)`: now, and at least 1 ms after the previous stamp.
fn stamp_after(r: &mut Run, prev: Option<&Jv>) -> S<Jv> {
    let p = wishes::ts(r, prev)?;
    Ok(iso_of(r.at.max(p + 1.0)))
}

/// The first record of a kind whose `field` is `value`.
fn find(r: &mut Run, kind: &str, space: Option<&Jv>, field: &str, value: Option<&Jv>) -> S<Option<Jv>> {
    for rec in wishes::records(r, Some(&s(kind)), space)? {
        if same(dot(Some(&rec), field)?.as_ref(), value) {
            return Ok(Some(rec));
        }
    }
    Ok(None)
}

/// `newId()` (`crypto.randomUUID()`), asked of the web exactly where the
/// record is built — the web drew it there, and only there.
fn new_id(r: &mut Run) -> Jv {
    match r.ask.rule("newId", Vec::new()) {
        Some(serde_json::Value::String(t)) => Jv::Str(t.encode_utf16().collect()),
        _ => Jv::Null,
    }
}

fn prev_stamp(rec: &Option<Jv>) -> Option<Jv> {
    rec.as_ref().and_then(|p| opt(Some(p), "updatedAt").ok().flatten())
}

/// `writeOwn(spaceId, kind, build)` up to the signature.
fn write_own(r: &mut Run, space_id: Option<&Jv>, kind: &str, me: Option<&Jv>, build: &mut dyn FnMut(&mut Run, &Jv) -> S<Option<Jv>>) -> S<Jv> {
    let Some(space) = space_of(r, space_id)? else { return Ok(refused("no-house")) };
    let on = matches!(opt(dot(Some(&space), "features")?.as_ref(), "wishes")?, Some(Jv::Bool(true)));
    if !on && kind != "node" {
        return Ok(refused("feature-off"));
    }
    let me = me.cloned().unwrap_or_else(|| s(""));
    let Some(member) = member_id(r, Some(&space), Some(&me))?.filter(|m| m.truthy()) else { return Ok(refused("not-member")) };
    let k = s(kind);
    if ["wish", "point", "comment", "ballot"].contains(&kind) {
        let lock = wishes::active_lock(r, space_id, Some(&member), r.at)?;
        if lock.truthy() {
            return Ok(result(false, Some("locked"), lock.get("until").cloned(), None));
        }
    }
    let Some(record) = build(r, &member)? else { return Ok(refused("invalid")) };
    if wishes::well_formed(r, Some(&k), Some(&record))? != Some(true) {
        return Ok(refused("invalid"));
    }
    if wishes::may_write(r, Some(&space), Some(&k), Some(&record), Some(&me))? != Some(true) {
        return Ok(refused("not-allowed"));
    }
    let before = wishes::records(r, Some(&k), space_id)?.len();
    if !wishes::store(r, Some(&k), Some(&record))? {
        let cap = wishes::kind_of(Some(&k)).map(|k| k.cap).unwrap_or(0);
        return Ok(refused(if before >= cap { "full" } else { "unchanged" }));
    }
    Ok(result(true, None, None, Some(record)))
}

/// `readWishRules(spaceId)`.
pub(super) fn rules_of(r: &mut Run, space_id: Option<&Jv>) -> S<Jv> {
    let Some(rec) = wishes::records(r, Some(&s("rules")), space_id)?.into_iter().next() else { return Ok(Jv::parse(DEFAULTS).unwrap()) };
    let g = |k: &str| dot(Some(&rec), k);
    let ladder = match g("ladder")? {
        Some(Jv::Arr(steps)) => {
            let mut out = Vec::new();
            for st in steps {
                // `{ ...s }`: an object's own members; anything else spreads to nothing.
                out.push(match st {
                    Jv::Obj(o) => Jv::Obj(o),
                    Jv::Null => return Err(type_err().into()),
                    _ => Jv::Obj(Jv::obj()),
                });
            }
            Jv::Arr(out)
        }
        _ => return Err(type_err().into()),
    };
    let categories = match g("categories")? {
        None | Some(Jv::Null) => Jv::parse(DEFAULTS).unwrap().get("categories").cloned().unwrap(),
        Some(c) => Jv::Arr(js::iterate(&c)?),
    };
    let mut o = Lit::new();
    o.set("spamPoints", g("spamPoints")?)
        .set("insultPoints", g("insultPoints")?)
        .set("windowDays", g("windowDays")?)
        .set("ladder", Some(ladder))
        .set("banSuggestAt", g("banSuggestAt")?)
        .set("categories", Some(categories));
    Ok(o.done())
}

/// The points of a person's decisions that count at `now`.
pub(super) fn points_now(r: &mut Run, space_id: Option<&Jv>, person: &Jv, now: f64) -> S<f64> {
    let mut total = Jv::Num(0.0);
    for d in wishes::records(r, Some(&s("decision")), space_id)? {
        let g = |k: &str| d.get(k);
        if !same(g("personId"), Some(person)) || !is(g("outcome"), "violation") || truthy(g("revoked")) || !truthy(g("expiresAt")) {
            continue;
        }
        let until = super::roles::parse_stamp(r, g("expiresAt"))?.unwrap_or(f64::NAN);
        if until > now {
            total = crate::cards::people::js::plus(&total, g("points"));
        }
    }
    Ok(crate::cards::people::js::number(Some(&total)))
}

/// `ballot` per `castWishVote`.
fn ballot(r: &mut Run, space_id: Option<&Jv>, member: &Jv, item: Option<&Jv>, vote: Option<&Jv>) -> S<Jv> {
    let prev = find(r, "ballot", space_id, "voterId", Some(member))?;
    let mut votes = Jv::obj();
    let mut egal: Vec<Jv> = Vec::new();
    let add = |set: &mut Vec<Jv>, v: Jv| {
        if !set.iter().any(|x| x.strict_eq(&v)) {
            set.push(v);
        }
    };
    if let Some(e) = opt(prev.as_ref(), "egal")?.filter(|e| !matches!(e, Jv::Null)) {
        for x in js::iterate(&e)? {
            add(&mut egal, x);
        }
    }
    if let Some(Jv::Obj(pv)) = opt(prev.as_ref(), "votes")? {
        for (k, x) in pv.iter() {
            if is(Some(x), "egal") {
                add(&mut egal, s(k));
            } else {
                votes.set(k, x.clone());
            }
        }
    }
    let key = lossy(&js::string_of(item));
    votes.remove(&key);
    let item_v = item.cloned().unwrap_or(Jv::Null);
    egal.retain(|x| !x.strict_eq(&item_v));
    if is(vote, "egal") {
        add(&mut egal, item_v);
    } else if truthy(vote) {
        votes.set(&key, vote.cloned().unwrap());
    }
    let mut o = Lit::new();
    o.set("id", Some(wishes_id("ballot:", Some(member))))
        .set("spaceId", space_id.cloned())
        .set("voterId", Some(member.clone()))
        .set("votes", Some(Jv::Obj(votes)));
    if !egal.is_empty() {
        o.set("egal", Some(Jv::Arr(egal)));
    }
    o.set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
    Ok(o.done())
}

fn wishes_id(prefix: &str, v: Option<&Jv>) -> Jv {
    let mut out = u16s(prefix);
    out.extend(js::string_of(v));
    Jv::Str(out)
}

/// `bare`: a stored record without its proof, in its member order.
fn bare(rec: &Jv) -> Jv {
    match rec {
        Jv::Obj(o) => {
            let mut o = o.clone();
            o.remove("writeProof");
            Jv::Obj(o)
        }
        other => other.clone(),
    }
}

fn with(rec: Jv, k: &str, v: Jv) -> Jv {
    match rec {
        Jv::Obj(mut o) => {
            o.set(k, v);
            Jv::Obj(o)
        }
        other => other,
    }
}

/// `wishWrite(writer, spaceId, input, me, id)`.
fn write(r: &mut Run, writer: Option<&Jv>, space_id: Option<&Jv>, input: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let w = lossy(&js::string_of(writer));
    let i = |k: &str| dot(input, k);
    let sid = space_id.cloned();
    let now = iso_of(r.at);
    match w.as_str() {
        "postWish" => {
            let category = clean(i("category")?.as_ref())?;
            let rules = rules_of(r, space_id)?;
            let listed = match rules.get("categories") {
                Some(Jv::Arr(c)) => c.iter().any(|x| x.strict_eq(&category)),
                _ => false,
            };
            if !listed {
                return Ok(refused("invalid"));
            }
            let (text, cat) = (i("text")?, i("category")?);
            write_own(r, space_id, "wish", me, &mut |r, member| {
                let mut o = Lit::new();
                o.set("id", Some(new_id(r))).set("spaceId", sid.clone()).set("text", Some(clean(text.as_ref())?)).set("category", Some(clean(cat.as_ref())?))
                    .set("authorId", Some(member.clone())).set("createdAt", Some(now.clone())).set("updatedAt", Some(now.clone()));
                Ok(Some(o.done()))
            })
        }
        "addWishPoint" | "addWishComment" => {
            let kind = if w == "addWishPoint" { "point" } else { "comment" };
            let (wish, text) = (i("wishId")?, i("text")?);
            write_own(r, space_id, kind, me, &mut |r, member| {
                let mut o = Lit::new();
                o.set("id", Some(new_id(r))).set("spaceId", sid.clone()).set("wishId", wish.clone()).set("text", Some(clean(text.as_ref())?))
                    .set("authorId", Some(member.clone())).set("createdAt", Some(now.clone())).set("updatedAt", Some(now.clone()));
                Ok(Some(o.done()))
            })
        }
        "castWishVote" => {
            let (item, vote) = (i("itemId")?, i("vote")?);
            write_own(r, space_id, "ballot", me, &mut |r, member| Ok(Some(ballot(r, space_id, member, item.as_ref(), vote.as_ref())?)))
        }
        "setWishVerdict" => {
            let (item, item_kind, status, reason) = (i("itemId")?, i("itemKind")?, i("status")?, i("reason")?);
            write_own(r, space_id, "verdict", me, &mut |r, member| {
                let prev = find(r, "verdict", space_id, "itemId", item.as_ref())?;
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("verdict:", item.as_ref()))).set("spaceId", sid.clone()).set("itemId", item.clone()).set("itemKind", item_kind.clone())
                    .set("status", status.clone()).set("reason", Some(clean(reason.as_ref())?)).set("byId", Some(member.clone()))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "setWishHidden" => {
            let (target, tk, hidden, reason) = (i("targetId")?, i("targetKind")?, i("hidden")?, i("reason")?);
            write_own(r, space_id, "hide", me, &mut |r, member| {
                let prev = find(r, "hide", space_id, "targetId", target.as_ref())?;
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("hide:", target.as_ref()))).set("spaceId", sid.clone()).set("targetId", target.clone()).set("targetKind", tk.clone())
                    .set("hidden", hidden.clone()).set("reason", Some(clean(reason.as_ref())?)).set("byId", Some(member.clone()))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "setWishRules" => {
            let values = i("values")?;
            write_own(r, space_id, "rules", me, &mut |r, member| {
                let prev = wishes::records(r, Some(&s("rules")), space_id)?.into_iter().next();
                let v = |k: &str| dot(values.as_ref(), k);
                let mut ladder = Vec::new();
                for st in js::iterate(&v("ladder")?.ok_or_else(type_err)?)? {
                    let mut o = Lit::new();
                    o.set("from", dot(Some(&st), "from")?).set("days", dot(Some(&st), "days")?);
                    ladder.push(o.done());
                }
                let mut cats = Vec::new();
                for c in js::iterate(&v("categories")?.ok_or_else(type_err)?)? {
                    cats.push(clean(Some(&c))?);
                }
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("rules:", space_id))).set("spaceId", sid.clone()).set("byId", Some(member.clone()))
                    .set("spamPoints", v("spamPoints")?).set("insultPoints", v("insultPoints")?).set("windowDays", v("windowDays")?)
                    .set("ladder", Some(Jv::Arr(ladder))).set("banSuggestAt", v("banSuggestAt")?).set("categories", Some(Jv::Arr(cats)))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "setWishNode" => {
            let jwk = i("nodeKeyJwk")?;
            if matches!(jwk, None | Some(Jv::Null)) {
                return Err(type_err().into());
            }
            let mut key = Lit::new();
            for k in ["kty", "crv", "x", "y"] {
                key.set(k, dot(jwk.as_ref(), k)?);
            }
            let key = key.done();
            let (node, label, moderates) = (i("nodeId")?, i("label")?, i("moderates")?);
            write_own(r, space_id, "node", me, &mut |r, member| {
                let prev = find(r, "node", space_id, "nodeId", node.as_ref())?;
                let Jv::Str(t) = clean(label.as_ref())? else { unreachable!() };
                let cut: U16 = t[..t.len().min(wishes::WISH_NODE_LABEL_MAX)].to_vec();
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("node:", node.as_ref()))).set("spaceId", sid.clone()).set("nodeId", node.clone()).set("nodeKeyJwk", Some(key.clone()))
                    .set("label", Some(Jv::Str(cut))).set("moderates", moderates.clone()).set("byId", Some(member.clone()))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "reportWishItem" => {
            let (target, tk, offence) = (i("targetId")?, i("targetKind")?, i("offence")?);
            write_own(r, space_id, "report", me, &mut |r, member| {
                let mut o = Lit::new();
                o.set("id", Some(new_id(r))).set("spaceId", sid.clone()).set("targetId", target.clone()).set("targetKind", tk.clone()).set("offence", offence.clone())
                    .set("reporterId", Some(member.clone())).set("createdAt", Some(now.clone())).set("updatedAt", Some(now.clone()));
                Ok(Some(o.done()))
            })
        }
        "decideWishReport" => {
            let (target, tk, offence, outcome) = (i("targetId")?, i("targetKind")?, i("offence")?, i("outcome")?);
            let person = wishes::target_author(r, space_id, target.as_ref(), tk.as_ref())?;
            if !person.truthy() {
                return Ok(refused("invalid"));
            }
            let rules = rules_of(r, space_id)?;
            write_own(r, space_id, "decision", me, &mut |r, member| {
                let prev = find(r, "decision", space_id, "targetId", target.as_ref())?;
                let violation = is(outcome.as_ref(), "violation");
                let points = if violation { super::wishes_rules::points_for(offence.as_ref(), Some(&rules))? } else { Some(Jv::Num(0.0)) };
                let expires = if violation {
                    let days = crate::cards::people::js::number(rules.get("windowDays"));
                    iso_of(r.at + days * DAY_MS)
                } else {
                    Jv::Null
                };
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("decision:", target.as_ref()))).set("spaceId", sid.clone()).set("targetId", target.clone()).set("targetKind", tk.clone())
                    .set("personId", Some(person.clone())).set("offence", offence.clone()).set("outcome", outcome.clone()).set("points", points)
                    .set("decidedAt", Some(iso_of(r.at))).set("expiresAt", Some(expires)).set("revoked", Some(Jv::Bool(false))).set("byId", Some(member.clone()))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "setWishLockNote" => {
            let (person, set_at, reason) = (i("personId")?, i("lockSetAt")?, i("reason")?);
            let prev = find(r, "lockNote", space_id, "personId", person.as_ref())?;
            write_own(r, space_id, "lockNote", me, &mut |r, member| {
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("locknote:", person.as_ref()))).set("spaceId", sid.clone()).set("personId", person.clone()).set("lockSetAt", set_at.clone())
                    .set("reason", Some(clean(reason.as_ref())?)).set("byId", Some(member.clone()))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "setWishLock" => {
            let (person, set_at, until) = (i("personId")?, i("setAt")?, i("until")?);
            write_own(r, space_id, "lock", me, &mut |r, member| {
                let prev = find(r, "lock", space_id, "personId", person.as_ref())?;
                let mut o = Lit::new();
                o.set("id", Some(wishes_id("lock:", person.as_ref()))).set("spaceId", sid.clone()).set("personId", person.clone()).set("setAt", set_at.clone())
                    .set("until", until.clone()).set("lifted", Some(Jv::Bool(false))).set("byId", Some(member.clone()))
                    .set("updatedAt", Some(stamp_after(r, prev_stamp(&prev).as_ref())?));
                Ok(Some(o.done()))
            })
        }
        "liftWishLock" | "revokeWishPoints" => {
            let lift = w == "liftWishLock";
            let (kind, field, key) = if lift { ("lock", "personId", i("personId")?) } else { ("decision", "targetId", i("targetId")?) };
            let Some(prev) = find(r, kind, space_id, field, key.as_ref())? else { return Ok(refused("unchanged")) };
            if lift && truthy(prev.get("lifted")) {
                return Ok(refused("unchanged"));
            }
            if !lift && (!is(prev.get("outcome"), "violation") || truthy(prev.get("revoked"))) {
                return Ok(refused("unchanged"));
            }
            write_own(r, space_id, kind, me, &mut |r, member| {
                let flag = if lift { "lifted" } else { "revoked" };
                let rec = with(with(bare(&prev), flag, Jv::Bool(true)), "byId", member.clone());
                let stamp = stamp_after(r, prev.get("updatedAt"))?;
                Ok(Some(with(rec, "updatedAt", stamp)))
            })
        }
        _ => Err(Stop::Err(super::unknown("wishes", &w))),
    }
}

/// `attachProof(kind, record, proof)`: on the stored record while it is still the signed one.
fn attach(r: &mut Run, kind: Option<&Jv>, record: Option<&Jv>, proof: Option<Jv>) -> S<()> {
    let k = wishes::store_of(kind)?;
    let mut all = wishes::read_all(r.cx, k);
    let mut idx = None;
    for (n, x) in all.iter().enumerate() {
        if same(dot(Some(x), "id")?.as_ref(), dot(record, "id")?.as_ref()) && same(dot(Some(x), "spaceId")?.as_ref(), dot(record, "spaceId")?.as_ref()) {
            idx = Some(n);
            break;
        }
    }
    let Some(n) = idx else { return Ok(()) };
    if !same(dot(Some(&all[n]), "updatedAt")?.as_ref(), dot(record, "updatedAt")?.as_ref()) || truthy(dot(Some(&all[n]), "writeProof")?.as_ref()) {
        return Ok(());
    }
    all[n] = with(all[n].clone(), "writeProof", proof.unwrap_or(Jv::Null));
    if r.write {
        if let Some(k) = k {
            jsx::write(r.cx, k.key, &Jv::Arr(all).text());
        }
    }
    Ok(())
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "wishWrite" => {
            let (w, sid, input, me) = (a("writer")?, a("spaceId")?, a("input")?, a("me")?);
            Some(write(r, w.as_ref(), sid.as_ref(), input.as_ref(), me.as_ref())?)
        }
        "attachWishProof" => {
            let (kind, rec, proof) = (a("kind")?, a("record")?, a("proof")?);
            attach(r, kind.as_ref(), rec.as_ref(), proof)?;
            None
        }
        "wishLockTimes" => {
            // `setWishLock`'s check and its two stamps.
            let days = a("days")?;
            let ok = matches!(days, Some(Jv::Num(d)) if d.is_finite() && d.fract() == 0.0 && d >= 1.0 && d <= super::wishes_rules::MAX_LOCK_DAYS);
            if !ok {
                return Ok(Some(Jv::Null));
            }
            let d = crate::cards::people::js::number(days.as_ref());
            let mut o = Lit::new();
            o.set("setAt", Some(iso_of(r.at))).set("until", Some(iso_of(r.at + d * DAY_MS)));
            Some(o.done())
        }
        "wishLockAfterDecision" => {
            // „Verstoß" does what the preview said: the ladder at the new total; a running longer lock stays.
            let (sid, person) = (a("spaceId")?, a("personId")?);
            let person = person.unwrap_or(Jv::Null);
            let total = points_now(r, sid.as_ref(), &person, r.at)?;
            let rules = rules_of(r, sid.as_ref())?;
            let days = super::wishes_rules::lock_days_for(Some(&Jv::Num(total)), Some(&rules))?;
            let d = crate::cards::people::js::number(days.as_ref());
            let running = wishes::active_lock(r, sid.as_ref(), Some(&person), r.at)?;
            let until = if running.truthy() { super::roles::parse_stamp(r, running.get("until"))?.unwrap_or(f64::NAN) } else { f64::NAN };
            let lock = d > 0.0 && (!running.truthy() || until < r.at + d * DAY_MS);
            Some(Jv::Num(if lock { d } else { 0.0 }))
        }
        "readWishRules" => Some(rules_of(r, a("spaceId")?.as_ref())?),
        "ownBallot" => {
            let (sid, me) = (a("spaceId")?, a("me")?);
            let Some(space) = space_of(r, sid.as_ref())? else { return Ok(Some(Jv::Null)) };
            let Some(member) = member_id(r, Some(&space), me.as_ref())?.filter(|m| m.truthy()) else { return Ok(Some(Jv::Null)) };
            Some(find(r, "ballot", sid.as_ref(), "voterId", Some(&member))?.unwrap_or(Jv::Null))
        }
        "ownWishLockNotice" => {
            let (sid, now, me) = (a("spaceId")?, a("now")?, a("me")?);
            let now = match now {
                None => r.at,
                other => crate::cards::people::js::number(other.as_ref()),
            };
            let Some(space) = space_of(r, sid.as_ref())? else { return Ok(Some(Jv::Null)) };
            let Some(member) = member_id(r, Some(&space), me.as_ref())?.filter(|m| m.truthy()) else { return Ok(Some(Jv::Null)) };
            let lock = wishes::active_lock(r, sid.as_ref(), Some(&member), now)?;
            if !lock.truthy() {
                return Ok(Some(Jv::Null));
            }
            let mut reason = Jv::Null;
            for n in wishes::records(r, Some(&s("lockNote")), sid.as_ref())? {
                if same(dot(Some(&n), "personId")?.as_ref(), Some(&member)) && same(dot(Some(&n), "lockSetAt")?.as_ref(), lock.get("setAt")) {
                    reason = match opt(Some(&n), "reason")? {
                        None | Some(Jv::Null) => Jv::Null,
                        Some(x) => x,
                    };
                    break;
                }
            }
            let points = points_now(r, sid.as_ref(), &member, now)?;
            let mut o = Lit::new();
            o.set("until", lock.get("until").cloned()).set("reason", Some(reason)).set("points", Some(Jv::Num(points)));
            Some(o.done())
        }
        "spaceHasWishes" => Some(Jv::Bool(!wishes::records(r, Some(&s("wish")), a("spaceId")?.as_ref())?.is_empty())),
        "wishNodeGrant" => {
            let (sid, node) = (a("spaceId")?, a("nodeId")?);
            Some(find(r, "node", sid.as_ref(), "nodeId", node.as_ref())?.unwrap_or(Jv::Null))
        }
        "verdictAudience" => {
            let (sid, items, except) = (a("spaceId")?, a("itemIds")?, a("exceptMemberId")?);
            let items = js::iterate(&items.ok_or_else(type_err)?)?;
            let has = |v: Option<&Jv>| items.iter().any(|x| Some(x).zip(v).is_some_and(|(a, b)| a.strict_eq(b)));
            let mut out: Vec<Jv> = Vec::new();
            let put = |out: &mut Vec<Jv>, v: Option<Jv>| {
                let v = v.unwrap_or(Jv::Null);
                if !out.iter().any(|x| x.strict_eq(&v)) {
                    out.push(v);
                }
            };
            for kind in ["wish", "point"] {
                for rec in wishes::records(r, Some(&s(kind)), sid.as_ref())? {
                    if has(dot(Some(&rec), "id")?.as_ref()) {
                        put(&mut out, dot(Some(&rec), "authorId")?);
                    }
                }
            }
            for b in wishes::records(r, Some(&s("ballot")), sid.as_ref())? {
                let mut voted = false;
                for it in &items {
                    if !matches!(wishes::ballot_vote(Some(&b), Some(it))?, Jv::Null) {
                        voted = true;
                        break;
                    }
                }
                if voted {
                    put(&mut out, dot(Some(&b), "voterId")?);
                }
            }
            if let Some(e) = except.filter(|e| e.truthy()) {
                out.retain(|x| !x.strict_eq(&e));
            }
            Some(Jv::Arr(out))
        }
        _ => return Err(Stop::Err(super::unknown("roles", op))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_defaults_are_the_rules_module_s() {
        assert!(super::super::wishes_rules::valid(Some(&Jv::parse(DEFAULTS).unwrap())));
    }

    #[test]
    fn bare_drops_only_the_proof_and_keeps_the_order() {
        let rec = Jv::parse(r#"{"b":1,"writeProof":{"v":1},"a":2}"#).unwrap();
        assert_eq!(bare(&rec).text(), r#"{"b":1,"a":2}"#);
        assert_eq!(with(bare(&rec), "b", Jv::Num(3.0)).text(), r#"{"b":3,"a":2}"#);
    }
}
