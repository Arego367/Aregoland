@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.account

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import eu.aregoland.app.R
import eu.aregoland.app.account.RestoreQuestion
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.day.StorageCard
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.tokens.AccentTone
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.NumberFormat
import java.util.Locale

/*
 * „Neues Gerät — was soll zurückkommen?" (869, the web's
 * `RestoreChoiceDialog`, card 2 Account Module.md; cover 4476, part 4476by):
 * once, after this device joined an account and before anything is fetched.
 * Which device offers what and how much, one switch per kind, a period; only
 * what is chosen comes. There is no way past it: the back key and a tap beside
 * it do nothing, as on the web. Every value is [RestoreQuestion]'s, i.e. the core's.
 */

/** So long „no answer yet" reads as „searching", not as „nobody there" (the web's `SEARCH_GRACE_MS`). */
private const val SEARCH_GRACE_MS = 2_000L

/** The periods in days; the last is everything. */
private val PERIODS = listOf(7, 30, 90, 365, null)

/** Sign, tone and words of a kind (`restore-group-look.ts`). */
private enum class KindLook(val id: String, @DrawableRes val glyph: Int, val tone: AccentTone, @StringRes val title: Int, @StringRes val hint: Int? = null) {
    CHATS("chats", R.drawable.ic_message_square, AccentTone.INDIGO, R.string.restore__group__chats),
    CALENDAR("calendar", R.drawable.ic_calendar_days, AccentTone.VIOLET, R.string.restore__group__calendar),
    TASKS("tasks", R.drawable.ic_square_check_big, AccentTone.AMBER, R.string.restore__group__tasks, R.string.restore__groupHint__tasks),
    DIARY("diary", R.drawable.ic_notebook_pen, AccentTone.PINK, R.string.restore__group__diary),
    PASSWORDS("passwords", R.drawable.ic_vault, AccentTone.INDIGO, R.string.restore__group__passwords),
    MONEY("money", R.drawable.ic_piggy_bank, AccentTone.GREEN, R.string.restore__group__money),
    CLOUD("cloud", R.drawable.ic_cloud, AccentTone.CYAN, R.string.restore__group__cloud),
    WORLD("world", R.drawable.ic_earth, AccentTone.TEAL, R.string.restore__group__world),
    CIRCLES("circles", R.drawable.ic_circle_of_people, AccentTone.BLUE, R.string.restore__group__circles, R.string.restore__groupHint__circles),
    OTHER("other", R.drawable.ic_package, AccentTone.TEAL, R.string.restore__group__other, R.string.restore__groupHint__other),
    ;

    companion object {
        fun of(id: String): KindLook? = entries.firstOrNull { it.id == id }
    }
}

/** The question while it is open, over whatever place stands there. */
@Composable
fun RestoreChoice(question: RestoreQuestion) {
    val unnamed = label(R.string.settings__deviceFallbackUnknown)
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(question) {
        val stop = question.subscribe { tick++ }
        onDispose { stop() }
    }
    var shown by remember(question) { mutableStateOf<RestoreQuestion.Shown?>(null) }
    LaunchedEffect(question, tick) { shown = withContext(Dispatchers.Default) { question.read(unnamed) } }
    val now = shown ?: return

    val scope = rememberCoroutineScope()
    // Everything is on: the question may leave something out, never keep something back unseen.
    var off by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var period by rememberSaveable { mutableIntStateOf(PERIODS.lastIndex) }
    var searching by rememberSaveable { mutableStateOf(true) }
    var saving by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf(false) }
    val press = remember { RefusedPress() }
    LaunchedEffect(Unit) {
        delay(SEARCH_GRACE_MS)
        searching = false
    }
    val decide = { nothing: Boolean ->
        if (!saving) {
            saving = true
            scope.launch {
                val stored = withContext(Dispatchers.Default) {
                    question.choose(if (nothing) emptyList() else question.kinds().filterNot { it in off }, PERIODS[period])
                }
                refused = !stored
                saving = false
                if (stored) shown = null else press.tell()
            }
        }
    }
    RestoreChoiceDialog(
        now, off, period, searching, saving, refused, press,
        onKind = { id, on -> off = if (on) off - id else off + id },
        onPeriod = { period = it },
        onNothing = { decide(true) },
        onConfirm = { decide(false) },
    )
}

