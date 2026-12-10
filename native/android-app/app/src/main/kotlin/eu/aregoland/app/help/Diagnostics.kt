package eu.aregoland.app.help

import android.content.Context
import android.os.Build
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.TimeZone

/**
 * The device-local diagnostics (card 2 2.3.6; cover 6097am) as the native app
 * reads them: every rule — the probes' switches, their rings, the repeat
 * counting, the shareable text — is the core's `diag` part (card 0 0.134.4),
 * the same the web's `diagnostics.ts` asks. This class only hands the core
 * what the platform knows: the development phase, the device's zone at the
 * instants a text shows, and the text's head (app state, shell, model).
 *
 * Iron line (2.3.6): local, nothing leaves the device by itself — a recording
 * goes out only when the person shares or copies it, taps „Jetzt senden", or,
 * in the development phase only, „Automatisch senden" stands on (6097aw; the
 * web's `diagnostics-auto-send.ts`). Both send the recordings' text to
 * `POST /support/diagnostics` over the session [send] (route, body as JSON
 * [name, value] pairs); the switch, the last send and what an answer means
 * are the core's (`autoOn`/`autoSet`/`autoLast`/`autoDue`/`autoSent`/`sentNow`).
 * Like the support message it goes to our own server, to no person.
 */
class Diagnostics(
    private val core: AppCore,
    private val shell: JSONObject,
    private val appState: String,
    /** The edition the report names: versionName plus the build's commit (the web's `version+git`). */
    private val version: String = "",
    /** One session call: route, body as [name, value] pairs → the answer; null where there is no session. */
    private val send: ((String, String) -> ServerAnswer)? = null,
) {

    /** Whether the probe [probe] records (off by default, on in the development phase until switched off). */
    fun enabled(probe: String): Boolean =
        ask(JSONObject().put("q", "enabled").put("phase", DEVELOPMENT_PHASE).put("probe", probe)) == true

    fun setEnabled(probe: String, on: Boolean) {
        act(JSONObject().put("op", "setEnabled").put("probe", probe).put("on", on))
    }

    /** The master switch: every probe and the call diagnostics on or off at once (nothing deleted, nothing sent). */
    fun setAll(on: Boolean) {
        act(JSONObject().put("op", "setAll").put("phase", DEVELOPMENT_PHASE).put("on", on))
        setCallOn(on)
    }

    /** `{on, total}` over the twelve probes and the call diagnostics, the thirteenth (the core's `summary`). */
    fun summary(): Pair<Int, Int> {
        val s = ask(JSONObject().put("q", "summary").put("phase", DEVELOPMENT_PHASE).put("call", callOn())) as? JSONObject
        return Pair(s?.optInt("on") ?: 0, s?.optInt("total") ?: (PROBES.size + 1))
    }

    // ── The call diagnostics (6097ax; the web's call-diagnostics.ts) ──────────
    // Their own recording beside the probes: the switch and the cut-off are the
    // core's (`callOn`/`callSet`/`callClear`), the ring is read through the
    // store door (`local`), its lines are the core's `lines`. The native app
    // places no calls yet, so the ring stays empty until its call code writes.

    /** Whether the call diagnostics record (off by default, on in the development phase until switched off). */
    fun callOn(): Boolean = ask(JSONObject().put("q", "callOn").put("phase", DEVELOPMENT_PHASE)) == true

    fun setCallOn(on: Boolean) {
        act(JSONObject().put("op", "callSet").put("phase", DEVELOPMENT_PHASE).put("on", on).put("at", System.currentTimeMillis()))
    }

    /** „Diagnose leeren": the call recording is gone from this device. */
    fun callClear() {
        act(JSONObject().put("op", "callClear").put("at", System.currentTimeMillis()))
    }

    /** The call recording's entries `{t, ev, d?}`, oldest first; with [since] those after it. */
    private fun callEntries(since: Long = 0): JSONArray {
        val raw = runCatching { core.local(CALL_KEY) }.getOrNull() ?: return JSONArray()
        val all = runCatching { JSONTokener(raw).nextValue() as? JSONArray }.getOrNull() ?: return JSONArray()
        if (since <= 0) return all
        val out = JSONArray()
        for (i in 0 until all.length()) {
            val e = all.optJSONObject(i) ?: continue
            if (e.optDouble("t", 0.0) > since) out.put(e)
        }
        return out
    }

    fun callCount(since: Long = 0): Int = callEntries(since).length()

    /** The call recording as the shareable text (`getCallDiagnosticsText`): its head, then the core's lines. */
    fun callText(since: Long = 0): String {
        val entries = callEntries(since)
        val now = System.currentTimeMillis()
        val clock = (ask(JSONObject().put("q", "clock").put("ms", now).put("zone", zone(JSONArray().put(now)))) as? JSONObject)?.optString("clockTime").orEmpty()
        val lines = mutableListOf(
            freshness(),
            "Aregoland — Anruf-Diagnose",
            "Stand der App: $appState",
            "Plattform: Android-Hülle ${shell.optString("versionName")} (Build ${shell.opt("versionCode")})",
        )
        shell.optString("deviceModel").takeIf { it.isNotEmpty() }?.let { lines += "Gerät: $it" }
        lines += "Erstellt: $clock  (${iso(now)})"
        lines += "Einträge: ${entries.length()}"
        lines += "──────────────────────────────"
        if (entries.length() == 0) {
            lines += "(noch keine Anruf-Ereignisse aufgezeichnet)"
            return lines.joinToString("\n")
        }
        val times = JSONArray()
        for (i in 0 until entries.length()) times.put(entries.optJSONObject(i)?.optDouble("t") ?: 0.0)
        val body = ask(JSONObject().put("q", "lines").put("entries", entries).put("zone", zone(times))) as? JSONArray ?: JSONArray()
        for (i in 0 until body.length()) lines += body.optString(i)
        return lines.joinToString("\n")
    }

    /** How many lines the probe holds — with [since] (epoch ms), those after it. */
    fun count(probe: String, since: Long? = null): Int =
        (ask(JSONObject().put("q", "count").put("probe", probe).apply { if (since != null) put("since", since) }) as? Number)?.toInt() ?: 0

    /** „Leeren": the probe's recording is gone from this device. */
    fun clear(probe: String) {
        act(JSONObject().put("op", "clear").put("probe", probe))
    }

    /** The probe's recording as the shareable text, headed with this app's state (the web's `getProbeText`). */
    fun text(probe: String, title: String, since: Long? = null): String {
        val times = ask(JSONObject().put("q", "times").put("probe", probe).apply { if (since != null) put("since", since) }) as? JSONArray ?: JSONArray()
        return ask(
            JSONObject()
                .put("q", "text")
                .put("probe", probe)
                .put("title", title)
                .apply { if (since != null) put("since", since) }
                .put("header", header())
                .put("zone", zone(times)),
        ) as? String ?: ""
    }

    /** How many entries all recordings hold together — with [since], those after it (`supportDiagnosticsCount`). */
    fun reportCount(since: Long = 0): Int {
        var n = callCount(since)
        for (p in PROBES) n += count(p, since)
        return n
    }

    /**
     * Every recording with entries, one after the other, under the fixed
     * German headings (3630k), or "" when there is none; over
     * [REPORT_MAX] the oldest part is cut and the first line says so
     * (`buildSupportDiagnostics`) — the call diagnostics first.
     */
    fun reportText(since: Long = 0): String {
        val parts = mutableListOf<String>()
        if (callCount(since) > 0) parts += callText(since)
        parts += PROBES.filter { count(it, since) > 0 }.map { text(it, REPORT_TITLE_DE.getValue(it), since) }
        val all = parts.joinToString("\n\n")
        if (all.length <= REPORT_MAX) return all
        val mark = "(gekürzt: der älteste Teil passte nicht mehr)\n"
        return mark + all.substring(all.length - (REPORT_MAX - mark.length))
    }

    /** „Automatisch senden": only in the development phase; there on unless the person switched it off. */
    fun autoOn(): Boolean = ask(JSONObject().put("q", "autoOn").put("phase", DEVELOPMENT_PHASE)) == true

    fun setAuto(on: Boolean) {
        act(JSONObject().put("op", "autoSet").put("on", on))
    }

    /** When the last send arrived (epoch ms), automatic or „Jetzt senden", or null. */
    fun autoLast(): Long? = (ask(JSONObject().put("q", "autoLast")) as? Number)?.toLong()

    /**
     * „Jetzt senden": everything the recordings hold, at once, in any phase —
     * the person's own tap. One of sent, nothing, no-session, too-often,
     * failed (the web's `SendNowOutcome`). Blocking: call it off the main thread.
     */
    fun sendNow(now: Long = System.currentTimeMillis()): String = synchronized(sending) {
        if (reportCount(0) == 0) return "nothing"
        val sent = post(0, manual = true) ?: return "no-session"
        (act(JSONObject().put("op", "sentNow").put("at", now).put("ok", sent.first).put("error", sent.second ?: JSONObject.NULL)) as? String) ?: "failed"
    }

    /**
     * One look of the daily send (`diagnosticsAutoSendTick`): sends when the
     * switch is on, a day has passed since the last send, a session stands and
     * something new was recorded. Blocking: call it off the main thread.
     */
    fun autoTick(now: Long = System.currentTimeMillis()): String = synchronized(sending) {
        val due = ask(JSONObject().put("q", "autoDue").put("phase", DEVELOPMENT_PHASE).put("now", now)) as? JSONObject ?: return "off"
        due.optString("outcome").takeIf { it.isNotEmpty() }?.let { return it }
        val since = due.optLong("since", 0)
        if (send == null) return "no-session"
        if (reportCount(since) == 0) return "nothing-new"
        val sent = post(since, manual = false) ?: return "no-session"
        (act(JSONObject().put("op", "autoSent").put("at", now).put("ok", sent.first).put("error", sent.second ?: JSONObject.NULL)) as? String) ?: "failed"
    }

    private val sending = Any()

    /** One POST over the session: (ok, the server's error) — null when there is no session. */
    private fun post(since: Long, manual: Boolean): Pair<Boolean, Any?>? {
        val line = send ?: return null
        val body = JSONArray()
            .put(JSONArray().put("diagnostics").put(reportText(since)))
            .put(JSONArray().put("version").put(version))
            .put(JSONArray().put("platform").put(PLATFORM))
            .put(JSONArray().put("locale").put(java.util.Locale.getDefault().toLanguageTag()))
            .toString()
        val answer = try {
            line(if (manual) ROUTE_MANUAL else ROUTE_AUTO, body)
        } catch (f: CoreFault.Refused) {
            return if (f.message?.contains("session") == true) null else Pair(false, null)
        } catch (_: Throwable) {
            return Pair(false, null)
        }
        val error = runCatching { (JSONTokener(answer.body).nextValue() as? JSONObject)?.opt("error").orNull() }.getOrNull()
        return Pair(answer.status.toInt() in 200..299, error)
    }

    /** The head the core writes above the lines: freshness, app state, shell, model. */
    private fun header(): JSONObject = JSONObject()
        .put("freshness", freshness())
        .put("appState", appState)
        .put("shell", shell)
        .put("nativeShell", true)
        .put("pcShell", JSONObject.NULL)
        .put("heap", JSONObject.NULL)
        .put("driven", false)

    /** „App-Stand: …" — the core's version line for this build; the newest build is not known here. */
    private fun freshness(): String = runCatching {
        core.ask(
            CARD_APP,
            "version",
            JSONObject()
                .put("q", "line")
                .put("shell", JSONObject().put("platform", "android").put("versionCode", shell.opt("versionCode")).put("applicationId", shell.opt("applicationId")))
                .put("pc", JSONObject.NULL)
                .put("apple", false)
                .put("latest", JSONObject.NULL)
                .put("local", "unknown")
                .put("server", JSONObject.NULL)
                .put("ready", false)
                .put("localAt", JSONObject.NULL)
                .put("serverAt", JSONObject.NULL),
        ) as? String
    }.getOrNull() ?: ""

    // ── What the native app writes into the probes (6097ay) ─────────────────
    // The line's form is the core's (`log`, `routeRequest`, `routeFailed`); an
    // action that recorded a line answers `write`, and the ring is stored at
    // once (`flush`) — native lines are few, the web batches them by 250 ms.

    /** One line in [probe]: event [ev] and its [detail] (nothing when the probe is off). */
    fun log(probe: String, ev: String, detail: String? = null) {
        written(probe, act(JSONObject().put("op", "log").put("phase", DEVELOPMENT_PHASE).put("probe", probe).put("ev", ev).put("detail", detail ?: JSONObject.NULL)))
    }

    /** The network probe: route [route] of the table answered [status] from [host] after [ms]. */
    fun request(route: String, host: String, status: Int, sent: Int, ms: Long, refusal: Any?) {
        written("network", act(JSONObject().put("op", "routeRequest").put("phase", DEVELOPMENT_PHASE).put("route", route).put("host", host)
            .put("status", status).put("sent", sent).put("ms", ms).put("refusal", refusal ?: JSONObject.NULL)))
    }

    /** The network probe: route [route] failed on the way with [error]. */
    fun requestFailed(route: String, host: String, error: String) {
        written("network", act(JSONObject().put("op", "routeFailed").put("phase", DEVELOPMENT_PHASE).put("route", route).put("host", host).put("error", error)))
    }

    private fun written(probe: String, done: Any?) {
        if ((done as? JSONObject)?.optBoolean("write") == true) act(JSONObject().put("op", "flush").put("probe", probe))
    }

    private fun ask(q: JSONObject): Any? = runCatching { core.ask(CARD_APP, "diag", q).orNull() }.getOrNull()

    private fun act(a: JSONObject): Any? = runCatching {
        val done = JSONTokener(core.act(CARD_APP, JSONObject().put("diag", a).toString())).nextValue() as? JSONObject
        done?.opt("ret").orNull()
    }.getOrNull()

    companion object {
        /**
         * The development phase (2166) — the web's `DEVELOPMENT_PHASE`
         * (`src/app/lib/development-phase.ts`); both end together (card 2.3.6).
         */
        const val DEVELOPMENT_PHASE = true

        /** The probes in the web's order (`DIAG_PROBES`): the error probes, then the transparency ones from [TRANSPARENCY_FROM]. */
        val PROBES = listOf("connection", "delivery", "push", "sync", "day", "guardian", "chat", "cloud", "discover", "network", "sensors", "speed")
        const val TRANSPARENCY_FROM = "chat"

        /** The fixed German report headings (`REPORT_TITLE_DE`, 3630k). */
        val REPORT_TITLE_DE = mapOf(
            "connection" to "Verbindung",
            "delivery" to "Zustellung",
            "push" to "Push-Zustellung",
            "sync" to "Geräte-Abgleich",
            "day" to "Alltag",
            "guardian" to "Verwalter-Brücke",
            "chat" to "Chat-Versand",
            "cloud" to "Wolke-Sicherung",
            "discover" to "Welt & Entdecken",
            "network" to "Server- & Netz-Anfragen",
            "sensors" to "Sensor-Zugriffe",
            "speed" to "Ladezeiten",
        )

        /** The most characters that go (`SUPPORT_DIAG_MAX`, signaling-server/support-intake.js). */
        const val REPORT_MAX = 500_000

        /** How often an open app asks whether the day is over, and the first look after the start (the web's timers). */
        const val AUTO_CHECK_EVERY_MS = 60 * 60_000L
        const val AUTO_FIRST_CHECK_MS = 2 * 60_000L

        private const val CALL_KEY = "aregoland_call_diag"

        /** The instant as JS `toISOString` writes it (minSdk 24: no java.time). */
        private fun iso(ms: Long): String =
            java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.ROOT)
                .apply { timeZone = TimeZone.getTimeZone("UTC") }
                .format(java.util.Date(ms))
        private const val ROUTE_AUTO = "support-diagnostics"
        private const val ROUTE_MANUAL = "support-diagnostics-manual"
        private const val PLATFORM = "Android"

        /** `[instant ms, getTimezoneOffset() minutes]` for each instant — the web's `deviceZone`. */
        fun zone(instants: JSONArray): JSONArray {
            val tz = TimeZone.getDefault()
            val out = JSONArray()
            for (i in 0 until instants.length()) {
                val t = instants.optDouble(i)
                if (t.isNaN() || t.isInfinite()) continue
                out.put(JSONArray().put(t.toLong()).put(-tz.getOffset(t.toLong()) / 60_000))
            }
            return out
        }

        fun of(context: Context, core: AppCore, send: ((String, String) -> ServerAnswer)? = null): Diagnostics {
            val info = runCatching { context.packageManager.getPackageInfo(context.packageName, 0) }.getOrNull()
            @Suppress("DEPRECATION")
            val code = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong() }
            val shell = JSONObject()
                .put("platform", "android")
                .put("versionName", info?.versionName ?: JSONObject.NULL)
                .put("versionCode", code ?: JSONObject.NULL)
                .put("applicationId", context.packageName)
                .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
            val commit = runCatching { context.getString(eu.aregoland.app.R.string.aregoland_build_commit) }.getOrDefault("")
            val version = listOf(info?.versionName.orEmpty(), commit).filter { it.isNotEmpty() }.joinToString("+")
            return Diagnostics(core, shell, info?.versionName ?: "unbekannt", version, send)
        }
    }
}
