package eu.aregoland.plugin.nativebridge

/**
 * 4177: the cause of a crashed app process, as a few closed words for the
 * native diagnosis — never app text, never an exception message, never a path.
 *
 * #154 (28.10.2026) showed `ende=absturz-nativ` and `ende=absturz` back to back
 * and nothing more: whether the crash was ours (Kotlin, our Rust library) or
 * someone else's (the system WebView, the GPU driver) stayed unreadable.
 *
 * Pure JVM (no android.*), so [CrashCauseLogicCheck] runs it in the build.
 * What it reads:
 *  - a Java crash: the class names of the throwable and its root cause, the
 *    first frame of our own package and the top frame — class and method
 *    names of code, no message;
 *  - a native crash: the signal from the tombstone Android keeps (API 31+,
 *    a protobuf, tombstone.proto in AOSP debuggerd), the crashing thread's
 *    name and the library file names of its top frames (base names only),
 *    plus whether any of those frames lies in our own APK.
 * Every word passes [clean]: only [A-Za-z0-9._$:+-], cut short.
 */
object CrashCauseLogic {

    /** Our own code: the plugin, the shell and the app id all live under it. */
    const val OWN_PREFIX = "eu.aregoland"

    /** The most a tombstone is read; it can carry memory dumps and log buffers. */
    const val MAX_TOMBSTONE_BYTES = 4 * 1024 * 1024

    private const val MAX_WORD = 60
    private const val MAX_LIBS = 4
    private const val MAX_FRAMES = 8

    /** Only code-shaped characters, cut to [max]. Empty when nothing is left. */
    fun clean(word: String?, max: Int = MAX_WORD): String {
        if (word.isNullOrEmpty()) return ""
        val sb = StringBuilder()
        for (c in word) {
            if (sb.length >= max) break
            if (c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c == '.' || c == '_' ||
                c == '$' || c == ':' || c == '+' || c == '-'
            ) sb.append(c)
        }
        return sb.toString()
    }

    private fun simpleName(className: String): String = className.substringAfterLast('.')

    private fun frameWord(e: StackTraceElement): String {
        val line = if (e.lineNumber > 0) ":${e.lineNumber}" else ""
        return clean("${simpleName(e.className)}.${e.methodName}$line")
    }

    /**
     * One line for an uncaught Java/Kotlin throwable:
     * `art=<Class> [grund=<RootClass>] bei=<OurClass.method:line>|bei=fremd oben=<Class.method> faden=main|neben`.
     */
    fun javaLine(t: Throwable, mainThread: Boolean): String {
        val chain = ArrayList<Throwable>()
        var cur: Throwable? = t
        while (cur != null && chain.size < MAX_FRAMES && chain.none { it === cur }) {
            chain.add(cur)
            cur = cur.cause
        }
        val root = chain.last()
        val own = chain.asSequence()
            .flatMap { it.stackTrace.asSequence() }
            .firstOrNull { it.className.startsWith(OWN_PREFIX) }
        val top = root.stackTrace.firstOrNull()
        val parts = ArrayList<String>()
        parts.add("art=${clean(simpleName(t.javaClass.name))}")
        if (root !== t) parts.add("grund=${clean(simpleName(root.javaClass.name))}")
        parts.add(if (own != null) "bei=${frameWord(own)}" else "bei=fremd")
        if (top != null && top != own) {
            val pkg = clean(top.className.substringBeforeLast('.', ""), 30)
            parts.add("oben=${frameWord(top)}" + if (pkg.isNotEmpty()) "($pkg)" else "")
        }
        parts.add("faden=${if (mainThread) "main" else "neben"}")
        return parts.joinToString(" ")
    }

    /**
     * The signal word of a native crash from ApplicationExitInfo.getDescription
     * (strsignal text such as „Segmentation fault") — a closed set.
     */
    fun signalWord(description: String?): String {
        val d = description?.lowercase() ?: return ""
        return when {
            "segmentation" in d || "sigsegv" in d -> "SIGSEGV"
            "abort" in d || "sigabrt" in d -> "SIGABRT"
            "bus error" in d || "sigbus" in d -> "SIGBUS"
            "illegal instruction" in d || "sigill" in d -> "SIGILL"
            "floating point" in d || "sigfpe" in d -> "SIGFPE"
            "trap" in d || "sigtrap" in d -> "SIGTRAP"
            "bad system call" in d || "sigsys" in d -> "SIGSYS"
            "killed" in d || "sigkill" in d -> "SIGKILL"
            d.isBlank() -> ""
            else -> "anders"
        }
    }

    /**
     * For a Java crash Android sometimes puts `<exception class>[: message]` in
     * the description. Only a class-shaped name ending in Exception/Error is
     * taken (its simple name); the message never.
     */
    fun javaClassFromDescription(description: String?): String {
        val head = description?.substringBefore(':')?.trim() ?: return ""
        if (!Regex("[A-Za-z_][\\w$]*(\\.[A-Za-z_][\\w$]*)+").matches(head)) return ""
        val simple = simpleName(head)
        if (!(simple.endsWith("Exception") || simple.endsWith("Error"))) return ""
        return clean(simple)
    }

    // ---- tombstone.proto, just the fields read here -------------------------
    // Tombstone: tid = 6, signal_info = 10 (Signal: name = 2), abort_message = 14, threads = 16
    //   (map<uint32, Thread>: key = 1, value = 2).
    // Thread: id = 1, name = 2, current_backtrace = 4 (BacktraceFrame: file_name = 6).

