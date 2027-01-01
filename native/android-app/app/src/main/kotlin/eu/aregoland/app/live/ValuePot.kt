package eu.aregoland.app.live

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.isoMs
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A setting that is one value of the account (the web's `registerSyncedValue`,
 * `potSpecForValue`; card 2 2.7.12): one entry with a fixed id, the later
 * change wins by its own stamp under [stampKey], a value of `null` was cleared
 * on purpose. Which value wins is the core's (card 2 `sync` `valueRow`,
 * `valueTake`, `valueTaken`).
 */
internal abstract class ValuePot(private val core: AppCore, name: String, private val stampKey: String = "aregoland_sync_at_$name") : SyncPot(name) {
    /** What the own devices get, as JSON text; [NONE] for no value. */
    protected abstract fun value(): String

    /** Writes a sibling's value; false when the store refused it. */
    protected abstract fun store(value: String): Boolean

    /** The value lies here now. */
    protected open fun taken(value: String) = Unit

    override fun idOf(item: JSONObject) = ID

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun wire() {
        sync(JSONObject().put("op", "valueWire").put("pot", name).put("key", stampKey).put("ser", value()))
    }

    override fun read(): List<JSONObject> {
        val value = value()
        val at = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "valueRow").put("key", stampKey).put("empty", value == NONE)).orNull() as? String
            ?: return emptyList()
        return listOf(JSONObject().put("id", ID).put("value", JSONTokener(value).nextValue()).put("updatedAt", at))
    }

    override fun take(item: JSONObject): Boolean {
        val has = item.has("value")
        val value = if (has) item.get("value").let { if (it is String) JSONObject.quote(it) else it.toString() } else ""
        val at = stampOf(item)
        val plan = sync(
            JSONObject().put("op", "valueTake").put("pot", name).put("key", stampKey).put("has", has).put("oldest", false)
                .put("cur", has && value() != NONE).put("curAt", 0).put("incAt", 0).put("stampMs", if (has) stamp() else 0L)
                .put("incTs", if (has) isoMs(at) else 0L).put("refused", false).put("ser", value),
        )
        if (!plan.optBoolean("take")) {
            if (plan.optBoolean("deferred")) throw NotYet()
            return false
        }
        val stored = store(value)
        val done = sync(
            JSONObject().put("op", "valueTaken").put("pot", name).put("key", stampKey).put("ok", stored)
                .put("stampMs", if (stored) stamp() else 0L).put("updatedAt", at).put("incTs", isoMs(at)),
        )
        if (done.optBoolean("deferred")) throw NotYet()
        taken(value)
        return true
    }

    /** A value is overwritten, never taken out. */
    override fun drop(id: String) = false

    private fun stamp(): Long = isoMs(core.local(stampKey).orEmpty())

    private fun sync(a: JSONObject): JSONObject =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("sync", a).toString())).nextValue() as? JSONObject ?: JSONObject()

    internal companion object {
        /** No value, as JSON text. */
        const val NONE = "null"

        /** `VALUE_ID` of the web's engine. */
        private const val ID = "v"
    }
}
