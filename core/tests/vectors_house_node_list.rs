//! The house node, slice b, against the web app's vectors
//! (house-node-list.json, 4017c; writer
//! `scripts/native-shared/vectors/house-node-list.ts`, written before the web
//! ran them on the core). The web functions talk to the server, so every case
//! is a whole call: what it signed, what it sent, what the server answered and
//! what the call made of it. The replay asks the core's ops of each call — the
//! string it signs, the body it sends, the meaning of the answer, Code S and
//! the paired node — and every one must give the web's bytes. What stays web
//! (the fetch failing, a list that was not read, the key half's hash) is read
//! as the web wrote it.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-node-list.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Core(AppModel);

impl Core {
    /// One op of part `roles`; arguments as JSON texts (absent = `undefined`).
    fn op(&self, q: &str, args: &[(&str, Option<String>)]) -> Result<Value, CoreError> {
        let mut m = Map::new();
        m.insert("q".into(), json!(q));
        m.insert("clock".into(), json!("0"));
        m.insert("answers".into(), json!({}));
        for (k, v) in args {
            if let Some(v) = v {
                m.insert((*k).into(), json!(v));
            }
        }
        self.0.query(Card::House, json!({ "roles": m }))
    }

    /// The answer as the web's JSON text; a type error as `throws TypeError`.
    fn text(&self, q: &str, args: &[(&str, Option<String>)]) -> Value {
        match self.op(q, args) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{q}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{q}: {e:?}"),
        }
    }

    /// A string op's answer as the UTF-8 the web signs or sends: the core's
    /// own JSON reader, a lone surrogate as `TextEncoder` writes it (U+FFFD).
    fn value(&self, q: &str, args: &[(&str, Option<String>)]) -> Value {
        match self.text(q, args) {
            Value::String(t) => match Jv::parse(&t) {
                Some(Jv::Str(u)) => Value::String(String::from_utf16_lossy(&u)),
                Some(v) => v.to_value(),
                None => Value::String(t),
            },
            other => other,
        }
    }
}

fn arg(c: &Value, k: &str) -> Option<String> {
    c["args"][k].as_str().map(str::to_string)
}

fn parsed(c: &Value, k: &str) -> Value {
    arg(c, k).map(|t| serde_json::from_str(&t).unwrap()).unwrap_or(Value::Null)
}

fn t(v: &Value) -> Option<String> {
    Some(v.to_string())
}

/// `res.json().catch(() => ({}))` as the web read the answer (its own text,
/// so the members keep their order), with `res.ok`.
fn read(resp: &Value) -> (bool, String) {
    let status = resp["status"].as_u64().unwrap();
    let text = resp["body"].as_str().unwrap();
    let data = if serde_json::from_str::<Value>(text).is_ok() { text.to_string() } else { "{}".to_string() };
    ((200..300).contains(&status), data)
}

