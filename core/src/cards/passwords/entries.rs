//! The vault's entries (card 13 13.1–13.5, `Tresor-597.html` 1–5; web
//! `src/app/lib/passwords/entries.ts`): one entry holds a login (user,
//! password, web address), a 2FA code, or both, plus a note.
//!
//! Stored under `aregoland_passwords` as one JSON array. It lies in the device
//! vault like every other value (card 0.88), travels to the own devices over
//! the pot `password_entry` and is backed up in the person's own cloud — the
//! web adapter does the mirroring (card 0's sync engine) with what this part
//! answers. No site is ever asked for a logo: the row shows a letter tile.
//!
//! Every writer writes first and answers only what was written (1409e): a
//! value the full store did not take never travels, the caller gets nothing.
//! The web's store keeps a refused list on its shelf (P16), so what is read
//! next is the list the person meant — nothing is lost.
//!
//! Records cross the border as JSON TEXT, both ways: the stored bytes and the
//! mirrored item keep JavaScript's member order (the writer's fields first,
//! a foreign member where it stood) and a lone surrogate in a name. The ids
//! are drawn by the platform (`crypto.randomUUID()` on the web) and handed in.

use serde::Serialize;
use serde_json::{json, Value};

use crate::doors::keys;
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::store::StoreError;
use crate::viewmodel::{Context, CoreError};

