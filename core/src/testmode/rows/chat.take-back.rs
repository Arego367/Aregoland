// 7218: a message deleted „für mich" before anybody has it leaves the queue and the relay mailbox (4.89, 4.77, 4.132).
row("chat.take-back", "chat", &[], &["4.89", "4.77", "4.132"], &["one", "received", "chat", "relay"], None)
