// 5021: a group call to the partner, taken; both see each other, the caller
// hangs up and the partner's call lets go of „Anruf läuft" (4.134).
// 7300: `picture` — both show a picture, and each engine can tell a key picture from one that builds on it.
// 5021d: `media` — audio really flows both ways (line, track, rising bytes).
row("calls.group-accept", "calls", &["calls", "partner"], &["4.134", "2.4.11", "4.126", "4.137", "6.25"], &["partner", "announce", "call", "rung", "joined", "media", "path", "picture", "hangup", "released"], None)
