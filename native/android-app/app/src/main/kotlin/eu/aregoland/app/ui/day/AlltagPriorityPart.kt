package eu.aregoland.app.ui.day

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/*
 * Priorität (card 5 5.52, Welle D / 1080b; native 4477jx) in „Weitere
 * Angaben": Fest / Flexibel. While the draft lies in a block whose type makes
 * appointments „fest" and the person has not picked by hand, it stands at
 * Fest with the note „Automatisch fest (Block)". And under „Wann" the
 * time-block hint (5.10.2): per block that may not be interrupted, „Liegt im
 * Zeitblock '…' — für diesen Tag pausieren?" with „Ja, pausieren" (the pause
 * is written on save, bound to the appointment) and „Nein, ignorieren".
 * Which blocks the draft hits is the core's (`blocks` `formHits`).
 */

/** The priority row; [effective] is what is saved. */
@Composable
internal fun PriorityPart(autoFixed: Boolean, effective: String, onPick: (String) -> Unit) {
    val colors = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(R.string.calendar__priorityLabel), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        if (autoFixed) {
            Surface(color = colors.warningSoft, contentColor = colors.warning, shape = MaterialTheme.shapes.small) {
                Text(label(R.string.calendar__priorityAutoFixed), style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
            }
        }
        val options = listOf("fixed", "flexible")
        EvenSegments(
            listOf(R.string.calendar__priorityFixed, R.string.calendar__priorityFlexible),
            options.indexOf(effective).coerceAtLeast(0),
        ) { onPick(options[it]) }
    }
}

/** The words of the priority in the „Weitere Angaben" line. */
@Composable
internal fun priorityWords(autoFixed: Boolean, effective: String): String = label(
    when {
        autoFixed -> R.string.calendar__form__priorityAuto
        effective == "fixed" -> R.string.calendar__priorityFixed
        else -> R.string.calendar__priorityFlexible
    },
)

/** One time-block hint (`NoticeBox` warning). */
@Composable
internal fun BlockHint(name: String, onPause: () -> Unit, onIgnore: () -> Unit) {
    val colors = Aregoland.colors
    Surface(color = colors.warningSoft, contentColor = colors.text, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = colors.warning)
                Text(label(R.string.calendar__tbHintInBlock, name), style = MaterialTheme.typography.bodyMedium)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onPause,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.warning, contentColor = colors.surface),
                    modifier = Modifier.weight(1f),
                ) { Text(label(R.string.calendar__tbHintPause)) }
                OutlinedButton(onClick = onIgnore, modifier = Modifier.weight(1f)) { Text(label(R.string.calendar__tbHintIgnore)) }
            }
        }
    }
}
