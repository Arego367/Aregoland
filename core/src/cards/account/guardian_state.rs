//! Card 2, guardian side part 4c (3900am, N2 3642o): what a child device
//! holds of its guardians and reports back to every guardian device — the web
//! app's `child-guardian-state.ts` before it ran on the core.
//!
//! * **The child's state** `aregoland_child_guardian_state`: only what a
//!   guardian sent and the child adopted after a checked signature — the
//!   profile a guardian set (eight fields), each setting, each grant and
//!   revocation; newest wins per entry, a stamp in the future counts at most
//!   five minutes ahead (a wrong clock or a co-guardian on purpose cannot
//!   freeze a value); read from every shape.
//! * **The one-time move** of what guardians set before 1707
//!   (`aregoland_child_guardian_state_migrated`): settings with a guardian
//!   lock record, at the lock's time, with the value that holds here (handed
//!   in by the web, which reads the other cards' stores); grants marked
//!   guardian-approved whose contact is still there, at the ledger's time.
//!   Never the profile (what the child set itself cannot be told apart).
//! * **The report**: the signed body `{child_id, sent_at, state}` under the
//!   domain `aregoland-child-guardian-state:v1:` and the plaintext that is
//!   sealed per guardian device.
//! * **The admission** of an opened report at the guardian: signed by exactly
//!   this child device — its known key, or else a carried key that certifies
//!   the child's id —, the id in the signed body the one in the frame, the
//!   state read from every shape; and the plan of adopting it — which profile
//!   fields and the name they give the contact, which settings and grants
//!   (each with a real time, never a grant about the child itself).
//! * **The legacy profile report** a guardian device sends when a child
//!   reports no profile (the stored profile's set fields, its time or the
//!   earliest one, `reportOnly`).
//!
//! The web keeps the timers, who the guardian devices are and their keys,
//! sealing and opening, the relay, and carrying the adoption out in the other
//! cards' stores (the mirror, the grants, the child profiles, the outbox).
//!
//! 4456ar adds what the web still decided: the legacy value of each category
//! on this child device and which approvals move, when a report goes (coalesce,
//! the minimum gap), who may report and the empty state, the pull's answer,
//! targets and frame, and the legacy profile report's gate (a linked child
//! under 12, no real delivery waiting).

use serde_json::{json, Value};

