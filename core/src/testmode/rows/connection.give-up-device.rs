// 6359: a device not reached for 30 days is given up — its orders leave, marked „nicht zugestellt".
row("connection.give-up-device", "connection", &[], &["0.80"], &["window", "decide", "mark", "remove", "member-copy"], None)
