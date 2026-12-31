//! „Häuser entdecken" for the native apps (4478at; card 6 6.15 „Native"). On
//! the web `SpacesScreen.tsx` (`loadDiscoverSpaces` and the result card)
//! carries this order over `spaces-api.ts`; here it stands once for every
//! native app. No rule is decided here: the calls are card 6's (`server`
//! `searchPublicSpaces`, `fetchPublicTags`, `reconcilePendingRequests`), who
//! may see a house card 0's (`fsk`), what became of a guardian's wish card
//! 6's again (`roles` `spaceJoinWishState`).
//!
//! * [`AppCore::house_search`] — the houses of the server's list this account
//!   may see, for one set of filters.
//! * [`AppCore::house_search_rows`] — the same houses as rows, each with what
//!   this device has to do with it. No network: read again whenever something
//!   here changed.
//! * [`AppCore::house_search_marks`] — the own requests compared with the
//!   server: a yes that never arrived must not leave „asked" standing (1220).

use std::sync::Arc;

use serde_json::{json, Map, Value};

use crate::cards::app::fsk::SPACE_FSK_LEVELS;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, object, Host};
use crate::ffi_house_line::{host, text, truthy, HouseSide};
use crate::ffi_session::ServerSession;
use crate::viewmodel::Card;

/// How long a search waits for this run's session token: the list answers only a proven session (2945ag).
const TOKEN_WAIT_MS: u64 = 15_000;

fn named<'a>(row: &'a Value, k: &str) -> &'a str {
    row[k].as_str().unwrap_or_default()
}

/// Where the house's own page lies: only a web address leads out of the app.
fn page_of(row: &Value) -> Option<(String, String)> {
    let raw = row["page_url"].as_str()?.trim();
    let rest = raw.strip_prefix("https://").or_else(|| raw.strip_prefix("http://"))?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = host.rsplit('@').next().unwrap_or_default();
    (!host.is_empty()).then(|| (raw.to_string(), host.to_string()))
}

impl Host<'_> {
    fn fsk(&self, q: Value) -> Result<Value, CoreFault> {
        self.ask(Card::App, "fsk", q)
    }

    /// This account's level: the stricter of the stored one and the last server answer.
    fn own_level(&self) -> Result<i64, CoreFault> {
        Ok(self.fsk(json!({ "q": "level" }))?.as_f64().unwrap_or(0.0) as i64)
    }

    /// The ages a listed house is open to; unread is the strictest (193d, 1140).
    fn levels_of(&self, row: &Value) -> Result<Value, CoreFault> {
        let single = if row["fsk"].is_null() { json!(18) } else { row["fsk"].clone() };
        for v in [row["fsk_levels"].clone(), single] {
            let levels = self.fsk(json!({ "q": "levels", "value": v }))?;
            if levels.is_array() {
                return Ok(levels);
            }
        }
        Ok(json!([18]))
    }

    /// `loadDiscoverSpaces`.
    fn search(&mut self, filter: &Map<String, Value>, session: &ServerSession) -> Result<Vec<Value>, CoreFault> {
        self.wishes_pruned()?;
        session.wait_token(TOKEN_WAIT_MS);
        let own = self.own_level()?;
        let up_to = filter.get("upTo").and_then(Value::as_i64).map_or(own, |l| l.min(own));
        let mut params = json!({ "maxFsk": up_to });
        for k in ["sprache", "sort", "tag", "q"] {
            if let Some(v) = filter.get(k).and_then(Value::as_str).filter(|v| !v.is_empty()) {
                params[k] = json!(v);
            }
        }
        let found = self.served("searchPublicSpaces", &[("params", text(&params))], false, session)?;
        let mut out = Vec::new();
        // The open list is no line of trust: this device decides again what its account may see.
        for mut row in found.as_array().cloned().unwrap_or_default() {
            if named(&row, "space_id").is_empty() {
                continue;
            }
            let levels = self.levels_of(&row)?;
            let may = self.fsk(json!({ "q": "levelAllowed", "levels": levels, "level": own }))? == json!(true);
            let floor = self.fsk(json!({ "q": "levelsFloor", "levels": levels }))?.as_i64().unwrap_or(18);
            if may && floor <= up_to {
                row["levels"] = levels;
                out.push(row);
            }
        }
        Ok(out)
    }

    /// The result card's state of each found house.
    fn search_rows(&mut self, found: &[Value], session: &ServerSession) -> Result<Vec<Value>, CoreFault> {
        let marks = self.served("loadPendingRequests", &[], false, session)?;
        let wishes = self.roles("loadSpaceJoinWishes", &[])?;
        let mut out = Vec::new();
        for row in found {
            let id = &row["space_id"];
            let mark = marks.as_array().into_iter().flatten().find(|m| m["space_id"] == *id);
            let closed = mark.is_some_and(|m| truthy(&m["closed_at"]));
            let wish = self.roles("spaceJoinWishState", &[("wishes", text(&wishes)), ("spaceId", text(id))])?;
            // 2702fo: the server's word about a ban goes before this device's memory of being in.
            let ban = match truthy(&row["ban"]) {
                true => self.served("spaceBanNoticeFrom", &[("data", text(&row["ban"]))], false, session)?,
                false => Value::Null,
            };
            let here = self.house(id)?.is_some();
            let state = match () {
                _ if ban.is_object() => "banned",
                _ if here => "in",
                _ if mark.is_some() && !closed => "asked",
                _ if wish == json!("waiting") => "guardian",
                _ => "free",
            };
            let mut one = json!({
                "id": id, "name": named(row, "name"), "founder": named(row, "gruender_id"), "asks": row["join_identity"].as_str().unwrap_or("displayName"),
                "levels": row["levels"], "alId": row["al_id"].as_str().filter(|a| !a.is_empty()), "state": state,
                // Why nothing came of it: my request is no longer open at the server, or my guardians never answered.
                "closed": closed && !here && wish == json!("none"),
                "unanswered": wish == json!("unanswered"),
            });
            if ban.is_object() {
                one["ban"] = ban;
            }
            if let Some((url, host)) = page_of(row) {
                one["page"] = json!({ "url": url, "host": host });
            }
            out.push(one);
        }
        Ok(out)
    }
}

