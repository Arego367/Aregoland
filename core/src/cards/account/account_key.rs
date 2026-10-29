//! The account key's stored record and its rules (card 2 „Konto-Schlüssel",
//! 635 layer 2, 1409m, 1843, 2943), moved into the core from
//! `src/app/lib/account-key.ts` (3642o, card 2 rest part 5, 3906e):
//!
//! * the record `aregoland_account_key` (public and private half, `createdAt`,
//!   the own succession chain `lineage`) — read with only well-formed
//!   successions kept (the last 16), written back as built;
//! * the private halves of retired own keys (`aregoland_account_key_retired`,
//!   the last 16, one per public key — only to open old download grants);
//! * the fresh-pairing marker that holds back making an own key;
//! * which of two keys is the same identity (the canonical public form) and
//!   the convergence rule (the oldest wins, a tie goes to the smaller public
//!   key; a device that ever changed its key, a retired one and a key older
//!   than the 14-day window converge into no foreign key);
//! * the guard after the awaits (the stored record is still the one read);
//! * the chain kept on the same key (only links that lead to our key, the own
//!   chain never pushed out) and the union of two chains (the last 16);
//! * the derivation of a stable secret from the private half (HKDF-SHA-256,
//!   1450).
//!
//! **Start module** (card 0.134.5): the public key is read synchronously at
//! the start — every pairing payload and device list signs with it.
//!
//! What stays on the web: making key pairs and every signature (WebCrypto),
//! checking that a private half belongs to its public half, checking and
//! making successions and the lineage graph (`account-key-lineage.ts`, its
//! own step), the further identities' own keys (`identities/`), the sync pot
//! and its announcements, the write queue and the page's events.
//!
//! **JavaScript's rules kept.** Records cross as JSON text and keep their
//! member order; a public key's canonical form is `JSON.stringify` of its four
//! curve members, compared by UTF-16 units; `Date.parse` reads the forms
//! devices write. A member read on `null` throws where the web threw.

use serde_json::{json, Value};

