//! A house's appointments, for the native apps (4478av; card 6 6.55
//! „Native"). The web's `SpaceEventManagerSection.tsx` (the tab), its
//! `house-event-post.ts` (a post as the one appointment window's appointment
//! and back) and the handlers of `SpacesScreen.tsx` (who may, what is stored).
//! An appointment is a post of the house with the badge `event`.
//!
//! * [`AppCore::house_events_page`] — the tab „Termine" as rows, and the
//!   tile's two numbers.
//! * [`AppCore::house_event_editing`] — what the window needs for one of them,
//!   or for a new one.
//! * [`AppCore::house_event_do`] — save and remove. The change is stored and
//!   counted as a version of this device; nothing leaves here. The app then
//!   names the version in the house's meta room
//!   ([`AppCore::house_version_say`]) and whoever lacks it asks for the house.
//! * [`AppCore::house_has_page`] — whether the house has a web page; without
//!   one neither the switch „Auf der Webseite zeigen" nor the sign stands.
//!
//! An appointment made here is for members only: `public` is never written,
//! `webPublic` by the window's switch alone; an older post keeps both.

use std::sync::Arc;

use serde_json::{json, Map, Value};

use crate::cards::house::lists;
use crate::cards::house::sync::members as mb;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, items, object, Host};
use crate::ffi_house_line::{host, part, text, HouseSide};
use crate::ffi_session::ServerSession;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

/// What an appointment keeps when it crosses between the post and the window under the same name.
const SAME: [&str; 7] = ["duration", "customDurationMinutes", "endDate", "rrule", "exdates", "reminders", "label"];

fn list(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

fn word(v: Option<&Jv>) -> Option<String> {
    match v.map(Jv::to_value) {
        Some(Value::String(s)) if !s.is_empty() => Some(s),
        _ => None,
    }
}

fn is(v: Option<&Jv>, want: &str) -> bool {
    v.is_some_and(|v| v.is_str(want))
}

/// `/^([01]\d|2[0-3]):[0-5]\d$/`.
fn clock(t: &str) -> bool {
    let b = t.as_bytes();
    b.len() == 5 && b[2] == b':' && [0, 1, 3, 4].iter().all(|i| b[*i].is_ascii_digit()) && b[3] <= b'5' && (b[0] <= b'1' || (b[0] == b'2' && b[1] <= b'3'))
}

/// Still to come: its last day is not over, or it repeats.
fn coming(post: &Jv, today: &str) -> bool {
    word(post.get("endDate")).or_else(|| word(post.get("eventDate"))).unwrap_or_default().as_str() >= today || word(post.get("rrule")).is_some()
}

/// Who I am in the house: my row, every id of mine, my roles.
struct Me {
    role: String,
    roles: Jv,
    ids: Vec<String>,
}

fn me_in(house: &Jv, me: &str) -> Result<Me, CoreFault> {
    let row = mb::find(house.get("members"), Some(&Jv::s(me)))?;
    let mut ids = vec![me.to_string()];
    if let Some(row) = &row {
        ids.extend(mb::device_ids(row)?.iter().filter_map(|d| word(d.as_ref())).filter(|d| d != me));
    }
    Ok(Me {
        role: row.as_ref().and_then(|r| word(r.get("role"))).unwrap_or_else(|| "guest".into()),
        roles: row.as_ref().map(mb::role_list).transpose()?.unwrap_or_else(|| Jv::Arr(Vec::new())),
        ids,
    })
}

/// `memberGrantsPerm`: founder and admin always, else any role of mine that carries the right.
fn grants(house: &Jv, me: &Me, right: &str) -> bool {
    let roles = list(Some(&me.roles));
    roles.iter().any(|r| r.is_str("founder") || r.is_str("admin"))
        || roles.iter().any(|r| list(house.get("customRoles")).iter().find(|c| c.get("name") == Some(r)).is_some_and(|c| c.get("permissions").and_then(|p| p.get(right)).is_some_and(Jv::truthy)))
}

/// `canManageSpaceEvent`.
fn manages(house: &Jv, me: &Me, device: &str, post: &Jv) -> Result<bool, CoreFault> {
    Ok(grants(house, me, "createEvents") || mb::same_person(house.get("members"), Some(&Jv::s(device)), post.get("authorId"))?)
}

/// The appointments of `house` I may see.
fn events<'a>(house: &'a Jv, me: &Me) -> Result<Vec<&'a Jv>, CoreFault> {
    let guest = mb::guest_roles();
    let roles = if list(Some(&me.roles)).is_empty() { &guest } else { &me.roles };
    let mut out = Vec::new();
    for p in list(house.get("posts")).iter().filter(|p| is(p.get("badge"), "event") && word(p.get("eventDate")).is_some()) {
        if mb::can_see_content(Some(roles), p)? {
            out.push(p);
        }
    }
    Ok(out)
}