#[uniffi::export]
impl AppCore {
    /// The age filter's choices: the houses' levels up to this account's own,
    /// `[0, …]`; the last one is the filter nobody touched.
    pub fn house_search_levels(&self, side: Box<dyn HouseSide>) -> Result<Vec<i64>, CoreFault> {
        let own = host(self, None, side.as_ref()).own_level()?;
        Ok(SPACE_FSK_LEVELS.into_iter().filter(|l| *l <= own).collect())
    }

    /// The public houses for `filter` (`{sprache, sort, tag, q, upTo}`, each
    /// may be missing; `upTo` = the chosen age, never above the own level).
    /// The answer is for [`AppCore::house_search_rows`]; empty also when the
    /// server could not be asked, as on the web. Blocking.
    pub fn house_search(&self, filter: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let filter = object(&filter, "the filter")?;
        Ok(Value::Array(host(self, None, side.as_ref()).search(&filter, &session)?).to_string())
    }

    /// The tags public houses carry. Blocking.
    pub fn house_search_tags(&self, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<Vec<String>, CoreFault> {
        session.wait_token(TOKEN_WAIT_MS);
        let tags = host(self, None, side.as_ref()).served("fetchPublicTags", &[], false, &session)?;
        Ok(tags.as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect())
    }

    /// What was found, as rows: `[{id, name, founder, asks, levels, alId,
    /// page?: {url, host}, state, closed, unanswered, ban?}]`. `state`:
    /// `banned` (`ban` = the notice), `in`, `asked`, `guardian` (the ask is
    /// with my guardians) or `free`.
    pub fn house_search_rows(&self, found: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let Ok(Value::Array(found)) = serde_json::from_str(&found) else { return Err(bad("what was found is no list")) };
        Ok(Value::Array(host(self, None, side.as_ref()).search_rows(&found, &session)?).to_string())
    }

    /// Compares my open requests with the server's (1220); without an answer
    /// everything stays as it was. Blocking.
    pub fn house_search_marks(&self, me: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<(), CoreFault> {
        session.wait_token(TOKEN_WAIT_MS);
        host(self, None, side.as_ref()).served("reconcilePendingRequests", &[("userId", text(&json!(me)))], true, &session)?;
        Ok(())
    }

    /// Takes back what I asked my guardians about this house (1515); false = it could not be stored.
    pub fn house_wish_withdraw(&self, space_id: String, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        Ok(host(self, None, side.as_ref()).roles_act("withdrawSpaceJoinWish", &[("spaceId", text(&json!(space_id)))])?["ret"] == json!(true))
    }
}
