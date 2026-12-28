// 6958: a request without a name is called by the AL-ID it brought — row, dialog, notice, guardian's card, after the yes (4.28, 4.9, 4.17); who set only a nickname sends it.
row("connection.nameless-request", "connection", &[], &["4.28", "4.9", "4.17"], &["order", "row", "dialog", "notice", "guardian", "nickname", "accept"], Some(24.0 * HOUR))
