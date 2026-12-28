// 5900: a squeezed button label wraps inside its button, never past its edges (0.1.7).
// 7050: the buttons side by side in a bottom bar move to the next line before a word is split (0.1.124).
row("connection.button-wrap", "connection", &[], &["0.1.7", "0.1.124"], &["row", "word", "tap", "lines"], None)
