// 6785: who may write into a group — a member's message is confirmed; one taken out, a sender posing as another device and an unknown group whose list lacks the sender are refused, each for its own reason (4.80).
row("connection.group-guard", "connection", &[], &["4.80"], &["member", "removed", "posing", "unknown"], None)
