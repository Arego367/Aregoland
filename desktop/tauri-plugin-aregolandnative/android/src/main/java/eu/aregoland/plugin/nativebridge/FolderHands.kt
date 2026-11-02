package eu.aregoland.plugin.nativebridge

import android.app.usage.StorageStatsManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * 4239 — the folder hands of the Android app for folder sync (card 10 10.61).
 * The plan is the core's (core/src/cards/cloud/folder_sync.rs), the runner the
 * page's (src/app/lib/nest/folder-sync.ts, `FolderShell`); this class only
 * touches the folders on this phone, with the same names and answers as the
 * Windows/Linux shell (desktop/src-tauri/src/folder_sync.rs):
 *
 *   roots / adopt / forget  — the folders the person picked in the system's own
 *                             folder picker (ACTION_OPEN_DOCUMENT_TREE). A pick is
 *                             kept as a PERSISTED tree permission; that list IS
 *                             the list of roots, there is no second one.
 *   list / stamp            — every file below a root, recursively (path, size,
 *                             mtime); the stamp is one short hash of that listing.
 *                             SAF has no file events, so the page's watch looks at
 *                             the stamp now and then (a periodic re-scan).
 *   readChunk               — a piece of a file (base64)
 *   writeChunk / writeDone  — a download goes into `<name>.aregoland-teil` and
 *                             takes the file's place only when whole
 *   remove                  — a file goes (gone already = fine); folders left
 *                             empty above it go too, never the root
 *   freeSpace               — free bytes of the root's volume (null = unknown)
 *
 * Guard: a call reaches only below a tree the person picked — the root must be
 * one of the persisted permissions of this app, and a relative path is walked
 * segment by segment through the provider (no `..`, no `/` inside a segment),
 * so it cannot name another place. The SAF itself refuses the rest.
 *
 * Plain DocumentsContract queries rather than androidx DocumentFile: DocumentFile
 * asks the provider once per child AND per attribute; one query per folder with
 * the five columns is what a folder of thousands of photos needs — and it is no
 * library more in the app.
 *
 * No Tauri types here: the Tauri plugin and the Kotlin shell (native/android)
 * both answer through this one class.
 */
class FolderHands(private val ctx: Context) {

    private val resolver get() = ctx.contentResolver

    /** One child as the provider lists it. */
    private class Child(val docId: String, val name: String, val dir: Boolean, val size: Long, val mtime: Long)

    /** root + relative path → document id, from the last walk (ids of this provider are stable). */
    private val idCache = ConcurrentHashMap<String, String>()

    // ── Roots ────────────────────────────────────────────────────────────────

    /** The trees this app may read AND write — the picked folders. */
    fun roots(): List<String> =
        resolver.persistedUriPermissions
            .filter { it.isReadPermission && it.isWritePermission && DocumentsContract.isTreeUri(it.uri) }
            .map { it.uri.toString() }

    /** The picker's answer becomes a root (persisted); null = not a folder we may keep. */
    fun adopt(tree: Uri): JSONObject {
        if (!DocumentsContract.isTreeUri(tree)) throw IllegalStateException("path_not_a_directory")
        resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        val rootDoc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val name = resolver.query(rootDoc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        } ?: tree.lastPathSegment ?: tree.toString()
        return JSONObject().put("root", tree.toString()).put("name", name)
    }

    /** The folder no longer synced: the app lets go of it (nothing in it changes). */
    fun forget(root: String) {
        val tree = Uri.parse(root)
        if (roots().contains(root)) {
            try {
                resolver.releasePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            } catch (_: SecurityException) { /* already gone */ }
        }
        idCache.keys.removeAll { it.startsWith("$root\n") }
    }

    private fun treeOf(root: String): Uri {
        if (!roots().contains(root)) throw IllegalStateException("root_not_picked")
        return Uri.parse(root)
    }

    // ── Listing ──────────────────────────────────────────────────────────────

