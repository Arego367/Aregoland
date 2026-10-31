package eu.aregoland.plugin.nativebridge

import java.io.ByteArrayOutputStream

/**
 * The checker of [CrashCauseLogic] (4177) — run from [CallGateLogicCheck]'s
 * `main` (task `pruefeAnrufTor`). Returns the number of misses.
 */
object CrashCauseLogicCheck {

    private var fehler = 0

    private fun pruefe(was: String, ist: Any?, soll: Any?) {
        if (ist == soll) {
            println("OK $was")
        } else {
            System.err.println("X $was\n  erwartet: $soll\n  bekommen: $ist")
            fehler++
        }
    }

    // ---- a tiny protobuf writer for a hand-made tombstone -------------------
    private fun varint(out: ByteArrayOutputStream, v: Long) {
        var x = v
        while (true) {
            if (x and 0x7fL.inv() == 0L) { out.write(x.toInt()); return }
            out.write(((x and 0x7f) or 0x80).toInt())
            x = x ushr 7
        }
    }
    private fun num(n: Int, v: Long) = ByteArrayOutputStream().also { varint(it, (n.toLong() shl 3)); varint(it, v) }.toByteArray()
    private fun msg(n: Int, body: ByteArray) = ByteArrayOutputStream().also {
        varint(it, (n.toLong() shl 3) or 2); varint(it, body.size.toLong()); it.write(body)
    }.toByteArray()
    private fun str(n: Int, s: String) = msg(n, s.toByteArray())
    private fun cat(vararg p: ByteArray) = ByteArrayOutputStream().also { o -> p.forEach { o.write(it) } }.toByteArray()

    private fun frame(file: String) = msg(4, cat(num(1, 0x1234), num(2, 0x7f001234), str(4, "secret_fn"), str(6, file)))
    private fun thread(id: Int, name: String, vararg files: String) =
        msg(16, cat(num(1, id.toLong()), msg(2, cat(num(1, id.toLong()), str(2, name), *files.map { frame(it) }.toTypedArray()))))

    private fun tomb(tid: Int, signal: String, vararg threads: ByteArray, abort: String = "abort message with Name Personal") = cat(
        num(1, 1), str(2, "samsung/a57/fingerprint"), num(5, 4242), num(6, tid.toLong()),
        msg(10, cat(num(1, 11), str(2, signal), num(3, 1), str(4, "SEGV_MAPERR"))),
        str(14, abort),
        *threads,
    )

    private class Kaputt(msg: String) : IllegalStateException(msg)

