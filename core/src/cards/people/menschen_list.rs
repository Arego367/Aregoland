//! The Menschen list (card 4 4.1/4.2, 1021a), moved into the core from
//! `buildMenschenEntries` in `src/app/lib/menschen.ts` (3882x).
//!
//! One row per person over all sources, in this order, each overlay winning
//! over the one before: the 1:1 chats (never a group, 1039e), the call log
//! (a missed call counts until the chat is opened, 1201), the contacts, the
//! names a contact shared (never a bare device id, 711), the name a guardian
//! gave a linked child (417u), my own nickname (732), „Gelöschtes Konto" for a
//! deleted account (74), incoming requests (343a, a profile's request under
//! its own row, 3301 H4d), recommendations (343b), open shares grouped by
//! sender (864), the categories (a contact without any is „friends"), the
//! houses floating in the list (1021h), the safety net against a bare device
//! id as a name (445), then out: blocked ids (293), my own devices (539a), a
//! hidden identity's rows (3301 H5b). Last, all devices of one PROVEN person
//! fold into one row (538o; claimed devices never fold, 1650): the
//! representative is the main device, else the smallest id; the counts add,
//! the newest activity and the marks win, names and pictures fill gaps.
//!
//! What only the web answers comes in with the call or is asked for with
//! `{need}`: the call log and its seen marks, the shared profiles and deleted
//! accounts, the linked children, the open shares, my account's devices, the
//! house rows (card 6), the texts (language files), the person index's
//! gathered inputs — and while the list is built, the names of the request
//! rows and of the safety net, the recommendation previews and which rows are
//! a hidden identity's. The order of the rows and the control-text guard on a
//! preview stay on the web.

use serde_json::{json, Value};

use super::js::{self, prop, Lit};
use crate::formats::account::is_device_id;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// What the web answered so far (`[question, answer]` pairs, as JSON texts).
#[derive(Debug, Clone, Default)]
pub struct Answers {
    pub names: Vec<(String, String)>,
    pub requests: Vec<(String, String)>,
    pub previews: Vec<(String, String)>,
    pub hidden: Option<Vec<String>>,
}

#[derive(Default)]
struct Needs {
    names: Vec<String>,
    requests: Vec<String>,
    previews: Vec<String>,
    hidden: Vec<String>,
}

/// An entry while it is built: members in the order JavaScript set them.
type Entry = Lit;

fn lit(pairs: &[(&str, Option<Jv>)]) -> Entry {
    let mut o = Entry::new();
    for (k, v) in pairs {
        o.set(k, v.clone());
    }
    o
}

fn get<'a>(e: &'a Entry, k: &str) -> Option<&'a Jv> {
    js::lit_get(e, k)
}

fn is_person(e: &Entry) -> bool {
    js::is_text(get(e, "kind"), "person")
}

/// The ordered map `byId` (a `Map`: a set on an existing id keeps its place).
#[derive(Default)]
struct Rows {
    rows: Vec<(String, Entry)>,
}

impl Rows {
    fn at(&self, id: &str) -> Option<usize> {
        self.rows.iter().position(|(k, _)| k == id)
    }
    fn set(&mut self, id: String, e: Entry) {
        match self.at(&id) {
            Some(i) => self.rows[i].1 = e,
            None => self.rows.push((id, e)),
        }
    }
    fn get_mut(&mut self, id: &str) -> Option<&mut Entry> {
        let i = self.at(id)?;
        Some(&mut self.rows[i].1)
    }
    fn remove(&mut self, id: &str) {
        if let Some(i) = self.at(id) {
            self.rows.remove(i);
        }
    }
}

/// `a > b` of two JavaScript values (numbers compare, a number against a
/// text compares numerically, anything with NaN is false).
fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x > y,
        _ => js::number(a) > js::number(b),
    }
}

/// `x ?? 0` of a member read off an optional object.
fn ts_of(activity: Option<&Jv>) -> Jv {
    match activity.and_then(|a| a.get("timestamp")) {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(v) => v.clone(),
    }
}

fn text_of(v: &Jv) -> String {
    match v {
        Jv::Str(s) => lossy(s),
        other => js::key_of(Some(other)),
    }
}

fn s(v: &str) -> Option<Jv> {
    Some(Jv::s(v))
}

fn n(v: f64) -> Option<Jv> {
    Some(Jv::Num(v))
}

