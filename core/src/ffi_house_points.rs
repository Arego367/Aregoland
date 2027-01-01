//! Points between the members of a house, for the native apps (card 6 6.142
//! „Native", Vision#124). The web's `shared-points.ts` (how a record leaves,
//! how one comes in, what happens when the manager changes), `house-points.ts`
//! (who takes part, the finished tasks, asking) and `node-house-points.ts`
//! (what the house's node keeps); no rule is decided here, each is card 11's
//! part `points` or card 6's by its name.
//!
//! * [`AppCore::house_points_page`] — what the tile and the page show;
//!   [`AppCore::house_points_person`] the manager's page of one member.
//! * [`AppCore::house_points_do`] — one press.
//! * [`AppCore::house_points_finished`] — I finished an occurrence of a series.
//! * [`AppCore::house_points_taken`] — a member's packet (`house_points`).
//! * [`AppCore::house_points_from_node`] — the node's word: how far it is, or
//!   the records this device asked for.
//! * [`AppCore::house_points_look`] — after a change of the houses, their tasks
//!   or the points: my points follow my finished tasks, a manager who left is
//!   followed, who may know the points is asked once.
//!
//! What a call leaves behind is its answer's `out`: `sends` `{packet, to,
//! silent}` to devices over their 1:1 lines, `nodes` the messages for the
//! house's nodes, `changed` and `removed` for my own devices, `forget` the
//! systems nothing of which may still go out. Packets that came before what
//! they need wait in memory only: their receipt was withheld, each comes again.
//!
//! The platform answers `localDay` (the local day of a stamp, `YYYY-MM-DD`)
//! and `accountProven` (whether two ids are one person) beside [`HouseSide`]'s
//! own questions.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Map, Value};

use crate::doors::LocalKey;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, object, Host};
use crate::ffi_house_line::{host, part, text, Carried, HouseSide};
use crate::ffi_house_node::HouseNodeLines;
use crate::ffi_peer::PeerOlm;
use crate::ffi_session::ServerSession;
use crate::jsv::jv::Jv;
use crate::transport::sync::json::iso;
use crate::viewmodel::Card;

/// The entries of one bundle, and of one message to a node (`BUNDLE_MAX`, `PER_MESSAGE`).
const PER_PACKET: usize = 100;
/// `EARLY_MAX`, `UNTOLD_MAX`: what waits in memory for one house.
const EARLY_MAX: usize = 1_000;
const UNTOLD_MAX: usize = 200;
const MAX_ROUNDS: usize = 64;

/// `ASKED_KEY`, `NODE_KEY`: this device's own bookkeeping.
const ASKED: &str = "aregoland_house_points_asked";
const NODE: &str = "aregoland_house_points_node";

#[derive(Default)]
struct Waits {
    /// Packets that came before what they need, with their sender.
    early: HashMap<String, Vec<(Value, String)>>,
    /// Told of an occurrence whose series has not come yet.
    untold: HashMap<String, Vec<(Value, String)>>,
}

static WAITS: Mutex<Option<Waits>> = Mutex::new(None);

fn waits<T>(f: impl FnOnce(&mut Waits) -> T) -> T {
    let mut held: MutexGuard<'_, Option<Waits>> = WAITS.lock().unwrap_or_else(|p| p.into_inner());
    f(held.get_or_insert_with(Waits::default))
}

/// Who takes part in a house's points, and who I am there.
struct Place {
    id: String,
    /// What waits in memory for this device in this house.
    key: String,
    scope: String,
    /// The member I am; none: a guest, or no member.
    me: Option<String>,
    /// Who takes part, in the order of the member list.
    members: Vec<String>,
    /// Everybody in the roster, guests too.
    everyone: HashSet<String>,
    /// Every device of the roster with its member, in their order.
    devices: Vec<(String, String)>,
    /// Who may switch the house's areas, and so set points up.
    togglers: HashSet<String>,
    founder: Option<String>,
    dead: bool,
}

impl Place {
    fn member_of(&self, device: &str) -> Option<&str> {
        self.devices.iter().find(|(d, _)| d == device).map(|(_, m)| m.as_str())
    }

    /// Who follows this manager, once they are no member any more.
    fn heir_of(&self, manager: &str) -> Option<String> {
        let founder = self.founder.as_deref().filter(|_| !self.everyone.contains(manager))?;
        Some(self.member_of(founder).unwrap_or(founder).to_string())
    }
}

/// What a call leaves to be carried.
#[derive(Default)]
struct Out {
    sends: Vec<Value>,
    nodes: Vec<Value>,
    changed: Vec<Value>,
    removed: Vec<Value>,
    forget: Vec<Value>,
}

impl Out {
    fn value(self) -> Value {
        json!({ "sends": self.sends, "nodes": self.nodes, "changed": self.changed, "removed": self.removed, "forget": self.forget })
    }
}

fn no(why: &str) -> Value {
    json!({ "ok": false, "why": why })
}

