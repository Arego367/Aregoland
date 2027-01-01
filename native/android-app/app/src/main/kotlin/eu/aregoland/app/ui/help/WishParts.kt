package eu.aregoland.app.ui.help

import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import eu.aregoland.app.R
import eu.aregoland.app.help.PublicWishes
import eu.aregoland.app.help.PublicWishes.Votes
import eu.aregoland.app.help.PublicWishes.Wish
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.decodePicture
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

/*
 * What a wish for Aregoland looks like (card 2 2.3.13, 7240) — the web's
 * `wishes/WishParts.tsx`: card, wish, votes, our answer, Aras' designs one at
 * a time, a picture large.
 */

/** What a person wrote runs in its own direction, whatever the app's language is. */
@Composable
internal fun written(style: TextStyle = MaterialTheme.typography.bodyMedium): TextStyle = style.copy(textDirection = TextDirection.Content)

/** The 0.1.6 card around one wish or one text; [edge] stands around a picked design. */
@Composable
internal fun WishBox(edge: Color? = null, content: @Composable () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Aregoland.colors.surface),
        border = BorderStroke(1.dp, edge ?: Aregoland.colors.line),
        modifier = Modifier.fillMaxWidth(),
    ) { Column(Modifier.padding(12.dp)) { content() } }
}

