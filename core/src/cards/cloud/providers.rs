//! The JSON face of the provider parts (3835h): `url` (`provider_url.rs`),
//! `secrets` (`secrets.rs`), `access` (`access.rs`) and `wallet`
//! (`wallet.rs`). Records and configs cross as their JSON TEXT (member order
//! kept); a value that may be `undefined` on the web is an absent member.
//!
//! ```text
//! questions {"url":     {"q": "scheme" | "local" | "problem" | "nextcloudRoot" | "field", …}}
//!           {"secrets": {"q": "get" | "list" | "extract" | "strip" | "fields", …}}
//!           {"access":  {"q": "get" | "knownToRemoved", …}}
//!           {"wallet":  {"q": "any" | "list" | "createProblem" | "edit" | "testStart", …}}
//!           {"pkce":    {"q": "verifier" | "challenge" | "state" | "authorizeUrl" | "redirectUsable" |
//!                             "pendingIs" | "refreshInput" | "refreshToken" | "token" | "list", …}}
//! actions   {"secrets": {"op": "save" | "remove" | "set" | "setWallet" | "prune", …}}
//!           {"access":  {"op": "set" | "clear" | "apply", …}}
//!           {"wallet":  {"op": "create" | "update" | "tested" | "quota" | "delete", …}}
//!           {"pkce":    {"op": "remember" | "clear" | "consume" | "add" | "updateTokens" | "markTest", …}}
//! ```
//!
//! Actions answer the window events in the web's order (`events`) and the
//! records the adapter hands to the sync engine.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

use super::provider_url::{ensure_scheme, is_local_host, nextcloud_root, url_field, url_problem};
use super::secrets::{extract, secret_fields, slot_id, strip, Secrets};
use super::wallet::{parts_of, Changed, Wallet};
use super::{access, pkce, Obj};

pub(super) fn part(p: &str) -> &'static str {
    match p {
        "url" => "url",
        "secrets" => "secrets",
        "access" => "access",
        "pkce" => "pkce",
        _ => "wallet",
    }
}

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

/// A record or config handed over as JSON text.
fn jv_of(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("cloud: a record is no JSON".into()))
}

fn opt_jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    m.opt_string(k).map_err(bad)?.map(|t| jv_of(&t)).transpose()
}

fn text_or_null(v: Option<Jv>) -> Value {
    v.map(|j| Value::String(j.text())).unwrap_or(Value::Null)
}

fn changed_json(done: Changed) -> Value {
    json!({
        "index": text_or_null(done.index),
        "secret": text_or_null(done.secret),
        "events": done.events,
    })
}

