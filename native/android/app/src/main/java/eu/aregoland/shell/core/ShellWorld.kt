package eu.aregoland.shell.core

/**
 * The two worlds of one install (3461w; Aras 3461l: the switch „Testumgebung“
 * only changes the server, and nothing done in the test world ever touches the
 * real one).
 *
 *  - [LIVE]: the embedded bundle under http://tauri.localhost, as always.
 *  - [TEST]: the page of https://dev.aregoland.eu, loaded from dev — so a test
 *    device runs the code that is on dev, not the code of its last release
 *    (3461h point 1). Its own origin gives it its own WebView storage.
 *
 * What the WebView does not separate by origin, the shell separates here: the
 * file store gets its own folder, and the test world gets only the plugin
 * commands that neither read nor write state the real world keeps (keys,
 * passkeys, autofill, photo backup, widgets, reminders, notification texts and
 * switches, the queued call events). Any other name is refused
 * with the shell's „command … not found", so the page falls back exactly as on
 * a shell that never had the command.
 *
 * 3489ga: the wake key likewise — the test world gets one of its own
 * (PushTokenStore `wake_key_test`), so dev's wake-ups are sealed as live's are
 * and the real key never reaches dev's server.
 *
 * 2952mh: the hardware key is the one exception — the test world gets the
 * Keystore, but in its OWN alias namespace ([keyAlias]): every alias the test
 * page names is prefixed with [TEST_KEY_PREFIX] before it reaches the Keystore,
 * so the test page can create, sign with and delete only test keys and never
 * names the real account's key, whatever alias it sends.
 *
 * Pure JVM (no Android import), checked by ShellWorldCheck.
 */
enum class ShellWorld(val wire: String) {
    LIVE("live"),
    TEST("test");

    /** The file store's folder for this world: the real one keeps its name. */
    fun storeDir(base: String): String = if (this == LIVE) base else "$base-test"

    fun allowsPlugin(name: String): Boolean = this == LIVE || name in TEST_PLUGIN_COMMANDS

    /** The Keystore alias for the alias the page named: the real world's as it is, the test world's under its prefix. */
    fun keyAlias(alias: String): String = if (this == LIVE) alias else "$TEST_KEY_PREFIX$alias"

    companion object {
        const val TEST_SCHEME = "https"
        const val TEST_HOST = "dev.aregoland.eu"
        const val TEST_ORIGIN = "$TEST_SCHEME://$TEST_HOST"
        const val TEST_START_URL = "$TEST_ORIGIN/"

        /** 2952mh: the test world's Keystore namespace (see [keyAlias]). */
        const val TEST_KEY_PREFIX = "testwelt-"

        /** The hardware key commands: in the test world only through [keyAlias]. */
        val HARDWARE_KEY_COMMANDS: Set<String> = setOf(
            "has_hardware_key",
            "generate_hardware_key",
            "sign_with_hardware_key",
            "delete_hardware_key",
        )

        fun fromWire(s: String?): ShellWorld? = values().firstOrNull { it.wire == s }

        /** Is (scheme, host, port) the test world's page? Only https, only dev.aregoland.eu, default port. */
        fun isTestOrigin(scheme: String?, host: String?, port: Int): Boolean =
            scheme == TEST_SCHEME && host == TEST_HOST && (port == -1 || port == 443)

        val TEST_PLUGIN_COMMANDS: Set<String> = setOf(
            "shell_info",
            "get_fcm_token",
            // 3489ga: the test world's own wake key (NativeCommands asks PushTokenStore with test = true)
            "get_push_wake_key",
            "call_readiness",
            "open_full_screen_intent_settings",
            "battery_unrestricted",
            "request_battery_unrestricted",
            "request_notification_permission",
            "notification_permission_state",
            "open_notification_settings",
            "has_media_permissions",
            "request_media_permissions",
            "get_location",
            "reverse_geocode",
            "start_ringtone",
            "stop_ringtone",
            "set_incoming_caller_name",
            "notify_call_screen_visible",
            "notify_call_ended",
            "cancel_incoming_call_notification",
            "notify_missed_call_caller",
            "enrich_wakeup",
            "withdraw_wakeup",
            "clear_read_wakeup",
            "log_line",
            "register_listener",
            "remove_listener",
            "set_call_audio_mode",
            "set_full_brightness",
        ) + HARDWARE_KEY_COMMANDS
    }
}
