package eu.aregoland.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.conflate

/**
 * Runs [read] now and again whenever [tick] moved on. A read that has begun
 * ends and shows before the next one starts, and changes that came meanwhile
 * are ONE further read. With [tick] as a key of the effect instead, every
 * change threw the running read away: under steady traffic a page stayed
 * empty for seconds (4477yp). Other [keys] (another day, another person)
 * still start afresh.
 */
@Composable
internal fun Reread(vararg keys: Any?, tick: () -> Int, read: suspend () -> Unit) {
    LaunchedEffect(*keys) { snapshotFlow(tick).conflate().collect { read() } }
}
