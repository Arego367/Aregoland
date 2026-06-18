# Tauri ruft die @Command-Methoden des Plugins per Reflection auf — die Klasse
# und ihre Methoden dürfen nicht wegoptimiert/umbenannt werden.
-keep class eu.aregoland.plugin.nativebridge.** { *; }
