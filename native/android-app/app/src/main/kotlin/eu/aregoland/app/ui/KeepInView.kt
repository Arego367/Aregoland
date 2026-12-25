package eu.aregoland.app.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged

/**
 * Keeps a row with a text field in sight while somebody writes in it (4477yu):
 * what stands [above] it can grow meanwhile and push it behind the keyboard.
 * Compose scrolls to a field only when it takes the focus, not when it moves.
 * Without the focus nothing scrolls.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun Modifier.keepInView(above: Any?): Modifier {
    val requester = remember { BringIntoViewRequester() }
    var writing by remember { mutableStateOf(false) }
    LaunchedEffect(above) {
        if (!writing) return@LaunchedEffect
        // The next frame: only then does the row stand at its new place.
        withFrameNanos {}
        requester.bringIntoView()
    }
    return this.bringIntoViewRequester(requester).onFocusChanged { writing = it.hasFocus }
}
