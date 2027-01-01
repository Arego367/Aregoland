//! A house that is there and still not to be entered, for the native apps
//! (4478fv, gb; card 6 6.73 „A house without a server is closed", „A house
//! whose server refuses this person"), and leaving a house (6.99). On the web
//! `house-without-server.ts`, `house-refused.ts`, `space-leave-sync.ts` and
//! `own-house-mirror.ts` carry this; here it stands once for every native app.
//!
//! * Without a server: a node list that was READ names no active main node for
//!   the whole house. Kept, so the house stays closed offline; the next list
//!   that names one opens it.
//! * Refused: the house's node holds the house and keeps saying that this
//!   person is no member, or is banned ([`Note::RefusedForGood`]). Kept until
//!   the line logs in. Of a further device of a member „no member" counts only
//!   once the node let that device in (5530jo).
//! * [`AppCore::house_shut`] — which houses are shut now, and why.
//! * [`AppCore::house_line_said`] — what a line learned about it.
//! * [`AppCore::house_leave`] — signed and parked, then the house is cleared.
//!   The parked request goes out with [`AppCore::house_owed`].
//! * [`AppCore::house_lefts`], [`AppCore::house_left_take`] — the leaves in the
//!   pot `own_house`, so that the person's other devices clear the house too.
//!
//! The marks stay on this device; what leaves is the signed leave, to those who
//! may take a member out and to the person's own devices.
//!
//! [`Note::RefusedForGood`]: crate::transport::house::Note::RefusedForGood

use std::collections::HashSet;

use serde_json::{json, Map, Value};

use crate::doors::LocalKey;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, items, object, Host, Said};
use crate::ffi_house_line::{host, part, text, truthy, HouseSide};
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

const WITHOUT: &str = "aregoland_houses_without_server";
const REFUSED: &str = "aregoland_houses_refused";
const LET_IN: &str = "aregoland_houses_let_in";
const MIRROR: &str = "aregoland_own_house_mirror";

/// `isHouseMainNode`: a traffic node or one for single rooms does not hold the whole house.
fn main_node(n: &Jv) -> bool {
    let n = n.to_value();
    n["status"] == json!("active") && n["kind"].as_str().unwrap_or("main") == "main" && n["scoped_rooms"].as_array().is_none_or(Vec::is_empty)
}

