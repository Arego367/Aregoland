//! An account's farewell to its houses and clearing a house from the own
//! device (card 6.98, 1197, 1221; 6.141 part 4g, 4011g) — `planSpaceFarewell`
//! of `space-farewell.ts` and the decisions of `space-purge.ts`.
//!
//! * The farewell's plan: every house where I am a member (also through a
//!   proven sibling device — the tombstone names the member), not the founder,
//!   with somebody to say goodbye to: the roster without me, my tombstone, the
//!   recipients (never me nor `aregoland`).
//! * The re-creation guard `aregoland_deleted_spaces`: a cleared house goes on
//!   it, so another member's next sync cannot bring it back; a re-admission
//!   takes it off again.
//! * The purge's plan: which stores a purge empties and what it takes out of
//!   each — the house's channels and rooms resolved from its state (only the
//!   global channel carries the house id), the maps by house id, the keys with
//!   the house id, the record lists with a house field (both spellings), the
//!   per-peer queue entry by entry, the booking requests through their
//!   templates, the report marks through the house's reports. Computed in the
//!   web's order over the raw texts the web read through the store door; the
//!   answer is the writes and drops in that order, the media ids and the
//!   half-received transfers of the channels, and the channels themselves.
//!
//! The reads and writes (through the door, onto the shelf), the house list,
//! the binding, the stores with their own clearing functions and IndexedDB
//! stay on the web.

use std::collections::HashSet;

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::iso_of;
use super::sync::members::{self, opt, same, truthy};
use super::sync::roster;
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

pub const OPS: [&str; 8] = ["planSpaceFarewell", "markSpaceDeleted", "allowSpaceAgain", "purgeReads", "purgePlan", "purgeChannelPlan", "leftoverReads", "leftoverPlan"];
/// The ops that keep the re-creation guard: their last round is an action.
pub const WRITERS: [&str; 2] = ["markSpaceDeleted", "allowSpaceAgain"];

