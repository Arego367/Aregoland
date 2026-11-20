//! Taking what the own Nest kept while this device was away (4459t; card
//! 10, 4220bn/4353e/5145), moved into the core from `nest-mail-take.ts`:
//!
//! * an item's form before its signature is checked (`itemShape`: id,
//!   author, packet text and signature as texts, a P-256 key);
//! * the packet inside (`innerPacket`: a tag and a payload, both texts);
//! * a body mail's signed form against the body the item names
//!   (`bodyForm`), and the body's fetch plan (`bodyPlan`: a whole positive
//!   size, a lower-case SHA-256 hex, a rest seal at least as large; its
//!   slot, its total and the 4 MiB windows);
//! * the own Nest card from the Nest's answer (`cardFields`, `cardSign`:
//!   signed anew unless the card names a known Nest; `cardLine`) and when
//!   it goes (`cardDrop`: it names no Nest this device knows);
//! * the no-mailbox recheck (`mailboxSkip`: not asked again within an hour);
//! * the page loop (`nestIdOf`, `nextSince`, `pageEnd`);
//! * the mail key (5145: `keyHit`, `keyOpened`) and a sealed row (`rowShape`,
//!   `rowItem`).
//!
//! What stays on the web: the requests to the Nest and their seals,
//! WebCrypto, the partial-body store, the sinks and the diagnostics lines.

use serde_json::{json, Value};

use super::nest_carry::same_device;
use super::Obj;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::CoreError;

/// Pages of the mailbox one round reads.
pub const NEST_MAIL_PAGES_PER_ROUND: f64 = 10.0;
/// A body is fetched in windows of this size.
pub const NEST_BODY_WINDOW: f64 = 4.0 * 1024.0 * 1024.0;
/// Body bytes one round fetches at most.
pub const NEST_BODY_BYTES_PER_ROUND: f64 = 256.0 * 1024.0 * 1024.0;
/// A Nest without a mailbox is asked again after this.
pub const NO_MAILBOX_RECHECK_MS: f64 = 60.0 * 60_000.0;
const MAIL_KEY_KIND: &str = "nest-mail-key";
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud nestMailTake: `{k}` is no JSON"))),
    }
}

fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match v {
        Some(Jv::Obj(o)) => o.get(k),
        _ => None,
    }
}

fn text(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn safe_int(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.fract() == 0.0 && n.abs() <= MAX_SAFE => Some(*n),
        _ => None,
    }
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => x.strict_eq(y),
        (None, None) => true,
        _ => false,
    }
}

/// `nestMailItemHolds`' form checks before the key and the signature.
fn item_shape(item: Option<&Jv>) -> bool {
    let s = |k: &str| text(get(item, k)).is_some();
    let jwk = get(item, "jwk");
    s("id") && s("from") && s("inner") && s("sig")
        && text(get(jwk, "kty")).as_deref() == Some("EC")
        && text(get(jwk, "crv")).as_deref() == Some("P-256")
        && text(get(jwk, "x")).is_some()
        && text(get(jwk, "y")).is_some()
}

/// The body's fetch plan: its slot, total and windows; `None` = refused.
fn body_plan(body: Option<&Jv>) -> Option<Jv> {
    let size = safe_int(get(body, "size")).filter(|n| *n > 0.0)?;
    let sha = text(get(body, "sha")).filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)))?;
    let rest = get(body, "rest").filter(|r| truthy(Some(r)));
    let total = match rest {
        Some(r) => {
            let rs = safe_int(get(Some(r), "size")).filter(|n| *n >= size)?;
            text(get(Some(r), "key"))?;
            rs
        }
        None => size,
    };
    let slot = if rest.is_some() { format!("rest:{sha}") } else { sha };
    let count = (total / NEST_BODY_WINDOW).ceil();
    let mut windows = Vec::new();
    let mut w = 0.0;
    while w < count {
        let from = w * NEST_BODY_WINDOW;
        let len = NEST_BODY_WINDOW.min(total - from);
        let mut o = Jv::obj();
        o.set("w", Jv::Num(w));
        o.set("from", Jv::Num(from));
        o.set("len", Jv::Num(len));
        windows.push(Jv::Obj(o));
        w += 1.0;
    }
    let mut o = Jv::obj();
    o.set("slot", Jv::s(&slot));
    o.set("total", Jv::Num(total));
    o.set("rest", Jv::Bool(rest.is_some()));
    o.set("windows", Jv::Arr(windows));
    Some(Jv::Obj(o))
}