fn ok(v: &Value) -> bool {
    v["ok"] == json!(true)
}

fn arr(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn word(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

/// `idOf`: a system goes by its scope.
fn id_of(kind: &str, item: &Value) -> String {
    word(&item[if kind == "system" { "scope" } else { "id" }]).to_string()
}

/// Is this record news for `to`?
fn wakes(kind: &str, item: &Value, to: &str) -> bool {
    kind == "redemption" || (kind == "entry" && matches!(word(&item["kind"]), "given" | "taken") && item["member"] == json!(to))
}

impl Host<'_> {
    /// One question or action of card 11's `points`, asked again with what it needs.
    fn points(&mut self, mut body: Value, act: bool) -> Result<Value, CoreFault> {
        let mut answers = Map::new();
        for _ in 0..MAX_ROUNDS {
            if !answers.is_empty() {
                body["answers"] = Value::Object(answers.clone());
            }
            let said = if act { self.tell(Card::Circle, "points", body.clone())? } else { self.ask(Card::Circle, "points", body.clone())? };
            let Some(need) = said.get("need").and_then(Value::as_array) else { return Ok(said) };
            for n in need {
                let at = |i: usize| n["args"][i].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).unwrap_or(Value::Null);
                let v = match word(&n["fn"]) {
                    "freshId" => {
                        let drawn = crate::crypto::random::<12>().map_err(|e| bad(e.to_string()))?;
                        json!(drawn.iter().fold(word(&at(0)).to_string(), |s, b| s + &format!("{b:02x}")))
                    }
                    "accountProven" => json!(self.side("accountProven", n["args"].clone())? == json!(true)),
                    other => return Err(bad(format!("the points ask for {other}"))),
                };
                answers.insert(word(&n["key"]).to_string(), v);
            }
        }
        Err(bad("the points keep asking"))
    }

    /// One action, its changes noted for my own devices.
    fn points_act(&mut self, body: Value, out: &mut Out) -> Result<Value, CoreFault> {
        let done = self.points(body, true)?;
        // A record that came back here is new again: after `here`.
        let later = |i: &Value, k: &str| word(&i[k]).max(word(&i["here"])).to_string();
        for i in arr(&done["items"]) {
            let (kind, item) = (word(&i["kind"]), &i["item"]);
            let stamp = if kind == "redemption" && item["decidedAt"].is_null() { "askedAt" } else if kind == "redemption" { "decidedAt" } else { "updatedAt" };
            out.changed.push(json!({ "pot": format!("points_{kind}"), "id": id_of(kind, item), "stamp": later(item, stamp) }));
        }
        for g in arr(&done["gone"]) {
            out.removed.push(json!({ "pot": format!("points_{}", word(&g["kind"])), "id": g["id"] }));
        }
        Ok(done)
    }

    fn points_system(&mut self, scope: &str) -> Result<Option<Value>, CoreFault> {
        Ok(Some(self.points(json!({ "q": "system", "scope": scope }), false)?).filter(|s| !s.is_null()))
    }

    fn points_place(&mut self, space: &str, me: &str) -> Result<Option<Place>, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(None) };
        let name = |v: Option<&Jv>| v.map(Jv::to_value).and_then(|v| v.as_str().filter(|s| !s.is_empty()).map(String::from));
        let rows: Vec<Jv> = match house.get("members") {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let mut p = Place {
            id: space.into(),
            key: format!("{me}|{space}"),
            scope: format!("house:{space}"),
            me: None,
            members: Vec::new(),
            everyone: HashSet::new(),
            devices: Vec::new(),
            togglers: HashSet::new(),
            founder: name(house.get("founderId")),
            dead: self.dead(&text(&json!(space)))?,
        };
        for row in &rows {
            let Some(id) = name(row.get("deviceId")) else { continue };
            let member = part(Some(row));
            for d in arr(&self.go("sync", "memberDeviceIds", &[("member", member.clone())], false)?) {
                if let Some(d) = d.as_str().filter(|d| p.member_of(d).is_none()) {
                    p.devices.push((d.into(), id.clone()));
                }
            }
            let role = self.go("sync", "memberRoleList", &[("member", member.clone())], false)?;
            if self.go("sync", "canSeeContent", &[("role", text(&role)), ("content", json!("{}"))], false)? == json!(true) {
                p.members.push(id.clone());
            }
            if self.go("sync", "canToggleFeature", &[("space", part(Some(&house))), ("member", member)], false)? == json!(true) {
                p.togglers.insert(id.clone());
            }
            p.everyone.insert(id);
        }
        let mine = p.member_of(me).unwrap_or(me).to_string();
        p.me = Some(mine).filter(|m| p.members.contains(m));
        Ok(Some(p))
    }

    /// `side("localDay")`: empty for a stamp that is none.
    fn local_day(&mut self, stamp: &Value) -> Result<String, CoreFault> {
        Ok(match stamp {
            Value::String(_) => word(&self.side("localDay", json!([text(stamp)]))?).to_string(),
            _ => String::new(),
        })
    }

    fn points_today(&mut self) -> Result<String, CoreFault> {
        let now = iso(self.now());
        self.local_day(&json!(now))
    }

    // ── a record leaves ────────────────────────────────────────────────────

    fn points_send(&mut self, p: &Place, packet: Value, to: &[String], silent: bool, out: &mut Out) {
        let to: Vec<&str> = p.devices.iter().filter(|(_, m)| Some(m) != p.me.as_ref() && to.contains(m)).map(|(d, _)| d.as_str()).collect();
        if to.is_empty() {
            return;
        }
        let mut packet = packet;
        packet["spaceId"] = json!(p.id);
        out.sends.push(json!({ "packet": packet, "to": to, "silent": silent }));
    }

    /// `put`: a system, then the entries in parts.
    fn node_puts(space: &str, system: Option<Value>, entries: &[Value]) -> Vec<Value> {
        let put = |k: &str, v: Value| json!({ "kind": "house_points", "spaceId": space, "op": "put", k: v });
        system.map(|s| put("system", s)).into_iter().chain(entries.chunks(PER_PACKET).map(|c| put("entries", json!(c)))).collect()
    }

    /// `announce`: each record to the other members in the form each may have it, and to the house's nodes in the
    /// one everybody may read — never a redemption.
    fn points_announce(&mut self, p: &Place, items: &[Value], out: &mut Out) -> Result<(), CoreFault> {
        let Some(me) = p.me.as_deref().filter(|_| !items.is_empty()) else { return Ok(()) };
        let others: Vec<&String> = p.members.iter().filter(|m| *m != me).collect();
        let (mut system, mut entries) = (None, Vec::new());
        for i in items {
            let (kind, item) = (word(&i["kind"]), &i["item"]);
            let key = id_of(kind, item);
            // The last reader is nobody: the node's form.
            let to: Vec<&str> = others.iter().map(|o| o.as_str()).chain([""]).collect();
            let mut forms = arr(&self.points(json!({ "q": "outgoing", "kind": kind, "id": key, "to": to }), false)?).to_vec();
            match (kind, forms.pop().filter(|f| !f.is_null())) {
                ("system", Some(f)) => system = Some(f),
                ("entry", Some(f)) => entries.push(json!({ "item": f, "relay": false })),
                _ => {}
            }
            let mut sent: Vec<(Value, bool, Vec<String>)> = Vec::new();
            for (form, other) in forms.into_iter().zip(&others).filter(|(f, _)| !f.is_null()) {
                let silent = !wakes(kind, item, other);
                match sent.iter_mut().find(|(f, s, _)| *s == silent && *f == form) {
                    Some((_, _, to)) => to.push(other.to_string()),
                    None => sent.push((form, silent, vec![other.to_string()])),
                }
            }
            for (form, silent, to) in sent {
                self.points_send(p, json!({ "kind": kind, "id": key, "item": form }), &to, silent, out);
            }
        }
        out.nodes.extend(Self::node_puts(&p.id, system, &entries));
        Ok(())
    }

    /// `act`: do something in these points and tell the members. `body` without its scope and me.
    fn points_run(&mut self, p: &Place, mut body: Value, out: &mut Out) -> Result<Value, CoreFault> {
        let Some(me) = p.me.as_ref().filter(|_| !p.dead) else { return Ok(no("none")) };
        body["scope"] = json!(p.scope);
        body["me"] = json!(me);
        let done = self.points_act(body, out)?;
        if ok(&done) {
            self.points_announce(p, arr(&done["items"]), out)?;
        }
        Ok(done)
    }

    /// `answer`: a member asks for what is here.
    fn points_answer(&mut self, p: &Place, asker: &str, out: &mut Out) -> Result<(), CoreFault> {
        let Some(me) = p.me.clone() else { return Ok(()) };
        if self.points_system(&p.scope)?.is_none() {
            return Ok(());
        }
        let owed = self.points(json!({ "q": "owed", "scope": p.scope, "me": me, "asker": asker, "members": p.members }), false)?;
        let to = [asker.to_string()];
        let mut entries = Vec::new();
        for o in arr(&owed) {
            if o["kind"] == json!("system") {
                let mut packet = json!({ "kind": "system", "id": o["item"]["scope"], "item": o["item"] });
                if o["relay"] == json!(true) {
                    packet["relay"] = json!(true);
                }
                self.points_send(p, packet, &to, true, out);
            } else {
                entries.push(json!({ "item": o["item"], "relay": o["relay"] }));
            }
        }
        let stamp = format!("{}:{:x}", p.id, self.now());
        for (n, part) in entries.chunks(PER_PACKET).enumerate() {
            self.points_send(p, json!({ "kind": "bundle", "id": format!("{stamp}-{n}"), "item": part }), &to, true, out);
        }
        Ok(())
    }

    // ── one comes in ───────────────────────────────────────────────────────

    fn points_hold(p: &Place, packet: &Value, sender: &str) {
        waits(|w| {
            let held = w.early.entry(p.key.clone()).or_default();
            held.retain(|(h, s)| h["kind"] != packet["kind"] || h["id"] != packet["id"] || s != sender);
            if held.len() < EARLY_MAX {
                held.push((packet.clone(), sender.into()));
            }
        });
    }

    /// What came too soon, once more.
    fn points_early(&mut self, p: &Place, out: &mut Out) -> Result<(), CoreFault> {
        for (packet, sender) in waits(|w| w.early.remove(&p.key)).unwrap_or_default() {
            self.points_receive(p, &packet, &sender, out)?;
        }
        Ok(())
    }

    fn points_bundle(&mut self, p: &Place, packet: &Value, sender: &str, out: &mut Out) -> Result<Value, CoreFault> {
        let items: Vec<Value> = arr(&packet["item"])
            .iter()
            .take(PER_PACKET)
            .filter(|b| b["item"]["scope"] == json!(p.scope))
            .map(|b| json!({ "item": b["item"], "relay": b["relay"] == json!(true) }))
            .collect();
        if items.is_empty() {
            return Ok(no("shape"));
        }
        let today = self.points_today()?;
        let done = self.points_act(json!({ "op": "receiveMany", "items": items, "sender": sender, "today": today }), out)?;
        let refused = arr(&done["refused"]);
        if !ok(&done) || refused.is_empty() {
            return Ok(done);
        }
        // The rest waits: its system or a change of manager is still on its way.
        let mut rest = packet.clone();
        rest["item"] = refused.iter().filter_map(|r| items.get(r["at"].as_u64()? as usize).cloned()).collect();
        Self::points_hold(p, &rest, sender);
        Ok(no(word(&refused[0]["why"])))
    }

    /// `receive`: one packet of a proven member.
    fn points_receive(&mut self, p: &Place, packet: &Value, sender: &str, out: &mut Out) -> Result<Value, CoreFault> {
        let Some(me) = p.me.clone() else { return Ok(no("early")) };
        let kind = word(&packet["kind"]).to_string();
        if kind == "bundle" {
            return self.points_bundle(p, packet, sender, out);
        }
        if packet["item"]["scope"] != json!(p.scope) {
            return Ok(no("shape"));
        }
        let before = self.points_system(&p.scope)?;
        let mut body = json!({
            "op": "receive", "kind": kind, "item": packet["item"], "sender": sender, "me": me,
            "relay": packet["relay"] == json!(true), "mayCreate": p.togglers.contains(sender), "today": self.points_today()?,
        });
        if let Some(heir) = before.as_ref().and_then(|b| p.heir_of(word(&b["manager"]))) {
            body["heir"] = json!(heir);
        }
        let done = self.points_act(body, out)?;
        if !ok(&done) {
            // `manager`: whoever stands for this system has not spoken yet.
            if matches!(word(&done["why"]), "early" | "sender" | "manager") {
                Self::points_hold(p, packet, sender);
            }
            return Ok(done);
        }
        if kind == "system" {
            let now = self.points_system(&p.scope)?;
            if let Some(b) = &before {
                match &now {
                    Some(n) if n["id"] == b["id"] => {
                        if n["manager"] != b["manager"] {
                            self.points_new_manager(p, &me, out)?;
                        }
                    }
                    // Another system stands here: nothing of the old one still goes out.
                    _ => out.forget.push(json!({ "spaceId": p.id, "system": b["id"] })),
                }
            }
            self.points_early(p, out)?;
        }
        Ok(done)
    }

    /// `managerChanged`: requests of others go where they no longer belong; mine go to whoever manages now.
    fn points_new_manager(&mut self, p: &Place, me: &str, out: &mut Out) -> Result<(), CoreFault> {
        self.points_act(json!({ "op": "tidy", "scope": p.scope, "me": me, "members": p.members }), out)?;
        let manages = self.points_system(&p.scope)?.is_some_and(|s| s["manager"] == json!(me));
        let waiting = self.points(json!({ "q": "waiting", "scope": p.scope, "me": me }), false)?;
        for item in arr(&waiting) {
            if manages {
                // I manage now: my own request needs nobody else.
                let today = self.points_today()?;
                self.points_act(json!({ "op": "decide", "scope": p.scope, "me": me, "id": item["id"], "yes": true, "today": today }), out)?;
            } else {
                self.points_announce(p, &[json!({ "kind": "redemption", "item": item })], out)?;
            }
        }
        Ok(())
    }

    /// `tend`: somebody joined or left.
    fn points_tend(&mut self, p: &Place, out: &mut Out) -> Result<(), CoreFault> {
        self.points_early(p, out)?;
        let (Some(system), Some(me)) = (self.points_system(&p.scope)?, p.me.clone().filter(|_| !p.dead)) else { return Ok(()) };
        match p.heir_of(word(&system["manager"])).filter(|h| *h == me) {
            Some(heir) => {
                let done = self.points_act(json!({ "op": "takeOver", "scope": p.scope, "me": me, "heir": heir }), out)?;
                if ok(&done) {
                    self.points_announce(p, arr(&done["items"]), out)?;
                    self.points_new_manager(p, &me, out)?;
                }
            }
            None => {
                self.points_act(json!({ "op": "tidy", "scope": p.scope, "me": me, "members": p.members }), out)?;
            }
        }
        Ok(())
    }

    // ── finished tasks ─────────────────────────────────────────────────────

    /// My points follow my finished tasks (`settle`).
    fn points_settle(&mut self, p: &Place, out: &mut Out) -> Result<(), CoreFault> {
        let Some(me) = p.me.clone() else { return Ok(()) };
        let found = self.roles("housePointsFinished", &[("spaceId", text(&json!(p.id))), ("me", text(&json!(me)))])?;
        let mut finished = Vec::new();
        for f in arr(&found["finished"]) {
            finished.extend(self.finished_on(f.clone(), &f["at"])?);
        }
        let today = self.points_today()?;
        self.points_run(p, json!({ "op": "settle", "finished": finished, "standing": found["standing"], "today": today }), out)?;
        Ok(())
    }

    /// A row of card 6 with the local day it counts for; none for a stamp that is no time.
    fn finished_on(&mut self, mut row: Value, at: &Value) -> Result<Option<Value>, CoreFault> {
        let day = self.local_day(at)?;
        if let Some(o) = row.as_object_mut() {
            o.remove("at");
            o.insert("day".into(), json!(day));
        }
        Ok(Some(row).filter(|_| !day.is_empty()))
    }

    fn points_occurrence(&mut self, p: &Place, me: &str, task: &Value, day: &Value, sender: Option<&str>) -> Result<Option<Value>, CoreFault> {
        let mut args = vec![("spaceId", text(&json!(p.id))), ("taskId", text(task)), ("day", text(day)), ("me", text(&json!(me)))];
        if let Some(s) = sender {
            args.push(("sender", text(&json!(s))));
        }
        Ok(Some(self.roles("housePointsOccurrence", &args)?).filter(|v| !v.is_null()))
    }

    fn points_book(&mut self, p: &Place, row: Value, at: &Value, out: &mut Out) -> Result<Value, CoreFault> {
        let finished: Vec<Value> = self.finished_on(row, at)?.into_iter().collect();
        let today = self.points_today()?;
        self.points_run(p, json!({ "op": "settle", "finished": finished, "standing": [], "today": today }), out)
    }

    /// `receiveDone`: another member finished an occurrence of a series that is mine too.
    fn points_told(&mut self, p: &Place, item: &Value, sender: &str, out: &mut Out) -> Result<Value, CoreFault> {
        let (task, day, at) = (&item["task"], &item["day"], &item["at"]);
        if !task.is_string() || !day.is_string() || self.local_day(at)?.is_empty() {
            return Ok(no("shape"));
        }
        let Some(me) = p.me.clone() else { return Ok(no("early")) };
        if self.points_system(&p.scope)?.is_none() {
            return Ok(no("early"));
        }
        let Some(found) = self.points_occurrence(p, &me, task, day, Some(sender))? else {
            waits(|w| {
                let held = w.untold.entry(p.key.clone()).or_default();
                if held.len() < UNTOLD_MAX && !held.iter().any(|(i, s)| i == item && s == sender) {
                    held.push((item.clone(), sender.into()));
                }
            });
            return Ok(no("early"));
        };
        if found["row"].is_null() {
            return Ok(no("known"));
        }
        let now = json!(iso(self.now()));
        let at = if word(at) > word(&now) { &now } else { at };
        self.points_book(p, found["row"].clone(), at, out)
    }

    // ── this device's bookkeeping ──────────────────────────────────────────

    fn points_marks(&self, key: &str) -> Result<Map<String, Value>, CoreFault> {
        Ok(self.stored(key)?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default())
    }

    fn write_points_marks(&self, key: &str, all: Map<String, Value>) -> Result<(), CoreFault> {
        if let Some(k) = LocalKey::known(key) {
            self.core.store().put(&k, Value::Object(all).to_string().as_bytes())?;
        }
        Ok(())
    }

    fn points_node_mark(&self, space: &str, node: &str, change: &[(&str, Value)]) -> Result<(), CoreFault> {
        let mut all = self.points_marks(NODE)?;
        let mark = all.entry(format!("{space}|{node}")).or_insert_with(|| json!({}));
        for (k, v) in change {
            mark[*k] = v.clone();
        }
        self.write_points_marks(NODE, all)
    }

    /// The house is gone from here (`removeHousePointsLocal`): the points themselves go with the purge's own step.
    pub(crate) fn forget_points_of(&self, space: &str) -> Result<(), CoreFault> {
        waits(|w| {
            let of = format!("|{space}");
            w.early.retain(|k, _| !k.ends_with(&of));
            w.untold.retain(|k, _| !k.ends_with(&of));
        });
        let (mut asked, mut nodes) = (self.points_marks(ASKED)?, self.points_marks(NODE)?);
        if asked.remove(space).is_some() {
            self.write_points_marks(ASKED, asked)?;
        }
        let (before, of) = (nodes.len(), format!("{space}|"));
        nodes.retain(|k, _| !k.starts_with(&of));
        if nodes.len() != before {
            self.write_points_marks(NODE, nodes)?;
        }
        Ok(())
    }

    /// `askWhoKnows`, once each: who may set points up, and who manages them.
    fn points_ask(&mut self, p: &Place, acts: bool, out: &mut Out) -> Result<(), CoreFault> {
        let Some(me) = p.me.as_ref().filter(|_| acts && !p.dead) else { return Ok(()) };
        let manager = self.points_system(&p.scope)?.map(|s| word(&s["manager"]).to_string());
        let mut all = self.points_marks(ASKED)?;
        let mut asked: Vec<Value> = arr(all.get(&p.id).unwrap_or(&Value::Null)).to_vec();
        let now: Vec<String> = p.members.iter().filter(|m| *m != me && !asked.contains(&json!(m)) && (Some(*m) == manager.as_ref() || p.togglers.contains(*m))).cloned().collect();
        if now.is_empty() {
            return Ok(());
        }
        asked.extend(now.iter().map(|m| json!(m)));
        all.insert(p.id.clone(), Value::Array(asked));
        self.write_points_marks(ASKED, all)?;
        self.points_send(p, json!({ "kind": "ask", "id": format!("ask:{}", p.id), "item": {} }), &now, true, out);
        Ok(())
    }

    // ── the calls ──────────────────────────────────────────────────────────

    /// The body of a press, without its scope and me.
    fn points_press(&mut self, press: &Map<String, Value>) -> Result<Value, CoreFault> {
        let mut body: Map<String, Value> = press.iter().filter(|(k, _)| *k != "do").map(|(k, v)| (k.clone(), v.clone())).collect();
        let op = match word(press.get("do").unwrap_or(&Value::Null)) {
            op @ ("create" | "settings" | "give" | "decide" | "redeem") => {
                body.insert("today".into(), json!(self.points_today()?));
                op
            }
            op @ ("reward" | "removeReward" | "end" | "seen") => op,
            other => return Err(bad(format!("no press {other:?} on a house's points"))),
        };
        body.insert("op".into(), json!(op));
        Ok(Value::Object(body))
    }

    fn points_do(&mut self, space: &str, me: &str, press: &Map<String, Value>) -> Result<Value, CoreFault> {
        let mut out = Out::default();
        let done = match self.points_place(space, me)? {
            None => no("none"),
            // `readGaveWay`: only my own devices learn it.
            Some(p) if press.get("do") == Some(&json!("seen")) => self.points_act(json!({ "op": "seen", "scope": p.scope }), &mut out)?,
            // `maySetUpHousePoints`: the page offers it to nobody else.
            Some(p) if press.get("do") == Some(&json!("create")) && !p.me.as_ref().is_some_and(|m| p.togglers.contains(m)) => no("manager"),
            Some(p) => {
                let body = self.points_press(press)?;
                self.points_run(&p, body, &mut out)?
            }
        };
        let waits = arr(&done["items"]).iter().any(|i| i["kind"] == json!("redemption") && i["item"]["status"] == json!("asked"));
        Ok(json!({ "ok": ok(&done), "why": done["why"], "waits": waits, "out": out.value() }))
    }

    fn points_page(&mut self, space: &str, me: &str) -> Result<Value, CoreFault> {
        let Some(p) = self.points_place(space, me)? else { return Ok(Value::Null) };
        let today = self.points_today()?;
        let mine = p.me.clone().unwrap_or_default();
        let page = self.points(json!({ "q": "page", "scope": p.scope, "me": mine, "members": p.members, "today": today }), false)?;
        let may = p.togglers.contains(&mine);
        let start = if page.is_null() && may { self.points(json!({ "q": "start" }), false)? } else { Value::Null };
        Ok(json!({ "me": p.me, "shown": p.me.is_some() && !p.dead && (!page.is_null() || may), "page": page, "start": start }))
    }

    fn points_taken(&mut self, packet: &Value, device: &str, me: &str, acts: bool) -> Result<Value, CoreFault> {
        let mut out = Out::default();
        let kind = word(&packet["kind"]).to_string();
        let space = word(&packet["spaceId"]);
        let known = ["done", "ask", "system", "entry", "redemption", "bundle"].contains(&kind.as_str());
        let done = if space.is_empty() || !known || !Jv::from_value(&packet["item"]).truthy() { no("shape") } else { self.points_packet(space, &kind, packet, device, me, acts, &mut out)? };
        let filed = match word(&done["why"]) {
            _ if ok(&done) => "yes",
            "known" => "yes",
            "shape" | "full" | "none" | "decided" => "never",
            _ => "not-yet",
        };
        Ok(json!({ "filed": filed, "why": done["why"], "out": out.value() }))
    }

    /// `receiveHousePoints`.
    #[allow(clippy::too_many_arguments)]
    fn points_packet(&mut self, space: &str, kind: &str, packet: &Value, device: &str, me: &str, acts: bool, out: &mut Out) -> Result<Value, CoreFault> {
        // Not a member here yet, or no longer: the roster may still be on its way.
        let Some(p) = self.points_place(space, me)? else { return Ok(no("early")) };
        let Some(sender) = p.member_of(device).filter(|s| p.members.iter().any(|m| m == s)).map(String::from) else { return Ok(no("early")) };
        match kind {
            "ask" => {
                if acts {
                    self.points_answer(&p, &sender, out)?;
                }
                Ok(json!({ "ok": true }))
            }
            "done" => self.points_told(&p, &packet["item"], &sender, out),
            _ => {
                let done = self.points_receive(&p, packet, &sender, out)?;
                // Their manager may be somebody I have not asked.
                if kind == "system" && ok(&done) {
                    self.points_ask(&p, acts, out)?;
                }
                Ok(done)
            }
        }
    }

    fn points_finished(&mut self, space: &str, task: &str, day: &str, me: &str) -> Result<Value, CoreFault> {
        let mut out = Out::default();
        if let Some(p) = self.points_place(space, me)? {
            if let (Some(mine), true) = (p.me.clone(), self.points_system(&p.scope)?.is_some()) {
                if let Some(found) = self.points_occurrence(&p, &mine, &json!(task), &json!(day), None)? {
                    let at = json!(iso(self.now()));
                    if !found["row"].is_null() {
                        self.points_book(&p, found["row"].clone(), &at, &mut out)?;
                    }
                    let others: Vec<String> = arr(&found["others"]).iter().filter_map(Value::as_str).map(String::from).collect();
                    self.points_send(&p, json!({ "kind": "done", "id": format!("{task}:{day}"), "item": { "task": task, "day": day, "at": at } }), &others, true, &mut out);
                }
            }
        }
        Ok(out.value())
    }

    fn points_look(&mut self, me: &str, acts: bool) -> Result<Value, CoreFault> {
        let mut out = Out::default();
        let running: HashSet<String> = arr(&self.points(json!({ "q": "list", "kind": "system" }), false)?)
            .iter()
            .filter(|s| s["deleted"] != json!(true))
            .filter_map(|s| s["scope"].as_str()?.strip_prefix("house:").map(String::from))
            .collect();
        let houses = crate::ffi_house::items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?);
        for id in houses.iter().filter_map(|h| h.get("id").map(Jv::to_value)).filter_map(|v| v.as_str().map(String::from)) {
            let Some(p) = self.points_place(&id, me)?.filter(|p| !p.dead) else { continue };
            if running.contains(&id) {
                for (item, sender) in waits(|w| w.untold.remove(&p.key)).unwrap_or_default() {
                    self.points_told(&p, &item, &sender, &mut out)?;
                }
                self.points_tend(&p, &mut out)?;
                self.points_settle(&p, &mut out)?;
            } else {
                self.points_early(&p, &mut out)?;
            }
            self.points_ask(&p, acts, &mut out)?;
        }
        Ok(out.value())
    }

    /// `receiveHousePointsFromNode`: whether everything found its place.
    fn points_rows(&mut self, p: &Place, rows: &[Value], out: &mut Out) -> Result<bool, CoreFault> {
        let mut placed = true;
        let mut by_sender: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for row in rows {
            let by = word(&row["by"]);
            if !p.members.iter().any(|m| m == by) || !row["item"].is_object() {
                continue;
            }
            if row["kind"] == json!("system") {
                let done = self.points_receive(p, &json!({ "kind": "system", "id": p.scope, "item": row["item"] }), by, out)?;
                placed &= ok(&done) || done["why"] != json!("early");
            } else if row["kind"] == json!("entry") {
                by_sender.entry(by.into()).or_default().push(json!({ "item": row["item"], "relay": row["relay"] == json!(true) }));
            }
        }
        for (sender, item) in by_sender {
            let done = self.points_receive(p, &json!({ "kind": "bundle", "id": "node", "item": item }), &sender, out)?;
            placed &= ok(&done) || done["why"] != json!("early");
        }
        Ok(placed)
    }

    /// `housePointsForNode`: everything for a node that begins anew; none when I am not the manager.
    fn points_for_node(&mut self, p: &Place) -> Result<Option<Vec<Value>>, CoreFault> {
        let Some(me) = p.me.clone() else { return Ok(None) };
        if self.points_system(&p.scope)?.is_none_or(|s| s["manager"] != json!(me)) {
            return Ok(None);
        }
        let owed = self.points(json!({ "q": "owed", "scope": p.scope, "me": me, "asker": "", "members": p.members }), false)?;
        let system = arr(&owed).iter().find(|o| o["kind"] == json!("system")).map(|o| o["item"].clone());
        let entries: Vec<Value> = arr(&owed).iter().filter(|o| o["kind"] == json!("entry")).map(|o| json!({ "item": o["item"], "relay": o["relay"] })).collect();
        Ok(Some(Self::node_puts(&p.id, system, &entries)))
    }

    /// `applyNodeHousePoints`.
    fn points_node(&mut self, space: &str, node: &str, message: &Value, me: &str, acts: bool, way: &Carried<'_>) -> Result<Value, CoreFault> {
        let mut out = Out::default();
        let (epoch, rev) = (&message["epoch"], message["rev"].as_f64());
        let (Some(p), true) = (self.points_place(space, me)?, epoch.is_string()) else { return Ok(out.value()) };
        if let Some(rows) = message["rows"].as_array() {
            // What could not be placed yet is asked for again next time.
            if self.points_rows(&p, rows, &mut out)? && rev.is_some() {
                self.points_node_mark(space, node, &[("epoch", epoch.clone()), ("rev", json!(rev))])?;
            }
            return Ok(out.value());
        }
        let Some(house) = self.house(&json!(space))? else { return Ok(out.value()) };
        let known = self.points_marks(NODE)?.remove(&format!("{space}|{node}")).unwrap_or(Value::Null);
        if known["filled"] != *epoch && acts {
            if let Some(all) = self.points_for_node(&p)? {
                let mut took = true;
                for m in all {
                    took = took && self.node_send(space, &house, node, me, &m.to_string(), way)?;
                }
                if took {
                    self.points_node_mark(space, node, &[("filled", epoch.clone())])?;
                }
            }
        }
        let since = known["rev"].as_f64().filter(|_| known["epoch"] == *epoch).unwrap_or(0.0);
        if rev.is_some_and(|r| r > since) {
            // The node takes a whole number only.
            let ask = json!({ "kind": "house_points", "spaceId": space, "op": "ask", "epoch": epoch, "since": since as i64 });
            self.node_send(space, &house, node, me, &ask.to_string(), way)?;
        }
        Ok(out.value())
    }
}

