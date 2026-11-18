//! One person over all its devices (card 4 4.52, 538) and what a person purge
//! takes (4.119, 1589/3641), moved into the core from
//! `src/app/lib/person-identity.ts` and `src/app/lib/person-purge.ts` (3882d).
//!
//! **The index.** A union-find over everything that says „these device ids
//! are one person": the shared contact device lists (in the proven mode only
//! their attested part, 1500), the veto of a device that spoke itself against
//! a foreign list claiming it (691, full mode only), contacts bound to the
//! same account key — the head of its succession (693/1843, full mode only,
//! and only a key that carries its certificate, 1559) — the server's family
//! groups (726) and the proven same-account pairs (1477). The canonical
//! person id is the group's main device, else its smallest id. Nothing is
//! stored: the index is derived anew from what the adapter gathered.
//!
//! **The purge.** The ids a purge takes (the named one, every PROVEN device of
//! the person — never a claimed one, 2943 — and the extra ids the caller
//! knows), the two child pots `aregoland_child_guardian_settings` and
//! `aregoland_child_visible_spaces` cleared per id (an emptied pot goes), and
//! the traces the removal note's pot `person_removed` holds: per person the
//! latest activity of a 1:1 chat row or a call log line.
//!
//! **The person picker (1967b; 4458b, from `src/app/lib/person-picker.ts`).**
//! Every picker whose choice becomes a recipient folds contacts into PEOPLE
//! over the PROVEN index (1561/1650: a claimed device list must not decide
//! which of two real contacts a row is): one row per person, first seen
//! first; its representative is the person's main device when that is a
//! contact, else the row at hand. A selection keeps one id per person (first
//! occurrence wins), and unpicking a person removes EVERY id of that person
//! — a sibling id from a legacy selection would keep the person selected.
//! The same-person test is the caller's (it is handed in per pair); the
//! picker's test reads this index.
//!
//! What stays on the web: gathering the index's inputs (the device lists'
//! attested part and the server's groups are this session's memory, the
//! proven pairs come from a checked signature, the head of an account key's
//! succession from the lineage's memo — asked for with `{need}`), the purge's
//! order over the other cards' stores (contacts, categories, chat, call log,
//! device names, last seen, call grants) and its distributor note, the queues
//! a person leaves (`person-queues.ts`: each queue is its own module's store).

use std::cmp::Ordering;
use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// What the adapter gathered for the index.
#[derive(Debug, Clone)]
pub struct FoldIn {
    /// `getAllContactRosters()` — JSON text.
    pub rosters: String,
    /// `serverVerbundGroups()` — JSON text, lists of ids.
    pub verbund: String,
    /// `provenKinshipPairs()` — JSON text, `[a, b]` each.
    pub pairs: String,
    /// The heads of the asked account keys — JSON text, `[key as JSON text, head]` each.
    pub heads: Option<String>,
}

