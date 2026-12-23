//! The files of a kept report (4457af; card 0 reports, 3375bk, 3400), moved
//! from `src/app/lib/report-share.ts`: which readable lines stand in it, in
//! which order and what stands for an empty value; `echtheit.txt`; the file
//! stamp; `pruefwert.json` and `meldung.json`; which media go into the zip
//! under which name; the PDF's title.
//!
//! The words stay the web's: a line comes as parts — a text as it is
//! (`{"s"}`), a word by its key with its arguments (`{"t", "args"}`, each
//! argument again parts), a moment the device writes in its own way
//! (`{"date"}`). A word of the file itself (6785: its name, `echtheit.txt`, a
//! page report's title) stands as `{"f", "args"}`: it comes from the file's own
//! word table (`src/report-file/words.json`), not from the app's. The web turns the parts into text with its `t` and its
//! clock, draws the PDF and packs the zip.

use serde_json::{json, Value};

use super::send::media_name;
use crate::js::{iso, js_num, JsObject};
use crate::jsv::jv::{lossy, u16s, write_str, Jv};
use crate::viewmodel::CoreError;

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("report files: {what}"))
}

/// `${v}` of a value as the report holds it (`undefined` for none).
fn tpl(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Null) => "null".into(),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(n)) => js_num(*n),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Arr(_)) | Some(Jv::Obj(_)) => "[object Object]".into(),
    }
}

/// `v ?? "—"`.
fn or_dash_nullish(v: Option<&Jv>) -> String {
    match v {
        None | Some(Jv::Null) => "—".into(),
        v => tpl(v),
    }
}

/// `v || "—"`.
fn or_dash(v: Option<&Jv>) -> String {
    if v.is_some_and(Jv::truthy) { tpl(v) } else { "—".into() }
}

fn s(text: impl Into<String>) -> Value {
    json!({ "s": text.into() })
}

fn t(key: impl Into<String>) -> Value {
    json!({ "t": key.into() })
}

fn t_args(key: &str, args: Value) -> Value {
    json!({ "t": key, "args": args })
}

/// A word of the file's own table.
fn f(key: &str) -> Value {
    json!({ "f": key })
}

fn date(v: Option<&Jv>) -> Value {
    json!({ "date": v.map_or(Value::Null, Jv::to_value) })
}

fn get<'a>(v: &'a Jv, path: &[&str]) -> Option<&'a Jv> {
    path.iter().try_fold(v, |at, k| at.get(k))
}

fn media_line(m: &Jv) -> Result<Value, CoreError> {
    let kind = tpl(m.get("kind"));
    Ok(match m.get("media").filter(|x| x.truthy()) {
        Some(media) => {
            let mut args = JsObject::new();
            args.set("n", media.get("n").cloned().unwrap_or(Jv::Null));
            if let Some(mime) = media.get("mime") {
                args.set("mime", mime.clone());
            }
            if let Some(f) = media.get("fileName").filter(|f| !matches!(f, Jv::Null)) {
                args.set("fileName", f.clone());
            }
            json!([s("["), t(format!("chat.report.kind.{kind}")), s(format!(": {}", media_name(&Jv::Obj(args))?)), s("]")])
        }
        None => json!([s("["), t_args("help.reportMediaMissing", json!({ "kind": [t(format!("chat.report.kind.{kind}"))] })), s("]")]),
    })
}

