package eu.aregoland.app.live

import eu.aregoland.app.account.AccountDevices
import eu.aregoland.app.account.AccountKey
import eu.aregoland.app.account.GuardianAnchors
import eu.aregoland.app.account.GuardianReceipts
import eu.aregoland.app.cloud.cloudPots
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.alltagPots
import eu.aregoland.app.day.calendarPots
import eu.aregoland.app.day.isoMs
import eu.aregoland.app.day.pointPots
import eu.aregoland.app.people.ChatView
import eu.aregoland.app.people.ContactBlock
import eu.aregoland.app.people.ContactDetail
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.PersonPurge
import eu.aregoland.app.people.RequestAnswer
import eu.aregoland.app.people.backfillContactChats
import eu.aregoland.app.people.dropContact
import eu.aregoland.app.people.storeContact
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The pot table: every kind of data that travels between the person's own
 * devices, one row each (the web's `registerSyncPot` calls). A kind the native
 * app keeps a store for gets its row here; the kinds that wait for their
 * screen stand in card 2 (2.7.12) and are passed over until then.
 */
internal object SyncPots {
    /** [word] names a medium or a call in the app's language, for a chat's row. */
    fun of(core: AppCore, accountKey: AccountKey, devices: AccountDevices, word: (String) -> String?): List<SyncPot> =
        listOf(contacts(core), blocked(core), personRemoved(core), guardianAnchors(core), accountKey(accountKey), accountDevices(devices), OwnProfilePot(core), ChatMirrorPot(core, word), chatRead(core), categories(core), childAudit(core)) + cloudPots(core) + calendarPots(core) + alltagPots(core) + pointPots(core)

    /** `contact` (`auth/contacts.ts` `initContactSync`). */
    private fun contacts(core: AppCore) = object : SyncPot(RequestAnswer.POT_CONTACT) {
        private val facts = NameFacts(core)
        private val children = eu.aregoland.app.account.LinkedChildren(core)

        override fun idOf(item: JSONObject) = item.opt("deviceId") as? String

        override fun stampOf(item: JSONObject) = item.opt("addedAt") as? String ?: ""

        override fun read() = facts.contacts()

        /** With its chat, else it had no pair room (2955ey). It may be the child whose name my list still lacks. */
        override fun take(item: JSONObject): Boolean {
            if (!core.storeContact(item).optBoolean("stored")) return false
            core.backfillContactChats(listOf(item))
            children.reapplyNames()
            return true
        }

        override fun drop(id: String) = core.dropContact(id)
    }

    /** `blocked`: the store keeps no block times, so what lies here counts as the epoch and an unblock's note wins. */
    private fun blocked(core: AppCore) = object : SyncPot(ContactBlock.POT_BLOCKED) {
        private val blocks = ContactBlock(core)

        override fun idOf(item: JSONObject) = item.opt("deviceId") as? String

        override fun stampOf(item: JSONObject) = item.opt("blockedAt") as? String ?: ""

        override fun read(): List<JSONObject> {
            val all = JSONArray(core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "state")) as String)
            return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
        }

        override fun take(item: JSONObject) = blocks.take(item)

        override fun drop(id: String) = blocks.lift(id)
    }

    /** `person_removed` (3641): only its notes travel; its state is what this device still holds of a person. */
    private fun personRemoved(core: AppCore) = object : SyncPot(PersonPurge.POT_PERSON_REMOVED) {
        private val purge = PersonPurge(core)

        override fun idOf(item: JSONObject) = item.opt("id") as? String

        override fun stampOf(item: JSONObject) = item.opt("at") as? String ?: ""

        override fun read() = purge.traces()

        /** A trace is this device's own evidence, never taken over. */
        override fun take(item: JSONObject) = false

        override fun drop(id: String) = purge.sister(id)
    }

    /** `guardian_anchor` (`lib/guardian-anchors.ts`, 834c): the guardians somebody witnessed on one of my devices. */
    private fun guardianAnchors(core: AppCore) = object : SyncPot(GuardianAnchors.POT) {
        private val anchors = GuardianAnchors(core)

        override fun idOf(item: JSONObject) = item.opt("id") as? String

        override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

        override fun read() = anchors.list()

        override fun take(item: JSONObject) = anchors.take(item)

        override fun drop(id: String) = anchors.drop(id)
    }

    /** `account_key` (635): the one key that stands for the person; never deleted over the line. */
    private fun accountKey(key: AccountKey) = object : SyncPot(AccountKey.POT) {
        override fun idOf(item: JSONObject) = AccountKey.ENTRY

        override fun stampOf(item: JSONObject) = item.opt("createdAt") as? String ?: ""

        override fun read() = listOfNotNull(key.record())

        override fun take(item: JSONObject) = key.take(item)

        override fun drop(id: String) = false
    }

    /** `account_device`: a device leaves the list by the server's list ([AccountDevices.prune]), never over the line. */
    private fun accountDevices(devices: AccountDevices) = object : SyncPot(AccountDevices.POT) {
        override fun idOf(item: JSONObject) = item.opt("deviceId") as? String

        override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

        override fun read() = devices.list()

        override fun take(item: JSONObject) = devices.take(item)

        override fun drop(id: String) = false
    }

    /** `chat_read` (`lib/chat-read-sync.ts`, 4.129): a chat read on one own device is read on all; the unread here follows a mark. */
    private fun chatRead(core: AppCore) = object : SyncPot(ChatView.POT_CHAT_READ) {
        override val late = true

        override fun idOf(item: JSONObject) = item.opt("id") as? String

        override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

        override fun read() = list(core.ask(CARD_PEOPLE, "read", JSONObject().put("q", "marks")))

        override fun take(item: JSONObject): Boolean {
            val done = act(core, CARD_PEOPLE, "read", JSONObject().put("op", "take").put("mark", item.toString())) as? JSONObject
            if (done?.optBoolean("refused") == true) throw NotYet()
            return done?.optBoolean("stored") == true
        }

        override fun drop(id: String) = act(core, CARD_PEOPLE, "read", JSONObject().put("op", "drop").put("id", id)) == true
    }

    /** `contact_category` (`lib/contact-categories.ts`, 4.3): which circles and own tabs a contact is sorted into. */
    private fun categories(core: AppCore) = object : SyncPot(ContactDetail.POT_CONTACT_CATEGORY) {
        override val late = true

        override fun idOf(item: JSONObject) = item.opt("deviceId") as? String

        override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

        override fun read() = list(core.ask(CARD_PEOPLE, "categories", JSONObject().put("q", "state")))

        override fun take(item: JSONObject): Boolean {
            if (act(core, CARD_PEOPLE, "categories", JSONObject().put("op", "apply").put("entry", item.toString())) == true) return true
            // Not taken is „older" or „the store refused it"; only what still lies older here has to come again.
            if (item.optJSONArray("categories") == null) return false
            val here = read().firstOrNull { idOf(it) == idOf(item) } ?: throw NotYet()
            if (isoMs(stampOf(here)) < isoMs(stampOf(item))) throw NotYet()
            return false
        }

        override fun drop(id: String) = act(core, CARD_PEOPLE, "categories", JSONObject().put("op", "removeLocal").put("id", id)) == true
    }

    /** `child_guardian_audit` (`lib/child-guardian-audit.ts`): the child's own log of what its guardians did; an entry is never overwritten. */
    private fun childAudit(core: AppCore) = object : SyncPot(GuardianReceipts.POT_CHILD_AUDIT) {
        override val late = true

        override fun idOf(item: JSONObject) = item.opt("id") as? String

        override fun stampOf(item: JSONObject) = item.opt("zeitstempel") as? String ?: ""

        override fun read() = list(core.ask(CARD_ACCOUNT, "guardianAudit", JSONObject().put("q", "childLog")))

        override fun take(item: JSONObject): Boolean {
            val done = act(core, CARD_ACCOUNT, "guardianAudit", JSONObject().put("op", "childTake").put("entry", item.toString())) as? JSONObject
            if (done?.optBoolean("refused") == true) throw NotYet()
            return done?.optBoolean("taken") == true
        }

        override fun drop(id: String) = act(core, CARD_ACCOUNT, "guardianAudit", JSONObject().put("op", "childDrop").put("id", id)) == true
    }

    /** A list the core answers as JSON text. */
    private fun list(answer: Any?): List<JSONObject> {
        val all = JSONArray(answer as? String ?: return emptyList())
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    private fun act(core: AppCore, card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    /** What a guardian's devices tell each other about a child (4476bs). [roundTaken]: the other guardian's pair room may be wanted now. */
    fun ofChildren(core: AppCore, roundTaken: () -> Unit): List<SyncPot> = listOf(familyRounds(core, roundTaken), childAliasMemory(core))

    /** `family_round` (`lib/family-round.ts`, 11.15): who guards my child, as the child said it to one of my devices. */
    private fun familyRounds(core: AppCore, roundTaken: () -> Unit) = object : SyncPot(eu.aregoland.app.account.FamilyRounds.POT) {
        private val rounds = eu.aregoland.app.account.FamilyRounds(core)

        override fun idOf(item: JSONObject) = item.opt("childId") as? String

        override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

        override fun read() = rounds.list()

        override fun take(item: JSONObject): Boolean {
            if (!rounds.fromOwnDevice(item)) return false
            // The core says „taken" also when the store refused it: then it has to come again.
            if (!rounds.holds(item)) throw NotYet()
            roundTaken()
            return true
        }

        override fun drop(id: String) = false
    }

    /** `child_alias_memory` (1403): under which device ids a child of mine was known; each device tidies by the server's list itself. */
    private fun childAliasMemory(core: AppCore) = object : SyncPot(eu.aregoland.app.account.LinkedChildren.POT_ALIASES) {
        private val children = eu.aregoland.app.account.LinkedChildren(core)

        override fun idOf(item: JSONObject) = item.opt("childId") as? String

        override fun stampOf(item: JSONObject) = item.opt("changedAt") as? String ?: ""

        override fun read() = children.memory()

        override fun take(item: JSONObject) = children.takeMemory(item)

        override fun drop(id: String) = false
    }
}
