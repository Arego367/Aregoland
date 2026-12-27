@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.legal

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ReadPlace
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.readPart
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AregolandColors

/**
 * A legal page full screen (designer order 4476aa: the first run's privacy
 * statement and terms, the web's `OnboardingScreen` overlay 1:1): the top bar
 * with back and the page's name, then the web component's content — the
 * warning notice, one card per section (glyph in its tone, title, blocks),
 * the date. Drawn with the Native-Bausteine pieces: 0.1.1 `TopAppBar`, 0.1.12
 * notice as a tinted surface, 0.1.29 cards. Back (bar or system) closes it.
 */
@Composable
fun LegalPageScreen(which: LegalPages.Which, onBack: () -> Unit, scroll: ScrollState = rememberScrollState()) {
    val context = LocalContext.current
    val page = remember(which) { LegalPages.load(context, which) }
    val c = Aregoland.colors
    BackHandler(onBack = onBack)
    Scaffold(
        containerColor = c.background,
        topBar = {
            Column {
                TopAppBar(
                    title = { BarTitle(label(if (which == LegalPages.Which.PRIVACY) R.string.onboarding__policyTitle else R.string.help__terms)) },
                    navigationIcon = {
                        IconButton(onClick = onBack) { Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl()) }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = c.background),
                )
                HorizontalDivider(color = c.line)
            }
        },
    ) { inner ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(inner)
                .verticalScroll(scroll),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            ReadPlace(scroll, Modifier.widthIn(max = 448.dp)) { LegalPageContent(page, Modifier.padding(16.dp)) }
        }
    }
}

/** The web component's body: notice, sections, date. */
@Composable
fun LegalPageContent(page: LegalPages.Page, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val c = Aregoland.colors
    val email = remember(page) { LegalPages.text(context, page.emailKey) }
    fun t(key: String) = LegalPages.text(context, key, email)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Surface(
            color = c.warningSoft,
            contentColor = c.warning,
            shape = MaterialTheme.shapes.large,
            border = BorderStroke(1.dp, c.warning.copy(alpha = 0.3f)),
            modifier = Modifier.readPart("notice").fillMaxWidth(),
        ) {
            Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                // The tone is read in words: the bold label („Hinweis:") says it.
                Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = c.warning, size = glyphSize(18.sp))
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(t(page.noticeLabelKey)) }
                        append(" ")
                        append(t(page.noticeTextKey))
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = c.warning,
                )
            }
        }
        for (section in page.sections) {
            Card(
                colors = CardDefaults.cardColors(containerColor = c.surface, contentColor = c.text),
                border = BorderStroke(1.dp, c.line),
                shape = MaterialTheme.shapes.large,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        Modifier
                            .readPart(section.titleKey)
                            .padding(bottom = 4.dp)
                            .semantics(mergeDescendants = true) { heading() },
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val glyph = glyphId(section.icon)
                        if (glyph != 0) Glyph(glyph, contentDescription = null, tint = c.toneColor(section.tone), size = glyphSize(14.sp))
                        Text(t(section.titleKey), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    }
                    for (block in section.blocks) LegalBlock(block, ::t, email)
                }
            }
        }
        Text(
            t(page.dateKey),
            style = MaterialTheme.typography.bodySmall,
            color = c.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 8.dp),
        )
    }
}

@Composable
private fun LegalBlock(block: LegalPages.Block, t: (String) -> String, email: String) {
    val c = Aregoland.colors
    val body = MaterialTheme.typography.bodyMedium
    val linkStyle = TextLinkStyles(SpanStyle(color = c.accent, textDecoration = TextDecoration.Underline))
    when (block) {
        is LegalPages.Block.Paragraph -> Text(marked(t(block.key), c), Modifier.readPart(block.key), style = body, color = c.textMuted)
        is LegalPages.Block.Address -> Text(t(block.key), Modifier.readPart(block.key), style = body, color = c.textMuted)
        is LegalPages.Block.Pair -> Text("${t(block.first)} ${t(block.second)}", Modifier.readPart(block.first), style = body, color = c.textMuted)
        is LegalPages.Block.Sub -> Text(
            t(block.key),
            style = body,
            fontWeight = FontWeight.SemiBold,
            color = c.text,
            modifier = Modifier.readPart(block.key).semantics { heading() },
        )
        is LegalPages.Block.Contact -> Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = c.text)) { append(t(block.labelKey)) }
                append(" ")
                withLink(LinkAnnotation.Url("mailto:$email", linkStyle)) { append(email) }
            },
            style = body,
            color = c.textMuted,
        )
        is LegalPages.Block.Link -> Text(
            buildAnnotatedString {
                append(t(block.preKey))
                append(" ")
                withLink(LinkAnnotation.Url(block.href, linkStyle)) { append(block.href.removePrefix("https://")) }
                val post = t(block.postKey)
                if (post.isNotEmpty()) {
                    append(" ")
                    append(post)
                }
            },
            style = body,
            color = c.textMuted,
        )
        is LegalPages.Block.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (key in block.keys) {
                Row(Modifier.readPart(key), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("•", style = body, color = c.textMuted)
                    Text(marked(t(key), c), style = body, color = c.textMuted)
                }
            }
        }
    }
}

/** `<b>` stretches bold in the full text colour, as the web's `Trans` with `<strong className="font-semibold text-fg">`. */
private fun marked(text: String, c: AregolandColors): AnnotatedString {
    val (plain, bold) = LegalPages.marks(text)
    return buildAnnotatedString {
        append(plain)
        for (r in bold) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = c.text), r.first, r.last + 1)
    }
}

/** Glyphs grow with the text size (card 0 „Native"): sized in sp. */
@Composable
internal fun glyphSize(size: TextUnit) = with(LocalDensity.current) { size.toDp() }

@Composable
private fun glyphId(name: String): Int {
    val context = LocalContext.current
    return remember(name) {
        @Suppress("DiscouragedApi")
        context.resources.getIdentifier("ic_$name", "drawable", context.packageName)
    }
}

/** The web's `text-<tone>` of a section glyph. */
private fun AregolandColors.toneColor(tone: String): Color = when (tone) {
    "accent" -> accent
    "warning" -> warning
    "danger" -> danger
    "safe" -> safe
    "icon-amber" -> iconAmber
    "icon-green" -> iconGreen
    "icon-teal" -> iconTeal
    "icon-cyan" -> iconCyan
    "icon-blue" -> iconBlue
    "icon-indigo" -> iconIndigo
    "icon-violet" -> iconViolet
    "icon-pink" -> iconPink
    else -> textMuted
}
