@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.OpenProposal
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.launch

/*
 * The guardian's side of a child's proposal (card 5 5.30, 4477ny): the band
 * under Alltag's header while something waits, and „Termin-Vorschläge"
 * (`ProposalsInboxModal`; a page natively) with „Annehmen" and „Ablehnen",
 * the latter with an optional note to the child.
 */

/** The band „n Termin-Vorschläge von deinen Kindern"; a tap opens the page. */
@Composable
internal fun ProposalBand(count: Int, onOpen: () -> Unit) {
    val colors = Aregoland.colors
    Column(Modifier.fillMaxWidth().background(colors.accentSoft)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onOpen).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SignLine(R.drawable.ic_inbox, 16.sp, MaterialTheme.typography.labelLarge, colors.accent, 8.dp, Modifier.weight(1f)) {
                Text(
                    pluralStringResource(R.plurals.calendar__proposal__bannerLabel, count, count.toString()),
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.accent,
                )
            }
            // The sentence says the number already; the pill is for the eye.
            Text(
                count.toString(),
                modifier = Modifier.clearAndSetSemantics {}.background(colors.accent, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp),
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = colors.accentFg,
            )
        }
        HorizontalDivider(color = colors.line)
    }
}

/**
 * [busy] = an answer is being stored: no second tap. [onAnswer] is false where
 * the store refused: the line then stands under the buttons of that proposal,
 * and a note typed for the child stays in its field (4477agc).
 */
@Composable
internal fun AlltagProposalsPage(
    day: DayView,
    open: List<OpenProposal>,
    busy: Boolean,
    onAnswer: suspend (id: String, approved: Boolean, note: String?) -> Boolean,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val colors = Aregoland.colors
    var declining by rememberSaveable { mutableStateOf<String?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    val refusal = rememberRefusal(day)
    var refused by rememberSaveable { mutableStateOf<String?>(null) }
    val work = rememberCoroutineScope()
    fun decline(id: String?) {
        declining = id
        note = ""
        refusal.clear()
    }
    fun answer(id: String, approved: Boolean, why: String?) {
        if (busy) return
        refusal.clear()
        refused = id
        work.launch {
            if (!onAnswer(id, approved, why)) {
                refusal.tell(day)
            } else if (declining == id) {
                // A reason being typed at another proposal stays (4477agt).
                decline(null)
            }
        }
    }
    BackHandler { if (declining != null) decline(null) else onBack() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.calendar__proposal__inboxTitle)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).imePadding().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (open.isEmpty()) {
                    Text(
                        label(R.string.calendar__proposal__inboxEmpty),
                        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted,
                        textAlign = TextAlign.Center,
                    )
                }
                open.forEach { p ->
                    ProposalCard(
                        p,
                        busy = busy,
                        declining = declining == p.id,
                        note = note,
                        onNote = { note = it },
                        refusal = refusal.takeIf { refused == p.id },
                        onApprove = { answer(p.id, true, null) },
                        onDecline = { decline(p.id) },
                        onSendDecline = { answer(p.id, false, note) },
                        onCancel = { decline(null) },
                    )
                }
            }
        }
    }
}

@Composable
private fun ProposalCard(
    p: OpenProposal,
    busy: Boolean,
    declining: Boolean,
    note: String,
    refusal: Refusal?,
    onNote: (String) -> Unit,
    onApprove: () -> Unit,
    onDecline: () -> Unit,
    onSendDecline: () -> Unit,
    onCancel: () -> Unit,
) {
    val colors = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().background(colors.surface, RoundedCornerShape(12.dp)).border(1.dp, colors.line, RoundedCornerShape(12.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(p.title, modifier = Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold), color = colors.text)
        Text("${p.date} ${p.startTime}", style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        Text(label(R.string.calendar__proposal__fromChild, p.child), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        if (!p.note.isNullOrEmpty()) {
            Text(
                p.note,
                modifier = Modifier.fillMaxWidth().background(colors.surface2, RoundedCornerShape(8.dp)).padding(8.dp),
                style = MaterialTheme.typography.bodySmall,
                color = colors.textMuted,
            )
        }
        if (!declining) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onApprove, enabled = !busy, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_check, contentDescription = null, size = 16.dp)
                    Text(label(R.string.calendar__proposal__approve), modifier = Modifier.padding(start = 8.dp))
                }
                OutlinedButton(onClick = onDecline, enabled = !busy, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_circle_x, contentDescription = null, size = 16.dp)
                    Text(label(R.string.calendar__proposal__decline), modifier = Modifier.padding(start = 8.dp))
                }
            }
        } else {
            OutlinedTextField(
                value = note,
                onValueChange = onNote,
                label = { Text(label(R.string.calendar__proposal__declinePlaceholder)) },
                minLines = 2,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onSendDecline,
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                ) { Text(label(R.string.calendar__proposal__declineConfirm)) }
                OutlinedButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
            }
        }
        if (refusal != null) RefusalLine(refusal)
    }
}
