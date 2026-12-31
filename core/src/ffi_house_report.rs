//! „Melden" on a found house for the native apps (4478eo; card 0.1.104, card 6
//! 6.15 „Native"). On the web `PageReportSheet.tsx` carries this order over
//! `page-report-net.ts`, `saved-reports.ts` and `report-send.ts`; here it
//! stands once for every native app. No rule is decided here: what a report
//! holds is [`crate::page_report`]'s, how it is kept and what goes to us card
//! 0's (`reports`).
//!
//! * [`AppCore::house_report_open`] — the house's page fetched from its node,
//!   and what the window shows of it.
//! * [`AppCore::house_report_again`] — the same from a report kept earlier.
//! * [`AppCore::house_report_send`] — kept and signed first, then to the
//!   founder through the house's node, then to us. Where nobody is named it
//!   is only kept.
//!
//! What leaves: to the node what the person wrote and never who they are; to
//! us the same with what the page said, over the signed-in session.

use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, object, Host};
use crate::ffi_house_line::{host, HouseSide};
use crate::ffi_session::ServerSession;
use crate::page_report;
use crate::transport::{HttpRequest, Method, net::Net};
use crate::viewmodel::Card;

const PAGE_WAIT: Duration = Duration::from_secs(15);
const REPORT_WAIT: Duration = Duration::from_secs(20);

/// One question to the page report's rules.
fn page(q: &str, input: Value) -> Result<Value, CoreFault> {
    let said = page_report::query(q, &input.to_string()).map_err(|e| bad(e.to_string()))?;
    serde_json::from_str(&said).map_err(|e| bad(format!("page report `{q}`: {e}")))
}

/// Where a node's doors stand: its page address may carry a path (6598u).
fn node_base(page_url: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(&format!("{}/", page_url.trim_end_matches('/'))).ok()?;
    (url.scheme() == "https" && url.host_str().is_some()).then_some(url)
}

/// `base.host` of a web address: the name, with the port where one stands.
fn host_of(url: &reqwest::Url) -> String {
    match url.port() {
        Some(p) => format!("{}:{p}", url.host_str().unwrap_or_default()),
        None => url.host_str().unwrap_or_default().to_string(),
    }
}

/// One exchange with a node: no session, no name, no redirect. None without an answer.
fn exchange(base: &reqwest::Url, path: &str, body: Option<&Value>, wait: Duration) -> Option<(u16, Vec<u8>)> {
    let net = Net::new(&format!("https://{}{}", host_of(base), base.path())).ok()?;
    let req = HttpRequest {
        method: if body.is_some() { Method::Post } else { Method::Get },
        path: path.into(),
        headers: body.iter().map(|_| ("Content-Type".to_string(), "application/json".to_string())).collect(),
        body: body.map(|b| b.to_string().into_bytes()).unwrap_or_default(),
    };
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().ok()?;
    let answer = rt.block_on(async { tokio::time::timeout(wait, net.request(req)).await }).ok()?.ok()?;
    Some((answer.status, answer.body))
}

/// `^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$`.
fn slug_ok(s: &str) -> bool {
    let b = s.as_bytes();
    let end = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    (3..=40).contains(&b.len()) && b.first().is_some_and(end) && b.last().is_some_and(end) && b.iter().all(|c| end(c) || matches!(c, b'_' | b'-'))
}

/// `fetchNodePage`: the page as its node serves it now.
fn node_page(page_url: &str, house: &str, now: i64) -> Option<Value> {
    let base = node_base(page_url)?;
    let read = |path: &str| -> Option<Value> {
        let (status, body) = exchange(&base, path, None, PAGE_WAIT)?;
        (200..300).contains(&status).then(|| serde_json::from_slice(&body).ok())?
    };
    let root = read("/public-root")?;
    let slug = root["slug"].as_str().filter(|s| slug_ok(s))?;
    let data = read(&format!("/public-space/{slug}")).filter(|d| d["space"].is_object())?;
    let name = data["space"]["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(house).to_string();
    Some(json!({ "url": base.as_str(), "host": host_of(&base), "slug": slug, "house": name, "seenAt": now, "data": data }))
}

fn word<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}

