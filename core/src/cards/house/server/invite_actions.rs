//! What `house-actions.ts` does around an invite code (card 6 part 2d-2c,
//! 4009v): the six-letter code and the on-site QR token drawn from random
//! bytes asked of the web (366u, 1133i), whether a house needs the on-site QR,
//! a code issued (1137: one signature for the loop; up to five codes on a
//! collision; the switch to the QR on `qr_only`; 3510en: an admin's code
//! names the founder and carries the founder's key; 3005ai: the own name to a
//! new contact), a code redeemed (its shapes, 2945t's session token — the
//! wait for it stays on the web, 2957dk —, 3299's ban, the names opened with
//! the code, the founder's key learned), the own mark around a join request
//! (3510gg: laid before the request, put back when it did not go out), and
//! the in-person invite payload (`createInvitePayload`, `spaces-domain.ts`).
//!
//! Asked of the web: `random(n, i)` (the `i`-th draw of `n` bytes, as hex),
//! `founderDevice()` (`isFounderDevice` with this device's siblings),
//! `learnedKey(id)` (JSON text), `ownName()`, `canSign()` (`tryOwnerAuth`), `sign`,
//! `sessionToken()` (this run's, waited for),
//! `sealWithCode(code, text)` and `openWithCode(code, blob)` (the code's
//! seal, `enc:sc1:`; `null` = it threw), and the requests (`fetch`).

use base64::Engine;
use serde_json::Value;

use super::{invites, pending, ret, text, Run};
use crate::cards::app::fsk::{fsk_levels_from_floor, normalize_fsk_levels};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::sync::json::iso;

pub const OPS: [&str; 8] = [
    "generateInviteCode",
    "generateQrInviteToken",
    "spaceNeedsQrInvite",
    "createInvitePayload",
    "issueHouseInvite",
    "lookupHouseInvite",
    "houseJoinMark",
    "houseJoinUndo",
];

/// The ops that keep a record — actions as well.
pub const WRITERS: [&str; 2] = ["houseJoinMark", "houseJoinUndo"];

/// 366u: the server's CHARSET — no I/O/0/1.
const CHARSET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/// `QR_INVITE_TOKEN_LENGTH`: 26 of 32 letters, about 130 bits.
const QR_LEN: usize = 26;

/// The draws of one op: each `random` need carries its place, so two draws of
/// the same length stay two questions.
struct Draws(usize);

