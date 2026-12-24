@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.gallery

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.theme.Aregoland

/** 3a — frame and navigation. */
@Composable
internal fun FrameSection() {
    Block("0.1.1", "AppHeader · TopAppBar", padded = false) {
        TopAppBar(
            title = { BarTitle(label(R.string.common__settings)) },
            navigationIcon = {
                IconButton(onClick = {}) { Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl()) }
            },
            actions = {
                IconButton(onClick = {}) { Glyph(R.drawable.ic_user, label(R.string.common__menu)) }
            },
        )
    }
    Block("0.1.79", "Banner row · own row under the top bar", padded = false) {
        Surface(color = Aregoland.colors.warningSoft, contentColor = Aregoland.colors.text) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = Aregoland.colors.warning)
                Text(label(R.string.chat__delivery__announceNotDelivered), style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
    Block("0.1.22", "Dashboard · tile grid") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Modules.chunked(4).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { module ->
                        // The whole tile is one button named by the module; the glyph is silent.
                        Column(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                                .clickable(role = Role.Button, onClick = {})
                                .padding(vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            ModuleTile(module, size = 48.dp)
                            Text(
                                label(module.label),
                                style = MaterialTheme.typography.labelLarge,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                    repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
    Block("0.1.35", "Tab bar · PrimaryTabRow", padded = false) {
        var selected by remember { mutableIntStateOf(0) }
        val tabs = listOf(R.string.dashboard__menschen, R.string.dashboard__kreis, R.string.dashboard__calendar)
        PrimaryTabRow(selectedTabIndex = selected) {
            tabs.forEachIndexed { i, tab ->
                Tab(selected = i == selected, onClick = { selected = i }, text = { Text(label(tab)) })
            }
        }
    }
    Block("0.1.40", "Breadcrumb · own row of text buttons") {
        Line {
            val crumbs = listOf(R.string.common__settings, R.string.settings__notifications, R.string.settings__notifTypeReminders)
            crumbs.forEachIndexed { i, crumb ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = {}, modifier = Modifier.semantics { traversalIndex = i.toFloat() }) {
                        Text(label(crumb))
                    }
                    if (i < crumbs.lastIndex) {
                        // Mirrored in RTL like every directional glyph.
                        Glyph(
                            R.drawable.ic_chevron_right,
                            contentDescription = null,
                            tint = Aregoland.colors.textMuted,
                            size = 16.dp,
                            modifier = Modifier.mirrorInRtl(),
                        )
                    }
                }
            }
        }
    }
    Block("0.1.50", "Page margin · Material compact margin 16 dp") {
        Surface(
            color = Aregoland.colors.surface2,
            shape = MaterialTheme.shapes.small,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                label(R.string.settings__themeShareAppliedDesc),
                modifier = Modifier.padding(16.dp),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
    Spacer(Modifier.size(8.dp))
}