    private fun children(tree: Uri, parentId: String): List<Child> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        val out = ArrayList<Child>()
        resolver.query(uri, cols, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0) ?: continue
                val name = c.getString(1) ?: continue
                val dir = c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR
                val size = if (c.isNull(3)) 0L else c.getLong(3)
                val mtime = if (c.isNull(4)) 0L else c.getLong(4)
                out.add(Child(id, name, dir, size, mtime))
            }
        } ?: throw IllegalStateException("list: no answer")
        return out
    }

    /** Every file below the root (part files and system files left out), sorted by path. */
    fun list(root: String): JSONArray {
        val files = listFiles(root)
        val arr = JSONArray()
        for ((path, size, mtime) in files) arr.put(JSONObject().put("path", path).put("size", size).put("mtime", mtime))
        return arr
    }

    private fun listFiles(root: String): List<Triple<String, Long, Long>> {
        val tree = treeOf(root)
        val out = ArrayList<Triple<String, Long, Long>>()
        val stack = ArrayDeque<Pair<String, String>>()
        stack.addLast(DocumentsContract.getTreeDocumentId(tree) to "")
        while (stack.isNotEmpty()) {
            val (id, prefix) = stack.removeLast()
            val kids = try {
                children(tree, id)
            } catch (e: Exception) {
                // The root itself must answer; a folder below it that does not is left out.
                if (prefix.isEmpty()) throw IllegalStateException("list: ${e.message}") else continue
            }
            for (k in kids) {
                if (!segmentOk(k.name)) continue
                val rel = if (prefix.isEmpty()) k.name else "$prefix/${k.name}"
                idCache["$root\n$rel"] = k.docId
                if (k.dir) {
                    stack.addLast(k.docId to rel)
                } else {
                    if (k.name.endsWith(PART_SUFFIX) || k.name in SYSTEM_FILES) continue
                    out.add(Triple(rel, k.size, k.mtime))
                    if (out.size >= MAX_FILES) throw IllegalStateException("too_many_files")
                }
            }
        }
        out.sortBy { it.first }
        return out
    }

    /** A short stamp of the listing: it moves when a file comes, goes or changes. */
    fun stamp(root: String): String {
        val files = listFiles(root)
        val md = MessageDigest.getInstance("SHA-256")
        for ((path, size, mtime) in files) md.update("$path\u0000$size\u0000$mtime\n".toByteArray())
        val h = md.digest().take(8).joinToString("") { "%02x".format(it) }
        return "${files.size}-$h"
    }

    // ── Paths ────────────────────────────────────────────────────────────────

    private fun segments(rel: String): List<String> {
        if (rel.isEmpty() || rel.length > 4096) throw IllegalStateException("path_invalid")
        val segs = rel.split('/')
        if (!segs.all { segmentOk(it) }) throw IllegalStateException("path_invalid")
        return segs
    }

    /** The child [name] of folder [parentId], or null. */
    private fun childNamed(tree: Uri, parentId: String, name: String): Child? =
        children(tree, parentId).firstOrNull { it.name == name }

    /**
     * The folder holding [segs]'s last segment: its document id, walked from the
     * root. [create] makes missing folders on the way (a download into a new one).
     */
    private fun parentOf(root: String, tree: Uri, segs: List<String>, create: Boolean): String? {
        var id = DocumentsContract.getTreeDocumentId(tree)
        var rel = ""
        for (seg in segs.dropLast(1)) {
            rel = if (rel.isEmpty()) seg else "$rel/$seg"
            val known = childNamed(tree, id, seg)
            id = when {
                known != null && known.dir -> known.docId
                known != null -> throw IllegalStateException("path_not_a_directory")
                !create -> return null
                else -> {
                    val made = DocumentsContract.createDocument(
                        resolver, DocumentsContract.buildDocumentUriUsingTree(tree, id), DocumentsContract.Document.MIME_TYPE_DIR, seg,
                    ) ?: throw IllegalStateException("mkdir: refused")
                    DocumentsContract.getDocumentId(made)
                }
            }
            idCache["$root\n$rel"] = id
        }
        return id
    }

    /** The document of a file below the root, or null when it is not there. */
    private fun fileUri(root: String, rel: String): Uri? {
        val tree = treeOf(root)
        val segs = segments(rel)
        val parent = parentOf(root, tree, segs, create = false) ?: return null
        val kid = childNamed(tree, parent, segs.last()) ?: return null
        if (kid.dir) throw IllegalStateException("path_not_a_file")
        idCache["$root\n$rel"] = kid.docId
        return DocumentsContract.buildDocumentUriUsingTree(tree, kid.docId)
    }

    // ── Bytes ────────────────────────────────────────────────────────────────

    /** Up to [len] bytes from [offset] (fewer at the end of the file), as base64. */
    fun readChunk(root: String, rel: String, offset: Long, len: Long): String {
        if (offset < 0 || len < 0) throw IllegalStateException("range_invalid")
        val want = minOf(len, MAX_CHUNK).toInt()
        val tree = treeOf(root)
        val cached = idCache["$root\n$rel"]
        val bytes = try {
            readAt(cached?.let { DocumentsContract.buildDocumentUriUsingTree(tree, it) } ?: fileUri(root, rel) ?: throw FileNotFoundException(rel), offset, want)
        } catch (e: Exception) {
            // A stale id (the file moved since the listing): walk once more.
            if (cached == null) throw if (e is FileNotFoundException) IllegalStateException("not_found") else e
            idCache.remove("$root\n$rel")
            readAt(fileUri(root, rel) ?: throw IllegalStateException("not_found"), offset, want)
        }
        return Base64.encodeToString(bytes, Base64.NO_WRAP)
    }

    private fun readAt(doc: Uri, offset: Long, want: Int): ByteArray {
        val pfd = resolver.openFileDescriptor(doc, "r") ?: throw FileNotFoundException("open")
        pfd.use {
            FileInputStream(it.fileDescriptor).use { input ->
                input.channel.position(offset)
                val buf = ByteArray(want)
                var got = 0
                while (got < want) {
                    val n = input.read(buf, got, want - got)
                    if (n < 0) break
                    got += n
                }
                return if (got == want) buf else buf.copyOf(got)
            }
        }
    }

    /** A piece into the part file; the first piece ([append] false) starts it anew. */
    fun writeChunk(root: String, rel: String, dataB64: String, append: Boolean) {
        val bytes = try {
            Base64.decode(dataB64, Base64.DEFAULT)
        } catch (e: IllegalArgumentException) {
            throw IllegalStateException("bad_base64: ${e.message}")
        }
        val tree = treeOf(root)
        val segs = segments(rel)
        val parent = parentOf(root, tree, segs, create = true)!!
        val partName = segs.last() + PART_SUFFIX
        var part = childNamed(tree, parent, partName)
        if (!append && part != null) {
            DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, part.docId))
            part = null
        }
        val partUri = when {
            part != null -> DocumentsContract.buildDocumentUriUsingTree(tree, part.docId)
            append -> throw IllegalStateException("no_part")
            else -> DocumentsContract.createDocument(
                resolver, DocumentsContract.buildDocumentUriUsingTree(tree, parent), "application/octet-stream", partName,
            ) ?: throw IllegalStateException("create: refused")
        }
        val pfd = resolver.openFileDescriptor(partUri, if (append) "wa" else "w") ?: throw IllegalStateException("open: refused")
        pfd.use { FileOutputStream(it.fileDescriptor).use { out -> out.write(bytes); out.fd.sync() } }
    }

    /** The finished part file takes the file's place. */
    fun writeDone(root: String, rel: String) {
        val tree = treeOf(root)
        val segs = segments(rel)
        val parent = parentOf(root, tree, segs, create = false) ?: throw IllegalStateException("no_part")
        val name = segs.last()
        val part = childNamed(tree, parent, name + PART_SUFFIX) ?: throw IllegalStateException("no_part")
        childNamed(tree, parent, name)?.let { old ->
            if (old.dir) throw IllegalStateException("path_not_a_file")
            DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, old.docId))
        }
        val renamed = DocumentsContract.renameDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, part.docId), name)
            ?: throw IllegalStateException("rename: refused")
        val now = childNamed(tree, parent, name)
        if (now == null) {
            // The provider chose another name (it may add an extension of its own): undo and say so.
            DocumentsContract.deleteDocument(resolver, renamed)
            throw IllegalStateException("rename: name not kept")
        }
        idCache["$root\n$rel"] = now.docId
    }

    /** A file goes; gone already is fine. Folders it leaves empty go too, up to — never including — the root. */
    fun remove(root: String, rel: String) {
        val tree = treeOf(root)
        val segs = segments(rel)
        idCache.remove("$root\n$rel")
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        // The chain of folder ids from the root down to the file's folder.
        val chain = ArrayList<String>()
        var id = rootId
        for (seg in segs.dropLast(1)) {
            val k = childNamed(tree, id, seg) ?: return
            if (!k.dir) return
            id = k.docId
            chain.add(id)
        }
        val file = childNamed(tree, id, segs.last()) ?: return
        if (file.dir) throw IllegalStateException("path_not_a_file")
        DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, file.docId))
        for (i in chain.indices.reversed()) {
            if (children(tree, chain[i]).isNotEmpty()) break
            DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, chain[i]))
            idCache.remove("$root\n" + segs.take(i + 1).joinToString("/"))
        }
    }

    // ── Space ────────────────────────────────────────────────────────────────

    /**
     * Free bytes of the volume the root lies on; null = not measured. The
     * external storage provider names the volume before the colon of its ids
     * (`primary:DCIM/…`, `1A2B-3C4D:…` for a card).
     */
    fun freeSpace(root: String): Long? {
        val tree = treeOf(root)
        if (tree.authority != EXTERNAL_STORAGE_AUTHORITY) return null
        val volume = DocumentsContract.getTreeDocumentId(tree).substringBefore(':', "")
        return try {
            if (volume == "primary") {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val stats = ctx.getSystemService(StorageStatsManager::class.java)
                    stats.getFreeBytes(StorageManager.UUID_DEFAULT)
                } else {
                    StatFs(Environment.getExternalStorageDirectory().path).availableBytes
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val sm = ctx.getSystemService(StorageManager::class.java)
                val dir = sm.storageVolumes.firstOrNull { it.uuid.equals(volume, ignoreCase = true) }?.directory ?: return null
                StatFs(dir.path).availableBytes
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        /** The part file of a download in progress — never listed, never synced (as on the PC). */
        const val PART_SUFFIX = ".aregoland-teil"
        /**
         * Files the systems lay into folders by themselves — EXACTLY the PC's set:
         * a name one device leaves out and another lists would read as deleted here.
         */
        private val SYSTEM_FILES = setOf("desktop.ini", "Thumbs.db", ".DS_Store")
        /** More files than this in one folder: the listing stops (the Nest takes 5000). */
        private const val MAX_FILES = 100_000
        /** A piece is chosen small by the page; capped so a broken call cannot eat memory. */
        private const val MAX_CHUNK = 64L * 1024 * 1024
        private const val EXTERNAL_STORAGE_AUTHORITY = "com.android.externalstorage.documents"

        /** One segment of a relative path the Nest may carry to every system. */
        fun segmentOk(seg: String): Boolean =
            seg.isNotEmpty() && seg != "." && seg != ".." && !seg.contains('\u0000') && !seg.contains('\\') && !seg.contains('/')

        /** The system's folder picker, asking for a tree we may keep reading and writing. */
        fun pickIntent(): Intent =
            Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
            )
    }
}
