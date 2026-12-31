package eu.aregoland.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.SaveableStateHolder

/**
 * One of several pages at the same place, its state kept while another stands
 * there (4478au). Always this, never `SaveableStateProvider` on its own: it
 * hands the nodes of the page before to the next one, and between two pages of
 * the same build the app then drew nothing more until it was started again,
 * while taps and the screen reader went on.
 */
@Composable
internal fun SaveableStateHolder.KeptPage(name: String, content: @Composable () -> Unit) = key(name) { SaveableStateProvider(name, content) }
