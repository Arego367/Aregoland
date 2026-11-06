//! House cloud, slice f (card 6 6.141 part 8f, 4015f): the bound vault on the
//! device — the rules of `space-download-vault.ts` (1081b, 1215a/c, 2945).
//!
//! What a house hands out BOUND lies on the device as the SFv1 ciphertext it
//! came as, in IndexedDB, under `<space>/<entry>` (a chunked entry: a head row
//! without bytes and one row per piece under `…#<n>`). IndexedDB, the blobs and
//! the transactions stay on the web; this answers everything the web decided
//! about the rows:
//!
//! * **The keys** (`vaultKey`, `vaultChunkKey`).
//! * **Whose a row is** (`vaultOwned`, `vaultForeign`): the key carries no
//!   owner, so on a shared device two profiles of one house meet on one row —
//!   a foreign row is neither overwritten nor dropped.
//! * **Begin a chunked entry** (`vaultBegin`): `foreign`, `same` (the same
//!   version lies here whole or half — go on, fetch only what is missing) or
//!   `fresh` (another key generation, content or chunking — start over).
//! * **The rows as they are stored** (`vaultRow` whole / begin / chunk,
//!   `vaultFinish`, `vaultMarkPending`) — formats kept (0.132); the blob is
//!   the web's and goes on top.
//! * **What counts as lying here** (`vaultReadable`): the own row, not
//!   unfinished, of the version the record names; **the list** (`vaultListed`:
//!   heads only, unfinished left out, newest first), **the entry ids of a
//!   house** (`vaultEntryIds`, pieces and unfinished included), **a piece's
//!   number** (`vaultChunkPart`) and **what a clear counts** (`vaultIsEntry`).
//! * **The "lay here" list** in `localStorage` (`vaultKeptHas`,
//!   `vaultKeptRemember`, `vaultKeptForget`): ids only, at most 500, so
//!   "cleared by the system" can be told from "never here" (P14).

use super::js;
use super::roles::{tpl, Run, Stop, S};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::collate;
use crate::jsv::wire::Members;

pub const OPS: [&str; 16] = [
    "vaultKey", "vaultChunkKey", "vaultOwned", "vaultForeign", "vaultBegin", "vaultRow", "vaultFinish", "vaultMarkPending",
    "vaultReadable", "vaultListed", "vaultEntryIds", "vaultChunkPart", "vaultIsEntry", "vaultKeptHas", "vaultKeptRemember", "vaultKeptForget",
];

/// More ids than this nobody needs — older ones fall out at the front.
pub const KEPT_MAX: usize = 500;

fn f<'a>(row: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    jsx::get(row, k)
}

/// `${spaceId}/${entryId}`.
fn key_of(space: Option<&Jv>, entry: Option<&Jv>) -> U16 {
    let mut out = tpl(space);
    out.push(u16::from(b'/'));
    out.extend(tpl(entry));
    out
}

/// `!!row && row.ownerDeviceId === owner`.
fn owned(row: Option<&Jv>, owner: Option<&Jv>) -> bool {
    jsx::truthy(row) && jsx::same(f(row, "ownerDeviceId"), owner)
}

/// `!!row && row.ownerDeviceId !== owner`.
fn foreign(row: Option<&Jv>, owner: Option<&Jv>) -> bool {
    jsx::truthy(row) && !jsx::same(f(row, "ownerDeviceId"), owner)
}

/// `beginVaultChunks`: the head that lies here against the version asked for.
fn begin(head: Option<&Jv>, owner: Option<&Jv>, args: Option<&Jv>) -> &'static str {
    if foreign(head, owner) {
        return "foreign";
    }
    let same = jsx::truthy(head)
        && ["keyId", "contentHash", "chunkBytes", "chunkCount"].iter().all(|k| jsx::same(f(head, k), f(args, k)));
    if same { "same" } else { "fresh" }
}

