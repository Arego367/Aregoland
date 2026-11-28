//! Which devices of a contact ring (4932d), moved into the core from
//! `src/app/lib/call-targets.ts` (506/538o/635/1561/1650). Asked as card App
//! part `calltargets`, question `collect`:
//!
//! * **the anchor first** — the contact's known device, the pair room of the
//!   open chat: it is what the person called, no claim, so it stands in both
//!   sets and never falls away (`isKnown`);
//! * **then its siblings in list order** — in the narrow set (`resolveCallTargets`,
//!   the one every send and the ring gate use, S12) only the proven part of
//!   the contact's shared list and the person's proven devices; in the wide
//!   set (`resolveAllKnownRooms`, only for clearing the outbox, S15) the lists
//!   as they arrive, claims included — of the raw roster only entries with a
//!   device id, `isMain` only when it is `true`;
//! * **then the guardian's and child's live devices** the own server resolved
//!   (635, both sets);
//! * each device once, never an empty id or this device; each with its pair
//!   room `sort([me, device]).join(':')`.
//!
//! The lists themselves are other cards' answers (the delivery index, the
//! person index, the rosters, the guardian groups): the web hands them in
//! with the question, the core decides what rings.

use serde_json::Value;

use crate::js::js_num;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("calltargets: {why}"))
}

/// `String(v)`.
fn string(v: &Jv) -> U16 {
    match v {
        Jv::Str(u) => u.clone(),
        Jv::Num(n) if n.is_nan() => u16s("NaN"),
        Jv::Num(n) if n.is_infinite() => u16s(if *n > 0.0 { "Infinity" } else { "-Infinity" }),
        Jv::Num(n) => u16s(&js_num(*n)),
        Jv::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Jv::Null => u16s("null"),
        Jv::Arr(l) => {
            let mut out = U16::new();
            for (i, x) in l.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(string(x));
                }
            }
            out
        }
        Jv::Obj(_) => u16s("[object Object]"),
    }
}

/// `deriveRoomId(a, b)`: `[a, b].sort().join(':')`.
pub fn room(a: &Jv, b: &Jv) -> U16 {
    let (x, y) = (string(a), string(b));
    let (lo, hi) = if y < x { (y, x) } else { (x, y) };
    let mut r = lo;
    r.push(b':' as u16);
    r.extend(hi);
    r
}

/// One sibling as the web hands it: its id and its main mark.
struct Sib {
    id: Option<Jv>,
    main: Option<Jv>,
}

fn sib(v: &Jv) -> Sib {
    Sib { id: v.get("deviceId").cloned(), main: v.get("isMain").cloned() }
}

/// `collect(me, contact, siblings)` with the guardian ids.
pub fn collect(me: &Jv, contact: &Jv, sibs: &[Sib], guardians: &[Jv]) -> Jv {
    let mut seen: Vec<Jv> = Vec::new();
    let mut out: Vec<Jv> = Vec::new();
    let mut add = |id: Option<&Jv>, main: Option<&Jv>, known: bool| {
        let Some(id) = id.filter(|i| i.truthy()) else { return };
        if id.strict_eq(me) || seen.iter().any(|s| s.strict_eq(id)) {
            return;
        }
        seen.push(id.clone());
        let mut t = Jv::obj();
        t.set("deviceId", id.clone());
        t.set("roomId", Jv::Str(room(me, id)));
        if let Some(m) = main {
            t.set("isMain", m.clone());
        }
        t.set("isKnown", Jv::Bool(known));
        out.push(Jv::Obj(t));
    };
    add(Some(contact), Some(&Jv::Bool(false)), true);
    for s in sibs {
        let known = s.id.as_ref().is_some_and(|i| i.strict_eq(contact));
        add(s.id.as_ref(), s.main.as_ref(), known);
    }
    for g in guardians {
        add(Some(g), Some(&Jv::Bool(false)), g.strict_eq(contact));
    }
    Jv::Arr(out)
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn list<'a>(a: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match a.get(k) {
        Some(Jv::Arr(l)) => Ok(l),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

/// `{"calltargets": {"q": "collect", "a": "<arguments as JSON text>"}}`:
/// `me`, `contact`, `wide`, `listed` (narrow: the proven shared list; wide:
/// the raw roster), `person` (the person's devices) and `guardians`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "calltargets question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    match q.as_str() {
        "collect" => {}
        other => return Err(bad(format!("no question `{other}`"))),
    }
    let me = a.get("me").cloned().unwrap_or(Jv::s("undefined"));
    let contact = a.get("contact").cloned().unwrap_or(Jv::s("undefined"));
    let wide = matches!(a.get("wide"), Some(Jv::Bool(true)));
    let mut sibs: Vec<Sib> = Vec::new();
    for d in list(&a, "listed")? {
        if wide {
            // `if (d?.deviceId) out.push({ deviceId: d.deviceId, isMain: d.isMain === true })`
            let id = d.get("deviceId").filter(|i| i.truthy());
            if let Some(id) = id {
                sibs.push(Sib { id: Some(id.clone()), main: Some(Jv::Bool(matches!(d.get("isMain"), Some(Jv::Bool(true))))) });
            }
        } else {
            sibs.push(sib(d));
        }
    }
    sibs.extend(list(&a, "person")?.iter().map(sib));
    let guardians = list(&a, "guardians")?;
    Ok(Value::String(collect(&me, &contact, &sibs, guardians).text()))
}
