//! House cloud, slice c (card 6 6.141 part 8c, 4015c): the entitlements to
//! bound download entries on this device — the decisions of
//! `space-download-entitlements.ts` (card 6.94).
//!
//! * **Four pots.** The issuer's entry keys `aregoland_space_download_keys` and
//!   his ledger `aregoland_space_download_grants` exist only here: they are
//!   never cut and never written over while they read as broken (a read error
//!   must not become the loss of every key). The entitlements this account
//!   holds `aregoland_space_download_entitlements` and the account keys
//!   learned from members `aregoland_space_download_account_keys` come again
//!   with the next request: they keep their newest 2,000. A row that is no
//!   object drops out on reading.
//! * **The ledger**: who the issuer entitled — the member he picked and, once
//!   known, the account id, which outlives a new device. A second grant keeps
//!   the first moment and the account; withdrawing works for what is handed
//!   out next (one handed out stays as long as its expiry allows).
//! * **Held**: per house, entry and account the newest; a later older one never
//!   replaces it.
//! * **Handing out** to the ledger (the founder or a delegate with the
//!   room-rights power now, a bound entry of this house with its key of this
//!   generation here; a member whose account is unknown, whose key was not
//!   learned or is retired or contested waits — he asks himself).
//! * **Asking** (my account's key with its certificate, signed over
//!   `space-download-req|house|account|moment`, to the founder unless I act for
//!   him, and to every delegate).
//! * **Receiving**: only within the envelope's house, only from its founder or
//!   a member. A grant is taken only for my account and only when it holds. A
//!   request is answered only by an issuer, only after the asker's key chain
//!   holds against the sender's device, only from the ledger (never from what
//!   the asker claims) — the ledger follows the account to its new id when the
//!   asker is its one successor or the member's own device asks and the
//!   remembered key is retired or contested.
//! * **Opening** the key of a bound entry from what I hold: my account holds
//!   the key it was wrapped for, the entitlement holds as kept, the
//!   generation is the record's.
//!
//! What only the web has is asked like the signed roles ask
//! ([`super::roles`]): card 10's records (`record`), the wrapping of a key for
//! an account (`wrap`), the lineage judges (`unusable`, `successor`, `absorb`),
//! the asker's chain (`requestChain`), my account key (`myAccount`,
//! `requestAccount`, `lineage`, `ownAccount`, `ownKey`), unwrapping (`unwrap`),
//! and the signing steps. The sending and the screen's event stay on the web:
//! an op answers `{ret, events, send}`.

use super::download_seals;
use super::js;
use super::roles::{self, tpl, Run, S, CAP_ASSIGN_ROOM_RIGHTS};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, has_device, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use serde_json::Value;

pub const OPS: [&str; 15] = [
    "storeDownloadEntryKey", "loadDownloadEntryKey", "listDownloadEntryIdsWithLocalMaterial", "forgetDownloadEntry", "grantDownloadAccess",
    "revokeDownloadAccess", "listDownloadGrants", "listHeldEntitlements", "loadHeldEntitlement", "isSpaceDownloadGrantMessage",
    "distributeDownloadEntitlements", "requestDownloadEntitlements", "applyIncomingSpaceDownloadGrant", "loadMyDownloadKey", "requestCanonical",
];
/// The ops that keep records: their last round is an action.
pub const WRITERS: [&str; 5] = ["storeDownloadEntryKey", "forgetDownloadEntry", "grantDownloadAccess", "revokeDownloadAccess", "applyIncomingSpaceDownloadGrant"];

/// `MAX_PER_STORE`: what a pot that comes again keeps.
pub const MAX_PER_STORE: usize = 2000;
const KIND: &str = "space-download-grant";

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

/// `r.k` on a stored row (an array has none).
fn f<'a>(row: &'a Jv, k: &str) -> Option<&'a Jv> {
    row.get(k)
}

fn now_iso(r: &Run) -> Jv {
    iso_of(r.at)
}

// ── the pots ────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq)]
enum Pot {
    Keys,
    Ledger,
    Held,
    Accounts,
}

impl Pot {
    fn key(self) -> LocalKey {
        match self {
            Pot::Keys => keys::AREGOLAND_SPACE_DOWNLOAD_KEYS,
            Pot::Ledger => keys::AREGOLAND_SPACE_DOWNLOAD_GRANTS,
            Pot::Held => keys::AREGOLAND_SPACE_DOWNLOAD_ENTITLEMENTS,
            Pot::Accounts => keys::AREGOLAND_SPACE_DOWNLOAD_ACCOUNT_KEYS,
        }
    }

    /// The pots with no second source: never cut, never written over broken.
    fn irreplaceable(self) -> bool {
        matches!(self, Pot::Keys | Pot::Ledger)
    }
}

/// One pot as this run sees it (reads see its own writes).
struct Held {
    rows: Vec<Jv>,
    intact: bool,
    dirty: bool,
}

/// The run's pots and what it does beside them.
struct Pots {
    pots: [Option<Held>; 4],
    events: usize,
    send: Vec<Jv>,
}