/// The row a write puts (without its blob, which the web sets on top).
fn row(kind: &str, a: Option<&Jv>, owner: Option<&Jv>, at: Jv) -> S<Jv> {
    let (space, entry) = (f(a, "spaceId"), f(a, "entryId"));
    let mut o = Lit::new();
    match kind {
        "chunk" => {
            let mut k = key_of(space, entry);
            k.push(u16::from(b'#'));
            k.extend(tpl(f(a, "index")));
            o.set("key", Some(Jv::Str(k)));
        }
        _ => {
            o.set("key", Some(Jv::Str(key_of(space, entry))));
        }
    }
    o.set("spaceId", space.cloned()).set("entryId", entry.cloned()).set("ownerDeviceId", owner.cloned());
    match kind {
        "chunk" => {
            o.set("part", f(a, "index").cloned());
            return Ok(o.done());
        }
        "begin" => {
            o.set("chunkBytes", f(a, "chunkBytes").cloned()).set("chunkCount", f(a, "chunkCount").cloned()).set("pending", Some(Jv::Bool(true)));
        }
        "whole" => {}
        other => return Err(Stop::Err(super::bad(format!("vaultRow: no row kind {other}")))),
    }
    for k in ["keyId", "contentHash", "fileName", "mimeType", "sizeBytes"] {
        o.set(k, f(a, k).cloned());
    }
    o.set("storedAt", Some(at));
    Ok(o.done())
}

/// `finishVaultChunks`: the head valid from now on — or nothing to do.
fn finish(head: Option<&Jv>, owner: Option<&Jv>, at: Jv) -> Jv {
    if !owned(head, owner) {
        return Jv::Null;
    }
    let mut o = Lit::new();
    o.spread(head);
    o.set("storedAt", Some(at));
    o.0.remove("pending");
    o.done()
}

/// `markVaultEntryPending`: a piece is missing, so the head is unfinished again.
fn mark_pending(head: Option<&Jv>, owner: Option<&Jv>) -> Jv {
    if !owned(head, owner) || jsx::truthy(f(head, "pending")) {
        return Jv::Null;
    }
    let mut o = Lit::new();
    o.spread(head);
    o.set("pending", Some(Jv::Bool(true)));
    o.done()
}

/// `readVaultEntry` + the version check of `getVaultEntryInfo`.
fn readable(entry: Option<&Jv>, owner: Option<&Jv>, expect: Option<&Jv>) -> bool {
    if !jsx::truthy(owner) || !owned(entry, owner) || jsx::truthy(f(entry, "pending")) {
        return false;
    }
    ["keyId", "contentHash"].iter().all(|k| {
        let want = f(expect, k);
        !jsx::truthy(want) || jsx::same(f(entry, k), want)
    })
}

/// `(x.storedAt ?? '')` as `localeCompare` needs it.
fn stored_at(row: &Jv) -> S<U16> {
    match row.get("storedAt") {
        None | Some(Jv::Null) => Ok(U16::new()),
        Some(Jv::Str(t)) => Ok(t.clone()),
        Some(_) => Err(pjs::type_err().into()),
    }
}

/// `listVaultEntries`: heads only (pieces carry `part`), unfinished left out,
/// newest first by `storedAt`.
fn listed(rows: Option<&Jv>) -> S<Jv> {
    let rows = js::arr(rows).ok_or_else(|| Stop::Err(super::bad("vaultListed: `rows` is no list".into())))?;
    let mut out: Vec<Jv> = rows.iter().filter(|r| r.get("part").is_none() && !jsx::truthy(r.get("pending"))).cloned().collect();
    let times: Vec<U16> = out.iter().map(stored_at).collect::<S<_>>()?;
    let mut order: Vec<Jv> = (0..out.len()).map(|i| Jv::Num(i as f64)).collect();
    let at = |v: &Jv| match v {
        Jv::Num(n) => *n as usize,
        _ => 0,
    };
    // `(b.storedAt ?? '').localeCompare(a.storedAt ?? '')`
    jsx::v8_sort(&mut order, &mut |a, b| collate(&times[at(b)], &times[at(a)]).is_lt());
    let sorted: Vec<Jv> = order.iter().map(|i| std::mem::replace(&mut out[at(i)], Jv::Null)).collect();
    Ok(Jv::Arr(sorted))
}

/// `listVaultEntryIds`: the entry ids of the primary keys `<space>/<entry>` or
/// `…#<n>`, each once, in the order met.
fn entry_ids(keys: Option<&Jv>, space: Option<&Jv>) -> S<Jv> {
    let keys = js::arr(keys).ok_or_else(|| Stop::Err(super::bad("vaultEntryIds: `keys` is no list".into())))?;
    let mut prefix = tpl(space);
    prefix.push(u16::from(b'/'));
    let mut out: Vec<Jv> = Vec::new();
    for k in keys {
        let primary = jsx::to_js_string(Some(k));
        let rest: &[u16] = if primary.starts_with(&prefix) { &primary[prefix.len()..] } else { &[] };
        let id: U16 = rest.split(|u| *u == u16::from(b'#')).next().unwrap_or(&[]).to_vec();
        if !id.is_empty() && !out.iter().any(|x| x.as_str() == Some(&id[..])) {
            out.push(Jv::Str(id));
        }
    }
    Ok(Jv::Arr(out))
}