/// `reportTextLines` as parts: the head (up to the message list's title),
/// each message (its line, its media line, its text), the proof's lines.
pub fn lines(rep: &Jv) -> Result<Value, CoreError> {
    let reasons: Vec<Value> = match rep.get("reasons") {
        Some(Jv::Arr(rs)) if !rs.is_empty() => {
            let mut out = Vec::new();
            for (n, r) in rs.iter().enumerate() {
                if n > 0 {
                    out.push(s(", "));
                }
                out.push(t(format!("chat.report.reason.{}", tpl(Some(r)))));
            }
            out
        }
        _ => vec![s("—")],
    };
    let mut reasons_line = vec![t("help.reportReasons"), s(": ")];
    reasons_line.extend(reasons);
    let sent = match rep.get("sentAt") {
        Some(Jv::Null) => json!([t("help.reportNotSent")]),
        at => json!([t_args("help.reportSentAt", json!({ "when": [date(at)] }))]),
    };
    let head = json!([
        [t("help.reportViewTitle")],
        [],
        [t("help.reportReported"), s(format!(": {}", tpl(get(rep, &["target", "name"]))))],
        [t("help.reportTheirAlId"), s(format!(": {}", or_dash_nullish(get(rep, &["target", "alId"]))))],
        [t("help.reportFrom"), s(": "), t("chat.report.you"), s(" ("), t("help.reportOwnAlId"), s(format!(": {})", or_dash_nullish(get(rep, &["reporter", "alId"]))))],
        [t("help.reportDevice"), s(format!(": {}", or_dash(rep.get("device"))))],
        [t("help.reportSavedAt"), s(": "), date(rep.get("savedAt"))],
        reasons_line,
        [t("help.reportNote"), s(format!(": {}", or_dash(rep.get("note"))))],
        sent,
        [],
        [t("help.reportMessages")],
    ]);
    let mut messages = Vec::new();
    if let Some(Jv::Arr(ms)) = rep.get("messages") {
        for m in ms {
            let mine = m.get("mine").is_some_and(Jv::truthy);
            let mut header = vec![if mine { t("chat.report.you") } else { s(tpl(m.get("name"))) }];
            if let Some(al) = m.get("alId").filter(|a| a.truthy()) {
                header.push(s(format!(" ({})", tpl(Some(al)))));
            }
            header.push(s(" · "));
            header.push(date(m.get("at")));
            if m.get("reported").is_some_and(Jv::truthy) {
                header.push(s(" · "));
                header.push(t("chat.report.reportedLabel"));
            }
            let text_kind = m.get("kind").is_some_and(|k| k.is_str("text"));
            let media = if text_kind { Value::Null } else { media_line(m)? };
            let has_media = m.get("media").is_some_and(Jv::truthy);
            let image = if m.get("kind").is_some_and(|k| k.is_str("photo")) && has_media { get(m, &["media", "n"]).map_or(Value::Null, Jv::to_value) } else { Value::Null };
            let text: Vec<String> = match m.get("text") {
                Some(Jv::Str(x)) if !x.is_empty() => x.split(|u| *u == 0x0A).map(lossy).collect(),
                Some(v) if v.truthy() => tpl(Some(v)).split('\n').map(String::from).collect(),
                _ => Vec::new(),
            };
            messages.push(json!({ "header": header, "media": media, "image": image, "text": text }));
        }
    }
    let proof = match rep.get("proof").filter(|p| p.truthy()) {
        Some(p) => json!([
            [t_args("help.reportProofSigned", json!({ "alId": [s(or_dash_nullish(get(rep, &["reporter", "alId"])))] }))],
            match p.get("confirmedAt") {
                Some(Jv::Null) => json!([t("help.reportProofPending")]),
                at => json!([t_args("help.reportProofConfirmed", json!({ "when": [date(at)] }))]),
            },
            [s(format!("SHA-256: {}", tpl(p.get("fingerprint"))))],
        ]),
        None => json!([[t("help.reportProofNone")]]),
    };
    Ok(json!({ "head": head, "messages": messages, "proofTitle": [t("help.reportProofTitle")], "proof": proof }))
}

/// `new Date(ms).toISOString()`; an invalid time throws as JavaScript does.
fn iso_of(v: Option<&Jv>) -> Result<String, CoreError> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.abs() <= 8.64e15 => Ok(iso(n.trunc() as i64)),
        Some(Jv::Null) => Ok(iso(0)),
        _ => Err(CoreError::Format("RangeError: Invalid time value".into())),
    }
}

/// `echtheit.txt` as parts: the fingerprint, the device, the signed string,
/// the signature, our confirmation — or that there is none.
pub fn proof_lines(rep: &Jv) -> Result<Value, CoreError> {
    let Some(p) = rep.get("proof").filter(|p| p.truthy()) else { return Ok(json!([[f("none")]])) };
    let (fp, dev) = (tpl(p.get("fingerprint")), tpl(p.get("deviceId")));
    let mut confirmed = vec![f("confirmedBy"), s(": ")];
    confirmed.push(match p.get("confirmedAt") {
        Some(Jv::Null) => f("notYet"),
        at => s(iso_of(at)?),
    });
    if let Some(al) = p.get("confirmedAlId").filter(|a| a.truthy()) {
        confirmed.extend([s(" "), json!({ "f": "forAlId", "args": { "id": [s(tpl(Some(al)))] } })]);
    }
    Ok(json!([
        [f("checkValue"), s(format!(": {fp}"))],
        [f("device"), s(format!(": {dev}"))],
        [f("signed"), s(format!(": aregoland/report-proof/v1|{dev}|{fp}"))],
        [f("signatureLine"), s(format!(": {}", tpl(p.get("signature"))))],
        confirmed,
    ]))
}

/// `JSON.stringify(v, null, 1)`.
pub fn pretty(v: &Jv) -> String {
    let mut out = String::new();
    write_pretty(v, 0, &mut out);
    out
}

