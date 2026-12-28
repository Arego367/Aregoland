// 4872: a restart opens the setting „Startseite", the remembered place only on a reload in the same run.
row("connection.start-after-restart", "connection", &[], &["0.17", "2.4.35"], &["mark", "reload", "restart"], None)
