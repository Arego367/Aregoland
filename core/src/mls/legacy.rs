//! The web app's ts-mls records, opened by the core (3901a, card 0.132):
//! what a device stored while its groups ran on ts-mls 1.6 becomes an
//! openmls state here once, so a house on MLS keeps working through the
//! switch — the same group, the same epoch, the same keys, no message on the
//! line.
//!
//! Two stored forms (`src/app/lib/mls/group-store.ts`, `key-package.ts`):
//!
//! * a group record's `encodedState` — ts-mls' `encodeGroupState`: the group
//!   context, the key schedule (ten length-prefixed fields: empty, sender
//!   data secret, empty, exporter, external, confirmation key, membership key,
//!   resumption PSK, epoch authenticator, init secret), the secret tree (one
//!   entry per tree node, the leaves' handshake and application ratchets:
//!   secret, generation, unused generations), the ratchet tree (RFC 9420),
//!   the private path (own leaf index, node index → HPKE private key), the
//!   signature private key, the unapplied proposals, the confirmation tag,
//!   the past epochs' receiver data and the group's active state;
//! * a private key package from the bag — `{initPrivateKey, hpkePrivateKey,
//!   signaturePrivateKey}` beside its public key package.
//!
//! What is not carried: unapplied proposals (the app commits its proposals
//! inline; none waits in a stored state) and the past epochs' receiver data
//! (a message of an epoch before the switch that arrives after it is not
//! read — as after any restart of ts-mls beyond its four kept epochs).
//! A removed or suspended group is refused: there is nothing to carry.
//!
//! The openmls side is written through openmls' own storage calls, each value
//! in the JSON form openmls 0.7.4 stores (pinned exactly in Cargo.toml; a new
//! openmls is a new review of this file — `tests/vectors_mls_legacy.rs` turns
//! red when a form moved).

use openmls::prelude::tls_codec::Deserialize as TlsDeserialize;
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use openmls_traits::storage::{traits, Entity, Key, StorageProvider, CURRENT_VERSION};
use serde_json::{json, Value};

use super::{err, join_config, MlsClient, Result, CIPHERSUITE};

/// A stored value in the form openmls writes it, for openmls' storage calls.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(transparent)]
pub(super) struct J(pub Value);

impl Entity<CURRENT_VERSION> for J {}
impl traits::TreeSync<CURRENT_VERSION> for J {}
impl traits::InterimTranscriptHash<CURRENT_VERSION> for J {}
impl traits::ConfirmationTag<CURRENT_VERSION> for J {}
impl traits::GroupState<CURRENT_VERSION> for J {}
impl traits::GroupEpochSecrets<CURRENT_VERSION> for J {}
impl traits::LeafNodeIndex<CURRENT_VERSION> for J {}
impl traits::MessageSecrets<CURRENT_VERSION> for J {}
impl traits::ResumptionPskStore<CURRENT_VERSION> for J {}
impl traits::KeyPackage<CURRENT_VERSION> for J {}
impl traits::MlsGroupJoinConfig<CURRENT_VERSION> for J {}
impl traits::HpkeKeyPair<CURRENT_VERSION> for J {}

/// A key in the form openmls writes it (an epoch as its number).
#[derive(serde::Serialize)]
#[serde(transparent)]
struct K(u64);
impl Key<CURRENT_VERSION> for K {}
impl traits::EpochKey<CURRENT_VERSION> for K {}

/// The longest a stored ts-mls state is read (a house of many thousand
/// devices stays far below; more is no state of this app).
pub const MAX_LEGACY_STATE: usize = 16 << 20;

/// The biggest tree a stored state may carry (leaves).
const MAX_LEAVES: usize = 1 << 16;

/// Does `bytes` look like a ts-mls group state (and not a core state)? A
/// ts-mls state starts with the protocol version `mls10` (0x0001), a core
/// state with its version byte 1.
pub fn is_legacy_state(bytes: &[u8]) -> bool {
    bytes.len() > 4 && bytes[0] == 0 && bytes[1] == 1
}