/// Stores holding ONE object keyed by house id.
const MAPS_BY_SPACE_ID: [&str; 11] = [
    "aregoland_space_appearance", "aregoland_space_versions", "aregoland_space_wake_cursor", "aregoland_space_look_off",
    "aregoland_space_heartbeats", "aregoland_space_gone_action_mirror", "aregoland_space_anchor_claims", "aregoland_space_removal_proofs",
    // 7012
    "aregoland_space_heartbeat_listing", "aregoland_fsk_heartbeats", "aregoland_fsk_floor_seen",
];
/// Stores whose key APPENDS the house id; the whole entry goes.
const KEYS_WITH_SPACE_SUFFIX: [&str; 12] = [
    "aregoland_space_tiles_", "aregoland_room_tasks_", "aregoland_room_task_comments_", "aregoland_room_task_templates_",
    "aregoland_room_task_tombstones_", "aregoland_site_node_events_",
    // 5567: the house line addresses of its nodes (node-sender-keys.ts).
    "aregoland_house_lines_",
    // 7012: the own list, time block and "waits for" per house task, the
    // reports about the public page, the old calendar feed's marker, and a
    // started post.
    "aregoland_room_task_own_", "aregoland_page_reports_", "aregoland_calendar_feed_moved_",
    "aregoland_draft:space-post-title:", "aregoland_draft:space-post-text:",
];
/// Stores spread over many keys that do not name the house; entry by entry.
const PREFIXED_RECORD_LISTS: [&str; 1] = ["aregoland_room_tasks_pending_"];
/// Stores whose key starts with `<prefix>:<house>` and carries more after it.
const KEY_PREFIXES_WITH_SPACE: [&str; 2] = ["aregoland_space_delegation", "aregoland_space_folder_share"];
/// Stores holding a LIST of records with the house as a field.
const RECORD_LISTS_WITH_SPACE_FIELD: [&str; 37] = [
    "aregoland_space_index_files", "aregoland_space_index_folders", "aregoland_space_index_versions", "aregoland_space_index_tags",
    "aregoland_space_index_settings", "aregoland_space_index_delete_requests", "aregoland_space_index_downloads", "aregoland_space_index_deletions",
    "aregoland_space_room_rights", "aregoland_space_room_rights_revoked", "aregoland_space_download_keys", "aregoland_space_download_grants",
    "aregoland_space_download_entitlements", "aregoland_space_download_account_keys", "aregoland_space_cloud_folder_secrets", "aregoland_space_storage_holders",
    "aregoland_timetable_entries", "aregoland_absence_statuses", "aregoland_booking_templates", "aregoland_pending_join_requests",
    "aregoland_held_join_responses", "aregoland_house_site",
    // 7012: the children's care times and holidays, a continuation that waits
    // for the founder, and the wishes with all that belongs to them.
    "aregoland_child_schedule_configs", "aregoland_school_holidays", "aregoland_space_continue_pending",
    "aregoland_space_wishes", "aregoland_space_wish_points", "aregoland_space_wish_comments", "aregoland_space_wish_ballots",
    "aregoland_space_wish_verdicts", "aregoland_space_wish_hides", "aregoland_space_wish_rules", "aregoland_space_wish_reports",
    "aregoland_space_wish_decisions", "aregoland_space_wish_locks", "aregoland_space_wish_lock_notes", "aregoland_space_wish_nodes",
];
/// How many of the lists' and maps' last entries purges before 7012 did not
/// know: the sweep at start reads only these (`leftover`).
const LATE_LISTS: usize = 15;
const LATE_MAPS: usize = 3;
/// Stores holding ONE object whose entry keys start with `<house>:`.
const MAPS_WITH_SPACE_PREFIXED_ENTRY_KEYS: [&str; 1] = ["aregoland_succession_notices"];
/// The channel stores.
const CHANNEL_KEYS: [&str; 5] = [
    "aregoland_space_chats", "aregoland_space_chat_pending_decrypt", "aregoland_sender_keys", "aregoland_received_sender_keys",
    "aregoland_space_file_consent",
];
const OTHER_KEYS: [&str; 4] = ["aregoland_spaces_order", "aregoland_room_floating", "aregoland_booking_requests", "aregoland_space_report_seen"];

fn record_lists() -> impl Iterator<Item = &'static str> {
    RECORD_LISTS_WITH_SPACE_FIELD.iter().copied()
}

// ── the farewell's plan ────────────────────────────────────────────────────

