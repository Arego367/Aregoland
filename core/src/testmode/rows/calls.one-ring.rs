// 6216g (card 2 2.4.11, P321): one call rings once — a standing call
// notification and the in-app ringtone never sound together (Android shell probe).
row("calls.one-ring", "calls", &[], &["2.4.11", "4.138"], &["notice-first", "cancel-foreign", "ring-first", "trail"], None)
