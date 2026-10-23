//! The core's certificate pins are the Android shell's (3642l): one set of
//! pins for every platform, held equal to `network_security_config.xml`.

use aregoland_core::transport::{PINNED_HOSTS, SPKI_PINS};

#[test]
fn the_core_pins_are_the_android_shells() {
    let p = format!("{}/../desktop/tauri-plugin-aregolandnative/android/src/main/res/xml/network_security_config.xml", env!("CARGO_MANIFEST_DIR"));
    let xml = std::fs::read_to_string(p).unwrap();
    let pins: Vec<&str> = xml
        .split("<pin digest=\"SHA-256\">")
        .skip(1)
        .map(|rest| rest.split("</pin>").next().unwrap().trim())
        .collect();
    assert_eq!(pins, SPKI_PINS);
    for host in PINNED_HOSTS {
        assert!(xml.contains(&format!(">{host}</domain>")), "{host} pinned in the core but not in the Android file");
    }
}