use crate::cards::account::cert;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const PROFILE_FIELDS: [&str; 8] = ["firstName", "lastName", "nickname", "status", "addresses", "socialLinks", "contactEntries", "avatarBase64"];
const DOMAIN: &str = "aregoland-child-guardian-state:v1:";
/// TS `FUTURE_SKEW_MS`.
const FUTURE_SKEW_MS: f64 = 5.0 * 60_000.0;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `loadChildGuardianState`, as JSON text.
    State,
    /// TS `isGuardianProfileOutdated`.
    Outdated { at: String },
    /// TS `holdsGuardianProfile`.
    Holds,
    /// What the legacy move needs: `{skip}` (`done`, `none` — not a child or no
    /// guardian —, `self`) or `{settings: [{kategorie, at}]}` whose values the
    /// web reads.
    MigrateNeeds { child: bool, guardians: usize, self_determined: bool },
    /// The report's signed body: `{empty, body, data}`.
    Body { child: String, sent_at: String },
    /// The plaintext sealed per guardian device (`jwk` as JSON text).
    Sealed { body: String, sig: String, jwk: Option<String> },
    /// The admission of an opened report (`outer` the opened plaintext, `known`
    /// the child's known key as JSON text): `{reason}` or `{state}`.
    Admit { child: String, outer: String, known: Option<String> },
    /// What adopting an admitted state does (`state` as JSON text).
    AdoptPlan { child: String, state: String },
    /// The legacy profile report from a stored profile (JSON text): `{body, at}` or null.
    ReportBody { stored: String },
    /// 4456ar — the rules the web kept. The legacy value of one category on this
    /// child device, as it is delivered: `{value}` (`null` = none) or `{ask}` for
    /// what other parts hold (`rewards`, `quiet`, `visible`, each as the web reads it).
    LegacyPayload { kategorie: String, at: String, rewards: Option<String>, quiet: Option<String>, visible: Option<Value> },
    /// The approvals that move: only those whose contact is still there (text).
    LegacyContacts { approved: Vec<String>, contacts: String, subjects: Value },
    /// When a report goes: `{ignore, wait}`.
    Schedule { reason: String, armed: bool, last: f64, now: f64 },
    /// Who may report at all.
    Open { child: String, is_child: bool, guardians: f64 },
    /// An empty state goes only as the answer to a pull.
    EmptyStop { child: String, answer_empty: bool },
    /// A guardian's pull is answered only for THIS child device.
    PullAnswered { child_id: Value, me: String, is_child: bool },
    /// Every linked child device, once.
    PullTargets,
    /// The pull as it travels (text).
    PullFrame { child: String, pull_id: String },
    /// 1707: the row a legacy profile report goes for (a linked child under 12), or `null`.
    ResendRow { child: String },
    /// 1707: a real profile delivery or a report still waits for this device.
    ResendHeld { child: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `recordGuardianProfile` (`profile` as JSON text): `{ok, send}`.
    RecordProfile { profile: String, at: String },
    /// TS `recordGuardianSetting`: `{send}`.
    RecordSetting { kategorie: String, payload: String, at: String },
    /// TS `recordGuardianContact`: `{send}`.
    /// `fresh`: the contact is new on this child device — an answer it gave before counts no more.
    RecordContact { contact: String, granted: bool, at: String, name: Option<String>, jwk: Option<String>, fresh: bool },
    /// 6682: what the released person answered to this child's contact request
    /// (`waiting`, `off`, `accepted`): `{send}` — true when the state changed.
    /// 6682x: `now` is kept as `askedAt` with a `waiting`; `anew` = asked
    /// again, the guardian's seven days start over.
    ContactAnswer { contact: String, answer: String, now: f64, anew: bool },
    /// TS `clearChildGuardianState`.
    Clear,
    /// The legacy move with what the web read: `settings` per category the
    /// value or null, `contacts` the approved ones still there.
    Migrate { child: bool, guardians: usize, self_determined: bool, settings: Value, contacts: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian state question")?;
        Ok(match q.as_str() {
            "state" => Query::State,
            "outdated" => Query::Outdated { at: m.string("at")? },
            "holds" => Query::Holds,
            "migrateNeeds" => Query::MigrateNeeds { child: m.bool("child")?, guardians: count(&mut m)?, self_determined: m.bool("selfDetermined")? },
            "body" => Query::Body { child: m.string("child")?, sent_at: m.string("sentAt")? },
            "sealed" => Query::Sealed { body: m.string("body")?, sig: m.string("sig")?, jwk: m.opt_string("jwk")? },
            "admit" => Query::Admit { child: m.string("child")?, outer: m.string("outer")?, known: m.opt_string("known")? },
            "adoptPlan" => Query::AdoptPlan { child: m.string("child")?, state: m.string("state")? },
            "reportBody" => Query::ReportBody { stored: m.string("stored")? },
            "legacyPayload" => Query::LegacyPayload { kategorie: m.string("kategorie")?, at: m.string("at")?, rewards: m.opt_string("rewards")?, quiet: m.opt_string("quiet")?, visible: m.opt_value("visible")? },
            "legacyContacts" => Query::LegacyContacts { approved: m.strings("approved")?, contacts: m.string("contacts")?, subjects: m.required("subjects")? },
            "schedule" => Query::Schedule { reason: m.string("reason")?, armed: m.bool("armed")?, last: m.number("last")?, now: m.number("now")? },
            "open" => Query::Open { child: m.string("child")?, is_child: m.bool("isChild")?, guardians: m.number("guardians")? },
            "emptyStop" => Query::EmptyStop { child: m.string("child")?, answer_empty: m.bool("answerEmpty")? },
            "pullAnswered" => Query::PullAnswered { child_id: m.opt_value("childId")?.unwrap_or(Value::Null), me: m.string("me")?, is_child: m.bool("isChild")? },
            "pullTargets" => Query::PullTargets,
            "pullFrame" => Query::PullFrame { child: m.string("child")?, pull_id: m.string("pullId")? },
            "resendRow" => Query::ResendRow { child: m.string("child")? },
            "resendHeld" => Query::ResendHeld { child: m.string("child")? },
            other => return Err(format!("guardian state question: unknown variant `{other}`")),
        })
    }
}

fn count(m: &mut Members) -> Result<usize, String> {
    m.value("guardians").and_then(|v| v.as_u64()).map(|n| n as usize).ok_or_else(|| "guardian state: `guardians` is no count".into())
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian state action")?;
        Ok(match op.as_str() {
            "recordProfile" => Action::RecordProfile { profile: m.string("profile")?, at: m.string("at")? },
            "recordSetting" => Action::RecordSetting { kategorie: m.string("kategorie")?, payload: m.string("payload")?, at: m.string("at")? },
            "recordContact" => Action::RecordContact { contact: m.string("contact")?, granted: m.bool("granted")?, at: m.string("at")?, name: m.opt_string("name")?, jwk: m.opt_string("jwk")?, fresh: m.opt_value("fresh")? == Some(Value::Bool(true)) },
            "contactAnswer" => Action::ContactAnswer { contact: m.string("contact")?, answer: m.string("answer")?, now: m.number("now")?, anew: m.opt_value("anew")? == Some(Value::Bool(true)) },
            "clear" => Action::Clear,
            "migrate" => Action::Migrate {
                child: m.bool("child")?,
                guardians: count(&mut m)?,
                self_determined: m.bool("selfDetermined")?,
                settings: m.value("settings").unwrap_or(Value::Null),
                contacts: m.string("contacts")?,
            },
            other => return Err(format!("guardian state action: unknown variant `{other}`")),
        })
    }
}

