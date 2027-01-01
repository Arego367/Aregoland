package eu.aregoland.app.help

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.aregoland.app.R
import eu.aregoland.app.account.DeviceConfirm
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerAnswer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * The wishes for Aregoland (card 2 2.3.13, 7240) — the web's
 * `public-wishes.ts`. They stand on our server, which decides everything: who
 * may write, what is public, what counts. Not the wishes of a house (6.135).
 *
 * NOTHING IS KEPT ON THE DEVICE: list, words and news are fetched and
 * forgotten; what a person writes stands in the memory of this run
 * ([draft]) until it is sent or the wishes are left.
 *
 * WHAT LEAVES: like the support message to our own server, by the person's own
 * tap, over the session ([call]: route, path values, query, body as
 * [name, value] pairs). Pictures are drawn anew and small first
 * ([TaskPhotos.shrink]), so place and capture data stay here. The words that
 * may not be written, order, search and „Gibt es das schon?" are the core's
 * (card 0 part `publicWishes`).
 *
 * The frame `public_wish_news` is only a knock; its content is never taken.
 * Each piece of news is told once per person (the server marks it), so it is
 * asked for only while the app is in front ([front]).
 *
 * Everything that asks the server blocks: off the main thread.
 */
class PublicWishes(
    private val core: AppCore,
    private val call: (route: String, path: List<String>, query: String, body: JSONArray) -> ServerAnswer,
    val device: DeviceConfirm,
    /** A passing notice: the sentence, filled with the wish's title. */
    private val tell: (text: Int, wish: String) -> Unit,
) {
    data class Votes(val ja: Int, val egal: Int, val nein: Int)

    /** One of Aras' designs to pick from; [id] is its picture. */
    data class Design(val id: String, val name: String, val votes: Int)

    data class Wish(
        val id: String,
        val title: String,
        val text: String,
        /** „neu", „angenommen", „geplant", „gebaut", „abgelehnt". */
        val state: String,
        val answer: String,
        val released: Boolean,
        val points: Int,
        val comments: Int,
        val votes: Votes?,
        val pictures: List<String>,
        /** Only once Aras has shown them. */
        val designs: List<Design>,
        /** The design that is being built, or was: from then on nobody picks. */
        val built: String?,
        /** The own vote. */
        val mine: String?,
        /** The own pick among [designs]. */
        val picked: String?,
        val own: Boolean,
        val fresh: Boolean,
        val bell: Boolean,
        val pointList: List<Point>,
        val commentList: List<Comment>,
    ) {
        /** Its designs wait to be picked from. */
        val picking: Boolean get() = designs.isNotEmpty() && built == null
    }

    data class Point(val id: String, val text: String, val votes: Votes, val mine: String?, val own: Boolean)

    /** [to]: the comment it stands under. */
    data class Comment(val id: String, val to: String?, val text: String, val own: Boolean, val fresh: Boolean)

    /** A listed word: how it stands in the text, and why (a known kind or Aras' own sentence). */
    data class Word(val word: String, val reason: String)

    data class Limits(val title: Int, val text: Int, val point: Int, val comment: Int, val pictures: Int)

    /** [mayWrite]: confirmed with EUDI, as the server knows it. */
    data class Listing(val mayWrite: Boolean, val limits: Limits, val words: List<Word>, val wishes: List<Wish>)

    sealed interface Answer<out T> {
        data class Ok<T>(val value: T) : Answer<T>

        /** The server's `error`, or `offline`; [word] when a listed word was the reason. */
        data class Refused(val error: String, val word: Word? = null) : Answer<Nothing>
    }

    /** [open]: Aras has opened the wishes; before that the row in Hilfe is not there. [unread]: wishes with something new. */
    data class News(val open: Boolean, val unread: Int)

    private val newsNow = MutableStateFlow(News(open = false, unread = 0))
    val news: StateFlow<News> = newsNow

    private val cameNow = MutableStateFlow(0)

    /** Goes up when something new came, so an open list or wish reads again. */
    val came: StateFlow<Int> = cameNow

    /** The wish on the screen: its news stands there already and needs no notice. */
    @Volatile
    var onScreen: String? = null

    @Volatile
    private var inFront = false

    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "public-wishes").apply { isDaemon = true } }

    /** The last pictures shown; the oldest go. A failed one is asked again next time. */
    private val pictures = object : LruCache<String, ByteArray>(PICTURE_ROOM) {
        override fun sizeOf(key: String, value: ByteArray): Int = value.size
    }

    // ── Asking the server ───────────────────────────────────────────────────

    fun list(): Answer<Listing> = get("public-wishes-list") { o ->
        val l = o.getJSONObject("limits")
        Listing(
            mayWrite = o.optBoolean("may_write"),
            limits = Limits(l.getInt("title"), l.getInt("text"), l.getInt("point"), l.getInt("comment"), l.getInt("pictures")),
            words = o.optJSONArray("words").objects().map { Word(it.optString("word"), it.optString("reason")) },
            wishes = o.getJSONArray("wishes").objects().map(::wish),
        )
    }

    fun wishOf(id: String): Answer<Wish> = get("public-wishes-wish", listOf(id), read = ::inner)

    /** `null` takes the vote back; the answer is the wish as it stands now. */
    fun vote(item: String, vote: String?): Answer<Wish> = post("public-wishes-vote", listOf("id" to item, "vote" to vote), ::inner)

    fun pick(wish: String, design: String?): Answer<Wish> = post("public-wishes-pick", listOf("id" to wish, "design" to design), ::inner)

    fun bell(wish: String, on: Boolean): Answer<Unit> = post("public-wishes-bell", listOf("id" to wish, "on" to on)) {}

    /** [offence]: „insult" or „spam". */
    fun report(item: String, offence: String): Answer<Unit> = post("public-wishes-report", listOf("id" to item, "offence" to offence)) {}

    /** [request] is the id of this one sending: the same text tried again keeps it and never stands there twice. */
    fun sendWish(title: String, text: String, pictures: List<ByteArray>, request: String): Answer<Unit> = write(
        "wish", request,
        "title" to title, "text" to text, "pictures" to JSONArray(pictures.map { Base64.encodeToString(it, Base64.NO_WRAP) }),
    )

    fun sendPoint(wish: String, text: String, request: String): Answer<Unit> = write("point", request, "wish" to wish, "text" to text)

    /** [to]: the comment it answers. */
    fun sendComment(wish: String, to: String?, text: String, request: String): Answer<Unit> =
        write("comment", request, "wish" to wish, "text" to text, *(if (to != null) arrayOf("to" to to) else emptyArray()))

    private fun write(kind: String, request: String, vararg fields: Pair<String, Any?>): Answer<Unit> =
        post("public-wishes-write", listOf("kind" to kind, *fields, "request" to request)) {}

    /** The wish was opened: nothing in it is new any more. */
    fun seen(id: String) {
        if (post("public-wishes-seen", listOf("id" to id)) {} is Answer.Ok<*>) check()
    }

    /** A wish's picture; null when it could not be fetched. As text: the core carries no bytes. */
    fun picture(id: String): ByteArray? {
        pictures.get(id)?.let { return it }
        val got = get("public-wishes-picture", listOf(id), "[[\"form\",\"json\"]]") { Base64.decode(it.getString("data"), Base64.DEFAULT) }
        return (got as? Answer.Ok<ByteArray>)?.value?.also { pictures.put(id, it) }
    }

    private fun <T> get(route: String, path: List<String> = emptyList(), query: String = "[]", read: (JSONObject) -> T): Answer<T> = asked(route, path, query, JSONArray(), read)

    private fun <T> post(route: String, fields: List<Pair<String, Any?>>, read: (JSONObject) -> T): Answer<T> =
        asked(route, emptyList(), "[]", JSONArray().apply { for ((name, value) in fields) put(JSONArray().put(name).put(value ?: JSONObject.NULL)) }, read)

    private fun <T> asked(route: String, path: List<String>, query: String, body: JSONArray, read: (JSONObject) -> T): Answer<T> = try {
        val answer = call(route, path, query, body)
        val said = runCatching { JSONTokener(answer.body).nextValue() as? JSONObject }.getOrNull()
        val status = answer.status.toInt()
        if (status in 200..299 && said != null) {
            Answer.Ok(read(said))
        } else {
            val error = said?.textOf("error") ?: "http_$status"
            Answer.Refused(error, if (error == "word") Word(said?.textOf("word").orEmpty(), said?.textOf("reason").orEmpty()) else null)
        }
    } catch (_: Exception) {
        Answer.Refused("offline")
    }

    private fun inner(o: JSONObject): Wish = wish(o.getJSONObject("wish"))

    // ── Rules, in the core (core/src/cards/app/public_wishes.rs) ────────────

    /** The first listed word in a text, by the same rules the server applies. */
    fun listedWord(text: String, words: List<Word>): Word? {
        if (text.isBlank() || words.isEmpty()) return null
        val q = JSONObject().put("q", "word").put("text", text).put("words", JSONArray(words.map { it.word }))
        val hit = runCatching { core.ask(CARD_APP, "publicWishes", q) as? JSONObject }.getOrNull() ?: return null
        return Word(hit.getString("written"), words[hit.getInt("index")].reason)
    }

    fun shown(list: List<Wish>, search: String, sort: String, rejected: Boolean): List<Wish> =
        picked(list, JSONObject().put("q", "list").put("search", search).put("sort", sort).put("rejected", rejected)) ?: list

    /** „Gibt es das schon?" for a typed title. */
    fun similar(list: List<Wish>, typed: String): List<Wish> = picked(list, JSONObject().put("q", "similar").put("typed", typed)).orEmpty()

    /** The core answers positions in the list handed in; null when it did not. */
    private fun picked(list: List<Wish>, q: JSONObject): List<Wish>? {
        val rows = JSONArray(
            list.map { w ->
                JSONObject().put("title", w.title).put("text", w.text).put("state", w.state).put("pick", w.picking).put("released", w.released)
                    .put("ja", w.votes?.ja ?: 0).put("nein", w.votes?.nein ?: 0)
            },
        )
        val at = runCatching { core.ask(CARD_APP, "publicWishes", q.put("rows", rows)) as? JSONArray }.getOrNull() ?: return null
        return (0 until at.length()).map { list[at.getInt(it)] }
    }

    // ── News ────────────────────────────────────────────────────────────────

    /** The app came to the front or left it; coming back asks for what waited. */
    fun front(on: Boolean) {
        inFront = on
        if (on) checkSoon()
    }

    /** A frame of the signed-in line ([eu.aregoland.app.account.ServerFrames]). */
    fun onFrame(type: String, @Suppress("UNUSED_PARAMETER") frame: JSONObject) {
        if (type == "public_wish_news" || type == "auth_ok") checkSoon()
    }

    fun checkSoon() {
        runner.execute { if (inFront) runCatching { check() } }
    }

    /** Is there something new? No answer: what was known stays. */
    private fun check() {
        val a = get("public-wishes-state") { o ->
            News(o.optBoolean("open"), o.optInt("unread")) to o.optJSONArray("told").objects().map { Triple(it.optString("wish"), it.optString("kind"), it.optString("title")) }
        }
        val (now, told) = (a as? Answer.Ok<Pair<News, List<Triple<String, String, String>>>>)?.value ?: return
        newsNow.value = now
        if (told.isEmpty()) return
        cameNow.update { it + 1 }
        for ((wish, kind, title) in told) if (wish != onScreen) NEWS_TEXT[kind]?.let { tell(it, title) }
    }

    // ── Writing ─────────────────────────────────────────────────────────────

    /** The wish being written: over a turn of the device it stays, on the device it is never stored. */
    class Draft internal constructor(internal val of: AppCore) {
        var title by mutableStateOf("")
        var text by mutableStateOf("")

        /** JPEG, already drawn anew and small. */
        var pictures by mutableStateOf(emptyList<ByteArray>())
    }

    val draft: Draft
        get() = drafted?.takeIf { it.of === core } ?: Draft(core).also { drafted = it }

    fun dropDraft() {
        drafted = null
    }

    /** The picture at [uri], drawn anew and small; null when it cannot be read. */
    fun takePicture(context: Context, uri: Uri): ByteArray? = runCatching { TaskPhotos.shrink(context, uri) }.getOrNull()

    companion object {
        /** Outlives the activity (a turn, a new language), not the process. */
        @Volatile
        private var drafted: Draft? = null

        private const val PICTURE_ROOM = 24 * 1024 * 1024

        /** The sentence per kind of news (`NEWS_TEXT` in public-wishes.ts). */
        private val NEWS_TEXT = mapOf(
            "comment" to R.string.publicWishes__news_comment,
            "comment_other" to R.string.publicWishes__news_commentElsewhere,
            "reply" to R.string.publicWishes__news_reply,
            "answer" to R.string.publicWishes__news_answer,
            "answer_other" to R.string.publicWishes__news_answerElsewhere,
            "public" to R.string.publicWishes__news_public,
        )

        private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull(::optJSONObject)

        private fun JSONObject.textOf(name: String): String? = opt(name).orNull() as? String

        private fun votes(o: JSONObject) = Votes(o.optInt("ja"), o.optInt("egal"), o.optInt("nein"))

        private fun wish(o: JSONObject): Wish {
            val pictures = o.optJSONArray("pictures")
            return Wish(
                id = o.getString("id"),
                title = o.textOf("title").orEmpty(),
                text = o.textOf("text").orEmpty(),
                state = o.optString("state"),
                answer = o.textOf("answer").orEmpty(),
                released = o.optBoolean("released"),
                points = o.optInt("points"),
                comments = o.optInt("comments"),
                votes = o.optJSONObject("votes")?.let(::votes),
                pictures = (0 until (pictures?.length() ?: 0)).mapNotNull { pictures?.opt(it) as? String },
                designs = o.optJSONArray("designs").objects().map { Design(it.getString("id"), it.textOf("name").orEmpty(), it.optInt("votes")) },
                built = o.textOf("built"),
                mine = o.textOf("mine"),
                picked = o.textOf("picked"),
                own = o.optBoolean("own"),
                fresh = o.optBoolean("fresh"),
                bell = o.optBoolean("bell"),
                pointList = o.optJSONArray("point_list").objects().map {
                    Point(it.getString("id"), it.textOf("text").orEmpty(), votes(it.getJSONObject("votes")), it.textOf("mine"), it.optBoolean("own"))
                },
                commentList = o.optJSONArray("comment_list").objects().map {
                    Comment(it.getString("id"), it.textOf("to"), it.textOf("text").orEmpty(), it.optBoolean("own"), it.optBoolean("fresh"))
                },
            )
        }
    }
}