impl Draws {
    fn bytes(&mut self, r: &mut Run, n: usize) -> Option<Vec<u8>> {
        self.0 += 1;
        let v = r.web("random", vec![Value::String(n.to_string()), Value::String(self.0.to_string())])?;
        let hex = v.as_str().unwrap_or_default();
        let bytes: Vec<u8> = (0..hex.len() / 2).filter_map(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).ok()).collect();
        // A short or broken answer is no draw: the web threw.
        (bytes.len() == n).then_some(bytes).or(Some(vec![]))
    }

    fn letters(&mut self, r: &mut Run, n: usize) -> Option<Option<String>> {
        let b = self.bytes(r, n)?;
        Some((b.len() == n).then(|| b.iter().map(|x| CHARSET[(*x as usize) % CHARSET.len()] as char).collect()))
    }

    fn code(&mut self, r: &mut Run) -> Option<Option<String>> {
        self.letters(r, 6)
    }

    fn qr(&mut self, r: &mut Run) -> Option<Option<String>> {
        Some(self.letters(r, QR_LEN)?.map(|t| format!("QR{t}")))
    }
}

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    let mut draws = Draws(0);
    match op {
        "generateInviteCode" | "generateQrInviteToken" => {
            let got = if op == "generateInviteCode" { draws.code(r) } else { draws.qr(r) };
            let Some(got) = got else { return Ok(Value::Null) };
            let Some(code) = got else { return Err(pjs::type_err()) };
            ret(Some(js::s(&code)))
        }
        "spaceNeedsQrInvite" => {
            let space = js::arg(m, "space")?;
            ret(Some(Jv::Bool(needs_qr(space.as_ref())?)))
        }
        "createInvitePayload" => {
            let (space, role, ttl) = (js::arg(m, "space")?, js::arg(m, "role")?, js::arg(m, "ttlMs")?);
            let Some(b) = draws.bytes(r, 8) else { return Ok(Value::Null) };
            if b.len() != 8 {
                return Err(pjs::type_err());
            }
            ret(Some(js::s(&payload(r, space.as_ref(), role, ttl.as_ref(), &b)?)))
        }
        "issueHouseInvite" => {
            let (identity, space, role, expires) = (js::arg(m, "identity")?, js::arg(m, "space")?, js::arg(m, "role")?, js::arg(m, "expiresAt")?);
            issue(r, &mut draws, identity, space, role, expires)
        }
        "lookupHouseInvite" => {
            let code = js::arg(m, "code")?;
            lookup(r, code.as_ref())
        }
        "houseJoinMark" => {
            // 3510gg: the mark goes down BEFORE the request leaves; the one it replaces comes back.
            let req = js::arg(m, "req")?;
            let get = |k: &str| js::opt(req.as_ref(), k);
            let marks = pending::load_marks(r);
            let space = get("spaceId");
            let before = marks.iter().find(|x| js::opt(Some(x), "space_id").as_ref().is_some_and(|s| space.as_ref().is_some_and(|id| s.strict_eq(id)))).cloned();
            let mut mark = Jv::obj();
            mark.set("space_id", space.clone().unwrap_or(Jv::Null));
            mark.set("space_name", get("spaceName").unwrap_or(Jv::Null));
            mark.set("gruender_id", get("founderId").unwrap_or(Jv::Null));
            mark.set("sent_at", js::s(&iso(r.at as i64)));
            // 3510do: the name it sealed for the founder, for the house's node.
            let name = get("user_name");
            if !get("name_kind").is_some_and(|k| k.is_str("none")) && pjs::truthy(name.as_ref()) {
                mark.set("join_name", name.unwrap_or(Jv::Null));
            }
            let mut list = pending::without(marks, space.as_ref())?;
            list.push(Jv::Obj(mark));
            pending::write_marks(r, &list);
            ret(Some(before.unwrap_or(Jv::Null)))
        }
        "houseJoinUndo" => {
            // Not sent → the mark that stood before comes back, or none stays.
            let (space, before) = (js::arg(m, "spaceId")?, js::arg(m, "before")?);
            let mut list = pending::without(pending::load_marks(r), space.as_ref())?;
            if let Some(b) = before.filter(|b| !matches!(b, Jv::Null)) {
                list.push(b);
            }
            pending::write_marks(r, &list);
            Ok(Value::Null)
        }
        _ => Err(super::super::unknown("server", op)),
    }
}

/// `spaceNeedsQrInvite(space)`: the TOP of the level set under 16 — a children's house.
fn needs_qr(space: Option<&Jv>) -> R<bool> {
    let levels = pjs::index(space, "fskLevels")?;
    let set = match normalize_fsk_levels(&levels.as_ref().map(Jv::to_value).unwrap_or(Value::Null)) {
        Some(s) => s.into_iter().map(|l| l as f64).collect::<Vec<_>>(),
        None => {
            let fsk = js::or(pjs::index(space, "fsk")?.as_ref(), Jv::Num(18.0));
            let floor = pjs::number(Some(&fsk));
            fsk_levels_from_floor(0).into_iter().map(|l| l as f64).filter(|&l| l >= floor).collect()
        }
    };
    Ok(set.into_iter().fold(0.0_f64, f64::max) < 16.0)
}

