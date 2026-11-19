//! Attacks on the public page's e-mail link (4458k, 3347r): a field a house
//! fills in must never become a link that adds a recipient, a subject or body,
//! or another scheme — whatever marks it hides them behind.

use aregoland_core::page_report::query;

fn href(raw: &str) -> String {
    query("mailtoHref", &serde_json::json!({ "raw": raw }).to_string()).unwrap()
}

#[test]
fn no_second_recipient_no_header_no_scheme() {
    for raw in [
        "a@b.de?cc=boss@x.de", "a@b.de?bcc=x@y.de", "a@b.de?subject=Hi&body=klick", "a@b.de&to=x@y.de", "a@b.de%3Fcc=x@y.de",
        "a@b.de%0Abcc:x@y.de", "a@b.de,x@y.de", "a@b.de;x@y.de", "a@b.de x@y.de", "a@b.de\nx@y.de", "a@b.de\u{2029}x@y.de",
        "javascript:alert(1)//@b.de", "data:text/html@b.de", "https://evil.de/@b.de", "<script>@b.de", "\"><img@b.de", "a@b.de#frag",
        "mailto:a@b.de", "a@b@c.de", "a@b", "",
    ] {
        assert_eq!(href(raw), "null", "{raw:?} must stay text");
    }
}

#[test]
fn the_link_is_the_trimmed_address_itself() {
    assert_eq!(href("  info@haus.de\u{3000}"), "\"mailto:info@haus.de\"");
    assert_eq!(href("o'neill+haus@münchen.de"), "\"mailto:o'neill+haus@münchen.de\"");
}

#[test]
fn a_record_that_is_no_text_throws_as_the_web_did() {
    for raw in ["5", "true", "[\"a@b.de\"]", "{\"e\":\"a@b.de\"}"] {
        let e = query("mailtoHref", &format!("{{\"raw\":{raw}}}")).unwrap_err().to_string();
        assert!(e.contains("TypeError"), "{raw}: {e}");
    }
    assert_eq!(query("mailtoHref", "{}").unwrap(), "null");
    assert_eq!(query("mailtoHref", "{\"raw\":null}").unwrap(), "null");
}
