package eu.aregoland.app.ui.house

import androidx.compose.runtime.Composable
import eu.aregoland.app.R
import eu.aregoland.app.house.PagePart
import eu.aregoland.app.ui.gallery.label

/**
 * A page's section as the app names it (6785di; web: page-section-name.ts).
 * A report carries the stored German name of our own sections — those the app
 * says in its language; a heading the house wrote stays as written.
 */
@Composable
internal fun pagePartName(part: PagePart): String {
    val own = part.title
    val word = when (part.id) {
        "schreiben" -> R.string.spaces__siteName_schreiben
        "links" -> R.string.spaces__siteName_links
        "kontakt" -> R.string.spaces__siteName_kontakt
        "news" -> R.string.spaces__siteName_news
        "termine" -> R.string.spaces__siteName_termine
        "dateien" -> R.string.spaces__siteName_dateien
        "recht" -> R.string.spaces__siteName_recht
        "willkommen" -> R.string.spaces__siteName_willkommen.takeIf { own == null || own == "Willkommen" }
        "angebot" -> R.string.spaces__siteName_angebot.takeIf { own == null || own == "Was wir machen" }
        "beitreten" -> R.string.spaces__siteName_beitreten.takeIf { own == null }
        else -> null
    }
    return if (word != null) label(word) else own ?: part.id
}
