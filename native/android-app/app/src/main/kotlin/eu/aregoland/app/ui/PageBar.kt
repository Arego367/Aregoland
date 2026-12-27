package eu.aregoland.app.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The bottom bar of a page (0 App Module.md 0.1.124, 4477afx): its ground goes
 * down to the edge of the screen, its buttons end above the phone's swipe
 * strip. The room above the keyboard is made once for all pages in
 * MainActivity, and what it takes no longer counts here: with the keyboard
 * open there is no second gap.
 */
@Composable
internal fun PageBar(content: @Composable () -> Unit) {
    Surface(color = Aregoland.colors.surface) {
        Column {
            HorizontalDivider(color = Aregoland.colors.line)
            Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp), contentAlignment = Alignment.Center) { content() }
        }
    }
}

/** The same room under a single button that stands on the page's own ground. */
@Composable
internal fun PlainPageBar(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp)) { content() }
}
