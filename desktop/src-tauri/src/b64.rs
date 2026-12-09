// Standard-Base64 (RFC 4648 §4, mit Padding) — Eigenbau (Aufgabe 991d).
//
// Ersetzt das `base64`-Crate. Wir brauchen genau eine Variante: das
// Standard-Alphabet `A–Z a–z 0–9 + /` mit `=`-Auffüllung — das ist, was
// `btoa`/`atob` im WebView erzeugen und lesen, und was die minisign-Dateien
// des OTA-Wegs transportieren.
//
// Bewusst genauso streng wie vorher (`general_purpose::STANDARD`):
//   * Die Länge muss ein Vielfaches von 4 sein (Auffüllung ist PFLICHT).
//   * Fremde Zeichen sind ein Fehler — auch Zeilenumbrüche mitten drin.
//   * Die ungenutzten Restbits der letzten Gruppe müssen 0 sein.
// Nachlässiges Dekodieren würde zwei verschiedene Texte auf dieselben Bytes
// abbilden; bei einer Signatur-Prüfung (ota_downloader) ist genau das der
// Unterschied zwischen „eindeutig" und „verformbar".

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Kein gültiger 6-Bit-Wert — markiert in der Rückwärts-Tabelle jedes Zeichen,
/// das nicht zum Alphabet gehört (auch `=`, das gesondert behandelt wird).
const INVALID: u8 = 0xFF;

/// Zeichen → 6-Bit-Wert. Zur Bauzeit aus dem Alphabet erzeugt, damit beide
/// Richtungen nicht auseinanderlaufen können.
const DECODE: [u8; 256] = {
    let mut table = [INVALID; 256];
    let mut i = 0;
    while i < 64 {
        table[ALPHABET[i] as usize] = i as u8;
        i += 1;
    }
    table
};

/// Bytes → Base64-Text (immer mit Auffüllung).
pub fn encode(input: impl AsRef<[u8]>) -> String {
    let input = input.as_ref();
    let mut out = Vec::with_capacity(input.len().div_ceil(3) * 4);

    let mut chunks = input.chunks_exact(3);
    for chunk in &mut chunks {
        let n = ((chunk[0] as u32) << 16) | ((chunk[1] as u32) << 8) | (chunk[2] as u32);
        out.push(ALPHABET[(n >> 18) as usize & 0x3F]);
        out.push(ALPHABET[(n >> 12) as usize & 0x3F]);
        out.push(ALPHABET[(n >> 6) as usize & 0x3F]);
        out.push(ALPHABET[n as usize & 0x3F]);
    }

    match chunks.remainder() {
        [a] => {
            let n = (*a as u32) << 16;
            out.push(ALPHABET[(n >> 18) as usize & 0x3F]);
            out.push(ALPHABET[(n >> 12) as usize & 0x3F]);
            out.push(b'=');
            out.push(b'=');
        }
        [a, b] => {
            let n = ((*a as u32) << 16) | ((*b as u32) << 8);
            out.push(ALPHABET[(n >> 18) as usize & 0x3F]);
            out.push(ALPHABET[(n >> 12) as usize & 0x3F]);
            out.push(ALPHABET[(n >> 6) as usize & 0x3F]);
            out.push(b'=');
        }
        _ => {}
    }

    // Das Alphabet ist reines ASCII — die Prüfung kann nicht fehlschlagen.
    String::from_utf8(out).expect("Base64-Alphabet ist ASCII")
}

/// Base64-Text → Bytes. Fehler kommen als lesbare Meldung zurück, passend zum
/// `Result<_, String>`-Stil der aufrufenden Befehle.
pub fn decode(input: impl AsRef<[u8]>) -> Result<Vec<u8>, String> {
    let input = input.as_ref();
    if input.len() % 4 != 0 {
        return Err(format!(
            "Länge {} ist kein Vielfaches von 4 (Auffüllung fehlt)",
            input.len()
        ));
    }
    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    if input.is_empty() {
        return Ok(out);
    }

    // Alle Gruppen außer der letzten: dort ist `=` nie erlaubt.
    let full_groups = input.len() / 4 - 1;
    for group in 0..full_groups {
        let at = group * 4;
        let n = (sixbit(input, at)? as u32) << 18
            | (sixbit(input, at + 1)? as u32) << 12
            | (sixbit(input, at + 2)? as u32) << 6
            | (sixbit(input, at + 3)? as u32);
        out.push((n >> 16) as u8);
        out.push((n >> 8) as u8);
        out.push(n as u8);
    }

    // Letzte Gruppe: hier darf aufgefüllt sein — `=` nur ganz hinten, höchstens
    // zweimal. Ein `=` an einer anderen Stelle fällt unten in sixbit() durch.
    let at = full_groups * 4;
    let last = &input[at..];
    let pad = match (last[2], last[3]) {
        (b'=', b'=') => 2,
        (_, b'=') => 1,
        _ => 0,
    };
    let mut n = 0u32;
    for k in 0..(4 - pad) {
        n = (n << 6) | sixbit(input, at + k)? as u32;
    }
    n <<= 6 * pad;
    match pad {
        0 => {
            out.push((n >> 16) as u8);
            out.push((n >> 8) as u8);
            out.push(n as u8);
        }
        1 => {
            if n as u8 != 0 {
                return Err("nicht eindeutig: Restbits im letzten Zeichen sind gesetzt".into());
            }
            out.push((n >> 16) as u8);
            out.push((n >> 8) as u8);
        }
        _ => {
            if n & 0xFFFF != 0 {
                return Err("nicht eindeutig: Restbits im letzten Zeichen sind gesetzt".into());
            }
            out.push((n >> 16) as u8);
        }
    }
    Ok(out)
}

fn sixbit(input: &[u8], at: usize) -> Result<u8, String> {
    let byte = input[at];
    let value = DECODE[byte as usize];
    if value == INVALID {
        return Err(format!("ungültiges Zeichen 0x{byte:02x} an Stelle {at}"));
    }
    Ok(value)
}
