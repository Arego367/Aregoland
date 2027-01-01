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
//!           {"storage": {"q": "readS3" | "sign" | "inspect" | "pathPrefix" | "encodeKey" | "canonicalQuery" |
//!                             "xmlTag" | "completeBody" | "hasError" | "webdav" | "webdavUrl" | "webdavParents" |
//!                             "nextcloudDav" | "ocMd5" | "slotDevice" | "slotFor" | "resolveBinding", …}}
//! actions   {"secrets": {"op": "save" | "remove" | "set" | "setWallet" | "prune", …}}
//!           {"access":  {"op": "set" | "clear" | "apply", …}}
//!           {"wallet":  {"op": "create" | "update" | "tested" | "quota" | "delete", …}}
//!           {"pkce":    {"op": "remember" | "clear" | "consume" | "add" | "updateTokens" | "markTest", …}}
//! ```
//!
//! Actions answer the window events in the web's order (`events`) and the
//! records the adapter hands to the sync engine.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

use crate::formats::cross_owner as xo_iv;
use super::provider_url::{ensure_scheme, is_local_host, nextcloud_root, url_field, url_problem};
use super::secrets::{extract, secret_fields, slot_id, strip, Secrets};
use super::wallet::{parts_of, Changed, Wallet};
use super::storage::{self, S3Config};
use super::nest_auth::{Health, Plan, Session};
use super::{access, backup_keys as bk, backup_rules as br, backup_sources as bs, backup_transfer as bt, backup_chunks as bch, restore_answer, offload, media_pressure as mp, holders, transfer, desktop_relay, cross_owner as xo, cross_owner_outbox as xob, cross_owner_send as xos, cross_owner_receive as xor, index::Pots, index_rules as ir, nest_pieces as np, nest_placements as npl, pkce, Obj};
#[cfg(not(target_arch = "wasm32"))]
use super::{file_fetch, list_view};

