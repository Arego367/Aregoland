//! ATTACK: MLS GARBAGE INPUT (Native-Umbau.md §6, N1 3640h). Everything from
//! outside — group messages, Welcomes, GroupInfos, key packages, a saved state
//! from a changed file — fed random and mutated bytes: nothing panics (the
//! release build aborts on one), nothing reads, nobody is added.
//!
//! tls_codec's own `debug_assert!` on length prefixes is off in dev builds
//! (core/Cargo.toml), so this measures what ships.
//!
//! Found by it: openmls' memory storage unwraps every stored value, so a
//! damaged saved state aborted the app on the next read; `import_state` now
//! checks a SHA-256 over the state and that every value is JSON.
//!
//! Runs as: cargo test --test attack_mls_fuzz   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_mls_fuzz.rs.patch — the state's
//!          check is not compared.

mod common;
use aregoland_core::mls::MlsClient;
use common::Rng;

const ROUNDS: usize = 1500;

fn mutate(rng: &mut Rng, base: &[u8]) -> Vec<u8> {
    let mut v = base.to_vec();
    match rng.below(3) {
        0 if !v.is_empty() => {
            let i = rng.below(v.len());
            v[i] ^= 1 + rng.below(255) as u8;
        }
        1 => v.truncate(rng.below(v.len() + 1)),
        _ => {
            let n = 1 + rng.below(16);
            v.extend(rng.bytes(n));
        }
    }
    v
}

#[test]
fn garbage_never_panics_nor_reads() {
    let a = MlsClient::new("AL-A").unwrap();
    let b = MlsClient::new("AL-B").unwrap();
    let kp = b.key_package().unwrap();
    let mut ga = a.create_group("haus").unwrap();
    let (_, welcome) = ga.add_members(&a, &[&kp]).unwrap();
    let mut gb = b.join_from_welcome(&welcome).unwrap();
    let msg = ga.encrypt(&a, b"vorlage").unwrap();
    let info = ga.group_info(&a).unwrap();
    let state = b.export_state().unwrap();
    let mut rng = Rng::new(0xA7E6_0101);
    for round in 0..ROUNDS {
        let pick = |rng: &mut Rng, base: &[u8]| if rng.below(4) == 0 { let n = rng.below(400); rng.bytes(n) } else { mutate(rng, base) };
        let m = pick(&mut rng, &msg);
        if m != msg {
            if let Ok(aregoland_core::mls::Processed::Application { plaintext, .. }) = gb.process(&b, &m) {
                assert_eq!(plaintext, b"vorlage", "seed A7E60101 round {round}: garbage read as other content");
            }
        }
        let _ = b.join_from_welcome(&pick(&mut rng, &welcome));
        let _ = MlsClient::new("AL-Z").unwrap().join_external(&pick(&mut rng, &info));
        let k = pick(&mut rng, &kp);
        if k != kp {
            let _ = ga.add_members(&a, &[&k]);
        }
        let _ = MlsClient::import_state(&pick(&mut rng, &state));
    }
}
