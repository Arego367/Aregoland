// 7308: who moderates a group call loses only the line to our server and still
// moderates after coming back: the same real call as calls.group-accept, and
// the partner says whose buttons it draws before and after.
row("calls.group-moderator", "calls", &["calls", "partner"], &["6.25", "11.12"], &["partner", "announce", "call", "joined", "before", "drop", "after", "hangup"], None)
