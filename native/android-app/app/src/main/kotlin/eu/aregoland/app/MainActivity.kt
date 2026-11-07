package eu.aregoland.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import eu.aregoland.app.core.CoreSession
import eu.aregoland.app.ui.gallery.Gallery
import eu.aregoland.app.ui.theme.AregolandTheme

/**
 * The one activity. It opens the core at start (CoreSession, cover 4076b); until
 * the frame and start screen are built on it (4076c) it shows the building-block
 * gallery, the same screen the JVM tests photograph.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CoreSession.start(this)
        enableEdgeToEdge()
        setContent {
            AregolandTheme {
                Gallery()
            }
        }
    }
}
