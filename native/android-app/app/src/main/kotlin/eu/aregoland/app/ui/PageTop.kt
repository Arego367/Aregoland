package eu.aregoland.app.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The top bar of EVERY page (0 App Module.md 0.1.1, Vision rule 173; the web's
 * AppHeader): on the page's own ground, closed by a line. [under] belongs to
 * the bar and stands above the line, e.g. an opened search field.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PageTop(
    title: @Composable () -> Unit,
    navigationIcon: @Composable () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
    under: @Composable () -> Unit = {},
) {
    val c = Aregoland.colors
    Column {
        TopAppBar(
            title = title,
            navigationIcon = navigationIcon,
            actions = actions,
            colors = TopAppBarDefaults.topAppBarColors(containerColor = c.background, scrolledContainerColor = c.background),
        )
        under()
        HorizontalDivider(color = c.line)
    }
}