/// `readStore(key)`: through the shelf; no list = unreadable; non-objects drop out.
fn read_store(r: &Run, pot: Pot) -> Held {
    let raw = crate::cards::dashboard::read_local(r.cx, &pot.key()).unwrap_or_default();
    if raw.is_empty() {
        return Held { rows: Vec::new(), intact: true, dirty: false };
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => Held { rows: a.into_iter().filter(|x| x.truthy() && matches!(x, Jv::Obj(_) | Jv::Arr(_))).collect(), intact: true, dirty: false },
        _ => Held { rows: Vec::new(), intact: false, dirty: false },
    }
}

impl Pots {
    fn new() -> Pots {
        Pots { pots: [None, None, None, None], events: 0, send: Vec::new() }
    }

    fn held(&mut self, r: &Run, pot: Pot) -> &mut Held {
        let i = pot as usize;
        if self.pots[i].is_none() {
            self.pots[i] = Some(read_store(r, pot));
        }
        self.pots[i].as_mut().unwrap()
    }

    fn rows(&mut self, r: &Run, pot: Pot) -> Vec<Jv> {
        self.held(r, pot).rows.clone()
    }

    /// `safeWrite(key, list)`: `false` = refused (an unreadable pot without a
    /// second source); the rest of a coming-again pot keeps its newest rows.
    fn write(&mut self, r: &Run, pot: Pot, list: Vec<Jv>) -> bool {
        let h = self.held(r, pot);
        if pot.irreplaceable() && !h.intact {
            return false;
        }
        h.rows = if !pot.irreplaceable() && list.len() > MAX_PER_STORE { list[list.len() - MAX_PER_STORE..].to_vec() } else { list };
        h.intact = true;
        h.dirty = true;
        true
    }

    /// The writes of the run, kept only in its last round: `false` when one
    /// landed nowhere.
    fn flush(&mut self, r: &Run) -> bool {
        if !r.write || r.ask.needs() {
            return true;
        }
        let mut ok = true;
        for pot in [Pot::Keys, Pot::Ledger, Pot::Held, Pot::Accounts] {
            if let Some(h) = &self.pots[pot as usize] {
                if h.dirty {
                    let placed = crate::cards::dashboard::place_local(r.cx, &pot.key(), &Jv::Arr(h.rows.clone()).text());
                    ok &= !matches!(placed, crate::cards::dashboard::Placed::Nowhere);
                }
            }
        }
        ok
    }

    fn done(&self, ret: Option<Jv>) -> Jv {
        let mut o = Lit::new();
        o.set("ret", ret).set("events", Some(Jv::Num(self.events as f64))).set("send", Some(Jv::Arr(self.send.clone())));
        o.done()
    }
}

// ── 1) the issuer's entry keys ──────────────────────────────────────────────

/// `atob(String(v))` would read it: the forgiving base64 of the web.
fn base64_ok(v: Option<&Jv>) -> bool {
    let t: Vec<u16> = tpl(v).into_iter().filter(|&u| !matches!(u, 0x09 | 0x0A | 0x0C | 0x0D | 0x20)).collect();
    let mut body = t.as_slice();
    if body.len() % 4 == 0 {
        for _ in 0..2 {
            if body.last() == Some(&u16::from(b'=')) {
                body = &body[..body.len() - 1];
            }
        }
    }
    if body.len() % 4 == 1 {
        return false;
    }
    body.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == u16::from(b'+') || u == u16::from(b'/')))
}

/// `storeDownloadEntryKey(spaceId, entryId, key)`: `false` = it would not read back.
fn store_key(r: &Run, p: &mut Pots, space: Option<&Jv>, entry: Option<&Jv>, key_id: Option<&Jv>, key_b64: Option<&Jv>) -> bool {
    let mut all: Vec<Jv> = p.rows(r, Pot::Keys).into_iter().filter(|k| !(same(f(k, "spaceId"), space) && same(f(k, "entryId"), entry) && same(f(k, "keyId"), key_id))).collect();
    let mut row = Lit::new();
    row.set("spaceId", space.cloned()).set("entryId", entry.cloned()).set("keyId", key_id.cloned()).set("keyB64", key_b64.cloned()).set("createdAt", Some(now_iso(r)));
    all.push(row.done());
    p.write(r, Pot::Keys, all)
}

/// The newest of a sort by `(field ?? '')`, `localeCompare` descending (stable).
fn newest<'a>(rows: impl Iterator<Item = &'a Jv>, field: &str) -> Option<&'a Jv> {
    let text = |row: &Jv| match f(row, field) {
        None | Some(Jv::Null) => Vec::new(),
        other => tpl(other),
    };
    let mut best: Option<&Jv> = None;
    for row in rows {
        match best {
            None => best = Some(row),
            Some(b) if crate::jsv::text::collate(&text(row), &text(b)) == std::cmp::Ordering::Greater => best = Some(row),
            _ => {}
        }
    }
    best
}

