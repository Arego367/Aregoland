package eu.aregoland.shell.core

/**
 * 3461w: the test world never reaches what the real world keeps — checked
 * against the REAL [ShellWorld], the same answers MainActivity and Commands
 * act on. WITHOUT a test framework, as [NativeHttpGuardCheck].
 *
 * Holds:
 *  - the real world keeps its store folder, the test world gets its own;
 *  - the real world may use every plugin command; the test world none that
 *    holds real-world state (passkeys, autofill, photos, widgets, reminders,
 *    notification texts, queued call events, the wake key);
 *  - 2952mh: the hardware key commands reach the test world only in its own
 *    alias namespace — no alias the test page can send is a real-world alias;
 *  - only https://dev.aregoland.eu is the test world's page — not http, not
 *    another host, not another port, not dev.aregoland.com;
 *  - an unknown world word is no world.
 *
 * Run: `gradle -p native/android :app:checkShellWorld`
 * (native/android/build-shell.sh runs it before `assembleDebug`).
 */
object ShellWorldCheck {

    private var failures = 0

    private fun check(what: String, ok: Boolean) {
        if (ok) println("OK $what") else { System.err.println("X $what"); failures++ }
    }

    @JvmStatic
    fun main(args: Array<String>) {
        check("the real world keeps its store folder", ShellWorld.LIVE.storeDir("app-store") == "app-store")
        check("the test world has its own store folder", ShellWorld.TEST.storeDir("app-store") == "app-store-test")

        val realOnly = listOf(
            "set_passkeys", "take_new_passkeys", "set_autofill_items", "mirror_seal", "mirror_open",
            "enable_photo_backup", "read_media_item_bytes", "set_day_widget_data", "set_weather_widget_location",
            "set_reminders", "set_notif_texts", "set_notif_prefs", "set_quiet_hours", "set_call_contacts", "set_muted_chats",
            "drain_pending_call_events", "ack_notification_target",
        )
        for (c in realOnly) {
            check("the test world is refused $c", !ShellWorld.TEST.allowsPlugin(c))
            check("the real world may use $c", ShellWorld.LIVE.allowsPlugin(c))
        }
        for (c in listOf("shell_info", "get_fcm_token", "get_push_wake_key", "get_location", "reverse_geocode", "start_ringtone", "notify_call_ended")) {
            check("the test world may use $c", ShellWorld.TEST.allowsPlugin(c))
        }

        for (c in ShellWorld.HARDWARE_KEY_COMMANDS) {
            check("both worlds may use $c", ShellWorld.TEST.allowsPlugin(c) && ShellWorld.LIVE.allowsPlugin(c))
        }
        val realAlias = "aregoland-identity-0123456789abcdef"
        check("the real world's alias stays as named", ShellWorld.LIVE.keyAlias(realAlias) == realAlias)
        check("the test world's alias differs from the real one", ShellWorld.TEST.keyAlias(realAlias) != realAlias)
        check("the test world's alias lies in its namespace", ShellWorld.TEST.keyAlias(realAlias).startsWith(ShellWorld.TEST_KEY_PREFIX))
        // whatever the test page sends, it never names a key the real page made (no test- prefix there)
        for (sent in listOf(realAlias, "", "${ShellWorld.TEST_KEY_PREFIX}x", "../$realAlias")) {
            val got = ShellWorld.TEST.keyAlias(sent)
            check("the test page's '$sent' is not the real '$realAlias'", got != realAlias && got.startsWith(ShellWorld.TEST_KEY_PREFIX))
        }

        check("https://dev.aregoland.eu is the test page", ShellWorld.isTestOrigin("https", "dev.aregoland.eu", -1))
        check("… also with its port written", ShellWorld.isTestOrigin("https", "dev.aregoland.eu", 443))
        check("http is not", !ShellWorld.isTestOrigin("http", "dev.aregoland.eu", -1))
        check("another port is not", !ShellWorld.isTestOrigin("https", "dev.aregoland.eu", 8443))
        check("dev.aregoland.com is not", !ShellWorld.isTestOrigin("https", "dev.aregoland.com", -1))
        check("live is not", !ShellWorld.isTestOrigin("https", "app.aregoland.eu", -1))
        check("the bundle origin is not", !ShellWorld.isTestOrigin("http", "tauri.localhost", -1))

        check("live/test read back", ShellWorld.fromWire("live") == ShellWorld.LIVE && ShellWorld.fromWire("test") == ShellWorld.TEST)
        check("an unknown word is no world", ShellWorld.fromWire("dev") == null && ShellWorld.fromWire(null) == null)

        if (failures > 0) {
            System.err.println("$failures check(s) failed")
            kotlin.system.exitProcess(1)
        }
        println("ShellWorldCheck: all green")
    }
}
