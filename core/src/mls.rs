//! MLS groups on openmls (N1, 3640h; Aras' Ja 3640t, Q418), with exactly the
//! settings the web app's ts-mls uses (`src/app/lib/mls/group-manager.ts`,
//! `key-package.ts`): suite 0x0001 (`MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`),
//! a basic credential whose identity is the device id as UTF-8, no
//! extensions, group id `aregoland-space:<spaceId>` as UTF-8, the ratchet tree
//! inside every Welcome and GroupInfo. Messages are RFC 9420 `MLSMessage`
//! bytes (TLS encoding) — the same bytes the web app encodes and decodes.
//!
//! Proven against ts-mls by `native/shared/generated/vectors/mls.json` (the web
//! side's output, `tests/vectors_mls.rs`) and `mls-core.json` (the core's,
//! opened by `pnpm build`).
//!
//! State: one [`MlsClient`] per device holds the signature key and openmls'
//! storage (key packages, groups). [`MlsClient::export_state`] gives it as
//! bytes and [`MlsClient::import_state`] takes it back; the caller seals those
//! bytes at rest (the core stores nothing itself, as with the Olm pickles).
//!
//! Wire format: outgoing handshake and application messages as private
//! messages; incoming both private and public ones (ts-mls sends commits as
//! public messages, an external join always is one).

use openmls::prelude::tls_codec::{Deserialize, Serialize};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use std::collections::BTreeMap;

pub type Result<T> = std::result::Result<T, String>;

/// The web app's suite (`DEFAULT_MLS_CIPHERSUITE_NAME`).
pub const CIPHERSUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;

const STATE_VERSION: u8 = 1;
const STATE_CHECK_LEN: usize = 32;

fn err(e: impl std::fmt::Debug) -> String {
    format!("{e:?}")
}

/// The group id of a house (`groupIdBytes` in group-manager.ts).
pub fn group_id_of(space_id: &str) -> Vec<u8> {
    format!("aregoland-space:{space_id}").into_bytes()
}

fn identity_of(credential: &Credential) -> Option<String> {
    BasicCredential::try_from(credential.clone()).ok().and_then(|b| String::from_utf8(b.identity().to_vec()).ok())
}

fn message_in(bytes: &[u8]) -> Result<MlsMessageIn> {
    MlsMessageIn::tls_deserialize_exact(bytes).map_err(err)
}

fn bytes_out(m: &MlsMessageOut) -> Result<Vec<u8>> {
    m.tls_serialize_detached().map_err(err)
}

fn create_config() -> MlsGroupCreateConfig {
    MlsGroupCreateConfig::builder()
        .ciphersuite(CIPHERSUITE)
        .use_ratchet_tree_extension(true)
        .wire_format_policy(MIXED_CIPHERTEXT_WIRE_FORMAT_POLICY)
        .build()
}

fn join_config() -> MlsGroupJoinConfig {
    MlsGroupJoinConfig::builder()
        .use_ratchet_tree_extension(true)
        .wire_format_policy(MIXED_CIPHERTEXT_WIRE_FORMAT_POLICY)
        .build()
}

/// One device's MLS side: its identity, signature key and storage.
pub struct MlsClient {
    provider: OpenMlsRustCrypto,
    signer: SignatureKeyPair,
    device_id: String,
}

/// What [`Group::process`] found in a message.
#[derive(Debug, PartialEq, Eq)]
pub enum Processed {
    /// An application message and the device id that sent it.
    Application { sender: String, plaintext: Vec<u8> },
    /// A commit, merged; the group is at `epoch` now. `still_member` is false
    /// when the commit removed this device.
    Commit { epoch: u64, still_member: bool },
    /// A proposal, kept for the next commit.
    Proposal,
}

pub struct Group(MlsGroup);

impl MlsClient {
    pub fn new(device_id: &str) -> Result<Self> {
        let provider = OpenMlsRustCrypto::default();
        let signer = SignatureKeyPair::new(CIPHERSUITE.signature_algorithm()).map_err(err)?;
        signer.store(provider.storage()).map_err(err)?;
        Ok(MlsClient { provider, signer, device_id: device_id.to_string() })
    }

    pub fn device_id(&self) -> &str {
        &self.device_id
    }

    fn credential(&self) -> CredentialWithKey {
        CredentialWithKey {
            credential: BasicCredential::new(self.device_id.as_bytes().to_vec()).into(),
            signature_key: self.signer.public().into(),
        }
    }