/// `houseEventToCalendarEvent`: a post of before says no duration — a start
/// time is one hour, none is the whole day.
fn to_window(post: &Jv, me: &Me) -> Jv {
    let time = word(post.get("eventTime")).filter(|t| clock(t));
    let mut ev = JsObject::new();
    ev.set("id", post.get("id").cloned().unwrap_or(Jv::Null));
    ev.set("title", post.get("title").cloned().unwrap_or_else(|| Jv::s("")));
    ev.set("date", post.get("eventDate").cloned().unwrap_or(Jv::Null));
    ev.set("startTime", Jv::s(time.as_deref().unwrap_or("09:00")));
    ev.set("duration", Jv::s(if time.is_some() { "1h" } else { "allday" }));
    ev.set("reminder", Jv::s("none"));
    ev.set("color", Jv::s("purple"));
    for k in SAME.iter().chain(["color"].iter()) {
        if let Some(v) = post.get(k).filter(|v| v.truthy()) {
            ev.set(*k, v.clone());
        }
    }
    for (to, from) in [("note", "text"), ("address", "eventLocation")] {
        if let Some(v) = post.get(from).filter(|v| v.truthy()) {
            ev.set(to, v.clone());
        }
    }
    let people: Vec<String> = list(post.get("people")).iter().filter_map(|p| word(Some(p))).collect();
    let asked = people.iter().filter(|p| !me.ids.contains(p)).map(|p| {
        let mut one = JsObject::new();
        one.set("deviceId", Jv::s(p));
        one.set("status", Jv::s("accepted"));
        Jv::Obj(one)
    });
    ev.set("invitees", Jv::Arr(asked.collect()));
    // Without people (a post of before) everybody was meant, me too.
    if !people.is_empty() && !people.iter().any(|p| me.ids.contains(p)) {
        ev.set("organizerAttending", Jv::Bool(false));
    }
    Jv::Obj(ev)
}

