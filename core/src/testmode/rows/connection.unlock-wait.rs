// 6582: the lock screen's brake line counts down and stands again when opened anew; drawn off-screen, no lock switched on.
row("connection.unlock-wait", "connection", &[], &["2.8.2", "2.8.3"], &["count", "reopen", "gone"], None)
