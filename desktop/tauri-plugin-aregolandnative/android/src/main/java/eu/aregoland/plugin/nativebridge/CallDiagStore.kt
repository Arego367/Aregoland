package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * Persistenter Anruf-Diagnose-Mitschnitt der NATIVEN Schicht (Aufgabe 558m).
 *
 * WARUM eigener Speicher statt der JS-Diagnose (call-diagnostics.ts): Der eigentliche
 * Bug zeigt sich am GESPERRTEN/GESCHLOSSENEN Gerät — genau dann ist die WebView
 * eingefroren oder tot. Die JS-Diagnose protokolliert nur, was die WebView selbst
 * sieht; und der native Re-Zustell-Puffer (AregolandNativePlugin.pendingCallEvents)
 * verwirft Ereignisse nach 40 s (TTL). Aras' erster Mitschnitt (558) enthielt darum
 * KEINE einzige native Zeile vom Sperrbildschirm-Annehmen — die Phase, in der es
 * hängt, war unsichtbar.
 *
 * Dieser Speicher liegt in SharedPreferences und überlebt eine tote/neu ladende
 * WebView UNABHÄNGIG von jeder TTL. Jeder native Anruf-Schritt (Push angekommen,
 * Benachrichtigung gezeigt, „Annehmen" verarbeitet, Gerät gesperrt?, Vordergrund-
 * Dienst gestartet, callAccepted gefeuert/gepuffert) schreibt hier eine
 * zeitgestempelte Zeile. Beim nächsten Öffnen der App reicht die Hülle den ganzen
 * Mitschnitt per Plugin-Ereignis `callNativeDiag` an die WebView, die ihn in die
 * teilbare Diagnose einsortiert (nach Zeitstempel, gemeinsame Epoch-ms-Uhr).
 *
 * EISERNE REGEL unberührt: rein gerätelokal, KEIN Server-Verkehr. Inhaltsfrei —
 * protokolliert werden Phasen/Zustände + gekürzte (opake) Raum-IDs, nie Inhalte.
 *
 * 4998: the store follows the same switch as the JS call diagnostics
 * (Hilfe → Diagnose). The page mirrors it here (`set_call_diag`) at every start
 * and on every change; until it has said "on" nothing is written, and "off"
 * empties the ring at once. Without that the store recorded every call on every
 * device while the switch stood off (privacy round 4997).
 */
object CallDiagStore {
    private const val PREFS = "aregoland_call_diag_native"
    private const val KEY = "entries"
    // Ringpuffer-Obergrenze: deckt mehrere Anrufe ab, hält die Preferences klein.
    private const val MAX = 120
    // 4998: the mirrored diagnostics switch; absent = off (the page has not said "on").
    private const val ON_KEY = "on"

    /**
     * 5406j: who hands a new line to a live page at once. The store went to the
     * page only on a drain (start, back to visible) — with the app in front the
     * whole time, `fcm:push`/`fcm:call-stale` never reached „Anruf-Diagnose".
     * Set by the plugin / the Kotlin shell; it decides whether a page listens.
     */
    @Volatile
    var onWritten: ((String) -> Unit)? = null
    private val main by lazy { Handler(Looper.getMainLooper()) }
    @Volatile
    private var handOverPending = false
    /** Lines written within this window go to the page in one hand-over. */
    private const val HAND_OVER_DELAY_MS = 300L

    private fun scheduleHandOver(ctx: Context) {
        if (onWritten == null || handOverPending) return
        handOverPending = true
        val app = ctx.applicationContext
        main.postDelayed({
            handOverPending = false
            try { onWritten?.invoke(readJson(app)) } catch (_: Throwable) {}
        }, HAND_OVER_DELAY_MS)
    }

    /**
     * 5406j: the test app also writes each line to logcat (`AregoCallDiag`), like
     * the page's lines (`AregoPage call …`, 5104) — the store app does not: the
     * system log is not emptied with the switch.
     */
    private fun isTestApp(ctx: Context): Boolean = ctx.packageName.endsWith(".test")

    /** 4998: is the call diagnostics switch on (as last mirrored by the page)? */
    @Synchronized
    fun isEnabled(ctx: Context): Boolean =
        try {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ON_KEY, false)
        } catch (_: Throwable) {
            false
        }

    /**
     * 4998: mirror the page's call diagnostics switch. Off also empties the ring —
     * what was recorded while it was on does not stay behind once it is off.
     */
    @Synchronized
    fun setEnabled(ctx: Context, on: Boolean) {
        try {
            val edit = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ON_KEY, on)
            if (!on) edit.remove(KEY)
            edit.apply()
        } catch (_: Throwable) {
        }
    }

    /**
     * Eine native Anruf-Phase protokollieren (zeitgestempelt, Epoch-ms wie JS Date.now()).
     * 4998: only while the diagnostics switch is on ([setEnabled]).
     * 4177: [sync] schreibt sofort (commit) — für die Zeile eines Absturzes, nach der
     * der Prozess endet, bevor ein apply() auf der Platte stünde.
     */
    @Synchronized
    fun log(ctx: Context, ev: String, detail: String? = null, sync: Boolean = false) {
        try {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            // 4998: switch off (or never mirrored) = nothing is recorded.
            if (!prefs.getBoolean(ON_KEY, false)) return
            val arr = JSONArray(prefs.getString(KEY, "[]") ?: "[]")
            val entry = JSONObject()
                .put("t", System.currentTimeMillis())
                .put("ev", ev)
            if (!detail.isNullOrEmpty()) entry.put("d", detail)
            arr.put(entry)
            val out = if (arr.length() > MAX) {
                val trimmed = JSONArray()
                for (i in (arr.length() - MAX) until arr.length()) trimmed.put(arr.get(i))
                trimmed
            } else {
                arr
            }
            val edit = prefs.edit().putString(KEY, out.toString())
            if (sync) edit.commit() else edit.apply()
            if (isTestApp(ctx)) Log.i("AregoCallDiag", if (detail.isNullOrEmpty()) ev else "$ev $detail")
            scheduleHandOver(ctx)
        } catch (_: Throwable) {
            // Diagnose ist best-effort — nie den Anruf-Pfad an einem Log-Fehler scheitern lassen.
        }
    }

    /** Gekürzte (opake) Raum-/Geräte-ID für die inhaltsfreie Diagnose. */
    fun shortId(id: String?): String {
        if (id.isNullOrEmpty()) return "—"
        return if (id.length > 12) "${id.substring(0, 12)}…" else id
    }

    /** Den ganzen Mitschnitt als JSON-Array-String (für die Übergabe an die WebView). */
    @Synchronized
    fun readJson(ctx: Context): String =
        try {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]") ?: "[]"
        } catch (_: Throwable) {
            "[]"
        }

    /** Mitschnitt leeren (nicht zwingend nötig — der Ringpuffer begrenzt sich selbst). */
    @Synchronized
    fun clear(ctx: Context) {
        try {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply()
        } catch (_: Throwable) {
        }
    }
}
