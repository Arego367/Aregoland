package eu.aregoland.shell.core

import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.RandomAccessFile

/**
 * The app-private file store behind `app_storage_*` (card 0.11, contract 0.91
 * „Host commands"). A port of the Rust half in desktop/src-tauri/src/lib.rs —
 * the same answers, the same error words, the same folder.
 *
 * Pure JVM on purpose (no Android import): it is the first piece that moves to
 * the shared module once the plan's Q1 is answered.
 *
 * The root must be the folder the Tauri shell uses on the same device
 * (`<data>/app-store`), or the mirror of the browser storage is not found after
 * a switch-over (0.91 „The origin"). Stage 1 runs under its own application id,
 * so that question is measured before stage 4, not assumed here.
 */
class AppStore(private val root: File) {

    fun write(key: String, bytes: ByteArray, append: Boolean) {
        val target = resolve(key)
        target.parentFile?.let { if (!it.isDirectory && !it.mkdirs()) throw CommandError("mkdir: ${it.name}") }
        try {
            FileOutputStream(target, append).use { it.write(bytes) }
        } catch (e: Exception) {
            throw CommandError("write: ${e.message}")
        }
    }

    /** `null` if the key does not exist, an empty array at or past the end. */
    fun read(key: String, offset: Long, maxLen: Int): ByteArray? {
        if (maxLen < 0 || maxLen > MAX_READ) throw CommandError("max_len_too_large")
        if (offset < 0) throw CommandError("seek: negative offset")
        val target = resolve(key)
        val file = try {
            RandomAccessFile(target, "r")
        } catch (e: FileNotFoundException) {
            if (!target.exists()) return null
            throw CommandError("open: ${e.message}")
        }
        file.use { raf ->
            raf.seek(offset)
            val buf = ByteArray(maxLen)
            var filled = 0
            while (filled < maxLen) {
                val n = raf.read(buf, filled, maxLen - filled)
                if (n <= 0) break
                filled += n
            }
            return if (filled == maxLen) buf else buf.copyOf(filled)
        }
    }

    /** Size in bytes, `null` if the key does not exist as a file. */
    fun stat(key: String): Long? {
        val target = resolve(key)
        return if (target.isFile) target.length() else null
    }

    /** Idempotent: a missing key is no error. */
    fun delete(key: String) {
        val target = resolve(key)
        if (!target.exists()) return
        if (target.isDirectory || !target.delete()) throw CommandError("remove: ${target.name}")
    }

    /** Replaces the target — the page's atomic write rests on it. */
    fun rename(fromKey: String, toKey: String) {
        val from = resolve(fromKey)
        val to = resolve(toKey)
        to.parentFile?.let { if (!it.isDirectory && !it.mkdirs()) throw CommandError("mkdir: ${it.name}") }
        // 6781: the bytes on the disk before the new name, or a power cut leaves the name with an empty file.
        if (from.isFile) {
            try {
                RandomAccessFile(from, "rw").use { it.fd.sync() }
            } catch (e: Exception) {
                throw CommandError("sync: ${e.message}")
            }
        }
        // rename(2) replaces an existing file atomically on Android/Linux.
        if (from.renameTo(to)) return
        throw CommandError("rename: ${from.name}")
    }

    /** Every file key under the prefix (empty = all), `/`-separated, sorted. */
    fun list(prefix: String): List<String> {
        val dir = if (prefix.isEmpty()) root else resolve(prefix)
        val out = ArrayList<String>()
        collect(dir, out)
        out.sort()
        return out
    }

    private fun collect(dir: File, out: MutableList<String>) {
        val entries = dir.listFiles() ?: return
        for (entry in entries) {
            if (entry.isDirectory) {
                collect(entry, out)
            } else {
                out.add(entry.relativeTo(root).invariantSeparatorsPath)
            }
        }
    }

    private fun resolve(key: String): File = File(root, StorageKey.validate(key))

    companion object {
        /** Ceiling per read — protects against absurd allocations (Rust: APP_STORE_MAX_READ). */
        const val MAX_READ = 4 * 1024 * 1024
        /** The folder under the app data folder, the same name as in Tauri. */
        const val DIR_NAME = "app-store"
    }
}

/**
 * The storage key rule of the contract: only plain path segments, no `..`, no
 * absolute path, no empty segment, no NUL, at most 512 bytes. Anything else is
 * refused — whatever the page sends (0.91 „Arguments are checked on the native
 * side"). The error words are the Rust ones.
 */
object StorageKey {
    fun validate(key: String): String {
        if (key.isEmpty()) throw CommandError("storage_key_empty")
        if (key.toByteArray(Charsets.UTF_8).size > 512) throw CommandError("storage_key_too_long")
        if (key.startsWith("/")) throw CommandError("storage_key_traversal")
        for (segment in key.split('/')) {
            if (segment == "." || segment == "..") throw CommandError("storage_key_traversal")
            if (segment.isEmpty() || segment.contains('\u0000')) throw CommandError("storage_key_invalid_segment")
        }
        return key
    }
}

/** A refusal the page receives as the rejection message. */
class CommandError(message: String) : Exception(message)