/// `createInvitePayload(space, role, ttlMs)`: base64 of the UTF-8 JSON.
fn payload(r: &Run, space: Option<&Jv>, role: Option<Jv>, ttl: Option<&Jv>, n: &[u8]) -> R<String> {
    let members = pjs::index(space, "members")?;
    let mut founder = None;
    for x in js::iterate(members.as_ref().ok_or_else(pjs::type_err)?)? {
        if pjs::index(Some(&x), "role")?.is_some_and(|r| r.is_str("founder")) {
            founder = Some(x);
            break;
        }
    }
    let or_undef = |v: Option<Jv>| v.filter(Jv::truthy);
    let mut o = Jv::obj();
    o.set("type", js::s("space-invite"));
    for (k, v) in [
        ("spaceId", pjs::index(space, "id")?),
        ("spaceName", pjs::index(space, "name")?),
        ("spaceDesc", or_undef(pjs::index(space, "description")?)),
        ("template", pjs::index(space, "template")?),
        ("role", role),
        ("founderId", or_undef(pjs::index(space, "founderId")?)),
        ("founderName", or_undef(founder.as_ref().and_then(|f| js::opt(Some(f), "displayName")))),
    ] {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    o.set("exp", Jv::Num(r.at + pjs::number(ttl)));
    o.set("n", js::s(&n.iter().map(|b| format!("{b:02x}")).collect::<String>()));
    Ok(base64::engine::general_purpose::STANDARD.encode(Jv::Obj(o).text().as_bytes()))
}

fn failed(error: &str) -> R<Value> {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("error", js::s(error));
    ret(Some(Jv::Obj(o)))
}

/// `issueHouseInvite(identity, space, role, expiresAt)`.
fn issue(r: &mut Run, draws: &mut Draws, identity: Option<Jv>, space: Option<Jv>, role: Option<Jv>, expires: Option<Jv>) -> R<Value> {
    // Anything beside the signature and the call that throws is „retry".
    let Ok(sp) = (|| -> R<(Option<Jv>, Option<Jv>, Option<Jv>)> {
        Ok((pjs::index(space.as_ref(), "founderId")?, pjs::index(space.as_ref(), "id")?, pjs::index(space.as_ref(), "name")?))
    })() else {
        return failed("retry");
    };
    let (founder_id, space_id, name) = sp;
    let me = js::opt(identity.as_ref(), "deviceId");
    let my_key = js::opt(identity.as_ref(), "publicKeyJwk");
    // 3510en: an admin's code names the founder; sealed then the founder's own key and no founder name.
    let for_founder = if pjs::truthy(founder_id.as_ref()) {
        let Some(v) = r.web("founderDevice", vec![]) else { return Ok(Value::Null) };
        !matches!(v, Value::Bool(true))
    } else {
        false
    };
    let sealed_content = if for_founder {
        let Ok(members) = pjs::index(space.as_ref(), "members") else { return failed("retry") };
        let Ok(list) = members.as_ref().map(js::iterate).unwrap_or_else(|| Err(pjs::type_err())) else { return failed("retry") };
        let mut key = None;
        for x in &list {
            let Ok(id) = pjs::index(Some(x), "deviceId") else { return failed("retry") };
            if id.as_ref().is_some_and(|i| founder_id.as_ref().is_some_and(|f| i.strict_eq(f))) {
                key = js::opt(js::opt(Some(x), "signalBundle").as_ref(), "publicKeyJwk").filter(|k| !matches!(k, Jv::Null));
                break;
            }
        }
        if key.is_none() {
            // As JSON text: the key's members keep the web's order, the seal carries them.
            let Some(v) = r.web("learnedKey", vec![js::answer(founder_id.clone())]) else { return Ok(Value::Null) };
            key = v.as_str().and_then(Jv::parse).filter(|k| !matches!(k, Jv::Null));
        }
        content(name.clone(), js::s(""), key)
    } else {
        let Some(v) = r.web("ownName", vec![]) else { return Ok(Value::Null) };
        content(name.clone(), Jv::from_value(&v), my_key.clone())
    };
    // 1137: one signature before the loop — the code is not in the string.
    let Some(can) = r.web("canSign", vec![]) else { return Ok(Value::Null) };
    if !matches!(can, Value::Bool(true)) {
        return failed("sign");
    }
    let canonical = [u16s("invite-create|"), js::string_of(space_id.as_ref()), u16s("|"), js::string_of(me.as_ref()), u16s("|"), js::string_of(Some(&Jv::Num(r.at)))].concat();
    let signature = match r.sign_who(&lossy(&canonical), None) {
        super::Got::Ok(s) => s,
        super::Got::Wait => return Ok(Value::Null),
        // 1173: a cancelled signature is not a dead network.
        super::Got::Threw => return failed("sign"),
    };
    let Ok(mut qr_only) = needs_qr(space.as_ref()) else { return failed("retry") };
    let Ok(join_rule) = pjs::index(space.as_ref(), "joinIdentityRequirement") else { return failed("retry") };
    let mut signed = Jv::obj();
    signed.set("signature", js::s(&signature));
    signed.set("timestamp", Jv::Num(r.at));
    for _ in 0..5 {
        let code = if qr_only { draws.qr(r) } else { draws.code(r) };
        let Some(code) = code else { return Ok(Value::Null) };
        let Some(code) = code else { return failed("retry") };
        let Some(sealed) = r.web("sealWithCode", vec![text(&code), text(&sealed_content)]) else { return Ok(Value::Null) };
        let Value::String(sealed) = sealed else { return failed("retry") };
        let mut data = Jv::obj();
        data.set("spaceId", space_id.clone().unwrap_or(Jv::Null));
        data.set("role", role.clone().unwrap_or(Jv::Null));
        data.set("founderId", me.clone().unwrap_or(Jv::Null));
        if for_founder {
            data.set("addresseeId", founder_id.clone().unwrap_or(Jv::Null));
        }
        data.set("expiresAt", expires.clone().unwrap_or(Jv::Null));
        // 1133i: single use is the on-site QR's rule — the request says so.
        data.set("singleUse", Jv::Bool(qr_only));
        data.set("code", js::s(&code));
        data.set("sealed", js::s(&sealed));
        data.set("joinIdentity", js::or(join_rule.as_ref(), js::s("displayName")));
        let out = invites::post_with(r, Some(Jv::Obj(data)), my_key.clone(), Some(Jv::Obj(signed.clone())))?;
        let Some(res) = out.as_str().and_then(|t| Jv::parse(t)) else { return Ok(Value::Null) };
        let status = match js::opt(Some(&res), "status") {
            Some(Jv::Num(n)) => n,
            _ => 0.0,
        };
        let ok = js::opt(Some(&res), "ok").is_some_and(|v| v.truthy());
        if status == 409.0 {
            continue;
        }
        if !ok && js::opt(Some(&res), "error").is_some_and(|e| e.is_str("qr_only")) && !qr_only {
            qr_only = true;
            continue;
        }
        if ok {
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(true));
            o.set("code", js::or(js::opt(Some(&res), "code").as_ref(), js::s(&code)));
            o.set("qrOnly", Jv::Bool(qr_only));
            return ret(Some(Jv::Obj(o)));
        }
        // 1173: only „no answer at all" is offline; any answer is the server's no.
        return failed(if status == 0.0 { "offline" } else { "denied" });
    }
    failed("retry")
}

