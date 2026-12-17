package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The colour of an appointment as the web's `eventColorPaint` reads it
 * (card 0 0.1.42, `event-colors.ts`): card 0's colour part in the core says
 * what a stored colour IS — a palette tone (drawn as its solid with white
 * lettering) or a free colour (drawn as itself with the lettering the core
 * picks, black or white). The legacy forms (an old colour name, a gradient,
 * a hex without `#`) the core reads to their tone (`palette_tone`, 4477ha).
 * Every painted appointment asks, so each stored value is asked once.
 */
class DayPaint(private val core: AppCore) {
    /** What a pill is painted with. */
    sealed interface Paint {
        /** A palette tone by its name (`amber` … `pink`): its solid, white lettering. */
        data class Tone(val tone: String) : Paint

        /** A free colour: its own value (`0xRRGGBB`) and the lettering on it. */
        data class Free(val rgb: Int, val whiteInk: Boolean) : Paint
    }

    private val cache = HashMap<String, Paint>()

    /** The paint of a stored colour (`ev.color`; absent, null or any old form). */
    @Synchronized
    fun of(stored: Any?): Paint {
        val text = when (stored) {
            null -> null
            is String -> JSONObject.quote(stored)
            else -> JSONObject.wrap(stored)?.toString()
        }
        cache[text ?: ""]?.let { return it }
        if (cache.size >= MAX_CACHED) cache.clear()
        val args = JSONObject().put("lower", (stored as? String)?.trim()?.lowercase() ?: "")
        if (text != null) args.put("stored", text)
        val of = color("colorOf", args) as? JSONObject
        val value = of?.optString("value").orEmpty()
        val paint = if (of?.optBoolean("free") == true && value.startsWith("#")) {
            val ink = (color("ink", JSONObject().put("hex", value)) as? JSONObject)?.optString("ink")
            Paint.Free(value.drop(1).toIntOrNull(16) ?: 0, whiteInk = ink.equals("#FFFFFF", ignoreCase = true))
        } else {
            Paint.Tone(value.ifEmpty { FALLBACK_TONE })
        }
        cache[text ?: ""] = paint
        return paint
    }

    private fun color(ask: String, args: JSONObject): Any? = runCatching {
        val question = JSONObject().put("settings", JSONObject().put("q", "color").put("ask", ask).put("args", args.toString()))
        JSONTokener(core.query(CARD_APP, question.toString())).nextValue()
    }.getOrNull()

    private companion object {
        const val MAX_CACHED = 1024
        const val FALLBACK_TONE = "blue"
    }
}