/// `calendarEventToHouseInput` and `houseEventFields`: what the window says, as
/// the post's fields; `None` = taken away. `on_web`: none = the house has no page, the flag stays.
fn to_post(ev: &Jv, me: &str, untitled: &str, visible: bool, on_web: Option<bool>) -> Vec<(&'static str, Option<Jv>)> {
    let trimmed = |k: &str| word(ev.get(k)).map(|t| t.trim().to_string()).unwrap_or_default();
    let all_day = is(ev.get("duration"), "allday");
    let title = trimmed("title");
    let mut people: Vec<String> = Vec::new();
    let mine = (ev.get("organizerAttending") != Some(&Jv::Bool(false))).then(|| me.to_string());
    for id in mine.into_iter().chain(list(ev.get("invitees")).iter().filter_map(|i| word(i.get("deviceId")))) {
        if !people.contains(&id) {
            people.push(id);
        }
    }
    let filled = |k: &str| ev.get(k).filter(|v| v.truthy() && !matches!(v, Jv::Arr(a) if a.is_empty())).cloned();
    let mut out = vec![
        ("title", Some(Jv::s(if title.is_empty() { untitled } else { &title }))),
        ("text", Some(Jv::s(&trimmed("note")))),
        ("eventDate", ev.get("date").cloned()),
        ("eventTime", Some(Jv::s(&if all_day { String::new() } else { word(ev.get("startTime")).unwrap_or_default() }))),
        ("eventLocation", Some(trimmed("address")).filter(|t| !t.is_empty()).map(|t| Jv::s(&t))),
    ];
    for k in SAME {
        let kept = k != "customDurationMinutes" || is(ev.get("duration"), "custom");
        out.push((k, filled(k).filter(|_| kept)));
    }
    out.push(("color", ev.get("color").cloned()));
    out.push(("people", Some(Jv::Arr(people.iter().map(|p| Jv::s(p)).collect()))));
    out.push(("visibleToAll", Some(Jv::Bool(visible))));
    if let Some(on) = on_web {
        out.push(("webPublic", on.then_some(Jv::Bool(true))));
    }
    out
}

