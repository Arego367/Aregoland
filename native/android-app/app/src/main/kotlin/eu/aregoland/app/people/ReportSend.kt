package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * The report window's rules about a person (card 4 4.140, „Melden" on the
 * contact detail; card 0.1.104) — the core's (card 0 part `reports`): the
 * reasons (`limits`), how long the note may be, and what a kept report names
 * as its device.
 *
 * REPORTING STAYS WITH YOU (6137, Vision 1B.2B.3G): a report about a person
 * never goes to Aregoland — it is kept on this device only
 * ([eu.aregoland.app.help.ReportKeep]); this class sends nothing.
 */
class ReportSend(
    private val core: AppCore,
    private val version: String = "",
) {
    /** „Gerät und App-Stand" as a kept copy names it: „Android · <version>" (the web's edition line). */
    val device: String get() = listOf(SYSTEM, version).filter { it.isNotEmpty() }.joinToString(" · ")

    /** The reasons of the report window, in the core's order (`REPORT_REASONS`). */
    fun reasons(): List<String> {
        val list = limits()?.optJSONArray("reportReasons") ?: return emptyList()
        return (0 until list.length()).map { list.getString(it) }
    }

    /** How long the note may be (the core's limit). */
    fun noteMax(): Int = limits()?.optInt("reportNoteMax") ?: 0

    private fun limits(): JSONObject? = core.ask(CARD_APP, "reports", JSONObject().put("q", "limits")).orNull() as? JSONObject

    companion object {
        /** What the report names as the system it came from. */
        const val SYSTEM = "Android"
    }
}
