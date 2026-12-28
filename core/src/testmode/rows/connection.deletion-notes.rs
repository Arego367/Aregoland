// 7179: a deletion note waiting in the start module outlives a note the cards module writes, one cleared there stays cleared, notes put in by another hand win (2.7.2, 10.53). Made-up notes, nothing sent.
row("connection.deletion-notes", "connection", &[], &["2.7.2", "10.53"], &["kept", "cleared", "other-hand"], None)
