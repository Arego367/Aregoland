//! Reports and support of card 0 (card 0.1.104 „Melden", card 2.3 the
//! support window), moved into the core from `src/app/lib/report-settings.ts`,
//! `support-tickets.ts`, `support-message.ts`, `report-canonical.ts`,
//! `report-proof.ts`, `report-send.ts` (`reportMediaName`) and
//! `page-reports.ts` (3642bi). The web's files are adapters over this since;
//! their comments keep the reasons, these files keep the rules.
//!
//! What stays on the web: every network call (sending a message, a
//! follow-up, a close, a report, a proof; fetching the answers and their
//! receipt) — each asks here once the server answered; making the zip and
//! the PDF of a report and handing them over; hashing a medium (the platform
//! hands its SHA-256 in); opening a page report's frame with the house
//! identity and the founder check (card 6); the toasts, the dates in the
//! app's language and the events, which the web fires when an action answers
//! `event`.
//!
//! **Values that may carry a person's text cross as JSON text** (`…` members
//! that are strings of JSON): the web's strings are UTF-16 and may hold half
//! a surrogate pair (a cut by `slice`), which `JSON.stringify` writes as
//! `\udxxx` and serde_json does not take. This part reads and writes such
//! text itself ([`crate::jsv::jv`]) and answers stored values as JSON text too, so the
//! web gets back exactly the string it would have read.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};

use crate::doors::{families, keys, LocalKey};
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

pub mod canonical;
pub mod pages;
/// The saved reports' records (`saved-reports.ts`, 4457d) — pure, the web keeps IndexedDB.
pub mod saved;
pub mod send;
pub mod share;
pub mod tickets;

use crate::jsv::jv::{type_error, Jv};
use crate::jsv::wire;

/// What a person's quick report takes along by default (3384): a copy for
/// them („Für mich speichern") and the 5 messages before a reported one
/// („Nachrichten davor mitschicken"), both on.
const SETTINGS_DEFAULTS: (bool, bool) = (true, true);

/// The reports part of card 0's module: what lives only while the app runs.
#[derive(Debug, Default)]
pub struct Reports {
    /// 3295m — the request a tap on „Neue Antwort vom Support" opens; the
    /// help screen takes it once it opened the thread.
    pending_thread: Option<String>,
    /// 3400u — when a node's ask for the page was last answered, per house.
    ask: pages::AskPause,
}

/// `{"op": "<camelCase name>", …members}` — read by hand ([`wire`]).
#[derive(Debug, Clone)]
pub enum ReportsAction {
    /// `saveReportSettings(patch)` — `patch` as JSON text; `None` is `undefined`.
    SettingsSave { patch: Option<String> },
    /// `recordSupportTicket(ticket, text, opts)` — `text` and `opts` as JSON
    /// text; `None` is `undefined`.
    TicketRecord { ticket: String, text: Option<String>, opts: Option<String> },
    /// `recordReportTicket(ticket, name, issue)`.
    TicketReport { ticket: String, name: Option<String>, issue: Option<String> },
    /// `recordSupportFollowup(ticket, text, at)`; `at` absent is now.
    TicketFollowup { ticket: String, text: Option<String>, at: Option<String> },
    /// `markSupportTicketRead`.
    TicketRead { ticket: String },
    /// `markSupportTicketDone(ticket, at)`; `at` absent is now.
    TicketDone { ticket: String, at: Option<String> },
    /// `hideSupportTicket`.
    TicketHide { ticket: String },
    /// The middle of `fetchSupportAnswers`: the server's body (JSON text) read
    /// as answers, merged into the list and stored. Answers `tickets` (for the
    /// receipt; empty: nothing was stored) and `neu`.
    Answers { raw: String },
    /// `requestSupportThread`.
    ThreadRequest { ticket: Option<String> },
    /// `takeSupportThread`.
    ThreadTake,
    /// `storePageReport(rep)` — the report as JSON text.
    PageStore { report: String },
    /// 3400u: a node asked for the page — should it go out now?
    PageAsk { space: String },
    /// 6097m (native; the web keeps `setReportsPin` in reports-pin.ts): the
    /// PIN for „Weitere Anliegen" set — six digits or more, else `ret` false
    /// and nothing stored. Only its check value is kept, never the digits.
    #[cfg(not(target_arch = "wasm32"))]
    PinSet { pin: String },
    /// 6097m (native, `clearReportsPin`): the PIN goes, the place opens without one.
    #[cfg(not(target_arch = "wasm32"))]
    PinClear,
    /// 6097n (native; the web keeps saved-reports.ts over IndexedDB): keep a
    /// report — `input` as for `saved` `new`, or as for `saved` `page` where it
    /// carries a `report` of a house's page (4478eo; JSON text, the platform
    /// draws `id`), `now` is the core's clock. Answers the kept record (JSON text),
    /// null when the store refused.
    #[cfg(not(target_arch = "wasm32"))]
    KeptSave { input: String },
    /// 6097n: „Löschen" — the kept report `id` is gone from this device.
    #[cfg(not(target_arch = "wasm32"))]
    KeptDelete { id: String },
    /// 6238b (native, `ensureSavedReportProof`'s first half): the kept
    /// report `id` takes the device's signed proof — `signed` as JSON text
    /// `{fingerprint, deviceId, signature}` — unless it carries one already
    /// (`saved` `proofFresh`). Answers the record (JSON text), null when it is gone.
    #[cfg(not(target_arch = "wasm32"))]
    KeptProof { id: String, signed: String },
    /// 6238b: our confirmation of the kept report `id` — `confirmation` as
    /// JSON text `{confirmedAt, alId}` for the proof over `fingerprint`
    /// (`saved` `proofConfirm`). Answers the record (JSON text), null when it
    /// is gone or its proof names another fingerprint.
    #[cfg(not(target_arch = "wasm32"))]
    KeptConfirm { id: String, fingerprint: String, confirmation: String },
    /// 4478eo (native, `markSavedReportSent`): the kept report `id` went out
    /// now, `ticket` (JSON text) its ticket or null. Answers the record (JSON
    /// text), null when it is gone.
    #[cfg(not(target_arch = "wasm32"))]
    KeptSent { id: String, ticket: String },
}