/// One case's checks; each failing line names what differed.
fn replay(core: &Core, c: &Value) -> Vec<String> {
    let name = c["name"].as_str().unwrap();
    let fun = c["fn"].as_str().unwrap();
    let now = c["now"].as_f64().unwrap();
    let ts = t(&json!(now));
    let signed = c["signed"].as_array().unwrap();
    let requests = c["requests"].as_array().unwrap();
    let resp = c["responses"].as_array().unwrap().first().cloned().unwrap_or(Value::Null);
    let ret = c["ret"].clone();
    let mut bad = Vec::new();
    let mut eq = |what: &str, got: Value, want: Value| {
        if got != want {
            bad.push(format!("{name}: {what}: got {got} want {want}"));
        }
    };
    let sig = |i: usize| signed.get(i).map(|s| s[1].to_string());
    let body = |i: usize| requests.get(i).map(|r| r["body"].clone()).unwrap_or(Value::Null);
    let network = resp == json!("throw");
    match fun {
        "claimSpaceNode" => {
            let input = parsed(c, "input");
            let s = core.value("nodeClaimString", &[("token", t(&input["token"])), ("spaceId", t(&input["space_id"])), ("claimedBy", t(&input["claimed_by"])), ("timestamp", ts.clone())]);
            eq("signed", s, signed[0][0].clone());
            eq("body", core.value("nodeClaimBody", &[("input", arg(c, "input")), ("signature", sig(0)), ("timestamp", ts)]), body(0));
            if !network {
                let (ok, data) = read(&resp);
                eq("answer", core.text("nodeClaimAnswer", &[("ok", t(&json!(ok))), ("data", Some(data.clone()))]), ret);
            }
        }
        "readSpaceNodes" | "listSpaceNodes" => {
            let s = core.value("nodeListString", &[("spaceId", arg(c, "spaceId")), ("callerId", arg(c, "callerId")), ("timestamp", ts)]);
            eq("signed", s, signed[0][0].clone());
            if !network {
                let status = resp["status"].as_u64().unwrap();
                let text = resp["body"].as_str().unwrap().to_string();
                if let (true, true) = ((200..300).contains(&status), serde_json::from_str::<Value>(&text).is_ok()) {
                    let data = text;
                    let got = core.text("nodeListAnswer", &[("data", Some(data.clone()))]);
                    let got = if fun == "listSpaceNodes" && got == json!("null") { json!("[]") } else { got };
                    eq("answer", got, ret);
                }
            }
        }
        "relabelSpaceNode" => {
            let clean = core.text("nodeLabelClean", &[("label", arg(c, "label"))]);
            if clean == json!("throws TypeError") {
                eq("throws", clean, ret);
                return bad;
            }
            let clean = clean.as_str().unwrap().to_string();
            if clean == "\"\"" {
                eq("empty name not sent", json!(requests.len()), json!(0));
                return bad;
            }
            let s = core.value("nodeRelabelString", &[("nodeId", arg(c, "nodeId")), ("label", Some(clean.clone())), ("renamedBy", arg(c, "renamedBy")), ("timestamp", ts.clone())]);
            eq("signed", s, signed[0][0].clone());
            eq("body", core.value("nodeRelabelBody", &[("nodeId", arg(c, "nodeId")), ("label", Some(clean)), ("renamedBy", arg(c, "renamedBy")), ("signature", sig(0)), ("timestamp", ts)]), body(0));
            if !network {
                let (ok, data) = read(&resp);
                eq("answer", core.text("nodeRelabelAnswer", &[("ok", t(&json!(ok))), ("data", Some(data.clone()))]), ret);
            }
        }
        "postSealedToNode" => {
            eq("body", core.value("nodeSealedBody", &[("spaceId", arg(c, "spaceId")), ("nodeId", arg(c, "nodeId")), ("enc", arg(c, "enc")), ("kind", arg(c, "kind"))]), body(0));
        }
        "revokeSpaceNode" => {
            let s = core.value("nodeRevokeString", &[("nodeId", arg(c, "nodeId")), ("revokedBy", arg(c, "revokedBy")), ("timestamp", ts.clone())]);
            eq("signed", s, signed[0][0].clone());
            eq("body", core.value("nodeRevokeBody", &[("revokedBy", arg(c, "revokedBy")), ("signature", sig(0)), ("timestamp", ts)]), body(0));
        }
        "postNodeGrant" => {
            let s = core.value("nodeGrantPostString", &[("grant", arg(c, "grant")), ("grantedBy", arg(c, "grantedBy")), ("timestamp", ts.clone())]);
            eq("signed", s, signed[0][0].clone());
            eq("body", core.value("nodeGrantPostBody", &[("grant", arg(c, "grant")), ("grantedBy", arg(c, "grantedBy")), ("signature", sig(0)), ("timestamp", ts)]), body(0));
            if !network {
                let (ok, data) = read(&resp);
                eq("answer", core.text("nodeGrantPostAnswer", &[("ok", t(&json!(ok))), ("data", Some(data.clone()))]), ret);
            }
        }
        "isNodeOnline" => eq("answer", core.text("isNodeOnline", &[("node", arg(c, "node"))]), ret),
        "redeemNodePairCode" => {
            let code = core.text("nodePairCode", &[("raw", arg(c, "raw"))]);
            if code == json!("throws TypeError") || code == json!("null") {
                let want = if code == json!("null") { json!(r#"{"kind":"invalid"}"#) } else { code.clone() };
                eq("code", want, ret);
                eq("nothing asked", json!(requests.len()), json!(0));
                return bad;
            }
            let code: Value = serde_json::from_str(code.as_str().unwrap()).unwrap();
            eq("asked for the first half", requests[0]["url"].clone(), json!(format!("/code/{}", code["first"].as_str().unwrap())));
            if c.get("opened").is_some() {
                let got = core.text("nodePairRedeemed", &[("second", t(&code["second"])), ("half", t(&c["half"])), ("opened", c["opened"].as_str().map(str::to_string))]);
                eq("answer", got, ret);
            }
        }
        "sendNodePairAnchor" => {
            let got = core.value("nodePairAnchor", &[("codeA", arg(c, "codeA")), ("spaceId", arg(c, "spaceId")), ("name", t(&c["displayName"]))]);
            eq("sealed anchor", got, c["sealedText"][0].clone());
        }
        "nodeHasKey" => eq("answer", core.text("nodeHasKey", &[("node", arg(c, "node")), ("publicKeyJwk", arg(c, "publicKeyJwk"))]), ret),
        "waitForPairedNode" => {
            let mut got = json!("null");
            // Each list as its own text, members in their order (the core's reader).
            let Some(Jv::Arr(lists)) = Jv::parse(&arg(c, "lists").unwrap()) else { panic!("{name}: lists") };
            for list in &lists {
                let found = core.text("pairedNodeIn", &[("list", Some(list.text())), ("publicKeyJwk", arg(c, "publicKeyJwk"))]);
                if found != json!("null") {
                    got = found;
                    break;
                }
            }
            eq("answer", got, ret);
        }
        f => panic!("{name}: unknown function {f}"),
    }
    bad
}

#[test]
fn house_node_list_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 95, "house-node-list.json: {} cases", cases.len());
    let core = Core(AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }));
    let wrong: Vec<String> = cases.iter().flat_map(|c| replay(&core, c)).collect();
    assert!(wrong.is_empty(), "{} differences:\n{}", wrong.len(), wrong.join("\n"));
}
