// 5975 C6 (card 10 10.62 „Option C", card 0 0.80): my own Nest holds a
// probe mail this device sends it as a contact — `held` signed, an ask
// answered `held`, the late signed receipt once this device took it;
// `undeliverable` from a probe that asks its Nest for a short hold
// (Nest 1.79, probe tag only, 5–120 s) instead of 7 days.
row("connection.nest-mail-held", "connection", &[], &["10.62", "0.80"], &["held", "ask", "taken", "undeliverable"], None)