/// `loadDownloadEntryKey(spaceId, entryId, keyId)`: `{keyId, keyB64}` of the newest, or `null`.
fn load_key(r: &Run, p: &mut Pots, space: Option<&Jv>, entry: Option<&Jv>, key_id: Option<&Jv>) -> Jv {
    let rows = p.rows(r, Pot::Keys);
    let hits = rows.iter().filter(|k| same(f(k, "spaceId"), space) && same(f(k, "entryId"), entry) && (!truthy(key_id) || same(f(k, "keyId"), key_id)));
    let Some(best) = newest(hits, "createdAt") else { return Jv::Null };
    if !base64_ok(f(best, "keyB64")) {
        return Jv::Null;
    }
    let mut o = Lit::new();
    o.set("keyId", f(best, "keyId").cloned()).set("keyB64", Some(Jv::Str(tpl(f(best, "keyB64")))));
    o.done()
}

fn push_id(ids: &mut Vec<Jv>, v: Option<&Jv>) {
    if let Some(v) = v.filter(|v| v.truthy()) {
        if !ids.iter().any(|x| x.strict_eq(v)) {
            ids.push(v.clone());
        }
    }
}

/// `listDownloadEntryIdsWithLocalMaterial(spaceId)` for another part (the sweep, 4015d).
pub(super) fn material_ids(r: &Run, space: Option<&Jv>) -> Jv {
    material(r, &mut Pots::new(), space)
}

/// `listDownloadEntryIdsWithLocalMaterial(spaceId)`.
fn material(r: &Run, p: &mut Pots, space: Option<&Jv>) -> Jv {
    let mut ids = Vec::new();
    for k in p.rows(r, Pot::Keys) {
        if same(f(&k, "spaceId"), space) {
            push_id(&mut ids, f(&k, "entryId"));
        }
    }
    for l in p.rows(r, Pot::Ledger) {
        if same(f(&l, "spaceId"), space) {
            push_id(&mut ids, f(&l, "entryId"));
        }
    }
    for e in p.rows(r, Pot::Held) {
        if same(f(&e, "space_id"), space) {
            push_id(&mut ids, f(&e, "entry_id"));
        }
    }
    Jv::Arr(ids)
}

/// `forgetDownloadEntry(spaceId, entryId)`.
fn forget(r: &Run, p: &mut Pots, space: Option<&Jv>, entry: Option<&Jv>) {
    for (pot, sk, ek) in [(Pot::Keys, "spaceId", "entryId"), (Pot::Ledger, "spaceId", "entryId"), (Pot::Held, "space_id", "entry_id")] {
        let rows = p.rows(r, pot).into_iter().filter(|x| !(same(f(x, sk), space) && same(f(x, ek), entry))).collect();
        p.write(r, pot, rows);
    }
    p.events += 1;
}

// ── 2) the ledger ───────────────────────────────────────────────────────────

/// `grantDownloadAccess(args)`.
fn grant_access(r: &Run, p: &mut Pots, args: Option<&Jv>) -> S<bool> {
    let g = |k: &str| dot(args, k);
    let (space, entry, member) = (g("spaceId")?, g("entryId")?, g("memberDeviceId")?);
    let mut all = p.rows(r, Pot::Ledger);
    let idx = all.iter().position(|l| same(f(l, "spaceId"), space.as_ref()) && same(f(l, "entryId"), entry.as_ref()) && same(f(l, "memberDeviceId"), member.as_ref()));
    let account = match g("accountId")? {
        None | Some(Jv::Null) => match idx {
            Some(i) => f(&all[i], "accountId").cloned(),
            None => Some(Jv::Null),
        },
        Some(a) => Some(a),
    };
    let granted = match idx {
        Some(i) => f(&all[i], "grantedAt").cloned(),
        None => Some(now_iso(r)),
    };
    let expires = match g("expiresAt")? {
        None | Some(Jv::Null) => Jv::Null,
        Some(x) => x,
    };
    let mut next = Lit::new();
    next.set("spaceId", space).set("entryId", entry).set("memberDeviceId", member).set("accountId", account).set("grantedAt", granted).set("expiresAt", Some(expires));
    match idx {
        Some(i) => all[i] = next.done(),
        None => all.push(next.done()),
    }
    let ok = p.write(r, Pot::Ledger, all);
    p.events += 1;
    Ok(ok)
}

/// `revokeDownloadAccess(spaceId, entryId, memberDeviceId)`.
fn revoke(r: &Run, p: &mut Pots, space: Option<&Jv>, entry: Option<&Jv>, member: Option<&Jv>) -> bool {
    let rows = p.rows(r, Pot::Ledger).into_iter().filter(|l| !(same(f(l, "spaceId"), space) && same(f(l, "entryId"), entry) && same(f(l, "memberDeviceId"), member))).collect();
    let ok = p.write(r, Pot::Ledger, rows);
    p.events += 1;
    ok
}

fn grants_of(r: &Run, p: &mut Pots, space: Option<&Jv>, entry: Option<&Jv>) -> Vec<Jv> {
    p.rows(r, Pot::Ledger).into_iter().filter(|l| same(f(l, "spaceId"), space) && same(f(l, "entryId"), entry)).collect()
}