/// `planSpaceFarewell(spaces, myDeviceId, nowMs)`.
fn farewell(r: &mut Run, spaces: Option<&Jv>, me: Option<&Jv>, now: Option<Jv>) -> S<Jv> {
    if !truthy(me) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let now = match now {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    let stamp = iso_of(now);
    let mut plans = Vec::new();
    for space in members::iterate(spaces.unwrap_or(&Jv::Null))? {
        if !truthy(opt(Some(&space), "id")?.as_ref()) {
            continue;
        }
        let list = members::or_empty(space.get("members"))?;
        let mut mine = None;
        for m in &list {
            if m.truthy() && members::has_device(m, me)? {
                mine = Some(m.clone());
                break;
            }
        }
        let Some(mine) = mine else { continue };
        let member = mine.get("deviceId").cloned();
        if same(space.get("founderId"), member.as_ref()) || mine.get("role").is_some_and(|x| x.is_str("founder")) {
            continue;
        }
        let mut recipients = Vec::new();
        for m in &list {
            let id = opt(Some(m), "deviceId")?;
            if let Some(id) = id.filter(|i| i.truthy()) {
                if !same(Some(&id), member.as_ref()) && !id.is_str("aregoland") {
                    recipients.push(id);
                }
            }
        }
        if recipients.is_empty() {
            continue;
        }
        let mut kept = Vec::new();
        for m in &list {
            if !same(opt(Some(m), "deviceId")?.as_ref(), member.as_ref()) {
                kept.push(m.clone());
            }
        }
        let removed = roster::add_removed(&mut *r.ask, r.at, space.get("removedMembers"), member.clone(), Some(stamp.clone()))?;
        let mut s = space.spread();
        s.set("members", Jv::Arr(kept));
        s.set("removedMembers", Jv::Arr(removed));
        let mut p = Jv::obj();
        p.set("spaceId", space.get("id").cloned().unwrap_or(Jv::Null));
        p.set("space", Jv::Obj(s));
        p.set("recipients", Jv::Arr(recipients));
        plans.push(Jv::Obj(p));
    }
    Ok(Jv::Arr(plans))
}

// ── the re-creation guard ──────────────────────────────────────────────────

/// `readJson(key, fallback)` on a raw text: the fallback for none, for
/// unreadable text and for `null`.
fn json_or(raw: Option<&str>, fallback: Jv) -> Jv {
    match raw.and_then(pjs::parse_stored) {
        None | Some(Jv::Null) => fallback,
        Some(v) => v,
    }
}

fn guard(r: &Run) -> Vec<Jv> {
    match json_or(pjs::read(r.cx, &keys::AREGOLAND_DELETED_SPACES).as_deref(), Jv::Arr(Vec::new())) {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    }
}

fn write_guard(r: &Run, list: Vec<Jv>) {
    if r.write && !r.ask.needs() {
        pjs::write(r.cx, &keys::AREGOLAND_DELETED_SPACES, &Jv::Arr(list).text());
    }
}

/// The guard for a cleared house (`purgeSpaceData`, step 1b).
fn mark_deleted(r: &Run, space: Option<&Jv>) {
    let Some(space) = space else { return };
    let list = guard(r);
    if list.iter().any(|x| x.strict_eq(space)) {
        return;
    }
    let mut next = list;
    next.push(space.clone());
    write_guard(r, next);
}

/// `allowSpaceAgain(spaceId)`.
fn allow_again(r: &Run, space: Option<&Jv>) {
    if !truthy(space) {
        return;
    }
    let raw = json_or(pjs::read(r.cx, &keys::AREGOLAND_DELETED_SPACES).as_deref(), Jv::Arr(Vec::new()));
    let Jv::Arr(list) = raw else { return };
    let space = space.unwrap();
    if !list.iter().any(|x| x.strict_eq(space)) {
        return;
    }
    write_guard(r, list.into_iter().filter(|x| !x.strict_eq(space)).collect());
}

// ── the purge's plan ───────────────────────────────────────────────────────

/// The raw texts as the web read them, with the plan's own writes laid over.
struct Pots {
    raws: JsObject<Jv>,
    actions: Vec<Jv>,
}

impl Pots {
    fn read(&self, key: &str, fallback: Jv) -> Jv {
        let raw = match self.raws.get(key) {
            Some(Jv::Str(s)) => Some(crate::jsv::jv::lossy(s)),
            _ => None,
        };
        json_or(raw.as_deref(), fallback)
    }

    fn write(&mut self, key: &str, value: &Jv) {
        let text = value.text();
        self.raws.set(key, Jv::Str(u16s(&text)));
        let mut a = Jv::obj();
        a.set("key", js::s(key));
        a.set("text", Jv::Str(u16s(&text)));
        self.actions.push(Jv::Obj(a));
    }

    fn drop(&mut self, key: &str) {
        self.raws.set(key, Jv::Null);
        let mut a = Jv::obj();
        a.set("key", js::s(key));
        a.set("drop", Jv::Bool(true));
        self.actions.push(Jv::Obj(a));
    }
}

/// `Object.keys(v)`: an object's own keys, an array's or a string's indices, nothing else.
fn keys_of(v: &Jv) -> Vec<String> {
    match v {
        Jv::Obj(o) => o.keys().map(str::to_string).collect(),
        Jv::Arr(a) => (0..a.len()).map(|i| i.to_string()).collect(),
        Jv::Str(s) => (0..s.len()).map(|i| i.to_string()).collect(),
        _ => Vec::new(),
    }
}

fn get_key(v: &Jv, k: &str) -> Option<Jv> {
    match v {
        Jv::Obj(o) => o.get(k).cloned(),
        Jv::Arr(a) => k.parse::<usize>().ok().and_then(|i| a.get(i).cloned()),
        _ => None,
    }
}

/// `delete v[k]`: off an object; on an array a hole, which JSON writes as `null`.
fn delete_key(v: &mut Jv, k: &str) {
    match v {
        Jv::Obj(o) => {
            o.remove(k);
        }
        Jv::Arr(a) => {
            if let Some(slot) = k.parse::<usize>().ok().and_then(|i| a.get_mut(i)) {
                *slot = Jv::Null;
            }
        }
        _ => {}
    }
}

/// `typeof v === "object" && !!v` and not an array.
fn is_plain(v: &Jv) -> bool {
    matches!(v, Jv::Obj(_))
}

/// `belongsToSpace(record, spaceId)`: `space_id` from the wire or `spaceId` from the app model.
fn belongs(rec: &Jv, space: &Jv) -> bool {
    if !rec.truthy() || !js::is_object(Some(rec)) {
        return false;
    }
    rec.get("space_id").is_some_and(|x| x.strict_eq(space)) || rec.get("spaceId").is_some_and(|x| x.strict_eq(space))
}

fn text_key(v: &Jv) -> String {
    match v {
        Jv::Str(s) => crate::jsv::jv::lossy(s),
        other => other.text(),
    }
}

/// `channelIdsOf(space)`: the house's channels and its rooms' channels, each once.
fn channel_ids(space: Option<&Jv>) -> S<Vec<Jv>> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |id: Option<Jv>| {
        if let Some(id) = id.filter(|i| i.truthy()) {
            if seen.insert(id.text()) {
                out.push(id);
            }
        }
    };
    for c in members::or_empty(opt(space, "channels")?.as_ref())? {
        add(opt(Some(&c), "id")?);
    }
    for r in members::or_empty(opt(space, "rooms")?.as_ref())? {
        for c in members::or_empty(opt(Some(&r), "channels")?.as_ref())? {
            add(opt(Some(&c), "id")?);
        }
    }
    Ok(out)
}

