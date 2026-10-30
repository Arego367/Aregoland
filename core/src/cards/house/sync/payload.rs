//! Placeholder (4007a): filled by the payload port.

use serde_json::Value;

use super::ask::{Ask, Run};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// The ops of this part (`None` = not one of them).
pub fn run(_cx: &Context, _ask: &mut Ask, op: &str, _m: &mut Members) -> Option<Run<Value>> {
    match op {
        _ => None,
    }
}