struct Reader<'a> {
    b: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.pos.checked_add(n).filter(|&e| e <= self.b.len()).ok_or("ts-mls state: truncated")?;
        let s = &self.b[self.pos..end];
        self.pos = end;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_be_bytes(self.take(4)?.try_into().expect("four bytes")))
    }
    /// ts-mls' length prefix (RFC 9420 §2.1.2; 1, 2 or 4 bytes).
    fn len(&mut self) -> Result<usize> {
        let first = self.u8()?;
        let rest = (first & 0x3f) as usize;
        Ok(match first >> 6 {
            0 => rest,
            1 => (rest << 8) | self.u8()? as usize,
            2 => {
                let t = self.take(3)?;
                (rest << 24) | (t[0] as usize) << 16 | (t[1] as usize) << 8 | t[2] as usize
            }
            _ => return Err("ts-mls state: an 8-byte length".into()),
        })
    }
    fn bytes(&mut self) -> Result<Vec<u8>> {
        let n = self.len()?;
        Ok(self.take(n)?.to_vec())
    }
    /// A length-prefixed list, as its own reader.
    fn list(&mut self) -> Result<Reader<'a>> {
        let n = self.len()?;
        Ok(Reader { b: self.take(n)?, pos: 0 })
    }
    fn done(&self) -> bool {
        self.pos == self.b.len()
    }
    /// An RFC 9420 structure read with openmls' own TLS reader.
    fn tls<T: TlsDeserialize>(&mut self) -> Result<T> {
        let mut rest = &self.b[self.pos..];
        let before = rest.len();
        let v = T::tls_deserialize(&mut rest).map_err(err)?;
        self.pos += before - rest.len();
        Ok(v)
    }
}

/// One sender ratchet of ts-mls' secret tree.
struct Ratchet {
    secret: Vec<u8>,
    generation: u32,
    unused: Vec<(u32, Vec<u8>)>,
}

fn ratchet(r: &mut Reader) -> Result<Ratchet> {
    let secret = r.bytes()?;
    let generation = r.u32()?;
    let mut list = r.list()?;
    let mut unused = Vec::new();
    while !list.done() {
        let g = list.u32()?;
        unused.push((g, list.bytes()?));
    }
    Ok(Ratchet { secret, generation, unused })
}

/// ts-mls keeps an Ed25519 signature key as WebCrypto exports it — PKCS#8,
/// the 32-byte seed behind a fixed 16-byte head — or, on its noble fallback,
/// as the bare seed; openmls signs with the seed.
const ED25519_PKCS8_HEAD: [u8; 16] = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

fn ed25519_seed(key: &[u8]) -> Result<Vec<u8>> {
    match key.len() {
        32 => Ok(key.to_vec()),
        48 if key[..16] == ED25519_PKCS8_HEAD => Ok(key[16..].to_vec()),
        _ => Err("mls: a signature key in no known form".into()),
    }
}

/// The parts of a ts-mls state the openmls group is built from.
struct Legacy {
    context: GroupContext,
    context_bytes: Vec<u8>,
    sender_data_secret: Vec<u8>,
    exporter_secret: Vec<u8>,
    external_secret: Vec<u8>,
    confirmation_key: Vec<u8>,
    membership_key: Vec<u8>,
    resumption_psk: Vec<u8>,
    epoch_authenticator: Vec<u8>,
    init_secret: Vec<u8>,
    /// Per tree node (handshake, application); the leaves at even indices.
    secret_tree: Vec<(Ratchet, Ratchet)>,
    tree: RatchetTreeIn,
    leaf_index: u32,
    private_keys: Vec<(u32, Vec<u8>)>,
    signature_private_key: Vec<u8>,
    confirmation_tag: Vec<u8>,
}