pub(super) fn part(p: &str) -> &'static str {
    match p {
        "url" => "url",
        "secrets" => "secrets",
        "access" => "access",
        "pkce" => "pkce",
        "storage" => "storage",
        "nestAuth" => "nestAuth",
        "nestPieces" => "nestPieces",
        "nestPlacements" => "nestPlacements",
        "folderSync" => "folderSync",
        "indexRules" => "indexRules",
        "backupRules" => "backupRules",
        "backupKeys" => "backupKeys",
        "backupSources" => "backupSources",
        "backupTransfer" => "backupTransfer",
        "backupChunks" => "backupChunks",
        "restoreAnswer" => "restoreAnswer",
        "offload" => "offload",
        "holders" => "holders",
        "transfer" => "transfer",
        "desktopRelay" => "desktopRelay",
        "crossOwner" => "crossOwner",
        "crossOwnerOutbox" => "crossOwnerOutbox",
        "houseProofs" => "houseProofs",
        "houseIndex" => "houseIndex",
        "houseKeys" => "houseKeys",
        "houseSecrets" => "houseSecrets",
        "houseRelay" => "houseRelay",
        "houseApi" => "houseApi",
        "houseCrypto" => "houseCrypto",
        "streamRules" => "streamRules",
        "nestCarry" => "nestCarry",
        "nestMail" => "nestMail",
        "nestLine" => "nestLine",
        "nestMailTake" => "nestMailTake",
        "nestCard" => "nestCard",
        "nestSeal" => "nestSeal",
        "nestTransport" => "nestTransport",
        "nestUpload" => "nestUpload",
        "nestAuthFlow" => "nestAuthFlow",
        "nestRecovery" => "nestRecovery",
        "nestHandover" => "nestHandover",
        "nestInvite" => "nestInvite",
        "relayMailbox" => "relayMailbox",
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
        ("storage", q) => storage_q(q, &mut m)?,
        ("nestPieces", q) => pieces_q(cx, q, &mut m)?,
        ("nestPlacements", q) => placements_q(cx, q, &mut m)?,
        // 4225z/A: the folder sync's plan (folder_sync.rs) — pure, the input as JSON text.
        ("folderSync", q) => {
            let input = opt_jv(&mut m, "input")?.unwrap_or(Jv::Obj(Jv::obj()));
            Value::String(super::folder_sync::query(q, &input).map_err(bad)?.text())
        }
        ("indexRules", q) => index_rules_q(cx, q, &mut m)?,
        ("backupRules", q) => backup_rules_q(cx, q, &mut m)?,
        ("backupKeys", q) => backup_keys_q(q, &mut m)?,
        ("backupSources", q) => backup_sources_q(q, &mut m)?,
        ("backupTransfer", q) => backup_transfer_q(q, &mut m)?,
        ("backupChunks", q) => backup_chunks_q(q, &mut m)?,
        ("offload", q) => offload_q(q, &mut m)?,
        ("holders", q) => holders_q(cx, q, &mut m)?,
        ("transfer", q) => transfer_q(q, &mut m)?,
        ("desktopRelay", q) => desktop_relay_q(cx, q, &mut m)?,
        ("crossOwner", q) => cross_owner_q(q, &mut m)?,
        ("crossOwnerOutbox", q) => outbox_q(cx, q, &mut m)?,
        ("houseProofs", q) => super::house_proofs::query(cx, q, &mut m)?,
        ("houseIndex", q) => super::house_index::query(cx, q, &mut m)?,
        ("houseKeys", q) => super::house_keys::query(cx, q, &mut m)?,
        ("houseSecrets", q) => super::house_secrets::query(cx, q, &mut m)?,
        ("houseRelay", q) => super::house_relay::query(cx, q, &mut m)?,
        ("houseApi", q) => super::house_api::query(cx, q, &mut m)?,
        ("houseCrypto", q) => super::house_crypto::query(cx, q, &mut m)?,
        ("streamRules", q) => super::stream::query(q, &mut m)?,
        ("nestCarry", q) => super::nest_carry::query(q, &mut m)?,
        ("nestMail", q) => super::nest_mail::query(q, &mut m)?,
        ("nestLine", q) => super::nest_line::query(cx, q, &mut m)?,
        ("nestMailTake", q) => super::nest_mail_take::query(q, &mut m)?,
        ("nestCard", q) => super::nest_card::query(q, &mut m)?,
        ("nestSeal", q) => super::nest_seal::query(q, &mut m)?,
        ("nestTransport", q) => super::nest_transport::query(q, &mut m)?,
        ("nestUpload", q) => super::nest_upload::query(q, &mut m)?,
        ("nestAuthFlow", q) => super::nest_auth_flow::query(q, &mut m)?,
        ("nestRecovery", q) => super::nest_recovery::query(q, &mut m)?,
        ("nestHandover", q) => super::nest_handover::query(q, &mut m)?,
        ("nestInvite", q) => super::nest_invite::query(q, &mut m)?,
        ("relayMailbox", q) => super::relay_mailbox::query(q, &mut m)?,
        ("restoreAnswer", "answer") => Value::String(restore_answer::answer(&jv_of(&m.string("run").map_err(bad)?)?).text()),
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
        ("nestLine", "sealFrame") => super::nest_line::seal_frame(&mut m)?,
        ("nestMail", "inboxFrame") => super::nest_mail::inbox_frame(&mut m)?,
        ("relayMailbox", "parcel") => super::relay_mailbox::parcel(&mut m)?,
        ("nestMail", "heldSave") => {
            // 6147df: the native route's held mails (the web writes its own `aregoland_nest_mail_held`).
            let list = m.string("list").map_err(bad)?;
            json!(matches!(Jv::parse(&list), Some(Jv::Arr(_))) && cx.store.put(&crate::doors::keys::AREGOLAND_NEST_MAIL_HELD, list.as_bytes()).is_ok())
        }
        ("nestCard", "absorb") => {
            let contact = m.string("contact").map_err(bad)?;
            let card = opt_jv(&mut m, "card")?;
            let key = opt_jv(&mut m, "key")?;
            json!(super::nest_card::absorb(cx, &contact, card.as_ref(), key.as_ref()))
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
        ("nestPlacements", "ensureSelf") => {
            let (own, at) = (m.opt_string("self").map_err(bad)?, m.string("at").map_err(bad)?);
            text_or_null(npl::ensure_self(cx, own.as_deref(), &at))
        }
        ("nestPlacements", "setOwn") => {
            let own = m.opt_string("self").map_err(bad)?;
            let (area, placement, at) = (m.string("area").map_err(bad)?, m.string("placement").map_err(bad)?, m.string("at").map_err(bad)?);
            Value::Bool(npl::set_own(cx, own.as_deref(), &area, &placement, &at))
        }
        ("nestPlacements", "merge") => {
            let own = m.opt_string("self").map_err(bad)?;
            let record = opt_jv(&mut m, "record")?.unwrap_or(Jv::Null);
            Value::Bool(npl::merge(cx, own.as_deref(), &record))
        }
        ("nestPlacements", "prune") => {
            let own = m.opt_string("self").map_err(bad)?;
            // 1131a: only an answer that lists this very device is a measure —
            // `unanswered` (the server not reached) and `missing` drop nothing.
            let listed = matches!(m.value("answer"), Some(Jv::Str(a)) if lossy(&a) == "listed");
            let allowed = m.strings("allowed").map_err(bad)?;
            Value::Bool(listed && npl::prune(cx, own.as_deref(), &allowed))
        }
        ("nestPlacements", "forget") => {
            let own = m.opt_string("self").map_err(bad)?;
            Value::Bool(npl::forget(cx, own.as_deref(), &m.string("deviceId").map_err(bad)?))
        }
        ("transfer", "resume") => {
            let id = m.string("id").map_err(bad)?;
            let (size, cs) = (num_of(m.value("size")), num_of(m.value("chunkSize")));
            let hashes = m.strings("hashes").map_err(bad)?;
            match transfer::resume(cx, &id, size, cs, &hashes) {
                transfer::Resume::Resume(p) => json!({ "act": "resume", "progress": p.text() }),
                transfer::Resume::Stale(p) => json!({ "act": "stale", "progress": p.text() }),
                transfer::Resume::Fresh => json!({ "act": "fresh" }),
            }
        }
        ("transfer", "begin") => {
            let (id, key, upload) = (m.string("id").map_err(bad)?, m.string("key").map_err(bad)?, m.string("uploadId").map_err(bad)?);
            let (size, cs) = (num_of(m.value("size")), num_of(m.value("chunkSize")));
            Value::String(transfer::begin(cx, &id, &key, size, cs, &upload, cx.clock.now()).text())
        }
        ("transfer", "partDone") => {
            let id = m.string("id").map_err(bad)?;
            let progress = jv_of(&m.string("progress").map_err(bad)?)?;
            let n = num_of(m.value("partNumber"));
            let (etag, sha) = (m.string("etag").map_err(bad)?, m.string("sha256").map_err(bad)?);
            Value::String(transfer::part_done(cx, &id, &progress, n, &etag, &sha, cx.clock.now()).text())
        }
        ("transfer", "clear") => {
            transfer::clear(cx, &m.string("id").map_err(bad)?);
            Value::Null
        }
        ("holders", "note") => {
            let (me, id) = (m.opt_string("me").map_err(bad)?, m.string("id").map_err(bad)?);
            let held = m.bool("held").map_err(bad)?;
            json!({ "bucket": holders::note(cx, me.as_deref(), &id, held, cx.clock.now()) })
        }
        ("holders", "noteMany") => {
            let me = m.opt_string("me").map_err(bad)?;
            let notes: Vec<(String, bool)> = match m.value("notes") {
                Some(Jv::Arr(a)) => a
                    .iter()
                    .filter_map(|n| match (n.get("id")?.as_str(), n.get("held")?) {
                        (Some(id), Jv::Bool(held)) => Some((lossy(id), *held)),
                        _ => None,
                    })
                    .collect(),
                _ => Vec::new(),
            };
            json!({ "buckets": holders::note_many(cx, me.as_deref(), &notes, cx.clock.now()) })
        }
        ("holders", "upsert") => {
            let (me, item) = (m.opt_string("me").map_err(bad)?, opt_jv(&mut m, "item")?.unwrap_or(Jv::Null));
            Value::Bool(holders::apply_upsert(cx, me.as_deref(), &item))
        }
        ("holders", "remove") => Value::Bool(holders::apply_remove(cx, &m.string("id").map_err(bad)?)),
        ("crossOwnerOutbox", op) => outbox_act(cx, op, &mut m)?,
        ("houseProofs", op) => super::house_proofs::act(cx, op, &mut m)?,
        ("houseIndex", op) => super::house_index::act(cx, op, &mut m)?,
        ("houseKeys", op) => super::house_keys::act(cx, op, &mut m)?,
        ("houseSecrets", op) => super::house_secrets::act(cx, op, &mut m)?,
        ("backupRules", "setTile") => {
            let id = m.string("id").map_err(bad)?;
            let patch = opt_jv(&mut m, "patch")?.unwrap_or(Jv::Obj(Jv::obj()));
            Value::String(br::set_tile(cx, &id, &patch).text())
        }
        ("nestPieces", "saveDeposit") => {
            np::save_deposit_state(cx, &m.string("state").map_err(bad)?);
            Value::Null
        }
        ("nestPieces", "clearDeposit") => {
            np::clear_deposit_state(cx);
            Value::Null
        }
        (p, other) => return Err(bad(format!("cloud {p} action: unknown variant `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}

/// `[[name, value], …]` (a JSON list of pairs).
fn pairs(v: Option<Jv>) -> Option<Vec<(String, String)>> {
    let Jv::Arr(a) = v? else { return None };
    Some(
        a.iter()
            .filter_map(|p| match p {
                Jv::Arr(kv) if kv.len() == 2 => Some((kv[0].as_str().map(String::from_utf16_lossy).unwrap_or_default(), kv[1].as_str().map(String::from_utf16_lossy).unwrap_or_default())),
                _ => None,
            })
            .collect(),
    )
}

fn s3_config_of(v: &Jv) -> S3Config {
    let t = |k: &str| v.get(k).and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
    S3Config { endpoint: t("endpoint"), region: t("region"), bucket: t("bucket"), access_key: t("accessKey"), secret_key: t("secretKey"), path_prefix: t("pathPrefix") }
}

fn info_json(i: &storage::EndpointInfo) -> Value {
    json!({
        "valid": i.valid, "scheme": i.scheme, "plainHttpAllowed": i.plain_http_allowed, "plainHttpRefused": i.plain_http_refused,
        "detectedPrefix": i.detected_prefix, "prefixIsBucket": i.prefix_is_bucket, "effectivePrefix": i.effective_prefix,
    })
}

/// The storage part's questions (`storage.rs`; nothing stored).
fn storage_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| m.string(k).map_err(bad);
    Ok(match q {
        "readS3" => {
            let config = jv_of(&s(m, "config")?)?;
            let parts = parts_of(m.value("parts").as_ref());
            let c = storage::read_s3_config(&config, parts.as_ref())?;
            json!({ "endpoint": c.endpoint, "region": c.region, "bucket": c.bucket, "accessKey": c.access_key, "secretKey": c.secret_key, "pathPrefix": c.path_prefix })
        }
        "sign" => {
            let cfg = s3_config_of(&jv_of(&s(m, "config")?)?);
            let endpoint = parts_of(m.value("endpoint").as_ref()).ok_or_else(|| bad("storage: the endpoint is no URL".into()))?;
            let (method, key, hash) = (s(m, "method")?, s(m, "key")?, s(m, "payloadHash")?);
            let query = pairs(m.value("query"));
            let now = m.value("now").and_then(|n| if let Jv::Num(n) = n { Some(n as i64) } else { None }).unwrap_or(0);
            let signed = storage::sign_s3(&cfg, &endpoint, &method, &key, query.as_deref(), &hash, now);
            json!({ "url": signed.url, "headers": { "Authorization": signed.authorization, "x-amz-content-sha256": signed.content_sha256, "x-amz-date": signed.amz_date } })
        }
        "inspect" => info_json(&storage::inspect_endpoint(&s(m, "bucket")?, parts_of(m.value("parts").as_ref()).as_ref())),
        "endpointProblem" => storage::endpoint_problem(&storage::inspect_endpoint(&s(m, "bucket")?, parts_of(m.value("parts").as_ref()).as_ref())).map(Value::from).unwrap_or(Value::Null),
        "pathPrefix" => {
            let config = jv_of(&s(m, "config")?)?;
            Value::String(storage::path_prefix(&config, parts_of(m.value("parts").as_ref()).as_ref())?)
        }
        "encodeKey" => Value::String(storage::s3_key(&s(m, "key")?)),
        "canonicalQuery" => Value::String(storage::canonical_query(&pairs(m.value("params")).unwrap_or_default())),
        "xmlTag" => {
            let (xml, tag) = (s(m, "xml")?, s(m, "tag")?);
            storage::xml_tag(&xml, &tag).map(Value::String).unwrap_or(Value::Null)
        }
        "completeBody" => {
            let Some(Jv::Arr(list)) = m.value("parts") else { return Err(bad("storage: parts is no list".into())) };
            let mut ps: Vec<(f64, String)> = list
                .iter()
                .map(|p| {
                    let n = match p.get("partNumber") { Some(Jv::Num(n)) => *n, _ => f64::NAN };
                    let e = p.get("etag").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
                    (n, e)
                })
                .collect();
            Value::String(storage::complete_body(&mut ps))
        }
        "hasError" => Value::Bool(storage::has_error(&s(m, "text")?)),
        "webdav" => {
            let (url, user, pw) = (s(m, "url")?, s(m, "username")?, s(m, "password")?);
            let (base, auth) = storage::webdav(&url, &user, &pw)?;
            json!({ "base": base, "auth": auth })
        }
        "webdavUrl" => {
            let (base, key) = (s(m, "base")?, s(m, "key")?);
            Value::String(storage::webdav_url(&base, &key))
        }
        "webdavParents" => {
            let (base, key) = (s(m, "base")?, s(m, "key")?);
            json!(storage::webdav_parents(&base, &key))
        }
        "nextcloudDav" => {
            let (url, user) = (s(m, "url")?, s(m, "user")?);
            Value::String(storage::nextcloud_dav(&url, &user))
        }
        "ocMd5" => storage::oc_md5(&s(m, "header")?).map(Value::String).unwrap_or(Value::Null),
        "slotDevice" => storage::slot_device(opt_jv(m, "config")?.as_ref()).map(Value::String).unwrap_or(Value::Null),
        "slotFor" => {
            let config = opt_jv(m, "config")?;
            Value::Bool(storage::slot_for(config.as_ref(), &s(m, "me")?))
        }
        "resolveBinding" => {
            let incoming = m.opt_string("incoming").map_err(bad)?;
            let existing = m.opt_string("existing").map_err(bad)?;
            let me = s(m, "me")?;
            let shell = m.bool("desktopShell").map_err(bad)?;
            storage::resolve_binding(incoming.as_deref(), existing.as_deref(), &me, shell).map(Value::String).unwrap_or(Value::Null)
        }
        other => return Err(bad(format!("cloud storage question: unknown variant `{other}`"))),
    })
}

fn now_of(m: &mut Obj) -> f64 {
    match m.value("now") {
        Some(Jv::Num(n)) => n,
        _ => 0.0,
    }
}

fn diag_json(d: Option<(&'static str, String)>) -> Value {
    d.map(|(event, detail)| json!({ "event": event, "detail": detail })).unwrap_or(Value::Null)
}

/// The Nest sign-in's questions (`nest_auth.rs`).
pub(super) fn nest_auth_q(cx: &Context, s: &Session, v: Value) -> Result<Value, CoreError> {
    let (q, mut m) = Obj::tagged(v, "q", "cloud nestAuth question").map_err(bad)?;
    let origin = m.string("origin").map_err(bad)?;
    let now = now_of(&mut m);
    let out = match q.as_str() {
        "plan" => Value::from(match s.plan(cx, &origin, now) {
            Plan::Signs => "signs",
            Plan::Ask => "ask",
        }),
        "signature" => {
            let (token, method, target) = (m.string("token").map_err(bad)?, m.string("method").map_err(bad)?, m.string("target").map_err(bad)?);
            Value::String(s.signature(&token, &method, &origin, &target, now))
        }
        "signature2" => {
            let (token, method, target) = (m.string("token").map_err(bad)?, m.string("method").map_err(bad)?, m.string("target").map_err(bad)?);
            Value::String(s.signature2(&token, &method, &origin, &target, now))
        }
        // 6116bn: the verifier `{x, y}` of the token's sign key — what a Nest
        // keeps to check `X-Nest-Sig2` (pairing anchor and hand-over v3).
        "verifier" => {
            let token = m.string("token").map_err(bad)?;
            let (x, y) = crate::formats::nest::verifier(&token).map_err(|e| bad(e.to_string()))?;
            json!({ "x": x, "y": y })
        }
        "isUnreachable" => Value::Bool(s.is_unreachable(&origin, now)),
        "seals" => Value::Bool(s.seals(cx, &origin)),
        other => return Err(bad(format!("cloud nestAuth question: unknown variant `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}

/// The Nest sign-in's actions (`nest_auth.rs`); `reset` names no Nest.
pub(super) fn nest_auth_act(cx: &Context, s: &mut Session, v: Value) -> Result<Value, CoreError> {
    let (op, mut m) = Obj::tagged(v, "op", "cloud nestAuth action").map_err(bad)?;
    if op == "reset" {
        m.done().map_err(bad)?;
        s.reset();
        return Ok(Value::Null);
    }
    let origin = m.string("origin").map_err(bad)?;
    let now = now_of(&mut m);
    let out = match op.as_str() {
        "health" => {
            let body = m.opt_string("body").map_err(bad)?;
            let answer = match m.string("outcome").map_err(bad)?.as_str() {
                "unreachable" => Health::Unreachable,
                "notOk" => Health::NotOk,
                _ => Health::Ok(body),
            };
            let (signs, down) = s.health(cx, &origin, now, answer);
            json!({ "signs": signs, "healthDown": down })
        }
        "clockSkew" => {
            let t = m.opt_string("nestTime").map_err(bad)?;
            Value::Bool(s.clock_skew(&origin, t.as_deref(), now))
        }
        "held" => {
            let force = m.bool("force").map_err(bad)?;
            s.held(&origin, now, force).map(crate::jsv::jv::num_value).unwrap_or(Value::Null)
        }
        "unreachable" => diag_json(s.unreachable(&origin, now)),
        "reachable" => diag_json(s.reachable(&origin, now)),
        other => return Err(bad(format!("cloud nestAuth action: unknown variant `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}

/// The Nest pieces' questions (`nest_pieces.rs`).
fn pieces_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let body = |m: &mut Obj| opt_jv(m, "body");
    let f64_of = |v: Option<Jv>| match v {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    };
    Ok(match q {
        "fullInfo" => Value::String(np::full_info(body(m)?.as_ref()).text()),
        "parseState" => text_or_null(np::parse_state(body(m)?.as_ref())),
        "heldNonce" => np::held_nonce().map(Value::String).unwrap_or(Value::Null),
        "heldAnswer" => {
            let (token, hash, nonce) = (m.string("token").map_err(bad)?, m.string("hash").map_err(bad)?, m.string("nonce").map_err(bad)?);
            Value::Bool(np::held_answer(&token, &hash, &nonce, body(m)?.as_ref()))
        }
        "windowBitmap" => {
            let wins: Vec<f64> = match m.value("wins") {
                Some(Jv::Arr(a)) => a.iter().map(|w| if let Jv::Num(n) = w { *n } else { f64::NAN }).collect(),
                _ => Vec::new(),
            };
            Value::String(np::window_bitmap(&wins, f64_of(m.value("windows"))))
        }
        "windowsFromBitmap" => {
            let b64 = m.string("b64").map_err(bad)?;
            json!(np::windows_from_bitmap(&b64, f64_of(m.value("windows"))))
        }
        "staleWindows" => {
            let rows: Vec<(String, String, f64)> = match m.value("rows") {
                Some(Jv::Arr(a)) => a
                    .iter()
                    .filter_map(|r| match r {
                        Jv::Arr(x) if x.len() == 3 => Some((
                            x[0].as_str().map(String::from_utf16_lossy).unwrap_or_default(),
                            x[1].as_str().map(String::from_utf16_lossy).unwrap_or_default(),
                            if let Jv::Num(n) = x[2] { n } else { f64::NAN },
                        )),
                        _ => None,
                    })
                    .collect(),
                _ => Vec::new(),
            };
            json!(np::stale_windows(&rows, f64_of(m.value("now"))))
        }
        "handoverStamp" => {
            let nest_at = m.value("nestRotatedAt");
            let own = m.string("own").map_err(bad)?;
            let now = f64_of(m.value("now"));
            let removal = m.bool("ownRemoval").map_err(bad)?;
            np::handover_stamp(nest_at.as_ref(), &own, now, removal).map(Value::String).unwrap_or(Value::Null)
        }
        "signedData" => {
            let (a, b, c, d) = (m.string("nestId").map_err(bad)?, m.string("issuer").map_err(bad)?, m.string("rotatedAt").map_err(bad)?, m.string("sealed").map_err(bad)?);
            Value::String(np::handover_signed_data(&a, &b, &c, &d))
        }
        "refusalKey" => np::refusal_key(&m.string("result").map_err(bad)?).map(Value::from).unwrap_or(Value::Null),
        "vault" => {
            let main = m.bool("main").map_err(bad)?;
            let eudi = m.opt_string("eudiHash").map_err(bad)?;
            let secret = m.opt_string("secret").map_err(bad)?;
            let child = m.bool("child").map_err(bad)?;
            let guardians = opt_jv(m, "guardians")?.unwrap_or(Jv::Arr(Vec::new()));
            let created = m.string("createdAt").map_err(bad)?;
            let identities = opt_jv(m, "identities")?.unwrap_or(Jv::Arr(Vec::new()));
            text_or_null(np::vault(main, eudi.as_deref(), secret.as_deref(), child, &guardians, &created, &identities))
        }
        "depositState" => text_or_null(np::deposit_state(cx)),
        "health" => {
            let rid = m.string("recoveryId").map_err(bad)?;
            let answers: Vec<(String, Option<Jv>)> = match m.value("answers") {
                Some(Jv::Arr(a)) => a
                    .iter()
                    .filter_map(|r| match r {
                        Jv::Arr(x) if x.len() == 2 => Some((x[0].as_str().map(String::from_utf16_lossy).unwrap_or_default(), x[1].as_str().and_then(|t| Jv::parse(&String::from_utf16_lossy(t))))),
                        _ => None,
                    })
                    .collect(),
                _ => Vec::new(),
            };
            let (verdict, good, bad_urls) = np::health(&rid, &answers);
            json!({ "health": verdict, "goodUrls": good, "badUrls": bad_urls })
        }
        // ── the small files (5200z) ──
        "windowRows" => Value::String(np::window_rows(m.value("rows").as_ref()).text()),
        "carriedRest" => Value::String(np::carried_rest(m.value("rest").as_ref()).text()),
        "captureMime" => Value::String(np::capture_mime(m.value("mime").as_ref(), m.value("family").as_ref()).text()),
        "holderElsewhere" => {
            let own = m.string("self").map_err(bad)?;
            Value::Bool(np::holder_elsewhere(f64_of(m.value("endpoints")), m.value("linked").as_ref(), &own))
        }
        "transitUpload" => Value::String(np::transit_upload(m.value("order").as_ref()).text()),
        "contentHash" => Value::Bool(np::content_hash(m.value("hash").as_ref())),
        other => return Err(bad(format!("cloud nestPieces question: unknown variant `{other}`"))),
    })
}

/// The Nest placements' questions (`nest_placements.rs`); a map handed in is
/// JSON text, as the web holds it.
fn placements_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let map = |m: &mut Obj| -> Result<Jv, CoreError> { Ok(opt_jv(m, "map")?.unwrap_or(Jv::Obj(Jv::obj()))) };
    Ok(match q {
        "map" => Value::String(npl::load_map(cx).text()),
        "values" => {
            let (own, at) = (m.opt_string("self").map_err(bad)?, m.string("at").map_err(bad)?);
            Value::String(npl::values(cx, own.as_deref(), &at).text())
        }
        "own" => {
            let own = m.opt_string("self").map_err(bad)?;
            npl::own_placement(cx, own.as_deref(), &m.string("area").map_err(bad)?).to_value()
        }
        "known" => {
            let own = m.opt_string("self").map_err(bad)?;
            json!(npl::known_ids(cx, own.as_deref(), &m.strings("roster").map_err(bad)?))
        }
        "placementFor" => {
            let map = map(m)?;
            crate::cards::app::nest_gate::placement_for(&map, &m.string("device").map_err(bad)?, &m.string("area").map_err(bad)?).to_value()
        }
        "holders" => {
            let map = map(m)?;
            json!(npl::holders(&map, &m.string("area").map_err(bad)?, &m.strings("known").map_err(bad)?))
        }
        "targets" => {
            let map = map(m)?;
            let (area, own) = (m.string("area").map_err(bad)?, m.string("self").map_err(bad)?);
            json!(npl::targets(&map, &area, &own, &m.strings("known").map_err(bad)?))
        }
        "plan" => {
            let map = map(m)?;
            let (area, own) = (m.string("area").map_err(bad)?, m.string("self").map_err(bad)?);
            Value::String(npl::plan(&map, &area, &own, &m.strings("known").map_err(bad)?).text())
        }
        "kind" => {
            let p = m.value("placement").unwrap_or(Jv::Null);
            json!({ "hold": npl::holds(&p), "emit": npl::emits(&p), "drop": npl::drops(&p) })
        }
        "areaForPot" => npl::gate_area(&m.string("pot").map_err(bad)?).map(Value::from).unwrap_or(Value::Null),
        other => return Err(bad(format!("cloud nestPlacements question: unknown variant `{other}`"))),
    })
}

/// The cloud index's rules (`index_rules.rs`); records go out as JSON text.
fn index_rules_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let pots = Pots::new(cx);
    let texts = |l: Vec<Jv>| Value::String(Jv::Arr(l).text());
    let code = |c: Option<&'static str>| c.map(Value::from).unwrap_or(Value::Null);
    Ok(match q {
        "parents" => json!(ir::tree(cx)?.pairs()),
        "children" => texts(ir::children(cx, m.opt_string("parent").map_err(bad)?.as_deref())?),
        "checkCreate" => code(ir::check_create(&ir::tree(cx)?, m.opt_string("parent").map_err(bad)?.as_deref())),
        "checkMove" => {
            let folder = m.string("folder").map_err(bad)?;
            code(ir::check_move(&ir::tree(cx)?, &folder, m.opt_string("parent").map_err(bad)?.as_deref()))
        }
        "subtree" => {
            let t = ir::tree(cx)?;
            let folder = m.string("folder").map_err(bad)?;
            if t.has(&folder) { json!(ir::subtree(&folder, &t)) } else { Value::Null }
        }
        "kept" => {
            let t = ir::tree(cx)?;
            let folder = m.string("folder").map_err(bad)?;
            let sub = ir::subtree(&folder, &t);
            json!(ir::kept_after(&t, &sub, &m.strings("failed").map_err(bad)?))
        }
        "files" => {
            let folder = m.string("folder").map_err(bad)?;
            texts(ir::files(&pots, &folder, m.opt_string("tag").map_err(bad)?.as_deref())?)
        }
        "trash" => texts(ir::trash(&pots)?),
        "tagMap" => json!(ir::tag_map(&pots)?),
        "tagsFor" => json!(ir::tags_for(&pots, &m.string("file").map_err(bad)?)?),
        "tagTrim" => ir::tag_trimmed(&m.string("tag").map_err(bad)?).map(Value::String).unwrap_or(Value::Null),
        "tagDiff" => {
            let (old, new) = (m.strings("old").map_err(bad)?, m.strings("new").map_err(bad)?);
            let (remove, add) = ir::tag_diff(&old, &new);
            json!({ "remove": remove, "add": add })
        }
        "retention" => {
            let file = m.string("file").map_err(bad)?;
            match pots.record("file", Some(&Jv::s(&file)))? {
                Some(rec) => Value::String(ir::retention(&pots, &rec)?.text()),
                None => Value::Null,
            }
        }
        "versions" => texts(ir::versions(&pots, &m.string("file").map_err(bad)?)?),
        "doomed" => {
            let file = m.string("file").map_err(bad)?;
            let now = match m.value("now") {
                Some(Jv::Num(n)) => n,
                _ => f64::NAN,
            };
            texts(ir::doomed(&pots, &file, now)?)
        }
        "stats" => Value::String(ir::stats(&pots, &m.string("owner").map_err(bad)?)?),
        "settings" => Value::String(ir::settings(&pots)?),
        "rate" => crate::jsv::jv::num_value(ir::rate(&pots, &m.string("member").map_err(bad)?)?),
        "normalizeRate" => {
            let bps = match m.value("bps") {
                Some(Jv::Num(n)) => Some(n),
                _ => None,
            };
            ir::normalize_rate(bps).map(crate::jsv::jv::num_value).unwrap_or(Value::Null)
        }
        "byteGroups" => {
            let pairs: Vec<(Option<String>, Option<String>)> = m
                .list("pairs")
                .map_err(bad)?
                .iter()
                .map(|p| {
                    let s = |v: Option<&Jv>| match v {
                        Some(Jv::Str(s)) => Some(lossy(s)),
                        _ => None,
                    };
                    match p {
                        Jv::Arr(a) => (s(a.first()), s(a.get(1))),
                        _ => (None, None),
                    }
                })
                .collect();
            let (files, versions) = (m.strings("ignoreFiles").map_err(bad)?, m.strings("ignoreVersions").map_err(bad)?);
            json!(ir::byte_groups(&pots, &pairs, &files, &versions)?)
        }
        // The open page of the native apps (7282b).
        #[cfg(not(target_arch = "wasm32"))]
        "page" => {
            let folder = m.opt_string("folder").map_err(bad)?;
            let tags = m.string("tags").map_err(bad)?;
            let ready = m.bool("ready").map_err(bad)?;
            let mut num = |k: &str| match m.value(k) {
                Some(Jv::Num(n)) => n,
                _ => f64::NAN,
            };
            let (now, today) = (num("now"), num("today"));
            list_view::view(cx, &list_view::Ask { folder: folder.as_deref(), tags: &tags, ready, now, today })?
        }
        // What a press on a file leads to (7282c).
        #[cfg(not(target_arch = "wasm32"))]
        "fetch" => {
            let file = m.string("file").map_err(bad)?;
            file_fetch::way(cx, &file, cx.clock.now())?
        }
        // The pictures of the gallery's tiles (7282r).
        #[cfg(not(target_arch = "wasm32"))]
        "preview" => {
            let file = m.string("file").map_err(bad)?;
            file_fetch::preview(cx, &file, cx.clock.now())?
        }
        #[cfg(not(target_arch = "wasm32"))]
        "gone" => json!(file_fetch::gone(cx, &m.strings("files").map_err(bad)?)?),
        "restoreCheck" => code(ir::check_restore(&pots, &m.string("file").map_err(bad)?)?),
        other => return Err(bad(format!("cloud indexRules question: unknown variant `{other}`"))),
    })
}

/// The backup scope's and status' questions (`backup_rules.rs`).
fn backup_rules_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let num = |m: &mut Obj, k: &str| match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    };
    Ok(match q {
        "scope" => Value::String(br::scope(cx).text()),
        "shouldBackup" => Value::Bool(br::should_backup(cx, &m.string("category").map_err(bad)?)),
        "shouldLoad" => Value::Bool(br::should_load(cx, &m.string("category").map_err(bad)?)),
        "syncKind" => {
            let c = m.string("category").map_err(bad)?;
            Value::Bool(br::should_sync_kind(cx, &c, m.opt_string("kind").map_err(bad)?.as_deref()))
        }
        "tileOf" => br::tile_of(&m.string("category").map_err(bad)?).map(|t| Value::from(t.id)).unwrap_or(Value::Null),
        "tiles" => json!(br::TILES.iter().map(|t| json!({ "id": t.id, "categories": t.categories, "default": { "backup": t.default[0], "load": t.default[1], "photos": t.default[2], "voice": t.default[3] }, "hasPhotos": t.has_photos, "hasVoice": t.has_voice, "photosNeedChoice": t.photos_need_choice })).collect::<Vec<_>>()),
        "parseStatus" => Value::String(br::parse_status(m.opt_string("raw").map_err(bad)?.as_deref()).text()),
        "classify" => Value::from(br::classify(&m.strings("errors").map_err(bad)?)),
        "record" => {
            let before = m.opt_string("before").map_err(bad)?;
            let run = match m.opt_string("thrown").map_err(bad)? {
                Some(t) => br::Run::Thrown(t),
                None => br::Run::Done { ran: m.bool("ran").map_err(bad)?, errors: m.strings("errors").map_err(bad)?, saved: num(m, "saved"), deferred: num(m, "deferred") },
            };
            let (status, save) = br::record(before.as_deref(), &run, num(m, "now"));
            json!({ "status": status.text(), "save": save })
        }
        "shouldTell" => {
            let status = opt_jv(m, "status")?.unwrap_or(Jv::Null);
            Value::Bool(br::should_tell(&status, num(m, "now")))
        }
        "told" => {
            let before = m.opt_string("before").map_err(bad)?;
            Value::String(br::told(before.as_deref(), num(m, "now")).text())
        }
        other => return Err(bad(format!("cloud backupRules question: unknown variant `{other}`"))),
    })
}

fn num_of(v: Option<Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

/// The cross-owner copy's key part (`cross_owner.rs`; nothing stored).
fn cross_owner_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let unhex = |t: &str| -> Result<Vec<u8>, CoreError> {
        (0..t.len()).step_by(2).map(|i| t.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok()).ok_or_else(|| bad("cloud crossOwner: no hex".into()))).collect()
    };
    let hex = crate::crypto::hex;
    Ok(match q {
        "seal" => {
            let (id, recipient) = (m.string("recipientDeviceId").map_err(bad)?, jv_of(&m.string("recipient").map_err(bad)?)?);
            let d = m.string("ephemeralD").map_err(bad)?;
            let iv: [u8; xo_iv::IV] = unhex(&m.string("iv").map_err(bad)?)?.try_into().map_err(|_| bad("cloud crossOwner: an IV has 12 bytes".into()))?;
            match xo::seal(&id, &recipient, &d, &iv) {
                Ok((head, key)) => json!({ "head": hex(&head), "key": hex(&key) }),
                Err(e) => json!({ "throws": e }),
            }
        }
        "open" => {
            let (id, mine) = (m.string("deviceId").map_err(bad)?, jv_of(&m.string("my").map_err(bad)?)?);
            let head = unhex(&m.string("head").map_err(bad)?)?;
            let len = num_of(m.value("len")) as usize;
            match xo::open(&mine, &id, &head, len) {
                Ok((key, iv)) => json!({ "key": hex(&key), "iv": hex(&iv) }),
                Err(e) => json!({ "throws": e }),
            }
        }
        "recipientOk" => xo::recipient(&jv_of(&m.string("recipient").map_err(bad)?)?).err().map(Value::from).unwrap_or(Value::Null),
        "isPwcv1" => Value::Bool(xo::is_pwcv1(&unhex(&m.string("first").map_err(bad)?)?)),
        "plainSize" => crate::jsv::jv::num_value(xo::plain_size(num_of(m.value("n")))),
        "isSealedName" => Value::Bool(xo::is_sealed_name(&m.string("stored").map_err(bad)?)),
        other => return Err(bad(format!("cloud crossOwner question: unknown variant `{other}`"))),
    })
}

/// The desktop relay's questions (`desktop_relay.rs`; nothing stored).
fn desktop_relay_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    use crate::jsv::jv::num_value;
    Ok(match q {
        "isMessage" => Value::Bool(opt_jv(m, "payload")?.is_some_and(|p| desktop_relay::is_message(&p))),
        "pieces" => Value::Array(desktop_relay::pieces(num_of(m.value("total"))).into_iter().map(|(seq, s, e, last)| json!({ "seq": seq, "start": num_value(s), "end": num_value(e), "last": last })).collect()),
        "writeAllowance" => num_value(desktop_relay::write_allowance(num_of(m.value("total")))),
        "offerHash" => desktop_relay::offer_hash(opt_jv(m, "sha256")?.as_ref()).map(Value::from).unwrap_or(Value::Null),
        "slots" => {
            let (folder, me) = (m.string("folderId").map_err(bad)?, m.string("me").map_err(bad)?);
            Value::String(Jv::Arr(desktop_relay::slot_configs(cx, &folder, &me)?).text())
        }
        other => return Err(bad(format!("cloud desktopRelay question: unknown variant `{other}`"))),
    })
}

/// The transfer engine's questions (`transfer.rs`; nothing stored).
fn transfer_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    use crate::jsv::jv::num_value;
    Ok(match q {
        "chunkSize" => num_value(transfer::chunk_size(match m.value("asked") { Some(Jv::Num(n)) => Some(n), _ => None })),
        "plan" => {
            let (size, cs) = (num_of(m.value("size")), num_of(m.value("chunkSize")));
            Value::Array(transfer::plan(size, cs).into_iter().map(|(i, s, e)| json!({ "index": i, "start": num_value(s), "end": num_value(e) })).collect())
        }
        "whole" => {
            let (r, mp) = (m.bool("resumable").map_err(bad)?, m.bool("multipart").map_err(bad)?);
            Value::Bool(transfer::whole(r, mp, num_of(m.value("size")), num_of(m.value("chunkSize"))))
        }
        "skip" => {
            let progress = jv_of(&m.string("progress").map_err(bad)?)?;
            json!(transfer::skip(&progress, &m.strings("hashes").map_err(bad)?))
        }
        "byRange" => {
            let capable = m.bool("capable").map_err(bad)?;
            let size = match m.value("size") { Some(Jv::Num(n)) => Some(n), _ => None };
            Value::Bool(transfer::by_range(capable, size, num_of(m.value("chunkSize"))))
        }
        "integrity" => {
            let (a, e) = (m.string("actual").map_err(bad)?, m.string("expected").map_err(bad)?);
            transfer::integrity(&a, &e).map(Value::from).unwrap_or(Value::Null)
        }
        other => return Err(bad(format!("cloud transfer question: unknown variant `{other}`"))),
    })
}

/// A list of JSON values as its text.
fn list_text(items: Vec<Jv>) -> Value {
    Value::String(Jv::Arr(items).text())
}

/// The cross-owner outbox's reads (`cross_owner_outbox.rs`).
fn outbox_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    use crate::jsv::jv::num_value;
    Ok(match q {
        "outbox" => list_text(xob::outbox(cx)),
        "isReceived" => Value::Bool(xob::is_received(cx, &m.string("id").map_err(bad)?)),
        "chunk" => {
            let seq = m.value("seq");
            let chars = match m.value("chars") {
                Some(Jv::Num(n)) => Some(n),
                _ => None,
            };
            Value::Bool(xob::chunk(seq.as_ref(), chars))
        }
        "fits" => {
            let (r, p, l, t) = (num_of(m.value("received")), num_of(m.value("prev")), num_of(m.value("len")), num_of(m.value("total")));
            Value::Bool(xob::fits(r, p, l, t))
        }
        "plan" => {
            let (chunks, wait) = xob::plan(num_of(m.value("bytes")));
            json!({ "chunks": num_value(chunks), "chunkSize": num_value(xob::CHUNK_SIZE), "ackWaitMs": num_value(wait) })
        }
        "timing" => json!({ "offerWaitMs": num_value(xob::OFFER_TIMEOUT_MS), "idleMs": num_value(xob::ACK_TIMEOUT_MS) }),
        "fileFits" => Value::Bool(xob::file_fits(num_of(m.value("bytes")))),
        "offerMessage" => Value::String(xob::offer_message(&opt_jv(m, "item")?.unwrap_or(Jv::Null)).text()),
        "reply" => {
            let (space, id, op, why) = (m.string("spaceId").map_err(bad)?, m.string("deliveryId").map_err(bad)?, m.string("op").map_err(bad)?, m.opt_string("why").map_err(bad)?);
            Value::String(xob::reply(&space, &id, &op, why.as_deref()).text())
        }
        "chunkHead" => {
            let (space, id) = (m.string("spaceId").map_err(bad)?, m.string("deliveryId").map_err(bad)?);
            Value::String(xob::chunk_head(&space, &id, num_of(m.value("seq"))).text())
        }
        // 5987b: the sender's rules (`cross_owner_send.rs`).
        "mayAttempt" => {
            let (target, me, me_in, running) = (m.string("target").map_err(bad)?, m.string("me").map_err(bad)?, m.string("meIn").map_err(bad)?, m.bool("running").map_err(bad)?);
            Value::Bool(xos::may_attempt(&target, &me, &me_in, running))
        }
        "holdsBytes" => Value::Bool(xos::holds_bytes(&opt_jv(m, "item")?.unwrap_or(Jv::Null))),
        "bytesWay" => {
            let (own, holds) = (m.bool("own").map_err(bad)?, m.bool("holds").map_err(bad)?);
            Value::String(xos::bytes_way(own, holds).into())
        }
        "rebuiltFits" => Value::Bool(xos::rebuilt_fits(num_of(m.value("len")), num_of(m.value("total")))),
        "replySettles" => {
            let (stage, op) = (m.string("stage").map_err(bad)?, m.string("op").map_err(bad)?);
            Value::Bool(xos::reply_settles(&stage, &op))
        }
        "replyVerdict" => {
            let stage = m.string("stage").map_err(bad)?;
            let reply = opt_jv(m, "reply")?;
            let (next, result, outbox) = xos::reply_verdict(&stage, reply.as_ref());
            json!({ "next": next, "result": result, "outbox": outbox })
        }
        "chunkLast" => Value::Bool(xos::chunk_last(num_of(m.value("seq")), num_of(m.value("chunks")))),
        "travels" => {
            let (space, me, me_in) = (m.string("spaceId").map_err(bad)?, m.string("me").map_err(bad)?, m.string("meIn").map_err(bad)?);
            Value::Bool(xos::travels(&space, &me, &me_in))
        }
        "carryMay" => {
            let travels = m.bool("travels").map_err(bad)?;
            let (status, target, me) = (m.string("status").map_err(bad)?, m.string("target").map_err(bad)?, m.string("me").map_err(bad)?);
            Value::Bool(xos::carry_may(travels, &status, &target, &me))
        }
        "carryReceipt" => Value::String(xos::carry_receipt(&m.string("id").map_err(bad)?)),
        "carryRetryMs" => num_value(xos::carry_retry_ms()),
        "carryDone" => {
            let (recipient, has) = (m.string("recipient").map_err(bad)?, m.bool("hasOrder").map_err(bad)?);
            Value::Bool(xos::carry_done(&recipient, has, num_of(m.value("tombstonedAt"))))
        }
        "flushTakes" => {
            let (recipient, online) = (m.string("recipient").map_err(bad)?, m.opt_string("online").map_err(bad)?);
            Value::Bool(xos::flush_takes(&recipient, online.as_deref()))
        }
        "resendGapMs" => num_value(xos::resend_gap_ms(num_of(m.value("tries")))),
        "flushCarries" => Value::Bool(xos::flush_carries(m.opt_string("online").map_err(bad)?.as_deref())),
        // 5987c: the receiver's rules (`cross_owner_receive.rs`).
        "incomingGate" => {
            let (sender, me, me_in) = (m.string("sender").map_err(bad)?, m.string("me").map_err(bad)?, m.string("meIn").map_err(bad)?);
            let msg = opt_jv(m, "msg")?;
            let env = m.opt_string("envelopeSpace").map_err(bad)?;
            Value::Bool(xor::incoming_gate(&sender, &me, &me_in, msg.as_ref(), env.as_deref()))
        }
        "replyRoute" => {
            let (op, running, sender) = (m.string("op").map_err(bad)?, m.opt_string("running").map_err(bad)?, m.string("sender").map_err(bad)?);
            Value::String(xor::reply_route(&op, running.as_deref(), &sender).into())
        }
        "shares" => {
            let (space, sender, me) = (m.string("spaceId").map_err(bad)?, m.string("sender").map_err(bad)?, m.string("me").map_err(bad)?);
            let (mm, sm, sr) = (m.bool("meMember").map_err(bad)?, m.bool("senderMember").map_err(bad)?, m.bool("senderRemoved").map_err(bad)?);
            Value::Bool(xor::shares(&space, &sender, &me, mm, sm, sr))
        }
        "transferFrom" => {
            let (running, sender) = (m.opt_string("running").map_err(bad)?, m.string("sender").map_err(bad)?);
            Value::Bool(xor::transfer_from(running.as_deref(), &sender))
        }
        "chunksWhole" => {
            let last = match m.value("lastSeq") {
                Some(Jv::Num(n)) => Some(n),
                _ => None,
            };
            Value::Bool(xor::chunks_whole(last, num_of(m.value("count"))))
        }
        "fileCheck" => {
            let (identity, shares, pwcv1) = (m.bool("identity").map_err(bad)?, m.bool("shares").map_err(bad)?, m.bool("pwcv1").map_err(bad)?);
            Value::String(xor::file_check(identity, shares, num_of(m.value("len")), num_of(m.value("total")), pwcv1).into())
        }
        "reseal" => {
            let (house, me) = (m.string("house").map_err(bad)?, m.string("me").map_err(bad)?);
            Value::Bool(xor::reseal(&house, &me))
        }
        "filed" => Value::String(xor::filed(m.bool("stored").map_err(bad)?).into()),
        "finalAnswer" => Value::String(xor::final_answer(m.opt_string("out").map_err(bad)?.as_deref()).into()),
        "carriedGate" => {
            let (me, sender, me_in) = (m.string("me").map_err(bad)?, m.string("sender").map_err(bad)?, m.string("meIn").map_err(bad)?);
            let offer = opt_jv(m, "offer")?;
            Value::Bool(xor::carried_gate(&me, &sender, &me_in, offer.as_ref(), num_of(m.value("size"))))
        }
        "carriedAnswer" => {
            let (stage, answer) = (m.string("stage").map_err(bad)?, m.opt_string("answer").map_err(bad)?);
            Value::String(xor::carried_answer(&stage, answer.as_deref()).into())
        }
        other => return Err(bad(format!("cloud crossOwnerOutbox question: unknown variant `{other}`"))),
    })
}

/// The cross-owner outbox's writes (`cross_owner_outbox.rs`).
fn outbox_act(cx: &Context, op: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let now = cx.clock.now() as f64;
    Ok(match op {
        "expire" => list_text(xob::expire(cx, &m.strings("removed").map_err(bad)?)?),
        "enqueue" => {
            let item = opt_jv(m, "item")?.unwrap_or(Jv::Null);
            let removed = m.strings("removed").map_err(bad)?;
            let done = xob::enqueue(cx, item, &removed)?;
            json!({ "ok": done.ok, "full": done.full, "expired": Jv::Arr(done.expired).text() })
        }
        "remove" => text_or_null(xob::remove(cx, &m.string("id").map_err(bad)?)?),
        "status" => {
            let (id, status) = (m.string("id").map_err(bad)?, m.string("status").map_err(bad)?);
            Value::Bool(xob::set_status(cx, &id, &status)?)
        }
        "markReceived" => {
            xob::mark_received(cx, &m.string("id").map_err(bad)?);
            Value::Null
        }
        "offer" => {
            let msg = opt_jv(m, "msg")?.unwrap_or(Jv::Null);
            let sender = m.string("sender").map_err(bad)?;
            let f = m.value("facts").unwrap_or(Jv::Null);
            let facts = xob::OfferFacts {
                shares: f.get("shares").is_some_and(|v| matches!(v, Jv::Bool(true))),
                has_cloud: f.get("hasCloud").is_some_and(|v| matches!(v, Jv::Bool(true))),
                running: match f.get("running") {
                    Some(Jv::Str(s)) => Some(crate::jsv::jv::lossy(s)),
                    _ => None,
                },
                from_sender: num_of(f.get("fromSender").cloned()),
                total: num_of(f.get("total").cloned()),
            };
            xob::offer(cx, &msg, &sender, &facts, now).map(|a| Value::String(a.into())).unwrap_or(Value::Null)
        }
        other => return Err(bad(format!("cloud crossOwnerOutbox action: unknown variant `{other}`"))),
    })
}

/// The media holder pot's reads (`holders.rs`).
fn holders_q(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "buckets" => Value::from(holders::BUCKETS),
        "bucketOf" => Value::from(holders::bucket_of(&m.string("id").map_err(bad)?)),
        "accept" => Value::Bool(opt_jv(m, "item")?.is_some_and(|i| holders::normalize(&i).is_some())),
        "idOf" => Value::String(opt_jv(m, "item")?.map(|i| holders::id_of(&i)).unwrap_or_default()),
        "own" => {
            let me = m.string("me").map_err(bad)?;
            let buckets: Vec<u32> = m.list("buckets").map_err(bad)?.iter().filter_map(|b| if let Jv::Num(n) = b { Some(*n as u32) } else { None }).collect();
            Value::String(Jv::Arr(holders::own(cx, &me, &buckets)).text())
        }
        "state" => Value::String(Jv::Arr(holders::state(cx)).text()),
        "holdersOf" => {
            let (me, id, roster) = (m.opt_string("me").map_err(bad)?, m.string("id").map_err(bad)?, m.strings("roster").map_err(bad)?);
            json!(holders::holders_of(cx, me.as_deref(), &id, &roster))
        }
        "reconcilePlan" => {
            let (me, present, att) = (m.string("me").map_err(bad)?, m.strings("present").map_err(bad)?, m.strings("attachments").map_err(bad)?);
            json!(holders::reconcile_plan(cx, &me, &present, &att).into_iter().map(|(id, act)| json!({ "id": id, "act": act })).collect::<Vec<_>>())
        }
        other => return Err(bad(format!("cloud holders question: unknown variant `{other}`"))),
    })
}

/// Offload and previews (`offload.rs`; nothing stored).
fn offload_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let num = |v: Option<Jv>| match v {
        Some(Jv::Num(n)) => n,
        _ => 0.0,
    };
    let filter = |m: &mut Obj| -> Result<offload::Filter, CoreError> { Ok(offload::normalize_filter(opt_jv(m, "filter")?.as_ref())) };
    Ok(match q {
        "normalizeExtension" => Value::String(offload::normalize_extension(&m.string("raw").map_err(bad)?)),
        "extensionOf" => Value::String(offload::extension_of(&m.string("name").map_err(bad)?)),
        "filter" => Value::String(filter(m)?.to_jv().text()),
        // `isOffloadFilterEmpty` looks at the filter as given, not normalized.
        "isEmpty" => {
            let len = |f: &Jv, k: &str| match f.get(k) {
                Some(Jv::Arr(a)) => a.len(),
                _ => 0,
            };
            Value::Bool(match opt_jv(m, "filter")? {
                Some(f) if f.truthy() => len(&f, "kinds") == 0 && len(&f, "extensions") == 0,
                _ => true,
            })
        }
        "matches" => {
            let f = filter(m)?;
            let files = m.list("files").map_err(bad)?;
            let text = |v: Option<&Jv>| v.and_then(Jv::as_str).map(lossy).unwrap_or_default();
            json!(files.iter().map(|x| offload::matches(&f, &text(x.get("name")), &text(x.get("mime_type")))).collect::<Vec<_>>())
        }
        "plan" => {
            let entries = m.list("entries").map_err(bad)?;
            let held: Vec<offload::Held> = entries.iter().map(|e| offload::Held {
                cached_locally: e.get("cachedLocally").is_some_and(Jv::truthy),
                in_cloud: e.get("inCloud").is_some_and(Jv::truthy),
                size: num(e.get("sizeBytes").cloned()),
            }).collect();
            let p = offload::plan(&held);
            json!({ "cleanable": p.cleanable, "needsUpload": p.needs_upload, "alreadyClean": p.already_clean,
                    "cleanableBytes": crate::jsv::jv::num_value(p.cleanable_bytes), "needsUploadBytes": crate::jsv::jv::num_value(p.needs_upload_bytes) })
        }
        "previewEntry" => {
            let entry = opt_jv(m, "entry")?;
            let (owner, key) = (m.string("owner").map_err(bad)?, m.opt_string("contentKey").map_err(bad)?);
            Value::from(offload::preview_entry(entry.as_ref(), &owner, key.as_deref()))
        }
        "isDataUrl" => Value::Bool(offload::is_data_url(&m.string("text").map_err(bad)?)),
        "pressureToFree" => crate::jsv::jv::num_value(offload::pressure_to_free(num(m.value("usage")), num(m.value("limit")))),
        "coldestOrder" => json!(offload::coldest_order(&m.strings("stamps").map_err(bad)?)),
        // 5988b: the preview reduction and the pressure plan (`media_pressure.rs`).
        "mirrorOrigins" => json!(mp::ORIGINS.iter().map(|(o, c)| json!({ "origin": o, "category": c })).collect::<Vec<_>>()),
        "mirrorStart" => Value::Bool(mp::mirror_start(m.bool("allowed").map_err(bad)?)),
        "mirrorDevice" => {
            let (identity, listed, found, mode) = (m.bool("identity").map_err(bad)?, m.bool("listed").map_err(bad)?, m.bool("found").map_err(bad)?, m.opt_string("mode").map_err(bad)?);
            Value::Bool(mp::mirror_device(identity, listed, found, mode.as_deref()))
        }
        "sourceWanted" => Value::Bool(mp::source_wanted(num_of(m.value("own")))),
        "reducePick" => {
            let (way, from, kind) = (m.string("way").map_err(bad)?, m.string("from").map_err(bad)?, m.opt_string("kind").map_err(bad)?);
            let (own, photo, local, preview) = (m.bool("own").map_err(bad)?, m.bool("photo").map_err(bad)?, m.bool("local").map_err(bad)?, m.bool("preview").map_err(bad)?);
            Value::Bool(mp::reduce_pick(&way, &from, &mp::Held { kind: kind.as_deref(), own, photo, local, preview }))
        }
        "cacheStep" => {
            let confirmed = match m.value("confirmed") {
                Some(Jv::Bool(b)) => Some(b),
                _ => None,
            };
            let (to_free, freed, owner) = (num_of(m.value("toFree")), num_of(m.value("freed")), m.bool("owner").map_err(bad)?);
            Value::from(mp::cache_step(to_free, freed, owner, confirmed))
        }
        "pressureNext" => {
            let at = m.string("at").map_err(bad)?;
            let opt = |v: Option<Jv>| match v {
                None | Some(Jv::Null) => None,
                other => Some(num_of(other)),
            };
            let f = mp::Facts {
                limit_set: m.bool("limitSet").map_err(bad)?, near: m.bool("near").map_err(bad)?,
                limit: opt(m.value("limit")), usage: opt(m.value("usage")),
                to_free: num_of(m.value("toFree")), freed: num_of(m.value("freed")), allowed: m.bool("allowed").map_err(bad)?,
            };
            let (then, to_free) = mp::pressure_next(&at, &f);
            match to_free {
                Some(t) => json!({ "then": then, "toFree": crate::jsv::jv::num_value(t) }),
                None => json!({ "then": then }),
            }
        }
        "noticeGate" => Value::Bool(mp::notice_gate(m.bool("cloudOff").map_err(bad)?, m.bool("allowed").map_err(bad)?)),
        other => return Err(bad(format!("cloud offload question: unknown variant `{other}`"))),
    })
}

/// A large backup element in parts (`backup_chunks.rs`; nothing stored).
fn backup_chunks_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let num = |m: &mut Obj, k: &str| match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud backupChunks: `{k}` is no number"))),
    };
    let unhex = |t: &str| -> Result<Vec<u8>, CoreError> {
        (0..t.len()).step_by(2).map(|i| t.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok()).ok_or_else(|| bad("cloud backupChunks: no hex".into()))).collect()
    };
    let id = |m: &mut Obj| -> Result<[u8; 16], CoreError> {
        unhex(&m.string("objectId").map_err(bad)?)?.try_into().map_err(|_| bad("cloud backupChunks: an object id has 16 bytes".into()))
    };
    let meta = |m: &mut Obj| -> Result<crate::formats::cloud::ItemMeta, CoreError> {
        Ok(crate::formats::cloud::ItemMeta { item_id: m.string("itemId").map_err(bad)?, updated_at: m.string("updatedAt").map_err(bad)?, device_id: m.string("deviceId").map_err(bad)? })
    };
    let thrown = |r: Result<Value, String>| match r {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "throws": e }),
    };
    Ok(match q {
        "sizeFor" => crate::jsv::jv::num_value(bch::size_for(num(m, "size")?)),
        "partCount" => {
            let (size, cs) = (num(m, "size")?, num(m, "chunkSize")?);
            crate::jsv::jv::num_value(bch::part_count(size, cs))
        }
        "partKey" => {
            let (key, index) = (m.string("key").map_err(bad)?, num(m, "index")?);
            thrown(bch::part_key(&key, index as u64).map(Value::from))
        }
        "partKeys" => {
            let (key, parts) = (m.string("key").map_err(bad)?, num(m, "parts")?);
            thrown(bch::part_keys(&key, parts).map(|l| json!(l)))
        }
        "objectId" => Value::String(crate::crypto::hex(&bch::object_id(&m.string("key").map_err(bad)?))),
        "head" => {
            let oid = id(m)?;
            let (index, total) = (num(m, "index")?, num(m, "total")?);
            Value::String(crate::crypto::hex(&bch::head(&oid, index, total)))
        }
        "check" => {
            let oid = id(m)?;
            let (index, total, len) = (num(m, "index")?, num(m, "total")?, num(m, "len")?);
            let first = unhex(&m.string("first").map_err(bad)?)?;
            bch::check(&oid, index, total, &first, len as usize).err().map(Value::from).unwrap_or(Value::Null)
        }
        "manifestText" => {
            let mt = meta(m)?;
            let (size, cs, parts) = (num(m, "size")?, num(m, "chunkSize")?, num(m, "parts")?);
            Value::String(bch::manifest_text(mt, size as u64, cs as u64, parts as u64))
        }
        "manifest" => {
            let text = m.string("text").map_err(bad)?;
            let mt = meta(m)?;
            thrown(bch::read_manifest(&text, &mt).map(|j| Value::String(j.text())))
        }
        other => return Err(bad(format!("cloud backupChunks question: unknown variant `{other}`"))),
    })
}

