//! Saved reports — „Für mich speichern" / „Meldung speichern" (card 0 0.1.104,
//! 3375bj; cover 4457 piece 3), moved into the core from
//! `src/app/lib/saved-reports.ts`: the records a kept report is, without the
//! place it is kept in.
//!
//! * a report kept from chosen messages: the target with its AL-ID, the
//!   reasons, the note trimmed, each message with the AL-ID it carries (mine:
//!   the reporter's; else what the web's lookup named), the media originals
//!   numbered one by one (the item's type, else the blob's, else
//!   octet-stream), a medium without its original marked missing;
//! * a report about a house's public page (3400): the house as the target,
//!   „copyright" not among the reasons, the page as it came;
//! * the list newest first; the items a kept report gives back to be sent;
//! * sent and amend sent; amended (3384) — what stays, which originals go,
//!   what is added numbered after every medium the report ever kept and in
//!   the chat's order, the proof taken anew;
//! * the proof (3375bk): whether to sign, the fresh proof kept once, our
//!   confirmation taken in; „Jetzt prüfen" read from what the web found.
//!
//! Every answer that carries a record is JSON text, members in the order the
//! web wrote them. What stays on the web: IndexedDB, sealing at rest, the
//! write queue per report, drawing the id, the fingerprint (card 0 reports
//! and the page report), signing, the network, the event.

use serde_json::{json, Value};

use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::viewmodel::CoreError;

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("saved reports: {what}"))
}

fn get<'a>(v: &'a Jv, k: &str) -> Option<&'a Jv> {
    v.get(k)
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `a || b`: the first truthy value, else `b`.
fn or(a: Option<&Jv>, b: Jv) -> Jv {
    match a {
        Some(x) if x.truthy() => x.clone(),
        _ => b,
    }
}

/// `v ?? fallback`.
fn nullish(a: Option<&Jv>, fallback: Jv) -> Jv {
    match a {
        None | Some(Jv::Null) => fallback,
        Some(x) => x.clone(),
    }
}

/// `s.trim()` of a text (anything else throws, as `note.trim()` did).
fn trimmed(v: Option<&Jv>) -> Result<Jv, CoreError> {
    match v {
        Some(Jv::Str(s)) => Ok(Jv::Str(trim(s).to_vec())),
        _ => Err(crate::jsv::jv::type_error("note.trim is not a function")),
    }
}

fn copy(v: Option<&Jv>) -> Jv {
    v.cloned().unwrap_or(Jv::Null)
}

/// `{...rep}` with members set (an existing member keeps its place).
fn spread_with(rep: &Jv, set: &[(&str, Jv)]) -> Jv {
    let mut o = rep.spread();
    for (k, v) in set {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

/// One item as the web describes it (the blob stays on the web).
struct Item<'a> {
    v: &'a Jv,
}

impl Item<'_> {
    fn not_text(&self) -> bool {
        !get(self.v, "kind").is_some_and(|k| k.is_str("text"))
    }
    fn has_blob(&self) -> bool {
        get(self.v, "hasBlob").is_some_and(|b| matches!(b, Jv::Bool(true)))
    }
    /// `it.mime || it.blob.type || "application/octet-stream"`.
    fn mime(&self) -> Jv {
        or(get(self.v, "mime"), or(get(self.v, "blobType"), Jv::s("application/octet-stream")))
    }
    fn kept(&self, n: f64) -> Jv {
        let mut k = Jv::obj();
        k.set("n", Jv::Num(n));
        k.set("mime", self.mime());
        k.set("fileName", nullish(get(self.v, "fileName"), Jv::Null));
        k.set("size", copy(get(self.v, "size")));
        Jv::Obj(k)
    }
}