fn read_legacy(state: &[u8]) -> Result<Legacy> {
    if state.len() > MAX_LEGACY_STATE {
        return Err("ts-mls state: too long".into());
    }
    let mut r = Reader { b: state, pos: 0 };
    let start = r.pos;
    let context: GroupContext = r.tls()?;
    let context_bytes = state[start..r.pos].to_vec();
    let mut ks = Vec::with_capacity(10);
    for _ in 0..10 {
        ks.push(r.bytes()?);
    }
    let mut st = r.list()?;
    let mut secret_tree = Vec::new();
    while !st.done() {
        let handshake = ratchet(&mut st)?;
        let application = ratchet(&mut st)?;
        secret_tree.push((handshake, application));
        if secret_tree.len() > 2 * MAX_LEAVES {
            return Err("ts-mls state: secret tree too big".into());
        }
    }
    let tree: RatchetTreeIn = r.tls()?;
    let leaf_index = r.u32()?;
    let mut pk = r.list()?;
    let mut private_keys = Vec::new();
    while !pk.done() {
        let node = pk.u32()?;
        private_keys.push((node, pk.bytes()?));
    }
    let signature_private_key = r.bytes()?;
    // Unapplied proposals: base64 of a reference → proposal, optional
    // sender. Read whole (so the fields after stand where they are) and left.
    let mut up = r.list()?;
    while !up.done() {
        let _reference = up.bytes()?;
        let _proposal: ProposalIn = up.tls()?;
        if up.u8()? == 1 {
            up.u32()?;
        }
    }
    let confirmation_tag = r.bytes()?;
    // The past epochs' receiver data — not carried (see the head).
    let _past = r.list()?;
    let active = String::from_utf8(r.bytes()?).map_err(err)?;
    if active != "active" {
        return Err(format!("ts-mls state: the group is {active}, not active"));
    }
    if !r.done() {
        return Err("ts-mls state: bytes after the end".into());
    }
    let [_, sender_data_secret, _, exporter_secret, external_secret, confirmation_key, membership_key, resumption_psk, epoch_authenticator, init_secret]: [Vec<u8>; 10] =
        ks.try_into().map_err(|_| "ts-mls state: key schedule")?;
    Ok(Legacy {
        context,
        context_bytes,
        sender_data_secret,
        exporter_secret,
        external_secret,
        confirmation_key,
        membership_key,
        resumption_psk,
        epoch_authenticator,
        init_secret,
        secret_tree,
        tree,
        leaf_index,
        private_keys,
        signature_private_key,
        confirmation_tag,
    })
}

fn vec(b: &[u8]) -> Value {
    json!({ "vec": b })
}

fn secret(b: &[u8]) -> Value {
    json!({ "secret": { "value": vec(b) } })
}

/// ExpandWithLabel (RFC 9420 §8) over SHA-256.
pub(super) fn expand_with_label(provider: &OpenMlsRustCrypto, secret: &[u8], label: &str, context: &[u8], length: usize) -> Result<Vec<u8>> {
    use openmls::prelude::tls_codec::Serialize;
    let full = format!("MLS 1.0 {label}");
    let mut info = (length as u16).to_be_bytes().to_vec();
    info.extend(VLBytes::new(full.into_bytes()).tls_serialize_detached().map_err(err)?);
    info.extend(VLBytes::new(context.to_vec()).tls_serialize_detached().map_err(err)?);
    Ok(provider.crypto().hkdf_expand(HashType::Sha2_256, secret, &info, length).map_err(err)?.as_slice().to_vec())
}

/// One ratchet in openmls' form: the own leaf's sends, the others' reads with
/// the key material of the generations not read yet (within openmls' window).
fn ratchet_json(provider: &OpenMlsRustCrypto, r: &Ratchet, own: bool, window: u32) -> Result<Value> {
    let head = json!({ "secret": { "value": vec(&r.secret) }, "generation": r.generation });
    if own {
        return Ok(json!({ "EncryptionRatchet": head }));
    }
    let mut past = Vec::new();
    for back in 1..=window.min(r.generation) {
        let g = r.generation - back;
        past.push(match r.unused.iter().find(|(u, _)| *u == g) {
            Some((_, s)) => {
                let key = expand_with_label(provider, s, "key", &g.to_be_bytes(), 16)?;
                let nonce = expand_with_label(provider, s, "nonce", &g.to_be_bytes(), 12)?;
                json!([{ "aead_mode": "Aes128Gcm", "value": vec(&key) }, nonce])
            }
            None => Value::Null,
        });
    }
    Ok(json!({ "DecryptionRatchet": { "past_secrets": past, "ratchet_head": head } }))
}

/// openmls' sender ratchet settings for the app's groups (= `join_config`).
pub(super) const OUT_OF_ORDER: u32 = 10;
pub(super) const MAX_FORWARD: u32 = 200;
/// Past epochs kept for late messages, as ts-mls' default.
pub(super) const PAST_EPOCHS: usize = 4;

