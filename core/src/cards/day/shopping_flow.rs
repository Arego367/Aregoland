//! The shopping list's rules the web still decided until 4460ay (cover 4460;
//! card 5 5.62, 794/807, 2945 step-i, 3005ai, 3301 H5c, 4350c), questions of
//! part `tasks` beside [`super::shopping`]:
//!
//! * `shopGroups` — the view by store: removed items out, the store trimmed,
//!   one bucket per store in the order met, the stores in the platform's
//!   collation with the „egal" bucket (`""`) last. The collation is the
//!   platform's: each store's place is asked back as `{need: order}` and the
//!   adapter hands in the places of all of them at once (equal names, equal
//!   places); equal places keep the order met.
//! * `shopBought` — whether anybody's tick stands on bought.
//! * `shopAudience` — whom an announcement of the list reaches: nobody from a
//!   profile's list without its keys here (`me` empty), the recipients without
//!   empty ids and without me, nobody when none is left; with them the list's
//!   payload and the ids whose consent gates my name in it (the recipients and
//!   every active member).
//! * `shopIdState` — what the profiles' tagged pots hold (`readState`): every
//!   further identity's items, pantry or roster, each entry tagged
//!   `<identity>|<id>` with its stamp (an item's latest anchor, else
//!   `updatedAt ?? ""`).
//! * `shopQueueKeep` — the waiting entries of a line that have a message.
//! * `shopAfterSend` — what a line's waiting list becomes after a send: with
//!   the sent version only when one entry holds exactly it (`JSON.stringify`
//!   equal), the others stay; without it, cleared; `null` = leave it lying.
//! * `shopLegacy` — the move of the old device-local version (4350c): a line
//!   this account cannot name stays lying (`skip`); the newest object of the
//!   old list goes in as the message my device would have sent, unless a
//!   version already waits.

use crate::jsv::jv::{type_error, Jv, U16};
use crate::viewmodel::CoreError;

use super::js::{def, get, iterate, or_undef, same, to_str, truthy};
use super::shopping::{buyers, changed_at, trim_of, wrap};
use super::store::stringify;
use super::tasks::{obj, Session};

type R<T> = Result<T, CoreError>;

/// `groupByStore(items)`; `None` while a store's place is still asked.
fn groups(s: &mut Session, items: Option<&Jv>) -> R<Option<Jv>> {
    let mut map: Vec<(U16, Vec<Jv>)> = Vec::new();
    let mut at: std::collections::HashMap<U16, usize> = std::collections::HashMap::new();
    for it in iterate(items)? {
        if truthy(get(Some(&it), "removed")?) {
            continue;
        }
        let store = match get(Some(&it), "store")? {
            None | Some(Jv::Null) => Vec::new(),
            x => trim_of(x)?,
        };
        match at.get(&store) {
            Some(&i) => map[i].1.push(it),
            None => {
                at.insert(store.clone(), map.len());
                map.push((store, vec![it]));
            }
        }
    }
    let mut placed: Vec<(Option<f64>, U16, Vec<Jv>)> = Vec::with_capacity(map.len());
    let mut asked = false;
    for (store, bucket) in map {
        let place = if store.is_empty() {
            None
        } else {
            match s.clock.order(&store) {
                Some(p) => Some(p),
                None => {
                    asked = true;
                    None
                }
            }
        };
        placed.push((place, store, bucket));
    }
    if asked {
        return Ok(None);
    }
    // The „egal" bucket last; equal places keep the order met (a stable sort).
    placed.sort_by(|(a, _, _), (b, _, _)| match (a, b) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, _) => std::cmp::Ordering::Greater,
        (_, None) => std::cmp::Ordering::Less,
        (Some(x), Some(y)) => x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal),
    });
    Ok(Some(Jv::Arr(placed.into_iter().map(|(_, store, items)| obj(vec![("store", Jv::Str(store)), ("items", Jv::Arr(items))])).collect())))
}

/// `announceShoppingListTo`'s audience, `null` when it reaches nobody.
fn audience(s: &Session, scope: Option<&Jv>, me: Option<&Jv>, recipients: Option<&Jv>) -> R<Jv> {
    if truthy(scope) && !truthy(me) {
        return Ok(Jv::Null);
    }
    let mut to = Vec::new();
    for id in array_of(recipients, "recipientDeviceIds.filter")? {
        if truthy(Some(&id)) && !same(Some(&id), me) {
            to.push(id);
        }
    }
    if to.is_empty() {
        return Ok(Jv::Null);
    }
    let payload = s.shop_payload(scope);
    let mut gate = to.clone();
    for m in s.shop_active(scope)? {
        gate.push(or_undef(get(Some(&m), "deviceId")?.cloned()));
    }
    Ok(obj(vec![("to", Jv::Arr(to)), ("gate", Jv::Arr(gate)), ("payload", payload)]))
}

