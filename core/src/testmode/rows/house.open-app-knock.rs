// 7197ak: something waits for a device whose app is open without a line to the sender (6.24) — `pair_wait` from the sender's proven seat makes the server knock, and the app takes its seat in the pair room; without a seat there is no knock.
row("house.open-app-knock", "house", &[], &["6.24", "4.12"], &["unseated", "opens"], None)