/// Opens a ts-mls group state as an openmls client holding that group.
pub fn import_group_state(state: &[u8]) -> Result<MlsClient> {
    let l = read_legacy(state)?;
    if l.context.ciphersuite() != CIPHERSUITE {
        return Err("ts-mls state: another ciphersuite".into());
    }
    let provider = OpenMlsRustCrypto::default();
    let group_id = l.context.group_id().clone();
    let tree = l.tree.into_verified(CIPHERSUITE, provider.crypto(), &group_id).map_err(err)?;
    let nodes = match serde_json::to_value(&tree).map_err(err)? {
        Value::Array(a) => a,
        _ => return Err("ts-mls state: tree".into()),
    };
    // openmls keeps a full tree: leaves padded to a power of two.
    let given_leaves = nodes.len().div_ceil(2);
    if given_leaves == 0 || given_leaves > MAX_LEAVES {
        return Err("ts-mls state: tree size".into());
    }
    let leaves = given_leaves.next_power_of_two();
    let mut leaf_nodes = Vec::with_capacity(leaves);
    let mut parent_nodes = Vec::with_capacity(leaves - 1);
    for i in 0..(2 * leaves - 1) {
        let n = nodes.get(i).cloned().unwrap_or(Value::Null);
        if i % 2 == 0 {
            let leaf = match n {
                Value::Null => Value::Null,
                Value::Object(mut o) => o.remove("LeafNode").ok_or("ts-mls state: a parent where a leaf stands")?,
                _ => return Err("ts-mls state: node".into()),
            };
            leaf_nodes.push(json!({ "node": leaf }));
        } else {
            let parent = match n {
                Value::Null => Value::Null,
                Value::Object(mut o) => o.remove("ParentNode").ok_or("ts-mls state: a leaf where a parent stands")?,
                _ => return Err("ts-mls state: node".into()),
            };
            parent_nodes.push(json!({ "node": parent }));
        }
    }
    let own = l.leaf_index as usize;
    let own_leaf = leaf_nodes.get(own).and_then(|n| n["node"].as_object()).ok_or("ts-mls state: the own leaf is blank")?;
    let own_signature_key = own_leaf["payload"]["signature_key"]["value"]["vec"].clone();
    let public_of = |node: usize| -> Option<Value> {
        let n = if node.is_multiple_of(2) { &leaf_nodes.get(node / 2)?["node"] } else { &parent_nodes.get(node / 2)?["node"] };
        let key = if node.is_multiple_of(2) { &n["payload"]["encryption_key"] } else { &n["encryption_key"] };
        key.get("key").cloned()
    };
    let mut key_pairs = Vec::new();
    for (node, private) in &l.private_keys {
        let public = public_of(*node as usize).ok_or("ts-mls state: a private key of a blank node")?;
        key_pairs.push(json!({ "public_key": { "key": public }, "private_key": { "key": vec(private) } }));
    }
    // The secret tree: every leaf's two ratchets from ts-mls (which derives
    // them all at once), no unexpanded node left.
    if l.secret_tree.len() < 2 * given_leaves - 1 {
        return Err("ts-mls state: secret tree smaller than the tree".into());
    }
    let mut handshake = Vec::with_capacity(leaves);
    let mut application = Vec::with_capacity(leaves);
    for leaf in 0..leaves {
        match l.secret_tree.get(2 * leaf) {
            Some((h, a)) => {
                handshake.push(ratchet_json(&provider, h, leaf == own, OUT_OF_ORDER)?);
                application.push(ratchet_json(&provider, a, leaf == own, OUT_OF_ORDER)?);
            }
            None => return Err("ts-mls state: secret tree smaller than the tree".into()),
        }
    }
    let message_secrets = json!({
        "max_epochs": PAST_EPOCHS,
        "past_epoch_trees": [],
        "message_secrets": {
            "sender_data_secret": secret(&l.sender_data_secret),
            "membership_key": secret(&l.membership_key),
            "confirmation_key": secret(&l.confirmation_key),
            "serialized_context": l.context_bytes,
            "secret_tree": {
                "own_index": own,
                "leaf_nodes": vec![Value::Null; leaves],
                "parent_nodes": vec![Value::Null; leaves - 1],
                "handshake_sender_ratchets": handshake,
                "application_sender_ratchets": application,
                "size": 2 * leaves - 1,
            }
        }
    });
    let epoch_secrets = json!({
        "init_secret": secret(&l.init_secret),
        "exporter_secret": secret(&l.exporter_secret),
        "epoch_authenticator": secret(&l.epoch_authenticator),
        "external_secret": secret(&l.external_secret),
        "resumption_psk": secret(&l.resumption_psk),
    });
    // interim = Hash(confirmed_transcript_hash || ConfirmationTag), RFC 9420 §8.2.
    let mut interim_in = l.context.confirmed_transcript_hash().to_vec();
    {
        use openmls::prelude::tls_codec::Serialize;
        interim_in.extend(VLBytes::new(l.confirmation_tag.clone()).tls_serialize_detached().map_err(err)?);
    }
    let interim = provider.crypto().hash(HashType::Sha2_256, &interim_in).map_err(err)?;
    let tree_json = json!({
        "tree": { "leaf_nodes": leaf_nodes, "parent_nodes": parent_nodes, "default_leaf": { "node": null }, "default_parent": { "node": null } },
        "tree_hash": l.context.tree_hash(),
    });

    let s = provider.storage();
    s.write_tree(&group_id, &J(tree_json)).map_err(err)?;
    s.write_context(&group_id, &l.context).map_err(err)?;
    s.write_interim_transcript_hash(&group_id, &J(json!(interim))).map_err(err)?;
    s.write_confirmation_tag(&group_id, &J(json!({ "mac_value": vec(&l.confirmation_tag) }))).map_err(err)?;
    s.write_group_state(&group_id, &J(json!("Operational"))).map_err(err)?;
    s.write_message_secrets(&group_id, &J(message_secrets)).map_err(err)?;
    s.write_resumption_psk_store(&group_id, &J(json!({ "max_number_of_secrets": 0, "resumption_psk": [], "cursor": 0 }))).map_err(err)?;
    s.write_own_leaf_index(&group_id, &J(json!(own))).map_err(err)?;
    s.write_group_epoch_secrets(&group_id, &J(epoch_secrets)).map_err(err)?;
    s.write_mls_join_config(&group_id, &J(serde_json::to_value(join_config()).map_err(err)?)).map_err(err)?;
    let key_pairs: Vec<J> = key_pairs.into_iter().map(J).collect();
    s.write_encryption_epoch_key_pairs(&group_id, &K(l.context.epoch().as_u64()), l.leaf_index, &key_pairs).map_err(err)?;

    let public: Vec<u8> = serde_json::from_value(own_signature_key).map_err(err)?;
    let signer = SignatureKeyPair::from_raw(CIPHERSUITE.signature_algorithm(), ed25519_seed(&l.signature_private_key)?, public);
    signer.store(s).map_err(err)?;
    let group = MlsGroup::load(s, &group_id).map_err(err)?.ok_or("ts-mls state: the group does not load")?;
    let identity = group
        .own_leaf()
        .and_then(|leaf| BasicCredential::try_from(leaf.credential().clone()).ok())
        .and_then(|b| String::from_utf8(b.identity().to_vec()).ok())
        .ok_or("ts-mls state: the own leaf has no device id")?;
    Ok(MlsClient { provider, signer, device_id: identity })
}

