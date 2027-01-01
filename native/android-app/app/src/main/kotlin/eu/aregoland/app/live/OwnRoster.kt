package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.AccountDevices
import eu.aregoland.app.account.AccountKey
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.nest.OwnNestCard
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerPacket
import eu.aregoland.core.PeerSent
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * My device list on its way to my contacts (card 4 4.49, 4.79; cover 4476,
 * part 4476ff) — the web's `buildMyDeviceRosterMessage`
 * (`device-roster-share.ts`), `flushDeviceRoster` and
 * `useDeviceRosterBroadcast`; [LineRoster] is the way in. A contact learns
 * from it that all my devices are one person, and reaches the others while
 * one is gone.
 *
 * It goes on the proven line only: whenever that line stands (anew), and to
 * every standing one a moment after the list changed. Whoever is away gets it
 * at the next meeting. Signed by the device key (kept per version of the
 * list) and by the account key; the origin proof only when this device stands
 * in the list with its certificate. What an ordinary contact gets of a device
 * is the core's (`rosters` `forPeer`, 3977), and so is every signed form.
 *
 * The receipt names what the other side holds (1817w): only then this device
 * counts there as introduced (`qRosterAck`, `qIntroduced`).
 *
 * The Nest card goes without a recipient's own line part (5146): the native
 * app does not fetch those keys yet.
 */