// ── 3) held entitlements ────────────────────────────────────────────────────

fn held_of(r: &Run, p: &mut Pots, space: Option<&Jv>) -> Vec<Jv> {
    p.rows(r, Pot::Held).into_iter().filter(|e| same(f(e, "space_id"), space)).collect()
}

/// `loadHeldEntitlement(spaceId, entryId, keyId)`.
fn load_held(r: &Run, p: &mut Pots, space: Option<&Jv>, entry: Option<&Jv>, key_id: Option<&Jv>) -> Jv {
    let rows = p.rows(r, Pot::Held);
    let hits = rows.iter().filter(|e| same(f(e, "space_id"), space) && same(f(e, "entry_id"), entry) && (!truthy(key_id) || same(f(e, "key_id"), key_id)));
    newest(hits, "granted_at").cloned().unwrap_or(Jv::Null)
}

/// `Date.parse(v) || 0`.
fn stamp_or_zero(r: &mut Run, v: Option<&Jv>) -> S<f64> {
    if !matches!(v, Some(Jv::Str(_))) {
        return Ok(0.0);
    }
    Ok(roles::parse_stamp(r, v)?.filter(|n| *n != 0.0).unwrap_or(0.0))
}

/// `storeHeldEntitlement(ent)`: a later older one never replaces the newer.
fn store_held(r: &mut Run, p: &mut Pots, ent: &Jv) -> S<()> {
    let mut all = p.rows(r, Pot::Held);
    let idx = all.iter().position(|e| same(f(e, "space_id"), ent.get("space_id")) && same(f(e, "entry_id"), ent.get("entry_id")) && same(f(e, "account_id"), ent.get("account_id")));
    if let Some(i) = idx {
        let old = f(&all[i], "granted_at").cloned();
        if stamp_or_zero(r, old.as_ref())? >= stamp_or_zero(r, ent.get("granted_at"))? {
            return Ok(());
        }
        all[i] = ent.clone();
    } else {
        all.push(ent.clone());
    }
    p.write(r, Pot::Held, all);
    p.events += 1;
    Ok(())
}

// ── the learned account keys ────────────────────────────────────────────────

fn known_key(r: &Run, p: &mut Pots, space: Option<&Jv>, account: Option<&Jv>) -> Option<Jv> {
    p.rows(r, Pot::Accounts).into_iter().find(|k| same(f(k, "spaceId"), space) && same(f(k, "accountId"), account)).and_then(|k| f(&k, "publicKeyJwk").cloned()).filter(|k| !matches!(k, Jv::Null))
}

fn remember_key(r: &Run, p: &mut Pots, entry: Jv) {
    let mut all = p.rows(r, Pot::Accounts);
    match all.iter().position(|k| same(f(k, "spaceId"), entry.get("spaceId")) && same(f(k, "accountId"), entry.get("accountId"))) {
        Some(i) => all[i] = entry,
        None => all.push(entry),
    }
    p.write(r, Pot::Accounts, all);
}

// ── the house and the messages ──────────────────────────────────────────────

fn house(r: &Run, space: Option<&Jv>) -> Option<Jv> {
    super::store::load(r.cx).into_iter().find(|h| same(h.get("id"), space))
}

/// `isSpaceDownloadGrantMessage(payload)`.
fn is_message(v: Option<&Jv>) -> bool {
    matches!(v, Some(o @ (Jv::Obj(_) | Jv::Arr(_))) if is(o.get("kind"), KIND))
}

/// `requestCanonical(spaceId, accountId, ts)`.
fn request_canonical(space: Option<&Jv>, account: Option<&Jv>, ts: Option<&Jv>) -> Vec<u16> {
    let mut out = u16s("space-download-req|");
    out.extend(tpl(space));
    out.push(u16::from(b'|'));
    out.extend(tpl(account));
    out.push(u16::from(b'|'));
    out.extend(tpl(ts));
    out
}

fn grant_message(space: &Jv, ent: Jv, ts: Jv) -> Jv {
    let mut o = Lit::new();
    o.set("kind", Some(s(KIND))).set("op", Some(s("grant"))).set("space_id", Some(space.clone())).set("entitlement", Some(ent)).set("ts", Some(ts));
    o.done()
}

fn send(p: &mut Pots, to: Jv, msg: Jv) {
    p.send.push(Jv::Arr(vec![to, msg]));
}

/// `(space.roleDelegations ?? [])` as it goes into a check.
fn delegations(space: &Jv) -> Jv {
    match space.get("roleDelegations") {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(d) => d.clone(),
    }
}

/// `resolveSpaceDownloadSigner` for this device: `Some(delegation or null)` when it may sign.
fn issuer(r: &mut Run, space_id: Option<&Jv>, space: &Jv, me: &Jv) -> S<Option<Jv>> {
    let (allowed, d) = roles::signer_with(r, space_id, space.get("founderId"), space.get("roleDelegations"), Some(me), r.at, CAP_ASSIGN_ROOM_RIGHTS)?;
    Ok(allowed.then(|| d.unwrap_or(Jv::Null)))
}