fn write_pretty(v: &Jv, depth: usize, out: &mut String) {
    let pad = |d: usize| " ".repeat(d);
    match v {
        Jv::Arr(a) if !a.is_empty() => {
            out.push_str("[\n");
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push_str(",\n");
                }
                out.push_str(&pad(depth + 1));
                write_pretty(x, depth + 1, out);
            }
            out.push('\n');
            out.push_str(&pad(depth));
            out.push(']');
        }
        Jv::Obj(o) if !o.is_empty() => {
            out.push_str("{\n");
            for (i, (k, x)) in o.iter().enumerate() {
                if i > 0 {
                    out.push_str(",\n");
                }
                out.push_str(&pad(depth + 1));
                write_str(&u16s(k), out);
                out.push_str(": ");
                write_pretty(x, depth + 1, out);
            }
            out.push('\n');
            out.push_str(&pad(depth));
            out.push('}');
        }
        other => out.push_str(&other.text()),
    }
}

/// `signed` of the JSON files: who signed, or `null`.
fn signed(rep: &Jv) -> Jv {
    match rep.get("proof").filter(|p| p.truthy()) {
        Some(p) => {
            let mut o = JsObject::new();
            o.set("device_id", p.get("deviceId").cloned().unwrap_or(Jv::Null));
            o.set("signature", p.get("signature").cloned().unwrap_or(Jv::Null));
            o.set("al_id", get(rep, &["reporter", "alId"]).cloned().unwrap_or(Jv::Null));
            Jv::Obj(o)
        }
        None => Jv::Null,
    }
}

fn confirmed_at(rep: &Jv) -> Jv {
    match get(rep, &["proof", "confirmedAt"]) {
        None | Some(Jv::Null) => Jv::Null,
        Some(v) => v.clone(),
    }
}

/// The files around a kept report: their names (as parts), `echtheit.txt` or
/// `meldung.json`, `pruefwert.json`, the media in the zip and the PDF's title.
pub fn files(i: &Jv) -> Result<Value, CoreError> {
    let rep = i.get("report").ok_or_else(|| bad("no `report`"))?;
    let stamp: String = iso_of(rep.get("savedAt"))?.chars().take(19).map(|c| if c == ':' || c == 'T' { '-' } else { c }).collect();
    let names = json!({ "pdf": [f("name"), s(format!("-{stamp}.pdf"))], "zip": [f("name"), s(format!("-{stamp}.zip"))] });
    if let Some(page) = rep.get("page").filter(|p| p.truthy()) {
        let mut o = JsObject::new();
        o.set("kind", Jv::s("aregoland-page-report"));
        o.set("v", Jv::Num(1.0));
        o.set("report", page.get("report").cloned().unwrap_or(Jv::Null));
        o.set("fingerprint", i.get("fingerprint").cloned().unwrap_or(Jv::Null));
        o.set("signed", signed(rep));
        o.set("confirmed_at", confirmed_at(rep));
        return Ok(json!({
            "names": names,
            "pdfTitle": [f("name"), s(format!(": {}", tpl(get(page, &["report", "snapshot", "house"]))))],
            "json": { "name": "meldung.json", "text": pretty(&Jv::Obj(o)) },
        }));
    }
    let mut o = JsObject::new();
    o.set("kind", Jv::s("aregoland-chat-report"));
    o.set("v", Jv::Num(1.0));
    o.set("canonical", i.get("canonical").cloned().unwrap_or(Jv::Null));
    o.set("fingerprint", get(rep, &["proof", "fingerprint"]).filter(|_| rep.get("proof").is_some_and(Jv::truthy)).cloned().unwrap_or(Jv::Null));
    o.set("signed", signed(rep));
    o.set("confirmed_at", confirmed_at(rep));
    let mut media = Vec::new();
    if let Some(Jv::Arr(ms)) = rep.get("messages") {
        for m in ms {
            let Some(md) = m.get("media").filter(|x| x.truthy()) else { continue };
            let mut args = JsObject::new();
            args.set("n", md.get("n").cloned().unwrap_or(Jv::Null));
            if let Some(mime) = md.get("mime") {
                args.set("mime", mime.clone());
            }
            if let Some(f) = md.get("fileName").filter(|f| !matches!(f, Jv::Null)) {
                args.set("fileName", f.clone());
            }
            media.push(json!({ "n": md.get("n").map_or(Value::Null, Jv::to_value), "name": media_name(&Jv::Obj(args))? }));
        }
    }
    Ok(json!({
        "names": names,
        "pdfTitle": [t("help.reportViewTitle"), s(format!(": {}", tpl(get(rep, &["target", "name"]))))],
        "proofLines": proof_lines(rep)?,
        "json": { "name": "pruefwert.json", "text": pretty(&Jv::Obj(o)) },
        "media": media,
    }))
}

pub fn query(op: &str, input: &str) -> Result<Value, CoreError> {
    let i = Jv::parse(input).ok_or_else(|| bad("`input` is no JSON text"))?;
    match op {
        "lines" => lines(i.get("report").ok_or_else(|| bad("no `report`"))?),
        "files" => files(&i),
        other => Err(bad(&format!("unknown question `{other}`"))),
    }
}