/// A new row for a person known only by a call, a request, a share.
fn bare(id: &Jv, avatar: Jv, name: Option<Jv>) -> Entry {
    lit(&[("id", Some(id.clone())), ("kind", s("person")), ("avatar", Some(avatar)), ("name", name), ("unreadCount", n(0.0)), ("missedCallCount", n(0.0)), ("lastCallAt", n(0.0))])
}

fn message_activity(ts: Option<Jv>, preview: Option<Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("type", s("message"));
    o.set("timestamp", ts);
    o.set("preview", preview);
    js::lit_jv(&o)
}

/// `isDeviceId(value)`: `(value ?? "").trim()` — a text is trimmed and
/// checked, `null`/`undefined` are no id, anything else has no `trim` and throws.
fn device_id(v: Option<&Jv>) -> Result<bool, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(false),
        Some(Jv::Str(t)) => Ok(is_device_id(&lossy(&js::trim(t)))),
        Some(_) => Err(js::type_err()),
    }
}

fn list_of(v: &Value) -> Vec<Jv> {
    match v.as_str().and_then(Jv::parse) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// The inputs as the adapter hands them in (JSON text `g`, my device id).
#[derive(Debug, Clone)]
pub struct Gathered {
    pub g: Jv,
    pub me: Option<String>,
}

enum Built {
    Rows(Vec<Jv>),
    Need(Needs),
}

fn build(cx: &Context, input: &Gathered, ans: &Answers) -> Result<Built, CoreError> {
    let g = &input.g;
    let gm = |k: &str| g.get(k).cloned().unwrap_or(Jv::Null);
    let mut need = Needs::default();
    let mut rows = Rows::default();

    let (contacts, heal) = super::contacts::list(cx, input.me.as_deref());
    // `loadContacts()`: a stored device id as name is healed once, written as the web did.
    if heal {
        super::contacts::act(cx, super::contacts::ContactsAction::Heal {})?;
    }
    let contact_ids: Vec<Jv> = contacts.iter().filter_map(|c| c.get("deviceId").cloned()).collect();
    let cats = match super::categories::query(cx, super::categories::CategoriesQuery::Map {})?.as_str().and_then(Jv::parse) {
        Some(m) => m,
        None => Jv::Obj(Default::default()),
    };

    // 1:1 chats (groups live in the circle, 1039e).
    let chats = super::chats::load(cx);
    if let Jv::Arr(chats) = &chats {
        for chat in chats {
            if js::truthy(prop(Some(chat), "isGroup")?) {
                continue;
            }
            let id = prop(Some(chat), "id")?.cloned().unwrap_or(Jv::Null);
            let mut e = Entry::new();
            e.set("id", Some(id.clone()));
            if let Some(i) = prop(Some(chat), "identityId")?.filter(|v| v.truthy()) {
                e.set("identityId", Some(i.clone()));
            }
            e.set("kind", s("person"));
            e.set("avatar", Some(match prop(Some(chat), "avatarUrl")? {
                None | Some(Jv::Null) => Jv::s(""),
                Some(v) => v.clone(),
            }));
            e.set("name", prop(Some(chat), "name")?.cloned());
            e.set("unreadCount", prop(Some(chat), "unreadCount")?.cloned());
            e.set("missedCallCount", n(0.0));
            e.set("lastCallAt", n(0.0));
            e.set("lastActivity", Some(message_activity(prop(Some(chat), "sortKey")?.cloned(), prop(Some(chat), "lastMessage")?.cloned())));
            rows.set(js::key_of(Some(&id)), e);
        }
    }

    // The call log (handed in, each line already checked by the web).
    let seen = gm("seen");
    if let Jv::Arr(calls) = gm("calls") {
        for call in &calls {
            let cid = call.get("contactId").cloned().unwrap_or(Jv::Null);
            let key = js::key_of(Some(&cid));
            let avatar = call.get("contactAvatar").filter(|v| !matches!(v, Jv::Null)).cloned();
            match rows.get_mut(&key) {
                None => rows.set(key.clone(), bare(&cid, avatar.clone().unwrap_or(Jv::s("")), call.get("contactName").cloned())),
                Some(e) => {
                    if !js::truthy(get(e, "avatar")) && js::truthy(avatar.as_ref()) {
                        e.set("avatar", avatar.clone());
                    }
                }
            }
            let e = rows.get_mut(&key).unwrap();
            let seen_at = match js::index(Some(&seen), &key).ok().flatten() {
                None | Some(Jv::Null) => Jv::Num(0.0),
                Some(v) => v,
            };
            let ts = call.get("timestamp").cloned();
            let missed = js::is_text(call.get("direction"), "missed");
            if missed && gt(ts.as_ref(), Some(&seen_at)) {
                let m = js::plus_num(get(e, "missedCallCount"), 1.0);
                e.set("missedCallCount", Some(m));
            }
            if gt(ts.as_ref(), get(e, "lastCallAt")) {
                e.set("lastCallAt", ts.clone());
            }
            if gt(ts.as_ref(), Some(&ts_of(get(e, "lastActivity")))) {
                let mut a = Lit::new();
                a.set("type", s("call"));
                a.set("timestamp", ts.clone());
                a.set("callKind", call.get("callType").cloned());
                a.set("callDuration", call.get("durationSeconds").cloned());
                a.set("missed", Some(Jv::Bool(missed)));
                e.set("lastActivity", Some(js::lit_jv(&a)));
            }
        }
    }

    // Contacts without a row yet.
    for c in &contacts {
        let id = c.get("deviceId").cloned().unwrap_or(Jv::Null);
        let key = js::key_of(Some(&id));
        if rows.at(&key).is_none() {
            rows.set(key, bare(&id, Jv::s(""), c.get("displayName").cloned()));
        }
    }

    // 63a/711: the profile a contact shared.
    let shared = gm("shared");
    for (id, e) in rows.rows.iter_mut() {
        if !is_person(e) {
            continue;
        }
        let Some(sp) = js::index(Some(&shared), id)?.filter(|v| v.truthy()) else { continue };
        let mut pick = None;
        for k in ["displayName", "nickname"] {
            let v = js::index(Some(&sp), k)?;
            if js::truthy(v.as_ref()) && !device_id(v.as_ref())? {
                pick = v;
                break;
            }
        }
        if let Some(name) = pick {
            e.set("name", Some(name));
        }
        if let Some(a) = js::index(Some(&sp), "avatarBase64")?.filter(|v| v.truthy()) {
            e.set("avatar", Some(a));
        }
    }

    // 417u: the name a guardian gave a linked child.
    if let Jv::Arr(children) = gm("children") {
        for child in &children {
            let cid = js::key_of(child.get("childId"));
            let Some(e) = rows.get_mut(&cid) else { continue };
            if !is_person(e) {
                continue;
            }
            let Some(Jv::Str(raw)) = child.get("displayName") else { continue };
            let name = js::trim(raw);
            if name.is_empty() || js::is_text(child.get("childId"), &lossy(&name)) {
                continue;
            }
            let al = match child.get("alId") {
                None | Some(Jv::Null) => Vec::new(),
                Some(Jv::Str(a)) => js::trim(a),
                Some(_) => return Err(js::type_err()),
            };
            let real = name != al;
            let bare_id = js::same(get(e, "name"), get(e, "id"));
            if real || bare_id {
                e.set("name", Some(Jv::Str(name)));
            }
        }
    }

    // 732: my own nickname wins over everything before.
    for (id, e) in rows.rows.iter_mut() {
        if !is_person(e) || id.is_empty() {
            continue;
        }
        let note = super::notes::query(cx, super::notes::NotesQuery::Get { id: id.clone() })?;
        let note = note.as_str().and_then(Jv::parse);
        let nick = match note.as_ref().map(|v| js::index(Some(v), "nickname")).transpose()?.flatten() {
            None | Some(Jv::Null) => None,
            Some(Jv::Str(t)) => Some(js::trim(&t)),
            Some(_) => return Err(js::type_err()),
        };
        if let Some(nick) = nick.filter(|t| !t.is_empty() && !is_device_id(&lossy(t))) {
            e.set("name", Some(Jv::Str(nick)));
        }
    }

    // 74: a deleted account.
    let deleted = match gm("deleted") {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    };
    if !deleted.is_empty() {
        let label = g.get("texts").and_then(|t| t.get("deletedAccount")).cloned();
        for (id, e) in rows.rows.iter_mut() {
            if is_person(e) && deleted.iter().any(|d| js::is_text(Some(d), id)) {
                e.set("name", label.clone());
                e.set("avatar", s(""));
                e.set("deletedAccount", Some(Jv::Bool(true)));
            }
        }
    }

    // 343a: incoming requests.
    let texts = gm("texts");
    let requests = list_of(&super::requests::query(cx, super::requests::RequestsQuery::List {})?);
    let mut requests_open = false;
    for req in &requests {
        let entry_id = super::requests::query(cx, super::requests::RequestsQuery::EntryId { req: req.text() })?;
        let entry_id = entry_id.as_str().and_then(Jv::parse).map(|v| js::key_of(Some(&v))).unwrap_or_default();
        if rows.at(&entry_id).is_none() {
            let q = {
                let mut o = Lit::new();
                o.set("deviceId", req.get("deviceId").cloned());
                o.set("displayName", req.get("displayName").cloned());
                // 6958: a request without a name is called by the AL-ID it brought.
                if let Some(al) = req.get("alId").filter(|a| js::truthy(Some(a))) {
                    o.set("alId", Some(al.clone()));
                }
                js::lit_jv(&o).text()
            };
            let name = match ans.requests.iter().find(|(k, _)| *k == q) {
                Some((_, a)) => Some(Jv::s(a)),
                None => {
                    if !need.requests.contains(&q) {
                        need.requests.push(q);
                    }
                    requests_open = true;
                    None
                }
            };
            let mut e = bare(&Jv::s(&entry_id), Jv::s(""), name);
            e.set("lastActivity", Some(message_activity(req.get("receivedAt").cloned(), texts.get("contactRequestPreview").cloned())));
            rows.set(entry_id.clone(), e);
        }
        let e = rows.get_mut(&entry_id).unwrap();
        e.set("contactRequest", Some(Jv::Bool(true)));
        // 7091: the row may take another device's id when it is folded; the tap opens this request.
        e.set("requestId", Some(Jv::s(&entry_id)));
    }

    // 343b: recommendations.
    let shares = list_of(&super::shares::query(cx, super::shares::SharesQuery::List {})?);
    for share in &shares {
        let rid = share.get("recommendedDeviceId").cloned().unwrap_or(Jv::Null);
        let key = js::key_of(Some(&rid));
        if rows.at(&key).is_none() {
            // 6328: the sender is asked as id + wire name, so the shell names him with the same
            // label the recommendation's dialog uses (`peerLabel`), never the raw profile name.
            let from = {
                let mut o = Lit::new();
                o.set("deviceId", share.get("fromDeviceId").cloned());
                o.set("displayName", share.get("fromDisplayName").cloned());
                js::lit_jv(&o).text()
            };
            let preview = match ans.previews.iter().find(|(k, _)| *k == from) {
                Some((_, a)) => Some(Jv::s(a)),
                None => {
                    if !need.previews.contains(&from) {
                        need.previews.push(from);
                    }
                    None
                }
            };
            let mut e = bare(&rid, Jv::s(""), share.get("recommendedDisplayName").cloned());
            e.set("lastActivity", Some(message_activity(share.get("receivedAt").cloned(), preview)));
            rows.set(key.clone(), e);
        }
        let e = rows.get_mut(&key).unwrap();
        e.set("contactShare", Some(Jv::Bool(true)));
        e.set("shareId", Some(rid.clone()));
    }

    // 864: open shares, one row per sender.
    let mut by_sender: Vec<(String, Jv, Option<Jv>, Jv)> = Vec::new(); // key, id, name, latest
    if let Jv::Arr(pending) = gm("pending") {
        for p in &pending {
            let from = p.get("fromDeviceId").cloned().unwrap_or(Jv::Null);
            let key = js::key_of(Some(&from));
            let at = p.get("receivedAt").cloned().unwrap_or(Jv::Null);
            match by_sender.iter_mut().find(|(k, ..)| *k == key) {
                None => by_sender.push((key, from, p.get("fromName").cloned(), at)),
                Some(cur) => {
                    if gt(Some(&at), Some(&cur.3)) {
                        cur.3 = at;
                    }
                }
            }
        }
    }
    for (key, from, name, latest) in by_sender {
        if rows.at(&key).is_none() {
            let mut e = bare(&from, Jv::s(""), name);
            e.set("lastActivity", Some(message_activity(Some(latest), texts.get("pendingSharePreview").cloned())));
            rows.set(key.clone(), e);
        }
        rows.get_mut(&key).unwrap().set("pendingShare", Some(Jv::Bool(true)));
    }

    // Categories (only a contact has them; without any it is „friends").
    for (id, e) in rows.rows.iter_mut() {
        if !is_person(e) {
            continue;
        }
        let own = js::index(Some(&cats), id)?.filter(|v| !matches!(v, Jv::Null));
        let v = match own {
            Some(v) => v,
            None if contact_ids.iter().any(|c| js::is_text(Some(c), id)) => Jv::Arr(vec![Jv::s("friends")]),
            None => Jv::Arr(vec![]),
        };
        e.set("categories", Some(v));
    }

    // 1021h: the houses floating in the list (card 6 built them).
    if let Jv::Arr(houses) = gm("rooms") {
        for room in &houses {
            let id = js::key_of(room.get("id"));
            let mut e = Entry::new();
            if let Jv::Obj(o) = room {
                for (k, v) in o.iter() {
                    e.set(k, Some(v.clone()));
                }
            }
            rows.set(id, e);
        }
    }

    // 445: never a bare device id (or nothing) as the name — once the requests' names stand.
    if !requests_open {
        for (id, e) in rows.rows.iter_mut() {
            if !is_person(e) {
                continue;
            }
            let name = get(e, "name");
            if js::truthy(name) && !js::is_text(name, id) && !device_id(name)? {
                continue;
            }
            match ans.names.iter().find(|(k, _)| k == id) {
                Some((_, a)) => e.set("name", Some(Jv::s(a))),
                None => {
                    if !need.names.contains(id) {
                        need.names.push(id.clone());
                    }
                }
            }
        }
    }

    // 293: blocked; 539a: my own devices.
    let blocked = super::blocked::query(cx, super::blocked::BlockedQuery::List {})?;
    if let Some(Jv::Arr(b)) = blocked.as_str().and_then(Jv::parse) {
        for id in &b {
            rows.remove(&js::key_of(Some(id)));
        }
    }
    if let Jv::Arr(own) = gm("own") {
        for id in &own {
            rows.remove(&js::key_of(Some(id)));
        }
    }

    // 3301 (H5b): a hidden identity's rows.
    match &ans.hidden {
        None => need.hidden = rows.rows.iter().map(|(k, _)| k.clone()).collect(),
        Some(hidden) => rows.rows.retain(|(k, _)| !hidden.contains(k)),
    }

    if !need.names.is_empty() || !need.requests.is_empty() || !need.previews.is_empty() || !need.hidden.is_empty() {
        return Ok(Built::Need(need));
    }
    collapse(cx, rows, g.get("persons"))
}

/// 538o/1650: one row per PROVEN person.
fn collapse(cx: &Context, rows: Rows, persons: Option<&Jv>) -> Result<Built, CoreError> {
    let p = persons.cloned().unwrap_or(Jv::Null);
    let input = super::persons::FoldIn {
        rosters: p.get("rosters").map(Jv::text).unwrap_or_else(|| "[]".into()),
        verbund: p.get("verbund").map(Jv::text).unwrap_or_else(|| "[]".into()),
        pairs: p.get("pairs").map(Jv::text).unwrap_or_else(|| "[]".into()),
        heads: None,
    };
    let super::persons::Folded::Index(ix) = super::persons::fold(cx, true, &input)? else { unreachable!("the proven mode needs no heads") };
    let person_of = |id: &str| ix.persons.iter().find(|(_, m)| m.iter().any(|d| d == id)).map(|(p, _)| p.clone()).unwrap_or_else(|| id.to_string());
    let is_main = |id: &str| ix.main.iter().any(|m| m == id);

    let mut passthrough = Vec::new();
    let mut buckets: Vec<(String, Vec<Entry>)> = Vec::new();
    for (id, e) in rows.rows {
        if !is_person(&e) {
            passthrough.push(e);
            continue;
        }
        let pid = person_of(&id);
        match buckets.iter_mut().find(|(k, _)| *k == pid) {
            Some((_, l)) => l.push(e),
            None => buckets.push((pid, vec![e])),
        }
    }
    let mut out: Vec<Jv> = passthrough.iter().map(js::lit_jv).collect();
    for (_, list) in buckets {
        out.push(js::lit_jv(&if list.len() == 1 { list.into_iter().next().unwrap() } else { merge(list, &is_main)? }));
    }
    Ok(Built::Rows(out))
}

/// `mergePersonBucket`: the representative, the counts added, the newest activity.
fn merge(list: Vec<Entry>, is_main: &dyn Fn(&str) -> bool) -> Result<Entry, CoreError> {
    let id_of = |e: &Entry| get(e, "id").map(text_of).unwrap_or_default();
    let mut order: Vec<usize> = (0..list.len()).collect();
    order.sort_by(|&a, &b| {
        let (ia, ib) = (id_of(&list[a]), id_of(&list[b]));
        let (ma, mb) = (if is_main(&ia) { 0 } else { 1 }, if is_main(&ib) { 0 } else { 1 });
        ma.cmp(&mb).then_with(|| ia.encode_utf16().cmp(ib.encode_utf16()))
    });
    let rep = &list[order[0]];
    let mut acc = rep.clone();
    acc.set("unreadCount", n(0.0));
    acc.set("missedCallCount", n(0.0));
    acc.set("lastCallAt", n(0.0));
    acc.set("lastActivity", None);
    let mut cats: Vec<Jv> = Vec::new();
    let add = |cats: &mut Vec<Jv>, v: Option<&Jv>| -> Result<(), CoreError> {
        let items = match v {
            None | Some(Jv::Null) => Vec::new(),
            Some(x) => x.iterate()?,
        };
        for c in items {
            if !cats.iter().any(|x| x.strict_eq(&c)) {
                cats.push(c);
            }
        }
        Ok(())
    };
    add(&mut cats, get(rep, "categories"))?;
    let (mut req, mut share, mut pending) = (false, false, false);
    for e in &list {
        let u = js::plus(get(&acc, "unreadCount").unwrap_or(&Jv::Num(0.0)), get(e, "unreadCount"));
        acc.set("unreadCount", Some(u));
        let m = js::plus(get(&acc, "missedCallCount").unwrap_or(&Jv::Num(0.0)), get(e, "missedCallCount"));
        acc.set("missedCallCount", Some(m));
        if gt(get(e, "lastCallAt"), get(&acc, "lastCallAt")) {
            acc.set("lastCallAt", get(e, "lastCallAt").cloned());
        }
        if gt(Some(&ts_of(get(e, "lastActivity"))), Some(&ts_of(get(&acc, "lastActivity")))) {
            acc.set("lastActivity", get(e, "lastActivity").cloned());
        }
        add(&mut cats, get(e, "categories"))?;
        req = req || matches!(get(e, "contactRequest"), Some(Jv::Bool(true)));
        share = share || matches!(get(e, "contactShare"), Some(Jv::Bool(true)));
        pending = pending || matches!(get(e, "pendingShare"), Some(Jv::Bool(true)));
        let acc_name = get(&acc, "name");
        if (!js::truthy(acc_name) || js::same(acc_name, get(&acc, "id"))) && js::truthy(get(e, "name")) && !js::same(get(e, "name"), get(e, "id")) {
            acc.set("name", get(e, "name").cloned());
        }
        if !js::truthy(get(&acc, "avatar")) && js::truthy(get(e, "avatar")) {
            acc.set("avatar", get(e, "avatar").cloned());
        }
    }
    // 7091: which request or recommendation the folded row opens — the first in the row's order.
    for k in ["requestId", "shareId"] {
        let of = order.iter().find_map(|&i| get(&list[i], k).cloned());
        if of.is_some() {
            acc.set(k, of);
        }
    }
    acc.set("categories", Some(Jv::Arr(cats)));
    for (k, on) in [("contactRequest", req), ("contactShare", share), ("pendingShare", pending)] {
        if on {
            acc.set(k, Some(Jv::Bool(true)));
        } else {
            acc.remove(k);
        }
    }
    Ok(acc)
}

/// The list, or what the web still has to answer.
pub fn query(cx: &Context, input: Gathered, ans: Answers) -> Result<Value, CoreError> {
    Ok(match build(cx, &input, &ans)? {
        Built::Rows(rows) => json!(Jv::Arr(rows).text()),
        Built::Need(n) => json!({ "need": { "names": n.names, "requests": n.requests, "previews": n.previews, "hidden": n.hidden } }),
    })
}