#[derive(Debug, Clone)]
pub enum PersonsAction {
    /// `toepfeRaeumen(ids)` — the child pots.
    Kids { ids: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum PersonsQuery {
    /// `foldPersons` — the index.
    Index { proven: bool, input: FoldIn },
    /// `purgeTargets(id, extra, proven index)`.
    Targets { id: String, extra: Vec<String>, input: FoldIn },
    /// `personTraces()` — the call log's `[{contactId, timestamp}]` as JSON text.
    Traces { calls: String },
    /// `contactPersonRows()` — `ids` the contacts' device ids as JSON text (in
    /// the store's order): `{rows, persons}`, `rows` the positions of the
    /// rows, `persons` the proven index's persons.
    Picker { ids: String, input: FoldIn },
    /// `onePerPerson(ids, samePerson)` — `same[i][j]` = `samePerson(ids[j], ids[i])`:
    /// the positions kept.
    OnePer { same: Vec<Vec<bool>> },
    /// `togglePerson(ids, rowId, samePerson)` — `hits[k]` = `samePerson(ids[k], rowId)`.
    Toggle { ids: Vec<String>, row: String, hits: Vec<bool> },
}

/// JavaScript's string order (UTF-16 code units).
fn cmp16(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `[...].sort()` by a text key — an insertion sort: the lists are a few
/// dozen ids, and a library sort costs the start module its own code per type.
fn sort16<T>(v: &mut [T], key: fn(&T) -> &str) {
    for i in 1..v.len() {
        let mut j = i;
        while j > 0 && cmp16(key(&v[j - 1]), key(&v[j])) == Ordering::Greater {
            v.swap(j - 1, j);
            j -= 1;
        }
    }
}

/// The union-find over device ids — plain vectors: a list of a few dozen
/// devices, and every map type costs the start module its own code.
#[derive(Default)]
struct Union {
    ids: Vec<String>,
    parent: Vec<usize>,
}

impl Union {
    fn at(&self, x: &str) -> Option<usize> {
        self.ids.iter().position(|i| i == x)
    }
    fn ensure(&mut self, x: &str) -> usize {
        match self.at(x) {
            Some(i) => i,
            None => {
                self.ids.push(x.to_string());
                self.parent.push(self.ids.len() - 1);
                self.ids.len() - 1
            }
        }
    }
    fn find(&mut self, i: usize) -> usize {
        let mut root = i;
        while self.parent[root] != root {
            root = self.parent[root];
        }
        let mut cur = i;
        while self.parent[cur] != cur {
            let next = self.parent[cur];
            self.parent[cur] = root;
            cur = next;
        }
        root
    }
    fn union(&mut self, a: &str, b: &str) {
        let (a, b) = (self.ensure(a), self.ensure(b));
        let (ra, rb) = (self.find(a), self.find(b));
        if ra == rb {
            return;
        }
        // The smaller id is the root: a stable representative.
        if cmp16(&self.ids[ra], &self.ids[rb]) == Ordering::Less {
            self.parent[rb] = ra;
        } else {
            self.parent[ra] = rb;
        }
    }
}

/// The folded index: per person its sorted members, and the main devices.
pub struct Index {
    pub persons: Vec<(String, Vec<String>)>,
    pub main: Vec<String>,
}

pub enum Folded {
    Index(Index),
    /// The account keys whose head the fold needs (JSON texts, in order).
    Need(Vec<String>),
}

/// A JSON text of lists of strings (`[["a", "b"], …]`).
fn id_lists(text: &str) -> Result<Vec<Vec<String>>, CoreError> {
    let bad = || CoreError::Format("persons: a list of id lists was expected".into());
    let Jv::Arr(outer) = js::parse(text)? else { return Err(bad()) };
    outer
        .iter()
        .map(|l| match l {
            Jv::Arr(inner) => inner.iter().map(|x| js::as_str(Some(x)).map(lossy).ok_or_else(bad)).collect(),
            _ => Err(bad()),
        })
        .collect()
}

/// `d?.deviceId` as a Map key: a truthy id in its text form.
fn id_of(v: Option<&Jv>) -> Option<String> {
    v.filter(|x| x.truthy()).map(|x| js::key_of(Some(x)))
}

/// The contacts with a certified account key: `(deviceId, key)` (`readContactAccountKeys`).
fn contact_keys(cx: &Context) -> Vec<(String, Jv)> {
    let raw = js::committed(cx, &keys::AREGOLAND_CONTACTS).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(list)) = js::parse_stored(&raw) else { return Vec::new() };
    list.into_iter()
        .filter_map(|c| {
            let Jv::Obj(_) = c else { return None };
            let id = match c.get("deviceId") {
                Some(Jv::Str(s)) => lossy(s),
                _ => return None,
            };
            let jwk = c.get("accountKeyJwk").filter(|v| v.truthy())?.clone();
            match c.get("accountKeyCert") {
                Some(Jv::Str(s)) if !s.is_empty() => Some((id, jwk)),
                _ => None,
            }
        })
        .collect()
}

/// `accountKeyGroupKey(jwk)` is not empty: an object with a truthy `x` and `y`.
fn groupable(jwk: &Jv) -> bool {
    matches!(jwk, Jv::Obj(_)) && js::truthy(jwk.get("x")) && js::truthy(jwk.get("y"))
}

pub fn fold(cx: &Context, proven: bool, input: &FoldIn) -> Result<Folded, CoreError> {
    // The account keys first: without their heads the fold cannot run.
    let mut by_key: Vec<(String, Vec<String>)> = Vec::new();
    if !proven {
        let keyed: Vec<(String, Jv)> = contact_keys(cx).into_iter().filter(|(_, k)| groupable(k)).collect();
        let Some(heads) = &input.heads else {
            // One per contact, in order — as the web asked the lineage.
            let need: Vec<String> = keyed.iter().map(|(_, k)| k.text()).collect();
            if !need.is_empty() {
                return Ok(Folded::Need(need));
            }
            return fold(cx, proven, &FoldIn { heads: Some("[]".into()), ..input.clone() });
        };
        let heads = id_lists(heads)?;
        for (id, k) in keyed {
            let t = k.text();
            let head = heads.iter().find(|p| p.len() == 2 && p[0] == t).map(|p| p[1].clone()).ok_or_else(|| CoreError::Format("persons: a head was not handed in".into()))?;
            if head.is_empty() {
                continue;
            }
            match by_key.iter_mut().find(|(h, _)| *h == head) {
                Some((_, ids)) => ids.push(id),
                None => by_key.push((head, vec![id])),
            }
        }
    }

    let rosters = match js::parse(&input.rosters)? {
        Jv::Arr(a) => a,
        _ => return Err(CoreError::Format("persons: rosters are no list".into())),
    };
    // In the proven mode only the attested part of each list (1500).
    let mut lists: Vec<(Option<String>, Vec<Jv>)> = Vec::new();
    for r in &rosters {
        let known = id_of(prop(Some(r), "knownDeviceId")?);
        if proven {
            let attested = match prop(Some(r), "attestedIds")? {
                Some(Jv::Arr(a)) => a.clone(),
                _ => return Err(js::type_err()),
            };
            if attested.is_empty() {
                continue;
            }
            let devices = match prop(Some(r), "devices")? {
                Some(Jv::Arr(a)) => a.clone(),
                _ => return Err(js::type_err()),
            };
            let mut kept = Vec::new();
            for d in devices {
                let id = prop(Some(&d), "deviceId")?;
                if attested.iter().any(|a| js::same(Some(a), id)) {
                    kept.push(d);
                }
            }
            lists.push((known, kept));
        } else {
            // Only a list with its own id is walked (and throws when it holds no list).
            let devices = match (&known, prop(Some(r), "devices")?) {
                (_, Some(Jv::Arr(a))) => a.clone(),
                (None, _) => Vec::new(),
                (Some(_), _) => return Err(js::type_err()),
            };
            lists.push((known, devices));
        }
    }

    // 691: a device that shared its own list decides who belongs to it (full mode only).
    let mut listed_by: Vec<(String, Vec<String>)> = Vec::new();
    if !proven {
        for (known, devices) in &lists {
            let Some(k) = known else { continue };
            let ids: Vec<String> = devices.iter().filter_map(|d| id_of(d.get("deviceId"))).collect();
            // A later list of the same device replaces the earlier (`Map.set`).
            match listed_by.iter_mut().find(|(x, _)| x == k) {
                Some(e) => e.1 = ids,
                None => listed_by.push((k.clone(), ids)),
            }
        }
    }

    let mut u = Union::default();
    let mut main: Vec<String> = Vec::new();
    let mark = |main: &mut Vec<String>, id: &str| {
        if !main.iter().any(|m| m == id) {
            main.push(id.to_string());
        }
    };
    for (known, devices) in &lists {
        let Some(known) = known else { continue };
        u.ensure(known);
        for d in devices {
            let Some(dev) = id_of(d.get("deviceId")) else { continue };
            let is_main = matches!(d.get("isMain"), Some(Jv::Bool(true)));
            if dev == *known {
                if is_main {
                    mark(&mut main, &dev);
                }
                continue;
            }
            if let Some((_, own)) = listed_by.iter().find(|(x, _)| *x == dev) {
                if !own.contains(known) {
                    continue;
                }
            }
            if is_main {
                mark(&mut main, &dev);
            }
            u.union(known, &dev);
        }
    }
    // 693/1843: the same account key's head (full mode only).
    for (_, ids) in &by_key {
        for id in &ids[1..] {
            u.union(&ids[0], id);
        }
    }
    // 726: the server's family groups.
    for ids in id_lists(&input.verbund)? {
        for id in ids.iter().skip(1) {
            u.union(&ids[0], id);
        }
    }
    // 1477: the proven same-account pairs.
    for p in id_lists(&input.pairs)? {
        if let [a, b] = p.as_slice() {
            u.union(a, b);
        }
    }

    let mut groups: Vec<(usize, Vec<String>)> = Vec::new();
    for i in 0..u.ids.len() {
        let root = u.find(i);
        let id = u.ids[i].clone();
        match groups.iter_mut().find(|(r, _)| *r == root) {
            Some((_, m)) => m.push(id),
            None => groups.push((root, vec![id])),
        }
    }
    let mut persons: Vec<(String, Vec<String>)> = groups
        .into_iter()
        .map(|(_, mut members)| {
            sort16(&mut members, |m| m.as_str());
            let person = members.iter().find(|m| main.contains(*m)).unwrap_or(&members[0]).clone();
            (person, members)
        })
        .collect();
    sort16(&mut persons, |p| p.0.as_str());
    sort16(&mut main, |m| m.as_str());
    Ok(Folded::Index(Index { persons, main }))
}

impl Index {
    /// `devicesOf(id)` as ids: the person's members, or the id alone.
    pub fn devices_of(&self, id: &str) -> Vec<String> {
        self.persons.iter().find(|(_, m)| m.iter().any(|x| x == id)).map(|(_, m)| m.clone()).unwrap_or_else(|| vec![id.to_string()])
    }
}

impl Index {
    /// `personIdOf(id)`: the person's id, or the id itself (also for an id
    /// that is no text).
    fn person_of(&self, id: &Jv) -> Jv {
        let Jv::Str(s) = id else { return id.clone() };
        let s = lossy(s);
        self.persons.iter().find(|(_, m)| m.iter().any(|x| *x == s)).map_or_else(|| id.clone(), |(p, _)| Jv::s(p))
    }
}

/// One row per proven person, its representative the main device if that is
/// a contact (positions into `ids`).
pub fn picker_rows(ix: &Index, ids: &[Jv]) -> Vec<usize> {
    let mut seen: Vec<Jv> = Vec::new();
    let mut rows = Vec::new();
    for (i, id) in ids.iter().enumerate() {
        let pid = ix.person_of(id);
        if seen.iter().any(|p| p.strict_eq(&pid)) {
            continue;
        }
        seen.push(pid);
        let main = match id {
            Jv::Str(s) => ix.devices_of(&lossy(s)).into_iter().find(|d| ix.main.contains(d)),
            _ => None,
        };
        let at = main.filter(|m| !m.is_empty()).and_then(|m| ids.iter().position(|k| k.is_str(&m)));
        rows.push(at.unwrap_or(i));
    }
    rows
}

/// First occurrence of a person wins.
pub fn one_per(same: &[Vec<bool>]) -> Vec<usize> {
    (0..same.len()).filter(|&i| same[i].iter().position(|&b| b) == Some(i)).collect()
}

/// Picking adds the row's id; unpicking removes every id of that person.
pub fn toggle(ids: &[String], row: &str, hits: &[bool]) -> Vec<String> {
    if hits.iter().any(|&h| h) {
        ids.iter().zip(hits).filter(|(_, &h)| !h).map(|(id, _)| id.clone()).collect()
    } else {
        ids.iter().cloned().chain(std::iter::once(row.to_string())).collect()
    }
}

/// `toepfeRaeumen(ids)`.
fn clear_kids(cx: &Context, ids: &[String]) -> Result<(), CoreError> {
    for key in [&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, &keys::AREGOLAND_CHILD_VISIBLE_SPACES] {
        let Some(raw) = js::read(cx, key).filter(|r| !r.is_empty()) else { continue };
        let Some(mut map) = js::parse_stored(&raw) else { continue };
        if !matches!(map, Jv::Obj(_)) {
            continue;
        }
        let mut changed = false;
        for id in ids {
            if js::has_in(&map, id)? {
                js::delete_member(&mut map, id)?;
                changed = true;
            }
        }
        if !changed {
            continue;
        }
        // Empty means gone — a `{}` would look like data.
        match &map {
            Jv::Obj(o) if o.keys().next().is_none() => js::drop(cx, key),
            _ => {
                js::write(cx, key, &map.text());
            }
        }
    }
    Ok(())
}

/// `personTraces()`: per id its latest activity, in the order first seen.
fn traces(cx: &Context, calls: &str) -> Result<Value, CoreError> {
    let mut latest: Vec<(String, f64)> = Vec::new();
    let mut note = |id: Option<&Jv>, at: f64| {
        let Some(id) = id_of(id) else { return };
        match latest.iter_mut().find(|(x, _)| *x == id) {
            Some((_, v)) => {
                if at > *v {
                    *v = at;
                }
            }
            None => {
                if at > -1.0 {
                    latest.push((id, at));
                }
            }
        }
    };
    if let Jv::Arr(rows) = super::chats::load(cx) {
        for chat in &rows {
            if js::truthy(prop(Some(chat), "isGroup")?) || js::truthy(prop(Some(chat), "identityId")?) {
                continue;
            }
            let at = prop(Some(chat), "sortKey")?.filter(|v| v.truthy()).map(|v| js::number(Some(v))).unwrap_or(0.0);
            note(prop(Some(chat), "id")?, at);
        }
    }
    if let Jv::Arr(list) = js::parse(calls)? {
        for c in &list {
            note(c.get("contactId"), js::number(c.get("timestamp")));
        }
    }
    let mut out = Vec::new();
    for (id, at) in latest {
        if !at.is_finite() || at.abs() > 8.64e15 {
            return Err(CoreError::Format("persons: a trace time is no date".into()));
        }
        let mut o = crate::js::JsObject::new();
        o.set("id", Jv::s(&id));
        o.set("at", Jv::s(&crate::js::iso(at.trunc() as i64)));
        out.push(Jv::Obj(o));
    }
    Ok(json!(Jv::Arr(out).text()))
}

pub fn act(cx: &Context, a: PersonsAction) -> Result<Value, CoreError> {
    match a {
        PersonsAction::Kids { ids } => {
            clear_kids(cx, &ids)?;
            Ok(Value::Null)
        }
    }
}

pub fn query(cx: &Context, q: PersonsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        PersonsQuery::Index { proven, input } => match fold(cx, proven, &input)? {
            Folded::Need(keys) => json!({ "need": { "heads": keys } }),
            Folded::Index(ix) => json!({ "persons": ix.persons, "main": ix.main }),
        },
        PersonsQuery::Targets { id, extra, input } => {
            let Folded::Index(ix) = fold(cx, true, &input)? else { unreachable!("the proven mode needs no heads") };
            let mut out: Vec<String> = Vec::new();
            for x in std::iter::once(id.clone()).chain(ix.devices_of(&id)).chain(extra) {
                if !x.is_empty() && !out.contains(&x) {
                    out.push(x);
                }
            }
            json!(out)
        }
        PersonsQuery::Traces { calls } => traces(cx, &calls)?,
        PersonsQuery::Picker { ids, input } => {
            let Folded::Index(ix) = fold(cx, true, &input)? else { unreachable!("the proven mode needs no heads") };
            let ids = match js::parse(&ids)? {
                Jv::Arr(a) => a,
                _ => return Err(CoreError::Format("persons: the picker's ids are no list".into())),
            };
            json!({ "rows": picker_rows(&ix, &ids), "persons": ix.persons })
        }
        PersonsQuery::OnePer { same } => json!(one_per(&same)),
        PersonsQuery::Toggle { ids, row, hits } => {
            if hits.len() != ids.len() {
                return Err(CoreError::Format("persons: one hit per id".into()));
            }
            json!(toggle(&ids, &row, &hits))
        }
    })
}
