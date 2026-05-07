package eu.aregoland.app.ota

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.zip.GZIPInputStream

/**
 * Schlanker Tar-Reader für POSIX-Ustar-Archive — genug für die OTA-Bundles
 * (gzip-Reproduzierbarkeit aus 1047, normale Files + Verzeichnisse, keine
 * Hardlinks, GNU-Long-Names per 'L'-Header unterstützt).
 *
 * Header-Layout pro Eintrag (512 Bytes):
 *   0..100   Name
 *   124..136 Size (octal, ascii, 11 stellig + NUL)
 *   156      typeflag ('0'/0x00 = file, '5' = dir, 'L' = GNU long name)
 *   345..500 prefix (ustar) — vor Name gestellt
 *
 * Daten direkt nach Header, gepaddet auf das nächste 512er-Vielfache.
 */
object TarGzExtractor {

    fun extract(input: InputStream, dest: File) {
        if (!dest.exists()) dest.mkdirs()
        GZIPInputStream(input).use { gz -> extractTar(gz, dest) }
    }

    private fun extractTar(input: InputStream, dest: File) {
        val header = ByteArray(BLOCK)
        var pendingLongName: String? = null
        val canonicalDest = dest.canonicalFile
        while (true) {
            if (!readFully(input, header)) {
                throw IOException("Unerwartetes EOF im Tar-Header")
            }
            if (isAllZero(header)) return

            val rawName = readString(header, 0, 100)
            val sizeStr = readString(header, 124, 12).trim()
            val size = if (sizeStr.isEmpty()) 0L else java.lang.Long.parseLong(sizeStr, 8)
            val typeflag = header[156].toInt().toChar()
            val prefix = readString(header, 345, 155)
            val nameFromHeader = if (prefix.isEmpty()) rawName else "$prefix/$rawName"
            val name = pendingLongName ?: nameFromHeader
            pendingLongName = null

            when (typeflag) {
                'L' -> {
                    val nameBytes = ByteArray(size.toInt())
                    if (!readFully(input, nameBytes)) {
                        throw IOException("Unerwartetes EOF in GNU-Long-Name")
                    }
                    skipPadding(input, size)
                    pendingLongName = String(nameBytes).trimEnd(' ', 0.toChar())
                }
                '5' -> {
                    val dir = safeChild(canonicalDest, name) ?: continue
                    dir.mkdirs()
                    skipPadding(input, size)
                }
                '0', ' ' -> {
                    val outFile = safeChild(canonicalDest, name)
                    if (outFile == null) {
                        skipExactly(input, size)
                        skipPadding(input, size)
                        continue
                    }
                    outFile.parentFile?.mkdirs()
                    outFile.outputStream().use { out ->
                        var remaining = size
                        val buf = ByteArray(8192)
                        while (remaining > 0) {
                            val toRead = minOf(buf.size.toLong(), remaining).toInt()
                            val read = input.read(buf, 0, toRead)
                            if (read < 0) throw IOException("Unerwartetes EOF in $name")
                            out.write(buf, 0, read)
                            remaining -= read
                        }
                    }
                    skipPadding(input, size)
                }
                else -> {
                    skipExactly(input, size)
                    skipPadding(input, size)
                }
            }
        }
    }

    private fun safeChild(root: File, relPath: String): File? {
        if (relPath.isEmpty()) return null
        val sanitized = relPath.trimEnd('/')
        val candidate = File(root, sanitized).canonicalFile
        return if (candidate.path == root.path ||
            candidate.path.startsWith(root.path + File.separator)) candidate else null
    }

    private fun readString(buf: ByteArray, offset: Int, len: Int): String {
        var end = offset
        val limit = offset + len
        while (end < limit && buf[end] != 0.toByte()) end++
        return String(buf, offset, end - offset, Charsets.UTF_8)
    }

    private fun isAllZero(buf: ByteArray): Boolean {
        for (b in buf) if (b != 0.toByte()) return false
        return true
    }

    private fun readFully(input: InputStream, dst: ByteArray): Boolean {
        var read = 0
        while (read < dst.size) {
            val n = input.read(dst, read, dst.size - read)
            if (n < 0) return false
            if (n == 0) return false
            read += n
        }
        return true
    }

    private fun skipExactly(input: InputStream, n: Long) {
        var remaining = n
        val buf = ByteArray(4096)
        while (remaining > 0) {
            val toRead = minOf(buf.size.toLong(), remaining).toInt()
            val read = input.read(buf, 0, toRead)
            if (read < 0) throw IOException("Unerwartetes EOF beim Skip")
            remaining -= read
        }
    }

    private fun skipPadding(input: InputStream, size: Long) {
        val pad = ((BLOCK - (size % BLOCK)) % BLOCK).toInt()
        if (pad > 0) {
            val skip = ByteArray(pad)
            if (!readFully(input, skip)) throw IOException("EOF im Padding")
        }
    }

    private const val BLOCK = 512
}
