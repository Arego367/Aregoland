//! A house's appearance (card 6 6.86, card 0 0.1.42/0.1.54), moved into the
//! core from `spaces-domain.ts`, `space-look.ts` and `space-text-color.ts`
//! (3901b):
//!
//! * `aregoland_space_appearance` — house id → `{icon, banner, textColor,
//!   look}`, read past the shelf; the save puts one house's value in.
//! * The reader of an incoming appearance (`sanitizeAppearance`, 194b): every
//!   member of the house may send one, so an icon is an emoji or an image of
//!   at most 512 KiB of text, a banner only a color, the text color only
//!   `light`/`dark`, the look only one of the known accents on one of the
//!   known grounds — compared against the lists, never looked up by the value
//!   (`__proto__`, `constructor`) — plus, since 4319, a free accent colour
//!   `accentColor` of exactly `#` and six hex digits (any other form drops
//!   only that member; the tone beside it still carries the look).
//! * `aregoland_space_look_off` — the houses whose look this device does not
//!   want (strictly local, never travels).
//!
//! What stays on the web: putting a look onto the page (`applySpaceLook`, the
//! theme), the CSS classes of a text color (`spaceTextClass`), shrinking an
//! icon picture (canvas). The two choice lists below are the web's
//! `ACCENT_CHOICES` and `TINT_CHOICES` (`theme.ts`); `tests/house-core.smoke.mjs`
//! holds them equal.
//!
//! A stored map that is no object reads as JavaScript read it: `null` throws
//! on a save, a string's or an array's index answers. A house id that names a
//! member of `Object.prototype` answers „nothing chosen".

use serde_json::{json, Value};

