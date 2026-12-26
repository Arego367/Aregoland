//! Where a tapped notification leads, page side — card 0's part `delivery`
//! (4454ay, start module; card 0 0.134.8): the face of
//! [`crate::transport::delivery::tap`] for `notification-tap.ts` and
//! `notification-start.ts`.
//!
//! Questions: `ntDecode` (a target from outside, `raw` as text and `form`
//! `text` — the intent extra, parsed once — or `value` — an object, as
//! `JSON.stringify` wrote it), `ntBuild` (the exact targets a poster builds),
//! `ntVerdict` (a shell's tap by its running number), `ntStart` (the first
//! screen and chat over the chat list, the screen alone, the fallback list),
//! `ntNames` (the windows). Actions on the page's reservations: `ntNote`,
//! `ntNotHere`, `ntClaim`, `ntDrop`, `ntCircle`; each answers the diagnostic
//! line to write, or none. Every answer is JSON text.

use serde_json::Value;

use crate::js::js_num;
use crate::transport::delivery::json::{js, Json};
use crate::transport::delivery::tap::{self, ChatRow, Probe, Taps, COARSE_TAP_TTL_MS, MESSAGE_TARGET_FRESH_MS, TAP_TTL_MS};
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &O, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).ok_or_else(|| bad(k))
}

/// A number the web held: a JSON number, `NaN`/`Infinity` by name, else NaN.
fn loose(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) if s == "Infinity" => f64::INFINITY,
        Some(Value::String(s)) if s == "-Infinity" => f64::NEG_INFINITY,
        _ => f64::NAN,
    }
}

/// A target the page holds (built here or decoded), as its JSON text.
fn target(o: &O) -> Result<Json, CoreError> {
    let t = js::parse(&text(o, "target")?).ok_or_else(|| bad("target"))?;
    match t {
        Json::Obj(_) => Ok(t),
        _ => Err(bad("target")),
    }
}

fn opt_target(o: &O) -> Result<Option<Json>, CoreError> {
    match o.get("target") {
        None | Some(Value::Null) => Ok(None),
        Some(_) => target(o).map(Some),
    }
}

/// A chat's wake keys (`wakeKeys`), when the page read them.
fn keys(o: &O) -> Result<Option<Vec<String>>, CoreError> {
    match o.get("keys") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => a.iter().map(|k| k.as_str().map(str::to_string).ok_or_else(|| bad("keys"))).collect::<Result<_, _>>().map(Some),
        _ => Err(bad("keys")),
    }
}

fn rows(o: &O) -> Result<Vec<ChatRow>, CoreError> {
    let list = o.get("chats").and_then(Value::as_array).ok_or_else(|| bad("chats"))?;
    list.iter()
        .map(|r| {
            let r = r.as_object().ok_or_else(|| bad("chats"))?;
            only(r, &["id", "group", "unread", "sortKey", "keys", "hidden"], "a chat row")?;
            Ok(ChatRow {
                id: text(r, "id")?,
                group: r.get("group").and_then(Value::as_bool).ok_or_else(|| bad("group"))?,
                unread: loose(r.get("unread")),
                sort_key: loose(r.get("sortKey")),
                keys: keys(r)?.unwrap_or_default(),
                hidden: r.get("hidden").and_then(Value::as_bool).unwrap_or(false),
            })
        })
        .collect()
}

fn probe_text(p: Option<Probe>) -> String {
    match p {
        Some(p) => format!("{{\"outcome\":{},\"ageS\":{},\"coarse\":{}}}", js::stringify(&Json::Str(p.outcome)), js_num(p.age_s), p.coarse),
        None => "null".to_string(),
    }
}

fn opt_text(o: &O, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        _ => Err(bad(k)),
    }
}

fn resolved_text(r: Option<(usize, &str)>) -> String {
    match r {
        Some((fresh, to)) => format!("{{\"fresh\":{fresh},\"to\":\"{to}\"}}"),
        None => "null".to_string(),
    }
}

fn idx_text(i: Option<usize>) -> String {
    i.map_or("null".to_string(), |i| i.to_string())
}

