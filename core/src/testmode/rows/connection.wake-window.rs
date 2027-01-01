// 7285 (card 4 4.132): the wake window of the Android app — a page hidden for
// over a minute runs again for a wake-up (timers, a request, the wake handler)
// and goes on hearing „hidden". Red when a WebView update no longer lets the
// shell open it. Goes with the bridge (4480e).
row("connection.wake-window", "connection", &[], &["4.132"], &["hides", "runs", "unseen", "back"], None)
