//! The block's do-not-disturb as the web still decided it until 4460aw
//! (cover 4460; card 5 5.10, 5.10.3, 446f), questions of part `blocks`:
//!
//! * `activeAt` — the running block's do-not-disturb at a local clock (the
//!   clock's parts as `Date` gives them: `year`, `month` 0-based, `date`,
//!   `day` 0 = Sunday, `hours`, `minutes`; the local day `YYYY-MM-DD`, the
//!   weekday 0 = Monday and the minute of the day are made here);
//! * `senderBlock` — the block's mode for an incoming message or call from a
//!   sender, nothing when no block runs, its do-not-disturb is off or the
//!   sender stands on its whitelist;
//! * `effective` — the one precedence of the three quiet sources: a chat
//!   muted, then the quiet hours (both `silent`), then the block's mode. The
//!   chat mute (card 4) and the quiet hours (card 3) are handed in;
//! * `typeLabel` — a block type's shown name: its own name trimmed, else its
//!   i18n key (the adapter translates), else its id.

use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::text::trim;
use crate::viewmodel::Context;

use super::arg;
use super::js::{def, get, or_undef, to_num, to_str, truthy, R};

fn part(clock: Option<&Jv>, k: &str) -> R<f64> {
    Ok(to_num(get(clock, k)?))
}

/// `String(n).padStart(2, "0")`.
fn pad2(n: f64) -> Vec<u16> {
    let s = to_str(Some(&Jv::Num(n)));
    let mut out = Vec::new();
    for _ in s.len()..2 {
        out.push(u16::from(b'0'));
    }
    out.extend(s);
    out
}

/// The local day, the weekday (0 = Monday) and the minute of a clock.
fn clock_args(clock: Option<&Jv>) -> R<(Jv, Jv, Jv)> {
    let year = part(clock, "year")?;
    let month = part(clock, "month")?;
    let date = part(clock, "date")?;
    let day = part(clock, "day")?;
    let mut text = to_str(Some(&Jv::Num(year)));
    text.push(u16::from(b'-'));
    text.extend(pad2(month + 1.0));
    text.push(u16::from(b'-'));
    text.extend(pad2(date));
    let weekday = if day == 0.0 { 6.0 } else { day - 1.0 };
    let minutes = part(clock, "hours")? * 60.0 + part(clock, "minutes")?;
    Ok((Jv::Str(text), Jv::Num(weekday), Jv::Num(minutes)))
}

/// `getActiveBlockDND(now)`.
pub fn active_at(cx: &Context, clock: Option<&Jv>) -> R<Jv> {
    let (date, weekday, minutes) = clock_args(clock)?;
    super::blocks::active(cx, Some(&date), Some(&weekday), Some(&minutes))
}

/// `getActiveBlockDndForSender(deviceId, now)`.
pub fn sender_block(cx: &Context, clock: Option<&Jv>, device: Option<&Jv>) -> R<Jv> {
    let active = active_at(cx, clock)?;
    if !active.truthy() {
        return Ok(Jv::Null);
    }
    if super::blocks::whitelisted(cx, device, get(Some(&active), "whitelist")?)? {
        return Ok(Jv::Null);
    }
    Ok(or_undef(get(Some(&active), "mode")?.cloned()))
}

/// `getEffectiveDndForSender(deviceId, now)`: chat mute > quiet hours > block.
pub fn effective(cx: &Context, a: &Jv) -> R<Jv> {
    if truthy(arg(a, "muted")) || truthy(arg(a, "quiet")) {
        return Ok(Jv::s("silent"));
    }
    sender_block(cx, arg(a, "clock"), arg(a, "deviceId"))
}

/// `blockTypeLabel(def, t)`: `{text}` to show, or `{key}` to translate.
pub fn type_label(d: Option<&Jv>) -> R<Jv> {
    let mut o = JsObject::new();
    let name = get(d, "name")?;
    if truthy(name) {
        let Some(Jv::Str(s)) = def(name) else { return Err(type_error("def.name.trim is not a function")) };
        let t = trim(s);
        if !t.is_empty() {
            o.set("text", Jv::Str(t.to_vec()));
            return Ok(Jv::Obj(o));
        }
    }
    let key = get(d, "i18nKey")?;
    if truthy(key) {
        o.set("key", key.cloned().unwrap());
        return Ok(Jv::Obj(o));
    }
    o.set("text", or_undef(get(d, "id")?.cloned()));
    Ok(Jv::Obj(o))
}
