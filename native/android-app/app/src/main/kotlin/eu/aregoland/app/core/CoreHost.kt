package eu.aregoland.app.core

import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import java.io.File

/**
 * Opens a profile's core (card 0 App Module.md 0.135; cover 4076). The native
 * app's one way to `AppCore.open` (card 0.133): the store file, the at-rest key
 * and the world come together here and nowhere else.
 *
 * Files, under the app's private `<filesDir>/core/`:
 *   `<world>/<profile>.sqlite`  the core's store — the path rule of the core's
 *                               `World::store_file` (core/src/world.rs)
 *   `<world>/<profile>.seal`    the profile's 32-byte seal key, wrapped by [SealKeyVault]
 *
 * The one rule that is the app's, not the core's: **never a new key over an
 * existing store.** A store whose key blob is missing or no longer opens is
 * left exactly as it is and answered [CoreStart.KeyGone] — a new key would
 * make every value in it unreadable for good, and the person's data may still
 * come back (a restore, the handover import of cover 4077). The same rule as
 * the web's `restoreIdbIfWiped`.
 */
object CoreHost {

    /** What opening a profile came to — the start screen (cover 4076c) draws it. */
    sealed interface CoreStart {
        /** The core is open; `created` = this start made the profile. */
        class Open(val core: AppCore, val created: Boolean) : CoreStart

        /** A store exists, its key will never open here. Nothing was changed. */
        class KeyGone(val detail: String) : CoreStart

        /** Opening failed for a reason that may pass (a full disk, a locked file): try again later. */
        class Failed(val detail: String) : CoreStart
    }

    /** The world and its server (core/src/world.rs): live app.aregoland.eu, the test devices dev.aregoland.eu. */
    enum class World(val wire: String, val server: String) {
        REAL("real", "https://app.aregoland.eu"),
        TEST("test", "https://dev.aregoland.eu"),
    }

    private val PROFILE_ID = Regex("^[A-Za-z0-9_-]+$")

    fun storeFile(root: File, world: World, profile: String): File {
        require(PROFILE_ID.matches(profile)) { "profile id outside [A-Za-z0-9_-]" }
        return File(root, "${world.wire}/$profile.sqlite")
    }

    private fun sealFile(root: File, world: World, profile: String): File = File(root, "${world.wire}/$profile.seal")

    fun open(root: File, world: World, profile: String, vault: SealKeyVault): CoreStart {
        val store = storeFile(root, world, profile)
        val seal = sealFile(root, world, profile)
        return try {
            if (store.exists()) {
                if (!seal.isFile) return CoreStart.KeyGone("no seal key beside an existing store")
                val key = try {
                    vault.unwrap(seal.readBytes())
                } catch (e: SealKeyVault.KeyGone) {
                    return CoreStart.KeyGone(e.message ?: "seal key gone")
                }
                CoreStart.Open(openCore(store, key, world), created = false)
            } else {
                store.parentFile?.mkdirs()
                val (key, wrapped) = vault.create()
                // The wrapped key first, through a temp file: a crash between the
                // two writes leaves a key without a store (harmless, replaced on
                // the next start), never a store without its key.
                val tmp = File(seal.path + ".tmp")
                // 6781: on the disk before the name is — a power cut must not leave an empty key file.
                java.io.FileOutputStream(tmp).use { it.write(wrapped); it.fd.sync() }
                if (!tmp.renameTo(seal)) throw java.io.IOException("could not lay ${seal.name}")
                CoreStart.Open(openCore(store, key, world), created = true)
            }
        } catch (e: CoreFault) {
            CoreStart.Failed(e.toString())
        } catch (e: java.io.IOException) {
            CoreStart.Failed(e.toString())
        } catch (e: java.security.GeneralSecurityException) {
            CoreStart.Failed(e.toString())
        } catch (e: java.security.ProviderException) {
            // The AndroidKeyStore reports a busy or failing keystore daemon this way.
            CoreStart.Failed(e.toString())
        }
    }

    /**
     * The person's „Daten auf diesem Gerät löschen" on the start's problem
     * screen: the profile's store (with SQLite's journal files), its chat
     * media folder and its wrapped key. True when none of them is left. Never called on an open core.
     */
    fun wipe(root: File, world: World, profile: String): Boolean {
        val store = storeFile(root, world, profile)
        val files = listOf(store, File(store.path + "-wal"), File(store.path + "-shm"), sealFile(root, world, profile), File(sealFile(root, world, profile).path + ".tmp"))
        for (f in files) if (f.exists()) f.delete()
        // 6147ef: the chat media store beside the store file (`<store>.media`, card 0.133).
        val media = File(store.path + ".media")
        if (media.exists()) media.deleteRecursively()
        return files.none { it.exists() } && !media.exists()
    }

    private fun openCore(store: File, key: ByteArray, world: World): AppCore =
        try {
            AppCore.open(store.path, key, world.wire)
        } finally {
            key.fill(0)
        }
}