    private class Field(val num: Int, val wire: Int, val value: Long, val off: Int, val len: Int)

    private class Reader(val b: ByteArray, var p: Int, val end: Int) {
        fun varint(): Long {
            var r = 0L
            var s = 0
            while (p < end) {
                val x = b[p++].toInt() and 0xff
                r = r or ((x and 0x7f).toLong() shl s)
                if (x and 0x80 == 0) return r
                s += 7
                if (s > 63) throw IllegalArgumentException("varint")
            }
            throw IllegalArgumentException("end")
        }

        fun next(): Field? {
            if (p >= end) return null
            val key = varint()
            val num = (key ushr 3).toInt()
            return when (val wire = (key and 7).toInt()) {
                0 -> Field(num, wire, varint(), 0, 0)
                1 -> { need(8); p += 8; Field(num, wire, 0, p - 8, 8) }
                5 -> { need(4); p += 4; Field(num, wire, 0, p - 4, 4) }
                2 -> {
                    val len = varint()
                    if (len < 0 || len > end - p) throw IllegalArgumentException("len")
                    val off = p
                    p += len.toInt()
                    Field(num, wire, 0, off, len.toInt())
                }
                else -> throw IllegalArgumentException("wire")
            }
        }

        private fun need(n: Int) {
            if (end - p < n) throw IllegalArgumentException("end")
        }
    }

    private fun fields(b: ByteArray, off: Int, len: Int): List<Field> {
        val out = ArrayList<Field>()
        val r = Reader(b, off, off + len)
        // A tombstone cut at MAX_TOMBSTONE_BYTES: keep what stood before the cut.
        try {
            while (true) out.add(r.next() ?: break)
        } catch (_: IllegalArgumentException) {
        }
        return out
    }

    private fun text(b: ByteArray, f: Field): String = String(b, f.off, f.len, Charsets.UTF_8)

    /**
     * ` signal=SIGSEGV [abbruch=renderer-unbehandelt|anders] faden=<thread>
     * libs=<a.so>><b.so> unser=ja|nein` from a tombstone; empty when it cannot be read. `unser=ja` when a frame of the
     * crashing thread lies in our own APK (its path names [OWN_PREFIX]).
     */
    fun tombstoneSummary(bytes: ByteArray?): String {
        if (bytes == null || bytes.isEmpty()) return ""
        return try {
            val top = fields(bytes, 0, bytes.size)
            val tid = top.firstOrNull { it.num == 6 && it.wire == 0 }?.value?.toInt()
            val parts = ArrayList<String>()
            top.firstOrNull { it.num == 10 && it.wire == 2 }?.let { sig ->
                val name = fields(bytes, sig.off, sig.len).firstOrNull { it.num == 2 && it.wire == 2 }
                    ?.let { text(bytes, it) } ?: ""
                if (Regex("SIG[A-Z0-9]{2,8}").matches(name)) parts.add("signal=$name")
            }
            // The abort text itself never leaves; only which kind it was. The
            // WebView ends the app when no view handled a dead renderer
            // („Render process (N)'s crash wasn't handled by all associated
            // webviews, triggering application crash") — the Tauri build has no
            // onRenderProcessGone of its own (card 4, 3536m).
            top.firstOrNull { it.num == 14 && it.wire == 2 }?.let { ab ->
                val t = text(bytes, ab)
                if (t.isNotBlank()) {
                    parts.add(if ("Render process" in t || "crash wasn't handled" in t) "abbruch=renderer-unbehandelt" else "abbruch=anders")
                }
            }
            // The crashing thread: the map entry whose thread id is the tid; else the first.
            val threads = top.filter { it.num == 16 && it.wire == 2 }.mapNotNull { entry ->
                fields(bytes, entry.off, entry.len).firstOrNull { it.num == 2 && it.wire == 2 }
            }
            val thread = threads.firstOrNull { t ->
                fields(bytes, t.off, t.len).any { it.num == 1 && it.wire == 0 && it.value.toInt() == tid }
            } ?: threads.firstOrNull()
            if (thread != null) {
                val tf = fields(bytes, thread.off, thread.len)
                tf.firstOrNull { it.num == 2 && it.wire == 2 }?.let {
                    val name = clean(text(bytes, it), 24)
                    if (name.isNotEmpty()) parts.add("faden=$name")
                }
                val paths = tf.filter { it.num == 4 && it.wire == 2 }.take(MAX_FRAMES).mapNotNull { frame ->
                    fields(bytes, frame.off, frame.len).firstOrNull { it.num == 6 && it.wire == 2 }
                        ?.let { text(bytes, it) }?.takeIf { it.isNotEmpty() }
                }
                val libs = paths.map { clean(it.substringAfterLast('/').substringAfterLast('!'), 40) }
                    .filter { it.isNotEmpty() }.distinct().take(MAX_LIBS)
                if (libs.isNotEmpty()) parts.add("libs=${libs.joinToString(">")}")
                if (paths.isNotEmpty()) parts.add("unser=${if (paths.any { "/$OWN_PREFIX" in it }) "ja" else "nein"}")
            }
            if (parts.isEmpty()) "" else " " + parts.joinToString(" ")
        } catch (_: Throwable) {
            " tombstone=unlesbar"
        }
    }
}
