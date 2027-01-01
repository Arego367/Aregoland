package eu.aregoland.app.ui

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import eu.aregoland.app.ui.theme.Aregoland

/** The head of the pages below wears [ground] with the lettering [ink]: a house's colour (6.142). */
internal class HeadPaint(val ground: Color, val ink: Color)

internal val LocalHeadPaint = compositionLocalOf<HeadPaint?> { null }

/**
 * The top bar of EVERY page (0 App Module.md 0.1.1, Vision rule 173; the web's
 * AppHeader): on the page's own ground, closed by a line. [under] belongs to
 * the bar and stands above the line, e.g. an opened search field. [ground]
 * with [ink] = the bar of a page with a colour of its own (a house, card 6).
 * Where both do not fit, on a phone lying across above its keyboard, the title
 * row gives way: the field stays whole, and the row is back with the room
 * (4478fz).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PageTop(
    title: @Composable () -> Unit,
    navigationIcon: @Composable () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
    ground: Color? = LocalHeadPaint.current?.ground,
    ink: Color = LocalHeadPaint.current?.ink ?: Color.Unspecified,
    under: @Composable () -> Unit = {},
) {
    val c = Aregoland.colors
    val bar = ground ?: c.background
    if (ground != null) StatusBarInk(dark = ink == Color.Black)
    val insets = TopAppBarDefaults.windowInsets
    Layout(
        content = {
            Box {
                TopAppBar(
                    title = title,
                    navigationIcon = navigationIcon,
                    actions = actions,
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = bar,
                        scrolledContainerColor = bar,
                        navigationIconContentColor = ink,
                        titleContentColor = ink,
                        actionIconContentColor = ink,
                    ),
                )
            }
            Column { under() }
            Box { HorizontalDivider(color = c.line) }
        },
    ) { parts, room ->
        val free = room.copy(minHeight = 0)
        val (row, below, line) = parts.map { it.measure(free) }
        val whole = below.height == 0 || !room.hasBoundedHeight || row.height + below.height + line.height <= room.maxHeight
        val from = if (whole) row.height else insets.getTop(this)
        layout(maxOf(row.width, below.width, line.width), from + below.height + line.height) {
            if (whole) row.place(0, 0)
            below.place(0, from)
            line.place(0, from + below.height)
        }
    }
}

/** The clock and signs over a coloured bar follow its lettering, and go back with the page. */
@Composable
private fun StatusBarInk(dark: Boolean) {
    val view = LocalView.current
    val window = LocalActivity.current?.window ?: return
    DisposableEffect(window, dark) {
        val bars = WindowCompat.getInsetsController(window, view)
        val before = bars.isAppearanceLightStatusBars
        bars.isAppearanceLightStatusBars = dark
        onDispose { bars.isAppearanceLightStatusBars = before }
    }
}