#[uniffi::export]
impl AppCore {
    /// The points of a house as I may see them: `{me, shown, page, start}`,
    /// null without the house. `me` = the member I am (null: none, or a guest),
    /// `shown` = there is something here for me, `page` = card 11's page (null =
    /// not set up), `start` = what setting up begins with, for who may.
    pub fn house_points_page(&self, space_id: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).points_page(&space_id, &me)?.to_string())
    }

    /// The manager's page of `member`: `{collected, lines}`; null for anybody else.
    pub fn house_points_person(&self, space_id: String, member: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        let Some(p) = h.points_place(&space_id, &me)? else { return Ok("null".into()) };
        let mine = p.me.clone().unwrap_or_default();
        Ok(h.points(json!({ "q": "person", "scope": p.scope, "me": mine, "member": member }), false)?.to_string())
    }

    /// One press: `{do, …}` — `create`, `settings` (`settings`), `reward` (`id?`,
    /// `name`, `price`), `removeReward` (`id`), `give` (`member`, `points`,
    /// `note`), `decide` (`id`, `yes`), `redeem` (`reward`), `end`, `seen`. The
    /// answer: `{ok, why, waits, out}`; `waits` = a redemption waits for the manager.
    pub fn house_points_do(&self, space_id: String, press: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let press = object(&press, "the press")?;
        Ok(host(self, None, side.as_ref()).points_do(&space_id, &me, &press)?.to_string())
    }

    /// I finished the occurrence `day` of a series: my points, and word to the
    /// others who have the task. The answer is `out`.
    pub fn house_points_finished(&self, space_id: String, task: String, day: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).points_finished(&space_id, &task, &day, &me)?.to_string())
    }

    /// A member's packet, `sender` the device its line proves: `{filed, why,
    /// out}`, `filed` = `yes`, `never` or `not-yet`. `acts`: this device answers
    /// for my own ones.
    pub fn house_points_taken(&self, packet: String, sender: String, me: String, acts: bool, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let packet = Value::Object(object(&packet, "the packet")?);
        Ok(host(self, None, side.as_ref()).points_taken(&packet, &sender, &me, acts)?.to_string())
    }

    /// A look at every house after a change of it, its tasks or its points; the answer is `out`.
    pub fn house_points_look(&self, me: String, acts: bool, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).points_look(&me, acts)?.to_string())
    }

    /// The message `house_points` of the house's `node`: its records taken in,
    /// or what it lacks handed over and what I lack asked for. The answer is
    /// `out`. Blocking: off the main thread.
    #[allow(clippy::too_many_arguments)]
    pub fn house_points_from_node(&self, space_id: String, node: String, message: String, me: String, acts: bool, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let message = Value::Object(object(&message, "the message")?);
        let way = Carried { session: session.as_ref(), lines: lines.as_deref() };
        Ok(host(self, olm.as_deref(), side.as_ref()).points_node(&space_id, &node, &message, &me, acts, &way)?.to_string())
    }
}
