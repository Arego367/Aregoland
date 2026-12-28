package eu.aregoland.app.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier

/*
 * A refusal is seen, too (card 0, 0.1.64; the web's `refusal-in-view.ts`,
 * 4477aig): it stands below what was pressed, and in a list that scrolls that
 * place may lie outside the visible part, so the press looked like nothing.
 * Every line that says why a press failed carries [refusalInView].
 */

/** The refused presses of one place; each is shown once, however often its line is composed. */
internal class RefusedPress {
    internal var count by mutableIntStateOf(0)
        private set
    private var shown = 0

    /** A press was refused, also with the same outcome as the one before. */
    fun tell() {
        count++
    }

    internal fun take(): Boolean = (shown < count).also { shown = count }
}

/** Brings the line into view once for each press that [press] was told of. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun Modifier.refusalInView(press: RefusedPress): Modifier {
    val requester = remember { BringIntoViewRequester() }
    LaunchedEffect(press, press.count) { if (press.take()) requester.show() }
    return this.bringIntoViewRequester(requester)
}

/**
 * For a place whose [reason] is taken back when the button is pressed, so it
 * comes anew with each refusal. [standing]: the place stands before the reason
 * does; a reason it opens with is no answer to a press and moves nothing.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun Modifier.refusalInView(reason: Any?, standing: Boolean = false): Modifier {
    val requester = remember { BringIntoViewRequester() }
    val opening = remember { booleanArrayOf(standing) }
    LaunchedEffect(reason) {
        val opened = opening[0]
        opening[0] = false
        if (reason != null && !opened) requester.show()
    }
    return this.bringIntoViewRequester(requester)
}

/** In the next frame: only then does the line have its size and place. */
@OptIn(ExperimentalFoundationApi::class)
private suspend fun BringIntoViewRequester.show() {
    withFrameNanos {}
    bringIntoView()
}