/// What a reports action answers. `event`: the web fires the event of what
/// changed (`aregoland-report-settings-changed`,
/// `aregoland-support-tickets-changed`, `aregoland-page-reports-changed`).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ReportsDone {
    pub ret: Value,
    pub event: bool,
}

impl ReportsDone {
    fn quiet(ret: Value) -> ReportsDone {
        ReportsDone { ret, event: false }
    }
}

/// `{"q": "<camelCase name>", …members}` — read by hand ([`wire`]).
#[derive(Debug, Clone)]
pub enum ReportsQuery {
    /// `loadReportSettings`.
    Settings,
    /// `loadSupportTickets` (JSON text).
    Tickets,
    /// `loadReportTickets` (JSON text).
    ReportTickets,
    /// `unreadSupportCount(list)` — `list` as JSON text; absent: the support list.
    Unread { list: Option<String> },
    /// `supportTicketStatus(t)` — the ticket as JSON text.
    Status { ticket: String },
    /// `latestSupportAnswer(t)` (JSON text).
    Latest { ticket: String },
    /// `supportWaitingSince(t)` (JSON text; `null` is `undefined`).
    WaitingSince { ticket: String },
    /// `readAnswers(raw)` (JSON text in and out).
    ReadAnswers { raw: String },
    /// `mergeAnswers(list, answers)` — both JSON text; answers
    /// `{list: <JSON text>, neu, neuTickets}`.
    Merge { list: String, answers: String },
    /// What the server's reply makes of a list (7237): answers sorted in, the
    /// requests finished without one done; `{list: <JSON text>, held}`.
    Close { list: String, raw: String },
    /// `peekSupportThread`.
    Thread,
    /// `checkSupportFiles`.
    CheckFiles { files: Vec<send::FileInfo> },
    /// `supportResultFromResponse(status, error, ticket, missing, issue)` —
    /// the rest as JSON text `{error, ticket, missing, issue}`.
    SendResult { status: f64, rest: String },
    /// `supportDoneResult(status, error)` — `error` as JSON text.
    DoneResult { status: f64, error: Option<String> },
    /// `reportCanonical` and `reportFingerprint` — the report as JSON text.
    Canonical { input: String },
    /// `reportProofSignedString`.
    ProofString { device_id: String, fingerprint: String },
    /// `reportMediaName(n, item)` — `{n, mime, fileName, blobType}` as JSON text.
    MediaName { args: String },
    /// `readFounderPageReport(spaceId, nodeId, raw)` (JSON text; `null` is no form).
    FounderReport { space: String, node: String, raw: Option<String> },
    /// `loadPageReports(spaceId)` (JSON text).
    PageReports { space: String },
    /// The limits of support and reports, as one table.
    Limits,
    /// A saved report's records (`saved-reports.ts`, 4457d) — `input` as JSON text.
    Saved { op: String, input: String },
    /// 4457ae: the chat report's sending rules — `op` and its input as JSON text (`send::send_query`).
    Send { op: String, input: String },
    /// 4457af: the files of a kept report — `op` and its input as JSON text (`share::query`).
    Share { op: String, input: String },
    /// 6097m (native, `hasReportsPin`): whether a PIN stands in front of „Weitere Anliegen".
    #[cfg(not(target_arch = "wasm32"))]
    PinStands,
    /// 6097m (native, `verifyReportsPin`): whether `pin` opens it; false without a PIN.
    #[cfg(not(target_arch = "wasm32"))]
    PinVerify { pin: String },
    /// 6097n (native, `listSavedReports`): the kept reports, newest first (JSON text).
    #[cfg(not(target_arch = "wasm32"))]
    KeptList,
    /// 6097n (native, `getSavedReport`): one kept report (JSON text), null when there is none.
    #[cfg(not(target_arch = "wasm32"))]
    KeptGet { id: String },
    /// 6238b (native, `ensureSavedReportProof`): what the kept report `id`
    /// needs for its proof. `{proof}` when it carries one (`proof.confirmedAt`
    /// null: our confirmation is still to be asked); else `{proof: null,
    /// fingerprint, sign}` — the fingerprint over target, reasons, note and its
    /// messages, and the string `deviceId` signs (`reportProofSignedString`).
    /// A report whose messages keep media gets no fingerprint here
    /// (`fingerprint: null`): the media's SHA-256 is the platform's. Null
    /// when the report is gone.
    #[cfg(not(target_arch = "wasm32"))]
    KeptProofAsk { id: String, device_id: String },
}