/// The backup's byte transfer rules (`backup_transfer.rs`; nothing stored).
fn backup_transfer_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let signed = |s: storage::Signed| json!({ "url": s.url, "headers": { "Authorization": s.authorization, "x-amz-content-sha256": s.content_sha256, "x-amz-date": s.amz_date } });
    let now = |m: &mut Obj| m.value("now").and_then(|n| if let Jv::Num(n) = n { Some(n as i64) } else { None }).unwrap_or(0);
    Ok(match q {
        "reach" => Value::from(bt::reach(&m.string("provider").map_err(bad)?).name()),
        "isNetwork" => Value::Bool(bt::is_network(&m.string("message").map_err(bad)?)),
        "config" => {
            let config = jv_of(&m.string("config").map_err(bad)?)?;
            match bt::config(&config, parts_of(m.value("parts").as_ref()).as_ref())? {
                Some(c) => json!({ "endpoint": c.endpoint, "region": c.region, "bucket": c.bucket, "accessKey": c.access_key, "secretKey": c.secret_key, "pathPrefix": c.path_prefix }),
                None => json!({ "throws": bt::CONFIG_INCOMPLETE }),
            }
        }
        "sign" | "signList" => {
            let cfg = s3_config_of(&jv_of(&m.string("config").map_err(bad)?)?);
            let endpoint = parts_of(m.value("endpoint").as_ref()).ok_or_else(|| bad("backupTransfer: the endpoint is no URL".into()))?;
            if q == "sign" {
                let (method, key, hash) = (m.string("method").map_err(bad)?, m.string("key").map_err(bad)?, m.string("payloadHash").map_err(bad)?);
                let at = now(m);
                signed(bt::sign_object(&cfg, &endpoint, &method, &key, &hash, at))
            } else {
                let (prefix, token) = (m.string("prefix").map_err(bad)?, m.opt_string("token").map_err(bad)?);
                let at = now(m);
                signed(bt::sign_list(&cfg, &endpoint, &prefix, token.as_deref(), at))
            }
        }
        "listing" => {
            let (objects, token) = bt::parse_listing(&m.string("xml").map_err(bad)?);
            let list = Jv::Arr(objects.into_iter().map(|o| {
                let mut e = Jv::obj();
                e.set("storageKey", Jv::s(&o.storage_key));
                e.set("lastModified", Jv::s(&o.last_modified));
                e.set("sizeBytes", Jv::Num(o.size_bytes));
                Jv::Obj(e)
            }).collect());
            let mut out = Jv::obj();
            out.set("objects", list);
            out.set("nextToken", token.map(|t| Jv::s(&t)).unwrap_or(Jv::Null));
            Value::String(Jv::Obj(out).text())
        }
        other => return Err(bad(format!("cloud backupTransfer question: unknown variant `{other}`"))),
    })
}

