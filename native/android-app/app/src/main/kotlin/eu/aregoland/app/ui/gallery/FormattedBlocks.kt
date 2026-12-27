package eu.aregoland.app.ui.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.ui.readPart
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AregolandColors
import org.json.JSONArray
import org.json.JSONObject

/*
 * Formatted text (card 0 0.1.28, the web's FormattedTextCore, variant
 * „reader") drawn from blocks the web's parser made (`parseText`,
 * src/app/lib/text-format.ts) — the native app holds no parser: the blocks
 * come generated (the manual, scripts/native-shared/manual.ts). Kinds:
 * paragraph, heading 1–3, list (bullet or numbered, with sub-blocks), quote,
 * code block and table (both scroll sideways, named for TalkBack), rule, box
 * (the four tones). Inline: text, bold, italic, code, link (the parser lets
 * only http(s) and mailto through, `safeHref`), line break.
 */

/** A heading looked for: the first one reading [text] takes [focus] and says where it stands. */
class HeadingMark(val text: String, val focus: FocusRequester, val onAt: (LayoutCoordinates) -> Unit)

/** [blocks] as the reader shows them, one under the other; [part] names them inside a `ReadPlace` when several stand in one. */
@Composable
fun FormattedBlocks(blocks: JSONArray, modifier: Modifier = Modifier, mark: HeadingMark? = null, part: String = "") {
    val c = Aregoland.colors
    val marked = if (mark == null) -1 else (0 until blocks.length()).indexOfFirst { i ->
        val b = blocks.getJSONObject(i)
        b.optString("kind") == "heading" && inline(b.getJSONArray("children"), c).text.trim().equals(mark.text.trim(), ignoreCase = true)
    }
    Column(modifier.fillMaxWidth()) {
        for (i in 0 until blocks.length()) Block(blocks.getJSONObject(i), "$part/$i", first = i == 0, mark = mark.takeIf { i == marked })
    }
}

@Composable
private fun Block(b: JSONObject, part: String, first: Boolean, mark: HeadingMark? = null) {
    val c = Aregoland.colors
    val body = MaterialTheme.typography.bodyMedium.copy(color = c.text, lineHeight = 22.sp)
    when (b.optString("kind")) {
        "paragraph" -> Text(inline(b.getJSONArray("children"), c), Modifier.readPart(part).padding(vertical = 6.dp), style = body)
        "heading" -> {
            val level = b.optInt("level", 1)
            val style = when (level) {
                1 -> MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold)
                2 -> MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold)
                else -> MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
            }
            val top = if (first) 0.dp else if (level == 3) 20.dp else 24.dp
            Text(
                inline(b.getJSONArray("children"), c),
                Modifier.readPart(part).padding(top = top, bottom = if (level == 1) 16.dp else 8.dp)
                    .then(if (mark == null) Modifier else Modifier.onGloballyPositioned(mark.onAt).focusRequester(mark.focus).focusable())
                    .semantics { heading() },
                style = style.copy(color = c.text),
            )
        }
        "list" -> ListBlock(b, part, body)
        "quote" -> {
            val line = c.line
            Column(
                Modifier.padding(vertical = 6.dp).drawBehind {
                    drawLine(line, Offset(0f, 0f), Offset(0f, size.height), strokeWidth = 2.dp.toPx())
                }.padding(start = 16.dp),
            ) {
                val inner = b.getJSONArray("blocks")
                for (i in 0 until inner.length()) Block(inner.getJSONObject(i), "$part/$i", first = i == 0)
            }
        }
        "codeBlock" -> {
            val aria = label(R.string.format__codeBlockAria)
            Text(
                b.optString("value"),
                Modifier.readPart(part).padding(vertical = 6.dp).fillMaxWidth()
                    .background(c.surface2, RoundedCornerShape(8.dp))
                    .semantics { contentDescription = aria }
                    .horizontalScroll(rememberScrollState()).padding(12.dp),
                style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, color = c.text),
                softWrap = false,
            )
        }
        "table" -> TableBlock(b, part)
        "rule" -> HorizontalDivider(Modifier.padding(vertical = 24.dp), color = c.line)
        "box" -> {
            val (fg, bg) = boxTone(b.optString("tone"), c)
            Column(
                Modifier.readPart(part).padding(vertical = 12.dp).fillMaxWidth()
                    .background(bg, RoundedCornerShape(8.dp)).border(1.dp, fg.copy(alpha = 0.3f), RoundedCornerShape(8.dp)).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val ps = b.getJSONArray("paragraphs")
                for (i in 0 until ps.length()) Text(inline(ps.getJSONArray(i), c, inBox = true), style = body)
            }
        }
    }
}

