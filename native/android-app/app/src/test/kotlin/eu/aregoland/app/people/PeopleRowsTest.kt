package eu.aregoland.app.people

import eu.aregoland.app.ui.people.durationText
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The rows of the native Menschen list (cover 4477s): the marker order of the
 * web's MenschenScreen (request before recommendation before share before
 * unseen before unknown; a house is never unknown), the activity line read
 * off the entry, the initials and the call duration as the web writes them.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PeopleRowsTest {

    private fun entry(vararg pairs: Pair<String, Any>) = JSONObject().put("id", ID).put("kind", "person").put("name", "Bea Krüger").apply {
        for ((k, v) in pairs) put(k, v)
    }

    @Test
    fun theMarkersFollowTheScreensOrder() {
        val contacts = setOf(ID)
        assertEquals(RowMark.REQUEST, PeopleRow.of(entry("contactRequest" to true, "contactShare" to true, "unreadCount" to 2), contacts).mark)
        assertEquals(RowMark.SHARE, PeopleRow.of(entry("contactShare" to true, "pendingShare" to true), contacts).mark)
        assertEquals(RowMark.PENDING_SHARE, PeopleRow.of(entry("pendingShare" to true, "missedCallCount" to 1), contacts).mark)
        assertEquals(RowMark.UNSEEN, PeopleRow.of(entry("missedCallCount" to 1), emptySet()).mark)
        assertEquals(RowMark.UNKNOWN, PeopleRow.of(entry(), emptySet()).mark)
        assertEquals(RowMark.NONE, PeopleRow.of(entry(), contacts).mark)
        assertEquals(RowMark.NONE, PeopleRow.of(entry("kind" to "room"), emptySet()).mark)
        // A guardian Bitte row is never „unknown" (2758).
        assertEquals(RowMark.NONE, PeopleRow.of(entry("guardianBitte" to true), emptySet()).mark)
    }

    @Test
    fun theActivityLineIsReadOffTheEntry() {
        val call = PeopleRow.of(entry("lastActivity" to JSONObject().put("type", "call").put("timestamp", 5L).put("callKind", "video").put("callDuration", 75)), emptySet())
        assertEquals(Activity.Call(5L, video = true, missed = false, seconds = 75L), call.activity)
        val message = PeopleRow.of(entry("lastActivity" to JSONObject().put("type", "message").put("timestamp", 7L).put("preview", "Hi")), emptySet())
        assertEquals(Activity.Message(7L, "Hi"), message.activity)
        assertNull(PeopleRow.of(entry(), emptySet()).activity)
    }

    @Test
    fun initialsAndDurationAsTheWebWritesThem() {
        assertEquals("BK", PeopleRow.initials("Bea Krüger"))
        assertEquals("EM", PeopleRow.initials("  emil "))
        assertEquals("", PeopleRow.initials(""))
        assertEquals("", durationText(null))
        assertEquals("45s", durationText(45))
        assertEquals("12:34 min", durationText(754))
    }

    companion object {
        private const val ID = "9a9a9a9a9a9a9a9a9a9a9a9a"
    }
}