/// `mintEntitlement(args)`: wrap the key for the account, then sign; `None` when either fails.
fn mint(r: &mut Run, space: &Jv, entry: &Jv, founder: &Jv, key: &Jv, account: &Jv, pub_key: &Jv, expires: Option<Jv>, del: &Jv) -> S<Option<Jv>> {
    let wrapped = r.step("wrap", vec![arg_text(key.get("keyId")), arg_text(key.get("keyB64")), arg_text(Some(account)), arg_text(Some(pub_key))])?;
    if !wrapped.truthy() {
        return Ok(None);
    }
    let mut a = Lit::new();
    a.set("spaceId", Some(space.clone()))
        .set("entryId", Some(entry.clone()))
        .set("accountId", Some(account.clone()))
        .set("accountPublicKeyJwk", Some(pub_key.clone()))
        .set("keyId", key.get("keyId").cloned())
        .set("wrappedKey", Some(wrapped))
        .set("expiresAt", expires)
        .set("founderId", Some(founder.clone()))
        .set("delegation", Some(del.clone()));
    let ent = download_seals::create_grant(r, Some(&a.done()))?;
    Ok(ent.truthy().then_some(ent))
}

/// The key of a ledger row's entry, when the entry is a bound one of this house.
fn entry_key(r: &mut Run, p: &mut Pots, space: &Jv, entry_id: Option<&Jv>) -> S<Option<Jv>> {
    let rec = match r.ask.rule("record", vec![Value::String(s("download").text()), arg_text(entry_id)]) {
        Some(Value::String(t)) => Jv::parse(&t).filter(|v| v.truthy()),
        _ => None,
    };
    let Some(rec) = rec else { return Ok(None) };
    if !same(dot(Some(&rec), "spaceId")?.as_ref(), Some(space)) || !is(dot(Some(&rec), "access")?.as_ref(), "bound") {
        return Ok(None);
    }
    let gen = dot(Some(&rec), "entryKeyId")?.filter(|v| !matches!(v, Jv::Null));
    let key = load_key(r, p, Some(space), entry_id, gen.as_ref());
    Ok(key.truthy().then_some(key))
}

// ── 4) handing out ──────────────────────────────────────────────────────────

/// `distributeDownloadEntitlements(spaceId, entryId)`.
fn distribute(r: &mut Run, p: &mut Pots, space_id: Option<&Jv>, entry_id: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let mut delivered = Vec::new();
    let mut pending = Vec::new();
    let out = |d: Vec<Jv>, pe: Vec<Jv>| {
        let mut o = Lit::new();
        o.set("delivered", Some(Jv::Arr(d))).set("pendingAccountUnknown", Some(Jv::Arr(pe)));
        o.done()
    };
    let me = me.cloned().unwrap_or_else(|| s(""));
    let space = house(r, space_id);
    let Some(space) = space.filter(|h| me.truthy() && truthy(h.get("founderId"))) else { return Ok(out(delivered, pending)) };
    let founder = space.get("founderId").cloned().unwrap();
    let Some(del) = issuer(r, space_id, &space, &me)? else { return Ok(out(delivered, pending)) };
    let Some(key) = entry_key(r, p, space_id.unwrap(), entry_id)? else { return Ok(out(delivered, pending)) };
    for grant in grants_of(r, p, space_id, entry_id) {
        let member = f(&grant, "memberDeviceId").cloned().unwrap_or(Jv::Null);
        let account = f(&grant, "accountId").cloned();
        if !truthy(account.as_ref()) {
            pending.push(member);
            continue;
        }
        let account = account.unwrap();
        let Some(pub_key) = known_key(r, p, space_id, Some(&account)) else {
            pending.push(member);
            continue;
        };
        if r.check("unusable", vec![arg_text(Some(&pub_key))]) {
            pending.push(member);
            continue;
        }
        let expires = f(&grant, "expiresAt").cloned();
        let Some(ent) = mint(r, space_id.unwrap(), entry_id.unwrap_or(&Jv::Null), &founder, &key, &account, &pub_key, expires, &del)? else { continue };
        send(p, member.clone(), grant_message(space_id.unwrap(), ent, now_iso(r)));
        delivered.push(member);
    }
    Ok(out(delivered, pending))
}

// ── 5) asking ───────────────────────────────────────────────────────────────

