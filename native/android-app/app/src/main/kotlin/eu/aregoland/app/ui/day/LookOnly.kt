package eu.aregoland.app.ui.day

import androidx.compose.runtime.staticCompositionLocalOf

/**
 * The fields below stand on a page only to look at — somebody else's task
 * (4477vw, 5.41, 163b): each shows its value and takes nothing (the web's
 * `disabled={readOnly}`). The form's own fields ask it themselves.
 */
internal val LocalLookOnly = staticCompositionLocalOf { false }