/// The tile colours, in the palette's order (`PALETTE_TONES`,
/// `src/app/lib/palette-color.ts`, card 0 0.1.2). A new entry takes the
/// next one by count, so a tile does not jump when others are added.
pub const PALETTE_TONES: [&str; 8] = ["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];

/// The fields a person edits, in the order the writer keeps them.
const FIELDS: [&str; 5] = ["name", "username", "password", "url", "note"];

#[derive(Debug, Default)]
pub struct Entries;

/// Every value from the web crosses as `JSON.stringify(value)`; a member left
/// out is `undefined`.
#[derive(Debug, Clone)]
pub enum EntriesAction {
    Add { input: Option<String>, id: Option<String> },
    Update { id: Option<String>, input: Option<String> },
    Remove { id: Option<String> },
    Import { accounts: Option<String>, fallback: Option<String>, ids: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum EntriesQuery {
    List {},
    Get { id: Option<String> },
    /// Would `add` take this input (a name after cleaning)? The web draws an id
    /// only then, as it always did.
    Usable { input: Option<String> },
    HasOtp { entries: Option<String>, secret: Option<String> },
    NameFor { account: Option<String>, fallback: Option<String> },
    Count { entries: Option<String> },
    IsEntry { value: Option<String> },
    Constants {},
}

#[derive(Debug, Clone, Serialize)]
pub struct Saved {
    /// The record as stored (text), `null` when nothing was stored.
    pub entry: Option<String>,
    /// A write was tried — the web fires its change event then.
    pub wrote: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Removed {
    pub removed: bool,
    pub wrote: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Imported {
    /// The new records (text), empty when the store refused them.
    pub added: Vec<String>,
    pub wrote: bool,
}

impl EntriesAction {
    pub fn from_json(v: Value) -> Result<EntriesAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "entries action")?;
        let a = match op.as_str() {
            "add" => EntriesAction::Add { input: m.opt_string("input")?, id: m.opt_string("id")? },
            "update" => EntriesAction::Update { id: m.opt_string("id")?, input: m.opt_string("input")? },
            "remove" => EntriesAction::Remove { id: m.opt_string("id")? },
            "import" => EntriesAction::Import {
                accounts: m.opt_string("accounts")?,
                fallback: m.opt_string("fallback")?,
                ids: m.list("ids")?.into_iter().map(|v| v.as_str().map(str::to_string).ok_or("entries action: an id is no text")).collect::<Result<_, _>>()?,
            },
            other => return Err(format!("entries action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl EntriesQuery {
    pub fn from_json(v: Value) -> Result<EntriesQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "entries query")?;
        let q = match q.as_str() {
            "list" => EntriesQuery::List {},
            "get" => EntriesQuery::Get { id: m.opt_string("id")? },
            "usable" => EntriesQuery::Usable { input: m.opt_string("input")? },
            "hasOtp" => EntriesQuery::HasOtp { entries: m.opt_string("entries")?, secret: m.opt_string("secret")? },
            "nameFor" => EntriesQuery::NameFor { account: m.opt_string("account")?, fallback: m.opt_string("fallback")? },
            "count" => EntriesQuery::Count { entries: m.opt_string("entries")? },
            "isEntry" => EntriesQuery::IsEntry { value: m.opt_string("value")? },
            "constants" => EntriesQuery::Constants {},
            other => return Err(format!("entries query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

/// A value handed in as JSON text; `None` stays `undefined`.
fn value(text: &Option<String>) -> Result<Option<Jv>, CoreError> {
    match text {
        None => Ok(None),
        Some(t) => Jv::parse(t).map(Some).ok_or_else(|| CoreError::Format("entries: a value is no JSON".into())),
    }
}

/// A list handed in (`entries.filter`, `.some`): anything else throws.
fn list(text: &Option<String>) -> Result<Vec<Jv>, CoreError> {
    match value(text)? {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(type_error("entries.filter is not a function")),
    }
}

fn text_of(v: &Option<Jv>) -> Value {
    v.as_ref().map(|v| Value::String(v.text())).unwrap_or(Value::Null)
}

// ── shapes ──────────────────────────────────────────────────────────────────

fn is_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

fn opt_str(v: Option<&Jv>) -> bool {
    v.is_none() || is_str(v)
}

fn is_num(v: Option<&Jv>, allowed: &[f64]) -> bool {
    matches!(v, Some(Jv::Num(n)) if allowed.contains(n))
}

fn is_one_of(v: Option<&Jv>, allowed: &[&str]) -> bool {
    allowed.iter().any(|a| v.is_some_and(|v| v.is_str(a)))
}

/// `isOtpAccount`: a time-based key the app can show — the stored key
/// non-empty, the three algorithms, 6 or 8 digits, 30 or 60 seconds.
fn is_otp_account(v: &Jv) -> bool {
    let Jv::Obj(o) = v else { return false };
    matches!(o.get("secret"), Some(Jv::Str(s)) if !s.is_empty())
        && is_str(o.get("account"))
        && is_str(o.get("issuer"))
        && is_one_of(o.get("algorithm"), &["SHA1", "SHA256", "SHA512"])
        && is_num(o.get("digits"), &[6.0, 8.0])
        && is_num(o.get("period"), &[30.0, 60.0])
}

/// `isPasswordEntry`: the shape check for what is read back or arrives from
/// another device. Foreign members are allowed and kept.
pub fn is_entry(v: Option<&Jv>) -> bool {
    let Some(Jv::Obj(e)) = v else { return false };
    is_str(e.get("id"))
        && is_str(e.get("name"))
        && ["username", "password", "url", "note"].iter().all(|k| opt_str(e.get(k)))
        && e.get("otp").is_none_or(is_otp_account)
        && is_one_of(e.get("tone"), &PALETTE_TONES)
        && is_str(e.get("createdAt"))
        && is_str(e.get("updatedAt"))
}

// ── the store ───────────────────────────────────────────────────────────────

/// `loadPasswordEntries`: what the store holds — its shelf of a refused write
/// included — read with JavaScript's `JSON.parse`, rows of another shape left
/// out. Broken text reads as no entries.
///
/// A sealed value that does not open (another seal key, changed bytes, a
/// value moved from another key — the native store, `store::sqlite`) is an
/// error, never an empty vault: an empty list would let the next writer put
/// a one-entry list over the person's whole vault. The web's store door never
/// answers so (`readLocal` reads `null` where it cannot read), so nothing
/// changes there.
pub fn load(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    let raw = match cx.store.get(&keys::AREGOLAND_PASSWORDS) {
        Ok(v) => v.and_then(|b| String::from_utf8(b).ok()),
        Err(e @ StoreError::Sealed(_)) => return Err(CoreError::Store(e)),
        Err(StoreError::Backend(_)) => None,
    };
    Ok(match raw.as_deref() {
        None | Some("") => Vec::new(),
        Some(t) => match Jv::parse(t) {
            Some(Jv::Arr(a)) => a.into_iter().filter(|e| is_entry(Some(e))).collect(),
            _ => Vec::new(),
        },
    })
}

/// `saveAll`: `false` when the store did not take it.
fn save(cx: &Context, all: &[Jv]) -> bool {
    let text = Jv::Arr(all.to_vec()).text();
    cx.store.put(&keys::AREGOLAND_PASSWORDS, text.as_bytes()).is_ok()
}

/// `clean`: the fields of an input as they are kept — trimmed (the password
/// exactly as typed), an empty one dropped so a cleared field really
/// disappears; the 2FA account as it was handed in. A field that is no text
/// throws, as `trim` did.
fn clean(input: Option<&Jv>) -> Result<JsObject<Jv>, CoreError> {
    let Some(input) = input else { return Err(type_error("Cannot read properties of undefined (reading 'name')")) };
    let mut out = JsObject::new();
    for k in FIELDS {
        let Some(v) = input.prop(k)? else { continue };
        let kept = if k == "password" {
            v.clone()
        } else {
            match v {
                Jv::Str(s) => Jv::Str(trim(s).to_vec()),
                Jv::Null => return Err(type_error("Cannot read properties of null (reading 'trim')")),
                _ => return Err(type_error("v.trim is not a function")),
            }
        };
        if kept.truthy() {
            out.set(k, kept);
        }
    }
    if let Some(otp) = input.prop("otp")?.filter(|o| o.truthy()) {
        out.set("otp", otp.clone());
    }
    Ok(out)
}

fn next_tone(count: usize) -> Jv {
    Jv::s(PALETTE_TONES[count % PALETTE_TONES.len()])
}

/// `e.id === id` (an id left out never matches a stored one).
fn same_id(e: &Jv, id: Option<&Jv>) -> bool {
    match (e.get("id"), id) {
        (Some(a), Some(b)) => a.strict_eq(b),
        (None, None) => true,
        _ => false,
    }
}

/// `account.issuer || account.account || fallback`.
fn name_for(account: Option<&Jv>, fallback: Option<Jv>) -> Result<Option<Jv>, CoreError> {
    let Some(account) = account else { return Err(type_error("Cannot read properties of undefined (reading 'issuer')")) };
    for k in ["issuer", "account"] {
        if let Some(v) = account.prop(k)?.filter(|v| v.truthy()) {
            return Ok(Some(v.clone()));
        }
    }
    Ok(fallback)
}

/// `e.otp?.secret`.
fn otp_secret(e: &Jv) -> Result<Option<&Jv>, CoreError> {
    match e.prop("otp")? {
        Some(Jv::Obj(o)) => Ok(o.get("secret")),
        _ => Ok(None),
    }
}

/// `{...fields, name: fields.name, id, tone, createdAt, updatedAt}`: the
/// name keeps its place (first), the rest follows in this order.
fn record(fields: JsObject<Jv>, id: Jv, tone: Jv, created: Jv, updated: Jv) -> Jv {
    let mut out = fields;
    out.set("id", id);
    out.set("tone", tone);
    out.set("createdAt", created);
    out.set("updatedAt", updated);
    Jv::Obj(out)
}

fn done(v: impl Serialize) -> Value {
    serde_json::to_value(v).expect("a plain answer")
}

impl Entries {
    pub fn read(&self, cx: &Context) -> Result<String, CoreError> {
        Ok(Jv::Arr(load(cx)?).text())
    }

    pub fn query(&self, cx: &Context, q: EntriesQuery) -> Result<Value, CoreError> {
        Ok(match q {
            EntriesQuery::List {} => json!({ "text": self.read(cx)? }),
            EntriesQuery::Get { id } => {
                let id = value(&id)?;
                text_of(&load(cx)?.into_iter().find(|e| same_id(e, id.as_ref())))
            }
            EntriesQuery::Usable { input } => json!(clean(value(&input)?.as_ref())?.contains("name")),
            EntriesQuery::HasOtp { entries, secret } => {
                let secret = value(&secret)?;
                let mut hit = false;
                for e in list(&entries)? {
                    let s = otp_secret(&e)?;
                    if match (s, secret.as_ref()) {
                        (Some(a), Some(b)) => a.strict_eq(b),
                        (None, None) => true,
                        _ => false,
                    } {
                        hit = true;
                        break;
                    }
                }
                json!(hit)
            }
            EntriesQuery::NameFor { account, fallback } => text_of(&name_for(value(&account)?.as_ref(), value(&fallback)?)?),
            EntriesQuery::Count { entries } => {
                let all = list(&entries)?;
                let (mut passwords, mut codes) = (0, 0);
                for e in &all {
                    if e.prop("password")?.is_some_and(Jv::truthy) {
                        passwords += 1;
                    }
                }
                for e in &all {
                    if e.prop("otp")?.is_some_and(Jv::truthy) {
                        codes += 1;
                    }
                }
                json!({ "all": all.len(), "passwords": passwords, "codes": codes })
            }
            EntriesQuery::IsEntry { value: v } => json!(is_entry(value(&v)?.as_ref())),
            EntriesQuery::Constants {} => json!({ "tones": PALETTE_TONES }),
        })
    }

    /// Runs one writer; `true` in the second place when the store was written.
    pub fn act(&mut self, cx: &Context, a: EntriesAction) -> Result<(Value, bool), CoreError> {
        match a {
            EntriesAction::Add { input, id } => {
                let fields = clean(value(&input)?.as_ref())?;
                if !fields.contains("name") {
                    return Ok((done(Saved { entry: None, wrote: false }), false));
                }
                let id = value(&id)?.ok_or_else(|| CoreError::Format("entries add: no id".into()))?;
                let mut all = load(cx)?;
                let now = Jv::s(&iso(cx.clock.now()));
                let entry = record(fields, id, next_tone(all.len()), now.clone(), now);
                all.push(entry.clone());
                let ok = save(cx, &all);
                Ok((done(Saved { entry: ok.then(|| entry.text()), wrote: true }), true))
            }
            EntriesAction::Update { id, input } => {
                let fields = clean(value(&input)?.as_ref())?;
                if !fields.contains("name") {
                    return Ok((done(Saved { entry: None, wrote: false }), false));
                }
                let id = value(&id)?;
                let mut all = load(cx)?;
                let Some(idx) = all.iter().position(|e| same_id(e, id.as_ref())) else {
                    return Ok((done(Saved { entry: None, wrote: false }), false));
                };
                let old = &all[idx];
                let keep = |k: &str| old.get(k).cloned().unwrap_or(Jv::Null);
                let next = record(fields, keep("id"), keep("tone"), keep("createdAt"), Jv::s(&iso(cx.clock.now())));
                all[idx] = next.clone();
                let ok = save(cx, &all);
                Ok((done(Saved { entry: ok.then(|| next.text()), wrote: true }), true))
            }
            EntriesAction::Remove { id } => {
                let id = value(&id)?;
                let before = load(cx)?;
                let n = before.len();
                let all: Vec<Jv> = before.into_iter().filter(|e| !same_id(e, id.as_ref())).collect();
                if all.len() == n {
                    return Ok((done(Removed { removed: false, wrote: false }), false));
                }
                let ok = save(cx, &all);
                Ok((done(Removed { removed: ok, wrote: true }), true))
            }
            EntriesAction::Import { accounts, fallback, ids } => {
                let accounts = list(&accounts)?;
                if accounts.is_empty() {
                    return Ok((done(Imported { added: Vec::new(), wrote: false }), false));
                }
                let fallback = value(&fallback)?;
                let mut all = load(cx)?;
                let now = Jv::s(&iso(cx.clock.now()));
                let mut added = Vec::with_capacity(accounts.len());
                for (i, otp) in accounts.iter().enumerate() {
                    let id = ids.get(i).and_then(|t| Jv::parse(t)).ok_or_else(|| CoreError::Format("entries import: an id is missing".into()))?;
                    // `{id, name, otp, tone, createdAt, updatedAt}` — the
                    // transfer's own member order.
                    let mut e = JsObject::new();
                    e.set("id", id);
                    if let Some(name) = name_for(Some(otp), fallback.clone())? {
                        e.set("name", name);
                    }
                    e.set("otp", otp.clone());
                    e.set("tone", next_tone(all.len() + added.len()));
                    e.set("createdAt", now.clone());
                    e.set("updatedAt", now.clone());
                    added.push(Jv::Obj(e));
                }
                let texts: Vec<String> = added.iter().map(Jv::text).collect();
                all.extend(added);
                let ok = save(cx, &all);
                Ok((done(Imported { added: if ok { texts } else { Vec::new() }, wrote: true }), true))
            }
        }
    }
}