internal class OwnRoster(
    private val core: AppCore,
    private val self: LineSelf,
    private val links: PeerLinks,
    private val outbox: LineOutbox,
    private val accountKey: AccountKey,
    private val devices: AccountDevices,
) : QueueFamily {
    private val peers = RosterPeers(core)
    private val armed = AtomicBoolean(false)
    private var stopHearing: (() -> Unit)? = null

    init {
        outbox.add(this)
        devices.onChanged = ::changed
    }

    fun start() {
        if (stopHearing != null) return
        stopHearing = links.listen { note ->
            // `Flush`: the line became proven, or the other side started over.
            if (note is PeerLinks.Note.Open || note is PeerLinks.Note.Flush) outbox.onThread(note.room) { share(note.room) }
        }
    }

    fun stop() {
        stopHearing?.invoke()
        stopHearing = null
    }

    /** The list changed: several changes in a row are one send. */
    private fun changed() {
        if (stopHearing == null || !armed.compareAndSet(false, true)) return
        outbox.later(GATHER_MS) {
            armed.set(false)
            for (room in links.provenRooms()) runCatching { share(room) }.onFailure { log(room, "roster not sent: ${it::class.simpleName}") }
        }
    }

    private fun share(room: String) {
        if (!links.isProven(room)) return
        val peer = outbox.targetOfRoom(room) ?: return
        if (!peers.any(peer)) return
        val msg = build(peer) ?: return
        val intro = outbox.queueAct(
            JSONObject().put("op", "qRosterMint").put("target", peer).put("claimNonce", nonce()).put("attestedNonce", nonce()),
        ) as? JSONObject
        intro?.let { msg.put("_ob", it.getString("claim")).put("_obAttested", it.getString("attested")) }
        val went = links.sendPacket(room, PeerPacket("sendDeviceRoster", null, msg.toString(), null)) is PeerSent.Went
        // 1817aa: opened only once it went, else a receipt would vouch for nothing.
        if (went && intro != null) outbox.queueAct(intro.put("op", "qRosterOpen"))
        log(room, if (went) "own roster sent: ${msg.getJSONArray("devices").length()} devices${if (msg.has("rosterAttestation")) ", proven" else ""}" else "own roster not sent")
    }

    /** `buildMyDeviceRosterMessage(peer)`; null while there is no list. */
    private fun build(peer: String): JSONObject? {
        val me = self.me() ?: return null
        accountKey.proofs()
        val list = devices.list().ifEmpty { return null }
        val at = devices.sharedAt()
        val quotedAt = JSONObject.quote(at)
        val mine = rosters("forPeer") { put("devices", JSONArray(list).toString()).put("family", peers.family(peer)) } as String
        val canonical = rosters("canonRoster") { put("devices", mine).put("updatedAt", quotedAt) } as String

        val msg = JSONObject().put("_t", "device_roster").put("senderDeviceId", me).put("devices", JSONArray(mine)).put("updatedAt", at)
            .put("signature", signature(at, canonical))
        val key = accountKey.publicKey()
        val sign = { text: String -> key?.let { core.accountKeySign(text) } ?: self.sign(text) }
        if (key != null) {
            core.accountKeySign(canonical)?.let { sig ->
                msg.put("accountKeyJwk", key).put("accountSignature", sig)
                accountKey.certificate()?.let { msg.put("accountKeyCert", it) }
            }
            val attestable = rosters("attestable") { put("devices", mine) } as String
            if (JSONArray(attestable).let { a -> (0 until a.length()).any { a.optJSONObject(it)?.optString("deviceId") == me } }) {
                val text = rosters("canonAttestation") { put("sender", JSONObject.quote(me)).put("devices", attestable).put("updatedAt", quotedAt) } as String
                core.accountKeySign(text)?.let { msg.put("rosterAttestation", it) }
            }
            accountKey.chain().takeIf { it.length() > 0 }?.let { msg.put("accountKeyLineage", it) }
            OwnNestCard(core).read()?.let { msg.put("nest", it) }
        }
        // 941: the names of my devices, and those I gave the recipient's own ones, each under a signature of its own.
        val profiles = rosters("canonProfiles") { put("devices", mine) } as String
        if (JSONObject(profiles).optJSONArray("profiles")?.length() != 0) sign(profiles)?.let { msg.put("profileSignature", it) }
        val given = namesFor(peer)
        if (given.length() > 0) sign(rosters("canonPeer") { put("rows", given.toString()) } as String)?.let { msg.put("peerProfiles", given).put("peerProfileSignature", it) }
        return msg
    }

    /** The device key's signature, once per version of the list; empty when it would not sign (the account key's carries it then). */
    private fun signature(at: String, canonical: String): String {
        (rosters("cachedSig") { put("updatedAt", at) } as? String)?.let { return it }
        val made = self.sign(canonical) ?: return ""
        core.act(CARD_ACCOUNT, JSONObject().put("rosters", JSONObject().put("op", "writeSig").put("updatedAt", at).put("signature", made)).toString())
        return made
    }

    /** `peerProfilesFor` (1561t): only names of the recipient itself and of devices proven to be theirs. */
    private fun namesFor(peer: String): JSONArray {
        val proven = JSONArray(rosters("attested") { put("contact", peer).put("ids", JSONArray(LineRoster.proven[peer].orEmpty())) } as String)
        val theirs = (0 until proven.length()).mapNotNull { proven.optJSONObject(it)?.optString("deviceId") }.toSet() + peer
        val all = JSONArray(rosters("peerNames") { this } as String)
        val out = JSONArray()
        for (i in 0 until all.length()) {
            val e = all.optJSONObject(i)?.takeIf { it.optString("deviceId") in theirs } ?: continue
            out.put(JSONObject().put("deviceId", e.get("deviceId")).put("name", e.get("name")).put("profileAt", e.get("profileAt")))
        }
        return out
    }

    // ── the queue's receipts ───────────────────────────────────────────────

    override fun acked(room: String, ids: List<String>) {
        val peer = outbox.targetOfRoom(room) ?: return
        for (id in ids) {
            val intro = outbox.queueAct(JSONObject().put("op", "qRosterAck").put("peer", peer).put("id", id)) as? JSONObject ?: continue
            outbox.queueAct(JSONObject().put("op", "qIntroduced").put("now", System.currentTimeMillis()).put("target", intro.getString("target")).put("attested", intro.getBoolean("attested")))
            log(room, "own roster received${if (intro.getBoolean("attested")) ", proven there" else ""}")
        }
    }

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> = emptyList()

    override fun flush(room: String) = Unit

    private fun rosters(q: String, with: JSONObject.() -> JSONObject): Any? = core.ask(CARD_ACCOUNT, "rosters", JSONObject().put("q", q).with()).orNull()

    private fun nonce() = UUID.randomUUID().toString().replace("-", "")

    private fun log(room: String, text: String) = Log.i(TAG, "${room.takeLast(8)} $text")

    private companion object {
        const val TAG = "OwnRoster"
        const val GATHER_MS = 1_000L
    }
}