// ── times ───────────────────────────────────────────────────────────────────

fn parse(s: &str) -> Option<f64> {
    crate::js::parse_iso(s).map(|ms| ms as f64)
}

/// TS `validIso`.
fn valid(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if parse(&lossy(s)).is_some())
}

/// TS `tsMs`: `Date.parse`, clamped at now + the skew; 0 for no time.
fn ts(cx: &Context, v: Option<&Jv>) -> f64 {
    let ms = match v {
        Some(Jv::Str(s)) if !s.is_empty() => parse(&lossy(s)),
        _ => None,
    };
    ms.map_or(0.0, |n| n.min(cx.clock.now() as f64 + FUTURE_SKEW_MS))
}

fn ts_text(cx: &Context, s: &str) -> f64 {
    ts(cx, Some(&Jv::s(s)))
}

// ── the store ───────────────────────────────────────────────────────────────

fn raw(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

fn is_obj(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_) | Jv::Arr(_)))
}

/// The state as `loadChildGuardianState` builds it: `(profile, settings, contacts)`.
struct State {
    profile: Option<Jv>,
    settings: Jv,
    contacts: Jv,
}

/// `v && typeof v === "object" ? v : {}` — an array stays an array.
fn as_map(v: Option<&Jv>) -> Jv {
    match v {
        Some(x @ (Jv::Obj(_) | Jv::Arr(_))) => x.clone(),
        _ => Jv::Obj(Jv::obj()),
    }
}

/// `Object.keys(v)` of an object or an array (the indices).
fn entries(v: &Jv) -> Vec<(String, Jv)> {
    match v {
        Jv::Obj(o) => o.keys().map(|k| (k.to_string(), o.get(k).unwrap().clone())).collect(),
        Jv::Arr(a) => a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect(),
        _ => Vec::new(),
    }
}

/// `v[k]`.
fn entry(v: &Jv, k: &str) -> Option<Jv> {
    match v {
        Jv::Obj(o) => o.get(k).cloned(),
        Jv::Arr(a) => k.parse::<usize>().ok().filter(|i| i.to_string() == k).and_then(|i| a.get(i).cloned()),
        _ => None,
    }
}

/// `v[k] = e` — on an array a named member is lost when written (JSON keeps the elements only).
fn set_entry(v: &mut Jv, k: &str, e: Jv) {
    match v {
        Jv::Obj(o) => o.set(k, e),
        Jv::Arr(a) => {
            if let Some(i) = k.parse::<usize>().ok().filter(|i| i.to_string() == k && *i < a.len()) {
                a[i] = e;
            }
        }
        _ => {}
    }
}

/// TS `loadChildGuardianState`.
fn load(cx: &Context) -> State {
    let text = raw(cx, &keys::AREGOLAND_CHILD_GUARDIAN_STATE).unwrap_or_else(|| "{}".into());
    match Jv::parse(&text) {
        Some(p @ (Jv::Obj(_) | Jv::Arr(_))) => State {
            profile: p.get("profile").filter(|x| x.truthy() && is_obj(Some(x))).cloned(),
            settings: as_map(p.get("settings").filter(|x| x.truthy())),
            contacts: as_map(p.get("contacts").filter(|x| x.truthy())),
        },
        _ => State { profile: None, settings: Jv::Obj(Jv::obj()), contacts: Jv::Obj(Jv::obj()) },
    }
}

fn state_jv(s: &State) -> Jv {
    let mut o = Jv::obj();
    if let Some(p) = &s.profile {
        o.set("profile", p.clone());
    }
    o.set("settings", s.settings.clone());
    o.set("contacts", s.contacts.clone());
    Jv::Obj(o)
}

/// TS `saveState`.
fn save(cx: &Context, s: &State) -> bool {
    cx.store.put(&keys::AREGOLAND_CHILD_GUARDIAN_STATE, state_jv(s).text().as_bytes()).is_ok()
}

fn is_empty(s: &State) -> bool {
    s.profile.is_none() && entries(&s.settings).is_empty() && entries(&s.contacts).is_empty()
}