/** A badge (0.1.5): its word whole, over two lines where the font needs it. */
@Composable
internal fun WishBadge(text: String, ink: Color, ground: Color) {
    Text(
        text,
        style = MaterialTheme.typography.labelSmall,
        color = ink,
        modifier = Modifier.background(ground, RoundedCornerShape(10.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

@Composable
internal fun NotPublicBadge() = WishBadge(label(R.string.publicWishes__notPublic), Aregoland.colors.warning, Aregoland.colors.warningSoft)

@Composable
internal fun FromYouBadge() = WishBadge(label(R.string.publicWishes__fromYou), Aregoland.colors.textMuted, Aregoland.colors.surface2)

/** Where a wish stands, with its sign: never by colour alone. */
@Composable
internal fun StateBadge(state: String) {
    val c = Aregoland.colors
    val (sign, word) = when (state) {
        "angenommen" -> "✓ " to R.string.spaces__wishes__status_angenommen
        "geplant" -> "◷ " to R.string.spaces__wishes__status_geplant
        "gebaut" -> "✓✓ " to R.string.spaces__wishes__status_gebaut
        "abgelehnt" -> "✕ " to R.string.spaces__wishes__status_abgelehnt
        else -> "" to R.string.spaces__wishes__status_neu
    }
    val spoken = label(word)
    val quiet = state == "neu" || state == "abgelehnt"
    Box(Modifier.clearAndSetSemantics { contentDescription = spoken }) {
        WishBadge(sign + spoken, if (quiet) c.textMuted else c.accent, if (quiet) c.surface2 else c.accentSoft)
    }
}

/** A picture of the server, decoded for about [edge] px; a grey field until it is here. */
@Composable
internal fun WishPicture(model: PublicWishes, id: String, edge: Int, modifier: Modifier, scale: ContentScale = ContentScale.Crop, align: Alignment = Alignment.Center, waiting: Modifier = modifier) {
    val shown by produceState<ImageBitmap?>(null, id) {
        value = null
        value = withContext(Dispatchers.IO) { runCatching { model.picture(id)?.let { decodePicture(it, edge) } }.getOrNull() }
    }
    val picture = shown
    if (picture != null) {
        Image(bitmap = picture, contentDescription = null, contentScale = scale, alignment = align, modifier = modifier)
    } else {
        Box(waiting.background(Aregoland.colors.surface2))
    }
}

private class VoteKind(val key: String, @StringRes val word: Int, val sign: String, val ink: Color, val soft: Color, val solid: Color, val count: (Votes) -> Int)

@Composable
private fun voteKinds(): List<VoteKind> {
    val c = Aregoland.colors
    return listOf(
        VoteKind("ja", R.string.spaces__wishes__yes, "✓", c.voteJa, c.voteJaSoft, c.voteJaSolid, Votes::ja),
        VoteKind("egal", R.string.spaces__wishes__indifferent, "○", c.voteEgal, c.voteEgalSoft, c.voteEgalSolid, Votes::egal),
        VoteKind("nein", R.string.spaces__wishes__no, "✕", c.voteNein, c.voteNeinSoft, c.voteNeinSolid, Votes::nein),
    )
}

/** Ja, Egal, Nein and how it stands (the web's YesNoPair); the own vote tapped again is taken back. [about] is read out with each. */
@Composable
internal fun VotePair(votes: Votes, mine: String?, about: String, onVote: (String?) -> Unit) {
    val c = Aregoland.colors
    val kinds = voteKinds()
    val action = label(R.string.spaces__wishes__voteOn, about.take(SPOKEN))
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ActionRow {
            for (k in kinds) {
                val chosen = mine == k.key
                val shape = RoundedCornerShape(12.dp)
                val word = label(k.word)
                Row(
                    Modifier.heightIn(min = 48.dp).clip(shape)
                        .background(if (chosen) k.soft else Color.Transparent, shape)
                        .border(if (chosen) 2.dp else 1.dp, if (chosen) k.ink else c.lineStrong, shape)
                        .clickable(role = Role.Button) { onVote(if (chosen) null else k.key) }
                        // What it is about belongs to the name: a click label is only a usage hint, which TalkBack can leave out (7240j).
                        .semantics { selected = chosen; contentDescription = "$word, $action" }
                        .padding(horizontal = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(k.sign, Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.bodyMedium, color = k.ink)
                    Text(
                        word,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (chosen) FontWeight.Bold else FontWeight.Normal,
                        color = if (chosen) k.ink else c.text,
                    )
                }
            }
        }
        val all = votes.ja + votes.egal + votes.nein
        if (all == 0) {
            Box(Modifier.fillMaxWidth().background(c.surface2, RoundedCornerShape(6.dp)).padding(3.dp), contentAlignment = Alignment.Center) {
                Text(label(R.string.spaces__wishes__noVotes), style = MaterialTheme.typography.labelMedium, color = c.textMuted)
            }
        } else {
            val spoken = label(R.string.spaces__wishes__voteBar, votes.ja.toString(), votes.egal.toString(), votes.nein.toString())
            Row(
                Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(RoundedCornerShape(6.dp)).clearAndSetSemantics { contentDescription = spoken },
                horizontalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                for (k in kinds) {
                    val n = k.count(votes)
                    // A small part still shows its number.
                    if (n > 0) Box(Modifier.weight(maxOf(n.toFloat() / all, LEAST_PART)).fillMaxHeight().background(k.solid).padding(3.dp), contentAlignment = Alignment.Center) {
                        Text(n.toString(), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1)
                    }
                }
            }
        }
    }
}

/** The dot of something new, named by [word]. */
@Composable
internal fun FreshDot(@StringRes word: Int) {
    val spoken = label(word)
    Box(Modifier.size(10.dp).background(Aregoland.colors.accent, CircleShape).semantics { contentDescription = spoken })
}

/** One wish in the list; everything above the votes opens it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun WishCard(model: PublicWishes, wish: Wish, onOpen: () -> Unit, onVote: (String?) -> Unit, said: @Composable () -> Unit) {
    val c = Aregoland.colors
    WishBox {
        Column(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onOpen),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                Text(wish.title, Modifier.weight(1f), style = written(MaterialTheme.typography.titleSmall), fontWeight = FontWeight.SemiBold)
                wish.pictures.firstOrNull()?.let { WishPicture(model, it, SMALL, Modifier.size(56.dp).clip(RoundedCornerShape(8.dp))) }
                if (wish.fresh) FreshDot(R.string.publicWishes__freshWish)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                if (wish.picking) {
                    val (ink, ground) = c.tone(AccentTone.VIOLET)
                    WishBadge(label(R.string.publicWishes__pickOne), ink, ground)
                }
                if (!wish.released) NotPublicBadge() else if (wish.state != "neu") StateBadge(wish.state)
                if (wish.points > 0) Text(pluralStringResource(R.plurals.spaces__wishes__pointCount, wish.points, wish.points.toString()), style = MaterialTheme.typography.labelMedium, color = c.textMuted)
                if (wish.comments > 0) Text(pluralStringResource(R.plurals.spaces__wishes__commentCount, wish.comments, wish.comments.toString()), style = MaterialTheme.typography.labelMedium, color = c.textMuted)
            }
            if (wish.designs.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val row = wish.designs.take(IN_A_ROW)
                for (d in row) key(d.id) { WishPicture(model, d.id, SMALL, Modifier.weight(1f).aspectRatio(0.75f).clip(RoundedCornerShape(8.dp)).background(c.surface2), ContentScale.Fit) }
                repeat(IN_A_ROW - row.size) { Box(Modifier.weight(1f)) }
            }
        }
        if (wish.votes != null && wish.released) Box(Modifier.padding(top = 8.dp)) { VotePair(wish.votes, wish.mine, wish.title, onVote) }
        said()
    }
}

/** Title, description, pictures, votes; [menu] stands at the end of the first line. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun WishArticle(model: PublicWishes, wish: Wish, onVote: (String?) -> Unit, said: @Composable () -> Unit, menu: (@Composable () -> Unit)?) {
    var large by rememberSaveable(wish.id) { mutableIntStateOf(-1) }
    WishBox {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (!wish.released) NotPublicBadge()
                Text(wish.title, Modifier.semantics { heading() }, style = written(MaterialTheme.typography.titleMedium), fontWeight = FontWeight.SemiBold)
                if (wish.text.isNotEmpty()) Text(wish.text, style = written())
            }
            menu?.invoke()
        }
        if (wish.pictures.isNotEmpty()) {
            FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                wish.pictures.forEachIndexed { i, id ->
                    val name = label(R.string.publicWishes__showPicture, (i + 1).toString(), wish.pictures.size.toString())
                    key(id) {
                        Box(Modifier.size(96.dp).clip(RoundedCornerShape(8.dp)).semantics { contentDescription = name }.clickable(role = Role.Button) { large = i }) {
                            WishPicture(model, id, SMALL, Modifier.fillMaxSize())
                        }
                    }
                }
            }
        }
        if (wish.votes != null && wish.released) Box(Modifier.padding(top = 12.dp)) { VotePair(wish.votes, wish.mine, wish.title, onVote) }
        said()
    }
    if (large in wish.pictures.indices) {
        PictureLarge(model, wish.pictures.map { it to wish.title }, large, onAt = { large = it }, onClose = { large = -1 })
    }
}

/** „Unsere Antwort" with where the wish stands (the web's VerdictCard). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OurAnswer(wish: Wish) {
    if (wish.answer.isEmpty()) return
    val c = Aregoland.colors
    Card(
        colors = CardDefaults.cardColors(containerColor = c.surface),
        border = BorderStroke(1.dp, c.line),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(if (wish.state == "abgelehnt") c.textMuted else c.accent))
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    Text(label(R.string.spaces__wishes__ourAnswer), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    StateBadge(wish.state)
                }
                Text(wish.answer, style = written())
            }
        }
    }
}

/**
 * The designs of a wish, one at a time and large (Aras' choice in 7238); the
 * picked one tapped again is taken back. Once one of them is being built nobody
 * picks any more, and that one carries where it stands.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesignPick(model: PublicWishes, wish: Wish, onPick: (String?) -> Unit, said: @Composable () -> Unit) {
    val all = wish.designs
    if (all.isEmpty()) return
    var shown by rememberSaveable(wish.id) { mutableIntStateOf(all.indexOfFirst { it.id == wish.built }.coerceAtLeast(0)) }
    var large by rememberSaveable(wish.id) { mutableStateOf(false) }
    val at = shown.coerceIn(all.indices)
    val design = all[at]
    val sum = all.sumOf { it.votes }
    val share = if (sum > 0) (design.votes * 100f / sum).roundToInt() else 0
    val mine = wish.picked == design.id
    val built = wish.built == design.id
    val c = Aregoland.colors
    WishBox(edge = if (mine || built) c.accent else null) {
        val name = label(R.string.publicWishes__showNamed, design.name)
        Box(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).semantics { contentDescription = name }.clickable(role = Role.Button) { large = true },
            contentAlignment = Alignment.Center,
        ) {
            key(design.id) {
                WishPicture(model, design.id, WHOLE, Modifier.heightIn(max = 380.dp).clip(RoundedCornerShape(8.dp)), ContentScale.Fit, waiting = Modifier.fillMaxWidth().height(380.dp))
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { shown = at - 1 }, enabled = at > 0) {
                Glyph(R.drawable.ic_chevron_left, label(R.string.publicWishes__previousDesign), Modifier.mirrorInRtl())
            }
            Text(
                label(R.string.publicWishes__nOf, (at + 1).toString(), all.size.toString()),
                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium,
                color = c.textMuted,
            )
            IconButton(onClick = { shown = at + 1 }, enabled = at < all.lastIndex) {
                Glyph(R.drawable.ic_chevron_right, label(R.string.publicWishes__nextDesign), Modifier.mirrorInRtl())
            }
        }
        FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(design.name, style = written(MaterialTheme.typography.titleSmall), fontWeight = FontWeight.SemiBold)
            if (built) StateBadge(if (wish.state == "gebaut") "gebaut" else "geplant")
        }
        Column(Modifier.padding(top = 4.dp).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LinearProgressIndicator(progress = { share / 100f }, Modifier.fillMaxWidth().clearAndSetSemantics {}, color = c.accent, trackColor = c.surface2)
            Text(pluralStringResource(R.plurals.kreis__pollOptionShare, design.votes, design.votes.toString(), share.toString()), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        val pick = label(R.string.publicWishes__pickNamed, design.name)
        val place = Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 48.dp)
        if (wish.built != null) {
            // Nobody picks any more.
        } else if (mine) {
            Button(onClick = { onPick(null) }, modifier = place.semantics { selected = true }) {
                Glyph(R.drawable.ic_check, contentDescription = null, size = 16.dp)
                ButtonLabel(label(R.string.publicWishes__picked), afterGlyph = 8.dp)
            }
        } else {
            OutlinedButton(onClick = { onPick(design.id) }, modifier = place.semantics { contentDescription = pick }) { ButtonLabel(label(R.string.publicWishes__pick)) }
        }
        said()
    }
    if (large) PictureLarge(model, all.map { it.id to it.name }, at, onAt = { shown = it }, onClose = { large = false })
}

/** A picture large on black, with arrows; back closes it. Each is its id and its name. */
@Composable
internal fun PictureLarge(model: PublicWishes, pictures: List<Pair<String, String>>, at: Int, onAt: (Int) -> Unit, onClose: () -> Unit) {
    val n = pictures.size
    val (id, name) = pictures[at]
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(Color.Black).padding(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(name, Modifier.weight(1f).padding(start = 8.dp), style = written(MaterialTheme.typography.titleSmall), color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                IconButton(onClick = onClose) { Glyph(R.drawable.ic_x, label(R.string.common__close), tint = Color.White) }
            }
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                key(id) { WishPicture(model, id, WHOLE, Modifier.fillMaxSize(), ContentScale.Fit, waiting = Modifier.size(0.dp)) }
            }
            if (n > 1) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { onAt((at + n - 1) % n) }) {
                    Glyph(R.drawable.ic_chevron_left, label(R.string.publicWishes__previousPicture), Modifier.mirrorInRtl(), tint = Color.White)
                }
                Text(
                    label(R.string.publicWishes__nOf, (at + 1).toString(), n.toString()),
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color.White,
                    textAlign = TextAlign.Center,
                )
                IconButton(onClick = { onAt((at + 1) % n) }) {
                    Glyph(R.drawable.ic_chevron_right, label(R.string.publicWishes__nextPicture), Modifier.mirrorInRtl(), tint = Color.White)
                }
            }
        }
    }
}

/** How much of a text stands in the name of its buttons. */
internal const val SPOKEN = 60
/** The least share of the bar a vote kind takes. */
private const val LEAST_PART = 0.1f
private const val IN_A_ROW = 3
private const val SMALL = 320
private const val WHOLE = 1600