    /// A fresh key package as `MLSMessage` bytes (wire format key_package) —
    /// what the web app sends in the `id` frame's `mlsKeyPackages`. Its private
    /// half stays in this client's storage until a Welcome uses it.
    pub fn key_package(&self) -> Result<Vec<u8>> {
        let bundle = KeyPackage::builder().build(CIPHERSUITE, &self.provider, &self.signer, self.credential()).map_err(err)?;
        bytes_out(&MlsMessageOut::from(bundle.key_package().clone()))
    }

    /// Founds the group of a house with this device as its only member.
    pub fn create_group(&self, space_id: &str) -> Result<Group> {
        MlsGroup::new_with_group_id(&self.provider, &self.signer, &create_config(), GroupId::from_slice(&group_id_of(space_id)), self.credential())
            .map(Group)
            .map_err(err)
    }

    /// Joins from a Welcome (`MLSMessage` bytes) made for one of this
    /// client's key packages; the ratchet tree comes from the Welcome.
    pub fn join_from_welcome(&self, welcome: &[u8]) -> Result<Group> {
        let MlsMessageBodyIn::Welcome(w) = message_in(welcome)?.extract() else {
            return Err("mls: not a Welcome".into());
        };
        let staged = StagedWelcome::new_from_welcome(&self.provider, &join_config(), w, None).map_err(err)?;
        staged.into_group(&self.provider).map(Group).map_err(err)
    }

    /// Joins by external commit from a GroupInfo with its ratchet tree (the
    /// web's resync path, `joinGroupExternal`). Returns the group and the
    /// commit for the members (a public message).
    pub fn join_external(&self, group_info: &[u8]) -> Result<(Group, Vec<u8>)> {
        let MlsMessageBodyIn::GroupInfo(gi) = message_in(group_info)?.extract() else {
            return Err("mls: not a GroupInfo".into());
        };
        let (group, bundle) = MlsGroup::external_commit_builder()
            .with_config(join_config())
            .build_group(&self.provider, gi, self.credential())
            .map_err(err)?
            .load_psks(self.provider.storage())
            .map_err(err)?
            .build(self.provider.rand(), self.provider.crypto(), &self.signer, |_| true)
            .map_err(err)?
            .finalize(&self.provider)
            .map_err(err)?;
        let (commit, _, _) = bundle.into_contents();
        Ok((Group(group), bytes_out(&commit)?))
    }

    /// Loads a group this client holds, by its house.
    pub fn load_group(&self, space_id: &str) -> Result<Option<Group>> {
        MlsGroup::load(self.provider.storage(), &GroupId::from_slice(&group_id_of(space_id))).map(|g| g.map(Group)).map_err(err)
    }

    /// The whole client as bytes: version, device id, signature public key,
    /// every storage entry (sorted, so the same state gives the same bytes),
    /// and a SHA-256 over all of it. The check is no seal — sealing the bytes
    /// at rest is the caller's (with the platform key) — it catches a damaged
    /// file: openmls' memory storage unwraps every value it reads, so one bad
    /// byte would abort the app later (measured by `tests/attack_mls_fuzz.rs`).
    pub fn export_state(&self) -> Result<Vec<u8>> {
        let values = self.provider.storage().values.read().map_err(err)?;
        let sorted: BTreeMap<&Vec<u8>, &Vec<u8>> = values.iter().collect();
        let mut out = vec![STATE_VERSION];
        let put = |b: &[u8], out: &mut Vec<u8>| {
            out.extend_from_slice(&(b.len() as u32).to_be_bytes());
            out.extend_from_slice(b);
        };
        put(self.device_id.as_bytes(), &mut out);
        put(self.signer.public(), &mut out);
        out.extend_from_slice(&(sorted.len() as u32).to_be_bytes());
        for (k, v) in sorted {
            put(k, &mut out);
            put(v, &mut out);
        }
        let check = sha256(&self.provider, &out)?;
        out.extend_from_slice(&check);
        Ok(out)
    }

