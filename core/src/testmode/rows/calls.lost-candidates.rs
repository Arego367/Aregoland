// 6169 (card 4 4.136): a video call whose caller candidates were lost while
// it rang, their nonces already burnt at the far end — the resends after the
// answer go as new signals and connect it (diagnosis #385/#386).
row("calls.lost-candidates", "calls", &[], &["4.136"], &["free", "lost", "connected"], None)
