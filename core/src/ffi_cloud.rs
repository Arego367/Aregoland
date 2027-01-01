//! Files of the own Wolke for the native apps (7282c; card 10 10.37, card
//! 0.133): a fetched file lies sealed on the device and is opened from there
//! piece by piece. The core writes no opened byte anywhere; the caller hands
//! each piece on to the place the person chose. Which file, from where and
//! with what request is card 10's (`indexRules` `fetch`).
//!
//! The account secret is read here and does not leave the core; the profile's
//! lock is free again before the file is read.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::crypto::{CryptoError, P256Secret};
use crate::ffi::{AppCore, CoreFault};
use crate::formats::cloud_v3::{Head, Opener, Parsed};
use crate::formats::{cloud, cloud_v3, cross_owner};
use crate::viewmodel::Card;

/// The pieces of a file whose format is one block (`WCv1`, `WCv2`, `PWv1`).
const PIECE: usize = 64 * 1024;

fn store(e: impl std::fmt::Display) -> CoreFault {
    CoreFault::Store { detail: format!("cloud file: {e}") }
}

fn sealed(e: CryptoError) -> CoreFault {
    CoreFault::Format { detail: format!("cloud file: {e:?}") }
}

enum Body {
    /// `WCv3`: each piece is read and opened when it is asked for.
    Chunks { file: Mutex<File>, opener: Opener },
    /// The older formats open only as a whole; the plain bytes stay in memory.
    Whole(Zeroizing<Vec<u8>>),
}

/// A sealed file that opens with this device's keys, read piece by piece.
#[derive(uniffi::Object)]
pub struct CloudFileReader {
    body: Body,
}

#[uniffi::export]
impl CloudFileReader {
    /// How many pieces there are, at least one.
    pub fn pieces(&self) -> u64 {
        match &self.body {
            Body::Chunks { opener, .. } => opener.layout.chunks,
            Body::Whole(plain) => plain.len().div_ceil(PIECE).max(1) as u64,
        }
    }

    /// The opened bytes of piece `index`.
    pub fn piece(&self, index: u64) -> Result<Vec<u8>, CoreFault> {
        Ok(self.open(index)?.to_vec())
    }

    /// Opens every piece and keeps none: a file that passes opens to its end.
    pub fn check(&self) -> Result<(), CoreFault> {
        (0..self.pieces()).try_for_each(|i| self.open(i).map(|_| ()))
    }
}

impl CloudFileReader {
    fn open(&self, index: u64) -> Result<Zeroizing<Vec<u8>>, CoreFault> {
        if index >= self.pieces() {
            return Err(store("no such piece"));
        }
        match &self.body {
            Body::Chunks { file, opener } => {
                let range = opener.layout.sealed_range(index);
                let mut bytes = vec![0; (range.end - range.start) as usize];
                let mut file = file.lock().map_err(store)?;
                file.seek(SeekFrom::Start(range.start)).map_err(store)?;
                file.read_exact(&mut bytes).map_err(store)?;
                opener.open_chunk(index, &bytes).map_err(sealed)
            }
            Body::Whole(plain) => {
                let from = index as usize * PIECE;
                Ok(Zeroizing::new(plain[from..(from + PIECE).min(plain.len())].to_vec()))
            }
        }
    }
}

impl AppCore {
    /// The account secret in force and the one before it within its grace.
    fn account_secrets(&self) -> Result<(String, Option<String>), CoreFault> {
        let read = |t: String| serde_json::from_str::<Value>(&t).ok().and_then(|v| v.as_str().map(str::to_string));
        let account = Card::Account.number();
        let now = read(self.query(account, json!({ "secret": { "q": "current" } }).to_string())?);
        let before = read(self.act(account, json!({ "secret": { "op": "prev" } }).to_string())?);
        Ok((now.ok_or_else(|| store("no account secret"))?, before))
    }
}

#[uniffi::export]
impl AppCore {
    /// The reader of the sealed file of the own Wolke at `from`. A `WCv1` file
    /// opens only on the device that made it (card 10 10.37).
    pub fn cloud_file_reader(&self, from: String) -> Result<Arc<CloudFileReader>, CoreFault> {
        let (now, before) = self.account_secrets()?;
        let mut file = File::open(&from).map_err(store)?;
        let mut first = Vec::new();
        file.by_ref().take(4).read_to_end(&mut first).map_err(store)?;
        if cloud_v3::kind(&first) != "v3" {
            file.read_to_end(&mut first).map_err(store)?;
            let plain = cloud::open_file(&[], &now, before.as_deref(), &first).map_err(sealed)?;
            return Ok(Arc::new(CloudFileReader { body: Body::Whole(plain) }));
        }
        let mut head = first;
        while let Parsed::More(want) = Head::parse(&head).map_err(sealed)? {
            let missing = want.saturating_sub(head.len()) as u64;
            if file.by_ref().take(missing).read_to_end(&mut head).map_err(store)? == 0 {
                return Err(sealed(CryptoError::Input("cloud file too short")));
            }
        }
        let total = file.metadata().map_err(store)?.len();
        let opener = Opener::open(&[], &now, before.as_deref(), &head, total).map_err(sealed)?;
        Ok(Arc::new(CloudFileReader { body: Body::Chunks { file: Mutex::new(file), opener } }))
    }

    /// The same for a copy out of a house, sealed to this device (`PWv1`,
    /// 548l): `me` is its device id, `opening_key` the private JWK that opens.
    pub fn cloud_copy_reader(&self, from: String, me: String, opening_key: String) -> Result<Arc<CloudFileReader>, CoreFault> {
        let jwk: Value = serde_json::from_str(&opening_key).map_err(|_| store("the opening key is no JSON"))?;
        let key = jwk["d"].as_str().and_then(|d| P256Secret::from_jwk_d(d).ok()).ok_or_else(|| store("the opening key has no d"))?;
        let plain = cross_owner::open(&key, &me, &std::fs::read(&from).map_err(store)?).map_err(sealed)?;
        Ok(Arc::new(CloudFileReader { body: Body::Whole(plain) }))
    }
}
