// 5522c: the delivery queue on this device's core (0.56): one test order that never travels, read back, removed.
row("connection.delivery-queue", "connection", &[], &["0.56"], &["park", "reads", "remove"], None)