/// `requestDownloadEntitlements(spaceId)`.
fn request(r: &mut Run, p: &mut Pots, space_id: Option<&Jv>, me: Option<&Jv>) -> S<()> {
    let Some(space) = house(r, space_id).filter(|h| truthy(h.get("founderId"))) else { return Ok(()) };
    let Some(me) = me.filter(|m| m.truthy()).cloned() else { return Ok(()) };
    let cert = roles::cert_of(r, None, false, &me)?;
    let pub_key = r.step_text("requestAccount", vec![arg_text(Some(&me))])?;
    if !pub_key.truthy() {
        return Ok(());
    }
    let account = download_seals::account_id(Some(&pub_key));
    if !account.truthy() {
        return Ok(());
    }
    let Some(cert) = cert else { return Ok(()) };
    let identity = r.step_text("signer", vec![arg_text(space_id)])?;
    let Some(identity_key) = identity.get("publicKeyJwk").filter(|k| k.truthy()).cloned() else { return Ok(()) };
    let ts = now_iso(r);
    let Some(sig) = roles::sign(r, &request_canonical(space_id, Some(&account), Some(&ts)), &me)? else { return Ok(()) };
    let lineage = r.step("lineage", vec![arg_text(Some(&me))])?;
    let mut msg = Lit::new();
    msg.set("kind", Some(s(KIND)))
        .set("op", Some(s("request")))
        .set("space_id", space_id.cloned())
        .set("account_id", Some(account))
        .set("account_public_key_jwk", Some(pub_key))
        .set("account_key_cert", Some(cert))
        .set("identity_public_key_jwk", Some(identity_key))
        .set("account_signature", Some(sig))
        .set("ts", Some(ts));
    if matches!(&lineage, Jv::Arr(a) if !a.is_empty()) {
        msg.set("account_key_lineage", Some(lineage));
    }
    let msg = msg.done();
    let mut targets: Vec<Jv> = Vec::new();
    let mut add = |id: Jv| {
        if !targets.iter().any(|t| t.strict_eq(&id)) {
            targets.push(id);
        }
    };
    let founder = space.get("founderId").cloned().unwrap();
    if !crate::cards::account::founder::is_sender(Some(&space), Some(&me))? {
        add(founder.clone());
    }
    // `listIssuerDevices`: the founder, then every delegate named.
    let mut issuers = vec![founder];
    if let Some(Jv::Arr(ds)) = space.get("roleDelegations") {
        for d in ds {
            if let Some(id) = d.get("delegate_device_id").filter(|v| v.truthy()) {
                if !issuers.iter().any(|x| x.strict_eq(id)) {
                    issuers.push(id.clone());
                }
            }
        }
    }
    for id in issuers {
        if !id.strict_eq(&me) {
            add(id);
        }
    }
    for t in targets {
        send(p, t, msg.clone());
    }
    Ok(())
}

// ── 6) receiving ────────────────────────────────────────────────────────────

/// `applyIncomingSpaceDownloadGrant(message, envelope)`.
fn apply_incoming(r: &mut Run, p: &mut Pots, msg: Option<&Jv>, env: Option<&Jv>, me: Option<&Jv>) -> S<()> {
    let opt = |v: Option<&Jv>, k: &str| -> S<Option<Jv>> { Ok(super::sync::members::opt(v, k)?) };
    let space_id = match opt(env, "spaceId")? {
        None | Some(Jv::Null) => s(""),
        Some(v) => v,
    };
    let sender = match opt(env, "senderDeviceId")? {
        None | Some(Jv::Null) => s(""),
        Some(Jv::Str(t)) => Jv::Str(pjs::trim(&t)),
        Some(_) => return Err(type_err().into()),
    };
    if !space_id.truthy() || !sender.truthy() || !same(dot(msg, "space_id")?.as_ref(), Some(&space_id)) {
        return Ok(());
    }
    let Some(space) = house(r, Some(&space_id)).filter(|h| truthy(h.get("founderId"))) else { return Ok(()) };
    let founder = space.get("founderId").cloned().unwrap();
    let mut member = founder.strict_eq(&sender);
    if !member {
        let list = match dot(Some(&space), "members")? {
            None | Some(Jv::Null) => Vec::new(),
            other => super::sync::members::elements(other.as_ref())?.clone(),
        };
        for m in &list {
            if has_device(m, Some(&sender))? {
                member = true;
                break;
            }
        }
    }
    if !member {
        return Ok(());
    }
    let op = dot(msg, "op")?;
    if is(op.as_ref(), "grant") {
        let me = me.cloned().unwrap_or_else(|| s(""));
        let pub_key = r.step_text("myAccount", vec![arg_text(Some(&me))])?;
        if !pub_key.truthy() {
            return Ok(());
        }
        let mine = download_seals::account_id(Some(&pub_key));
        if !mine.truthy() {
            return Ok(());
        }
        let ent = dot(msg, "entitlement")?;
        let mut ex = Lit::new();
        ex.set("spaceId", Some(space_id.clone())).set("founderId", Some(founder)).set("accountId", Some(mine)).set("knownDelegations", Some(delegations(&space)));
        if !download_seals::verify_grant(r, ent.as_ref(), Some(&ex.done()))? {
            return Ok(());
        }
        // The check let it through, so it is an object.
        return store_held(r, p, ent.as_ref().unwrap());
    }
    if is(op.as_ref(), "request") {
        return respond(r, p, msg.unwrap(), &space_id, &space, &sender, me);
    }
    Ok(())
}