@Composable
private fun RestoreChoiceDialog(
    shown: RestoreQuestion.Shown,
    off: List<String>,
    period: Int,
    searching: Boolean,
    saving: Boolean,
    refused: Boolean,
    press: RefusedPress,
    onKind: (String, Boolean) -> Unit,
    onPeriod: (Int) -> Unit,
    onNothing: () -> Unit,
    onConfirm: () -> Unit,
) {
    val c = Aregoland.colors
    val title = label(R.string.restore__title)
    BasicAlertDialog(
        onDismissRequest = {},
        modifier = Modifier.semantics { paneTitle = title },
        properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
    ) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.text, modifier = Modifier.semantics { heading() })
                Text(label(R.string.restore__intro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                // Both live places stand from the start (0.1.64); this one and the refusal under the buttons.
                Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                    NoticeBox(
                        NoticeKind.INFO,
                        when {
                            shown.devices > 0 -> pluralStringResource(R.plurals.restore__foundDevices, shown.devices, shown.devices.toString())
                            searching -> label(R.string.restore__searchingDevices)
                            else -> label(R.string.restore__noDevices)
                        },
                    )
                }
                Column(Modifier.fillMaxWidth()) {
                    Text(label(R.string.restore__periodTitle), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
                    Text(label(R.string.restore__periodHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted, modifier = Modifier.padding(bottom = 8.dp))
                    Segments(
                        PERIODS.map { days -> if (days == null) label(R.string.restore__periodAll) else pluralStringResource(R.plurals.restore__periodDays, days, days.toString()) },
                        period,
                        enabled = !saving,
                        least = 48.dp,
                        onSelect = onPeriod,
                    )
                }
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(label(R.string.restore__kindsTitle), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
                    for (row in shown.rows) KindLook.of(row.id)?.let { look -> KindRow(row, look, row.id !in off, !saving) { onKind(row.id, it) } }
                }
                NoticeBox(NoticeKind.INFO, label(R.string.restore__basicsHint))
                Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onConfirm, enabled = !saving, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.restore__confirm)) }
                    OutlinedButton(onClick = onNothing, enabled = !saving, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.restore__nothing)) }
                    // Directly under the pressed button, and into view with every refused press.
                    Box(Modifier.refusalInView(press).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                        if (refused) StorageCard(full = true, Modifier.padding(top = 4.dp), R.string.restore__storageFullTitle, R.string.restore__storageFullBody)
                    }
                }
            }
        }
    }
}

/** One kind: its tile, how much there is and from which device, the switch over the whole row. */
@Composable
private fun KindRow(row: RestoreQuestion.Row, look: KindLook, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val c = Aregoland.colors
    val (ink, ground) = c.tone(look.tone)
    val locale = appFormatLocale()
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(c.surface2).border(1.dp, c.line, shape)
            .toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(36.dp).background(ground, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
            Glyph(look.glyph, contentDescription = null, tint = ink, size = 18.dp)
        }
        Column(Modifier.weight(1f)) {
            Text(label(look.title), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
            Text(
                if (row.items > 0) {
                    pluralStringResource(
                        R.plurals.restore__groupAmount, row.items.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
                        NumberFormat.getIntegerInstance(locale).format(row.items), amount(row.bytes, locale), row.devices.joinToString(", "),
                    )
                } else {
                    label(R.string.restore__groupEmpty)
                },
                style = MaterialTheme.typography.bodySmall,
                color = c.textMuted,
            )
            look.hint?.let { Text(label(it), style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
        }
        Switch(checked = on, onCheckedChange = null, enabled = enabled)
    }
}

/** `formatBytes` of the web's dialog. */
private fun amount(bytes: Long, locale: Locale): String = when {
    bytes < 1024 -> "$bytes B"
    bytes < 1024 * 1024 -> "${Math.round(bytes / 1024.0)} KB"
    else -> String.format(locale, "%.1f MB", bytes / (1024.0 * 1024.0))
}
