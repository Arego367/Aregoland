package eu.aregoland.app.account

import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What the native first run reads and writes, all in the core (card 2
 * 2.4.13a, cover 4476ap) — the same calls as the web's `OnboardingScreen`:
 *
 *  * the privacy consent (card 0 part `fsk`, `consent` / `recordConsent`,
 *    `privacy-consent.ts`); it never leaves the device;
 *  * whether an account anchor is already stored (card 2 part `identity`,
 *    `eudiHash`) — the „Weiter mit deinem Konto" card hangs on the anchor, not
 *    on the identity (support #133);
 *  * the onboarding marker (`markOnboarding` / `onboardingDone`,
 *    `markOnboardingDone` in `auth/fsk.ts`), set right after door A as on the
 *    web (1714) — before the level step, so a restart mid-choice never makes a
 *    second account.
 */
class FirstRunState(private val core: AppCore) {

    fun consentGiven(): Boolean = fsk(query = JSONObject().put("q", "consent")) == true

    fun recordConsent() {
        core.act(DeviceKeys.CARD_APP, JSONObject().put("fsk", JSONObject().put("op", "recordConsent")).toString())
    }

    fun accountHere(): Boolean {
        val q = JSONObject().put("identity", JSONObject().put("q", "eudiHash"))
        return (JSONTokener(core.query(DeviceKeys.CARD_ACCOUNT, q.toString())).nextValue() as? String).orEmpty().isNotEmpty()
    }

    fun onboardingDone(): Boolean = fsk(query = JSONObject().put("q", "onboardingDone")) == true

    fun markOnboarding() {
        core.act(DeviceKeys.CARD_APP, JSONObject().put("fsk", JSONObject().put("op", "markOnboarding")).toString())
    }

    private fun fsk(query: JSONObject): Any? =
        JSONTokener(core.query(DeviceKeys.CARD_APP, JSONObject().put("fsk", query).toString())).nextValue()
}
