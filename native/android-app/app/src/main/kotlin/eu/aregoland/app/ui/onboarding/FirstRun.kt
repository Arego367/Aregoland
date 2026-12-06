package eu.aregoland.app.ui.onboarding

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import eu.aregoland.app.account.FirstRunState
import eu.aregoland.app.account.OwnAccount
import eu.aregoland.app.ui.legal.LegalPageScreen
import eu.aregoland.app.ui.legal.LegalPages
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The native first run (card 2 2.4.13a, cover 4476ap) — the web's
 * `OnboardingScreen` without the two doors not built yet:
 *
 *  1. the privacy gate until consent is kept in the core (skipped when it is);
 *     the two read links open the legal pages full screen (4476ao);
 *  2. the door choice: „Weiter mit deinem Konto" when an anchor is stored —
 *     sets nothing but lets the person in (support #133) —, „Neues Konto
 *     anlegen" = [OwnAccount] off the main thread, its card disabled while it
 *     runs; then the onboarding marker at once (1714) and the level step;
 *  3. [levelStep] — the web's `FskLevelChoice`, then [onComplete].
 *
 * Door A fails only when the stored identity does not read or the key store
 * refuses it; a refused or unreachable registration is no failure (it is
 * offered again, 611j). The web shows nothing then; here a danger notice with
 * „Erneut versuchen" stands under the card (designer order 4476aa).
 */
@Composable
fun FirstRun(
    state: FirstRunState,
    createAccount: () -> OwnAccount.Result,
    onComplete: () -> Unit,
    levelStep: @Composable (onDone: () -> Unit) -> Unit,
) {
    var consentGiven by remember { mutableStateOf(state.consentGiven()) }
    // Read once on entering, as the web: the choice is about the state the person arrives in.
    val accountHere = remember { state.accountHere() }
    var checked by rememberSaveable { mutableStateOf(false) }
    var openDoc by rememberSaveable { mutableStateOf<LegalPages.Which?>(null) }
    var level by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    openDoc?.let { which ->
        LegalPageScreen(which, onBack = { openDoc = null })
        return
    }
    if (level) {
        FirstRunPage(welcome = false) { levelStep(onComplete) }
        return
    }
    FirstRunPage(welcome = true) {
        if (!consentGiven) {
            ConsentGate(
                checked = checked,
                onCheckedChange = { checked = it },
                onReadPrivacy = { openDoc = LegalPages.Which.PRIVACY },
                onReadTerms = { openDoc = LegalPages.Which.TERMS },
                onContinue = {
                    if (checked) {
                        state.recordConsent()
                        consentGiven = true
                    }
                },
            )
        } else {
            DoorChoice(
                accountHere = accountHere,
                busy = busy,
                failed = failed,
                onExisting = onComplete,
                onCreate = {
                    if (!busy) {
                        busy = true
                        failed = false
                        scope.launch {
                            val made = withContext(Dispatchers.IO) { runCatching { createAccount() }.getOrNull() }
                            busy = false
                            if (made is OwnAccount.Result.Done) {
                                state.markOnboarding()
                                level = true
                            } else {
                                failed = true
                            }
                        }
                    }
                },
            )
        }
    }
}
