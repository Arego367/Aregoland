// 5102i (card 4 4.59): the caller's ring window on this device's call machine — a callee that accepted on its lock screen stretches it, capped at 120 s; its in-call 'accepted' opens a fresh one; without either the ring ends the call. Nothing is sent.
row("calls.accept-window", "calls", &[], &["4.59"], &["ring", "pending", "capped", "accepted", "timeout"], None)