/// `roomIdsOf(space)`: the rooms, nested ones included.
fn room_ids(space: Option<&Jv>) -> S<Vec<Jv>> {
    fn walk(rooms: Option<&Jv>, out: &mut Vec<Jv>, seen: &mut HashSet<String>) -> S<()> {
        for r in members::or_empty(rooms)? {
            if let Some(id) = opt(Some(&r), "id")?.filter(|i| i.truthy()) {
                if seen.insert(id.text()) {
                    out.push(id);
                }
            }
            walk(opt(Some(&r), "rooms")?.as_ref(), out, seen)?;
        }
        Ok(())
    }
    let (mut out, mut seen) = (Vec::new(), HashSet::new());
    walk(opt(space, "rooms")?.as_ref(), &mut out, &mut seen)?;
    Ok(out)
}

/// `purgeChannelPots(channelIds)`: the histories (their media ids and
/// half-received transfers collected first), pending decrypts, own and
/// received sender keys, file consents.
fn channel_pots(p: &mut Pots, channels: &[Jv], media: &mut Vec<Jv>, transfers: &mut Vec<Jv>) {
    if channels.is_empty() {
        return;
    }
    let set: HashSet<String> = channels.iter().map(text_key).collect();
    let mut chats = p.read("aregoland_space_chats", Jv::Obj(Jv::obj()));
    if is_plain(&chats) {
        let mut touched = false;
        for key in keys_of(&chats) {
            if !set.contains(&key) {
                continue;
            }
            if let Some(Jv::Arr(msgs)) = get_key(&chats, &key) {
                for m in &msgs {
                    if let Some(id @ Jv::Str(s)) = m.get("mediaId") {
                        if !s.is_empty() && js::is_object(Some(m)) {
                            media.push(id.clone());
                        }
                    }
                    if let (Some(id @ Jv::Str(_)), Some(Jv::Str(h))) = (m.get("id"), m.get("fileHash")) {
                        if !h.is_empty() {
                            transfers.push(Jv::Arr(vec![js::s(&key), id.clone()]));
                        }
                    }
                }
            }
            delete_key(&mut chats, &key);
            touched = true;
        }
        if touched {
            p.write("aregoland_space_chats", &chats);
        }
    }
    for key in ["aregoland_space_chat_pending_decrypt", "aregoland_sender_keys"] {
        let mut map = p.read(key, Jv::Obj(Jv::obj()));
        let mut touched = false;
        for k in keys_of(&map) {
            if set.contains(&k) {
                delete_key(&mut map, &k);
                touched = true;
            }
        }
        if touched {
            p.write(key, &map);
        }
    }
    let mut received = p.read("aregoland_received_sender_keys", Jv::Obj(Jv::obj()));
    let mut touched = false;
    for sender in keys_of(&received) {
        let Some(mut per) = get_key(&received, &sender) else { continue };
        if !per.truthy() || !js::is_object(Some(&per)) {
            continue;
        }
        for c in keys_of(&per) {
            if set.contains(&c) {
                delete_key(&mut per, &c);
                touched = true;
            }
        }
        let empty = keys_of(&per).is_empty();
        match &mut received {
            Jv::Obj(o) => o.set(&sender, per),
            Jv::Arr(a) => {
                if let Some(slot) = sender.parse::<usize>().ok().and_then(|i| a.get_mut(i)) {
                    *slot = per;
                }
            }
            _ => {}
        }
        if empty {
            delete_key(&mut received, &sender);
        }
    }
    if touched {
        p.write("aregoland_received_sender_keys", &received);
    }
    let mut consent = p.read("aregoland_space_file_consent", Jv::Obj(Jv::obj()));
    let mut touched = false;
    for k in keys_of(&consent) {
        let hit = channels.iter().any(|c| {
            let c = text_key(c);
            k.starts_with(&format!("{c}|")) || k.starts_with(&format!("{c}:"))
        });
        if hit {
            delete_key(&mut consent, &k);
            touched = true;
        }
    }
    if touched {
        p.write("aregoland_space_file_consent", &consent);
    }
}