/// A message of the record.
fn message(it: &Jv, al_id: Jv, reported: Jv, media: Jv) -> Jv {
    let item = Item { v: it };
    let mut o = Jv::obj();
    for k in ["mine", "name", "deviceId"] {
        if let Some(x) = it.get(k) {
            o.set(k, x.clone());
        }
    }
    o.set("alId", al_id);
    for k in ["at", "kind", "text"] {
        if let Some(x) = it.get(k) {
            o.set(k, x.clone());
        }
    }
    o.set("reported", reported);
    o.set("media", media);
    o.set("missing", Jv::Bool(item.not_text() && !item.has_blob()));
    Jv::Obj(o)
}

fn media_row(id: &[u16], n: f64, mime: Jv, at: usize) -> Value {
    let key = format!("{}/{}", String::from_utf16_lossy(id), crate::transport::sync::json::js_num(n));
    json!({ "at": at, "n": n, "key": key, "mime": mime.to_value() })
}

fn id_of(v: &Jv) -> U16 {
    v.as_str().map(<[u16]>::to_vec).unwrap_or_default()
}

/// `saveReport`: the record and the media to seal.
fn new_report(i: &Jv, id: &str, now: f64) -> Result<Value, CoreError> {
    let items = match get(i, "items") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => return Err(bad("`items` is no list")),
    };
    let al_ids = match get(i, "alIds") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let reporter = copy(get(i, "reporter"));
    let mut media = Vec::new();
    let mut messages = Vec::new();
    for (at, it) in items.iter().enumerate() {
        let item = Item { v: it };
        let mut kept = Jv::Null;
        if item.not_text() && item.has_blob() {
            let n = (media.len() + 1) as f64;
            media.push(media_row(&u16s(id), n, item.mime(), at));
            kept = item.kept(n);
        }
        let al = if truthy(get(it, "mine")) { copy(reporter.get("alId")) } else { copy(al_ids.get(at)) };
        messages.push(message(it, al, copy(get(it, "reported")), kept));
    }
    let mut target = copy(get(i, "target")).spread();
    if let Some(a) = get(i, "targetAlId") {
        target.set("alId", a.clone());
    }
    let mut r = Jv::obj();
    r.set("id", Jv::s(id));
    r.set("savedAt", Jv::Num(now));
    r.set("sentAt", Jv::Null);
    r.set("ticket", Jv::Null);
    r.set("target", Jv::Obj(target));
    r.set("reasons", Jv::Arr(copy(get(i, "reasons")).iterate()?));
    r.set("note", trimmed(get(i, "note"))?);
    r.set("reporter", reporter);
    if let Some(d) = get(i, "device") {
        r.set("device", d.clone());
    }
    r.set("messages", Jv::Arr(messages));
    Ok(json!({ "report": Jv::Obj(r).text(), "media": media }))
}

/// `savePageReport`.
fn page_report(i: &Jv, id: &str, now: f64) -> Result<Value, CoreError> {
    let report = copy(get(i, "report"));
    let snapshot = copy(report.get("snapshot"));
    let space = snapshot.get("data").and_then(|d| d.get("space")).cloned().unwrap_or(Jv::Null);
    let mut target = Jv::obj();
    target.set("kind", Jv::s("space"));
    if let Some(h) = snapshot.get("house") {
        target.set("name", h.clone());
    }
    target.set("deviceId", Jv::Null);
    target.set("alId", nullish(space.get("al_h_id"), Jv::Null));
    let reasons: Vec<Jv> = copy(report.get("reasons")).iterate()?.into_iter().filter(|x| !x.is_str("copyright")).collect();
    let mut page = Jv::obj();
    page.set("report", report.clone());
    page.set("nodeOk", copy(get(i, "nodeOk")));
    let mut r = Jv::obj();
    r.set("id", Jv::s(id));
    r.set("savedAt", Jv::Num(now));
    r.set("sentAt", Jv::Null);
    r.set("ticket", Jv::Null);
    r.set("target", Jv::Obj(target));
    r.set("reasons", Jv::Arr(reasons));
    r.set("note", trimmed(report.get("note"))?);
    r.set("reporter", copy(get(i, "reporter")));
    if let Some(d) = get(i, "device") {
        r.set("device", d.clone());
    }
    r.set("messages", Jv::Arr(Vec::new()));
    r.set("page", Jv::Obj(page));
    Ok(Value::String(Jv::Obj(r).text()))
}

fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => *n,
        None => f64::NAN,
        Some(x) => crate::js::js_number(&x.to_value()),
    }
}

/// `a.sort((x, y) => f(x) - f(y))` — stable; NaN counts as equal.
fn sort_by(list: &mut [Jv], f: impl Fn(&Jv) -> f64, newest_first: bool) {
    list.sort_by(|a, b| {
        let d = if newest_first { f(b) - f(a) } else { f(a) - f(b) };
        d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
    });
}

/// `savedReportItems`' shells: the items without their blobs; `mediaN` names
/// the original the web opens (`null`: none).
fn items_of(rep: &Jv) -> Result<Value, CoreError> {
    let mut out = Vec::new();
    for m in copy(rep.get("messages")).iterate()? {
        let mut o = Jv::obj();
        for k in ["mine", "name", "deviceId", "at", "kind", "text", "reported"] {
            if let Some(x) = m.get(k) {
                o.set(k, x.clone());
            }
        }
        let media = m.get("media").filter(|x| x.truthy());
        let mut n = Value::Null;
        if !m.get("kind").is_some_and(|k| k.is_str("text")) {
            if let Some(mime) = media.and_then(|x| x.get("mime")) {
                o.set("mime", mime.clone());
            }
            if let Some(f) = media.and_then(|x| x.get("fileName")).filter(|f| !matches!(f, Jv::Null)) {
                o.set("fileName", f.clone());
            }
            n = media.and_then(|x| x.get("n")).map_or(Value::Null, Jv::to_value);
            out.push(json!({ "item": Jv::Obj(o).text(), "media": true, "n": n }));
        } else {
            out.push(json!({ "item": Jv::Obj(o).text(), "media": false, "n": n }));
        }
    }
    Ok(Value::Array(out))
}

/// `amendSavedReport`, before the queue: the media to seal and the added messages.
fn amend_plan(i: &Jv, id: &str) -> Result<Value, CoreError> {
    let before = copy(get(i, "before"));
    let mut n = 0.0f64;
    for m in copy(before.get("messages")).iterate()? {
        let x = num(Some(&nullish(m.get("media").and_then(|x| x.get("n")), Jv::Num(0.0))));
        n = if x.is_nan() || n.is_nan() { f64::NAN } else { n.max(x) };
    }
    let add = match get(i, "add") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let al_ids = match get(i, "alIds") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let reporter_al = match get(i, "reporterAlId") {
        None | Some(Jv::Null) => copy(before.get("reporter").and_then(|r| r.get("alId"))),
        Some(x) => x.clone(),
    };
    let mut media = Vec::new();
    let mut added = Vec::new();
    for (at, it) in add.iter().enumerate() {
        let item = Item { v: it };
        let mut kept = Jv::Null;
        if item.not_text() && item.has_blob() {
            n += 1.0;
            media.push(media_row(&u16s(id), n, item.mime(), at));
            kept = item.kept(n);
        }
        let al = if truthy(get(it, "mine")) { reporter_al.clone() } else { nullish(al_ids.get(at), Jv::Null) };
        added.push(message(it, al, Jv::Bool(false), kept));
    }
    Ok(json!({ "media": media, "added": Jv::Arr(added).text() }))
}

