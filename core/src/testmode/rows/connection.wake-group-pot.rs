// 6728: the wake-up pot per sender AND target (5/min) and per sender (15/min) —
// 12 silent wakes to fresh ids; once an hour, the address pot is shared.
row("connection.wake-group-pot", "connection", &[], &["2.4.9", "2.4.10"], &["group", "single"], Some(HOUR))