use super::js::{self, nullish, s, R};
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `ACCENT_CHOICES` of `theme.ts`.
pub const ACCENTS: [&str; 8] = ["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];
/// `TINT_CHOICES` of `theme.ts`.
pub const TINTS: [&str; 5] = ["neutral", "blue", "green", "violet", "warm"];
/// `APPEARANCE_IMAGE_MAX_CHARS`.
pub const IMAGE_MAX_CHARS: usize = 512 * 1024;

/// `toSpaceTextColor(raw)`.
pub fn text_color(raw: Option<&Jv>) -> Option<Jv> {
    ["light", "dark"].into_iter().find(|c| raw.is_some_and(|r| r.is_str(c))).map(s)
}

/// The free accent of a house look (4319, card 0.1.42): `#RRGGBB` in any case
/// → upper case; anything else `None`. It lands as a hue in a CSS variable on
/// every member's page, so nothing but six hex digits passes.
fn free_accent(raw: Option<&Jv>) -> Option<Jv> {
    let u = raw?.as_str()?;
    if u.len() != 7 || u[0] != u16::from(b'#') {
        return None;
    }
    let mut out = String::from("#");
    for &c in &u[1..] {
        let ch = char::from_u32(u32::from(c))?;
        if !ch.is_ascii_hexdigit() {
            return None;
        }
        out.push(ch.to_ascii_uppercase());
    }
    Some(s(&out))
}

/// `sanitizeSpaceLook(raw)`.
pub fn sanitize_look(raw: Option<&Jv>) -> Option<Jv> {
    if !pjs::truthy(raw) || !js::is_object(raw) {
        return None;
    }
    let accent = js::opt(raw, "accent")?;
    let ground = js::opt(raw, "background")?;
    let (Jv::Str(_), Jv::Str(_)) = (&accent, &ground) else { return None };
    let accent = ACCENTS.into_iter().find(|a| accent.is_str(a))?;
    let ground = TINTS.into_iter().find(|b| ground.is_str(b))?;
    let mut o = JsObject::new();
    o.set("accent", s(accent));
    o.set("background", s(ground));
    if let Some(c) = free_accent(js::opt(raw, "accentColor").as_ref()) {
        o.set("accentColor", c);
    }
    Some(Jv::Obj(o))
}

/// `sanitizeAppearance(raw)`.
pub fn sanitize(raw: Option<&Jv>) -> Option<Jv> {
    if !pjs::truthy(raw) || !js::is_object(raw) {
        return None;
    }
    let mut out = JsObject::new();
    let icon = js::opt(raw, "icon");
    if pjs::truthy(icon.as_ref()) {
        if let Some(Jv::Str(value)) = js::opt(icon.as_ref(), "value") {
            let ty = js::opt(icon.as_ref(), "type");
            let is = |t: &str| ty.as_ref().is_some_and(|x| x.is_str(t));
            if (is("emoji") || is("image")) && (!is("image") || value.len() <= IMAGE_MAX_CHARS) {
                let mut o = JsObject::new();
                o.set("type", ty.clone().unwrap());
                o.set("value", Jv::Str(value));
                out.set("icon", Jv::Obj(o));
            }
        }
    }
    let banner = js::opt(raw, "banner");
    if pjs::truthy(banner.as_ref()) {
        if let Some(Jv::Str(value)) = js::opt(banner.as_ref(), "value") {
            if js::opt(banner.as_ref(), "type").is_some_and(|t| t.is_str("color")) {
                let mut o = JsObject::new();
                o.set("type", s("color"));
                o.set("value", Jv::Str(value));
                out.set("banner", Jv::Obj(o));
            }
        }
    }
    if let Some(c) = text_color(js::opt(raw, "textColor").as_ref()) {
        out.set("textColor", c);
    }
    if let Some(l) = sanitize_look(js::opt(raw, "look").as_ref()) {
        out.set("look", l);
    }
    (!out.is_empty()).then_some(Jv::Obj(out))
}

/// `JSON.parse(localStorage.getItem(key) ?? "{}")`; `None` where it throws.
fn stored(cx: &Context) -> Option<Jv> {
    let raw = pjs::committed(cx, &keys::AREGOLAND_SPACE_APPEARANCE).unwrap_or_else(|| "{}".into());
    pjs::parse_stored(&raw)
}

/// `loadAppearance(id)`: the house's value, `{}` where there is none or the
/// read threw. `None` where the id names a member of `Object.prototype` that
/// the stored object does not hold — the web answered that member, and the
/// adapter reads it the same way.
pub fn appearance(cx: &Context, id: &str) -> Option<Jv> {
    let empty = || Jv::Obj(JsObject::new());
    let Some(all) = stored(cx) else { return Some(empty()) };
    if matches!(&all, Jv::Obj(o) if !o.contains(id)) && pjs::has_in(&all, id).unwrap_or(false) {
        return None;
    }
    Some(match pjs::index(Some(&all), id) {
        Ok(v) if !nullish(v.as_ref()) => v.unwrap(),
        _ => empty(),
    })
}

/// `saveAppearance(id, app)`: `false` when the stored text is no JSON or the
/// store refused; a stored `null` or primitive throws (as it did).
fn save(cx: &Context, id: &str, app: Jv) -> R<bool> {
    let Some(mut all) = stored(cx) else { return Ok(false) };
    js::assign(&mut all, id, app)?;
    Ok(pjs::write(cx, &keys::AREGOLAND_SPACE_APPEARANCE, &all.text()))
}

/// The look-off map: an object, else `{}`.
fn off_map(cx: &Context) -> JsObject<Jv> {
    let raw = pjs::committed(cx, &keys::AREGOLAND_SPACE_LOOK_OFF).unwrap_or_else(|| "{}".into());
    match pjs::parse_stored(&raw) {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        "appearance" => js::answer(appearance(cx, &js::string(m, "id")?)),
        "textColor" => js::answer(text_color(js::opt(appearance(cx, &js::string(m, "id")?).as_ref(), "textColor").as_ref())),
        "look" => js::answer(sanitize_look(js::opt(appearance(cx, &js::string(m, "id")?).as_ref(), "look").as_ref())),
        "sanitize" => js::answer(sanitize(js::arg(m, "raw")?.as_ref())),
        "sanitizeLook" => js::answer(sanitize_look(js::arg(m, "raw")?.as_ref())),
        "toTextColor" => js::answer(text_color(js::arg(m, "raw")?.as_ref())),
        "off" => {
            let id = js::string(m, "id")?;
            json!(matches!(off_map(cx).get(&id), Some(Jv::Bool(true))))
        }
        _ => return Err(super::unknown("look", op)),
    })
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        "save" => {
            let id = js::string(m, "id")?;
            let app = js::need(m, "app")?;
            json!(save(cx, &id, app)?)
        }
        "setOff" => {
            let id = js::string(m, "id")?;
            let off = js::boolean(m, "off")?;
            let mut map = Jv::Obj(off_map(cx));
            if off {
                js::assign(&mut map, &id, Jv::Bool(true))?;
            } else {
                js::delete(&mut map, &id)?;
            }
            pjs::write(cx, &keys::AREGOLAND_SPACE_LOOK_OFF, &map.text());
            Value::Null
        }
        _ => return Err(super::unknown("look", op)),
    })
}
