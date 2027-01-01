package eu.aregoland.app.house

import eu.aregoland.app.core.orNull
import org.json.JSONObject

/** The section of a house's page a report is about; its name for people: `pagePartName` (ui/house/PageSection.kt). */
data class PagePart(val id: String, val title: String?) {
    companion object {
        /** From a report's `target`; null = the whole house. */
        fun of(target: JSONObject): PagePart? =
            if (target.optString("kind") == "house") null
            else PagePart((target.opt("id").orNull() as? String).orEmpty(), (target.opt("title").orNull() as? String)?.ifEmpty { null })
    }
}