impl<'de> Deserialize<'de> for ReportsAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        ReportsAction::read(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

impl ReportsAction {
    fn read(v: Value) -> Result<ReportsAction, String> {
        let (op, mut m) = wire::Members::tagged(v, "op", "reports action")?;
        let a = match op.as_str() {
            "settingsSave" => ReportsAction::SettingsSave { patch: m.opt_string("patch")? },
            "ticketRecord" => ReportsAction::TicketRecord { ticket: m.string("ticket")?, text: m.opt_string("text")?, opts: m.opt_string("opts")? },
            "ticketReport" => ReportsAction::TicketReport { ticket: m.string("ticket")?, name: m.opt_string("name")?, issue: m.opt_string("issue")? },
            "ticketFollowup" => ReportsAction::TicketFollowup { ticket: m.string("ticket")?, text: m.opt_string("text")?, at: m.opt_string("at")? },
            "ticketRead" => ReportsAction::TicketRead { ticket: m.string("ticket")? },
            "ticketDone" => ReportsAction::TicketDone { ticket: m.string("ticket")?, at: m.opt_string("at")? },
            "ticketHide" => ReportsAction::TicketHide { ticket: m.string("ticket")? },
            "answers" => ReportsAction::Answers { raw: m.string("raw")? },
            "threadRequest" => ReportsAction::ThreadRequest { ticket: m.opt_string("ticket")? },
            "threadTake" => ReportsAction::ThreadTake,
            "pageStore" => ReportsAction::PageStore { report: m.string("report")? },
            "pageAsk" => ReportsAction::PageAsk { space: m.string("space")? },
            #[cfg(not(target_arch = "wasm32"))]
            "pinSet" => ReportsAction::PinSet { pin: m.string("pin")? },
            #[cfg(not(target_arch = "wasm32"))]
            "pinClear" => ReportsAction::PinClear,
            #[cfg(not(target_arch = "wasm32"))]
            "keptSave" => ReportsAction::KeptSave { input: m.string("input")? },
            #[cfg(not(target_arch = "wasm32"))]
            "keptDelete" => ReportsAction::KeptDelete { id: m.string("id")? },
            #[cfg(not(target_arch = "wasm32"))]
            "keptProof" => ReportsAction::KeptProof { id: m.string("id")?, signed: m.string("signed")? },
            #[cfg(not(target_arch = "wasm32"))]
            "keptConfirm" => ReportsAction::KeptConfirm { id: m.string("id")?, fingerprint: m.string("fingerprint")?, confirmation: m.string("confirmation")? },
            #[cfg(not(target_arch = "wasm32"))]
            "keptSent" => ReportsAction::KeptSent { id: m.string("id")?, ticket: m.string("ticket")? },
            other => return Err(format!("reports action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl<'de> Deserialize<'de> for ReportsQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        ReportsQuery::read(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

impl ReportsQuery {
    fn read(v: Value) -> Result<ReportsQuery, String> {
        let (q, mut m) = wire::Members::tagged(v, "q", "reports query")?;
        let a = match q.as_str() {
            "settings" => ReportsQuery::Settings,
            "tickets" => ReportsQuery::Tickets,
            "reportTickets" => ReportsQuery::ReportTickets,
            "unread" => ReportsQuery::Unread { list: m.opt_string("list")? },
            "status" => ReportsQuery::Status { ticket: m.string("ticket")? },
            "latest" => ReportsQuery::Latest { ticket: m.string("ticket")? },
            "waitingSince" => ReportsQuery::WaitingSince { ticket: m.string("ticket")? },
            "readAnswers" => ReportsQuery::ReadAnswers { raw: m.string("raw")? },
            "merge" => ReportsQuery::Merge { list: m.string("list")?, answers: m.string("answers")? },
            "close" => ReportsQuery::Close { list: m.string("list")?, raw: m.string("raw")? },
            "thread" => ReportsQuery::Thread,
            "checkFiles" => ReportsQuery::CheckFiles { files: m.list("files")?.into_iter().map(send::FileInfo::read).collect::<Result<_, _>>()? },
            "sendResult" => ReportsQuery::SendResult { status: m.number("status")?, rest: m.string("rest")? },
            "doneResult" => ReportsQuery::DoneResult { status: m.number("status")?, error: m.opt_string("error")? },
            "canonical" => ReportsQuery::Canonical { input: m.string("input")? },
            "proofString" => ReportsQuery::ProofString { device_id: m.string("deviceId")?, fingerprint: m.string("fingerprint")? },
            "mediaName" => ReportsQuery::MediaName { args: m.string("args")? },
            "founderReport" => ReportsQuery::FounderReport { space: m.string("space")?, node: m.string("node")?, raw: m.opt_string("raw")? },
            "pageReports" => ReportsQuery::PageReports { space: m.string("space")? },
            "limits" => ReportsQuery::Limits,
            "saved" => ReportsQuery::Saved { op: m.string("op")?, input: m.string("input")? },
            "send" => ReportsQuery::Send { op: m.string("op")?, input: m.string("input")? },
            "share" => ReportsQuery::Share { op: m.string("op")?, input: m.string("input")? },
            #[cfg(not(target_arch = "wasm32"))]
            "pinStands" => ReportsQuery::PinStands,
            #[cfg(not(target_arch = "wasm32"))]
            "pinVerify" => ReportsQuery::PinVerify { pin: m.string("pin")? },
            #[cfg(not(target_arch = "wasm32"))]
            "keptList" => ReportsQuery::KeptList,
            #[cfg(not(target_arch = "wasm32"))]
            "keptGet" => ReportsQuery::KeptGet { id: m.string("id")? },
            #[cfg(not(target_arch = "wasm32"))]
            "keptProofAsk" => ReportsQuery::KeptProofAsk { id: m.string("id")?, device_id: m.string("deviceId")? },
            other => return Err(format!("reports query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// Everything the reports part shows.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportsRead {
    pub settings: Value,
    /// The support list as JSON text.
    pub tickets: String,
    /// The report tickets as JSON text.
    pub report_tickets: String,
    pub unread: usize,
    pub thread: Option<String>,
}

// ── reading the store ───────────────────────────────────────────────────────

fn text(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// JSON text the web handed in. It came from `JSON.stringify`, so it parses;
/// anything else is a broken call.
fn arg(t: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format(format!("reports: no JSON: {t}")))
}

fn opt_arg(t: &Option<String>) -> Result<Option<Jv>, CoreError> {
    t.as_deref().map(arg).transpose()
}

/// The PIN record in front of „Weitere Anliegen" (`aregoland_reports_pin`); an unreadable one is none.
#[cfg(not(target_arch = "wasm32"))]
fn reports_pin(cx: &Context) -> Option<crate::formats::pins::PinRecord> {
    crate::formats::pins::PinRecord::parse_reports_pin(&text(cx, &keys::AREGOLAND_REPORTS_PIN)?)
}

/// The kept reports of the native app (`aregoland_kept_reports`, sealed in the
/// profile store); an unreadable list is none.
#[cfg(not(target_arch = "wasm32"))]
fn kept_list(cx: &Context) -> Vec<Jv> {
    text(cx, &keys::AREGOLAND_KEPT_REPORTS).and_then(|t| Jv::parse(&t)).and_then(|v| v.iterate().ok()).unwrap_or_default()
}

/// Stores the list; an empty one leaves no record behind.
#[cfg(not(target_arch = "wasm32"))]
fn kept_store(cx: &Context, list: Vec<Jv>) -> bool {
    if list.is_empty() {
        return cx.store.remove(&keys::AREGOLAND_KEPT_REPORTS).is_ok();
    }
    cx.store.put(&keys::AREGOLAND_KEPT_REPORTS, Jv::Arr(list).text().as_bytes()).is_ok()
}

#[cfg(not(target_arch = "wasm32"))]
fn kept_is(r: &Jv, id: &str) -> bool {
    r.get("id").is_some_and(|v| v.is_str(id))
}

/// One `saved` answer that is a record as JSON text, read back.
#[cfg(not(target_arch = "wasm32"))]
fn saved_record(op: &str, input: JsObject<Jv>) -> Result<Jv, CoreError> {
    saved::query(op, &Jv::Obj(input).text())?
        .as_str()
        .and_then(Jv::parse)
        .ok_or_else(|| CoreError::Format(format!("reports: saved {op} gave no record")))
}

/// 6238b: changes the kept report `id` by `f` (None: leave it) and stores the
/// list; answers the record as it stands then, null when it is gone or the
/// store refused.
#[cfg(not(target_arch = "wasm32"))]
fn kept_change(cx: &Context, id: &str, f: impl FnOnce(&Jv) -> Result<Option<Jv>, CoreError>) -> Result<ReportsDone, CoreError> {
    let mut list = kept_list(cx);
    let Some(at) = list.iter().position(|r| kept_is(r, id)) else {
        return Ok(ReportsDone { ret: Value::Null, event: false });
    };
    let Some(next) = f(&list[at])? else {
        return Ok(ReportsDone { ret: Value::Null, event: false });
    };
    list[at] = next.clone();
    let ret = if kept_store(cx, list) { json!(next.text()) } else { Value::Null };
    Ok(ReportsDone { ret, event: true })
}

/// 6238b: `KeptProofAsk` for one kept record.
#[cfg(not(target_arch = "wasm32"))]
fn kept_proof_ask(r: &Jv, device_id: &str) -> Result<Value, CoreError> {
    if let Some(p) = r.get("proof").filter(|p| p.truthy()) {
        return Ok(json!({ "proof": serde_json::from_str::<Value>(&p.text()).unwrap_or(Value::Null) }));
    }
    let asked = |c: &str| {
        let fp = canonical::fingerprint_of(c);
        json!({ "proof": Value::Null, "sign": canonical::proof_signed_string(device_id, &fp), "fingerprint": fp })
    };
    // 4478eo: a house's page has its own form (`fingerprintOf`).
    if let Some(report) = r.get("page").and_then(|p| p.get("report")).filter(|p| p.truthy()) {
        return Ok(asked(&crate::page_report::report_canonical(report)?));
    }
    let messages = r.get("messages").cloned().unwrap_or(Jv::Arr(Vec::new()));
    let with_media = messages.iterate().unwrap_or_default().iter().any(|m| m.get("media").is_some_and(Jv::truthy));
    if with_media {
        return Ok(json!({ "proof": Value::Null, "fingerprint": Value::Null, "sign": Value::Null }));
    }
    let mut i = Jv::obj();
    i.set("report", r.clone());
    let items = saved::query("items", &Jv::Obj(i).text())?;
    let mut input = Jv::obj();
    for k in ["target", "reasons", "note"] {
        input.set(k, r.get(k).cloned().unwrap_or(Jv::Null));
    }
    // `savedReportItems` without media: each shell's `item`, read back.
    let shells = items.as_array().cloned().unwrap_or_default();
    let items: Vec<Jv> = shells.iter().filter_map(|s| s.get("item").and_then(Value::as_str).and_then(Jv::parse)).collect();
    input.set("items", Jv::Arr(items));
    Ok(asked(&canonical::canonical(&Jv::Obj(input))?))
}

fn page_key(space: &str) -> LocalKey {
    families::AREGOLAND_PAGE_REPORTS_.key(space)
}

impl Reports {
    /// `loadReportSettings`: each setting as stored when it is a boolean,
    /// else its default; an unreadable record is the defaults.
    pub fn settings(&self, cx: &Context) -> JsObject<Jv> {
        let v = Jv::parse(&text(cx, &keys::AREGOLAND_REPORT_SETTINGS).unwrap_or_else(|| "null".into()));
        let pick = |k: &str, d: bool| match v.as_ref().and_then(|v| v.get(k)) {
            Some(Jv::Bool(b)) => *b,
            _ => d,
        };
        let mut o = JsObject::new();
        o.set("keepCopy", Jv::Bool(pick("keepCopy", SETTINGS_DEFAULTS.0)));
        o.set("sendEarlier", Jv::Bool(pick("sendEarlier", SETTINGS_DEFAULTS.1)));
        o
    }

    fn all_tickets(&self, cx: &Context) -> Vec<Jv> {
        tickets::read_list(text(cx, &keys::AREGOLAND_SUPPORT_TICKETS).as_deref())
    }

    /// `save`: the newest `TICKETS_MAX` stored; the web fires its event
    /// whether the store took it or not.
    fn save_tickets(&self, cx: &Context, list: &[Jv]) -> ReportsDone {
        let _ = cx.store.put(&keys::AREGOLAND_SUPPORT_TICKETS, tickets::list_text(list).as_bytes());
        ReportsDone { ret: Value::Null, event: true }
    }

    fn changed(&self, cx: &Context, next: Option<Vec<Jv>>) -> ReportsDone {
        match next {
            Some(list) => self.save_tickets(cx, &list),
            None => ReportsDone::quiet(Value::Null),
        }
    }

    fn page_list(&self, cx: &Context, space: &str) -> Vec<Jv> {
        pages::read_list(text(cx, &page_key(space)).as_deref())
    }

    pub fn read(&self, cx: &Context) -> ReportsRead {
        let all = self.all_tickets(cx);
        let support = tickets::support_list(&all);
        ReportsRead {
            settings: Jv::Obj(self.settings(cx)).to_value(),
            tickets: Jv::Arr(support.clone()).text(),
            report_tickets: Jv::Arr(tickets::report_list(&all)).text(),
            unread: tickets::unread_count(&support).unwrap_or(0),
            thread: self.pending_thread.clone(),
        }
    }

    pub fn query(&self, cx: &Context, q: ReportsQuery) -> Result<Value, CoreError> {
        Ok(match q {
            ReportsQuery::Settings => Jv::Obj(self.settings(cx)).to_value(),
            #[cfg(not(target_arch = "wasm32"))]
            ReportsQuery::PinStands => json!(reports_pin(cx).is_some()),
            #[cfg(not(target_arch = "wasm32"))]
            ReportsQuery::PinVerify { pin } => json!(reports_pin(cx).is_some_and(|r| r.verify(&pin))),
            #[cfg(not(target_arch = "wasm32"))]
            ReportsQuery::KeptList => {
                let mut input = Jv::obj();
                input.set("list", Jv::Arr(kept_list(cx)));
                saved::query("sort", &Jv::Obj(input).text())?
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsQuery::KeptGet { id } => match kept_list(cx).into_iter().find(|r| kept_is(r, &id)) {
                Some(r) => json!(r.text()),
                None => Value::Null,
            },
            #[cfg(not(target_arch = "wasm32"))]
            ReportsQuery::KeptProofAsk { id, device_id } => match kept_list(cx).into_iter().find(|r| kept_is(r, &id)) {
                Some(r) => kept_proof_ask(&r, &device_id)?,
                None => Value::Null,
            },
            ReportsQuery::Tickets => json!(Jv::Arr(tickets::support_list(&self.all_tickets(cx))).text()),
            ReportsQuery::ReportTickets => json!(Jv::Arr(tickets::report_list(&self.all_tickets(cx))).text()),
            ReportsQuery::Unread { list } => {
                let list = match list {
                    None => tickets::support_list(&self.all_tickets(cx)),
                    // `list.filter(…)`: anything but an array throws.
                    Some(l) => match arg(&l)? {
                        Jv::Arr(a) => a,
                        _ => return Err(type_error("list.filter is not a function")),
                    },
                };
                json!(tickets::unread_count(&list)?)
            }
            ReportsQuery::Status { ticket } => json!(tickets::status(&arg(&ticket)?)?),
            ReportsQuery::Latest { ticket } => json!(tickets::latest_answer(&arg(&ticket)?)?.text()),
            ReportsQuery::WaitingSince { ticket } => match tickets::waiting_since(&arg(&ticket)?)? {
                Some(v) => json!(v.text()),
                None => Value::Null,
            },
            ReportsQuery::ReadAnswers { raw } => json!(Jv::Arr(tickets::read_answers(&arg(&raw)?, cx.clock.now() as f64)?).text()),
            ReportsQuery::Merge { list, answers } => {
                let list = match arg(&list)? {
                    Jv::Arr(a) => a,
                    _ => return Err(type_error("list.map is not a function")),
                };
                let answers = arg(&answers)?.iterate()?;
                let (next, neu) = tickets::merge(&list, &answers)?;
                json!({ "list": Jv::Arr(next).text(), "neu": neu.len(), "neuTickets": Jv::Arr(neu).text() })
            }
            ReportsQuery::Close { list, raw } => {
                let now = cx.clock.now() as f64;
                let raw = arg(&raw)?;
                let (list, _) = tickets::merge(&tickets::read_list(Some(&list)), &tickets::read_answers(&raw, now)?)?;
                let (next, held) = tickets::close(list, &tickets::read_closed(&raw, now));
                json!({ "list": Jv::Arr(next).text(), "held": held.iter().map(Jv::to_value).collect::<Vec<_>>() })
            }
            ReportsQuery::Thread => json!(self.pending_thread),
            ReportsQuery::CheckFiles { files } => json!(send::check_files(&files)),
            ReportsQuery::SendResult { status, rest } => send::send_result(status, &arg(&rest)?),
            ReportsQuery::DoneResult { status, error } => send::done_result(status, opt_arg(&error)?.as_ref()),
            ReportsQuery::Canonical { input } => {
                let c = canonical::canonical(&arg(&input)?)?;
                json!({ "fingerprint": canonical::fingerprint_of(&c), "canonical": c })
            }
            ReportsQuery::ProofString { device_id, fingerprint } => json!(canonical::proof_signed_string(&device_id, &fingerprint)),
            ReportsQuery::MediaName { args } => json!(send::media_name(&arg(&args)?)?),
            ReportsQuery::FounderReport { space, node, raw } => {
                let raw = opt_arg(&raw)?.unwrap_or(Jv::Null);
                match pages::read_report(&space, &node, &raw) {
                    Some(r) => json!(r.text()),
                    None => Value::Null,
                }
            }
            ReportsQuery::PageReports { space } => json!(Jv::Arr(self.page_list(cx, &space)).text()),
            ReportsQuery::Limits => send::limits(),
            ReportsQuery::Saved { op, input } => saved::query(&op, &input)?,
            ReportsQuery::Send { op, input } => send::send_query(&op, &input)?,
            ReportsQuery::Share { op, input } => share::query(&op, &input)?,
        })
    }

    pub fn act(&mut self, cx: &Context, action: ReportsAction) -> Result<ReportsDone, CoreError> {
        let now = cx.clock.now() as f64;
        Ok(match action {
            ReportsAction::SettingsSave { patch } => {
                // `{ ...loadReportSettings(), ...patch }`
                let mut next = self.settings(cx);
                if let Some(p) = opt_arg(&patch)? {
                    for (k, v) in p.spread().iter() {
                        next.set(k, v.clone());
                    }
                }
                let ok = cx.store.put(&keys::AREGOLAND_REPORT_SETTINGS, Jv::Obj(next).text().as_bytes()).is_ok();
                ReportsDone { ret: json!(ok), event: true }
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::PinSet { pin } => {
                use crate::formats::pins::{PinRecord, REPORTS_PIN_ITERATIONS};
                let ok = match PinRecord::new(&pin, REPORTS_PIN_ITERATIONS) {
                    Ok(rec) => cx.store.put(&keys::AREGOLAND_REPORTS_PIN, rec.to_json().as_bytes()).is_ok(),
                    Err(_) => false,
                };
                ReportsDone::quiet(json!(ok))
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::PinClear => ReportsDone::quiet(json!(cx.store.remove(&keys::AREGOLAND_REPORTS_PIN).is_ok())),
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::KeptSave { input } => {
                let mut i = arg(&input)?.spread();
                i.set("now", Jv::Num(now));
                let rec = if i.get("report").is_some_and(Jv::truthy) {
                    saved_record("page", i)?
                } else {
                    let made = saved::query("new", &Jv::Obj(i).text())?;
                    made.get("report").and_then(Value::as_str).and_then(Jv::parse).ok_or_else(|| CoreError::Format("reports: kept report not made".into()))?
                };
                let mut list = kept_list(cx);
                list.push(rec.clone());
                let ret = if kept_store(cx, list) { json!(rec.text()) } else { Value::Null };
                ReportsDone { ret, event: true }
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::KeptDelete { id } => {
                let list: Vec<Jv> = kept_list(cx).into_iter().filter(|r| !kept_is(r, &id)).collect();
                ReportsDone { ret: json!(kept_store(cx, list)), event: true }
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::KeptProof { id, signed } => {
                let signed = arg(&signed)?;
                kept_change(cx, &id, |r| {
                    let mut i = Jv::obj();
                    i.set("report", r.clone());
                    i.set("signed", signed.clone());
                    saved_record("proofFresh", i).map(Some)
                })?
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::KeptConfirm { id, fingerprint, confirmation } => {
                let confirmation = arg(&confirmation)?;
                kept_change(cx, &id, |r| {
                    let Some(proof) = r.get("proof").filter(|p| p.get("fingerprint").is_some_and(|f| f.is_str(&fingerprint))) else {
                        return Ok(None);
                    };
                    let mut i = Jv::obj();
                    i.set("report", r.clone());
                    i.set("proof", proof.clone());
                    i.set("confirmation", confirmation.clone());
                    saved_record("proofConfirm", i).map(Some)
                })?
            }
            #[cfg(not(target_arch = "wasm32"))]
            ReportsAction::KeptSent { id, ticket } => {
                let ticket = arg(&ticket)?;
                kept_change(cx, &id, |r| {
                    let mut i = Jv::obj();
                    i.set("report", r.clone());
                    i.set("ticket", ticket.clone());
                    i.set("at", Jv::Num(now));
                    saved_record("sent", i).map(Some)
                })?
            }
            ReportsAction::TicketRecord { ticket, text, opts } => {
                // `const { files = [], … } = opts`: `null` can not be taken apart.
                let opts = opt_arg(&opts)?.unwrap_or_else(|| Jv::Obj(JsObject::new()));
                if matches!(opts, Jv::Null) {
                    return Err(type_error("Cannot destructure 'opts' as it is null."));
                }
                let given = |k: &str| opts.get(k).cloned();
                let o = tickets::RecordOpts { files: given("files"), diag: given("diag"), files_missing: given("filesMissing"), issue: given("issue") };
                let list = tickets::record(self.all_tickets(cx), &ticket, opt_arg(&text)?, o, now)?;
                self.save_tickets(cx, &list)
            }
            ReportsAction::TicketReport { ticket, name, issue } => {
                let list = tickets::record_report(self.all_tickets(cx), &ticket, opt_arg(&name)?, opt_arg(&issue)?, now);
                self.save_tickets(cx, &list)
            }
            ReportsAction::TicketFollowup { ticket, text, at } => {
                let at = opt_arg(&at)?.unwrap_or(Jv::Num(now));
                let text = opt_arg(&text)?;
                let next = tickets::change(self.all_tickets(cx), &ticket, |t| tickets::followup_edit(t, text.as_ref(), &at))?;
                self.changed(cx, next)
            }
            ReportsAction::TicketRead { ticket } => {
                let next = tickets::mark_read(self.all_tickets(cx), &ticket)?;
                self.changed(cx, next)
            }
            ReportsAction::TicketDone { ticket, at } => {
                let at = opt_arg(&at)?.unwrap_or(Jv::Num(now));
                let next = tickets::change(self.all_tickets(cx), &ticket, |t| Ok(tickets::done_edit(t, &at)))?;
                self.changed(cx, next)
            }
            ReportsAction::TicketHide { ticket } => {
                let next = tickets::change(self.all_tickets(cx), &ticket, |t| Ok(tickets::hide_edit(t)))?;
                self.changed(cx, next)
            }
            ReportsAction::Answers { raw } => {
                let raw = arg(&raw)?;
                let answers = tickets::read_answers(&raw, now)?;
                let (list, neu) = tickets::merge(&self.all_tickets(cx), &answers)?;
                // 7237: finished without an answer — done here too, confirmed like an answer.
                let (list, closed) = tickets::close(list, &tickets::read_closed(&raw, now));
                if answers.is_empty() && closed.is_empty() {
                    return Ok(ReportsDone::quiet(json!({ "tickets": [], "neu": [] })));
                }
                let mut done = self.save_tickets(cx, &list);
                done.ret = json!({
                    "tickets": tickets::answer_tickets(&answers).iter().chain(&closed).map(Jv::to_value).collect::<Vec<_>>(),
                    "neu": neu.iter().map(Jv::to_value).collect::<Vec<_>>(),
                });
                done
            }
            ReportsAction::ThreadRequest { ticket } => {
                self.pending_thread = ticket;
                ReportsDone::quiet(Value::Null)
            }
            ReportsAction::ThreadTake => ReportsDone::quiet(json!(self.pending_thread.take())),
            ReportsAction::PageStore { report } => {
                let rep = arg(&report)?;
                let key = page_key(&pages::space_of(&rep));
                let list = pages::read_list(text(cx, &key).as_deref());
                match pages::store(list, rep)? {
                    None => ReportsDone::quiet(json!(false)),
                    Some(next) => {
                        // `writeLocalList`: never empty here (the new one is in it).
                        let _ = cx.store.put(&key, Jv::Arr(next).text().as_bytes());
                        ReportsDone { ret: json!(true), event: true }
                    }
                }
            }
            ReportsAction::PageAsk { space } => ReportsDone::quiet(json!(self.ask.ask(&space, cx.clock.now()))),
        })
    }
}