fn known_has(known: Option<&Jv>, id: &str) -> bool {
    matches!(known, Some(Jv::Arr(a)) if a.iter().any(|k| same_device(text(Some(k)).as_deref(), Some(id))))
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let num = |m: &mut Obj, k: &str| -> Option<f64> {
        match m.value(k) {
            Some(Jv::Num(n)) => Some(n),
            _ => None,
        }
    };
    Ok(match q {
        "itemShape" => Value::Bool(item_shape(arg(m, "item")?.as_ref())),
        "innerPacket" => {
            let inner = m.string("inner").map_err(bad)?;
            match Jv::parse(&inner) {
                Some(p) if text(get(Some(&p), "tag")).is_some() && text(get(Some(&p), "payload")).is_some() => {
                    json!({ "tag": text(get(Some(&p), "tag")), "payload": text(get(Some(&p), "payload")) })
                }
                _ => Value::Null,
            }
        }
        "bodyForm" => {
            let (form, body) = (arg(m, "form")?, arg(m, "itemBody")?);
            let f = form.as_ref();
            let ok = truthy(get(f, "first")) && truthy(get(f, "chunks")) && truthy(get(f, "body")) && truthy(body.as_ref())
                && same(get(get(f, "body"), "size"), get(body.as_ref(), "size"))
                && same(get(get(f, "body"), "sha"), get(body.as_ref(), "sha"));
            Value::Bool(ok)
        }
        "bodyPlan" => match body_plan(arg(m, "body")?.as_ref()) {
            Some(p) => Value::String(p.text()),
            None => Value::Null,
        },
        "cardFields" => {
            let nest = arg(m, "nest")?;
            let id = text(get(nest.as_ref(), "id")).unwrap_or_default();
            let jwk = get(nest.as_ref(), "jwk");
            Value::Bool(!id.is_empty() && truthy(get(jwk, "x")) && truthy(get(jwk, "y")))
        }
        "cardSign" => {
            // Signed anew unless the card already names a Nest this device knows.
            let (card, known) = (arg(m, "card")?, arg(m, "known")?);
            let held = text(get(card.as_ref(), "nestId")).filter(|s| !s.is_empty()).is_some_and(|id| known_has(known.as_ref(), &id));
            Value::Bool(!held)
        }
        "cardLine" => {
            let nest = arg(m, "nest")?;
            match text(get(nest.as_ref(), "line")).filter(|s| !s.is_empty()) {
                Some(l) => Value::String(l),
                None => Value::Null,
            }
        }
        "cardDrop" => {
            let (card, known) = (arg(m, "card")?, arg(m, "known")?);
            let drop = text(get(card.as_ref(), "nestId")).filter(|s| !s.is_empty()).is_some_and(|id| !known_has(known.as_ref(), &id));
            Value::Bool(drop)
        }
        "mailboxSkip" => {
            let now = num(m, "now").unwrap_or(f64::NAN);
            let skip = match num(m, "asked") {
                Some(at) => now - at < NO_MAILBOX_RECHECK_MS,
                None => false,
            };
            Value::Bool(skip)
        }
        "nestIdOf" => {
            let (answer, ep) = (arg(m, "answer")?, arg(m, "epId")?);
            let id = text(get(get(answer.as_ref(), "nest"), "id")).filter(|s| !s.is_empty()).or_else(|| text(ep.as_ref())).unwrap_or_default();
            Value::String(id)
        }
        "nextSince" => {
            let since = num(m, "since").unwrap_or(0.0);
            let seq = arg(m, "seq")?;
            let next = match seq {
                Some(Jv::Num(s)) if s > since => s,
                _ => since,
            };
            crate::jsv::jv::num_value(next)
        }
        "pageEnd" => {
            let more = arg(m, "more")?;
            let count = num(m, "count").unwrap_or(0.0);
            Value::Bool(!truthy(more.as_ref()) || count == 0.0)
        }
        "keyHit" => {
            let (hit, on) = (arg(m, "hit")?, arg(m, "onNest")?);
            let jwk = get(on.as_ref(), "jwk");
            let ok = truthy(hit.as_ref()) && truthy(jwk) && same(get(hit.as_ref(), "x"), get(jwk, "x")) && same(get(hit.as_ref(), "y"), get(jwk, "y"));
            Value::Bool(ok)
        }
        "keyOpened" => {
            let (k, on) = (arg(m, "opened")?, arg(m, "onNest")?);
            let jwk = get(on.as_ref(), "jwk");
            let ok = truthy(k.as_ref())
                && text(get(k.as_ref(), "kind")).as_deref() == Some(MAIL_KEY_KIND)
                && text(get(k.as_ref(), "d")).is_some()
                && same(get(k.as_ref(), "x"), get(jwk, "x"))
                && same(get(k.as_ref(), "y"), get(jwk, "y"));
            Value::Bool(ok)
        }
        "rowShape" => {
            let row = arg(m, "row")?;
            Value::Bool(text(get(row.as_ref(), "sealed")).is_some() && text(get(row.as_ref(), "id")).is_some())
        }
        "rowItem" => {
            let (item, id) = (arg(m, "item")?, arg(m, "rowId")?);
            Value::Bool(truthy(item.as_ref()) && same(get(item.as_ref(), "id"), id.as_ref()))
        }
        "limits" => json!({
            "pages": NEST_MAIL_PAGES_PER_ROUND, "window": NEST_BODY_WINDOW, "bytesPerRound": NEST_BODY_BYTES_PER_ROUND, "noMailboxMs": NO_MAILBOX_RECHECK_MS,
        }),
        other => return Err(bad(format!("cloud nestMailTake: unknown question `{other}`"))),
    })
}
