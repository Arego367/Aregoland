//! The Nest invitation's rules (5737b; plan 5594c D1, ceo 5594d; card 10
//! 10.77), asked by `src/app/lib/nest/nest-invite.ts` as card Cloud part
//! `nestInvite`:
//!
//! * `offer` — does an offer have the shape the Nest gave it (place id, an
//!   `http(s)` Nest address, the place's own device id and key, key half, a
//!   24-character tag, a 43-character claim, a share or none, the child flag,
//!   the owner's name and device, a sent time) and is it still good at `now`
//!   — `until` in the future and no further than the claim's 7 days (5736)
//!   plus an hour of clock skew;
//! * `answer` — a decline (`decision: "declined"`) for a place on an
//!   `http(s)` Nest, with its time; accepting has no answer;
//! * `id` — an invitation's id: the Nest's origin and the place (`origin#id`),
//!   the same on every device whatever path or slash the address carried;
//! * `held` / `sent` — the guest's and the owner's pot entries (the offer plus
//!   `id`, `answer?`, `updatedAt`; the note `id`, `placeId`, `nest`,
//!   `contactDeviceId`, `until`, `withdrawn?`, `deviceId?` and `child?` (the
//!   place's own id and the child flag, 5738), `updatedAt`; the guest's entry
//!   may carry `heldAt`, a claim our server held, 5738), each gone at its
//!   `until`;
//! * `take` — an incoming offer against the held ids: `new`, `have` (already
//!   held, answered or not — never opened again) or `refuse`;
//! * `stamp` — the time of a change that must win over the entry it replaces
//!   (strictly later than its `updatedAt`, never before now);
//! * `claimed` — what the Nest's answer to the guest's claim means (5738):
//!   `taken`, `held` (our server holds the place's link — a child's device
//!   waits for the guardian), `busy`, `gone` or `refused`;
//! * `approve` — the held devices the owner's app says yes to by itself
//!   (5738 D3): a pending hold whose id is the place of an open child's note;
//! * `verdict` — what becomes of a decline: `unknown` (no note of an offer),
//!   `stranger` (not from the person it went to), `withdrawn` (done before),
//!   then `ask` (read the place's state), and with the state: `claimed`
//!   (active — a DELETE would start its removal, 10.81, so nothing), `withdraw`
//!   (still invited), `gone` (the Nest has no such place: noted as withdrawn).
//!
//! The lists themselves, the pots, the Nest calls and the queues stay on the
//! web; the times arrive as numbers.

use serde_json::Value;

use super::Obj;
use crate::viewmodel::CoreError;

/// The claim's lifetime (5736) plus an hour of clock skew.
pub const MAX_LIFETIME_MS: f64 = 7.0 * 24.0 * 3_600_000.0 + 3_600_000.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn json(m: &mut Obj, k: &str) -> Result<Value, CoreError> {
    let t = m.string(k).map_err(bad)?;
    serde_json::from_str(&t).map_err(|_| bad(format!("cloud nestInvite: `{k}` is no JSON")))
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(crate::jsv::jv::Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestInvite: `{k}` is no number"))),
    }
}

fn text<'a>(o: &'a Value, k: &str, max: usize) -> Option<&'a str> {
    o.get(k).and_then(Value::as_str).filter(|s| !s.is_empty() && s.chars().count() <= max)
}

