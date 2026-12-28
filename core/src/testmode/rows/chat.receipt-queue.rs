// 5984ba: outbox-first — the text sits in its queue until the partner's receipt clears it, queue and send history both (4.77).
row("chat.receipt-queue", "chat", &["partner"], &["4.77"], &["partner", "send", "receipt", "cleared"], None)
