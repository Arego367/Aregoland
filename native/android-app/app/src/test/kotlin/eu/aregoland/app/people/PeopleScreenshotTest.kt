package eu.aregoland.app.people

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.ScrollState
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityCheckOptions
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityChecker
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.github.takahirom.roborazzi.checkRoboAccessibility
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckPreset
import eu.aregoland.app.R
import eu.aregoland.app.gallery.GalleryScreenshotTest.Variant
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.people.ContactDetailScreen
import eu.aregoland.app.ui.people.PeopleScreen
import eu.aregoland.app.ui.people.PeopleSearch
import eu.aregoland.app.ui.people.ReportState
import eu.aregoland.app.ui.people.RequestDialog
import eu.aregoland.app.ui.people.ShareState
import eu.aregoland.app.ui.theme.AregolandTheme
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Locale

/**
 * The native Menschen list (cover 4477s), photographed as the start page is —
 * light/dark, 100/200 % text, German and Arabic, ATF on every window: a list
 * with every marker (request, recommendation, share, unread with its counter,
 * missed call, unknown, a house, a plain row), the empty state and the open
 * tab's empty state (4477aj); the search (4477al) with a hit in every
 * section, with none, and with crisis words (the help card); the contact
 * detail (4477t) with status, categories, AL-ID, the key notice and notes; the
 * answer to a contact request over the list (4477ar) and what the sheet says
 * after „Annehmen" (4477as). Pictures:
 * build/gallery/<variant>/people-<nn>-<state>.png, packed into the build's zip.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
@OptIn(ExperimentalRoborazziApi::class)
class PeopleScreenshotTest(private val variant: Variant, private val picture: Picture) {

    enum class Picture { LIST, EMPTY, TAB_EMPTY, SEARCH, SEARCH_EMPTY, CRISIS, DETAIL, REQUEST, ACCEPTED, DETAIL_ACTIONS, REMOVE_ASK, REMOVE_SURE, SHARE_PICK, SHARE_DONE, REPORT_QUICK, REPORT_FULL, REPORT_SENT }

    @get:Rule
    val compose = createEmptyComposeRule()

    private val atf = RoborazziATFAccessibilityCheckOptions(
        checker = RoborazziATFAccessibilityChecker(preset = AccessibilityCheckPreset.LATEST),
        failureLevel = RoborazziATFAccessibilityChecker.CheckLevel.Error,
    )

    @Test
    fun people() {
        RuntimeEnvironment.setQualifiers(
            listOf(variant.lang, if (variant.rtl) "ldrtl" else "ldltr", "w411dp", "h891dp", if (variant.dark) "night" else "notnight", "xhdpi")
                .joinToString("-"),
        )
        RuntimeEnvironment.setFontScale(variant.fontScale)
        Locale.setDefault(Locale.forLanguageTag(if (variant.lang == "ar") "ar-EG" else "de-DE"))

        val rows = if (picture == Picture.LIST || picture.name.startsWith("SEARCH") || picture == Picture.CRISIS) sampleRows() else emptyList()
        val search = when (picture) {
            Picture.SEARCH -> PeopleSearch(open = true, query = "som", hits = sampleHits())
            Picture.SEARCH_EMPTY -> PeopleSearch(open = true, query = "Zoltan", hits = SearchHits(emptyList(), emptyList(), emptyList(), emptyList()))
            Picture.CRISIS -> PeopleSearch(open = true, query = "suizid", crisis = true)
            else -> PeopleSearch()
        }
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    AregolandTheme {
                        if (picture == Picture.DETAIL) {
                            ContactDetailScreen(sampleDetail(), onBack = {})
                        } else if (picture == Picture.DETAIL_ACTIONS) {
                            // The detail's end: the actions under the notes (4477bh).
                            ContactDetailScreen(sampleDetail(), onBack = {}, scroll = ScrollState(Int.MAX_VALUE))
                        } else if (picture == Picture.REMOVE_ASK || picture == Picture.REMOVE_SURE) {
                            // „Kontakt entfernen"'s two stages (4477bl, 0.1.8).
                            ContactDetailScreen(sampleDetail(), onBack = {}, confirmStage = if (picture == Picture.REMOVE_ASK) 1 else 2)
                        } else if (picture == Picture.SHARE_PICK || picture == Picture.SHARE_DONE) {
                            // „Kontakt teilen" (4477bk, 343b): the targets after a failed try, then the recommendation done.
                            val state = if (picture == Picture.SHARE_PICK) ShareState(open = true, failed = true) else ShareState(open = true, doneTo = "Cem Yılmaz")
                            ContactDetailScreen(sampleDetail(), onBack = {}, shareStart = state)
                        } else if (picture == Picture.REPORT_QUICK || picture == Picture.REPORT_FULL || picture == Picture.REPORT_SENT) {
                            // „Bea melden" (4477bv): quick, the full form with a threat ticked and a refusal, then sent with the block.
                            val state = when (picture) {
                                Picture.REPORT_QUICK -> ReportState(open = true)
                                Picture.REPORT_FULL -> ReportState(open = true, full = true, reasons = setOf("insult", "threat"), note = "Seit gestern", block = true, refused = "offline")
                                else -> ReportState(open = true, sentBlocked = true)
                            }
                            ContactDetailScreen(
                                sampleDetail(), onBack = {},
                                reportReasons = listOf("insult", "spam", "inappropriate", "threat", "mobbing", "other"),
                                reportNoteMax = 2000,
                                reportStart = state,
                            )
                        } else if (picture == Picture.REQUEST) {
                            PeopleScreen(sampleRows(), onBack = {}, onMenu = {})
                            RequestDialog(sampleRequest())
                        } else if (picture == Picture.ACCEPTED) {
                            PeopleScreen(sampleRows(), onBack = {}, onMenu = {})
                            RequestDialog(sampleRequest(), result = label(R.string.contactRequest__acceptedOfflineToast, "Bea Berger"))
                        } else {
                            PeopleScreen(rows, onBack = {}, onMenu = {}, anyone = picture != Picture.EMPTY, search = search)
                        }
                    }
                }
            }
            compose.waitForIdle()
            val file = File(galleryDir, "${variant.folder}/people-${"%02d".format(Locale.ROOT, picture.ordinal + 1)}-${picture.name.lowercase().replace('_', '-')}.png")
            captureScreenRoboImage(file.path)
            val roots = compose.onAllNodes(isRoot()).fetchSemanticsNodes().size
            for (i in 0 until roots) compose.onAllNodes(isRoot())[i].checkRoboAccessibility(atf)
        }
    }

    companion object {
        private val galleryDir = File(System.getProperty("aregoland.gallery.dir") ?: "build/gallery")
        private const val NOW = 1_765_000_000_000L

        /** A contact sharing a status, in two categories, bound to an ambiguous key, with own notes. */
        fun sampleDetail() = ContactDetail.Shown(
            id = "d1",
            name = "Bea Berger",
            initials = "BB",
            avatar = null,
            status = "Im Urlaub bis Montag",
            alId = "AL-BEA-1234",
            categories = listOf("family" to null, "t1" to "Sportverein"),
            keyAmbiguous = true,
            notes = mapOf("nickname" to "Bea", "phone" to "0151 1234567"),
            blockable = true,
            removable = true,
            shareTargets = listOf("c2" to "Cem Yılmaz", "c3" to "Dana Ilić", "c4" to "AL-EMI-5678"),
            reportable = true,
        )

        /** An incoming request from a sender with a name and an AL-ID. */
        fun sampleRequest() = RequestAnswer.Shown(JSONObject().put("deviceId", "d9"), "d9", "Bea Berger", "BB", "AL-BEA-1234")

        fun sampleRows(): List<PeopleRow> {
            val now = System.currentTimeMillis()
            fun row(id: String, name: String, mark: RowMark, activity: Activity?, unread: Int = 0, missed: Int = 0, room: Boolean = false) =
                PeopleRow(id, room, name, PeopleRow.initials(name), null, mark, unread, missed, activity)
            return listOf(
                row("r1", "Bea Krüger", RowMark.REQUEST, null),
                row("s1", "Carlos Neumann", RowMark.SHARE, Activity.Message(now, "Empfohlen von Dana")),
                row("p1", "Dana Ilić", RowMark.PENDING_SHARE, Activity.Message(now, "möchte etwas mit dir teilen")),
                row("u1", "Emil", RowMark.UNSEEN, Activity.Message(now - 120_000, "Bis gleich!"), unread = 3),
                row("m1", "Frieda Sommer", RowMark.UNSEEN, Activity.Call(now - 3_600_000 * 3, video = false, missed = true, seconds = null), missed = 1),
                row("k1", "Gregor", RowMark.UNKNOWN, Activity.Message(now - 86_400_000, "Hallo?")),
                row("h1", "Familie Sommer", RowMark.NONE, Activity.Message(now - 600_000, "Oma: Kuchen ist fertig"), unread = 120, room = true),
                row("n1", "Hana Yılmaz", RowMark.NONE, Activity.Call(NOW, video = true, missed = false, seconds = 754)),
            )
        }

        fun sampleHits(): SearchHits {
            val now = System.currentTimeMillis()
            fun entry(id: String, kind: String, name: String) = JSONObject().put("id", id).put("kind", kind).put("name", name)
            return SearchHits(
                people = listOf(entry("m1", "person", "Frieda Sommer"), entry("r1", "person", "Bea Sommerfeld").put("contactRequest", true)),
                rooms = listOf(entry("h1", "room", "Familie Sommer")),
                messages = listOf(
                    JSONObject().put("entryId", "u1").put("chatName", "Emil").put("chatAvatar", "").put("messageId", "x1")
                        .put("text", "Schöner Sommer bei euch!").put("sender", "them").put("timestamp", now - 600_000).put("kind", "direct"),
                ),
                calls = listOf(
                    JSONObject().put("id", "c1").put("contactId", "m1").put("contactName", "Frieda Sommer").put("callType", "audio")
                        .put("direction", "missed").put("durationSeconds", JSONObject.NULL).put("timestamp", NOW),
                    JSONObject().put("id", "c2").put("contactId", "m1").put("contactName", "Frieda Sommer").put("callType", "video")
                        .put("direction", "outgoing").put("durationSeconds", 83).put("timestamp", NOW - 86_400_000),
                ),
            )
        }

        private val variants = listOf("de" to false, "ar" to true).flatMap { (lang, rtl) ->
            listOf(false, true).flatMap { dark -> listOf(1f, 2f).map { scale -> Variant(lang, rtl, dark, scale) } }
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} {1}")
        fun parameters(): List<Array<Any>> = variants.flatMap { v -> Picture.entries.map { p -> arrayOf<Any>(v, p) } }
    }
}
