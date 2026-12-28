// 4007i: '6.*' — a sheet touching card 6 as a whole is covered only by a
// scenario that names the whole card (3461dk); this one runs the house
// sync's rules on the core (6.141, part 2b).
row("connection.house-sync-core", "connection", &[], &["6.141", "6.*"], &["audience", "merge", "roster"], None)