/// `inviteSealedContent(spaceName, founderName, founderKey)`.
fn content(name: Option<Jv>, founder: Jv, key: Option<Jv>) -> String {
    let mut o = Jv::obj();
    if let Some(n) = name {
        o.set("spaceName", n);
    }
    o.set("founderName", founder);
    if let Some(k) = key.filter(Jv::truthy) {
        o.set("founderKey", k);
    }
    Jv::Obj(o).text()
}

fn refused(reason: &str) -> R<Value> {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("reason", js::s(reason));
    ret(Some(Jv::Obj(o)))
}

/// `lookupHouseInvite(code)`: the session token is asked of the web after the shape check (it waits for it, 2957dk).
fn lookup(r: &mut Run, code: Option<&Jv>) -> R<Value> {
    let raw = js::string_of(code);
    let clean: String = lossy(&pjs::trim(&raw)).to_uppercase();
    let units = u16s(&clean).len();
    // 1133i: the on-site token of a children's house comes here too (`QR` + 26).
    let qr = units == QR_LEN + 2 && clean.starts_with("QR");
    if !qr && !(4..=8).contains(&units) {
        return refused("malformed");
    }
    // 2945t: a proven caller; 2957dk: right after a start the web waits for this run's token — only for a code of the right shape.
    let Some(token) = r.web("sessionToken", vec![]) else { return Ok(Value::Null) };
    let token = token.as_str().map(String::from);
    let Ok(p) = crate::transport::api::prepare(&crate::transport::api::Call::new(super::route("invite-lookup"), "").path(&clean), r.at as i64) else { return refused("failed") };
    let req = p.finish(None, token.as_deref());
    let rp = match r.fetch(&req) {
        super::Got::Wait => return Ok(Value::Null),
        super::Got::Threw => return refused("failed"),
        super::Got::Ok(rp) => rp,
    };
    let json = rp.json().unwrap_or(Jv::Null);
    if rp.status != 200.0 {
        if rp.status == 404.0 {
            return refused("unknown");
        }
        // 3299: the house banned this person — the code is good, the way in is not.
        if rp.status == 403.0 {
            let Some(notice) = super::bans::notice_of(r, Some(&json)) else { return Ok(Value::Null) };
            if let Some(n) = notice {
                let mut o = Jv::obj();
                o.set("ok", Jv::Bool(false));
                o.set("reason", js::s("banned"));
                o.set("notice", n);
                return ret(Some(Jv::Obj(o)));
            }
        }
        return refused("failed");
    }
    let data = js::or(Some(&json), Jv::Obj(Jv::obj()));
    let named = |v: Option<Jv>| v.filter(|x| matches!(x, Jv::Str(s) if !s.is_empty()));
    let mut space_name = named(js::opt(Some(&data), "spaceName"));
    let mut founder_name = named(js::opt(Some(&data), "founderName"));
    // 366u: the names opened with the code; an old code carries them in clear.
    if let Some(Jv::Str(sealed)) = js::opt(Some(&data), "sealed").filter(Jv::truthy) {
        let Some(opened) = r.web("openWithCode", vec![text(&clean), text(&lossy(&sealed))]) else { return Ok(Value::Null) };
        if let Some(parsed) = opened.as_str().and_then(Jv::parse).filter(|p| !matches!(p, Jv::Null)) {
            if let Some(n) = named(js::opt(Some(&parsed), "spaceName")) {
                space_name = Some(n);
            }
            if let Some(n) = named(js::opt(Some(&parsed), "founderName")) {
                founder_name = Some(n);
            }
            // 2957ac: the inviter's key, only for the founder id the request goes to.
            let (id, key) = (js::opt(Some(&data), "founderId"), js::opt(Some(&parsed), "founderKey"));
            if matches!(&id, Some(Jv::Str(s)) if !s.is_empty()) && matches!(&key, Some(Jv::Obj(_))) && r.web("learnKey", vec![js::answer(id), js::answer(key)]).is_none() {
                return Ok(Value::Null);
            }
        }
    }
    let Some(space_id) = named(js::opt(Some(&data), "spaceId")) else { return refused("failed") };
    let mut invite = Jv::obj();
    invite.set("spaceId", space_id);
    if let Some(n) = space_name {
        invite.set("spaceName", n);
    }
    if let Some(n) = founder_name {
        invite.set("founderName", n);
    }
    if let Some(f) = named(js::opt(Some(&data), "founderId")) {
        invite.set("founderId", f);
    }
    if let Some(j) = js::opt(Some(&data), "joinIdentity") {
        invite.set("joinIdentity", j);
    }
    invite.set("needsGuardian", Jv::Bool(js::opt(Some(&data), "needsGuardian").is_some_and(|g| matches!(g, Jv::Bool(true)))));
    invite.set("inviteCode", js::s(&clean));
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(true));
    o.set("invite", Jv::Obj(invite));
    ret(Some(Jv::Obj(o)))
}
