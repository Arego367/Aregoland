package eu.aregoland.app.help

import android.content.Context
import android.os.Build
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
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
 * goes out only when the person shares or copies it.
 */
class Diagnostics(private val core: AppCore, private val shell: JSONObject, private val appState: String) {

    /** Whether the probe [probe] records (off by default, on in the development phase until switched off). */
    fun enabled(probe: String): Boolean =
        ask(JSONObject().put("q", "enabled").put("phase", DEVELOPMENT_PHASE).put("probe", probe)) == true

    fun setEnabled(probe: String, on: Boolean) {
        act(JSONObject().put("op", "setEnabled").put("probe", probe).put("on", on))
    }

    /** The master switch: every probe on or off at once (nothing deleted, nothing sent). */
    fun setAll(on: Boolean) {
        act(JSONObject().put("op", "setAll").put("phase", DEVELOPMENT_PHASE).put("on", on))
    }

    /** How many lines the probe holds. */
    fun count(probe: String): Int =
        (ask(JSONObject().put("q", "count").put("probe", probe)) as? Number)?.toInt() ?: 0

    /** „Leeren": the probe's recording is gone from this device. */
    fun clear(probe: String) {
        act(JSONObject().put("op", "clear").put("probe", probe))
    }

    /** The probe's recording as the shareable text, headed with this app's state (the web's `getProbeText`). */
    fun text(probe: String, title: String): String {
        val times = ask(JSONObject().put("q", "times").put("probe", probe)) as? JSONArray ?: JSONArray()
        return ask(
            JSONObject()
                .put("q", "text")
                .put("probe", probe)
                .put("title", title)
                .put("header", header())
                .put("zone", zone(times)),
        ) as? String ?: ""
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

        fun of(context: Context, core: AppCore): Diagnostics {
            val info = runCatching { context.packageManager.getPackageInfo(context.packageName, 0) }.getOrNull()
            @Suppress("DEPRECATION")
            val code = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong() }
            val shell = JSONObject()
                .put("platform", "android")
                .put("versionName", info?.versionName ?: JSONObject.NULL)
                .put("versionCode", code ?: JSONObject.NULL)
                .put("applicationId", context.packageName)
                .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
            return Diagnostics(core, shell, info?.versionName ?: "unbekannt")
        }
    }
}