/// The questions (`nt…`).
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "ntNames" => {
            only(o, &["q"], "ntNames")?;
            format!("{{\"ttlMs\":{},\"coarseTtlMs\":{},\"freshMs\":{}}}", js_num(TAP_TTL_MS), js_num(COARSE_TAP_TTL_MS), js_num(MESSAGE_TARGET_FRESH_MS))
        }
        "ntTexts" => {
            only(o, &["q", "defaults", "pushed"], "ntTexts")?;
            let defaults: Vec<(String, String)> = o
                .get("defaults")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("defaults"))?
                .iter()
                .map(|p| match p.as_array().map(Vec::as_slice) {
                    Some([Value::String(k), Value::String(v)]) => Ok((k.clone(), v.clone())),
                    _ => Err(bad("defaults")),
                })
                .collect::<Result<_, _>>()?;
            let pushed = match o.get("pushed") {
                None | Some(Value::Null) => None,
                Some(Value::String(t)) => js::parse(t),
                _ => return Err(bad("pushed")),
            };
            let merged = tap::merge_texts(&defaults, pushed.as_ref());
            let members: Vec<String> = merged.iter().map(|(k, v)| format!("{}:{}", js::stringify(&Json::Str(k.clone())), js::stringify(&Json::Str(v.clone())))).collect();
            format!("{{{}}}", members.join(","))
        }
        "ntTextMax" => {
            only(o, &["q"], "ntTextMax")?;
            tap::NOTIF_TEXT_MAX.to_string()
        }
        "ntDecode" => {
            only(o, &["q", "raw", "form"], "ntDecode")?;
            let raw = match o.get("raw") {
                None | Some(Value::Null) => return Ok(Some("null".into())),
                Some(Value::String(s)) => s.clone(),
                _ => return Err(bad("raw")),
            };
            let out = match text(o, "form")?.as_str() {
                "text" => tap::decode(&Json::Str(raw), true),
                "value" => js::parse(&raw).and_then(|v| tap::decode(&v, false)),
                _ => return Err(bad("form")),
            };
            out.map_or("null".to_string(), |t| js::stringify(&t))
        }
        "ntBuild" => {
            only(o, &["q", "kind", "a", "b", "kids"], "ntBuild")?;
            let a = opt_text(o, "a")?;
            let b = opt_text(o, "b")?;
            let t = match text(o, "kind")?.as_str() {
                "space" => tap::for_space(a.as_deref(), b.as_deref()),
                "wish" => tap::for_wish(a.as_deref().ok_or_else(|| bad("a"))?, b.as_deref().ok_or_else(|| bad("b"))?),
                "kreis" => tap::for_kreis(a.as_deref(), o.get("kids").and_then(Value::as_bool).unwrap_or(false)),
                "chat" => tap::for_chat(a.as_deref().ok_or_else(|| bad("a"))?),
                "nest" => tap::for_nest(a.as_deref().ok_or_else(|| bad("a"))?),
                "cloudFolder" => tap::for_cloud_folder(a.as_deref().ok_or_else(|| bad("a"))?),
                _ => return Err(bad("kind")),
            };
            js::stringify(&t)
        }
        "ntVerdict" => {
            only(o, &["q", "decoded", "tid", "last"], "ntVerdict")?;
            let n = |k: &str| o.get(k).and_then(Value::as_f64);
            let decoded = o.get("decoded").and_then(Value::as_bool).ok_or_else(|| bad("decoded"))?;
            format!("\"{}\"", tap::tap_verdict(decoded, n("tid"), n("last")))
        }
        "ntStart" => {
            only(o, &["q", "target", "chats", "now", "since", "part"], "ntStart")?;
            let chats = rows(o)?;
            let now = num(o, "now")?;
            // 7100: the start of this page's run — what lay here before cannot be what a notice still coarse reports.
            let since = num(o, "since")?;
            let part = text(o, "part")?;
            let t = target(o)?;
            match part.as_str() {
                "fallback" => format!("\"{}\"", tap::fallback_screen(&t, &chats, now, since)),
                "chat" => {
                    let (i, r) = tap::target_chat(&t, &chats, now, since);
                    format!("{{\"chat\":{},\"resolved\":{}}}", idx_text(i), resolved_text(r))
                }
                "screen" => tap::screen_for(&t, &chats, now, since).map_or("null".to_string(), |s| format!("\"{s}\"")),
                "state" => {
                    let (s, i, r) = tap::start(&t, &chats, now, since);
                    let s = s.map_or("null".to_string(), |s| format!("\"{s}\""));
                    format!("{{\"screen\":{s},\"chat\":{},\"resolved\":{}}}", idx_text(i), resolved_text(r))
                }
                _ => return Err(bad("part")),
            }
        }
        _ => return Ok(None),
    }))
}

/// The actions on the page's reservations (`nt…`).
pub fn act(taps: &mut Taps, what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "ntNote" => {
            only(o, &["op", "target", "now"], "ntNote")?;
            let t = opt_target(o)?;
            probe_text(taps.note(t.as_ref(), num(o, "now")?))
        }
        "ntNotHere" => {
            only(o, &["op", "reason", "now"], "ntNotHere")?;
            probe_text(taps.not_here(&text(o, "reason")?, num(o, "now")?))
        }
        "ntClaim" => {
            only(o, &["op", "chat", "keys", "now"], "ntClaim")?;
            let keys = keys(o)?;
            if keys.is_none() && taps.tagged() {
                return Ok(Some("{\"needs\":\"keys\"}".into()));
            }
            let (claimed, p) = taps.claim(&text(o, "chat")?, &keys.unwrap_or_default(), num(o, "now")?);
            format!("{{\"claimed\":{claimed},\"probe\":{}}}", probe_text(p))
        }
        "ntDrop" => {
            only(o, &["op", "reason", "now"], "ntDrop")?;
            probe_text(taps.drop_tap(&text(o, "reason")?, num(o, "now")?))
        }
        "ntCircle" => {
            only(o, &["op", "now"], "ntCircle")?;
            taps.circle(num(o, "now")?).to_string()
        }
        _ => return Ok(None),
    }))
}
