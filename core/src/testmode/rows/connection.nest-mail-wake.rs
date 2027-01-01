// 6291 (card 10 10.62, card 4 4.132): my own Nest wakes my devices when it
// keeps new mail — a probe mail this device sends it as a contact is kept,
// and a `message` wake-up reaches this page through the push path within
// 60 s and makes it ask its Nest (Nest 1.90; a device without push skips).
// `silent` (7434): mail that is no message wakes silently (Nest 1.107).
row("connection.nest-mail-wake", "connection", &[], &["10.62", "4.132"], &["kept", "woken", "silent"], None)
