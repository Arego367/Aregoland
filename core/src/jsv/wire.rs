//! Reading a card's actions and questions off their JSON by hand.
//!
//! The shape is what serde's `tag`/`rename_all = "camelCase"`/
//! `deny_unknown_fields` would take — `{"op": "ticketRead", "ticket": "…"}`,
//! an `Option` member absent or `null` is `None`, a member nobody reads is an
//! error. Why not derived: an internally tagged enum buffers through serde's
//! `Content`, which is generated anew for every variant's fields; for this
//! part's thirty-odd variants that came to ~100 kB of WebAssembly (3642bi).
//! Reading a `serde_json::Value` uses code the core carries anyway.

use serde_json::{Map, Value};

/// One object's members, read once each; [`Members::done`] refuses the rest.
pub struct Members {
    what: &'static str,
    m: Map<String, Value>,
}

impl Members {
    /// The object `v` with its tag `tag` taken out: (tag value, members).
    pub fn tagged(v: Value, tag: &str, what: &'static str) -> Result<(String, Members), String> {
        let Value::Object(mut m) = v else { return Err(format!("{what}: expected an object")) };
        let t = match m.remove(tag) {
            Some(Value::String(s)) => s,
            Some(_) => return Err(format!("{what}: `{tag}` is no string")),
            None => return Err(format!("{what}: missing field `{tag}`")),
        };
        Ok((t, Members { what, m }))
    }

    pub fn object(v: Value, what: &'static str) -> Result<Members, String> {
        match v {
            Value::Object(m) => Ok(Members { what, m }),
            _ => Err(format!("{what}: expected an object")),
        }
    }

    pub fn string(&mut self, k: &str) -> Result<String, String> {
        match self.m.remove(k) {
            Some(Value::String(s)) => Ok(s),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    pub fn opt_string(&mut self, k: &str) -> Result<Option<String>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
        }
    }

    pub fn number(&mut self, k: &str) -> Result<f64, String> {
        match self.m.remove(k) {
            Some(Value::Number(n)) => n.as_f64().ok_or_else(|| format!("{}: `{k}` is no number", self.what)),
            Some(_) => Err(format!("{}: `{k}` is no number", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    pub fn list(&mut self, k: &str) -> Result<Vec<Value>, String> {
        match self.m.remove(k) {
            Some(Value::Array(a)) => Ok(a),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    pub fn bool(&mut self, k: &str) -> Result<bool, String> {
        match self.m.remove(k) {
            Some(Value::Bool(b)) => Ok(b),
            Some(_) => Err(format!("{}: `{k}` is no boolean", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    pub fn opt_number(&mut self, k: &str) -> Result<Option<f64>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Number(n)) => Ok(n.as_f64()),
            Some(_) => Err(format!("{}: `{k}` is no number", self.what)),
        }
    }

    /// Any JSON value; absent is `undefined` (`None`), `null` is `Some(Null)`.
    pub fn value(&mut self, k: &str) -> Option<Value> {
        self.m.remove(k)
    }

    pub fn strings(&mut self, k: &str) -> Result<Vec<String>, String> {
        match self.m.remove(k) {
            Some(Value::Array(a)) => a
                .into_iter()
                .map(|x| match x {
                    Value::String(s) => Ok(s),
                    _ => Err(format!("{}: `{k}` holds a non-string", self.what)),
                })
                .collect(),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    /// A list of strings, `None` when absent or `null` (4616a).
    pub fn opt_strings(&mut self, k: &str) -> Result<Option<Vec<String>>, String> {
        match self.m.get(k) {
            None | Some(Value::Null) => {
                self.m.remove(k);
                Ok(None)
            }
            Some(_) => self.strings(k).map(Some),
        }
    }

    /// Any value (absent is an error; 3642t).
    pub fn required(&mut self, k: &str) -> Result<Value, String> {
        self.m.remove(k).ok_or_else(|| format!("{}: missing field `{k}`", self.what))
    }

    /// Any value, `None` when absent (3642t: a member that may be `undefined`).
    pub fn opt_value(&mut self, k: &str) -> Result<Option<Value>, String> {
        Ok(self.m.remove(k))
    }

    pub fn opt_list(&mut self, k: &str) -> Result<Option<Vec<Value>>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => Ok(Some(a)),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
        }
    }

    /// Every member was read: anything left is unknown.
    pub fn done(self) -> Result<(), String> {
        match self.m.keys().next() {
            None => Ok(()),
            Some(k) => Err(format!("{}: unknown field `{k}`", self.what)),
        }
    }
}