/// A ts-mls private key package (`key-package.ts`'s bag value: the three
/// private keys) beside its public key package (`MLSMessage` bytes), as an
/// openmls client that can join with it.
pub fn import_private_key_package(key_package: &[u8], init_private: &[u8], hpke_private: &[u8], signature_private: &[u8]) -> Result<MlsClient> {
    let provider = OpenMlsRustCrypto::default();
    let MlsMessageBodyIn::KeyPackage(kp) = MlsMessageIn::tls_deserialize_exact(key_package).map_err(err)?.extract() else {
        return Err("mls: not a key package".into());
    };
    let kp = kp.validate(provider.crypto(), ProtocolVersion::Mls10).map_err(err)?;
    if kp.ciphersuite() != CIPHERSUITE {
        return Err("mls: a key package of another ciphersuite".into());
    }
    let device_id = BasicCredential::try_from(kp.leaf_node().credential().clone())
        .ok()
        .and_then(|b| String::from_utf8(b.identity().to_vec()).ok())
        .ok_or("mls: a key package without a device id")?;
    let public = kp.leaf_node().signature_key().as_slice().to_vec();
    let seed = ed25519_seed(signature_private)?;
    let signer = SignatureKeyPair::from_raw(CIPHERSUITE.signature_algorithm(), seed.clone(), public);
    // The private halves must be the key package's own: a signature over a
    // fixed text must verify with the key the package names, and the two
    // HPKE keys must give the package's public keys.
    let probe = provider.crypto().sign(CIPHERSUITE.signature_algorithm(), b"aregoland-mls-import", &seed).map_err(err)?;
    provider
        .crypto()
        .verify_signature(CIPHERSUITE.signature_algorithm(), b"aregoland-mls-import", signer.public(), &probe)
        .map_err(|_| "mls: the signature key is not the key package's")?;
    let kp_json = serde_json::to_value(&kp).map_err(err)?;
    let leaf_key: Vec<u8> = serde_json::from_value(kp_json["payload"]["leaf_node"]["payload"]["encryption_key"]["key"]["vec"].clone()).map_err(err)?;
    for (private, public) in [(init_private, kp.hpke_init_key().as_slice()), (hpke_private, leaf_key.as_slice())] {
        let sealed = provider.crypto().hpke_seal(CIPHERSUITE.hpke_config(), public, b"aregoland-mls-import", b"", b"probe").map_err(err)?;
        if provider.crypto().hpke_open(CIPHERSUITE.hpke_config(), &sealed, private, b"aregoland-mls-import", b"").ok().as_deref() != Some(b"probe".as_slice()) {
            return Err("mls: a private key is not the key package's".into());
        }
    }
    let bundle = json!({
        "key_package": kp_json,
        "private_init_key": vec(init_private),
        "private_encryption_key": { "key": vec(hpke_private) },
    });
    let hash_ref = kp.hash_ref(provider.crypto()).map_err(err)?;
    provider.storage().write_key_package(&hash_ref, &J(bundle)).map_err(err)?;
    signer.store(provider.storage()).map_err(err)?;
    Ok(MlsClient { provider, signer, device_id })
}

