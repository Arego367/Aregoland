package eu.aregoland.plugin.nativebridge

import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ist die Activity gerade sichtbar (resumed)? Prozessweit, weil der FCM-Dienst
 * ([AregolandFcmService]) ohne lebende WebView laufen kann und daran entscheidet,
 * ob er eine native Anruf-/Nachrichten-Benachrichtigung zeigt (Aufgabe 497s).
 *
 * Eigene Datei statt im Companion des Tauri-Plugins (2711p): die Kotlin-Hülle
 * (native/android) übersetzt den FCM-Dienst mit, die Tauri-Glue aber nicht. Beide
 * Glues setzen genau diesen einen Wert.
 */
object AppVisibility {
    @JvmField
    val visible = AtomicBoolean(false)
}