fn plan_answer(p: Pots, channels: Vec<Jv>, media: Vec<Jv>, transfers: Vec<Jv>) -> JsObject<Jv> {
    let mut o = Jv::obj();
    o.set("actions", Jv::Arr(p.actions));
    o.set("channelIds", Jv::Arr(channels));
    o.set("mediaIds", Jv::Arr(media));
    o.set("transfers", Jv::Arr(transfers));
    o
}

fn pots_of(raws: Option<&Jv>) -> Pots {
    let raws = match raws {
        Some(Jv::Obj(o)) => o.clone(),
        _ => JsObject::new(),
    };
    Pots { raws, actions: Vec::new() }
}

/// `purgeSpaceData`'s stores, after the house list and the guard: the order,
/// the channels, the rooms, the maps, the keys, the lists, the bookings, the
/// entry maps, the record lists, the report marks.
fn plan(space_id: Option<&Jv>, space: Option<&Jv>, raws: Option<&Jv>, listed: Option<&Jv>) -> S<Jv> {
    let mut p = pots_of(raws);
    let (mut channels, mut media, mut transfers) = (Vec::new(), Vec::new(), Vec::new());
    match plan_into(&mut p, &mut channels, &mut media, &mut transfers, space_id, space, listed) {
        Ok(()) => Ok(Jv::Obj(plan_answer(p, channels, media, transfers))),
        // Where the web threw halfway, what it wrote before stays written: the
        // writes so far, and the error for the web to raise after them.
        Err(Stop::Err(CoreError::Refused("people-type-error"))) => {
            let mut o = plan_answer(p, channels, media, transfers);
            o.set("throws", js::s("TypeError"));
            Ok(Jv::Obj(o))
        }
        Err(e) => Err(e),
    }
}