/// `amendSavedReport`, inside the queue: the next record and the originals to drop.
fn amend_apply(i: &Jv, now: f64) -> Result<Value, CoreError> {
    let rep = copy(get(i, "report"));
    let keep = copy(get(i, "keep"));
    let added = copy(get(i, "added")).iterate()?;
    let kept_at = |idx: usize| keep.get(&idx.to_string()).or(match &keep {
        Jv::Arr(a) => a.get(idx),
        _ => None,
    });
    let all = copy(rep.get("messages")).iterate()?;
    let mut stay = Vec::new();
    let mut dropped = Vec::new();
    for (idx, m) in all.iter().enumerate() {
        let k = kept_at(idx);
        let off = matches!(k, Some(Jv::Bool(false)));
        if !off {
            stay.push(m.clone());
        } else if let Some(media) = m.get("media").filter(|x| x.truthy()) {
            dropped.push(copy(media.get("n")).to_value());
        }
    }
    let mut messages = stay;
    messages.extend(added);
    sort_by(&mut messages, |m| num(m.get("at")), false);
    let next = spread_with(
        &rep,
        &[
            ("reasons", Jv::Arr(copy(get(i, "reasons")).iterate()?)),
            ("note", trimmed(get(i, "note"))?),
            ("messages", Jv::Arr(messages)),
            ("proof", Jv::Null),
            ("amendedAt", Jv::Num(now)),
            ("amendSentAt", Jv::Null),
        ],
    );
    Ok(json!({ "next": next.text(), "dropped": dropped }))
}

/// „Jetzt prüfen" from what the web found: a proof, whether the fingerprint built
/// again is the same, our answer (`null`: not reached).
fn check(i: &Jv) -> Value {
    if !truthy(get(i, "hasProof")) {
        return json!({ "state": "unknown" });
    }
    if !truthy(get(i, "same")) {
        return json!({ "state": "changed" });
    }
    match get(i, "evidence") {
        None | Some(Jv::Null) => json!({ "state": "offline" }),
        Some(a) => match a.get("proof").filter(|p| p.truthy()) {
            Some(p) => json!({ "state": "ok", "since": copy(p.get("confirmedAt")).to_value(), "alId": copy(p.get("alId")).to_value() }),
            None => json!({ "state": "unknown" }),
        },
    }
}

/// The reports question `{"q": "saved", "op": …, "input": <JSON text>}`.
pub fn query(op: &str, input: &str) -> Result<Value, CoreError> {
    let i = Jv::parse(input).ok_or_else(|| bad("`input` is no JSON text"))?;
    let id = || i.get("id").map(id_of).map(|u| String::from_utf16_lossy(&u)).unwrap_or_default();
    let now = num(i.get("now"));
    Ok(match op {
        "new" => new_report(&i, &id(), now)?,
        "page" => page_report(&i, &id(), now)?,
        "sort" => {
            let mut list = copy(i.get("list")).iterate()?;
            sort_by(&mut list, |r| num(r.get("savedAt")), true);
            Value::String(Jv::Arr(list).text())
        }
        "items" => items_of(&copy(i.get("report")))?,
        "sent" => Value::String(spread_with(&copy(i.get("report")), &[("sentAt", copy(i.get("at"))), ("ticket", copy(i.get("ticket")))]).text()),
        "amendSent" => Value::String(spread_with(&copy(i.get("report")), &[("amendSentAt", copy(i.get("at")))]).text()),
        "amendPlan" => amend_plan(&i, &id())?,
        "amendApply" => amend_apply(&i, now)?,
        "needsProof" => json!(!truthy(i.get("report").and_then(|r| r.get("proof")))),
        "proofFresh" => {
            let rep = copy(i.get("report"));
            let fresh = spread_with(&copy(i.get("signed")), &[("confirmedAt", Jv::Null), ("confirmedAlId", Jv::Null)]);
            let proof = nullish(rep.get("proof"), fresh);
            Value::String(spread_with(&rep, &[("proof", proof)]).text())
        }
        "needsConfirm" => json!(matches!(i.get("proof").and_then(|p| p.get("confirmedAt")), Some(Jv::Null))),
        "proofConfirm" => {
            let c = copy(i.get("confirmation"));
            let confirmed = spread_with(&copy(i.get("proof")), &[("confirmedAt", copy(c.get("confirmedAt"))), ("confirmedAlId", copy(c.get("alId")))]);
            Value::String(spread_with(&copy(i.get("report")), &[("proof", confirmed)]).text())
        }
        "check" => check(&i),
        other => return Err(bad(&format!("unknown question `{other}`"))),
    })
}