impl Host<'_> {
    fn on_web(&mut self, post: &Jv) -> Result<bool, CoreFault> {
        let mut flags = JsObject::new();
        for k in ["public", "webPublic"] {
            if let Some(v) = post.get(k) {
                flags.set(k, v.clone());
            }
        }
        Ok(self.go("sync", "isEventOnWeb", &[("post", json!(Jv::Obj(flags).text()))], false)? == json!(true))
    }

    fn events_page(&mut self, space: &str, me: &str, today: &str) -> Result<Value, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(Value::Null) };
        let who = me_in(&house, me)?;
        let mut all = events(&house, &who)?;
        let count = |f: &dyn Fn(&Jv) -> bool| all.iter().filter(|p| f(p)).count();
        // The tile counts by the first day alone.
        let (upcoming, tile) = (count(&|p| coming(p, today)), count(&|p| word(p.get("eventDate")).is_some_and(|d| d.as_str() >= today)));
        all.sort_by_cached_key(|p| format!("{}T{}", word(p.get("eventDate")).unwrap_or_default(), word(p.get("eventTime")).unwrap_or_else(|| "00:00".into())));
        let mut rows = Vec::with_capacity(all.len());
        for p in &all {
            let day = word(p.get("eventDate")).unwrap_or_default();
            rows.push(json!({
                "id": word(p.get("id")).unwrap_or_default(),
                "title": word(p.get("title")).unwrap_or_default(),
                "text": word(p.get("text")).unwrap_or_default(),
                "date": day,
                "end": word(p.get("endDate")).filter(|e| *e > day),
                "time": word(p.get("eventTime")),
                "place": word(p.get("eventLocation")),
                "coming": coming(p, today),
                "manage": manages(&house, &who, me, p)?,
                "web": self.on_web(p)?,
            }));
        }
        Ok(json!({ "upcoming": upcoming, "tile": tile, "total": rows.len(), "create": grants(&house, &who, "createEvents"), "events": rows }))
    }

    fn event_editing(&mut self, space: &str, me: &str, event: Option<&str>) -> Result<Jv, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(Jv::Null) };
        let who = me_in(&house, me)?;
        // A house appointment is for members only: who is a guest alone is no row.
        let mut people = Vec::new();
        for m in list(house.get("members")) {
            let member = list(Some(&mb::role_list(m)?)).iter().any(|r| !r.is_str("guest"));
            if let Some(id) = word(m.get("deviceId")).filter(|id| member && !who.ids.contains(id)) {
                people.push(Jv::s(&id));
            }
        }
        let mut out = JsObject::new();
        out.set("name", Jv::s(&word(house.get("name")).unwrap_or_default()));
        out.set("people", Jv::Arr(people));
        if let Some(id) = event {
            let found = events(&house, &who)?.into_iter().find(|p| is(p.get("id"), id));
            let Some(post) = found else { return Ok(Jv::Null) };
            if !manages(&house, &who, me, post)? {
                return Ok(Jv::Null);
            }
            out.set("event", to_window(post, &who));
            out.set("visible", Jv::Bool(post.get("visibleToAll") != Some(&Jv::Bool(false))));
            out.set("web", Jv::Bool(post.get("webPublic") == Some(&Jv::Bool(true))));
        }
        Ok(Jv::Obj(out))
    }

    fn event_do(&mut self, space: &str, me: &str, press: &Map<String, Value>) -> Result<Value, CoreFault> {
        let refused = |why: &str| Ok(json!({ "done": false, "why": why }));
        if self.dead(&text(&json!(space)))? {
            return refused("dead");
        }
        // Read at the time of writing: a state may have arrived since the page was read.
        let mut all = items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?);
        let at = Jv::s(space);
        let Some(i) = all.iter().position(|h| h.get("id") == Some(&at)) else { return refused("gone") };
        let house = all[i].clone();
        let who = me_in(&house, me)?;
        let mut posts = list(house.get("posts")).to_vec();
        let given = press.get("event").and_then(Value::as_str);
        let place = given.and_then(|id| posts.iter().position(|p| is(p.get("id"), id) && is(p.get("badge"), "event")));
        if given.is_some() && place.is_none() {
            return refused("gone");
        }
        let may = match place {
            Some(p) => manages(&house, &who, me, &posts[p])?,
            None => grants(&house, &who, "createEvents"),
        };
        if !may {
            return refused("right");
        }
        let mut fresh = None;
        let mut deleted = None;
        let id = match press.get("do").and_then(Value::as_str).unwrap_or_default() {
            "save" => {
                let said = press.get("window").and_then(Value::as_str).and_then(Jv::parse).ok_or_else(|| bad("an appointment without its fields"))?;
                if word(said.get("date")).is_none() {
                    return refused("date");
                }
                let untitled = press.get("untitled").and_then(Value::as_str).unwrap_or_default();
                let fields = to_post(&said, me, untitled, press.get("visible") != Some(&json!(false)), press.get("web").and_then(Value::as_bool));
                let mut post = match place.map(|p| posts[p].clone()) {
                    Some(Jv::Obj(o)) => o,
                    Some(_) => return refused("gone"),
                    None => {
                        let rand = crate::formats::device_sync::random_uuid().map_err(|e| bad(e.to_string()))?.replace('-', "");
                        let id = self.ask(Card::House, "ids", json!({ "q": "itemId", "kind": "post", "rand": rand }))?;
                        let mut o = JsObject::new();
                        o.set("id", Jv::from_value(&id));
                        o.set("authorId", Jv::s(me));
                        o.set("authorName", Jv::from_value(&self.side("ownName", json!([text(&json!(me))]))?));
                        o.set("authorRole", Jv::s(&who.role));
                        o
                    }
                };
                for (k, v) in fields {
                    match v {
                        Some(v) => post.set(k, v),
                        None => {
                            post.remove(k);
                        }
                    }
                }
                if place.is_none() {
                    for (k, v) in [
                        ("badge", Jv::s("event")), ("pinned", Jv::Bool(false)), ("upvotes", Jv::Arr(Vec::new())), ("comments", Jv::Arr(Vec::new())),
                        ("createdAt", Jv::s(&crate::transport::api::iso_from_ms(self.now()))), ("rsvp", Jv::Obj(JsObject::new())),
                    ] {
                        post.set(k, v);
                    }
                }
                let post = Jv::Obj(post);
                let id = part(post.get("id"));
                match place {
                    Some(p) => posts[p] = post,
                    None => {
                        posts.insert(0, post.clone());
                        fresh = Some(post);
                    }
                }
                id
            }
            "remove" => {
                let Some(p) = place else { return refused("gone") };
                let gone = posts.remove(p);
                let id = gone.get("id").cloned().unwrap_or(Jv::Null);
                // The note travels with the house: posts merge as a union (4713e).
                deleted = lists::note_deleted(house.get("listDeletedIds"), std::slice::from_ref(&id));
                part(Some(&id))
            }
            other => return Err(bad(format!("no press {other:?} on a house's appointment"))),
        };
        let Jv::Obj(h) = &mut all[i] else { return refused("gone") };
        h.set("posts", Jv::Arr(posts));
        if let Some(d) = deleted {
            h.set("listDeletedIds", d);
        }
        let house = all[i].clone();
        if self.tell(Card::House, "store", json!({ "op": "save", "spaces": Jv::Arr(all).text() }))? != json!(true) {
            return refused("store");
        }
        self.tell(Card::App, "gossip", json!({ "op": "versionIncrement", "a": json!({ "s": space, "by": me, "role": who.role }).to_string() }))?;
        // 873i: who may see a new one hears of it with the app closed, too.
        let mut wake = Value::Array(Vec::new());
        if let Some(post) = fresh {
            let mut to = Vec::new();
            for m in list(house.get("members")) {
                let role = m.get("roles").filter(|r| r.truthy()).or_else(|| m.get("role"));
                if let Some(id) = m.get("deviceId").filter(|id| id.truthy()) {
                    if mb::can_see_content(role, &post)? {
                        to.push(id.to_value());
                    }
                }
            }
            let targets = json!({ "important": to });
            wake = self.go("line", "wakeSpaceMembers", &[("space", json!(house.text())), ("selfDeviceId", text(&json!(me))), ("targets", text(&targets))], true)?;
        }
        Ok(json!({ "done": true, "id": id.as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()), "wake": wake }))
    }

    fn has_page(&mut self, space: &str, session: &ServerSession) -> Result<bool, CoreFault> {
        let Some(nodes) = self.node_list(space, false, session)? else { return Ok(false) };
        Ok(self.roles("pageNodeState", &[("nodes", json!(nodes))])?["kind"] == json!("domain"))
    }
}

