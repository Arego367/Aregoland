//! The readers of the server's own-account answer (card 2, whoami with the
//! owner's proof; 1276, 1245, 2941h, 3304i), moved into the core from
//! `src/app/lib/account-truth.ts` (3642o, card 2 rest part 6, 3996a): what
//! each question takes from the answer's body — the account-wide age level
//! with the AL-ID, its forced change and the wallet's age, the linked
//! children, the guardian slots, the guardian's confirmation, a child's
//! nickname right, the own AL-ID. Any other shape is `null` (nothing
//! reliable learnt — the caller leaves everything as it is, S10).
//!
//! **Start module** (card 0.134.5): the inbox listener and the ended-account
//! screen ask it, and both can run before the cards module stands.
//!
//! What stays on the web: the signed address, the fetch with its time limit,
//! the HTTP statuses (410 with the server's own body is `deleted`, 404 is
//! „no guardian" for one question) and the JSON reading of the body.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The age levels the server may name (an account's, `ACCOUNT_FSK_LEVELS`, 5022).
const LEVELS: [f64; 7] = [0.0, 6.0, 12.0, 14.0, 16.0, 18.0, 21.0];

#[derive(Debug, Clone)]
pub struct Query {
    ask: String,
    /// The answer's body, `r.json()` as JSON text.
    body: Jv,
    /// The id the question is about (a guardian, a child).
    id: Option<Jv>,
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let mut m = Members::object(v, "truth question")?;
        let ask = m.string("ask")?;
        let body = Jv::parse(&m.string("body")?).ok_or("truth: `body` is no JSON text")?;
        let id = match m.opt_string("id")? {
            Some(t) => Some(Jv::parse(&t).ok_or("truth: `id` is no JSON text")?),
            None => None,
        };
        m.done()?;
        Ok(Query { ask, body, id })
    }
}

/// `data?.k` of what `r.json()` gave: members of an object only.
fn member<'a>(v: &'a Jv, k: &str) -> Option<&'a Jv> {
    v.get(k)
}

/// `k in data` for a JSON object (its own members).
fn has(v: &Jv, k: &str) -> bool {
    v.get(k).is_some()
}

fn text_of(v: &Jv) -> String {
    v.text()
}

/// TS `askAccountTruth`'s reading of a 2xx body.
fn truth(body: &Jv) -> Jv {
    let mut o = Jv::obj();
    let fsk = match member(body, "fsk_stufe") {
        Some(Jv::Num(n)) if LEVELS.contains(n) => *n,
        _ => {
            o.set("status", Jv::s("unknown"));
            return Jv::Obj(o);
        }
    };
    o.set("status", Jv::s("ok"));
    o.set("fsk", Jv::Num(fsk));
    if let Some(Jv::Num(n)) = member(body, "age_proven") {
        o.set("ageProven", Jv::Num(*n));
    }
    if let Some(Jv::Str(a)) = member(body, "al_id") {
        if !a.is_empty() {
            o.set("alId", Jv::Str(a.clone()));
        }
    }
    if let Some(f) = member(body, "al_id_forced") {
        if f.truthy() && matches!(f, Jv::Obj(_) | Jv::Arr(_)) {
            o.set("alIdForced", f.clone());
        }
    }
    Jv::Obj(o)
}

/// The linked children's ids (`linked_children[].child_id`, texts only).
fn children(body: &Jv) -> Option<Jv> {
    let Some(Jv::Arr(list)) = member(body, "linked_children") else { return None };
    Some(Jv::Arr(list.iter().filter_map(|c| match member(c, "child_id") {
        Some(Jv::Str(id)) => Some(Jv::Str(id.clone())),
        _ => None,
    }).collect()))
}

pub fn query(_cx: &Context, q: Query) -> Result<Value, CoreError> {
    let body = &q.body;
    let out: Option<Jv> = match q.ask.as_str() {
        "truth" => Some(truth(body)),
        "children" => children(body),
        // TS `askGuardianStillLinked` after a 2xx.
        "guardianLinked" => {
            if !body.is_obj() || !has(body, "guardian_1") || !has(body, "guardian_2") {
                None
            } else {
                let slots = [member(body, "guardian_1"), member(body, "guardian_2")];
                if slots.iter().any(|g| !matches!(g, Some(Jv::Null) | Some(Jv::Str(_)))) {
                    None
                } else {
                    let id = q.id.as_ref();
                    Some(Jv::Bool(slots.iter().any(|g| matches!((g, id), (Some(a), Some(b)) if a.strict_eq(b)))))
                }
            }
        }
        // TS `askOwnGuardianSlots`.
        "slots" => match member(body, "is_child") {
            Some(Jv::Bool(is_child)) if has(body, "guardian_1") => {
                let guardians: Vec<Jv> = [member(body, "guardian_1"), member(body, "guardian_2")]
                    .into_iter()
                    .filter_map(|g| match g {
                        Some(Jv::Str(s)) if !s.is_empty() => Some(Jv::Str(s.clone())),
                        _ => None,
                    })
                    .collect();
                let mut o = Jv::obj();
                o.set("guardians", Jv::Arr(guardians));
                o.set("isChild", Jv::Bool(*is_child));
                Some(Jv::Obj(o))
            }
            _ => None,
        },
        // TS `askOwnGuardianConfirmed`.
        "confirmed" => match (member(body, "guardian_confirmed"), member(body, "is_child")) {
            (Some(Jv::Bool(c)), Some(Jv::Bool(_))) if body.truthy() => Some(Jv::Bool(*c)),
            _ => None,
        },
        // TS `askChildNicknameSelfEdit`.
        "nickname" => match member(body, "linked_children") {
            Some(Jv::Arr(list)) => {
                let id = q.id.as_ref();
                let row = list.iter().find(|c| matches!((member(c, "child_id"), id), (Some(a), Some(b)) if a.strict_eq(b)));
                match row.and_then(|r| member(r, "nickname_self_edit")) {
                    Some(Jv::Bool(b)) => Some(Jv::Bool(*b)),
                    _ => None,
                }
            }
            _ => None,
        },
        // TS `askOwnAlId`.
        "alId" => match member(body, "al_id") {
            Some(Jv::Str(a)) if !trim(a).is_empty() => Some(Jv::Str(a.clone())),
            _ => None,
        },
        other => return Err(CoreError::Format(format!("truth question: unknown ask `{other}`"))),
    };
    Ok(json!(out.map(|v| text_of(&v))))
}
