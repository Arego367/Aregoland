package eu.aregoland.app.cloud

import android.util.Log
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.CloudFileReader
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * The sealed bytes of the own Wolke, from their storage onto this device
 * (card 10 10.2, 10.37; covers 7282c, 7282r) — the web's `loadCloudFileBlob`
 * and `fetchPreviewCompanion`. Which place has an object, and the signed
 * request, are the core's (`indexRules` `fetch`, `preview`), so is the opening
 * ([AppCore.cloudFileReader]). A file on the own PC comes from there
 * ([CloudPc]). The bytes run straight from the storage and
 * never through a server of ours; only sealed ones are written here.
 *
 * Everything blocks: off the main thread.
 */
class CloudFetch(
    private val core: AppCore,
    private val pc: CloudPc,
    private val me: () -> String?,
    /** The private seal JWK's text that opens what is sealed to this device. */
    private val openingKey: () -> String?,
) {
    /** The file [file], sealed in [dir]; null = deleted meanwhile. [check] = it is known to open to its end. */
    fun file(file: String, dir: File, check: Boolean): CloudPress? {
        val first = runCatching { ask("fetch", file) }.getOrElse { return CloudPress.Failed(file, CloudPress.Why.NO_PLACE) }
        when (first.optString("way")) {
            "get", "pc" -> Unit
            "link" -> return CloudPress.Link(file, first.getString("url"))
            "badLink" -> return CloudPress.Failed(file, CloudPress.Why.BAD_LINK)
            "gone" -> return null
            else -> return CloudPress.Failed(file, unreached(first))
        }
        val sealed = File(dir, "${UUID.randomUUID()}.sealed")
        val house = first.optBoolean("house")
        return runCatching {
            if (first.optString("way") == "pc") pc.bring(first.getString("folder"), first.getString("key"), first.getLong("piece"), sealed)
            else bring(first, sealed) { ask("fetch", file) }
            if (check) reader(sealed, house).use { it.check() }
            CloudPress.Ready(file, sealed, house, first.optString("name"), first.optString("mime"))
        }.getOrElse {
            sealed.delete()
            Log.w(TAG, "a file did not open: ${it.javaClass.simpleName} ${it.message?.take(120)}")
            CloudPress.Failed(file, unreached(first, it))
        }
    }

    /** The small preview beside [file], sealed at [into]; false = it has none this device reaches. */
    fun preview(file: String, into: File): Boolean {
        val first = runCatching { ask("preview", file) }.getOrNull()
        if (first?.optString("way") != "get") return false
        return runCatching { bring(first, into) { ask("preview", file) } }.onFailure {
            into.delete()
            Log.w(TAG, "a preview did not come: ${it.javaClass.simpleName}")
        }.isSuccess
    }

    /** Why [got], which came whole, does not open here: a copy out of a house is sealed to the device it was laid in on. */
    fun unopened(got: CloudPress.Ready) = if (got.house) CloudPress.Why.NO_PLACE_HOUSE else CloudPress.Why.NO_PLACE

    // A copy out of a house has no other way than this device's own access to its place.
    private fun unreached(way: JSONObject, e: Throwable? = null) = when {
        way.optBoolean("house") -> CloudPress.Why.NO_PLACE_HOUSE
        e is CloudPc.Off -> CloudPress.Why.PC_OFF
        way.optString("way") == "pc" -> CloudPress.Why.PC_FAILED
        else -> CloudPress.Why.NO_PLACE
    }

    fun reader(at: File, house: Boolean): CloudFileReader =
        if (house) core.cloudCopyReader(at.path, me() ?: throw IOException("no device id"), openingKey() ?: throw IOException("no opening key"))
        else core.cloudFileReader(at.path)

    private fun ask(q: String, file: String): JSONObject = core.ask(CARD_CLOUD, "indexRules", JSONObject().put("q", q).put("file", file)) as JSONObject

    private fun bring(first: JSONObject, into: File, again: () -> JSONObject) {
        into.parentFile?.mkdirs()
        var way = first
        var tries = 0
        while (true) {
            try {
                return get(way, into)
            } catch (e: IOException) {
                // A broken line goes on where it stopped; a refusal stays one.
                if (e is Refused || ++tries >= TRIES) throw e
                way = again().takeIf { it.optString("way") == "get" } ?: throw e
            }
        }
    }

    private class Refused(status: Int) : IOException("the storage answered $status")

    /** One GET into [into], behind what already lies there. */
    private fun get(way: JSONObject, into: File) {
        val have = into.length()
        val http = URL(way.getString("url")).openConnection() as HttpURLConnection
        try {
            http.connectTimeout = 20_000
            http.readTimeout = 30_000
            http.useCaches = false
            // The request carries the account's proof: it goes to this storage and nowhere else.
            http.instanceFollowRedirects = false
            http.setRequestProperty("Accept-Encoding", "identity")
            val headers = way.getJSONObject("headers")
            headers.keys().forEach { http.setRequestProperty(it, headers.getString(it)) }
            if (have > 0) http.setRequestProperty("Range", "bytes=$have-")
            val status = http.responseCode
            // 416: everything lay here already.
            if (have > 0 && status == 416) return
            if (status != 200 && status != 206) throw Refused(status)
            val want = http.getHeaderField("Content-Length")?.toLongOrNull()
            var got = 0L
            http.inputStream.use { from ->
                FileOutputStream(into, status == 206 && have > 0).use { got = poured(from, it) }
            }
            if (want != null && got < want) throw IOException("the line broke off")
        } finally {
            http.disconnect()
        }
    }

    /** All of [from], no faster than the person's own limit for downloads (0 = none). */
    private fun poured(from: InputStream, to: OutputStream): Long {
        val most = (core.ask(CARD_CLOUD, "indexRules", JSONObject().put("q", "rate").put("member", "downloadRateLimitBps")) as? Number)?.toDouble() ?: 0.0
        val start = System.nanoTime()
        val piece = ByteArray(64 * 1024)
        var got = 0L
        while (true) {
            val n = from.read(piece)
            if (n < 0) return got
            to.write(piece, 0, n)
            got += n
            if (most > 0) {
                val early = (got / most * 1000).toLong() - (System.nanoTime() - start) / 1_000_000
                if (early > 0) Thread.sleep(early)
            }
        }
    }

    private companion object {
        const val TAG = "CloudFetch"
        const val TRIES = 3
    }
}
