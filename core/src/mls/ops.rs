//! The web app's MLS operations over stored bytes (3901a): what
//! `src/app/lib/mls/group-manager.ts` and `key-package.ts` do, one call per
//! operation, the state going in and the new state coming out — the core
//! stores nothing itself (as with the Olm pickles); the web keeps the bytes
//! where it kept ts-mls' (`group-store.ts`, the key package bag).
//!
//! Two stored forms, each of one [`MlsClient`] ([`MlsClient::export_state`]):
//!
//! * a **private key package** — a client with one key package (its own
//!   signature key, as ts-mls made one per package), the bag value beside
//!   the public package; the old ts-mls bag value opens too
//!   ([`private_open`]);
//! * a **group state** — the client that founded or joined the house's group
//!   with that package; a ts-mls group record opens too ([`group_open`]).
//!
//! Every call that takes a group state names its house: a state of another
//! house is refused, never used.

use super::{group_id_of, import_bag_value, import_group_state, is_legacy_state, key_package_identity, Group, MlsClient, Processed, Resync, Result, MAX_LEGACY_STATE};

/// The most key packages one call makes.
pub const MAX_BATCH: usize = 64;
/// The longest message, Welcome or GroupInfo taken (a house of many thousand
/// devices stays far below).
pub const MAX_MESSAGE: usize = 8 << 20;
/// The most devices one commit adds or removes.
pub const MAX_CHANGE: usize = 4096;

fn bounded(bytes: &[u8], what: &str) -> Result<()> {
    if bytes.len() > MAX_MESSAGE {
        return Err(format!("mls: {what} too long"));
    }
    Ok(())
}

/// A key package and its private half (the client state that joins with it).
pub struct KeyPackage {
    pub public: Vec<u8>,
    pub private: Vec<u8>,
}

/// `count` fresh key packages of `device_id`.
pub fn key_packages(device_id: &str, count: usize) -> Result<Vec<KeyPackage>> {
    if count > MAX_BATCH || device_id.is_empty() || device_id.len() > 256 {
        return Err("mls: key package batch".into());
    }
    (0..count)
        .map(|_| {
            let client = MlsClient::new(device_id)?;
            let public = client.key_package()?;
            Ok(KeyPackage { public, private: client.export_state()? })
        })
        .collect()
}

/// A private key package from the bag: a core state as it is, an old ts-mls
/// bag value (base64 JSON of the three private keys) opened beside its public
/// package. Returns the core state.
pub fn private_open(public: &[u8], bag_value: &str) -> Result<Vec<u8>> {
    bounded(public, "key package")?;
    let raw = crate::crypto::b64_decode(bag_value).map_err(|_| "mls: bag value is not base64")?;
    if raw.first() == Some(&b'{') {
        return import_bag_value(public, bag_value)?.export_state();
    }
    // A core state: it must hold the public package's private half.
    let client = MlsClient::import_state(&raw)?;
    if key_package_identity(public).as_deref() != Some(client.device_id()) || !super::legacy::holds_key_package(&client, public)? {
        return Err("mls: the bag value is not this key package's".into());
    }
    Ok(raw)
}

/// A group state as stored: a core state as it is, an old ts-mls record
/// opened once. Returns the core state (the web stores it in place of the
/// old one) and whether it was opened from ts-mls.
pub fn group_open(state: &[u8], space_id: &str) -> Result<(Vec<u8>, bool)> {
    if state.len() > MAX_LEGACY_STATE {
        return Err("mls: group state too long".into());
    }
    let (client, legacy) = if is_legacy_state(state) { (import_group_state(state)?, true) } else { (MlsClient::import_state(state)?, false) };
    load(&client, space_id)?;
    Ok((if legacy { client.export_state()? } else { state.to_vec() }, legacy))
}

fn open(state: &[u8], space_id: &str) -> Result<(MlsClient, Group)> {
    let (state, _) = group_open(state, space_id)?;
    let client = MlsClient::import_state(&state)?;
    let group = load(&client, space_id)?;
    Ok((client, group))
}

fn load(client: &MlsClient, space_id: &str) -> Result<Group> {
    client.load_group(space_id)?.ok_or_else(|| "mls: the state holds no group of this house".to_string())
}

/// What a group looks like now.
pub struct Info {
    pub epoch: u64,
    pub members: Vec<String>,
    pub exporter_secret: Vec<u8>,
    pub own_leaf: u32,
}

fn info_of(client: &MlsClient, g: &Group) -> Result<Info> {
    Ok(Info { epoch: g.epoch(), members: g.members(), exporter_secret: g.exporter_secret(client)?, own_leaf: g.own_leaf_index() })
}

pub fn info(state: &[u8], space_id: &str) -> Result<Info> {
    let (client, g) = open(state, space_id)?;
    info_of(&client, &g)
}

/// The new state after an operation, with what the group looks like.
pub struct After {
    pub state: Vec<u8>,
    pub info: Info,
}