fn profile_data(src: Option<&Jv>) -> Jv {
    let mut d = Jv::obj();
    for f in PROFILE_FIELDS {
        if let Some(v) = src.and_then(|s| s.get(f)) {
            d.set(f, v.clone());
        }
    }
    Jv::Obj(d)
}

fn parse_text(t: &str, what: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format(format!("guardian state: `{what}` is no JSON text")))
}

// ── the guardian side ───────────────────────────────────────────────────────

/// TS `openChildGuardianState` after the opening.
fn admit(child: &str, outer: &str, known: Option<&str>) -> Result<Value, CoreError> {
    let no = |r: &str| Ok(json!({ "reason": r }));
    let Some(o) = Jv::parse(outer) else { return no("unreadable") };
    let (Some(Jv::Str(body)), Some(Jv::Str(sig))) = (o.get("body"), o.get("sig")) else { return no("unreadable") };
    let key = match known.and_then(Jv::parse) {
        Some(k) => Some(k),
        None => o.get("jwk").filter(|j| j.truthy() && is_obj(Some(j))).filter(|j| cert::self_certifying(&Jv::s(child), j)).cloned(),
    };
    let Some(key) = key else { return no("no-key") };
    let data = format!("{DOMAIN}{}", lossy(body));
    if !cert::signature_holds(&key, Some(&Jv::Str(sig.clone())), &data) {
        return no("bad-signature");
    }
    let Some(b) = Jv::parse(&lossy(body)) else { return no("unreadable") };
    let st = b.get("state");
    if !b.get("child_id").is_some_and(|c| c.is_str(child)) || !st.is_some_and(|s| s.truthy() && is_obj(Some(s))) {
        return no("unreadable");
    }
    let st = st.unwrap();
    let mut out = Jv::obj();
    if let Some(p) = st.get("profile").filter(|p| p.truthy() && is_obj(Some(p)) && p.get("data").is_some_and(Jv::truthy) && valid(p.get("at"))) {
        out.set("profile", p.clone());
    }
    out.set("settings", as_map(st.get("settings").filter(|x| x.truthy())));
    out.set("contacts", as_map(st.get("contacts").filter(|x| x.truthy())));
    Ok(json!({ "state": Jv::Obj(out).text() }))
}

/// The first/last name joined, else the nickname (TS `adoptChildGuardianState`).
fn contact_name(d: &Jv) -> String {
    let parts: Vec<String> = ["firstName", "lastName"].iter().filter_map(|k| match d.get(k) {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    }).collect();
    let joined = crate::formats::pins::js_trim(&parts.join(" ")).to_string();
    if !joined.is_empty() {
        return joined;
    }
    match d.get("nickname") {
        Some(Jv::Str(s)) => crate::formats::pins::js_trim(&lossy(s)).to_string(),
        _ => String::new(),
    }
}

fn adopt_plan(child: &str, st: &Jv) -> Value {
    let profile = st.get("profile").filter(|p| p.truthy()).map(|p| {
        let data = profile_data(p.get("data"));
        json!({ "data": data.text(), "at": p.get("at").map(|a| a.to_value()).unwrap_or(Value::Null), "name": contact_name(&data) })
    });
    let mut settings = Vec::new();
    if let Some(o) = st.get("settings") {
        for (k, e) in entries(o) {
            let e = &e;
            if e.truthy() && matches!(e.get("payload"), Some(Jv::Str(_))) && valid(e.get("at")) {
                settings.push(json!({ "kategorie": k, "payload": e.get("payload").unwrap().to_value(), "at": e.get("at").unwrap().to_value() }));
            }
        }
    }
    let mut contacts = Vec::new();
    if let Some(o) = st.get("contacts") {
        for (k, e) in entries(o) {
            let e = &e;
            if !e.truthy() || !matches!(e.get("granted"), Some(Jv::Bool(_))) || !valid(e.get("at")) || k == child {
                continue;
            }
            let at = e.get("at").unwrap();
            let mut c = json!({ "contactId": k, "granted": e.get("granted").unwrap().to_value(), "at": at.to_value() });
            if let Some(Jv::Str(n)) = e.get("name") {
                c["name"] = json!(lossy(n));
            }
            if let Some(j) = e.get("publicKeyJwk").filter(|j| j.truthy() && is_obj(Some(j))) {
                c["jwk"] = json!(j.text());
            }
            if let Some(a) = super::contact_grants::answer_word(e.get("answer")) {
                c["answer"] = json!(a);
            }
            if let Some(t) = super::contact_grants::asked_at(Some(e)) {
                c["askedAt"] = crate::jsv::jv::num_value(t);
            }
            contacts.push(c);
        }
    }
    json!({ "profile": profile, "settings": settings, "contacts": contacts })
}

