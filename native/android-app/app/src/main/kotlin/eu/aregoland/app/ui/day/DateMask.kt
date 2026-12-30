package eu.aregoland.app.ui.day

import android.icu.text.DateTimePatternGenerator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import eu.aregoland.app.day.DayDates
import eu.aregoland.app.ui.appFormatLocale
import java.util.Locale

/**
 * How a date is typed and shown in the app language (0 App Module.md 0.1.37;
 * the web's `date-field-format.ts`): the order of day, month and year and what
 * stands between them, as the platform's language data says it and no table of
 * our own. The value stays `YYYY-MM-DD`.
 */
internal class DateMask private constructor(
    /** `d`, `M` and `y` in the language's order. */
    val order: List<Char>,
    val separator: String,
) {
    /** „30.12.2026", „12/30/2026" of `2026-12-30`; empty for no date. */
    fun shown(iso: String): String {
        if (!isDate(iso)) return ""
        val (y, m, d) = iso.split("-")
        return order.joinToString(separator) { if (it == 'y') y else if (it == 'M') m else d }
    }

    /** `maskDateInput`: the typed digits in groups, a separator only between filled ones. */
    fun typed(raw: String): String {
        val ds = digits(raw)
        val groups = ArrayList<String>(3)
        var at = 0
        for (part in order) {
            if (at >= ds.length) break
            val end = minOf(ds.length, at + lengthOf(part))
            groups.add(ds.substring(at, end))
            at = end
        }
        return groups.joinToString(separator)
    }

    /** [typed] in the field: the mark stays behind the digit it stood behind. */
    fun typed(raw: TextFieldValue): TextFieldValue {
        val text = typed(raw.text)
        val before = digits(raw.text.take(raw.selection.end)).length
        var at = 0
        var seen = 0
        while (at < text.length && seen < before) {
            if (text[at].isDigit()) seen++
            at++
        }
        return TextFieldValue(text, TextRange(at))
    }

    /** `parseLocalDate`: the date once all eight digits stand, null for none or one the month does not have. */
    fun iso(text: String): String? {
        val ds = digits(text)
        if (ds.length != 8) return null
        var at = 0
        val of = order.associateWith { part -> ds.substring(at, at + lengthOf(part)).also { at += it.length } }
        val m = of.getValue('M').toInt()
        val d = of.getValue('d').toInt()
        if (of.getValue('y').toInt() == 0 || m !in 1..12 || d !in 1..31) return null
        val iso = "${of['y']}-${of['M']}-${of['d']}"
        return iso.takeIf { DayDates.plus(it, 0) == it }
    }

    /** `datePlaceholder`: „TT.MM.JJJJ" from the language's own letters. */
    fun placeholder(day: String, month: String, year: String): String =
        order.joinToString(separator) { if (it == 'y') year else if (it == 'M') month else day }

    companion object {
        private val EUROPEAN = DateMask(listOf('d', 'M', 'y'), ".")

        /** `dateMask`: the first sign between two parts counts; a language without all three goes on in the European order. */
        fun of(locale: Locale): DateMask {
            val pattern = runCatching { DateTimePatternGenerator.getInstance(locale).getBestPattern("yMMdd") }.getOrNull() ?: return EUROPEAN
            val order = pattern.mapNotNull { if (it == 'L') 'M' else it.takeIf { c -> c in "dMy" } }.distinct()
            if (order.size != 3) return EUROPEAN
            val between = pattern.dropWhile { it !in LETTERS }.dropWhile { it in LETTERS }.takeWhile { it !in LETTERS }
            return DateMask(order, between.replace("'", "").trim().ifEmpty { "." })
        }

        private const val LETTERS = "dMLy"

        private fun lengthOf(part: Char) = if (part == 'y') 4 else 2

        private fun digits(raw: String) = raw.filter { it in '0'..'9' }.take(8)
    }
}

/** The app language's [DateMask]. */
@Composable
internal fun dateMask(): DateMask {
    val locale = appFormatLocale()
    return remember(locale) { DateMask.of(locale) }
}

/** A stored date as the app language writes it in figures (`formatIsoDateIn`); empty for no date. */
@Composable
internal fun shownDate(iso: String): String = dateMask().shown(iso)
