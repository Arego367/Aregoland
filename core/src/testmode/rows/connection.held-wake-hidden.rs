// 6469: a chat wake the last chat notice does not cover, and a catch-up flushed at hiding, never wait out a pause (2.4.10, 4.92).
row("connection.held-wake-hidden", "connection", &[], &["2.4.10", "4.92"], &["revoke-last", "covered", "old-notice", "flushed"], None)
