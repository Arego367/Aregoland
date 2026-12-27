//! TS `canonicalValue` (`space-cloud-index-write-signature.ts`): the one
//! canonical form a record's write proof signs — keys sorted by their UTF-16
//! units, `writeProof` left out, every other value as `JSON.stringify` writes
//! it. Shared by card 10's house-cloud index proof and card 6's Wünsche proof
//! (4016a), which live in different WebAssembly modules (card 0.134.5).

use super::jv::{str_text, u16s, Jv, U16};

/// The member the proof itself travels in; never part of what it signs.
pub const WRITE_PROOF_FIELD: &str = "writeProof";
/// The field in which a marked house file carries the state it was marked on (7106).
pub const MARKED_ON: &str = "markedOn";

/// TS `canonicalValue`: sorted keys (UTF-16 order), `writeProof` left out.
pub fn canonical_value(v: Option<&Jv>) -> String {
    let mut out = String::new();
    canon_into(v, &mut out);
    out
}

fn canon_into(v: Option<&Jv>, out: &mut String) {
    match v {
        None | Some(Jv::Null) => out.push_str("null"),
        Some(Jv::Arr(a)) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canon_into(Some(x), out);
            }
            out.push(']');
        }
        Some(Jv::Obj(o)) => {
            // The members with their values at hand: a lookup by name per key
            // would make a wide record quadratic (4016a's attack test).
            let mut keys: Vec<(U16, &Jv)> = o.iter().filter(|(k, _)| *k != WRITE_PROOF_FIELD).map(|(k, v)| (u16s(k), v)).collect();
            keys.sort_by(|a, b| a.0.cmp(&b.0));
            out.push('{');
            for (i, (units, v)) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&str_text(units));
                out.push(':');
                canon_into(Some(v), out);
            }
            out.push('}');
        }
        Some(x) => out.push_str(&x.text()),
    }
}