    /// The other way; refuses a state whose check does not match, that it
    /// cannot read whole, or that holds a value openmls could not read.
    pub fn import_state(state: &[u8]) -> Result<Self> {
        let provider = OpenMlsRustCrypto::default();
        let body_len = state.len().checked_sub(STATE_CHECK_LEN).ok_or("mls state: truncated")?;
        let (body, check) = state.split_at(body_len);
        if sha256(&provider, body)? != check {
            return Err("mls state: damaged (check does not match)".into());
        }
        let state = body;
        let mut r = Reader { bytes: state, pos: 0 };
        if r.take(1)? != [STATE_VERSION] {
            return Err("mls state: unknown version".into());
        }
        let device_id = String::from_utf8(r.field()?).map_err(err)?;
        let public = r.field()?;
        let count = r.u32()? as usize;
        {
            let mut values = provider.storage().values.write().map_err(err)?;
            for _ in 0..count {
                let k = r.field()?;
                let v = r.field()?;
                // openmls' memory storage keeps every value as JSON and
                // unwraps it on read.
                serde_json::from_slice::<serde_json::Value>(&v).map_err(|_| "mls state: a value is not JSON")?;
                values.insert(k, v);
            }
        }
        if r.pos != state.len() {
            return Err("mls state: bytes after the end".into());
        }
        let signer = SignatureKeyPair::read(provider.storage(), &public, CIPHERSUITE.signature_algorithm())
            .ok_or("mls state: the signature key is not in it")?;
        Ok(MlsClient { provider, signer, device_id })
    }
}

fn sha256(provider: &OpenMlsRustCrypto, bytes: &[u8]) -> Result<Vec<u8>> {
    provider.crypto().hash(HashType::Sha2_256, bytes).map_err(err)
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8]> {
        let end = self.pos.checked_add(n).filter(|&e| e <= self.bytes.len()).ok_or("mls state: truncated")?;
        let s = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(s)
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_be_bytes(self.take(4)?.try_into().expect("four bytes")))
    }
    fn field(&mut self) -> Result<Vec<u8>> {
        let n = self.u32()? as usize;
        Ok(self.take(n)?.to_vec())
    }
}

impl Group {
    pub fn epoch(&self) -> u64 {
        self.0.epoch().as_u64()
    }

    pub fn is_active(&self) -> bool {
        self.0.is_active()
    }

    /// The device ids in the group, in leaf order.
    pub fn members(&self) -> Vec<String> {
        self.0.members().filter_map(|m| identity_of(&m.credential)).collect()
    }

    /// Adds devices by their key packages (`MLSMessage` bytes) in one commit;
    /// returns `(commit, welcome)` — the commit for the members there were, the
    /// Welcome for the new ones. Every key package is checked first.
    pub fn add_members(&mut self, client: &MlsClient, key_packages: &[&[u8]]) -> Result<(Vec<u8>, Vec<u8>)> {
        let mut kps = Vec::new();
        for kp in key_packages {
            let MlsMessageBodyIn::KeyPackage(k) = message_in(kp)?.extract() else {
                return Err("mls: not a key package".into());
            };
            kps.push(k.validate(client.provider.crypto(), ProtocolVersion::Mls10).map_err(err)?);
        }
        let (commit, welcome, _) = self.0.add_members(&client.provider, &client.signer, &kps).map_err(err)?;
        self.0.merge_pending_commit(&client.provider).map_err(err)?;
        Ok((bytes_out(&commit)?, bytes_out(&welcome)?))
    }

    /// Removes devices by their ids in one commit; returns the commit.
    pub fn remove_members(&mut self, client: &MlsClient, device_ids: &[&str]) -> Result<Vec<u8>> {
        let leaves: Vec<LeafNodeIndex> = self
            .0
            .members()
            .filter(|m| identity_of(&m.credential).is_some_and(|id| device_ids.contains(&id.as_str())))
            .map(|m| m.index)
            .collect();
        if leaves.len() != device_ids.len() {
            return Err("mls: a device to remove is not in the group".into());
        }
        let (commit, _, _) = self.0.remove_members(&client.provider, &client.signer, &leaves).map_err(err)?;
        self.0.merge_pending_commit(&client.provider).map_err(err)?;
        bytes_out(&commit)
    }

    /// A commit that only turns the key schedule (no member change).
    pub fn self_update(&mut self, client: &MlsClient) -> Result<Vec<u8>> {
        let bundle = self.0.self_update(&client.provider, &client.signer, LeafNodeParameters::default()).map_err(err)?;
        self.0.merge_pending_commit(&client.provider).map_err(err)?;
        bytes_out(bundle.commit())
    }

    /// An application message (a private message).
    pub fn encrypt(&mut self, client: &MlsClient, plaintext: &[u8]) -> Result<Vec<u8>> {
        bytes_out(&self.0.create_message(&client.provider, &client.signer, plaintext).map_err(err)?)
    }