/// `list.filter(…)`: only an array has it.
fn array_of(v: Option<&Jv>, what: &str) -> R<Vec<Jv>> {
    match def(v) {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        _ => Err(type_error(&format!("{what} is not a function"))),
    }
}

/// `e.updatedAt ?? ""`.
fn stamp_or_empty(e: &Jv) -> R<Jv> {
    Ok(match get(Some(e), "updatedAt")? {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => x.clone(),
    })
}

/// The tagged pot's state of one kind: `item`, `pantry` or `member`.
fn id_state(s: &Session, kind: &[u16]) -> R<Jv> {
    let kind = String::from_utf16_lossy(kind);
    let mut out = Vec::new();
    for sc in s.shop_scopes() {
        let (list, id_key) = match kind.as_str() {
            "item" => (s.shop_items(Some(&sc)), "id"),
            "pantry" => (s.shop_pantry(Some(&sc)), "id"),
            "member" => (s.shop_members(Some(&sc)), "deviceId"),
            _ => return Err(type_error("Cannot destructure property 'load' of undefined")),
        };
        for e in list {
            let id = get(Some(&e), id_key)?.cloned();
            let at = if kind == "item" { changed_at(Some(&e))? } else { stamp_or_empty(&e)? };
            out.push(wrap(Some(&sc), id.as_ref(), &e, at));
        }
    }
    Ok(Jv::Arr(out))
}

/// `!!e && typeof e === "object"` — `undefined` is the marker.
fn is_object(e: &Jv) -> bool {
    matches!(def(Some(e)), Some(Jv::Obj(_) | Jv::Arr(_)))
}

/// `loadQueue`'s shape filter.
fn queue_keep(items: Option<&Jv>) -> R<Jv> {
    let mut out = Vec::new();
    for e in array_of(items, "items.filter")? {
        if is_object(&e) && truthy(get(Some(&e), "msg")?) {
            out.push(e);
        }
    }
    Ok(Jv::Arr(out))
}

/// `JSON.stringify(e.msg.payload)`.
fn payload_text(e: &Jv) -> R<Option<String>> {
    let msg = get(Some(e), "msg")?;
    Ok(get(msg, "payload")?.and_then(stringify))
}

/// `removeShoppingPending`'s decision: the list to write, or `null`.
fn after_send(items: Option<&Jv>, sent: Option<&Jv>) -> R<Jv> {
    let items = array_of(items, "items.some")?;
    if items.is_empty() {
        return Ok(Jv::Null);
    }
    let Some(sent) = def(sent) else {
        return Ok(Jv::Arr(Vec::new()));
    };
    let sent = stringify(sent);
    let mut keep = Vec::new();
    let mut found = false;
    for e in items {
        if payload_text(&e)? == sent {
            found = true;
        } else {
            keep.push(e);
        }
    }
    Ok(if found { Jv::Arr(keep) } else { Jv::Null })
}

/// `migrateLegacyShoppingPending` for one old key.
fn legacy(me: Option<&Jv>, target: Option<&Jv>, old: Option<&Jv>, queued: Option<&Jv>) -> R<Jv> {
    if !truthy(me) || !truthy(target) {
        return Ok(obj(vec![("skip", Jv::Bool(true))]));
    }
    let newest = array_of(old, "old.filter")?.into_iter().filter(is_object).last();
    let msg = match &newest {
        Some(p) if !truthy(queued) => obj(vec![("_t", Jv::s("shopping_list_post")), ("senderDeviceId", or_undef(me.cloned())), ("payload", p.clone())]),
        _ => super::js::undef(),
    };
    Ok(obj(vec![("msg", msg), ("moved", Jv::Bool(newest.is_some()))]))
}

/// The question names of this piece.
pub fn query(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Option<Jv>>> {
    Ok(Some(match q {
        "shopGroups" => groups(s, g("items").as_ref())?,
        "shopBought" => Some(Jv::Bool(!buyers(g("item").as_ref())?.is_empty())),
        "shopAudience" => Some(audience(s, g("scope").as_ref(), g("me").as_ref(), g("recipients").as_ref())?),
        "shopIdState" => Some(id_state(s, &to_str(g("kind").as_ref()))?),
        "shopQueueKeep" => Some(queue_keep(g("items").as_ref())?),
        "shopAfterSend" => Some(after_send(g("items").as_ref(), g("sent").as_ref())?),
        "shopLegacy" => Some(legacy(g("me").as_ref(), g("target").as_ref(), g("old").as_ref(), g("queued").as_ref())?),
        _ => return super::household::query(s, q, g),
    }))
}
