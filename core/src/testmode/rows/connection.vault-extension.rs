// Every run adds and removes a device in the account's list — six hours apart is enough.
row("connection.vault-extension", "connection", &[], &["13.8", "13.9"], &["key", "link", "peers", "unlink", "removed"], Some(6.0 * HOUR))