fn plan_into(p: &mut Pots, channels: &mut Vec<Jv>, media: &mut Vec<Jv>, transfers: &mut Vec<Jv>, space_id: Option<&Jv>, space: Option<&Jv>, listed: Option<&Jv>) -> S<()> {
    let Some(sid) = space_id.filter(|s| s.truthy()).cloned() else { return Ok(()) };
    let skey = text_key(&sid);
    let space = space.filter(|s| !matches!(s, Jv::Null));
    *channels = channel_ids(space)?;
    let rooms = room_ids(space)?;
    let order = p.read("aregoland_spaces_order", Jv::Arr(Vec::new()));
    if let Jv::Arr(list) = &order {
        if list.iter().any(|x| x.strict_eq(&sid)) {
            p.write("aregoland_spaces_order", &Jv::Arr(list.iter().filter(|x| !x.strict_eq(&sid)).cloned().collect()));
        }
    }
    // 6897: the house call's keys lie under `call:<house>`, a channel no house
    // lists — a cleared house left its call key behind for good.
    let mut keyed = channels.clone();
    keyed.push(js::s(&format!("call:{skey}")));
    channel_pots(p, &keyed, media, transfers);
    // The rooms: pending MLS welcomes, the floating rooms by house.
    for r in &rooms {
        p.drop(&format!("aregoland_mls_welcome_pending_{}", text_key(r)));
    }
    let mut floating = p.read("aregoland_room_floating", Jv::Obj(Jv::obj()));
    if pjs::has_in(&floating, &skey)? {
        delete_key(&mut floating, &skey);
        p.write("aregoland_room_floating", &floating);
    }
    for key in MAPS_BY_SPACE_ID {
        let mut map = p.read(key, Jv::Obj(Jv::obj()));
        if map.truthy() && js::is_object(Some(&map)) && pjs::has_in(&map, &skey)? {
            delete_key(&mut map, &skey);
            p.write(key, &map);
        }
    }
    for prefix in KEYS_WITH_SPACE_SUFFIX {
        p.drop(&format!("{prefix}{skey}"));
    }
    let listed_keys = |prefix: &str| -> Vec<String> {
        match listed.and_then(|l| l.get(prefix)) {
            Some(Jv::Arr(a)) => a.iter().filter_map(|k| k.as_str().map(crate::jsv::jv::lossy)).collect(),
            _ => Vec::new(),
        }
    };
    for prefix in PREFIXED_RECORD_LISTS {
        for key in listed_keys(prefix) {
            let Jv::Arr(list) = p.read(&key, Jv::Arr(Vec::new())) else { continue };
            let kept: Vec<Jv> = list.iter().filter(|r| !belongs(r, &sid)).cloned().collect();
            if kept.len() == list.len() {
                continue;
            }
            if kept.is_empty() {
                p.drop(&key);
            } else {
                p.write(&key, &Jv::Arr(kept));
            }
        }
    }
    for prefix in KEY_PREFIXES_WITH_SPACE {
        let start = format!("{prefix}:{skey}");
        for key in listed_keys(&start) {
            if key == start || key.starts_with(&format!("{start}:")) {
                p.drop(&key);
            }
        }
    }
    // Booking REQUESTS reach their house only through the template: first, while the templates stand.
    let templates = p.read("aregoland_booking_templates", Jv::Arr(Vec::new()));
    let own: HashSet<String> = match &templates {
        Jv::Arr(a) => a.iter().filter(|t| belongs(t, &sid)).filter_map(|t| t.get("id").and_then(|i| i.as_str().filter(|s| !s.is_empty()).map(crate::jsv::jv::lossy))).collect(),
        _ => HashSet::new(),
    };
    if !own.is_empty() {
        if let Jv::Arr(requests) = p.read("aregoland_booking_requests", Jv::Arr(Vec::new())) {
            if !requests.is_empty() {
                let kept: Vec<Jv> = requests
                    .iter()
                    .filter(|r| match r.get("templateId") {
                        Some(Jv::Str(t)) if js::is_object(Some(r)) => !own.contains(&crate::jsv::jv::lossy(t)),
                        _ => true,
                    })
                    .cloned()
                    .collect();
                if kept.len() != requests.len() {
                    p.write("aregoland_booking_requests", &Jv::Arr(kept));
                }
            }
        }
    }
    for key in MAPS_WITH_SPACE_PREFIXED_ENTRY_KEYS {
        let mut map = p.read(key, Jv::Obj(Jv::obj()));
        if !map.truthy() || !js::is_object(Some(&map)) {
            continue;
        }
        let start = format!("{skey}:");
        let mut touched = false;
        for k in keys_of(&map) {
            if k.starts_with(&start) {
                delete_key(&mut map, &k);
                touched = true;
            }
        }
        if touched {
            p.write(key, &map);
        }
    }
    for key in record_lists() {
        let Jv::Arr(list) = p.read(key, Jv::Arr(Vec::new())) else { continue };
        if list.is_empty() {
            continue;
        }
        let kept: Vec<Jv> = list.iter().filter(|r| !belongs(r, &sid)).cloned().collect();
        if kept.len() != list.len() {
            p.write(key, &Jv::Arr(kept));
        }
    }
    // The report marks are keyed by REPORT id: resolved through the house's reports.
    let mut reports = HashSet::new();
    for r in members::or_empty(opt(space, "reports")?.as_ref())? {
        if let Some(id) = opt(Some(&r), "id")?.filter(|i| i.truthy()) {
            reports.insert(text_key(&id));
        }
    }
    if !reports.is_empty() {
        let mut seen = p.read("aregoland_space_report_seen", Jv::Obj(Jv::obj()));
        let mut touched = false;
        for k in keys_of(&seen) {
            if reports.contains(&k) {
                delete_key(&mut seen, &k);
                touched = true;
            }
        }
        if touched {
            p.write("aregoland_space_report_seen", &seen);
        }
    }
    Ok(())
}

