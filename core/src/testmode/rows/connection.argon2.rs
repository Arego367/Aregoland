// 5356b: our own Argon2id on the device — RFC vector, both sets timed (figures), a weak record refused; once a day.
row("connection.argon2", "connection", &[], &["0.134.1"], &["rfc", "default", "fallback", "refuse"], Some(24.0 * HOUR))