/// TS `resendLegacyProfileForReport`'s body.
fn report_body(stored: &Jv) -> Value {
    let mut d = Jv::obj();
    for f in PROFILE_FIELDS {
        match stored.get(f) {
            None | Some(Jv::Null) => {}
            Some(Jv::Str(s)) if s.is_empty() => {}
            Some(v) => d.set(f, v.clone()),
        }
    }
    if d.keys().next().is_none() {
        return Value::Null;
    }
    let at = match stored.get("updatedAt") {
        Some(a @ Jv::Str(_)) if valid(Some(a)) => a.clone(),
        _ => Jv::s("1970-01-01T00:00:00.001Z"),
    };
    d.set("updatedAt", at.clone());
    d.set("reportOnly", Jv::Bool(true));
    json!({ "body": Jv::Obj(d).text(), "at": at.to_value() })
}

// ── the face ────────────────────────────────────────────────────────────────

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    let q = match kept_rules(cx, q)? {
        Ok(answer) => return Ok(answer),
        Err(q) => q,
    };
    Ok(match q {
        Query::State => json!(state_jv(&load(cx)).text()),
        Query::Outdated { at } => {
            let held = load(cx).profile;
            json!(held.is_some_and(|p| ts(cx, p.get("at")) > ts_text(cx, &at)))
        }
        Query::Holds => json!(load(cx).profile.is_some()),
        Query::MigrateNeeds { child, guardians, self_determined } => {
            if raw(cx, &keys::AREGOLAND_CHILD_GUARDIAN_STATE_MIGRATED).is_some_and(|r| !r.is_empty()) {
                json!({ "skip": "done" })
            } else if !child || guardians == 0 {
                json!({ "skip": "none" })
            } else if self_determined {
                json!({ "skip": "self" })
            } else {
                let state = load(cx);
                let locks = raw(cx, &keys::AREGOLAND_GUARDIAN_LOCKS).and_then(|t| Jv::parse(&t)).filter(Jv::truthy);
                let mut need = Vec::new();
                if let Some(l) = &locks {
                    for (k, rec) in entries(l) {
                        let rec = &rec;
                        if entry(&state.settings, &k).is_some_and(|x| x.truthy()) || !rec.truthy() || !valid(rec.get("at")) {
                            continue;
                        }
                        need.push(json!({ "kategorie": k, "at": rec.get("at").unwrap().to_value() }));
                    }
                }
                json!({ "settings": need })
            }
        }
        Query::Body { child, sent_at } => {
            let s = load(cx);
            let mut b = Jv::obj();
            b.set("child_id", Jv::s(&child));
            b.set("sent_at", Jv::s(&sent_at));
            b.set("state", state_jv(&s));
            let body = Jv::Obj(b).text();
            json!({ "empty": is_empty(&s), "data": format!("{DOMAIN}{body}"), "body": body })
        }
        Query::Sealed { body, sig, jwk } => {
            let mut o = Jv::obj();
            o.set("body", Jv::s(&body));
            o.set("sig", Jv::s(&sig));
            if let Some(j) = jwk.as_deref().and_then(Jv::parse) {
                o.set("jwk", j);
            }
            json!(Jv::Obj(o).text())
        }
        Query::Admit { child, outer, known } => admit(&child, &outer, known.as_deref())?,
        Query::AdoptPlan { child, state } => adopt_plan(&child, &parse_text(&state, "state")?),
        Query::ReportBody { stored } => report_body(&parse_text(&stored, "stored")?),
        // 4456ar's questions are answered in `kept_rules` above.
        _ => unreachable!("guardian state: a kept-rules question reached the old match"),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::RecordProfile { profile, at } => {
            if parse(&at).is_none() {
                json!({ "ok": false, "send": false })
            } else {
                let mut s = load(cx);
                if s.profile.as_ref().is_some_and(|p| ts(cx, p.get("at")) > ts_text(cx, &at)) {
                    json!({ "ok": true, "send": false })
                } else {
                    let src = parse_text(&profile, "profile")?;
                    let mut p = Jv::obj();
                    p.set("data", profile_data(Some(&src)));
                    p.set("at", Jv::s(&at));
                    s.profile = Some(Jv::Obj(p));
                    let ok = save(cx, &s);
                    json!({ "ok": ok, "send": ok })
                }
            }
        }
        Action::RecordSetting { kategorie, payload, at } => {
            let mut send = false;
            if !kategorie.is_empty() && parse(&at).is_some() {
                let mut s = load(cx);
                let held = entry(&s.settings, &kategorie).filter(|h| h.truthy());
                let older = held.as_ref().is_some_and(|h| ts(cx, h.get("at")) > ts_text(cx, &at));
                let same = held.as_ref().is_some_and(|h| h.get("at").is_some_and(|x| x.is_str(&at)) && h.get("payload").is_some_and(|x| x.is_str(&payload)));
                if !older && !same {
                    let mut e = Jv::obj();
                    e.set("payload", Jv::s(&payload));
                    e.set("at", Jv::s(&at));
                    set_entry(&mut s.settings, &kategorie, Jv::Obj(e));
                    send = save(cx, &s);
                }
            }
            json!({ "send": send })
        }
        Action::ContactAnswer { contact, answer, now, anew } => {
            let mut send = false;
            let mut s = load(cx);
            if let (Some(Jv::Obj(mut e)), Some(word)) = (entry(&s.contacts, &contact), super::contact_grants::answer_word(Some(&Jv::s(&answer)))) {
                let held = super::contact_grants::answer_word(e.get("answer"));
                // Accepted stands: a later request refused at the switch does not undo the contact.
                let asked = word == "waiting" && (anew || held != Some(word) || super::contact_grants::asked_at(Some(&Jv::Obj(e.clone()))).is_none());
                if matches!(e.get("granted"), Some(Jv::Bool(true))) && held != Some("accepted") && (held != Some(word) || asked) {
                    e.set("answer", Jv::s(word));
                    if asked {
                        e.set("askedAt", Jv::Num(now));
                    }
                    set_entry(&mut s.contacts, &contact, Jv::Obj(e));
                    send = save(cx, &s);
                }
            }
            json!({ "send": send })
        }
        Action::RecordContact { contact, granted, at, name, jwk, fresh } => {
            let mut send = false;
            if !contact.is_empty() && parse(&at).is_some() {
                let mut s = load(cx);
                let held = entry(&s.contacts, &contact).filter(|h| h.truthy());
                // 6682: released again — what the person answered still stands.
                let answer = held.as_ref().filter(|h| granted && !fresh && matches!(h.get("granted"), Some(Jv::Bool(true)))).and_then(|h| super::contact_grants::answer_word(h.get("answer")));
                if !held.is_some_and(|h| ts(cx, h.get("at")) > ts_text(cx, &at)) {
                    let mut e = Jv::obj();
                    e.set("granted", Jv::Bool(granted));
                    e.set("at", Jv::s(&at));
                    if granted {
                        if let Some(n) = name.filter(|n| !n.is_empty()) {
                            e.set("name", Jv::s(&n));
                        }
                        if let Some(j) = jwk.as_deref().and_then(Jv::parse).filter(Jv::truthy) {
                            e.set("publicKeyJwk", j);
                        }
                        if let Some(a) = answer {
                            e.set("answer", Jv::s(a));
                            // 6682x: the person is asked again now — the old time would read as „no answer for 7 days".
                            if a == "waiting" {
                                e.set("askedAt", Jv::Num(ts_text(cx, &at)));
                            }
                        }
                    }
                    set_entry(&mut s.contacts, &contact, Jv::Obj(e));
                    send = save(cx, &s);
                }
            }
            json!({ "send": send })
        }
        Action::Clear => {
            let _ = cx.store.remove(&keys::AREGOLAND_CHILD_GUARDIAN_STATE);
            Value::Null
        }
        Action::Migrate { child, guardians, self_determined, settings, contacts } => {
            let flag = &keys::AREGOLAND_CHILD_GUARDIAN_STATE_MIGRATED;
            if raw(cx, flag).is_some_and(|r| !r.is_empty()) || !child || guardians == 0 {
                return Ok((Value::Null, false));
            }
            if self_determined {
                let _ = cx.store.put(flag, b"1");
                return Ok((Value::Null, false));
            }
            let mut s = load(cx);
            let locks = raw(cx, &keys::AREGOLAND_GUARDIAN_LOCKS).and_then(|t| Jv::parse(&t)).filter(Jv::truthy);
            if let Some(l) = &locks {
                for (k, rec) in entries(l) {
                    let rec = &rec;
                    if entry(&s.settings, &k).is_some_and(|x| x.truthy()) || !rec.truthy() || !valid(rec.get("at")) {
                        continue;
                    }
                    if let Some(p) = settings.get(k.as_str()).and_then(Value::as_str) {
                        let mut e = Jv::obj();
                        e.set("payload", Jv::s(p));
                        e.set("at", rec.get("at").unwrap().clone());
                        set_entry(&mut s.settings, &k, Jv::Obj(e));
                    }
                }
            }
            let ledger = raw(cx, &keys::AREGOLAND_GUARDIAN_GRANT_LEDGER).and_then(|t| Jv::parse(&t)).filter(Jv::truthy);
            // As JSON text: a carried key keeps its member order (JSON values reach the core sorted).
            let contacts = match Jv::parse(&contacts) {
                Some(Jv::Arr(a)) => a,
                _ => return Err(CoreError::Format("guardian state: `contacts` is no JSON list".into())),
            };
            for c in &contacts {
                let Some(Jv::Str(id)) = c.get("deviceId") else { continue };
                let id = &lossy(id);
                if entry(&s.contacts, id).is_some_and(|x| x.truthy()) {
                    continue;
                }
                let subject = match c.get("subject") { Some(Jv::Str(x)) => lossy(x), _ => String::new() };
                let Some(Jv::Num(ms)) = ledger.as_ref().and_then(|l| l.get(&subject)) else { continue };
                if !ms.is_finite() {
                    continue;
                }
                let mut e = Jv::obj();
                e.set("granted", Jv::Bool(true));
                e.set("at", Jv::s(&crate::transport::delivery::json::iso(*ms as i64)));
                if let Some(n) = c.get("displayName").filter(|n| n.truthy()) {
                    e.set("name", n.clone());
                }
                if let Some(j) = c.get("publicKeyJwk").filter(|j| j.truthy()) {
                    e.set("publicKeyJwk", j.clone());
                }
                set_entry(&mut s.contacts, id, Jv::Obj(e));
            }
            if save(cx, &s) {
                let _ = cx.store.put(flag, b"1");
            }
            Value::Null
        }
    };
    Ok((answer, false))
}

