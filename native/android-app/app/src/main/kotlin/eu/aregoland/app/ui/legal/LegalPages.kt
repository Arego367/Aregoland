package eu.aregoland.app.ui.legal

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * The privacy statement and the terms of use as the web app shows them
 * (`PrivacyPolicy.tsx`, `TermsOfService.tsx`; card 2 2.4.13a, cover 4476ao):
 * the shared generator writes which locale keys, blocks and glyphs each page
 * has into `native/shared/generated/content/legal-pages.json` (part
 * `content`, held together with the web components by
 * `scripts/native-shared/legal-pages.ts`), the app carries it as an asset.
 * The words are the locale files' through the generated string resources — no
 * text of its own, no second copy.
 */
object LegalPages {
    const val ASSET = "legal-pages.json"

    enum class Which { PRIVACY, TERMS }

    sealed interface Block {
        /** A paragraph; `<b>` marks and `{{email}}` as on the web. */
        data class Paragraph(val key: String) : Block
        /** An address: its lines stay lines. */
        data class Address(val key: String) : Block
        /** A bold lead-in and the contact address as a mail link. */
        data class Contact(val labelKey: String) : Block
        /** A heading inside the section. */
        data class Sub(val key: String) : Block
        /** A bulleted list. */
        data class Bullets(val keys: List<String>) : Block
        /** Two texts in one paragraph, a space between. */
        data class Pair(val first: String, val second: String) : Block
        /** Text, a link showing its own address, text. */
        data class Link(val preKey: String, val href: String, val postKey: String) : Block
    }

    /** [icon] is the glyph's name (`ic_<icon>`), [tone] the web's `text-<tone>`. */
    data class Section(val id: String, val icon: String, val tone: String, val titleKey: String, val blocks: List<Block>)

    data class Page(
        val noticeLabelKey: String,
        val noticeTextKey: String,
        val dateKey: String,
        val emailKey: String,
        val sections: List<Section>,
    )

    fun load(context: Context, which: Which): Page =
        parse(context.assets.open(ASSET).bufferedReader().use { it.readText() }, which)

    fun parse(json: String, which: Which): Page {
        val o = JSONObject(json).getJSONObject(if (which == Which.PRIVACY) "privacy" else "terms")
        val sections = o.getJSONArray("sections")
        return Page(
            noticeLabelKey = o.getString("noticeLabelKey"),
            noticeTextKey = o.getString("noticeTextKey"),
            dateKey = o.getString("dateKey"),
            emailKey = o.getString("emailKey"),
            sections = (0 until sections.length()).map { i ->
                val s = sections.getJSONObject(i)
                val blocks = s.getJSONArray("blocks")
                Section(s.getString("id"), s.getString("icon"), s.getString("tone"), s.getString("titleKey"), (0 until blocks.length()).map { block(blocks.getJSONObject(it)) })
            },
        )
    }

    private fun block(b: JSONObject): Block = when (val kind = b.getString("kind")) {
        "p" -> Block.Paragraph(b.getString("key"))
        "address" -> Block.Address(b.getString("key"))
        "contact" -> Block.Contact(b.getString("labelKey"))
        "sub" -> Block.Sub(b.getString("key"))
        "ul" -> Block.Bullets(b.getJSONArray("keys").strings())
        "pair" -> b.getJSONArray("keys").strings().let { Block.Pair(it[0], it[1]) }
        "link" -> Block.Link(b.getString("preKey"), b.getString("href"), b.getString("postKey"))
        else -> error("legal-pages.json: unknown block kind $kind")
    }

    private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

    /** Every key a page shows (and the address it fills in). */
    fun keys(page: Page): List<String> = buildList {
        add(page.noticeLabelKey); add(page.noticeTextKey); add(page.emailKey)
        for (s in page.sections) {
            add(s.titleKey)
            for (b in s.blocks) when (b) {
                is Block.Paragraph -> add(b.key)
                is Block.Address -> add(b.key)
                is Block.Contact -> add(b.labelKey)
                is Block.Sub -> add(b.key)
                is Block.Bullets -> addAll(b.keys)
                is Block.Pair -> { add(b.first); add(b.second) }
                is Block.Link -> { add(b.preKey); add(b.postKey) }
            }
        }
        add(page.dateKey)
    }

    /**
     * The resource name the string generator gives a locale key
     * (`scripts/native-shared/strings.ts` `resName`): `spaces.officialPrivacyS1P1`
     * → `spaces__officialPrivacyS1P1`.
     */
    fun resName(key: String): String = key.split('.').joinToString("__") { seg ->
        val s = seg.replace(Regex("[^A-Za-z0-9_]"), "_")
        if (s.firstOrNull()?.isDigit() == true) "n$s" else s
    }

    /** The string resource of a locale key, 0 when there is none. */
    @android.annotation.SuppressLint("DiscouragedApi")
    fun resId(context: Context, key: String): Int =
        context.resources.getIdentifier(resName(key), "string", context.packageName)

    /**
     * A key's text in the current language, `{{email}}` filled in — the
     * generator turns a placeholder into `%1$s`, which only a text with one
     * carries (a literal per cent sign stays as it is in the others).
     */
    fun text(context: Context, key: String, email: String = ""): String {
        val id = resId(context, key)
        require(id != 0) { "no string resource for $key" }
        val raw = context.getString(id)
        return if (raw.contains("%1\$s")) context.getString(id, email) else raw
    }

    /** `<b>…</b>` stretches of a text: (text without marks, bold ranges). */
    fun marks(text: String): kotlin.Pair<String, List<IntRange>> {
        val out = StringBuilder()
        val bold = mutableListOf<IntRange>()
        var i = 0
        var open = -1
        while (i < text.length) {
            when {
                text.startsWith("<b>", i) -> { open = out.length; i += 3 }
                text.startsWith("</b>", i) -> { if (open >= 0 && out.length > open) bold += open until out.length; open = -1; i += 4 }
                else -> { out.append(text[i]); i++ }
            }
        }
        return out.toString() to bold
    }
}
