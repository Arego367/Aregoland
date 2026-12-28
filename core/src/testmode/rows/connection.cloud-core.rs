// '10.*': a sheet touching card 10 as a whole is covered only by a scenario
// that names the whole card (3461dk); this one runs the card's core parts.
row("connection.cloud-core", "connection", &[], &["10.*", "10.41", "10.42", "10.43", "10.44", "10.45", "10.46", "10.47", "10.48"], &["restore", "listing", "parts", "offload", "answer", "cut", "holders"], None)
