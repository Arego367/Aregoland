@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.ProposalWish
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * „Termin vorschlagen" (card 5 5.30, `ProposalFormModal`; a page natively, as
 * the appointment form): a child not yet deciding for itself proposes an
 * appointment to its guardians. No repeat, no people, no colour. What it sent
 * last stands under the fields with the guardian's answer. Without a linked
 * guardian nothing is sent: the notice says so and the form stays open.
 */

/** Where the proposal form starts: the shown day, or the tapped free slot with its full hour. */
data class ProposalStart(val date: String, val startTime: String? = null)

/** The open form across a configuration change; nothing saved = none open. */
internal val ProposalStartSaver = listSaver<ProposalStart?, String?>(
    save = { if (it == null) emptyList() else listOf(it.date, it.startTime) },
    restore = { l -> if (l.isEmpty()) null else ProposalStart(l[0].orEmpty(), l[1]) },
)

/** [tick] moves with every change of the stores: the last proposals are read again (an answer came in). */
@Composable
fun AlltagProposalForm(day: DayView, start: ProposalStart, tick: Int, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var title by rememberSaveable { mutableStateOf("") }
    var date by rememberSaveable { mutableStateOf(start.date) }
    var time by rememberSaveable { mutableStateOf(start.startTime ?: FIRST_TIME) }
    var duration by rememberSaveable { mutableIntStateOf(DURATIONS.indexOfFirst { it.first == FIRST_DURATION }) }
    var note by rememberSaveable { mutableStateOf("") }
    var picking by rememberSaveable { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var last by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    LaunchedEffect(day, tick) { last = withContext(Dispatchers.Default) { runCatching { day.lastProposals(SHOWN_LAST) }.getOrDefault(emptyList()) } }

    if (picking) {
        BackHandler { picking = false }
        AlltagDatePage(
            value = date.takeIf(::isDate) ?: DayView.today(),
            pickMonth = false,
            onPick = { iso ->
                date = iso
                picking = false
            },
            onBack = { picking = false },
            onMenu = onMenu,
        )
        return
    }
    BackHandler(onBack = onDone)
    val scroll = rememberScrollState()

    val canSend = title.isNotBlank() && isDate(date) && TIME.matches(time) && !sending
    fun send() {
        if (!canSend) return
        sending = true
        val wish = ProposalWish(title, date, time, DURATIONS[duration].first, note)
        scope.launch {
            val sent = withContext(Dispatchers.Default) { runCatching { day.propose(wish) } }
            sending = false
            when (sent.getOrNull()) {
                true -> onDone()
                false -> Toast.makeText(context, R.string.calendar__proposal__noGuardian, Toast.LENGTH_LONG).show()
                // The store refused: the form stays open with what was typed.
                null -> notKept(day, context, scroll)
            }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.calendar__proposal__title)) },
                navigationIcon = {
                    IconButton(onClick = onDone) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            Surface(color = colors.surface) {
                Column {
                    HorizontalDivider(color = colors.line)
                    Box(Modifier.fillMaxWidth().imePadding().padding(16.dp), contentAlignment = Alignment.Center) {
                        Button(onClick = ::send, enabled = canSend, modifier = Modifier.widthIn(max = 512.dp).fillMaxWidth().heightIn(min = 48.dp)) {
                            Text(label(R.string.calendar__proposal__send))
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                StorageNotice(day)
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text(label(R.string.calendar__proposal__fieldTitle)) },
                    placeholder = { Text(label(R.string.calendar__proposal__placeholderTitle)) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DateField(label(R.string.calendar__proposal__fieldDate), date, { date = it }, { picking = true }, error = null, modifier = Modifier.weight(1f))
                    TimeField(label(R.string.calendar__proposal__fieldStartTime), time, enabled = true, error = null, modifier = Modifier.weight(1f)) { time = it }
                }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(label(R.string.calendar__proposal__fieldDuration), style = MaterialTheme.typography.labelMedium, color = colors.textMuted)
                    EvenSegments(DURATIONS.map { it.second }, duration) { duration = it }
                }
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    label = { Text(label(R.string.calendar__proposal__fieldNote)) },
                    placeholder = { Text(label(R.string.calendar__proposal__placeholderNote)) },
                    minLines = 2,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (last.isNotEmpty()) {
                    Group(label(R.string.calendar__proposal__recentLabel)) { last.forEach { LastProposal(it) } }
                }
            }
        }
    }
}

/** One sent proposal: the answer as a dot (its words read out), day, time and title. */
@Composable
private fun LastProposal(p: JSONObject) {
    val colors = Aregoland.colors
    val (dot, words) = when (p.optString("status")) {
        "pending" -> colors.warning to R.string.calendar__proposal__status__pending
        "approved" -> colors.accent to R.string.calendar__proposal__status__approved
        else -> colors.danger to R.string.calendar__proposal__status__declined
    }
    val spoken = label(words)
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(8.dp).background(dot, CircleShape).semantics { contentDescription = spoken })
        Text(
            "${p.optString("date")} ${p.optString("startTime")} — ${p.optString("title")}",
            style = MaterialTheme.typography.bodySmall,
            color = colors.textMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

private const val FIRST_TIME = "09:00"
private const val FIRST_DURATION = "1h"
private const val SHOWN_LAST = 3

/** The durations a proposal offers, as stored and as named. */
private val DURATIONS = listOf(
    "30min" to R.string.calendar__proposal__duration__n30min,
    "1h" to R.string.calendar__proposal__duration__n1h,
    "2h" to R.string.calendar__proposal__duration__n2h,
    "allday" to R.string.calendar__proposal__duration__allday,
)