@Composable
private fun ListBlock(b: JSONObject, part: String, body: TextStyle) {
    val c = Aregoland.colors
    val ordered = b.optBoolean("ordered")
    val start = b.optInt("start", 1)
    val items = b.getJSONArray("items")
    Column(Modifier.padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            Row {
                Text(if (ordered) "${start + i}." else "•", Modifier.width(20.dp), style = body, textAlign = TextAlign.End)
                Column(Modifier.padding(start = 6.dp).weight(1f)) {
                    Text(inline(item.getJSONArray("children"), c), Modifier.readPart("$part/$i"), style = body)
                    val sub = item.getJSONArray("sub")
                    for (j in 0 until sub.length()) Block(sub.getJSONObject(j), "$part/$i/$j", first = false)
                }
            }
        }
    }
}

@Composable
private fun TableBlock(b: JSONObject, part: String) {
    val c = Aregoland.colors
    val aria = label(R.string.format__tableAria)
    val head = b.getJSONArray("head")
    val align = b.getJSONArray("align")
    val rows = b.getJSONArray("rows")
    val cell = MaterialTheme.typography.bodyMedium.copy(color = c.text)
    fun alignOf(j: Int) = when (align.optString(j)) {
        "center" -> TextAlign.Center
        "right" -> TextAlign.End
        else -> TextAlign.Start
    }
    Column(
        Modifier.readPart(part).padding(vertical = 6.dp).semantics { contentDescription = aria }
            .horizontalScroll(rememberScrollState())
            .border(1.dp, c.line, RoundedCornerShape(8.dp)),
    ) {
        Row(Modifier.background(c.surface2)) {
            for (j in 0 until head.length()) {
                Text(inline(head.getJSONArray(j), c), CELL.padding(8.dp), style = cell.copy(fontWeight = FontWeight.SemiBold), textAlign = alignOf(j))
            }
        }
        for (r in 0 until rows.length()) {
            HorizontalDivider(color = c.line)
            val row = rows.getJSONArray(r)
            Row {
                for (j in 0 until row.length()) Text(inline(row.getJSONArray(j), c), CELL.padding(8.dp), style = cell, textAlign = alignOf(j))
            }
        }
    }
}

/** One table column's width: the cells of a column line up, the table scrolls sideways. */
private val CELL = Modifier.width(160.dp)

/** The box tones (0.1.28 „box"): gelb warning, rot danger, grau muted, haus accent. */
private fun boxTone(tone: String, c: AregolandColors) = when (tone) {
    "gelb" -> c.warning to c.warningSoft
    "rot" -> c.danger to c.dangerSoft
    "haus" -> c.accent to c.accentSoft
    else -> c.textMuted to c.surface2
}

/** Inline nodes as one styled string. */
internal fun inline(nodes: JSONArray, c: AregolandColors, inBox: Boolean = false): AnnotatedString = buildAnnotatedString {
    fun walk(arr: JSONArray) {
        for (i in 0 until arr.length()) {
            val n = arr.getJSONObject(i)
            when (n.optString("kind")) {
                "text" -> append(n.optString("value"))
                "break" -> append("\n")
                "bold" -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = if (inBox) Color.Unspecified else c.text)) {
                    walk(n.getJSONArray("children"))
                }
                "italic" -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { walk(n.getJSONArray("children")) }
                "code" -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = c.surface2, fontSize = 0.85.em)) { append(n.optString("value")) }
                "link" -> withLink(LinkAnnotation.Url(n.optString("href"), TextLinkStyles(SpanStyle(color = c.accent, textDecoration = TextDecoration.Underline)))) {
                    walk(n.getJSONArray("children"))
                }
            }
        }
    }
    walk(nodes)
}