/// The keys a purge reads, and the prefixes whose keys it lists.
fn reads(space_id: Option<&Jv>) -> Jv {
    let skey = space_id.map(text_key).unwrap_or_default();
    let mut keys: Vec<Jv> = Vec::new();
    for k in OTHER_KEYS.iter().chain(CHANNEL_KEYS.iter()).chain(MAPS_BY_SPACE_ID.iter()).chain(MAPS_WITH_SPACE_PREFIXED_ENTRY_KEYS.iter()) {
        keys.push(js::s(k));
    }
    for k in record_lists() {
        keys.push(js::s(k));
    }
    let mut prefixes: Vec<Jv> = PREFIXED_RECORD_LISTS.iter().map(|p| js::s(p)).collect();
    for p in KEY_PREFIXES_WITH_SPACE {
        prefixes.push(js::s(&format!("{p}:{skey}")));
    }
    let mut o = Jv::obj();
    o.set("keys", Jv::Arr(keys));
    o.set("prefixes", Jv::Arr(prefixes));
    Jv::Obj(o)
}

// ── what older purges left ─────────────────────────────────────────────────

fn late_lists() -> &'static [&'static str] {
    &RECORD_LISTS_WITH_SPACE_FIELD[RECORD_LISTS_WITH_SPACE_FIELD.len() - LATE_LISTS..]
}

fn late_maps() -> &'static [&'static str] {
    &MAPS_BY_SPACE_ID[MAPS_BY_SPACE_ID.len() - LATE_MAPS..]
}

/// The stores the sweep at start reads, and the prefixes whose keys it lists.
fn leftover_reads() -> Jv {
    let mut o = Jv::obj();
    o.set("keys", Jv::Arr(late_maps().iter().chain(late_lists()).map(|k| js::s(k)).collect()));
    o.set("prefixes", Jv::Arr(KEYS_WITH_SPACE_SUFFIX.iter().map(|p| js::s(p)).collect()));
    Jv::Obj(o)
}