/// What a backup takes and a restore may write back (`backup_sources.rs`).
fn backup_sources_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "source" => text_or_null(bs::source_of(&m.string("category").map_err(bad)?)),
        "backedUp" => {
            let (keys, prefixes) = bs::backed_up();
            json!({ "keys": keys, "prefixes": prefixes })
        }
        "restorable" => Value::Bool(bs::restorable(&m.string("key").map_err(bad)?)),
        "collectNames" => {
            let (keys, prefixes, store) = (m.strings("keys").map_err(bad)?, m.strings("prefixes").map_err(bad)?, m.strings("storeKeys").map_err(bad)?);
            json!(bs::collect_names(&keys, &prefixes, &store))
        }
        "apply" => {
            let keys = m.strings("keys").map_err(bad)?;
            let allow = m.bool("allowAccountKeys").map_err(bad)?;
            json!(keys.iter().map(|k| bs::apply(k, allow).name()).collect::<Vec<_>>())
        }
        "manifest" => {
            let (raw, device) = (m.opt_string("raw").map_err(bad)?, m.opt_string("device").map_err(bad)?);
            match bs::manifest(raw.as_deref(), device.as_deref()) {
                Ok(l) => json!({ "ok": l.text() }),
                Err(e) => json!({ "throws": e }),
            }
        }
        other => return Err(bad(format!("cloud backupSources question: unknown variant `{other}`"))),
    })
}

