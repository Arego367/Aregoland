package eu.aregoland.app.dashboard

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import eu.aregoland.app.R
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.app.ui.dashboard.AppHome
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.Place
import eu.aregoland.app.ui.dashboard.PlaceStack
import eu.aregoland.app.ui.theme.AregolandTheme
import eu.aregoland.core.AppCore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The places after the first run (cover 4477f, designer order 4477i):
 *
 *  * the stack: open, back, the same place not twice in a row, unknown saved
 *    keys dropped, a module the gate no longer shows dropped;
 *  * on screen against the real core: a tile opens its page („Alltag kommt
 *    bald", the Bald badge), the system's back returns to the start page;
 *    Geld says the area is paused and has no badge; an avatar-menu entry opens
 *    its page with its own name; the header's arrow returns too.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AppHomeTest {

    @get:Rule
    val dir = TemporaryFolder()

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun openCore(): AppCore {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        return (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
    }

    private fun s(id: Int, vararg args: Any) = compose.activity.getString(id, *args)

    private fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }

    @Test
    fun theStackOpensGoesBackAndKeepsOnlyKnownPlaces() {
        val stack = PlaceStack(listOf("module:calendar", "module:nothing", "menu:SETTINGS", "menu:NOPE", "weather", "odd"))
        assertEquals(listOf("module:calendar", "menu:SETTINGS", "weather"), stack.keys)
        stack.open(Place.Weather)
        assertEquals(3, stack.keys.size)
        stack.open(Place.Module("cloud"))
        assertEquals(Place.Module("cloud"), stack.top)
        assertTrue(stack.back())
        assertEquals(Place.Weather, stack.top)
        assertTrue(stack.dropUnreachable { it != "calendar" })
        assertEquals(listOf("menu:SETTINGS", "weather"), stack.keys)
        assertFalse(stack.dropUnreachable { false })
        assertTrue(stack.back())
        assertTrue(stack.back())
        assertNull(stack.top)
        assertFalse(stack.back())
        assertEquals(Place.Menu(MenuEntry.HELP), Place.of("menu:HELP"))
    }

    @Test
    fun aTileOpensItsPageAndBackReturns() {
        // Tall enough that the lazy grid composes every tile.
        RuntimeEnvironment.setQualifiers("de-w411dp-h2000dp")
        val model = DashboardTiles(openCore())
        compose.setContent { AregolandTheme { AppHome(model) } }

        val calendar = s(R.string.dashboard__calendar)
        compose.onNodeWithContentDescription(calendar).performClick()
        compose.onNodeWithText(s(R.string.common__comingSoon, calendar)).assertExists()
        compose.onNodeWithText(s(R.string.dashboard__comingSoon).uppercase()).assertExists()

        back()
        compose.onNodeWithContentDescription(calendar).assertExists()
        compose.onNodeWithText(s(R.string.common__comingSoon, calendar)).assertDoesNotExist()
    }

    @Test
    fun moneySaysPausedWithoutBadge() {
        // Tall enough that the lazy grid composes every tile.
        RuntimeEnvironment.setQualifiers("de-w411dp-h2000dp")
        val model = DashboardTiles(openCore())
        compose.setContent { AregolandTheme { AppHome(model) } }

        compose.onNodeWithContentDescription(s(R.string.dashboard__pay)).performClick()
        compose.onNodeWithText(s(R.string.money__devPausedNotice)).assertExists()
        compose.onNodeWithText(s(R.string.dashboard__comingSoon).uppercase()).assertDoesNotExist()
        compose.onNodeWithContentDescription(s(R.string.common__back)).performClick()
        compose.onNodeWithText(s(R.string.money__devPausedNotice)).assertDoesNotExist()
    }

    @Test
    fun aMenuEntryOpensItsPage() {
        // Tall enough that the lazy grid composes every tile.
        RuntimeEnvironment.setQualifiers("de-w411dp-h2000dp")
        val model = DashboardTiles(openCore())
        compose.setContent { AregolandTheme { AppHome(model) } }

        compose.onNodeWithContentDescription(s(R.string.common__menu)).performClick()
        val settings = s(R.string.common__settings)
        compose.onNodeWithText(settings).performClick()
        compose.onNodeWithText(s(R.string.common__comingSoon, settings)).assertExists()
        back()
        compose.onNodeWithText(s(R.string.common__comingSoon, settings)).assertDoesNotExist()
    }
}