use crate::cards::account::roster::{member, text, truthy, Io};
use crate::doors::keys;
use crate::formats::account::derive_from_account_key;
use crate::js::{parse_iso, JsObject};
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// TS `MAX_CARRIED_SUCCESSIONS`: how much of the own chain a record carries.
const MAX_CARRIED: usize = 16;
/// TS `MAX_RETIRED_KEYS`.
const MAX_RETIRED: usize = 16;
/// TS `CONVERGE_WINDOW_MS` (1843): a key older than this converges into no
/// foreign, older one — the same span as the old account secret's grace.
const CONVERGE_WINDOW_MS: i64 = 14 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `loadStored`: the record's text, or `null`.
    Record,
    /// TS `getAccountPublicKeyJwk` for the page's own identity.
    PublicJwk,
    /// TS `getAccountKeyLineage` for the page's own identity.
    Lineage,
    /// The retired keys' list as `findOwnAccountKeyByFingerprint` reads it;
    /// `null` when it does not parse.
    Retired,
    /// TS `isAwaitingInitialSync`.
    Awaiting,
    /// TS `accountPublicKeyMatches(a, b)`.
    Matches { a: Option<Jv>, b: Option<Jv> },
    /// The shape `mergeAccountKey` and `adoptAccountKeyFromIssuer` take.
    Shape { incoming: Option<Jv> },
    /// The convergence verdict of a foreign key against the stored one:
    /// `"announce"` (ours stays and is offered again), `"refuse"`, `"take"`.
    Converge { incoming: Jv, local: Jv, local_retired: bool },
    /// TS `storedStillIs(local)`.
    StillIs { local: Option<Jv> },
    /// TS `chainedLineage(head, own, offered)`.
    Chained { head: Jv, own: Option<Jv>, offered: Jv },
    /// TS `unionLineage(a, b)`.
    Union { a: Option<Jv>, b: Option<Jv> },
    /// TS `deriveFromAccountKey(info, byteLength)`: the bytes, or `null`.
    Derive { info: String, len: f64 },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `saveStored(rec)`, with `lineage` set on it when given (`{ ...rec,
    /// lineage }`); `false` when the store refused.
    Save { rec: Jv, lineage: Option<Jv> },
    /// TS `keepRetiredPrivate(rec)`.
    KeepRetired { rec: Option<Jv> },
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("accountKey: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "accountKey question")?;
        let out = match q.as_str() {
            "record" => Query::Record,
            "publicJwk" => Query::PublicJwk,
            "lineage" => Query::Lineage,
            "retired" => Query::Retired,
            "awaiting" => Query::Awaiting,
            "matches" => Query::Matches { a: opt_text(&mut m, "a")?, b: opt_text(&mut m, "b")? },
            "shape" => Query::Shape { incoming: opt_text(&mut m, "incoming")? },
            "converge" => Query::Converge { incoming: text(&mut m, "incoming")?, local: text(&mut m, "local")?, local_retired: m.bool("localRetired")? },
            "stillIs" => Query::StillIs { local: opt_text(&mut m, "local")? },
            "chained" => Query::Chained { head: text(&mut m, "head")?, own: opt_text(&mut m, "own")?, offered: text(&mut m, "offered")? },
            "union" => Query::Union { a: opt_text(&mut m, "a")?, b: opt_text(&mut m, "b")? },
            "derive" => Query::Derive { info: m.string("info")?, len: m.number("len")? },
            other => return Err(format!("accountKey question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "accountKey action")?;
        let out = match op.as_str() {
            "save" => Action::Save { rec: text(&mut m, "rec")?, lineage: opt_text(&mut m, "lineage")? },
            "keepRetired" => Action::KeepRetired { rec: opt_text(&mut m, "rec")? },
            other => return Err(format!("accountKey action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the rules ───────────────────────────────────────────────────────────────

/// TS `canonicalPublicJwk`: `""` for no key, else `JSON.stringify` of the four
/// curve members in a fixed order (absent ones left out).
pub(super) fn canonical(jwk: Option<&Jv>) -> String {
    if !truthy(jwk) {
        return String::new();
    }
    let mut o = JsObject::new();
    for k in ["kty", "crv", "x", "y"] {
        if let Some(v) = member(jwk, k) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o).text()
}

/// TS `accountPublicKeyMatches`.
pub(super) fn matches(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    let ca = canonical(a);
    !ca.is_empty() && ca == canonical(b)
}

/// `a < b` of two strings, by UTF-16 units.
fn utf16_less(a: &str, b: &str) -> bool {
    a.encode_utf16().lt(b.encode_utf16())
}

/// `Date.parse(v)`; `None` for NaN.
fn time(v: Option<&Jv>) -> Option<i64> {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)),
        _ => None,
    }
}

/// TS `incomingWins`: the older key wins; a tie (or a time that does not
/// read) goes to the smaller canonical public key.
fn incoming_wins(incoming: &Jv, local: &Jv) -> bool {
    let ti = time(incoming.get("createdAt"));
    let tl = time(local.get("createdAt"));
    if let (Some(ti), Some(tl)) = (ti, tl) {
        if ti != tl {
            return ti < tl;
        }
    }
    utf16_less(&canonical(incoming.get("publicKeyJwk")), &canonical(local.get("publicKeyJwk")))
}

/// `${r.prevSig}\0${r.nextSig}` — a link's identity.
fn link_key(r: &Jv) -> String {
    let s = |k: &str| match r.get(k) {
        None => "undefined".to_string(),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Null) => "null".to_string(),
        Some(other) => other.text(),
    };
    format!("{}\u{0}{}", s("prevSig"), s("nextSig"))
}

/// The point of a key as a succession carries it (`typeof … === "object"`
/// with text `x` and `y`).
fn point(v: Option<&Jv>) -> bool {
    match v {
        Some(Jv::Obj(o)) => matches!(o.get("x"), Some(Jv::Str(_))) && matches!(o.get("y"), Some(Jv::Str(_))),
        Some(Jv::Arr(_)) => false,
        _ => false,
    }
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// TS `wellFormedSuccession` (account-key-lineage.ts).
pub(super) fn well_formed(r: &Jv) -> bool {
    r.truthy()
        && matches!(r.get("v"), Some(Jv::Num(n)) if *n == 1.0)
        && (r.get("kind").is_some_and(|k| k.is_str("rotate") || k.is_str("merge")))
        && point(r.get("prev"))
        && point(r.get("next"))
        && matches!(r.get("at"), Some(Jv::Str(_)))
        && nonempty_str(r.get("prevSig"))
        && nonempty_str(r.get("nextSig"))
        && canonical(r.get("prev")) != canonical(r.get("next"))
}

/// TS `carriedSuccessions`: the well-formed ones, the last 16.
pub(super) fn carried(chain: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Arr(a)) = chain else { return Vec::new() };
    let kept: Vec<Jv> = a.iter().filter(|r| well_formed(r)).cloned().collect();
    last(kept, MAX_CARRIED)
}

fn last(v: Vec<Jv>, n: usize) -> Vec<Jv> {
    let from = v.len().saturating_sub(n);
    v.into_iter().skip(from).collect()
}

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// TS `loadStored`.
fn load(io: &Io) -> Option<Jv> {
    let parsed = Jv::parse(&io.get(&keys::AREGOLAND_ACCOUNT_KEY).unwrap_or_else(|| "null".into()))?;
    if !parsed.is_obj() || !truthy(parsed.get("publicKeyJwk")) || !truthy(parsed.get("privateKeyJwk")) || !matches!(parsed.get("createdAt"), Some(Jv::Str(_))) {
        return None;
    }
    let mut rec = parsed.spread();
    rec.set("lineage", Jv::Arr(carried(parsed.get("lineage"))));
    Some(Jv::Obj(rec))
}

/// TS `lineageFingerprint`.
fn lineage_fp(v: Option<&Jv>) -> String {
    list(v).iter().map(link_key).collect::<Vec<_>>().join("\u{1}")
}

/// TS `storedStillIs`.
fn still_is(io: &Io, local: Option<&Jv>) -> bool {
    let local = local.filter(|l| l.truthy());
    match (local, load(io)) {
        (None, None) => true,
        (Some(l), Some(now)) => {
            matches(now.get("publicKeyJwk"), l.get("publicKeyJwk"))
                && match (now.get("createdAt"), l.get("createdAt")) {
                    (Some(a), Some(b)) => a.strict_eq(b),
                    (None, None) => true,
                    _ => false,
                }
                && lineage_fp(now.get("lineage")) == lineage_fp(l.get("lineage"))
        }
        _ => false,
    }
}

/// TS `chainedLineage` (2943): only the offered links that lead back to our
/// key, older ones first; the own chain is never pushed out.
fn chained(head: &Jv, own: Option<&Jv>, offered: &Jv) -> Vec<Jv> {
    let own_list = list(own);
    let mut known: Vec<String> = own_list.iter().map(link_key).collect();
    let mut pool = own_list.clone();
    pool.extend(list(Some(offered)));
    let mut added: Vec<Jv> = Vec::new();
    let mut cur = head.clone();
    let mut visited = vec![canonical(Some(head))];
    for _ in 0..pool.len() {
        let Some(step) = pool.iter().find(|r| matches(r.get("next"), Some(&cur))).cloned() else { break };
        let k = link_key(&step);
        if !known.contains(&k) {
            known.push(k);
            added.insert(0, step.clone());
        }
        cur = step.get("prev").cloned().unwrap_or(Jv::Null);
        let c = canonical(Some(&cur));
        if visited.contains(&c) {
            break;
        }
        visited.push(c);
    }
    let room = MAX_CARRIED.saturating_sub(own_list.len());
    let mut out = last(added, room);
    out.extend(own_list);
    out
}

/// TS `unionLineage`: order kept, doubles dropped, the last 16.
fn union(a: Option<&Jv>, b: Option<&Jv>) -> Vec<Jv> {
    let mut out = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for r in list(a).into_iter().chain(list(b)) {
        let k = link_key(&r);
        if seen.contains(&k) {
            continue;
        }
        seen.push(k);
        out.push(r);
    }
    last(out, MAX_CARRIED)
}

/// The convergence of a foreign key into the stored one (`mergeAccountKey`).
fn converge(io: &Io, incoming: &Jv, local: &Jv, local_retired: bool) -> &'static str {
    if !list(local.get("lineage")).is_empty() {
        return "announce";
    }
    if local_retired {
        return "refuse";
    }
    if !incoming_wins(incoming, local) {
        return "announce";
    }
    match time(local.get("createdAt")) {
        Some(t) if io.now - t <= CONVERGE_WINDOW_MS => "take",
        _ => "refuse",
    }
}

/// TS `keepRetiredPrivate`.
fn keep_retired(io: &mut Io, rec: Option<&Jv>) -> Result<(), CoreError> {
    let Some(rec) = rec.filter(|r| r.truthy()) else { return Ok(()) };
    if !truthy(rec.get("privateKeyJwk")) || !truthy(rec.get("publicKeyJwk")) {
        return Ok(());
    }
    let mut all = match Jv::parse(&io.get(&keys::AREGOLAND_ACCOUNT_KEY_RETIRED).unwrap_or_else(|| "[]".into())) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    for k in &all {
        if matches(k.prop("publicKeyJwk")?, rec.get("publicKeyJwk")) {
            return Ok(());
        }
    }
    let mut kept = JsObject::new();
    kept.set("publicKeyJwk", rec.get("publicKeyJwk").cloned().unwrap_or(Jv::Null));
    kept.set("privateKeyJwk", rec.get("privateKeyJwk").cloned().unwrap_or(Jv::Null));
    all.push(Jv::Obj(kept));
    io.put(&keys::AREGOLAND_ACCOUNT_KEY_RETIRED, &Jv::Arr(last(all, MAX_RETIRED)).text());
    Ok(())
}

fn derive(io: &Io, info: &str, len: f64) -> Value {
    let d = load(io).and_then(|r| r.get("privateKeyJwk").and_then(|p| p.get("d")).cloned());
    let Some(Jv::Str(d)) = d else { return Value::Null };
    if d.is_empty() || info.is_empty() || len.fract() != 0.0 || !(1.0..=64.0).contains(&len) {
        return Value::Null;
    }
    match derive_from_account_key(&lossy(&d), info, len as usize) {
        Ok(bytes) => json!(bytes.to_vec()),
        Err(_) => Value::Null,
    }
}

fn text_or_null(v: Option<Jv>) -> Value {
    v.map_or(Value::Null, |v| json!(v.text()))
}

// ── the part ────────────────────────────────────────────────────────────────

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let mut io = Io::new(cx);
    let out = match a {
        Action::Save { rec, lineage } => {
            let rec = match lineage {
                Some(l) => {
                    let mut o = rec.spread();
                    o.set("lineage", l);
                    Jv::Obj(o)
                }
                None => rec,
            };
            json!(io.put(&keys::AREGOLAND_ACCOUNT_KEY, &rec.text()))
        }
        Action::KeepRetired { rec } => {
            keep_retired(&mut io, rec.as_ref())?;
            Value::Null
        }
    };
    Ok((out, io.wrote))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    let io = Io::new(cx);
    Ok(match q {
        Query::Record => text_or_null(load(&io)),
        Query::PublicJwk => text_or_null(load(&io).and_then(|r| r.get("publicKeyJwk").cloned())),
        Query::Lineage => json!(Jv::Arr(load(&io).map(|r| list(r.get("lineage"))).unwrap_or_default()).text()),
        Query::Retired => match Jv::parse(&io.get(&keys::AREGOLAND_ACCOUNT_KEY_RETIRED).unwrap_or_else(|| "[]".into())) {
            None => Value::Null,
            Some(Jv::Arr(a)) => json!(Jv::Arr(a).text()),
            Some(_) => json!("[]"),
        },
        Query::Awaiting => json!(io.get(&keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL).as_deref() == Some("1")),
        Query::Matches { a, b } => json!(matches(a.as_ref(), b.as_ref())),
        Query::Shape { incoming } => {
            let i = incoming.as_ref().filter(|i| i.truthy());
            json!(match i {
                None => false,
                Some(i) => truthy(i.get("publicKeyJwk")) && truthy(i.get("privateKeyJwk")) && matches!(i.get("createdAt"), Some(Jv::Str(_))),
            })
        }
        Query::Converge { incoming, local, local_retired } => {
            if !incoming.is_obj() || !local.is_obj() {
                return Err(type_error("converge: no record"));
            }
            json!(converge(&io, &incoming, &local, local_retired))
        }
        Query::StillIs { local } => json!(still_is(&io, local.as_ref())),
        Query::Chained { head, own, offered } => json!(Jv::Arr(chained(&head, own.as_ref(), &offered)).text()),
        Query::Union { a, b } => json!(Jv::Arr(union(a.as_ref(), b.as_ref())).text()),
        Query::Derive { info, len } => derive(&io, &info, len),
    })
}

/// The stored record as `loadStored` reads it, for card 2's certificate part (3995a).
pub(super) fn load_record(io: &Io) -> Option<Jv> {
    load(io)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jsv::jv::u16s;

    #[test]
    fn canonical_form_and_order() {
        let a = Jv::parse(r#"{"y":"Y","x":"X","crv":"P-256","kty":"EC","d":"secret"}"#).unwrap();
        assert_eq!(canonical(Some(&a)), r#"{"kty":"EC","crv":"P-256","x":"X","y":"Y"}"#);
        assert_eq!(canonical(Some(&Jv::s("text"))), "{}");
        assert_eq!(canonical(Some(&Jv::Null)), "");
        assert!(utf16_less("\u{FFFF}", "\u{10000}") == false);
        assert!(u16s("\u{10000}") < u16s("\u{FFFF}"));
    }
}