// ── 4456ar: the rules the web kept ──────────────────────────────────────────

/// The child's state report: coalesce changes (1.5 s), keep a minimum gap for
/// connect and pull (30 s — a pull comes over the open relay).
const COALESCE_MS: f64 = 1500.0;
const MIN_GAP_MS: f64 = 30_000.0;

/// The questions of 4456ar answered here; every other one goes back to `query`.
fn kept_rules(cx: &Context, q: Query) -> Result<Result<Value, Query>, CoreError> {
    Ok(Ok(match q {
        Query::LegacyPayload { kategorie, at, rewards, quiet, visible } => legacy_payload(cx, &kategorie, &at, rewards, quiet, visible),
        Query::LegacyContacts { approved, contacts, subjects } => {
            let Some(Jv::Arr(known)) = Jv::parse(&contacts) else { return Err(CoreError::Format("guardian state: the contacts are no list".into())) };
            let mut out: Vec<Jv> = Vec::new();
            for id in approved {
                // Only a contact that is still there: its name and key are what the
                // second guardian is shown.
                let Some(c) = known.iter().find(|c| c.get("deviceId").is_some_and(|d| d.is_str(&id))) else { continue };
                let mut o = Jv::obj();
                o.set("deviceId", Jv::s(&id));
                o.set("subject", subjects.get(&id).map_or(Jv::Null, Jv::from_value));
                if let Some(n) = c.get("displayName").filter(|n| n.truthy()) {
                    o.set("displayName", n.clone());
                }
                if let Some(k) = c.get("publicKeyJwk").filter(|k| k.truthy()) {
                    o.set("publicKeyJwk", k.clone());
                }
                out.push(Jv::Obj(o));
            }
            json!(Jv::Arr(out).text())
        }
        Query::Schedule { reason, armed, last, now } => {
            if armed && reason != "change" {
                json!({ "ignore": true, "wait": 0 })
            } else {
                let wait = if reason == "change" { COALESCE_MS } else { COALESCE_MS.max(last + MIN_GAP_MS - now) };
                json!({ "ignore": false, "wait": crate::jsv::jv::num_value(wait) })
            }
        }
        Query::Open { child, is_child, guardians } => json!(!child.is_empty() && is_child && guardians > 0.0),
        Query::EmptyStop { child, answer_empty } => {
            let _ = child;
            json!(is_empty(&load(cx)) && !answer_empty)
        }
        Query::PullAnswered { child_id, me, is_child } => json!(!me.is_empty() && child_id.as_str() == Some(me.as_str()) && is_child),
        Query::PullTargets => {
            let mut out: Vec<String> = Vec::new();
            for c in crate::cards::people::family::children(cx) {
                if let Some(id) = c.get("childId").and_then(Jv::as_str).map(lossy).filter(|i| !i.is_empty()) {
                    if !out.contains(&id) {
                        out.push(id);
                    }
                }
            }
            json!(out)
        }
        Query::PullFrame { child, pull_id } => {
            let mut o = Jv::obj();
            o.set("type", Jv::s("guardian_pull_child_state"));
            o.set("child_id", Jv::s(&child));
            o.set("pull_id", Jv::s(&pull_id));
            json!(Jv::Obj(o).text())
        }
        Query::ResendRow { child } => {
            let children = crate::cards::people::family::children(cx);
            let Some(row) = children.iter().find(|c| c.get("childId").is_some_and(|d| d.is_str(&child))) else { return Ok(Ok(Value::Null)) };
            // `(row.fsk_stufe ?? 0) >= 12` — from 12 the child reports nothing to a guardian.
            let level = match row.get("fsk_stufe") {
                None | Some(Jv::Null) => 0.0,
                v => super::parent_inbox::js_number(v),
            };
            if level >= 12.0 {
                Value::Null
            } else {
                let or_null = |k: &str| match row.get(k) {
                    None | Some(Jv::Null) => Value::Null,
                    Some(v) => v.to_value(),
                };
                json!({ "groupId": or_null("groupId"), "alId": or_null("alId") })
            }
        }
        Query::ResendHeld { child } => {
            let keys = [format!("childprofile:{child}"), format!("childprofilereport:{child}")];
            json!(super::guardian_outbox::load(cx).iter().any(|i| i.get("childId").is_some_and(|c| c.is_str(&child)) && i.get("key").and_then(Jv::as_str).map(lossy).is_some_and(|k| keys.contains(&k))))
        }
        other => return Ok(Err(other)),
    }))
}

