// 3483: the server gives one address 20 tasks an hour (support-outside.js
// LIMITS.challengePerSender) — and the test devices share one. Every round
// on every device ran into 429; once an hour each stays well below.
row("connection.support-outside", "connection", &[], &["2.3.10"], &["challenge", "seal", "work", "send"], Some(HOUR))
