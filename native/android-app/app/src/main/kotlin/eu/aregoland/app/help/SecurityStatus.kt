package eu.aregoland.app.help

import android.content.Context
import eu.aregoland.app.R
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.system.RootDetector

/**
 * What the status block on „Sicherheit & Datenschutz" shows (card 2 2.3.3,
 * cover 6097at; the web's AppSecurityStatusBlock.tsx). Only rows with a real
 * value on this device (designer, 6097ci): the app's state, its edition, root,
 * certificate pinning and the hardware key. Channel, last sync, build id and
 * Play Integrity stay out until the native app has them. Nothing here travels.
 */
class SecurityStatus(
    /** Short commit and build date („abc1234 · 10.12.2026, 04:18"); empty parts on a hand build. */
    val appState: String,
    /** „Android v0.1.0" — the store version, the web's „Fassung". */
    val edition: String?,
    /** A rooted phone does not run the native app (it opens in the browser), so this reads false here. */
    val rooted: Boolean,
    private val identity: () -> DeviceKeys.Identity?,
) {
    /** Every connection of the core checks its pins (Pins::core, core/src/transport/net.rs) — there is no way round them. */
    val certPinning: Boolean = true

    /** The device key as the block shows it. */
    data class Key(
        /** Keystore level in capitals („STRONGBOX", „TEE", „SOFTWARE", „UNKNOWN"); null when no Keystore key is stored. */
        val level: String?,
        /** Green only where the key is confirmed in the chip (STRONGBOX/TEE), as the web's `isChipProtection` (S6). */
        val ok: Boolean,
    )

    fun key(): Key {
        val id = runCatching { identity() }.getOrNull()
        if (id?.keyMaterial == HARDWARE_ANDROID) {
            val level = id.hardwareSecurityLevel?.lowercase()
            return Key((level ?: "unknown").uppercase(), level == "strongbox" || level == "tee")
        }
        // No Keystore identity: the web shows the shell's key store as available (every Android phone has one).
        return Key(null, true)
    }

    companion object {
        private const val HARDWARE_ANDROID = "hardware-android"

        fun of(context: Context, keys: DeviceKeys): SecurityStatus {
            val commit = context.getString(R.string.aregoland_build_commit)
            val date = context.getString(R.string.aregoland_build_date)
            val version = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull()
            return SecurityStatus(
                appState = listOf(commit, date).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { "—" },
                edition = version?.takeIf { it.isNotEmpty() }?.let { "Android v$it" },
                rooted = RootDetector.rooted,
                identity = { keys.current() },
            )
        }
    }
}