    /// Reads a message of the group: an application message, a commit (merged
    /// at once) or a proposal.
    pub fn process(&mut self, client: &MlsClient, message: &[u8]) -> Result<Processed> {
        let pm = message_in(message)?.try_into_protocol_message().map_err(err)?;
        let processed = self.0.process_message(&client.provider, pm).map_err(err)?;
        let sender = identity_of(processed.credential());
        match processed.into_content() {
            ProcessedMessageContent::ApplicationMessage(a) => {
                Ok(Processed::Application { sender: sender.ok_or("mls: sender without a basic credential")?, plaintext: a.into_bytes() })
            }
            ProcessedMessageContent::StagedCommitMessage(c) => {
                self.0.merge_staged_commit(&client.provider, *c).map_err(err)?;
                Ok(Processed::Commit { epoch: self.epoch(), still_member: self.0.is_active() })
            }
            ProcessedMessageContent::ProposalMessage(p) => {
                self.0.store_pending_proposal(client.provider.storage(), *p).map_err(err)?;
                Ok(Processed::Proposal)
            }
            ProcessedMessageContent::ExternalJoinProposalMessage(_) => Ok(Processed::Proposal),
        }
    }

    /// The GroupInfo with external key and ratchet tree, for a device that
    /// joins by external commit (`exportGroupInfo` in group-manager.ts).
    pub fn group_info(&self, client: &MlsClient) -> Result<Vec<u8>> {
        bytes_out(&self.0.export_group_info(client.provider.crypto(), &client.signer, true).map_err(err)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn found_add_talk_remove() {
        let a = MlsClient::new("AL-A").unwrap();
        let b = MlsClient::new("AL-B").unwrap();
        let c = MlsClient::new("AL-C").unwrap();
        let mut ga = a.create_group("haus").unwrap();
        let (_, welcome) = ga.add_members(&a, &[&b.key_package().unwrap(), &c.key_package().unwrap()]).unwrap();
        let mut gb = b.join_from_welcome(&welcome).unwrap();
        let mut gc = c.join_from_welcome(&welcome).unwrap();
        assert_eq!(gb.members(), ["AL-A", "AL-B", "AL-C"]);
        let m = ga.encrypt(&a, b"hallo").unwrap();
        assert_eq!(gb.process(&b, &m).unwrap(), Processed::Application { sender: "AL-A".into(), plaintext: b"hallo".to_vec() });
        assert_eq!(gc.process(&c, &m).unwrap(), Processed::Application { sender: "AL-A".into(), plaintext: b"hallo".to_vec() });
        let commit = ga.remove_members(&a, &["AL-C"]).unwrap();
        assert_eq!(gb.process(&b, &commit).unwrap(), Processed::Commit { epoch: 2, still_member: true });
        assert_eq!(gc.process(&c, &commit).unwrap(), Processed::Commit { epoch: 2, still_member: false });
        let after = gb.encrypt(&b, b"ohne c").unwrap();
        assert!(matches!(ga.process(&a, &after).unwrap(), Processed::Application { .. }));
        assert!(gc.process(&c, &after).is_err(), "the removed device reads nothing new");
    }

    #[test]
    fn state_round_trip() {
        let a = MlsClient::new("AL-A").unwrap();
        let b = MlsClient::new("AL-B").unwrap();
        let kp = b.key_package().unwrap();
        let b = MlsClient::import_state(&b.export_state().unwrap()).unwrap();
        assert_eq!(b.device_id(), "AL-B");
        let mut ga = a.create_group("haus").unwrap();
        let (_, welcome) = ga.add_members(&a, &[&kp]).unwrap();
        let gb = b.join_from_welcome(&welcome).unwrap();
        drop(gb);
        let b = MlsClient::import_state(&b.export_state().unwrap()).unwrap();
        let mut gb = b.load_group("haus").unwrap().expect("the group is in the state");
        let m = ga.encrypt(&a, b"nach dem laden").unwrap();
        assert!(matches!(gb.process(&b, &m).unwrap(), Processed::Application { .. }));
        let s = b.export_state().unwrap();
        assert_eq!(s, b.export_state().unwrap(), "the same state gives the same bytes");
        assert!(MlsClient::import_state(&s[..s.len() - 1]).is_err());
        assert!(MlsClient::import_state(&[[2u8].as_slice(), &s[1..]].concat()).is_err());
    }

    #[test]
    fn external_join() {
        let a = MlsClient::new("AL-A").unwrap();
        let b = MlsClient::new("AL-B").unwrap();
        let mut ga = a.create_group("haus").unwrap();
        let (mut gb, commit) = b.join_external(&ga.group_info(&a).unwrap()).unwrap();
        assert_eq!(ga.process(&a, &commit).unwrap(), Processed::Commit { epoch: 1, still_member: true });
        let m = gb.encrypt(&b, b"von aussen").unwrap();
        assert!(matches!(ga.process(&a, &m).unwrap(), Processed::Application { .. }));
        assert_eq!(group_id_of("x"), b"aregoland-space:x");
    }
}
