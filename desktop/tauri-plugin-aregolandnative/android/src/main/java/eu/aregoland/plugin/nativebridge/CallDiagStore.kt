package eu.aregoland.plugin.nativebridge

import android.content.Context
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
 */
object CallDiagStore {
    private const val PREFS = "aregoland_call_diag_native"
    private const val KEY = "entries"
    // Ringpuffer-Obergrenze: deckt mehrere Anrufe ab, hält die Preferences klein.
    private const val MAX = 120

    /**
     * Eine native Anruf-Phase protokollieren (zeitgestempelt, Epoch-ms wie JS Date.now()).
     * 4177: [sync] schreibt sofort (commit) — für die Zeile eines Absturzes, nach der
     * der Prozess endet, bevor ein apply() auf der Platte stünde.
     */
    @Synchronized
    fun log(ctx: Context, ev: String, detail: String? = null, sync: Boolean = false) {
        try {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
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
