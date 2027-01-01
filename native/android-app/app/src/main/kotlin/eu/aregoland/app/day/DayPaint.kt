package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.local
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

    /**
     * The person's own colour row (0.1.42, `loadColorRow`): the stored row
     * cleaned by the core (`settings` `colorRow`), else its starting row —
     * the eight tones. Values are tone names or `#RRGGBB`.
     */
    fun row(): List<String> {
        val raw = core.local(COLOR_ROW_KEY)
        val parsed: Any? = raw?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() }
        val q = JSONObject().put("q", "colorRow")
        if (parsed != null) q.put("value", JSONObject.wrap(parsed)?.toString() ?: JSONObject.quote(parsed.toString()))
        val answer = runCatching { JSONTokener(core.query(CARD_APP, JSONObject().put("settings", q).toString())).nextValue() }.getOrNull()
        val list = (answer as? String)?.let { runCatching { org.json.JSONArray(it) }.getOrNull() } ?: return DEFAULT_ROW
        return (0 until list.length()).map { list.optString(it) }.filter { it.isNotEmpty() }.ifEmpty { DEFAULT_ROW }
    }

    /** The value as the colour field holds it (`toEventColor`): a tone name or `#RRGGBB`. */
    fun valueOf(stored: Any?): String {
        val text = when (stored) {
            null -> null
            is String -> JSONObject.quote(stored)
            else -> JSONObject.wrap(stored)?.toString()
        }
        val args = JSONObject().put("lower", (stored as? String)?.trim()?.lowercase() ?: "")
        if (text != null) args.put("stored", text)
        return (color("colorOf", args) as? JSONObject)?.optString("value")?.takeIf { it.isNotEmpty() } ?: FALLBACK_TONE
    }

    /**
     * How a colour is named (`shortColorName` / `readyName`, card 0 `colorFacts`
     * and `readyColors`): text keys with the one name inside. [Name.wrap] is the
     * key around the name („≈ {{name}}" for a free colour), null when the name
     * stands alone; the name itself is [Name.word] or [Name.of] around it.
     */
    data class Name(val wrap: String?, val of: String?, val word: String)

    @Synchronized
    fun name(value: String): Name {
        names[value]?.let { return it }
        val facts = color("colorFacts", JSONObject().put("value", value).put("upper", value.uppercase())) as? JSONObject
        val table = readyTable()
        val spec = facts?.let { table.optJSONObject(it.optInt("name"))?.optJSONObject("name") }
        val word = when {
            spec == null -> "common.colors.own"
            spec.has("tone") -> "common.color" + spec.optString("tone").replaceFirstChar { it.uppercase() }
            else -> spec.optString("word")
        }
        val n = Name(
            wrap = facts?.optString("short")?.takeIf { facts.has("short") && !facts.isNull("short") && it.isNotEmpty() },
            of = spec?.optString("of")?.takeIf { spec.has("of") && it.isNotEmpty() },
            word = word,
        )
        if (names.size >= MAX_CACHED) names.clear()
        names[value] = n
        return n
    }

    /** `hexOf` (card 0 `colorFacts`): the colour as `#RRGGBB`. */
    fun hexOf(value: String): String =
        (color("colorFacts", JSONObject().put("value", value).put("upper", value.uppercase())) as? JSONObject)?.optString("hex")?.takeIf { it.startsWith("#") } ?: value.takeIf { it.startsWith("#") } ?: "#000000"

    /** `colorSentence`: the key of „Farbe: {{name}}" / „Farbe: ähnlich wie {{name}}" (the name is [name] without its wrap). */
    fun sentenceKey(value: String): String =
        (color("colorFacts", JSONObject().put("value", value).put("upper", value.uppercase())) as? JSONObject)?.optString("sentence")?.takeIf { it.isNotEmpty() } ?: "common.colors.colorIs"

    /** One ready colour (`readyColors`): its value, hex, shade group, base word key and its name. */
    data class Ready(val value: String, val hex: String, val shade: String, val baseKey: String, val name: Name)

    /** The ready colours in the core's order. */
    fun ready(): List<Ready> {
        val t = readyTable()
        return (0 until t.length()).mapNotNull { t.optJSONObject(it) }.map { r ->
            val v = r.optString("value")
            Ready(v, r.optString("hex"), r.optString("shade"), r.optString("baseKey"), name(v))
        }
    }

    /** `normalizeHex`: a typed code as `#RRGGBB`, or null when it is none. */
    fun normalizeHex(raw: String): String? =
        (color("normalizeHex", JSONObject().put("raw", raw)) as? String)?.takeIf { it.startsWith("#") }

    /**
     * `saveColorRow` natively (card 0 `colorRow` `save`, 4477ld): the core
     * cleans the row and stores it under the one colour-row key. False when
     * the store did not take it. A new row is noted for the own devices, as
     * the web does it (`settings-sync.ts`).
     */
    fun saveRow(row: List<String>): Boolean = runCatching {
        val act = JSONObject().put("colorRow", JSONObject().put("op", "save").put("value", org.json.JSONArray(row).toString()))
        val stored = JSONTokener(core.act(CARD_APP, act.toString())).nextValue() as? String ?: return@runCatching false
        core.noteValue(POT_ROW, stored, ROW_STAMP_KEY)
        true
    }.getOrDefault(false)

    private val names = HashMap<String, Name>()
    private var table: org.json.JSONArray? = null
    private fun readyTable(): org.json.JSONArray =
        table ?: ((color("readyColors", JSONObject()) as? org.json.JSONArray) ?: org.json.JSONArray()).also { table = it }

    private fun color(ask: String, args: JSONObject): Any? = runCatching {
        val question = JSONObject().put("settings", JSONObject().put("q", "color").put("ask", ask).put("args", args.toString()))
        JSONTokener(core.query(CARD_APP, question.toString())).nextValue()
    }.getOrNull()

    internal companion object {
        const val MAX_CACHED = 1024
        const val FALLBACK_TONE = "blue"
        /** `COLOR_ROW_KEY` (event-colors.ts): the person's own colour row. */
        const val COLOR_ROW_KEY = "aregoland_calendar_color_row"
        /** The row as a value of the account (`settings-sync.ts`) and its stamp (`COLOR_ROW_SYNC_AT_KEY`). */
        const val POT_ROW = "setting_calendar_colors"
        const val ROW_STAMP_KEY = "aregoland_app_setting_at_calendar_colors"
        val DEFAULT_ROW = listOf("amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink")
    }
}