/// 7012: takes out what purges before 7012 left of a house. Only a house that
/// was cleared here (`cleared`, the re-creation guard) and is not listed
/// (`houses`) counts; one that is merely unknown keeps its records. The
/// answer names those houses too, for the stores in IndexedDB.
fn leftover(cleared: Option<&Jv>, houses: Option<&Jv>, raws: Option<&Jv>, listed: Option<&Jv>) -> S<Jv> {
    let listed_houses: HashSet<String> = members::or_empty(houses)?.iter().map(text_key).collect();
    let gone: Vec<Jv> = members::or_empty(cleared)?
        .into_iter()
        .filter(|id| matches!(id, Jv::Str(s) if !s.is_empty()) && !listed_houses.contains(&text_key(id)))
        .collect();
    let mut p = pots_of(raws);
    if !gone.is_empty() {
        let ids: HashSet<String> = gone.iter().map(text_key).collect();
        for prefix in KEYS_WITH_SPACE_SUFFIX {
            let Some(Jv::Arr(keys)) = listed.and_then(|l| l.get(prefix)) else { continue };
            for key in keys.iter().filter_map(|k| k.as_str().map(crate::jsv::jv::lossy)) {
                if key.strip_prefix(prefix).is_some_and(|id| ids.contains(id)) {
                    p.drop(&key);
                }
            }
        }
        for key in late_maps() {
            let mut map = p.read(key, Jv::Obj(Jv::obj()));
            let hits: Vec<String> = if is_plain(&map) { keys_of(&map).into_iter().filter(|k| ids.contains(k)).collect() } else { Vec::new() };
            if hits.is_empty() {
                continue;
            }
            for k in &hits {
                delete_key(&mut map, k);
            }
            p.write(key, &map);
        }
        let of_gone = |rec: &Jv| ["space_id", "spaceId"].iter().any(|f| js::is_object(Some(rec)) && matches!(rec.get(f), Some(v @ Jv::Str(_)) if ids.contains(&text_key(v))));
        for key in late_lists() {
            let Jv::Arr(list) = p.read(key, Jv::Arr(Vec::new())) else { continue };
            let kept: Vec<Jv> = list.iter().filter(|r| !of_gone(r)).cloned().collect();
            if kept.len() != list.len() {
                p.write(key, &Jv::Arr(kept));
            }
        }
    }
    let mut o = Jv::obj();
    o.set("actions", Jv::Arr(p.actions));
    o.set("spaceIds", Jv::Arr(gone));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "planSpaceFarewell" => {
            let (s, me, now) = (a("spaces")?, a("myDeviceId")?, a("nowMs")?);
            farewell(r, s.as_ref(), me.as_ref(), now)?
        }
        "markSpaceDeleted" => {
            mark_deleted(r, a("spaceId")?.as_ref());
            return Ok(None);
        }
        "allowSpaceAgain" => {
            allow_again(r, a("spaceId")?.as_ref());
            return Ok(None);
        }
        "purgeReads" => reads(a("spaceId")?.as_ref()),
        "purgePlan" => {
            let (s, sp, raws, listed) = (a("spaceId")?, a("space")?, a("raws")?, a("listed")?);
            plan(s.as_ref(), sp.as_ref(), raws.as_ref(), listed.as_ref())?
        }
        "leftoverReads" => leftover_reads(),
        "leftoverPlan" => {
            let (c, h, raws, listed) = (a("cleared")?, a("houses")?, a("raws")?, a("listed")?);
            leftover(c.as_ref(), h.as_ref(), raws.as_ref(), listed.as_ref())?
        }
        "purgeChannelPlan" => {
            let (c, raws) = (a("channelIds")?, a("raws")?);
            let channels = members::or_empty(c.as_ref())?;
            let mut p = pots_of(raws.as_ref());
            let (mut media, mut transfers) = (Vec::new(), Vec::new());
            channel_pots(&mut p, &channels, &mut media, &mut transfers);
            Jv::Obj(plan_answer(p, channels, media, transfers))
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
