package eu.aregoland.app.onboarding

import androidx.compose.material3.Text
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import eu.aregoland.app.R
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.FirstRunState
import eu.aregoland.app.account.OwnAccount
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.app.ui.onboarding.FirstRun
import eu.aregoland.app.ui.theme.AregolandTheme
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
 * The first run's state in the real core and its flow on screen (cover 4476ap):
 * consent is kept only after the tick and „Weiter"; door A sets the onboarding
 * marker before the level step; a failed door A shows „Erneut versuchen" and
 * sets nothing; with an anchor stored, „Weiter mit deinem Konto" lets in
 * without making anything. The door cards are found by their name (the card
 * carries it, 4476az).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FirstRunTest {

    @get:Rule
    val dir = TemporaryFolder()

    @get:Rule
    val compose = createComposeRule()

    private fun openCore(): AppCore {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        return (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
    }

    private fun s(id: Int) = ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

    private val done = OwnAccount.Result.Done("a".repeat(64), DeviceKeys.Identity("dev", null, null, ""), registered = true, status = 200)

    @Test
    fun theStateLivesInTheCore() {
        val state = FirstRunState(openCore())
        assertFalse(state.consentGiven())
        assertFalse(state.accountHere())
        assertFalse(state.onboardingDone())
        state.recordConsent()
        assertTrue(state.consentGiven())
        state.markOnboarding()
        assertTrue(state.onboardingDone())
    }

    @Test
    fun consentThenDoorAThenTheLevelStep() {
        RuntimeEnvironment.setQualifiers("de")
        val core = openCore()
        val state = FirstRunState(core)
        var created = 0
        var completed = false
        compose.setContent {
            AregolandTheme {
                FirstRun(state, createAccount = { created++; done }, onComplete = { completed = true }) { _ -> Text("LEVEL STEP") }
            }
        }
        val next = s(R.string.onboarding__consentContinue)
        compose.onNodeWithText(next).performScrollTo().assertIsNotEnabled()
        compose.onNodeWithText(s(R.string.onboarding__consentCheckbox)).performScrollTo().performClick()
        compose.onNodeWithText(next).assertIsEnabled().performClick()
        assertTrue(state.consentGiven())
        // No anchor: only door A; the device door is not shown.
        compose.onNodeWithContentDescription(s(R.string.onboarding__doorExistingTitle), substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription(s(R.string.onboarding__doorDeviceTitle), substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription(s(R.string.onboarding__doorEudiTitle), substring = true).performClick()
        compose.waitUntil(5_000) { state.onboardingDone() }
        compose.onNodeWithText("LEVEL STEP").assertExists()
        assertEquals(1, created)
        assertFalse(completed)
    }

    @Test
    fun aFailedDoorAOffersTryAgainAndSetsNothing() {
        RuntimeEnvironment.setQualifiers("de")
        val state = FirstRunState(openCore())
        state.recordConsent()
        var answer: OwnAccount.Result = OwnAccount.Result.Unreadable
        compose.setContent {
            AregolandTheme { FirstRun(state, createAccount = { answer }, onComplete = {}) { Text("LEVEL STEP") } }
        }
        compose.onNodeWithContentDescription(s(R.string.onboarding__doorEudiTitle), substring = true).performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTextCount(s(R.string.common__retry)) > 0 }
        assertFalse(state.onboardingDone())
        answer = done
        compose.onNodeWithText(s(R.string.common__retry)).performClick()
        compose.waitUntil(5_000) { state.onboardingDone() }
        compose.onNodeWithText("LEVEL STEP").assertExists()
    }

    @Test
    fun anAccountAlreadyHereLetsInWithoutMakingAnything() {
        RuntimeEnvironment.setQualifiers("de")
        val core = openCore()
        core.act(DeviceKeys.CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "anchor").put("hash", "b".repeat(64))).toString())
        val state = FirstRunState(core)
        state.recordConsent()
        var created = 0
        var completed = false
        compose.setContent {
            AregolandTheme { FirstRun(state, createAccount = { created++; done }, onComplete = { completed = true }) { Text("LEVEL STEP") } }
        }
        compose.onNodeWithContentDescription(s(R.string.onboarding__doorExistingTitle), substring = true).performClick()
        assertTrue(completed)
        assertEquals(0, created)
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTextCount(text: String) =
        onAllNodes(androidx.compose.ui.test.hasText(text)).fetchSemanticsNodes().size
}
