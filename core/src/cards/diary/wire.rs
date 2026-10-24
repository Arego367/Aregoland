//! The diary's actions and questions, read by hand from the JSON value (not
//! by serde's derive: an internally tagged enum per part costs the
//! WebAssembly module ~100 KB of generated readers, measured 3642bk). The
//! shape rules are the same: the tag names the variant in camelCase, every
//! member has its type, an unknown member is refused, never ignored.

use serde_json::{Map, Value};

use super::Zone;

pub(crate) type Read<T> = Result<T, String>;

/// The members of one action or question, taken one by one;
/// [`Members::done`] refuses what is left.
pub(crate) struct Members {
    what: String,
    m: Map<String, Value>,
}

impl Members {
    /// `{"<tag>": "<name>", …}` of part `part`.
    pub fn of(v: Value, tag: &str, part: &str) -> Read<(String, Members)> {
        let Value::Object(mut m) = v else { return Err(format!("diary {part}: an object with \"{tag}\" expected")) };
        let Some(Value::String(name)) = m.remove(tag) else { return Err(format!("diary {part}: missing \"{tag}\"")) };
        Ok((name.clone(), Members { what: format!("{part} {name}"), m }))
    }

    pub fn unknown<T>(&self) -> Read<T> {
        Err(format!("diary: unknown variant \"{}\"", self.what))
    }

    fn bad(&self, k: &str, want: &str) -> String {
        format!("diary {}: \"{k}\" must be {want}", self.what)
    }

    /// As sent (`null` included); `None` when absent (`undefined`).
    pub fn value(&mut self, k: &str) -> Option<Value> {
        self.m.remove(k)
    }

    pub fn need(&mut self, k: &str) -> Read<Value> {
        self.m.remove(k).ok_or_else(|| format!("diary {}: missing \"{k}\"", self.what))
    }

    pub fn string(&mut self, k: &str) -> Read<String> {
        match self.need(k)? {
            Value::String(s) => Ok(s),
            _ => Err(self.bad(k, "a string")),
        }
    }

    /// Absent or `null` is `None`.
    pub fn maybe_string(&mut self, k: &str) -> Read<Option<String>> {
        match self.value(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(self.bad(k, "a string")),
        }
    }

    /// Absent is `false`.
    pub fn flag(&mut self, k: &str) -> Read<bool> {
        match self.value(k) {
            None => Ok(false),
            Some(Value::Bool(b)) => Ok(b),
            Some(_) => Err(self.bad(k, "a boolean")),
        }
    }

    pub fn number(&mut self, k: &str) -> Read<f64> {
        match self.need(k)? {
            Value::Number(n) => Ok(n.as_f64().unwrap_or(f64::NAN)),
            _ => Err(self.bad(k, "a number")),
        }
    }

    pub fn strings(&mut self, k: &str) -> Read<Vec<String>> {
        let Value::Array(a) = self.need(k)? else { return Err(self.bad(k, "a list of strings")) };
        a.into_iter()
            .map(|v| match v {
                Value::String(s) => Ok(s),
                _ => Err(self.bad(k, "a list of strings")),
            })
            .collect()
    }

    /// The zone (`[[ms, offset], …]`); absent is none (UTC).
    pub fn zone(&mut self, k: &str) -> Read<Zone> {
        let Some(v) = self.value(k) else { return Ok(Vec::new()) };
        let Value::Array(a) = v else { return Err(self.bad(k, "a list")) };
        a.into_iter()
            .map(|p| match p.as_array().map(Vec::as_slice) {
                Some([Value::Number(t), Value::Number(o)]) => Ok((t.as_f64().unwrap_or(f64::NAN), o.as_f64().unwrap_or(f64::NAN))),
                _ => Err(self.bad(k, "a list of [ms, offset]")),
            })
            .collect()
    }

    /// `[year, month, day]` of the device's calendar.
    pub fn day(&mut self, k: &str) -> Read<(i64, i64, i64)> {
        match self.need(k)?.as_array().map(Vec::as_slice) {
            Some([Value::Number(y), Value::Number(m), Value::Number(d)]) => match (y.as_i64(), m.as_i64(), d.as_i64()) {
                (Some(y), Some(m), Some(d)) => Ok((y, m, d)),
                _ => Err(self.bad(k, "[year, month, day] in whole numbers")),
            },
            _ => Err(self.bad(k, "[year, month, day]")),
        }
    }

    pub fn done(self) -> Read<()> {
        match self.m.keys().next() {
            None => Ok(()),
            Some(k) => Err(format!("diary {}: unknown member \"{k}\"", self.what)),
        }
    }
}
