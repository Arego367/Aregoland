//! The waiting line of a Haus's booking and absence messages (4350a, 4460cu;
//! card 6 6.11, 6.12), moved from `src/app/lib/house-relay-pending.ts`: one
//! entry per action, its key the part's `pendingKey`. Both parts answer the
//! same two questions:
//!
//! * `pendingRest` — what stays when a message is queued: every entry with
//!   another key (the newer message replaces the older one; the web appends
//!   it, stamped with its receipt).
//! * `pendingDrop` — what a removal leaves: without an entry with that key
//!   (and, when a message is named, exactly that message — `JSON.stringify`
//!   equal, so a newer one queued meanwhile stays) the list, else `null`
//!   (nothing went: nothing is written).
//!
//! What stays on the web: the pot's store, the receipt stamp, the write and
//! its notice.

use crate::jsv::jv::{type_error, Jv};

use super::js::{def, get, same, R};
use super::{arg, store};

fn entries(a: &Jv, what: &str) -> R<Vec<Jv>> {
    match arg(a, "items") {
        Some(Jv::Arr(l)) => Ok(l.clone()),
        _ => Err(type_error(&format!("items.{what} is not a function"))),
    }
}

/// `load(roomId).filter((q) => q.key !== key)`.
pub fn rest(a: &Jv) -> R<Jv> {
    let key = arg(a, "key");
    let mut out = Vec::new();
    for q in entries(a, "filter")? {
        if !same(get(Some(&q), "key")?, key) {
            out.push(q);
        }
    }
    Ok(Jv::Arr(out))
}

/// `remove(roomId, key, msg?)`'s list to write, or `null`.
pub fn drop(a: &Jv) -> R<Jv> {
    let key = arg(a, "key");
    let msg = arg(a, "msg");
    let items = entries(a, "filter")?;
    let n = items.len();
    let mut keep = Vec::with_capacity(n);
    for q in items {
        let hit = same(get(Some(&q), "key")?, key)
            && match msg {
                None => true,
                Some(m) => def(get(Some(&q), "msg")?).and_then(store::stringify) == store::stringify(m),
            };
        if !hit {
            keep.push(q);
        }
    }
    Ok(if keep.len() == n { Jv::Null } else { Jv::Arr(keep) })
}
