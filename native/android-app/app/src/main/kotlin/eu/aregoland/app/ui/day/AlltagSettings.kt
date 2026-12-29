package eu.aregoland.app.ui.day

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/*
 * What Alltag's settings pages share (card 5 5.71): every row stands as it is
 * stored. A change is written, then read again; one the store refused leaves
 * the old value and says so under its row.
 */

/** The stored settings of one page, [value] = null until read. All of it on the main thread. */
internal class StoredSettings<T : Any>(private val day: DayView, private val scope: CoroutineScope) {
    var value by mutableStateOf<T?>(null)
        private set

    /** Grows with every refused change: a field that keeps its own text goes back to the stored value. */
    var refused by mutableIntStateOf(0)
        private set

    var source: () -> T? = { null }
    private val writing = Mutex()
    private var waiting = 0

    /** Not while a change waits: what is read in between would undo on screen what was just typed. */
    suspend fun reread() {
        if (waiting > 0) return
        val read = source
        withContext(Dispatchers.Default) { runCatching(read).getOrNull() }?.let { value = it }
    }

    /** One after the other, so every tap counts. [onEnd] comes in either case, before [onStored] or [onRefused]. */
    fun write(at: Refusal, onStored: () -> Unit = {}, onEnd: () -> Unit = {}, onRefused: () -> Unit = {}, change: () -> Unit) {
        at.clear()
        waiting++
        scope.launch {
            writing.withLock {
                val stored = withContext(Dispatchers.Default) { runCatching(change).isSuccess }
                waiting--
                reread()
                onEnd()
                if (stored) {
                    onStored()
                } else {
                    refused++
                    onRefused()
                    at.tell(day)
                }
            }
        }
    }
}

/** [source] reads the page's values off the main thread; read again whenever something of Alltag changed. */
@Composable
internal fun <T : Any> rememberStoredSettings(day: DayView, vararg keys: Any?, source: () -> T?): StoredSettings<T> {
    val scope = rememberCoroutineScope()
    val settings = remember(day) { StoredSettings<T>(day, scope) }
    settings.source = source
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    Reread(day, *keys, tick = { tick }) { settings.reread() }
    return settings
}

/** One row of the card, a line between it and the one before. */
@Composable
internal fun SettingPart(first: Boolean = false, content: @Composable () -> Unit) {
    if (!first) HorizontalDivider(color = Aregoland.colors.line)
    Column(Modifier.fillMaxWidth().padding(12.dp)) { content() }
}