fn yes(v: &Map<String, Value>, k: &str) -> bool {
    v.get(k) == Some(&Value::Bool(true))
}

/// What the window shows, and what [`AppCore::house_report_send`] takes back as it is.
fn opened(house: Value, snapshot: Value, target: Value, fields: Value, kept: Value) -> Result<Value, CoreFault> {
    let tables = page("tables", json!({}))?;
    let quote = match snapshot.is_object() {
        true => page("quote", json!({ "data": snapshot["data"], "target": target }))?,
        false => json!(""),
    };
    Ok(json!({
        "fromNode": snapshot["data"]["node_proof"].is_object(), "quote": quote,
        "reasons": tables["reasons"], "noteMax": tables["note"], "nameMax": tables["name"],
        "house": house, "snapshot": snapshot, "target": target, "fields": fields, "keptId": kept,
    }))
}

impl Host<'_> {
    fn reports(&self, q: Value) -> Result<Value, CoreFault> {
        self.ask(Card::App, "reports", q)
    }

    fn reports_act(&self, a: Value) -> Result<Value, CoreFault> {
        Ok(self.tell(Card::App, "reports", a)?["ret"].take())
    }

    /// `keepOnDevice`: the copy under `id`, signed by this device. Answers its
    /// check value once it carries one; an error = it could not be kept.
    fn keep_report(&self, id: &str, report: &Value, from_page: bool, said: &Map<String, Value>, session: &ServerSession) -> Result<Option<String>, CoreFault> {
        if self.reports(json!({ "q": "keptGet", "id": id }))?.is_null() {
            let own = |q: &str| self.ask(Card::Account, "identity", json!({ "q": q }));
            let device: Vec<&str> = ["system", "version"].iter().filter_map(|k| said.get(*k)?.as_str()).filter(|t| !t.is_empty()).collect();
            let input = json!({
                "id": id, "report": report, "device": device.join(" · "),
                "nodeOk": if from_page { page("verify", json!({ "data": report["snapshot"]["data"] }))? } else { Value::Null },
                "reporter": { "alId": own("alId")?, "deviceId": own("deviceIdRaw")? },
            });
            if self.reports_act(json!({ "op": "keptSave", "input": input.to_string() }))?.is_null() {
                return Err(bad("the store refused the report"));
            }
        }
        let me = session.device_id();
        let need = || self.reports(json!({ "q": "keptProofAsk", "id": id, "deviceId": me }));
        let mut ask = need()?;
        if let (Some(print), Some(sign)) = (ask["fingerprint"].as_str(), ask["sign"].as_str()) {
            if let Some(signature) = session.sign(sign) {
                let signed = json!({ "fingerprint": print, "deviceId": me, "signature": signature });
                self.reports_act(json!({ "op": "keptProof", "id": id, "signed": signed.to_string() }))?;
                ask = need()?;
            }
        }
        Ok(ask["proof"]["fingerprint"].as_str().map(String::from))
    }

    /// `postReport` of a house: the ticket, or why it did not go.
    fn report_to_us(&self, start: &Value, report: &Value, from_page: bool, proof: Option<String>, said: &Map<String, Value>, session: &ServerSession) -> Result<Result<Value, String>, CoreFault> {
        let given: Vec<&str> = report["reasons"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let house = &start["house"];
        let input = json!({
            "target": { "kind": "space", "name": house["name"] },
            "reasons": given.iter().filter(|r| **r != "copyright").collect::<Vec<_>>(),
            "note": report["note"], "items": [], "locale": said.get("locale"), "proof": proof,
            "page": {
                "part": if from_page { page("platformPart", json!({ "report": report }))? } else { Value::Null },
                "extraReasons": given.iter().filter(|r| **r == "copyright").collect::<Vec<_>>(),
                "name": report["name"], "goodFaith": report["goodFaith"],
                // 3400at: the house itself, so a yes to the report raises this one's age.
                "house": { "space_id": house["spaceId"], "al_h_id": house["alHId"] },
            },
            "edition": { "system": said.get("system"), "version": said.get("version") }, "git": "", "now": self.core.clock_ms(),
        });
        let plan = self.reports(json!({ "q": "send", "op": "post", "input": input.to_string() }))?;
        if let Some(why) = plan["refuse"].as_str() {
            return Ok(Err(why.into()));
        }
        let body = object(plan["whole"].as_str().unwrap_or_default(), "the report")?;
        let body: Vec<(String, Value)> = body.into_iter().collect();
        let id = said.get("requestId").and_then(Value::as_str).map(String::from);
        let answer = match session.call("support-report".into(), Vec::new(), "[]".into(), json!(body).to_string(), None, id) {
            Ok(a) => a,
            Err(CoreFault::Refused { .. }) => return Ok(Err("no-session".into())),
            Err(CoreFault::Net { .. }) => return Ok(Err("offline".into())),
            Err(e) => return Err(e),
        };
        let back: Value = serde_json::from_str(&answer.body).unwrap_or(Value::Null);
        let mut rest = Map::new();
        for (k, from) in [("error", "error"), ("ticket", "ticket"), ("issue", "issue"), ("missing", "attachmentsMissing")] {
            if let Some(v) = back.get(from) {
                rest.insert(k.into(), v.clone());
            }
        }
        let read = self.reports(json!({ "q": "sendResult", "status": answer.status, "rest": Value::Object(rest).to_string() }))?;
        if read["ok"] != json!(true) {
            return Ok(Err(read["reason"].as_str().unwrap_or("unavailable").into()));
        }
        if let Some(ticket) = read["ticket"].as_str().filter(|t| !t.is_empty()) {
            self.reports_act(json!({ "op": "ticketReport", "ticket": ticket, "name": house["name"].to_string(), "issue": read["issue"].to_string() }))?;
        }
        Ok(Ok(read["ticket"].clone()))
    }

    fn report_send(&self, start: &Value, said: &Map<String, Value>, session: &ServerSession) -> Result<Value, CoreFault> {
        let from_page = start["snapshot"].is_object();
        let from_node = from_page && start["fromNode"] == json!(true);
        let (founder, us) = (from_node && yes(said, "toFounder"), yes(said, "toUs"));
        let house = &start["house"];
        let snapshot = match from_page {
            true => start["snapshot"].clone(),
            false => json!({
                "url": "", "host": "", "slug": "", "house": house["name"], "seenAt": self.core.clock_ms(),
                "data": { "space": { "name": house["name"], "id": house["spaceId"], "al_h_id": house["alHId"] } },
            }),
        };
        let mut report = json!({
            "snapshot": snapshot, "target": start["target"], "goodFaith": yes(said, "goodFaith"),
            "reasons": page("cleanReasons", json!({ "list": said.get("reasons").cloned().unwrap_or_else(|| json!([])) }))?,
            "contact": word(&start["fields"], "contact"),
        });
        for k in ["note", "name"] {
            report[k] = json!(said.get(k).and_then(Value::as_str).unwrap_or_default());
        }
        let only_keep = !founder && !us;
        let earlier = start["keptId"].as_str();
        let id = earlier.or_else(|| said.get("id").and_then(Value::as_str)).unwrap_or_default();
        let (mut kept, mut proof) = (false, None);
        if only_keep || earlier.is_some() || yes(said, "keep") {
            match self.keep_report(id, &report, from_page, said, session) {
                Ok(p) => (kept, proof) = (true, p),
                Err(_) if only_keep => return Ok(json!({ "ok": false, "reason": "save" })),
                // A copy that could not be kept holds no report back.
                Err(_) => {}
            }
        }
        let kept_id = if kept { json!(id) } else { Value::Null };
        let refused = |why: &str| json!({ "ok": false, "reason": why, "kept": kept_id });
        if founder {
            let body = page("nodeBody", json!({ "report": report }))?;
            match node_base(word(&snapshot, "url")).and_then(|base| exchange(&base, "/report", Some(&body), REPORT_WAIT)) {
                Some((202, _)) => {}
                Some((429, _)) => return Ok(refused("page-limit")),
                _ => return Ok(refused("offline")),
            }
        }
        let mut ticket = Value::Null;
        if us {
            match self.report_to_us(start, &report, from_page, proof, said, session)? {
                Ok(t) => ticket = t,
                Err(why) => return Ok(refused(&why)),
            }
        }
        if kept && !only_keep {
            self.reports_act(json!({ "op": "keptSent", "id": id, "ticket": ticket.to_string() }))?;
        }
        Ok(json!({ "ok": true, "kept": kept_id, "founder": founder, "us": us }))
    }
}

