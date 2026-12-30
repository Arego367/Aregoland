package eu.aregoland.app.ui.onboarding

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import eu.aregoland.app.account.FirstRunState
import eu.aregoland.app.account.JoinAccount
import eu.aregoland.app.account.OwnAccount
import eu.aregoland.app.ui.legal.LegalPageScreen
import eu.aregoland.app.ui.legal.LegalPages
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The native first run (card 2 2.4.13a, cover 4476ap) — the web's
 * `OnboardingScreen`; the way back without another device is not built yet (4476ce):
 *
 *  1. the privacy gate until consent is kept in the core (skipped when it is);
 *     the two read links open the legal pages full screen (4476ao);
 *  2. the door choice: „Weiter mit deinem Konto" when an anchor is stored —
 *     sets nothing but lets the person in (support #133) —, „Neues Konto
 *     anlegen" = [OwnAccount] off the main thread, its card disabled while it
 *     runs; then the onboarding marker at once (1714) and the level step;
 *  3. [levelStep] — the web's `FskLevelChoice`, then [onComplete];
 *  4. „Vorhandenes Konto hinzufügen" = [joinStep] (4476bv): no level step, the
 *     account has its level.
 *
 * A link the server may have taken before its answer came (2942aj) is settled
 * first ([settle]): taken → the person is in; before „Neues Konto anlegen" it
 * is asked again, so no second account is made beside it.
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
    settle: () -> JoinAccount.Staged,
    onComplete: () -> Unit,
    holdNotice: @Composable () -> Unit,
    joinStep: @Composable (onBack: () -> Unit, onDone: () -> Unit) -> Unit,
    levelStep: @Composable (onDone: () -> Unit) -> Unit,
) {
    var consentGiven by remember { mutableStateOf(state.consentGiven()) }
    // Read once on entering, as the web: the choice is about the state the person arrives in.
    val accountHere = remember { state.accountHere() }
    var checked by rememberSaveable { mutableStateOf(false) }
    var openDoc by rememberSaveable { mutableStateOf<LegalPages.Which?>(null) }
    var level by rememberSaveable { mutableStateOf(false) }
    var device by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(Unit) {
        val was = withContext(Dispatchers.IO) { runCatching { settle() }.getOrDefault(JoinAccount.Staged.UNKNOWN) }
        if (was == JoinAccount.Staged.ADOPTED) onComplete()
    }

    openDoc?.let { which ->
        LegalPageScreen(which, onBack = { openDoc = null })
        return
    }
    if (level) {
        FirstRunPage(welcome = false) { levelStep(onComplete) }
        return
    }
    if (device) {
        FirstRunPage(welcome = false) { joinStep({ device = false }, onComplete) }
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
            // The notice's place stands empty from the start (it is read out when it comes) and adds no gap.
            Column {
                holdNotice()
                DoorChoice(
                    accountHere = accountHere,
                    busy = busy,
                    failed = failed,
                    onExisting = onComplete,
                    onDevice = { device = true },
                    onCreate = {
                        if (!busy) {
                            busy = true
                            failed = false
                            scope.launch {
                                val lying = withContext(Dispatchers.IO) { runCatching { settle() }.getOrDefault(JoinAccount.Staged.UNKNOWN) }
                                if (lying == JoinAccount.Staged.ADOPTED) {
                                    onComplete()
                                    return@launch
                                }
                                val made = if (lying == JoinAccount.Staged.UNKNOWN) null else withContext(Dispatchers.IO) { runCatching { createAccount() }.getOrNull() }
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
}
