package eu.aregoland.app.ui.start

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * The emergency hotlines (card 1 2.3.4) as the web app holds them: the shared
 * generator writes them from `src/app/data/emergencyContacts.ts` into
 * `native/shared/generated/content/emergency-contacts.json` (part `content`),
 * which the app carries as an asset — no second list (card 0 0.27).
 * Bundled, never fetched: a lock stands without a connection, and a list that
 * must load first is a failure instead of a hotline.
 */
data class EmergencyContact(
    val id: String,
    val name: String,
    val description: String,
    val phone: String?,
    val altPhones: List<String>,
    val websiteUrl: String?,
    val chatUrl: String?,
    val mailUrl: String?,
    val hours: String?,
)

data class EmergencyCategory(val id: String, val title: String, val contacts: List<EmergencyContact>)

object EmergencyContacts {
    const val ASSET = "emergency-contacts.json"

    /** The country's categories, the fallback country's when it has none (as `getEmergencyCategories`). */
    fun categories(context: Context, country: String? = null): List<EmergencyCategory> =
        parse(context.assets.open(ASSET).bufferedReader().use { it.readText() }, country)

    fun parse(json: String, country: String? = null): List<EmergencyCategory> {
        val root = JSONObject(json)
        val countries = root.getJSONObject("countries")
        val key = country?.takeIf { countries.has(it) } ?: root.getString("defaultCountry")
        val cats = countries.getJSONArray(key)
        return (0 until cats.length()).map { i ->
            val c = cats.getJSONObject(i)
            val list = c.getJSONArray("contacts")
            EmergencyCategory(c.getString("id"), c.getString("title"), (0 until list.length()).map { contact(list.getJSONObject(it)) })
        }
    }

    private fun contact(o: JSONObject) = EmergencyContact(
        id = o.getString("id"),
        name = o.getString("name"),
        description = o.getString("description"),
        phone = o.optStringOrNull("phone"),
        altPhones = o.optJSONArray("altPhones")?.strings() ?: emptyList(),
        websiteUrl = o.optStringOrNull("websiteUrl"),
        chatUrl = o.optStringOrNull("chatUrl"),
        mailUrl = o.optStringOrNull("mailUrl"),
        hours = o.optStringOrNull("hours"),
    )

    private fun JSONObject.optStringOrNull(k: String): String? = if (has(k) && !isNull(k)) getString(k) else null
    private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

    /** `tel:` with only digits and `+`, as the web's `telHref`. */
    fun telUri(phone: String): String = "tel:" + phone.filter { it.isDigit() || it == '+' }

    fun mailUri(mail: String): String = if (mail.startsWith("mailto:")) mail else "mailto:$mail"
}
