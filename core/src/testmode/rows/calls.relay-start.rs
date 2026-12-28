// 5287 (card 4 4.136): the switch „Anrufe über den Server starten" on this
// device — never set reads on; off, a call starts with every candidate type;
// on, relay-only when this device has relay credentials. Restored after.
row("calls.relay-start", "calls", &[], &["4.136"], &["default", "off", "on", "words"], None)