pub(super) fn query(cx: &Context, part: &str, v: Value) -> Result<Value, CoreError> {
    let what = "cloud provider question";
    let (q, mut m) = Obj::tagged(v, "q", what).map_err(bad)?;
    let out = match (part, q.as_str()) {
        ("url", "scheme") => Value::String(ensure_scheme(&m.string("value").map_err(bad)?)),
        ("url", "local") => Value::Bool(is_local_host(&m.string("hostname").map_err(bad)?)),
        ("url", "problem") => {
            let provider = m.string("provider").map_err(bad)?;
            let value = m.value("value");
            let parts = parts_of(m.value("parts").as_ref());
            let text = value.as_ref().and_then(Jv::as_str).map(String::from_utf16_lossy);
            url_problem(&provider, text.as_deref(), parts.as_ref()).map(Value::from).unwrap_or(Value::Null)
        }
        ("url", "nextcloudRoot") => {
            let value = m.string("value").map_err(bad)?;
            Value::String(nextcloud_root(&value, parts_of(m.value("parts").as_ref()).as_ref()))
        }
        ("url", "field") => url_field(&m.string("provider").map_err(bad)?).map(Value::from).unwrap_or(Value::Null),
        ("secrets", "get") => {
            let id = m.string("id").map_err(bad)?;
            match Secrets::new(cx).secrets_of(&id)? {
                None => json!({ "found": false }),
                Some(s) => json!({ "found": true, "secrets": text_or_null(s) }),
            }
        }
        ("secrets", "list") => Value::String(Secrets::new(cx).read().text()),
        ("secrets", "extract") => {
            let provider = m.string("provider").map_err(bad)?;
            text_or_null(extract(&provider, opt_jv(&mut m, "config")?.as_ref()))
        }
        ("secrets", "strip") => {
            let provider = m.string("provider").map_err(bad)?;
            let config = jv_of(&m.string("config").map_err(bad)?)?;
            Value::String(strip(&provider, &config).text())
        }
        ("secrets", "fields") => secret_fields(&m.string("provider").map_err(bad)?).map(|f| json!(f)).unwrap_or(Value::Null),
        ("access", "get") => text_or_null(access::get(cx)),
        ("access", "knownToRemoved") => {
            let at = m.opt_string("rotatedAt").map_err(bad)?;
            Value::Bool(access::known_to_removed(cx, at.as_deref()))
        }
        ("wallet", "any") => Value::Bool(Wallet::new(cx).any()?),
        ("wallet", "list") => {
            let owner = m.value("owner").unwrap_or(Jv::Null);
            Value::String(Wallet::new(cx).list(&owner)?.text())
        }
        ("wallet", "createProblem") => {
            let provider = m.string("provider").map_err(bad)?;
            let config = jv_of(&m.string("config").map_err(bad)?)?;
            let parts = parts_of(m.value("parts").as_ref());
            Wallet::new(cx).create_problem(&provider, &config, parts.as_ref()).map(Value::from).unwrap_or(Value::Null)
        }
        ("wallet", "edit") => text_or_null(Wallet::new(cx).for_edit(&m.string("id").map_err(bad)?)?),
        ("wallet", "testStart") => {
            let (rec, config, at) = Wallet::new(cx).test_start(&m.string("id").map_err(bad)?)?;
            json!({ "record": text_or_null(rec), "config": config.text(), "at": at })
        }
        ("pkce", "verifier") => Value::String(pkce::verifier()?),
        ("pkce", "challenge") => Value::String(pkce::challenge(&m.string("verifier").map_err(bad)?)),
        ("pkce", "state") => Value::String(pkce::state()?),
        ("pkce", "authorizeUrl") => {
            let (c, r, st, ch, sc) = (m.string("clientId").map_err(bad)?, m.string("redirectUri").map_err(bad)?, m.string("state").map_err(bad)?, m.string("codeChallenge").map_err(bad)?, m.string("scope").map_err(bad)?);
            Value::String(pkce::authorize_url(&c, &r, &st, &ch, &sc))
        }
        ("pkce", "redirectUsable") => Value::Bool(pkce::redirect_usable(parts_of(m.value("parts").as_ref()).as_ref())),
        ("pkce", "pendingIs") => Value::Bool(pkce::pending_is(cx, &m.string("state").map_err(bad)?)),
        ("pkce", "refreshInput") => match pkce::refresh_input(cx, &m.string("id").map_err(bad)?)? {
            Some((c, r)) => json!({ "clientId": c.to_value(), "refreshToken": r.to_value() }),
            None => Value::Null,
        },
        ("pkce", "refreshToken") => pkce::refresh_token(cx, &m.string("id").map_err(bad)?)?.map(|t| t.to_value()).unwrap_or(Value::Null),
        ("pkce", "token") => match pkce::token(cx, &m.string("id").map_err(bad)?)? {
            None => Value::Null,
            Some(pkce::Token::Valid(t)) => json!({ "valid": t.to_value() }),
            Some(pkce::Token::Refresh { client_id, refresh_token }) => json!({ "refresh": { "clientId": client_id.to_value(), "refreshToken": refresh_token.to_value() } }),
        },
        ("pkce", "list") => Value::String(pkce::list(cx)?.text()),
        (p, other) => return Err(bad(format!("cloud {p} question: unknown variant `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}

pub(super) fn act(cx: &Context, part: &str, v: Value) -> Result<Value, CoreError> {
    let what = "cloud provider action";
    let (op, mut m) = Obj::tagged(v, "op", what).map_err(bad)?;
    let out = match (part, op.as_str()) {
        ("secrets", "save") => {
            let rec = jv_of(&m.string("record").map_err(bad)?)?;
            let mut s = Secrets::new(cx);
            let ret = s.save(&rec)?;
            json!({ "ret": ret, "events": s.events })
        }
        ("secrets", "remove") => {
            let id = m.string("id").map_err(bad)?;
            let mut s = Secrets::new(cx);
            let ret = s.remove(&id)?;
            json!({ "ret": ret, "events": s.events })
        }
        ("secrets", "set") => {
            let folder = m.value("folderId").unwrap_or(Jv::s("undefined"));
            let position = m.value("position").unwrap_or(Jv::s("undefined"));
            let provider = m.string("provider").map_err(bad)?;
            let config = opt_jv(&mut m, "config")?;
            let mut s = Secrets::new(cx);
            let rec = s.set(slot_id(&folder, &position), folder, position, &provider, config.as_ref())?;
            json!({ "record": text_or_null(rec), "events": s.events })
        }
        ("secrets", "setWallet") => {
            let id = m.string("id").map_err(bad)?;
            let provider = m.string("provider").map_err(bad)?;
            let config = opt_jv(&mut m, "config")?;
            let mut s = Secrets::new(cx);
            let rec = s.set(id.clone(), Jv::s(&id), Jv::Num(0.0), &provider, config.as_ref())?;
            json!({ "record": text_or_null(rec), "events": s.events })
        }
        ("secrets", "prune") => {
            let folder = m.string("folderId").map_err(bad)?;
            let keep = m.strings("keep").map_err(bad)?;
            let mut s = Secrets::new(cx);
            let removed = s.prune(&folder, &keep)?;
            json!({ "removed": removed, "events": s.events })
        }
        ("access", "set") => {
            let stored = access::set(cx, &m.string("value").map_err(bad)?);
            json!({ "stored": stored, "events": if stored { vec![access::CHANGED] } else { vec![] } })
        }
        ("access", "clear") => {
            access::clear(cx);
            json!({ "events": [access::CHANGED] })
        }
        ("access", "apply") => {
            let value = m.opt_string("value").map_err(bad)?;
            let tell = access::apply(cx, value.as_deref());
            json!({ "events": if tell { vec![access::CHANGED] } else { vec![] } })
        }
        ("wallet", "create") => {
            let uuid = m.string("uuid").map_err(bad)?;
            let provider = m.string("provider").map_err(bad)?;
            let label = m.value("label").unwrap_or(Jv::Null);
            let config = jv_of(&m.string("config").map_err(bad)?)?;
            let quota = m.value("quotaBytes");
            let parts = parts_of(m.value("parts").as_ref());
            match Wallet::new(cx).create(&uuid, &provider, &label, &config, quota.as_ref(), parts.as_ref())? {
                Err(problem) => json!({ "problem": problem }),
                Ok((account, done)) => {
                    let mut j = changed_json(done);
                    j["account"] = Value::String(account.text());
                    j
                }
            }
        }
        ("wallet", "update") => {
            let owner = m.value("owner").unwrap_or(Jv::Null);
            let id = m.string("id").map_err(bad)?;
            let label = m.value("label").unwrap_or(Jv::Null);
            let config = jv_of(&m.string("config").map_err(bad)?)?;
            let quota = m.value("quotaBytes");
            let parts = parts_of(m.value("parts").as_ref());
            match Wallet::new(cx).update(&owner, &id, &label, &config, quota.as_ref(), parts.as_ref())? {
                Err(problem) => json!({ "problem": problem }),
                Ok((account, done)) => {
                    let mut j = changed_json(done);
                    j["account"] = Value::String(account.text());
                    j
                }
            }
        }
        ("wallet", "tested") => {
            let rec = jv_of(&m.string("record").map_err(bad)?)?;
            let at = m.string("at").map_err(bad)?;
            let ok = m.bool("ok").map_err(bad)?;
            changed_json(Wallet::new(cx).tested(&rec, &at, ok)?)
        }
        ("wallet", "quota") => {
            let id = m.string("id").map_err(bad)?;
            let quota = m.value("quotaBytes");
            match Wallet::new(cx).set_quota(&id, quota.as_ref())? {
                None => json!({ "found": false }),
                Some((q, done)) => {
                    let mut j = changed_json(done);
                    j["found"] = Value::Bool(true);
                    j["quota_bytes"] = q.to_value();
                    j
                }
            }
        }
        ("wallet", "delete") => {
            let id = m.string("id").map_err(bad)?;
            changed_json(Wallet::new(cx).delete(&id)?)
        }
        ("pkce", "remember") => {
            pkce::remember(cx, &m.string("pending").map_err(bad)?);
            Value::Null
        }
        ("pkce", "clear") => {
            pkce::clear(cx);
            Value::Null
        }
        ("pkce", "consume") => {
            let state = m.string("state").map_err(bad)?;
            let now = m.value("now").and_then(|n| if let Jv::Num(n) = n { Some(n) } else { None }).unwrap_or(cx.clock.now() as f64);
            text_or_null(pkce::consume(cx, &state, now))
        }
        ("pkce", "add") => {
            let uuid = m.string("uuid").map_err(bad)?;
            let label = m.value("label").unwrap_or(Jv::Null);
            let tokens = jv_of(&m.string("tokens").map_err(bad)?)?;
            let (client, scope) = (m.string("clientId").map_err(bad)?, m.string("scope").map_err(bad)?);
            let saved = pkce::add(cx, &uuid, &label, &tokens, &client, &scope)?;
            json!({ "index": saved.record.text(), "events": saved.events })
        }
        ("pkce", "updateTokens") => {
            let id = m.string("id").map_err(bad)?;
            let access = m.value("access").unwrap_or(Jv::Null);
            let expires = m.value("expires").unwrap_or(Jv::Null);
            let refresh = m.value("refresh");
            match pkce::update_tokens(cx, &id, &access, &expires, refresh.as_ref())? {
                None => json!({ "index": null, "events": [] }),
                Some(s) => json!({ "index": s.record.text(), "events": s.events }),
            }
        }
        ("pkce", "markTest") => {
            let id = m.string("id").map_err(bad)?;
            let ok = m.bool("ok").map_err(bad)?;
            let (at, saved) = pkce::mark_test(cx, &id, ok)?;
            match saved {
                None => json!({ "at": at, "index": null, "events": [] }),
                Some(s) => json!({ "at": at, "index": s.record.text(), "events": s.events }),
            }
        }
        (p, other) => return Err(bad(format!("cloud {p} action: unknown variant `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}