/// `row.entryId === entryId && typeof row.part === 'number'` → the piece's number.
fn chunk_part(row: Option<&Jv>, entry: Option<&Jv>) -> Jv {
    match f(row, "part") {
        Some(Jv::Num(n)) if jsx::same(f(row, "entryId"), entry) => Jv::Num(*n),
        _ => Jv::Null,
    }
}

// ── the "lay here" list ─────────────────────────────────────────────────────

/// `readKept`: the text as stored, parsed; anything unreadable is no list,
/// a row without owner or key is no row.
fn kept_rows(raw: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Str(t)) = raw else { return Vec::new() };
    if t.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&crate::jsv::jv::lossy(t)) {
        Some(Jv::Arr(rows)) => rows.into_iter().filter(|r| r.truthy() && jsx::truthy(r.get("owner")) && jsx::truthy(r.get("key"))).collect(),
        _ => Vec::new(),
    }
}

fn kept_text(rows: &[Jv]) -> Jv {
    let from = rows.len().saturating_sub(KEPT_MAX);
    Jv::Str(u16s(&Jv::Arr(rows[from..].to_vec()).text()))
}

fn kept_is(r: &Jv, owner: Option<&Jv>, key: Option<&Jv>) -> bool {
    jsx::same(r.get("owner"), owner) && jsx::same(r.get("key"), key)
}

/// `wasKeptOnDevice`.
fn kept_has(raw: Option<&Jv>, owner: Option<&Jv>, key: Option<&Jv>) -> bool {
    jsx::truthy(owner) && kept_rows(raw).iter().any(|r| kept_is(r, owner, key))
}

/// `rememberKept`: the new text, or `null` with nobody at the device.
fn kept_remember(raw: Option<&Jv>, owner: Option<&Jv>, key: Option<&Jv>) -> Jv {
    if !jsx::truthy(owner) {
        return Jv::Null;
    }
    let mut rows: Vec<Jv> = kept_rows(raw).into_iter().filter(|r| !kept_is(r, owner, key)).collect();
    let mut o = Lit::new();
    o.set("owner", owner.cloned()).set("key", key.cloned());
    rows.push(o.done());
    kept_text(&rows)
}