/// The backup engine's paths, windows, sealed note and rankings (`backup_keys.rs`).
fn backup_keys_q(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let text_of = |v: Option<Jv>| v.map(|j| Value::String(j.text())).unwrap_or(Value::Null);
    let list_of = |l: Vec<(String, Vec<Jv>)>| Value::String(Jv::Arr(l.into_iter().map(|(k, v)| Jv::Arr(vec![Jv::s(&k), Jv::Arr(v)])).collect()).text());
    let thrown = |r: Result<String, String>| match r {
        Ok(s) => json!({ "ok": s }),
        Err(e) => json!({ "throws": e }),
    };
    Ok(match q {
        "packageKey" => {
            let (f, c, d) = (m.string("folder").map_err(bad)?, m.string("category").map_err(bad)?, m.string("device").map_err(bad)?);
            Value::String(bk::package_key(&f, &c, &d))
        }
        "parsePackageKey" => text_of(bk::parse_package_key(&m.string("key").map_err(bad)?)),
        "elementKey" | "markerKey" => {
            let (f, c, i, a, d) = (m.string("folder").map_err(bad)?, m.string("category").map_err(bad)?, m.string("item").map_err(bad)?, m.string("updatedAt").map_err(bad)?, m.string("device").map_err(bad)?);
            let k = m.opt_string("kind").map_err(bad)?;
            thrown(if q == "elementKey" { bk::element_key(&f, &c, &i, &a, &d, k.as_deref()) } else { bk::marker_key(&f, &c, &i, &a, &d, k.as_deref()) })
        }
        "elementPrefix" => Value::String(bk::element_prefix(&m.string("folder").map_err(bad)?, &m.string("category").map_err(bad)?)),
        "parseElementKeys" => {
            let keys = m.strings("keys").map_err(bad)?;
            Value::String(Jv::Arr(keys.iter().map(|k| bk::parse_element_key(k).unwrap_or(Jv::Null)).collect()).text())
        }
        "objectKeys" => {
            let key = m.string("key").map_err(bad)?;
            let parts = match m.value("parts") {
                Some(Jv::Num(n)) => Some(n),
                _ => None,
            };
            match bk::object_keys(&key, parts) {
                Ok(l) => json!({ "ok": l }),
                Err(e) => json!({ "throws": e }),
            }
        }
        "windows" => {
            let s = m.opt_string("stamp").map_err(bad)?;
            json!({ "preNote": bk::pre_note(s.as_deref()), "preBinding": bk::pre_binding(s.as_deref()) })
        }
        "listingMeta" => {
            let (k, lm) = (m.string("key").map_err(bad)?, m.string("lastModified").map_err(bad)?);
            let size = m.value("sizeBytes").unwrap_or(Jv::Null);
            text_of(bk::listing_meta(&k, &lm, size))
        }
        "readNote" => {
            let payload = opt_jv(m, "payload")?.unwrap_or(Jv::Null);
            text_of(bk::read_note(&payload))
        }
        "verdict" => {
            let note = opt_jv(m, "note")?;
            let (device, category) = (m.string("device").map_err(bad)?, m.string("category").map_err(bad)?);
            let pre = m.bool("preNote").map_err(bad)?;
            let seen = m.opt_string("seen").map_err(bad)?;
            text_of(bk::verdict(note.as_ref().filter(|n| !matches!(n, Jv::Null)), &device, pre, &category, seen.as_deref()))
        }
        "rankPackages" => list_of(bk::rank_packages(&match opt_jv(m, "metas")? {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        })),
        "rankElements" => list_of(bk::rank_elements(&match opt_jv(m, "cands")? {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        })),
        other => return Err(bad(format!("cloud backupKeys question: unknown variant `{other}`"))),
    })
}