/// `respondToEntitlementRequest(message, spaceId, sender)`.
fn respond(r: &mut Run, p: &mut Pots, msg: &Jv, space_id: &Jv, space: &Jv, sender: &Jv, me: Option<&Jv>) -> S<()> {
    let Some(me) = me.filter(|m| m.truthy()).cloned() else { return Ok(()) };
    let founder = space.get("founderId").cloned().unwrap();
    let Some(del) = issuer(r, Some(space_id), space, &me)? else { return Ok(()) };
    let g = |k: &str| dot(Some(msg), k);
    let account = g("account_id")?;
    let Some(account @ Jv::Str(_)) = account.filter(|a| a.truthy()) else { return Ok(()) };
    let pub_key = g("account_public_key_jwk")?;
    if !same(Some(&download_seals::account_id(pub_key.as_ref())), Some(&account)) {
        return Ok(());
    }
    let lineage = g("account_key_lineage")?;
    // The lineage is learned first: a request under a retired key then fails the chain.
    r.step("absorb", vec![arg_text(lineage.as_ref()), arg_text(Some(sender))])?;
    let canon = request_canonical(Some(space_id), Some(&account), g("ts")?.as_ref());
    let chain = vec![
        arg_text(Some(sender)),
        arg_text(g("identity_public_key_jwk")?.as_ref()),
        arg_text(pub_key.as_ref()),
        arg_text(g("account_key_cert")?.as_ref()),
        arg_text(Some(&Jv::Str(canon))),
        arg_text(g("account_signature")?.as_ref()),
    ];
    if !r.check("requestChain", chain) {
        return Ok(());
    }
    let pub_key = pub_key.unwrap_or(Jv::Null);
    let mut learned = Lit::new();
    learned.set("spaceId", Some(space_id.clone())).set("accountId", Some(account.clone())).set("deviceId", Some(sender.clone())).set("publicKeyJwk", Some(pub_key.clone())).set("learnedAt", Some(now_iso(r)));
    remember_key(r, p, learned.done());

    let mut mine = Vec::new();
    for l in p.rows(r, Pot::Ledger) {
        if !same(f(&l, "spaceId"), Some(space_id)) {
            continue;
        }
        let by_self = same(f(&l, "memberDeviceId"), Some(sender));
        let pinned = f(&l, "accountId").cloned();
        let other_id = truthy(pinned.as_ref()) && !same(pinned.as_ref(), Some(&account));
        let successor = other_id && r.check("successor", vec![arg_text(pinned.as_ref()), arg_text(Some(&pub_key)), arg_text(lineage.as_ref())]);
        if !same(pinned.as_ref(), Some(&account)) && !by_self && !successor {
            continue;
        }
        mine.push(l.clone());
        let stale = by_self && other_id && match known_key(r, p, Some(space_id), pinned.as_ref()) {
            Some(k) => r.check("unusable", vec![arg_text(Some(&k))]),
            None => false,
        };
        if successor || stale {
            let mut a = Lit::new();
            a.set("spaceId", Some(space_id.clone())).set("entryId", f(&l, "entryId").cloned()).set("memberDeviceId", f(&l, "memberDeviceId").cloned()).set("accountId", Some(account.clone())).set("expiresAt", f(&l, "expiresAt").cloned());
            grant_access(r, p, Some(&a.done()))?;
        }
    }
    for grant in mine {
        if !truthy(f(&grant, "accountId")) {
            let mut a = Lit::new();
            a.set("spaceId", Some(space_id.clone())).set("entryId", f(&grant, "entryId").cloned()).set("memberDeviceId", f(&grant, "memberDeviceId").cloned()).set("accountId", Some(account.clone())).set("expiresAt", f(&grant, "expiresAt").cloned());
            grant_access(r, p, Some(&a.done()))?;
        }
        let entry = f(&grant, "entryId").cloned().unwrap_or(Jv::Null);
        let Some(key) = entry_key(r, p, space_id, Some(&entry))? else { continue };
        let Some(ent) = mint(r, space_id, &entry, &founder, &key, &account, &pub_key, f(&grant, "expiresAt").cloned(), &del)? else { continue };
        send(p, sender.clone(), grant_message(space_id, ent, now_iso(r)));
    }
    Ok(())
}

// ── 7) opening ──────────────────────────────────────────────────────────────