/// `forgetKept`: the new text, or `null` when nothing matched (nothing written).
/// `match` is `{key}` (one entry), `{all: true}` (the own profile) or
/// `{spaceId}` (one house: `key.startsWith(`${spaceId}/`)`).
fn kept_forget(raw: Option<&Jv>, owner: Option<&Jv>, what: Option<&Jv>) -> S<Jv> {
    let rows = kept_rows(raw);
    let mut rest = Vec::with_capacity(rows.len());
    for r in &rows {
        let hit = jsx::same(r.get("owner"), owner)
            && if let Some(k) = f(what, "key") {
                jsx::same(r.get("key"), Some(k))
            } else if f(what, "spaceId").is_some() {
                let mut prefix = tpl(f(what, "spaceId"));
                prefix.push(u16::from(b'/'));
                match r.get("key") {
                    Some(Jv::Str(t)) => t.starts_with(&prefix),
                    // `r.key.startsWith` on a key that is no text
                    _ => return Err(pjs::type_err().into()),
                }
            } else if jsx::truthy(f(what, "all")) {
                true
            } else {
                return Err(Stop::Err(super::bad("vaultKeptForget: `match` names no key, house or all".into())));
            };
        if !hit {
            rest.push(r.clone());
        }
    }
    Ok(if rest.len() == rows.len() { Jv::Null } else { kept_text(&rest) })
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "vaultKey" => {
            let (s, e) = (a("spaceId")?, a("entryId")?);
            Jv::Str(key_of(s.as_ref(), e.as_ref()))
        }
        "vaultChunkKey" => {
            let (s, e, i) = (a("spaceId")?, a("entryId")?, a("index")?);
            let mut k = key_of(s.as_ref(), e.as_ref());
            k.push(u16::from(b'#'));
            k.extend(tpl(i.as_ref()));
            Jv::Str(k)
        }
        "vaultOwned" => {
            let (row, o) = (a("row")?, a("owner")?);
            Jv::Bool(owned(row.as_ref(), o.as_ref()))
        }
        "vaultForeign" => {
            let (row, o) = (a("row")?, a("owner")?);
            Jv::Bool(foreign(row.as_ref(), o.as_ref()))
        }
        "vaultBegin" => {
            let (h, o, x) = (a("head")?, a("owner")?, a("args")?);
            Jv::s(begin(h.as_ref(), o.as_ref(), x.as_ref()))
        }
        "vaultRow" => {
            let (k, x, o) = (a("kind")?, a("args")?, a("owner")?);
            let kind = crate::jsv::jv::lossy(jsx::as_str(k.as_ref()).unwrap_or(&[]));
            row(&kind, x.as_ref(), o.as_ref(), now_iso(r))?
        }
        "vaultFinish" => {
            let (h, o) = (a("head")?, a("owner")?);
            finish(h.as_ref(), o.as_ref(), now_iso(r))
        }
        "vaultMarkPending" => {
            let (h, o) = (a("head")?, a("owner")?);
            mark_pending(h.as_ref(), o.as_ref())
        }
        "vaultReadable" => {
            let (e, o, x) = (a("entry")?, a("owner")?, a("expect")?);
            Jv::Bool(readable(e.as_ref(), o.as_ref(), x.as_ref()))
        }
        "vaultListed" => listed(a("rows")?.as_ref())?,
        "vaultEntryIds" => {
            let (k, s) = (a("keys")?, a("spaceId")?);
            entry_ids(k.as_ref(), s.as_ref())?
        }
        "vaultChunkPart" => {
            let (row, e) = (a("row")?, a("entryId")?);
            chunk_part(row.as_ref(), e.as_ref())
        }
        "vaultIsEntry" => Jv::Bool(f(a("row")?.as_ref(), "part").is_none()),
        "vaultKeptHas" => {
            let (raw, o, k) = (a("raw")?, a("owner")?, a("key")?);
            Jv::Bool(kept_has(raw.as_ref(), o.as_ref(), k.as_ref()))
        }
        "vaultKeptRemember" => {
            let (raw, o, k) = (a("raw")?, a("owner")?, a("key")?);
            kept_remember(raw.as_ref(), o.as_ref(), k.as_ref())
        }
        "vaultKeptForget" => {
            let (raw, o, w) = (a("raw")?, a("owner")?, a("match")?);
            kept_forget(raw.as_ref(), o.as_ref(), w.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

/// `new Date().toISOString()` at the clock the adapter handed over.
fn now_iso(r: &Run) -> Jv {
    super::sync::ask::iso_of(r.at)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(t: &str) -> Jv {
        Jv::parse(t).unwrap()
    }

    #[test]
    fn a_row_without_owner_or_key_is_no_kept_row() {
        let raw = Jv::s(r#"[null,0,"x",{"owner":"a"},{"key":"k"},{"owner":"","key":"k"},{"owner":"a","key":"k","z":1}]"#);
        let rows = kept_rows(Some(&raw));
        assert_eq!(rows.len(), 1);
        assert!(kept_has(Some(&raw), Some(&Jv::s("a")), Some(&Jv::s("k"))));
        assert!(!kept_has(Some(&raw), None, Some(&Jv::s("k"))));
    }

    #[test]
    fn the_list_keeps_the_newest_five_hundred() {
        let many: Vec<String> = (0..600).map(|i| format!(r#"{{"owner":"a","key":"k{i}"}}"#)).collect();
        let raw = Jv::Str(u16s(&format!("[{}]", many.join(","))));
        let out = kept_remember(Some(&raw), Some(&Jv::s("a")), Some(&Jv::s("new")));
        let back = Jv::parse(&crate::jsv::jv::lossy(out.as_str().unwrap())).unwrap();
        let Jv::Arr(rows) = back else { panic!() };
        assert_eq!(rows.len(), KEPT_MAX);
        assert!(rows.last().unwrap().get("key").unwrap().is_str("new"));
        assert!(rows[0].get("key").unwrap().is_str("k101"));
    }

    #[test]
    fn a_head_of_another_version_starts_over() {
        let head = obj(r#"{"ownerDeviceId":"a","keyId":"k1","contentHash":"h","chunkBytes":8,"chunkCount":3}"#);
        let same = obj(r#"{"keyId":"k1","contentHash":"h","chunkBytes":8,"chunkCount":3}"#);
        let other = obj(r#"{"keyId":"k2","contentHash":"h","chunkBytes":8,"chunkCount":3}"#);
        assert_eq!(begin(Some(&head), Some(&Jv::s("a")), Some(&same)), "same");
        assert_eq!(begin(Some(&head), Some(&Jv::s("a")), Some(&other)), "fresh");
        assert_eq!(begin(Some(&head), Some(&Jv::s("b")), Some(&same)), "foreign");
        assert_eq!(begin(None, Some(&Jv::s("a")), Some(&same)), "fresh");
    }
}