fn token(s: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `new Date(x).toISOString()`'s form — the only form the app writes.
fn iso(s: &str) -> bool {
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| r.into_iter().all(|i| b.get(i).is_some_and(u8::is_ascii_digit));
    (b.len() == 24 || b.len() == 20)
        && digits(0..4) && b[4] == b'-' && digits(5..7) && b[7] == b'-' && digits(8..10) && b[10] == b'T'
        && digits(11..13) && b[13] == b':' && digits(14..16) && b[16] == b':' && digits(17..19)
        && if b.len() == 24 { b[19] == b'.' && digits(20..23) && b[23] == b'Z' } else { b[19] == b'Z' }
}

/// The origin of an `http(s)` address, as the web's `URL.origin` gives it for
/// the addresses a Nest has; `None` for anything else.
pub fn origin(url: &str) -> Option<String> {
    let lower = url.trim().to_ascii_lowercase();
    let (scheme, rest, default) = if let Some(r) = lower.strip_prefix("http://") {
        ("http", r, ":80")
    } else if let Some(r) = lower.strip_prefix("https://") {
        ("https", r, ":443")
    } else {
        return None;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains('@') || host.contains(char::is_whitespace) {
        return None;
    }
    let host = host.strip_suffix(default).unwrap_or(host);
    Some(format!("{scheme}://{host}"))
}

fn nest_ok(o: &Value) -> bool {
    text(o, "nest", 512).is_some_and(|n| origin(n).is_some())
}

fn place_ok(o: &Value) -> bool {
    text(o, "placeId", 64).is_some_and(|p| token(p, 1, 64))
}

/// The invitation's id: `origin#placeId`.
pub fn invite_id(nest: &str, place: &str) -> Option<String> {
    origin(nest).map(|o| format!("{o}#{place}"))
}

fn id_of(o: &Value) -> Option<String> {
    invite_id(o.get("nest")?.as_str()?, o.get("placeId")?.as_str()?)
}

/// An offer of the Nest's shape, good at `now` (all but `nestDeviceId`).
fn offer_ok(o: &Value, now: f64) -> bool {
    let until = o.get("until").and_then(Value::as_f64);
    let share_ok = match o.get("share") {
        Some(Value::Null) => true,
        Some(v) => v.as_u64().is_some_and(|n| n <= 9_007_199_254_740_991),
        None => false,
    };
    o.is_object()
        && place_ok(o)
        && nest_ok(o)
        && text(o, "deviceId", 128).is_some()
        && o.get("publicKeyJwk").is_some_and(Value::is_object)
        && text(o, "keyHalf", 256).is_some()
        && text(o, "tag", 24).is_some_and(|t| token(t, 24, 24))
        && text(o, "claim", 43).is_some_and(|c| token(c, 43, 43))
        && until.is_some_and(|u| u.is_finite() && u > now && u <= now + MAX_LIFETIME_MS)
        && share_ok
        && o.get("child").is_some_and(Value::is_boolean)
        && o.get("ownerName").and_then(Value::as_str).is_some_and(|n| n.chars().count() <= 200)
        && text(o, "ownerDeviceId", 128).is_some()
        && text(o, "sentAt", 64).is_some_and(iso)
}

/// An offer of the Nest's shape, good at `now`.
pub fn offer_full(o: &Value, now: f64) -> bool {
    // `nestDeviceId` is null or a short text; every other member as `offer_ok`.
    let nd = matches!(o.get("nestDeviceId"), Some(Value::Null)) || text(o, "nestDeviceId", 128).is_some();
    nd && offer_ok(o, now)
}

fn answer_ok(o: &Value) -> bool {
    o.is_object() && place_ok(o) && nest_ok(o) && o.get("decision").and_then(Value::as_str) == Some("declined")
        && text(o, "answeredAt", 64).is_some_and(iso)
}

fn updated_ok(o: &Value) -> bool {
    text(o, "updatedAt", 64).is_some_and(iso)
}

fn held_ok(o: &Value, now: f64) -> bool {
    offer_full(o, now)
        && o.get("id").and_then(Value::as_str).is_some_and(|id| id_of(o).as_deref() == Some(id))
        && match o.get("answer") {
            None => true,
            Some(a) => matches!(a.as_str(), Some("accepted" | "declined")),
        }
        && match o.get("heldAt") {
            None => true,
            Some(h) => h.as_str().is_some_and(iso),
        }
        && updated_ok(o)
}

fn sent_ok(o: &Value, now: f64) -> bool {
    o.is_object()
        && place_ok(o)
        && nest_ok(o)
        && o.get("id").and_then(Value::as_str).is_some_and(|id| id_of(o).as_deref() == Some(id))
        && text(o, "contactDeviceId", 128).is_some()
        && o.get("until").and_then(Value::as_f64).is_some_and(|u| u.is_finite() && u > now)
        && match o.get("withdrawn") {
            None => true,
            Some(w) => w.is_boolean(),
        }
        && match o.get("deviceId") {
            None => true,
            Some(_) => text(o, "deviceId", 128).is_some(),
        }
        && match o.get("child") {
            None => true,
            Some(c) => c.is_boolean(),
        }
        && updated_ok(o)
}

/// 5738: what the Nest's answer to a claim means for the guest's entry.
/// `taken` (200 and `ok`): the place is the guest's — add it to the own list;
/// `held` (409 `link_refused`): our server did not take the place's link yet —
/// a child's new storage device waits for the guardian's yes (1951b), or a
/// stale voucher — the claim stays good, try again when the hold changes;
/// `busy` (409 `claiming`, 429): another try is running or the brake is on —
/// later; `gone` (410, 401: the claim's key is no longer there): claimed by
/// another own device, withdrawn or past its time — nothing to do here;
/// `refused`: anything else (a broken request) — the entry stays open.
pub fn claim_verdict(status: f64, ok: bool, error: Option<&str>) -> &'static str {
    match (status as u32, ok, error) {
        (200, true, _) => "taken",
        (409, _, Some("link_refused")) => "held",
        (409, _, Some("claiming")) | (429, ..) => "busy",
        (410, ..) | (401, ..) => "gone",
        _ => "refused",
    }
}

/// 5738 (D3): the held devices the owner's app may say yes to by itself —
/// each `pending` hold whose device id is the place of an open note for a
/// child's place (not withdrawn, not past `until`). Answers
/// `[{ deviceId, childId, contactDeviceId }]`; the web then checks that the
/// child is the person the place was offered to (its delivery index).
pub fn approvals(holds: &Value, notes: &Value, now: f64) -> Value {
    let notes: Vec<&Value> = notes
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|n| sent_ok(n, now) && n.get("withdrawn") != Some(&Value::Bool(true)) && n.get("child") == Some(&Value::Bool(true)))
                .collect()
        })
        .unwrap_or_default();
    let mut out = Vec::new();
    for h in holds.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        if h.get("state").and_then(Value::as_str) != Some("pending") {
            continue;
        }
        let (Some(dev), Some(child)) = (text(h, "deviceId", 128), text(h, "childId", 128)) else { continue };
        if let Some(n) = notes.iter().find(|n| text(n, "deviceId", 128) == Some(dev)) {
            out.push(serde_json::json!({ "deviceId": dev, "childId": child, "contactDeviceId": n.get("contactDeviceId").cloned().unwrap_or(Value::Null) }));
        }
    }
    Value::Array(out)
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "limits" => serde_json::json!({ "maxLifetimeMs": MAX_LIFETIME_MS }),
        "offer" => {
            let o = json(m, "offer")?;
            let now = num(m, "now")?;
            Value::Bool(offer_full(&o, now))
        }
        "answer" => Value::Bool(answer_ok(&json(m, "answer")?)),
        "id" => {
            let nest = m.string("nest").map_err(bad)?;
            let place = m.string("placeId").map_err(bad)?;
            invite_id(&nest, &place).map(Value::String).unwrap_or(Value::Null)
        }
        "held" => {
            let o = json(m, "entry")?;
            let now = num(m, "now")?;
            Value::Bool(held_ok(&o, now))
        }
        "sent" => {
            let o = json(m, "entry")?;
            let now = num(m, "now")?;
            Value::Bool(sent_ok(&o, now))
        }
        "take" => {
            let o = json(m, "offer")?;
            let ids = json(m, "ids")?;
            let now = num(m, "now")?;
            if !offer_full(&o, now) {
                Value::String("refuse".into())
            } else {
                let id = id_of(&o).unwrap_or_default();
                let have = ids.as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(id.as_str())));
                Value::String(if have { "have" } else { "new" }.into())
            }
        }
        "claimed" => {
            let status = num(m, "status")?;
            let ok = m.bool("ok").map_err(bad)?;
            let error = m.opt_string("error").map_err(bad)?;
            Value::String(claim_verdict(status, ok, error.as_deref()).into())
        }
        "approve" => {
            let holds = json(m, "holds")?;
            let notes = json(m, "notes")?;
            let now = num(m, "now")?;
            approvals(&holds, &notes, now)
        }
        "stamp" => {
            let updated = num(m, "updatedMs")?;
            let now = num(m, "now")?;
            let at = if updated.is_finite() { now.max(updated + 1.0) } else { now };
            crate::jsv::jv::num_value(at)
        }
        "verdict" => {
            let known = m.bool("known").map_err(bad)?;
            let same = m.bool("samePerson").map_err(bad)?;
            let withdrawn = m.bool("withdrawn").map_err(bad)?;
            let state = m.opt_string("state").map_err(bad)?;
            Value::String(
                match (known, same, withdrawn, state.as_deref()) {
                    (false, ..) => "unknown",
                    (true, false, ..) => "stranger",
                    (true, true, true, _) => "withdrawn",
                    (true, true, false, None) => "ask",
                    (true, true, false, Some("active")) => "claimed",
                    (true, true, false, Some("invited")) => "withdraw",
                    (true, true, false, Some(_)) => "gone",
                }
                .into(),
            )
        }
        other => return Err(bad(format!("cloud nestInvite question: unknown variant `{other}`"))),
    })
}