    fun run(): Int {
        fehler = 0

        // Java: class names and our frame, never the message.
        val inner = IllegalArgumentException("Max Mustermann 0151…")
        inner.stackTrace = arrayOf(
            StackTraceElement("android.webkit.WebViewClient", "onReceived", "W.java", 10),
            StackTraceElement("eu.aregoland.plugin.nativebridge.AregolandNativePlugin", "load", "A.kt", 541),
        )
        val outer = RuntimeException("geheim", inner)
        outer.stackTrace = arrayOf(StackTraceElement("android.os.Handler", "dispatchMessage", "H.java", 99))
        val zeile = CrashCauseLogic.javaLine(outer, true)
        pruefe("Java: Klasse, Grund, unser Rahmen, oben, Faden", zeile,
            "art=RuntimeException grund=IllegalArgumentException bei=AregolandNativePlugin.load:541 oben=WebViewClient.onReceived:10(android.webkit) faden=main")
        pruefe("Java: keine Nachricht", zeile.contains("Muster") || zeile.contains("geheim"), false)
        val fremd = Kaputt("x")
        fremd.stackTrace = arrayOf(StackTraceElement("org.chromium.Foo", "bar", null, -1))
        pruefe("Java: fremder Absturz im Nebenfaden", CrashCauseLogic.javaLine(fremd, false),
            "art=CrashCauseLogicCheck\$Kaputt bei=fremd oben=Foo.bar(org.chromium) faden=neben")
        val zyklus = RuntimeException("a")
        val zwei = RuntimeException("b", zyklus)
        zyklus.initCause(zwei)
        pruefe("Java: Ursachen-Kreis hängt nicht", CrashCauseLogic.javaLine(zyklus, true).startsWith("art=RuntimeException"), true)

        // Description words: a closed set.
        pruefe("Signal: Segmentation fault", CrashCauseLogic.signalWord("Segmentation fault"), "SIGSEGV")
        pruefe("Signal: Aborted", CrashCauseLogic.signalWord("Aborted"), "SIGABRT")
        pruefe("Signal: unbekannter Text", CrashCauseLogic.signalWord("Max sagt hallo"), "anders")
        pruefe("Signal: nichts", CrashCauseLogic.signalWord(null), "")
        pruefe("Java-Klasse aus Beschreibung", CrashCauseLogic.javaClassFromDescription("java.lang.IllegalStateException: Max war hier"), "IllegalStateException")
        pruefe("Java-Klasse: freier Text bleibt draußen", CrashCauseLogic.javaClassFromDescription("crash"), "")
        pruefe("Java-Klasse: Satz bleibt draußen", CrashCauseLogic.javaClassFromDescription("Max Mustermann Error"), "")

        // Tombstone: the crashing thread by tid, base names only, ours or not.
        val webview = tomb(
            77, "SIGSEGV",
            thread(5, "main", "/system/lib64/libc.so"),
            thread(77, "Chrome_InProcGp",
                "/vendor/lib64/egl/libGLESv2_mali.so",
                "/data/app/~~x==/com.google.android.trichromelibrary_6-y==/base.apk!libmonochrome_64.so",
                "/vendor/lib64/egl/libGLESv2_mali.so"),
        )
        pruefe("Tombstone: fremd (WebView/GPU)", CrashCauseLogic.tombstoneSummary(webview),
            " signal=SIGSEGV abbruch=anders faden=Chrome_InProcGp libs=libGLESv2_mali.so>libmonochrome_64.so unser=nein")
        val unser = tomb(9, "SIGABRT", thread(9, "tokio-runtime-w",
            "/apex/com.android.runtime/lib64/bionic/libc.so",
            "/data/app/~~a==/eu.aregoland.app-b==/lib/arm64/libapp_lib.so"))
        pruefe("Tombstone: unser Rust", CrashCauseLogic.tombstoneSummary(unser),
            " signal=SIGABRT abbruch=anders faden=tokio-runtime-w libs=libc.so>libapp_lib.so unser=ja")
        pruefe("Tombstone: keine Funktions-/Abbruchtexte", CrashCauseLogic.tombstoneSummary(unser).contains("secret") ||
            CrashCauseLogic.tombstoneSummary(unser).contains("Personal"), false)
        pruefe("Tombstone: abgeschnitten liest bis zum Schnitt",
            CrashCauseLogic.tombstoneSummary(webview.copyOf(webview.size - 5)).startsWith(" signal=SIGSEGV"), true)
        pruefe("Tombstone: falscher Signalname fällt weg", CrashCauseLogic.tombstoneSummary(tomb(1, "Max", thread(1, "x", "/a/libz.so"))),
            " abbruch=anders faden=x libs=libz.so unser=nein")
        val renderer = tomb(3, "SIGTRAP", thread(3, "main", "/data/app/~~x==/com.google.android.trichromelibrary_6-y==/base.apk!libmonochrome_64.so"),
            abort = "Render process (12345)'s crash wasn't handled by all associated  webviews, triggering application crash.")
        pruefe("Tombstone: unbehandelter Renderer-Tod", CrashCauseLogic.tombstoneSummary(renderer),
            " signal=SIGTRAP abbruch=renderer-unbehandelt faden=main libs=libmonochrome_64.so unser=nein")
        pruefe("Tombstone: leer", CrashCauseLogic.tombstoneSummary(ByteArray(0)), "")
        pruefe("Tombstone: Müll", CrashCauseLogic.tombstoneSummary(byteArrayOf(0x0f, 0x7f)).let { it == "" || it == " tombstone=unlesbar" }, true)

        return fehler
    }
}