#[uniffi::export]
impl AppCore {
    /// The tab „Termine" of a house: `{upcoming, tile, total, create, events:
    /// [{id, title, text, date, end, time, place, coming, manage, web}]}` in
    /// the order of their start, null without the house. `end` stands only
    /// behind `date`; `web` = the post is on the web where the house has a page
    /// ([`Self::house_has_page`]); `tile` = what the overview counts as coming.
    /// `today` is the device's day (`YYYY-MM-DD`).
    pub fn house_events_page(&self, space_id: String, me: String, today: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).events_page(&space_id, &me, &today)?.to_string())
    }

    /// What the appointment window needs for a house: `{name, people, event?,
    /// visible?, web?}` — the members' ids without me, and with `event` named
    /// the appointment as the window's. Null without the house, without the
    /// appointment, or when it is not mine to change.
    pub fn house_event_editing(&self, space_id: String, me: String, event: Option<String>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).event_editing(&space_id, &me, event.as_deref())?.text())
    }

    /// One press: `{do: "save", event?, window, visible, web?, untitled}` —
    /// `window` the appointment as JSON text, `event` the one it changes (none =
    /// a new one), `web` only where the window had the switch — or `{do:
    /// "remove", event}`. The answer: `{done, why?, id?, wake?}`; `why` =
    /// `dead`, `gone`, `right`, `date` or `store`; `wake` = the devices a new
    /// one wakes.
    pub fn house_event_do(&self, space_id: String, press: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let press = object(&press, "the press")?;
        Ok(host(self, None, side.as_ref()).event_do(&space_id, &me, &press)?.to_string())
    }

    /// Whether the house has a web page (a house-wide node with its own
    /// address). It may ask the server for the node list; unread counts as none.
    pub fn house_has_page(&self, space_id: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        host(self, None, side.as_ref()).has_page(&space_id, &session)
    }
}