impl Host<'_> {
    fn ids(&self, key: &str) -> Result<Vec<String>, CoreFault> {
        let kept = self.stored(key)?.and_then(|t| serde_json::from_str::<Value>(&t).ok());
        Ok(kept.as_ref().and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(String::from).collect())
    }

    fn keep_mark(&self, key: &str, v: Option<Value>) -> Result<(), CoreFault> {
        // A key this build does not know yet keeps nothing.
        let Some(key) = LocalKey::known(key) else { return Ok(()) };
        Ok(match v {
            Some(v) => self.core.store().put(&key, v.to_string().as_bytes())?,
            None => self.core.store().remove(&key)?,
        })
    }

    fn keep_ids(&self, key: &str, ids: Vec<String>) -> Result<(), CoreFault> {
        self.keep_mark(key, (!ids.is_empty()).then(|| json!(ids)))
    }

    fn all_houses(&self) -> Result<Vec<Jv>, CoreFault> {
        Ok(items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?))
    }

    fn held(&self) -> Result<HashSet<String>, CoreFault> {
        Ok(self.all_houses()?.iter().filter_map(id_of).collect())
    }

    /// `noteHouseNodeList(spaceId, nodes)`: a list of the house was read.
    pub(crate) fn note_node_list(&mut self, space: &str, nodes: &str) -> Result<(), CoreFault> {
        let without = !items(&json!(nodes)).iter().any(main_node);
        let kept = self.ids(WITHOUT)?;
        if kept.iter().any(|k| k == space) == without {
            return Ok(());
        }
        let held = self.held()?;
        if without && !held.contains(space) {
            return Ok(());
        }
        let mut next: Vec<String> = kept.into_iter().filter(|k| k != space && held.contains(k)).collect();
        if without {
            next.push(space.into());
        }
        self.keep_ids(WITHOUT, next)?;
        self.core.changed(Card::House);
        Ok(())
    }

    /// `housesWithoutServer()`.
    pub(crate) fn without_server(&mut self) -> Result<HashSet<String>, CoreFault> {
        let kept = self.ids(WITHOUT)?;
        if kept.is_empty() {
            return Ok(HashSet::new());
        }
        let held = self.held()?;
        let mut out = HashSet::new();
        for id in kept {
            if held.contains(&id) && !self.dead(&text(&json!(id)))? {
                out.insert(id);
            }
        }
        Ok(out)
    }

    fn refusals(&self) -> Result<Map<String, Value>, CoreFault> {
        let kept = self.stored(REFUSED)?.and_then(|t| serde_json::from_str::<Value>(&t).ok());
        let Some(Value::Object(all)) = kept else { return Ok(Map::new()) };
        Ok(all.into_iter().filter(|(_, r)| matches!(r["why"].as_str(), Some("not_member" | "banned"))).collect())
    }

    fn keep_refusals(&self, all: Map<String, Value>) -> Result<(), CoreFault> {
        self.keep_mark(REFUSED, (!all.is_empty()).then_some(Value::Object(all)))
    }

    /// Is this device in the house as a further one of a member, not the one that joined?
    fn further_device(&self, space: &str) -> Result<bool, CoreFault> {
        let (me, Some(house)) = (Jv::from_value(&self.me()?), self.house(&json!(space))?) else { return Ok(false) };
        Ok(me.truthy() && !matches!(house.get("members"), Some(Jv::Arr(m)) if m.iter().any(|m| m.get("deviceId") == Some(&me))))
    }

    /// `noteHouseRefused(spaceId, why, until)`.
    fn note_refused(&self, space: &str, why: &str, until: &Value) -> Result<bool, CoreFault> {
        if !matches!(why, "not_member" | "banned") {
            return Ok(false);
        }
        if why == "not_member" && self.further_device(space)? && !self.ids(LET_IN)?.iter().any(|k| k == space) {
            return Ok(false);
        }
        let end = until.as_str().filter(|u| why == "banned" && crate::formats::cloud::parse_iso_ms(u).is_some());
        let mark = json!({ "why": why, "until": end });
        let mut all = self.refusals()?;
        let held = self.held()?;
        if all.get(space) == Some(&mark) || !held.contains(space) {
            return Ok(false);
        }
        all.retain(|k, _| held.contains(k));
        all.insert(space.into(), mark);
        self.keep_refusals(all)?;
        Ok(true)
    }

    /// `noteHouseLetIn(spaceId)`.
    fn note_let_in(&self, space: &str) -> Result<bool, CoreFault> {
        let mut known = self.ids(LET_IN)?;
        if !known.iter().any(|k| k == space) && self.further_device(space)? {
            known.push(space.into());
            self.keep_ids(LET_IN, known)?;
        }
        self.drop_refusal(space)
    }

    fn drop_refusal(&self, space: &str) -> Result<bool, CoreFault> {
        let mut all = self.refusals()?;
        let gone = all.remove(space).is_some();
        if gone {
            self.keep_refusals(all)?;
        }
        Ok(gone)
    }

    /// `forgetHouseRefusal(spaceId)`: the house left this device.
    pub(crate) fn forget_shut(&self, space: &str) -> Result<(), CoreFault> {
        self.drop_refusal(space)?;
        for key in [LET_IN, WITHOUT] {
            let known = self.ids(key)?;
            if known.iter().any(|k| k == space) {
                self.keep_ids(key, known.into_iter().filter(|k| k != space).collect())?;
            }
        }
        Ok(())
    }

    pub(crate) fn founder_device(&self, house: &Jv, me: &Value) -> Result<bool, CoreFault> {
        let siblings = self.ask(Card::Account, "sync", json!({ "q": "known", "dedupe": false }))?;
        let siblings = if siblings.is_array() { siblings } else { json!([]) };
        Ok(self.ask(Card::Account, "founder", json!({ "q": "isDevice", "space": house.text(), "me": me.to_string(), "siblings": siblings.to_string() }))? == json!(true))
    }

    /// Is the house one its server refuses this person (`isHouseRefused`)?
    pub(crate) fn refused(&mut self, house: &Jv) -> Result<Option<Value>, CoreFault> {
        let Some(id) = id_of(house) else { return Ok(None) };
        let Some(mark) = self.refusals()?.remove(&id) else { return Ok(None) };
        let me = self.me()?;
        if self.dead(&text(&json!(id)))? || self.founder_device(house, &me)? {
            return Ok(None);
        }
        let stump = self.go("sync", "spaceAwaitsFounder", &[("space", json!(house.text())), ("myDeviceId", text(&me))], false)?;
        Ok((stump != json!(true)).then_some(mark))
    }

    /// May this device's person connect the house's server: founder or admin?
    fn admin(&mut self, house: &Jv, me: &Value) -> Result<bool, CoreFault> {
        let Some(Jv::Arr(rows)) = house.get("members") else { return Ok(false) };
        for row in rows {
            if self.go("sync", "memberHasDevice", &[("member", json!(row.text())), ("deviceId", text(me))], false)? == json!(true) {
                let roles = self.go("sync", "memberRoleList", &[("member", json!(row.text()))], false)?;
                return Ok(roles.as_array().is_some_and(|r| r.contains(&json!("admin"))));
            }
        }
        Ok(false)
    }

    fn shut(&mut self) -> Result<Value, CoreFault> {
        let without = self.without_server()?;
        let any = !self.refusals()?.is_empty();
        let mut out = Map::new();
        if without.is_empty() && !any {
            return Ok(Value::Object(out));
        }
        let me = self.me()?;
        for house in self.all_houses()? {
            let Some(id) = id_of(&house) else { continue };
            if without.contains(&id) {
                let founder = self.founder_device(&house, &me)?;
                let runs = founder || self.admin(&house, &me)?;
                out.insert(id, json!({ "why": "serverless", "runs": runs }));
            } else if let Some(mark) = self.refused(&house)? {
                out.insert(id, mark);
            }
        }
        Ok(Value::Object(out))
    }

    fn mirror(&self) -> Result<crate::js::JsObject<Jv>, CoreFault> {
        Ok(match self.stored(MIRROR)?.as_deref().and_then(Jv::parse) {
            Some(Jv::Obj(o)) => o,
            _ => Jv::obj(),
        })
    }

    fn write_mirror(&self, meta: &Jv) -> Result<(), CoreFault> {
        let Some(key) = LocalKey::known(MIRROR) else { return Ok(()) };
        Ok(self.core.store().put(&key, meta.text().as_bytes())?)
    }

    fn mirror_rule(&mut self, op: &str, args: &[(&str, Value)]) -> Result<Jv, CoreFault> {
        self.answers.clear();
        let args: Map<String, Value> = args.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
        let Said::Done(v) = self.rule("sync", op, &args, false)? else { return Err(bad(format!("`sync.{op}` has nobody to ask"))) };
        Ok(v.as_str().and_then(Jv::parse).unwrap_or(Jv::Null))
    }

    /// `startSpaceLeave(spaceId)` and what the caller does after it. `refused`:
    /// out of a house whose server refuses me — then one the list no longer
    /// names me in goes off the device too.
    fn leave_house(&mut self, space: &str, refused: bool) -> Result<Value, CoreFault> {
        let id = text(&json!(space));
        let out = self.roles_act("startSpaceLeave", &[("spaceId", id.clone())])?;
        let result = out["result"].as_str().unwrap_or("not-signed").to_string();
        if result != "parked" && !(refused && result == "not-member") {
            return Ok(json!({ "result": result }));
        }
        let mut item = Value::Null;
        if result == "parked" {
            // Written while the house is still here; the own devices need not wait for the founder (3505).
            let made = self.mirror_rule("ownLeft", &[("spaceId", id), ("leave", text(&out["leave"])), ("now", json!(self.now().to_string()))])?;
            if let (Some(i), Some(m)) = (made.get("item"), made.get("meta")) {
                let mut meta = self.mirror()?;
                meta.set(space, m.clone());
                self.write_mirror(&Jv::Obj(meta))?;
                item = json!(i.text());
            }
        }
        self.clear(space, true)?;
        Ok(json!({ "result": "left", "item": item }))
    }

    /// The leaves this device still tells its siblings; one of more than thirty days goes (`ownScan`).
    fn lefts(&mut self) -> Result<Vec<Jv>, CoreFault> {
        let meta = self.mirror()?;
        if meta.iter().next().is_none() {
            return Ok(Vec::new());
        }
        let now = json!(self.now().to_string());
        let none = || json!("[]");
        let scan = self.mirror_rule("ownScan", &[
            ("meta", json!(Jv::Obj(meta).text())), ("now", now.clone()), ("houses", none()), ("dead", none()), ("deleted", none()), ("received", json!("{}")), ("echoes", json!("{}")),
        ])?;
        let kept = scan.get("meta").cloned().unwrap_or(Jv::Obj(Jv::obj()));
        if scan.get("changed").is_some_and(Jv::truthy) {
            self.write_mirror(&kept)?;
        }
        Ok(match self.mirror_rule("ownOffered", &[("meta", json!(kept.text())), ("houses", none()), ("deaths", none()), ("now", now)])? {
            Jv::Arr(a) => a,
            _ => Vec::new(),
        })
    }

    /// `applyLeft`: I left this house on another device of mine — checked against my own row, then it goes here too.
    fn left_take(&mut self, item: &Jv) -> Result<bool, CoreFault> {
        let asked = json!(item.text());
        let (Some(id), Some(left)) = (id_of(item), item.get("left").filter(|l| l.truthy())) else { return Ok(false) };
        if self.go("sync", "ownIsItem", &[("item", asked.clone())], false)? != json!(true) {
            return Ok(false);
        }
        let (me, house) = (self.me()?, self.house(&json!(id))?);
        let mut row = None;
        if let Some(Jv::Arr(rows)) = house.as_ref().and_then(|h| h.get("members")) {
            for r in rows {
                if self.go("sync", "memberHasDevice", &[("member", json!(r.text())), ("deviceId", text(&me))], false)? == json!(true) {
                    row = Some(r.clone());
                    break;
                }
            }
        }
        let known = self.mirror()?.get(&id).cloned();
        let or_null = |v: Option<&Jv>| v.map_or(json!("null"), |v| json!(v.text()));
        let plan = self.mirror_rule("ownLeftPlan", &[("item", asked), ("known", or_null(known.as_ref())), ("row", or_null(row.as_ref())), ("held", json!(house.is_some().to_string()))])?;
        let word = plan.get("do").map(Jv::to_value).unwrap_or(Value::Null);
        if word == json!("refuse") || word.is_null() {
            return Ok(false);
        }
        if let (true, Some(house), Some(row)) = (word == json!("verify"), &house, &row) {
            let mut ctx = Jv::obj();
            ctx.set("spaceId", Jv::s(&id));
            ctx.set("founderId", house.get("founderId").cloned().unwrap_or(Jv::Null));
            ctx.set("senderDeviceId", left.get("device_id").cloned().unwrap_or(Jv::Null));
            ctx.set("row", row.clone());
            if self.roles("verifySpaceLeave", &[("leave", part(Some(left))), ("expected", json!(Jv::Obj(ctx).text()))])? != json!(true) {
                return Ok(false);
            }
        }
        let mut meta = self.mirror()?;
        meta.set(&id, plan.get("meta").cloned().unwrap_or(Jv::Null));
        self.write_mirror(&Jv::Obj(meta))?;
        if house.is_some() {
            self.clear(&id, true)?;
        }
        Ok(true)
    }

    /// `sendPendingLeaves`: the posts of the parked leaves; what ended goes. A post that
    /// was taken notes its day ([`Host::send`], `done`).
    pub(crate) fn leaves_owed(&mut self) -> Result<Vec<Value>, CoreFault> {
        let now = json!(self.now().to_string());
        let plan = self.roles("planPendingLeaves", &[("now", now.clone())])?;
        let (me, mut out, mut ended) = (self.me()?, Vec::new(), Vec::new());
        for p in plan.as_array().into_iter().flatten() {
            if truthy(&p["drop"]) {
                ended.push(p["spaceId"].clone());
                continue;
            }
            let own = p["from"] == me || p["memberDevices"].as_array().is_some_and(|d| d.contains(&me));
            if !own {
                continue;
            }
            // 4015ah: marked, so that a member under a posting block may still leave.
            for to in p["targets"].as_array().into_iter().flatten() {
                out.push(json!({
                    "to": to, "message": p["message"].to_string(), "opts": { "report": true, "noFanout": true },
                    "done": { "op": "finishPendingLeaves", "args": { "now": now, "drop": "[]", "postedToday": json!([p["spaceId"]]).to_string() } },
                }));
            }
        }
        if !ended.is_empty() {
            self.roles_act("finishPendingLeaves", &[("now", now), ("drop", text(&json!(ended))), ("postedToday", json!("[]"))])?;
        }
        Ok(out)
    }
}