fn after(client: &MlsClient, g: &Group) -> Result<After> {
    Ok(After { state: client.export_state()?, info: info_of(client, g)? })
}

/// Founds the house's group with this private key package's identity.
pub fn found(private: &[u8], space_id: &str) -> Result<After> {
    let client = MlsClient::import_state(private)?;
    if client.load_group(space_id)?.is_some() {
        return Err("mls: this state holds the group already".into());
    }
    let g = client.create_group(space_id)?;
    client.forget_key_packages()?;
    after(&client, &g)
}

/// Joins the house's group from a Welcome made for this private key package.
pub fn join(private: &[u8], welcome: &[u8], space_id: &str) -> Result<After> {
    bounded(welcome, "Welcome")?;
    let client = MlsClient::import_state(private)?;
    let g = client.join_from_welcome(welcome)?;
    if g.0.group_id().as_slice() != group_id_of(space_id) {
        return Err("mls: a Welcome of another house".into());
    }
    after(&client, &g)
}

/// Adds devices by their key packages in one commit (none: a key update).
pub struct Added {
    pub after: After,
    pub commit: Vec<u8>,
    pub welcome: Option<Vec<u8>>,
}

pub fn add(state: &[u8], space_id: &str, key_packages: &[Vec<u8>]) -> Result<Added> {
    if key_packages.len() > MAX_CHANGE {
        return Err("mls: too many devices in one commit".into());
    }
    for kp in key_packages {
        bounded(kp, "key package")?;
    }
    let (client, mut g) = open(state, space_id)?;
    if key_packages.is_empty() {
        let commit = g.self_update(&client)?;
        return Ok(Added { after: after(&client, &g)?, commit, welcome: None });
    }
    let kps: Vec<&[u8]> = key_packages.iter().map(Vec::as_slice).collect();
    let (commit, welcome) = g.add_members(&client, &kps)?;
    Ok(Added { after: after(&client, &g)?, commit, welcome: Some(welcome) })
}

pub struct Removed {
    pub after: After,
    pub commit: Vec<u8>,
    pub removed: usize,
}

/// Removes the devices of `device_ids` that are in the group; `None` when
/// none is.
pub fn remove(state: &[u8], space_id: &str, device_ids: &[String]) -> Result<Option<Removed>> {
    if device_ids.len() > MAX_CHANGE {
        return Err("mls: too many devices in one commit".into());
    }
    let (client, mut g) = open(state, space_id)?;
    let ids: Vec<&str> = device_ids.iter().map(String::as_str).collect();
    match g.remove_present(&client, &ids)? {
        None => Ok(None),
        Some((commit, removed)) => Ok(Some(Removed { after: after(&client, &g)?, commit, removed })),
    }
}

/// An application message.
pub fn encrypt(state: &[u8], space_id: &str, plaintext: &[u8]) -> Result<(After, Vec<u8>)> {
    bounded(plaintext, "message")?;
    let (client, mut g) = open(state, space_id)?;
    let m = g.encrypt(&client, plaintext)?;
    Ok((after(&client, &g)?, m))
}

/// Reads a message of the group. The state comes back except when the
/// message removed this device (then there is nothing left to keep).
pub fn process(state: &[u8], space_id: &str, message: &[u8]) -> Result<(Option<After>, Processed)> {
    bounded(message, "message")?;
    let (client, mut g) = open(state, space_id)?;
    let p = g.process(&client, message)?;
    if let Processed::Commit { still_member: false, .. } = p {
        return Ok((None, p));
    }
    Ok((Some(after(&client, &g)?), p))
}

/// The GroupInfo for a member that catches up (596b).
pub fn group_info(state: &[u8], space_id: &str) -> Result<(Vec<u8>, u64)> {
    let (client, g) = open(state, space_id)?;
    Ok((g.group_info(&client)?, g.epoch()))
}

pub enum Resynced {
    Joined { after: After, commit: Vec<u8> },
    SelfRemoved,
    NotAhead,
}

/// Catches up with a member's GroupInfo (596b/596d).
pub fn resync(state: &[u8], space_id: &str, group_info: &[u8]) -> Result<Resynced> {
    bounded(group_info, "GroupInfo")?;
    let (client, _) = open(state, space_id)?;
    Ok(match client.resync(space_id, group_info)? {
        Resync::Joined(g, commit) => Resynced::Joined { after: after(&client, &g)?, commit },
        Resync::SelfRemoved => Resynced::SelfRemoved,
        Resync::NotAhead => Resynced::NotAhead,
    })
}

/// Whether `commit` carries an UpdatePath, read with this state's keys (the
/// state is not changed: nothing comes back to store).
pub fn commit_has_path(state: &[u8], space_id: &str, commit: &[u8]) -> Result<bool> {
    bounded(commit, "commit")?;
    let (client, mut g) = open(state, space_id)?;
    g.commit_has_path(&client, commit)
}