/// The longest bag value read (three keys in base64 JSON, base64 again).
const MAX_BAG_VALUE: usize = 1024;

/// A bag value of `key-package.ts` as it stands in local storage: base64 of
/// the JSON `{initPrivateKey, hpkePrivateKey, signaturePrivateKey}`, each
/// base64 — opened with [`import_private_key_package`].
pub fn import_bag_value(key_package: &[u8], bag_value: &str) -> Result<MlsClient> {
    if bag_value.len() > MAX_BAG_VALUE {
        return Err("mls: bag value too long".into());
    }
    let json = crate::crypto::b64_decode(bag_value).map_err(err)?;
    let v: Value = serde_json::from_slice(&json).map_err(|_| "mls: bag value is not JSON")?;
    let field = |name: &str| -> Result<Vec<u8>> {
        crate::crypto::b64_decode(v[name].as_str().ok_or("mls: bag value without a key")?).map_err(err)
    };
    import_private_key_package(key_package, &field("initPrivateKey")?, &field("hpkePrivateKey")?, &field("signaturePrivateKey")?)
}

/// Does this client hold the private half of `key_package` (`MLSMessage`
/// bytes)?
pub(super) fn holds_key_package(client: &MlsClient, key_package: &[u8]) -> Result<bool> {
    let MlsMessageBodyIn::KeyPackage(kp) = MlsMessageIn::tls_deserialize_exact(key_package).map_err(err)?.extract() else {
        return Ok(false);
    };
    let kp = kp.validate(client.provider.crypto(), ProtocolVersion::Mls10).map_err(err)?;
    let hash_ref = kp.hash_ref(client.provider.crypto()).map_err(err)?;
    let found: Option<J> = client.provider.storage().key_package(&hash_ref).map_err(err)?;
    Ok(found.is_some())
}