/// `loadMyDownloadKey(spaceId, entryId, expectedKeyId)`: `{keyId, keyB64}` or `null`.
fn my_key(r: &mut Run, p: &mut Pots, space_id: Option<&Jv>, entry: Option<&Jv>, want: Option<&Jv>) -> S<Jv> {
    let ent = load_held(r, p, space_id, entry, want);
    if !ent.truthy() {
        return Ok(Jv::Null);
    }
    let Some(space) = house(r, space_id).filter(|h| truthy(h.get("founderId"))) else { return Ok(Jv::Null) };
    if !r.step("ownAccount", vec![])?.truthy() {
        return Ok(Jv::Null);
    }
    let account = ent.get("account_id").cloned();
    if !r.step("ownKey", vec![arg_text(account.as_ref())])?.truthy() {
        return Ok(Jv::Null);
    }
    let mut ex = Lit::new();
    ex.set("spaceId", space_id.cloned())
        .set("founderId", space.get("founderId").cloned())
        .set("entryId", entry.cloned())
        .set("accountId", account.clone())
        .set("knownDelegations", Some(delegations(&space)))
        .set("grandfathered", Some(Jv::Bool(true)));
    if !download_seals::verify_grant(r, Some(&ent), Some(&ex.done()))? {
        return Ok(Jv::Null);
    }
    let key = r.step("unwrap", vec![arg_text(ent.get("wrapped_key")), arg_text(account.as_ref())])?;
    if !key.truthy() {
        return Ok(Jv::Null);
    }
    if truthy(want) && !same(key.get("keyId"), want) {
        return Ok(Jv::Null);
    }
    Ok(key)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let mut p = Pots::new();
    let ret: Option<Jv> = match op {
        "storeDownloadEntryKey" => {
            let (sp, en, kid, kb) = (a("spaceId")?, a("entryId")?, a("keyId")?, a("keyB64")?);
            let ok = store_key(r, &mut p, sp.as_ref(), en.as_ref(), kid.as_ref(), kb.as_ref());
            let flushed = p.flush(r);
            Some(Jv::Bool(ok && flushed))
        }
        "loadDownloadEntryKey" => {
            let (sp, en, kid) = (a("spaceId")?, a("entryId")?, a("keyId")?);
            Some(load_key(r, &mut p, sp.as_ref(), en.as_ref(), kid.as_ref()))
        }
        "listDownloadEntryIdsWithLocalMaterial" => Some(material(r, &mut p, a("spaceId")?.as_ref())),
        "forgetDownloadEntry" => {
            let (sp, en) = (a("spaceId")?, a("entryId")?);
            forget(r, &mut p, sp.as_ref(), en.as_ref());
            p.flush(r);
            None
        }
        "grantDownloadAccess" => {
            let ok = grant_access(r, &mut p, a("args")?.as_ref())?;
            let flushed = p.flush(r);
            Some(Jv::Bool(ok && flushed))
        }
        "revokeDownloadAccess" => {
            let (sp, en, mem) = (a("spaceId")?, a("entryId")?, a("memberDeviceId")?);
            let ok = revoke(r, &mut p, sp.as_ref(), en.as_ref(), mem.as_ref());
            let flushed = p.flush(r);
            Some(Jv::Bool(ok && flushed))
        }
        "listDownloadGrants" => {
            let (sp, en) = (a("spaceId")?, a("entryId")?);
            Some(Jv::Arr(grants_of(r, &mut p, sp.as_ref(), en.as_ref())))
        }
        "listHeldEntitlements" => Some(Jv::Arr(held_of(r, &mut p, a("spaceId")?.as_ref()))),
        "loadHeldEntitlement" => {
            let (sp, en, kid) = (a("spaceId")?, a("entryId")?, a("keyId")?);
            Some(load_held(r, &mut p, sp.as_ref(), en.as_ref(), kid.as_ref()))
        }
        "isSpaceDownloadGrantMessage" => Some(Jv::Bool(is_message(a("payload")?.as_ref()))),
        "requestCanonical" => {
            let (sp, acc, ts) = (a("spaceId")?, a("accountId")?, a("ts")?);
            Some(Jv::Str(request_canonical(sp.as_ref(), acc.as_ref(), ts.as_ref())))
        }
        "distributeDownloadEntitlements" => {
            let (sp, en, me) = (a("spaceId")?, a("entryId")?, a("me")?);
            Some(distribute(r, &mut p, sp.as_ref(), en.as_ref(), me.as_ref())?)
        }
        "requestDownloadEntitlements" => {
            let (sp, me) = (a("spaceId")?, a("me")?);
            request(r, &mut p, sp.as_ref(), me.as_ref())?;
            None
        }
        "applyIncomingSpaceDownloadGrant" => {
            let (msg, env, me) = (a("message")?, a("envelope")?, a("me")?);
            apply_incoming(r, &mut p, msg.as_ref(), env.as_ref(), me.as_ref())?;
            p.flush(r);
            None
        }
        "loadMyDownloadKey" => {
            let (sp, en, want) = (a("spaceId")?, a("entryId")?, a("expectedKeyId")?);
            Some(my_key(r, &mut p, sp.as_ref(), en.as_ref(), want.as_ref())?)
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(p.done(ret)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_as_atob_reads_it() {
        assert!(base64_ok(Some(&s("AQID"))));
        assert!(base64_ok(Some(&s("AQI="))));
        assert!(base64_ok(Some(&s("AQ"))));
        assert!(!base64_ok(Some(&s("%%%"))));
        assert!(!base64_ok(Some(&s("A"))));
        assert!(!base64_ok(None));
    }

    #[test]
    fn a_grant_message_is_known_by_its_kind() {
        assert!(is_message(Jv::parse(r#"{"kind":"space-download-grant"}"#).as_ref()));
        assert!(!is_message(Jv::parse(r#"{"kind":"x"}"#).as_ref()));
        assert!(!is_message(Some(&s("space-download-grant"))));
    }
}
