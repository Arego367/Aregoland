package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What the native QR screen „Mein Code" shows besides the code itself (card 4
 * adding a contact, cover 4477dm) — the read side of the web's
 * `useOwnContactCode` and the gates of `QRCodeScreen.tsx`:
 *
 *  * [mayShow]: the own code may be shown at all (`contact:qr-show`); below,
 *    the screen has no „Mein Code" (the web shows scan only);
 *  * [mayPassOn]: the code that leaves the room — the short code to read out,
 *    share and save (`contact:code-show`, 1349e);
 *  * [name]: my real name — the profile's first and last name, else the
 *    identity's, never a device id (961);
 *  * [alId]: my AL-ID as stored, null while the server has not given one.
 *
 * The code ([OwnContactCode]) registers; every rule here is the core's.
 */
class MyCode(private val core: AppCore, val code: OwnContactCode) {

    fun mayShow(): Boolean = has("contact:qr-show")

    fun mayPassOn(): Boolean = has("contact:code-show")

    fun name(): String {
        val profile = runCatching { core.local(PROFILE_KEY)?.let(::JSONObject) }.getOrNull()
        val full = listOf(profile?.optString("firstName"), profile?.optString("lastName"))
            .mapNotNull { it?.trim()?.ifEmpty { null } }.joinToString(" ")
        if (full.isNotEmpty()) return full
        val stored = runCatching {
            JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
        }.getOrNull()
        val own = stored?.let { runCatching { JSONObject(it).optString("displayName") }.getOrNull() }.orEmpty()
        return if (own.isEmpty() || isDeviceId(own)) "" else own
    }

    fun alId(): String? = code.alId()

    /** Calls [onChange] whenever a card that [name], [alId] or a gate reads changed, like a name an own device brought (4476gs); returns the unsubscribe. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(object : ChangeListener {
            // Nothing may leave a callback the core calls (4477ay).
            override fun changed(card: UByte) {
                if (card in WATCHED) runCatching { onChange() }
            }
        })
        return { core.unsubscribe(id) }
    }

    private fun has(feature: String): Boolean =
        runCatching { core.ask(CARD_APP, "fsk", JSONObject().put("q", "has").put("feature", feature)).orNull() == true }.getOrDefault(false)

    private fun isDeviceId(id: String): Boolean = core.ask(CARD_PEOPLE, "small", JSONObject().put("q", "isDeviceId").put("id", id)) == true

    internal companion object {
        const val PROFILE_KEY = "aregoland_profile"
        private val WATCHED = setOf(CARD_APP, CARD_ACCOUNT, CARD_PEOPLE)
    }
}