fn id_of(h: &Jv) -> Option<String> {
    match h.get("id").map(Jv::to_value) {
        Some(Value::String(s)) if !s.is_empty() => Some(s),
        _ => None,
    }
}

#[uniffi::export]
impl AppCore {
    /// The houses of this device that cannot be entered now, by id:
    /// `{why: "serverless", runs}` (no server; `runs` = I may connect one) or
    /// `{why: "not_member" | "banned", until}` (its server refuses me).
    pub fn house_shut(&self, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).shut()?.to_string())
    }

    /// An event of [`HouseNodeLines::next_events`](crate::ffi_house_node::HouseNodeLines::next_events)
    /// that says whether the house lets me in: `refused`, or `state` with `open`; `state` with the
    /// reason `wrong-house` takes a mark back, that server never spoke for this house (5530ld). Of a cleared house nothing counts.
    pub fn house_line_said(&self, event: String, side: Box<dyn HouseSide>) -> Result<(), CoreFault> {
        let e = Value::Object(object(&event, "the event")?);
        let Some(space) = e["house"].as_str().filter(|_| e["left"] != json!(true)) else { return Ok(()) };
        let h = host(self, None, side.as_ref());
        let changed = match (e["event"].as_str(), e["state"].as_str()) {
            (Some("refused"), _) => h.note_refused(space, e["why"].as_str().unwrap_or_default(), &e["until"])?,
            (Some("state"), Some("open")) => {
                crate::ffi_house_node::line_opened(space);
                h.note_let_in(space)?
            }
            (Some("state"), _) if e["why"] == json!("wrong-house") => h.drop_refusal(space)?,
            _ => false,
        };
        if changed {
            self.changed(Card::House);
        }
        Ok(())
    }

    /// I leave the house: `{result}` — `left` (`item`: the entry for my own
    /// devices, pot `own_house`), `founder`, `not-member`, `not-signed`. The house is
    /// gone from this device then; [`AppCore::house_owed`] names whom to tell.
    pub fn house_leave(&self, space_id: String, refused: bool, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).leave_house(&space_id, refused)?.to_string())
    }

    /// The leaves the pot `own_house` offers my other devices, a JSON list.
    pub fn house_lefts(&self, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(Jv::Arr(host(self, None, side.as_ref()).lefts()?).text())
    }

    /// A leave of mine from another own device: true when it counts here now.
    pub fn house_left_take(&self, item: String, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        let Some(item) = Jv::parse(&item) else { return Ok(false) };
        host(self, None, side.as_ref()).left_take(&item)
    }
}