/// TS `legacySettingPayload`: the value that holds on this device, in the form
/// it is delivered; `null` where nothing stands. A switch reads its stored text
/// (`room_likes`, `allow_links` off unless "true"; `call_votes`, `space_search`,
/// `strangers` on unless "false" — 556); the notifications their four flags;
/// the level only as 0, 6 or 12 with the lock's time.
fn legacy_payload(cx: &Context, kategorie: &str, at: &str, rewards: Option<String>, quiet: Option<String>, visible: Option<Value>) -> Value {
    let text = |key: &LocalKey| raw(cx, key).filter(|v| !v.is_empty());
    let on_unless_false = |key: &LocalKey| if raw(cx, key).as_deref() == Some("false") { "false" } else { "true" };
    let off_unless_true = |key: &LocalKey| if raw(cx, key).as_deref() == Some("true") { "true" } else { "false" };
    let value = |v: Option<String>| json!({ "value": v });
    let ask = |what: &str| json!({ "ask": what });
    match kategorie {
        "language" => value(text(&keys::AREGOLAND_LANGUAGE)),
        "start_screen" => value(text(&keys::AREGOLAND_START_SCREEN)),
        "world" => value(text(&keys::AREGOLAND_CHILD_WORLD_MODE)),
        "room_likes" => value(Some(off_unless_true(&keys::AREGOLAND_CHILD_ROOM_LIKES).into())),
        "call_votes" => value(Some(on_unless_false(&keys::AREGOLAND_CHILD_CALL_VOTES).into())),
        "allow_links" => value(Some(off_unless_true(&keys::AREGOLAND_CHILD_ALLOW_LINKS).into())),
        "space_search" => value(Some(on_unless_false(&keys::AREGOLAND_CHILD_SPACE_SEARCH).into())),
        "strangers" => value(Some(on_unless_false(&keys::AREGOLAND_CHILD_STRANGERS).into())),
        // 2944q: card 5's value, read strictly there.
        "rewards" => match rewards {
            Some(r) => value(Some(r)),
            None => ask("rewards"),
        },
        "quiet_hours" => match quiet {
            Some(q) => value(Some(q)),
            None => ask("quiet"),
        },
        "visible_spaces" => match visible {
            Some(v) => value(if Jv::from_value(&v).truthy() { Some(v.to_string()) } else { None }),
            None => ask("visible"),
        },
        "notifications" => {
            let n = Jv::parse(&raw(cx, &keys::AREGOLAND_NOTIFICATIONS).unwrap_or_else(|| "null".into()));
            match n {
                Some(n @ (Jv::Obj(_) | Jv::Arr(_))) => {
                    // `!!n.push` — on a list that is the list's own method.
                    let flag = |k: &str| if matches!(n, Jv::Arr(_)) { k == "push" } else { n.get(k).is_some_and(Jv::truthy) };
                    let mut o = Jv::obj();
                    for k in ["push", "messages", "calls", "sounds"] {
                        o.set(k, Jv::Bool(flag(k)));
                    }
                    value(Some(Jv::Obj(o).text()))
                }
                _ => value(None),
            }
        }
        "fsk" => {
            let stored = raw(cx, &keys::AREGOLAND_GUARDIAN_FSK_LAST);
            let level = super::parent_inbox::js_number(Some(&stored.map_or(Jv::Null, |s| Jv::s(&s))));
            if level == 0.0 || level == 6.0 || level == 12.0 {
                let mut o = Jv::obj();
                o.set("level", Jv::Num(level));
                o.set("ts", Jv::s(at));
                value(Some(Jv::Obj(o).text()))
            } else {
                value(None)
            }
        }
        _ => value(None),
    }
}