#[uniffi::export]
impl AppCore {
    /// „Melden" on a found house: its page is fetched from its node first, so
    /// the report holds what the node serves; without a page or an answer the
    /// house alone is reported. `{fromNode, quote, reasons, noteMax, nameMax,
    /// house: {name, alHId, spaceId}, snapshot: {host, …}?, target, fields,
    /// keptId}`. Blocking.
    pub fn house_report_open(&self, space_id: String, name: String, al_id: Option<String>, page_url: Option<String>) -> Result<String, CoreFault> {
        let snapshot = page_url.and_then(|u| node_page(&u, &name, self.clock_ms())).unwrap_or(Value::Null);
        let house = json!({ "name": name, "alHId": al_id, "spaceId": space_id });
        Ok(opened(house, snapshot, json!({ "kind": "house", "id": null, "title": null }), Value::Null, Value::Null)?.to_string())
    }

    /// „Jetzt senden …": a kept report of a page as [`AppCore::house_report_open`]
    /// answers it, `fields` = what was said then. None when it is no such report.
    pub fn house_report_again(&self, id: String, side: Box<dyn HouseSide>) -> Result<Option<String>, CoreFault> {
        let kept = host(self, None, side.as_ref()).reports(json!({ "q": "keptGet", "id": id }))?;
        let rep: Value = kept.as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(kept);
        let report = &rep["page"]["report"];
        if !report.is_object() {
            return Ok(None);
        }
        let snap = &report["snapshot"];
        let house = json!({ "name": snap["house"], "alHId": rep["target"]["alId"], "spaceId": snap["data"]["space"]["id"] });
        let snapshot = if word(snap, "host").is_empty() { Value::Null } else { snap.clone() };
        let fields = json!({ "reasons": report["reasons"], "note": report["note"], "name": report["name"], "goodFaith": report["goodFaith"], "contact": report["contact"] });
        Ok(Some(opened(house, snapshot, report["target"].clone(), fields, json!(id))?.to_string()))
    }

    /// The words of the reported part of a kept report (`page.report`, JSON text) as its page showed them.
    pub fn house_report_quote(&self, report: String) -> Result<String, CoreFault> {
        let r = object(&report, "the report")?;
        let at = |k: &str| r.get(k).cloned().unwrap_or(Value::Null);
        let quote = page("quote", json!({ "data": at("snapshot")["data"], "target": at("target") }))?;
        Ok(quote.as_str().unwrap_or_default().to_string())
    }

    /// Keeps, signs and sends what `opened` started. `said`: `{reasons, note,
    /// name, goodFaith, toFounder, toUs, keep, id, requestId, locale, system,
    /// version}`; `id` = the copy's, `requestId` the message's to us, both the
    /// same while one report is tried again. Nobody named = only kept.
    /// `{ok: true, kept, founder, us}` or `{ok: false, reason, kept?}`,
    /// `reason`: `save`, `page-limit`, `offline`, `rate-limited`,
    /// `no-session`, … Blocking.
    pub fn house_report_send(&self, opened: String, said: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let start = Value::Object(object(&opened, "the report's start")?);
        let said = object(&said, "what was said")?;
        Ok(host(self, None, side.as_ref()).report_send(&start, &said, &session)?.to_string())
    }
}
