package eu.aregoland.app.help

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * The „Lizenzen" page's data for the native app (card 2 2.3.11; 6097be): the
 * asset `licences.json` the build writes (6097an, `writeLicences` in
 * build.gradle.kts) — Aregoland's own licence, the crates of the core as built
 * for the phone, the Android libraries the APK carries, every licence text
 * once by SHA-256. The rules are the web's `src/app/lib/licences.ts`
 * (`rowMatches`, `licenceOfFile`, `reflowParagraphs`, `othersWithText`); the
 * list always belongs to the build that shows it.
 */
class Licences(
    val commit: String,
    val own: Own,
    val core: List<Row>,
    val android: List<Row>,
    val texts: Map<String, String>,
) {
    data class Own(val name: String, val license: String, val text: String)
    data class File(val file: String, val text: String)
    data class Row(val name: String, val version: String, val license: String, val repository: String, val files: List<File>)

    /** How many OTHER rows of the list carry exactly the text [hash] ([self] null = the own entry). */
    fun othersWithText(hash: String, self: Row?): Int {
        var n = if (own.text == hash && self != null) 1 else 0
        for (row in core + android) {
            if (row === self) continue
            if (row.files.any { it.text == hash }) n++
        }
        return n
    }

    companion object {
        const val ASSET = "licences.json"

        /** Where the source of exactly this build lies (Forgejo, by commit) — the web's `SOURCE_BASE`. */
        const val SOURCE_BASE = "https://forgejo.aregoland.de/aregoland/aregoland/src/commit/"

        /** Reads the asset; null when it cannot be read (the page says so). Off the main thread. */
        fun load(context: Context): Licences? = runCatching {
            parse(context.assets.open(ASSET).bufferedReader().use { it.readText() })
        }.getOrNull()

        fun parse(json: String): Licences {
            val o = JSONObject(json)
            val own = o.getJSONObject("own")
            val texts = o.getJSONObject("texts").let { t -> t.keys().asSequence().associateWith { t.getString(it) } }
            return Licences(
                o.optString("commit"),
                Own(own.getString("name"), own.getString("license"), own.getString("text")),
                rows(o.optJSONArray("core")),
                rows(o.optJSONArray("android")),
                texts,
            )
        }

        private fun rows(a: JSONArray?): List<Row> = (0 until (a?.length() ?: 0)).map { i ->
            val r = a!!.getJSONObject(i)
            val files = r.optJSONArray("files")
            Row(
                r.getString("name"),
                r.optString("version"),
                r.optString("license"),
                r.optString("repository"),
                (0 until (files?.length() ?: 0)).map { j -> files!!.getJSONObject(j).let { File(it.getString("file"), it.getString("text")) } },
            )
        }

        /** Does a row match the search (name or licence, any case)? An empty search matches all. */
        fun matches(query: String, vararg fields: String): Boolean {
            val q = query.trim().lowercase(Locale.GERMAN)
            if (q.isEmpty()) return true
            return fields.any { it.lowercase(Locale.GERMAN).contains(q) }
        }

        private val SPDX_HINTS = listOf(
            Regex("apache", RegexOption.IGNORE_CASE) to "Apache-2.0",
            Regex("\\bmit\\b", RegexOption.IGNORE_CASE) to "MIT",
            Regex("unlicense", RegexOption.IGNORE_CASE) to "Unlicense",
            Regex("unicode", RegexOption.IGNORE_CASE) to "Unicode-3.0",
            Regex("\\bisc\\b", RegexOption.IGNORE_CASE) to "ISC",
            Regex("open font license|\\bofl\\b", RegexOption.IGNORE_CASE) to "OFL-1.1",
            Regex("affero", RegexOption.IGNORE_CASE) to "AGPL-3.0",
            Regex("general public license", RegexOption.IGNORE_CASE) to "GPL-3.0",
            Regex("\\bbsd\\b|redistribution and use in source and binary forms", RegexOption.IGNORE_CASE) to "BSD",
        )

        /**
         * The licence a file stands for, for its card's head „Lizenztext: <SPDX>":
         * the expression itself when it names one licence; otherwise the licence
         * of the expression the file's name or first lines point to; otherwise
         * the file's own name (a NOTICE, a COPYRIGHT file).
         */
        fun licenceOfFile(expression: String, file: File, text: String): String {
            val ids = expression.replace(Regex("[()]"), " ")
                .split(Regex("\\s+(?:OR|AND|WITH)\\s+|/", RegexOption.IGNORE_CASE))
                .map { it.trim() }.filter { it.isNotEmpty() }
            if (ids.size == 1 && !Regex("notice|copyright", RegexOption.IGNORE_CASE).containsMatchIn(file.file)) return ids[0]
            val probe = "${file.file}\n${text.take(400)}"
            for ((re, id) in SPDX_HINTS) {
                if (!re.containsMatchIn(probe)) continue
                ids.firstOrNull { it.lowercase().startsWith(id.lowercase()) }?.let { return it }
                if (ids.isEmpty()) return id
            }
            return file.file
        }

        /** A licence file as paragraphs: hard line breaks joined, a blank line starts a new paragraph. */
        fun paragraphs(text: String): List<String> = text
            .replace(Regex("\r\n?"), "\n")
            .split(Regex("\n\\s*\n"))
            .map { p -> p.split("\n").map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ") }
            .filter { it.isNotEmpty() }
    }
}
