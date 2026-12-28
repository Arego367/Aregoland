// 3729d: the whole card — its rules run in the core's cards module (card
// 0.134.5), so the run waits for that module and also asks the screen's
// gate: this device's level decides whether Entdecken shows anything.
row("connection.discover-categories", "connection", &[], &["8", "8.8", "8.11", "8.*"], &["gate", "stored", "live"], None)
