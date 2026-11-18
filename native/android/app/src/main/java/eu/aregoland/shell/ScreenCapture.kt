package eu.aregoland.shell

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.util.Base64
import eu.aregoland.plugin.nativebridge.CallDiagStore
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.SecureRandom

/**
 * 5059: screen share in calls on the Android app (cards 4.135 / 6.25 / 11.12).
 *
 * The Android WebView has no `getDisplayMedia`, so the shell captures the
 * screen itself and hands the page the pictures; the page draws them on a
 * canvas and sends that canvas' stream as the call's screen track
 * (src/app/lib/screen-capture.ts — the one door both call managers use).
 *
 *   `screen_capture_start` → the system's own dialog (the whole screen or one
 *     app, Android 14+) → [ScreenShareService] in the foreground → a virtual
 *     display into an [ImageReader] → each new picture as a JPEG, at most
 *     [MAX_FPS] a second, the long side at most [MAX_SIDE] pixels. The answer
 *     is `{token, width, height}`.
 *   `screen_capture_frame {token, after}` — the page asks for the next
 *     picture newer than number `after` ([frame]); it waits up to [WAIT_MS].
 *     A token that is not the running share's is refused: the track ends.
 *   `screen_capture_stop` — the share ends (also when the page reloads or the
 *     activity goes). The system's own stop (the status bar chip, the lock)
 *     ends it the same way, through [MediaProjection.Callback.onStop].
 *
 * Only the page holds the token: it comes in the answer to its own command,
 * through the bridge that only the app's page has (IpcBridge). The pictures
 * stay on the device here; what leaves it is the call's own encrypted video
 * track, as with the camera. Nothing is stored — one picture in memory.
 */
class ScreenCapture(private val activity: MainActivity) {

    private val main = Handler(Looper.getMainLooper())
    private val lock = Object()

    // ── The running share — guarded by [lock] ───────────────────────────────
    private var token: String? = null
    private var frame: ByteArray? = null
    private var frameNo = 0L

    // ── UI thread only ───────────────────────────────────────────────────────
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var worker: HandlerThread? = null
    private var workerHandler: Handler? = null
    private var width = 0
    private var height = 0

    // ── Worker thread only ───────────────────────────────────────────────────
    private var lastEncodeAt = 0L

    val isRunning: Boolean get() = synchronized(lock) { token != null }

    /** `screen_capture_start`: the dialog, then the projection. Any thread. */
    fun start(call: Call) {
        main.post {
            synchronized(lock) {
                val running = token
                if (running != null) {
                    call.resolve(answer(running))
                    return@post
                }
            }
            val mpm = activity.getSystemService(MediaProjectionManager::class.java)
            activity.askForResult(mpm.createScreenCaptureIntent()) { resultCode, data ->
                if (resultCode != Activity.RESULT_OK || data == null) {
                    // The person said no — the page reads this as a cancelled picker.
                    call.reject(CANCELLED)
                    return@askForResult
                }
                ScreenShareService.begin(activity, resultCode, data) { mp ->
                    if (mp == null) {
                        call.reject("screen_capture_failed")
                        return@begin
                    }
                    try {
                        call.resolve(answer(open(mp)))
                    } catch (t: Throwable) {
                        Log.w(TAG, "screen capture open failed", t)
                        stopNow()
                        call.reject("screen_capture_failed")
                    }
                }
            }
        }
    }

    /** `screen_capture_stop` — only the running share's token ends it. */
    fun stop(givenToken: String) {
        main.post { if (synchronized(lock) { token } == givenToken) stopNow() }
    }

    /** The page reloads or the activity goes: what the old page shared ends. */
    fun stopAll() {
        if (Looper.myLooper() == Looper.getMainLooper()) stopNow() else main.post { stopNow() }
    }

    private fun answer(t: String): JSONObject = JSONObject().put("token", t).put("width", width).put("height", height)

    private fun open(mp: MediaProjection): String {
        val (w, h) = captureSize()
        width = w
        height = h
        val thread = HandlerThread("screen-capture").also { it.start() }
        val handler = Handler(thread.looper)
        worker = thread
        workerHandler = handler
        projection = mp
        // Android 14: the callback before the virtual display, or it throws.
        mp.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                main.post { if (projection === mp) stopNow() }
            }

            override fun onCapturedContentResize(newWidth: Int, newHeight: Int) {
                main.post { if (projection === mp) resize(newWidth, newHeight) }
            }
        }, main)
        val r = newReader(w, h, handler)
        reader = r
        display = mp.createVirtualDisplay(
            "aregoland-screen-share", w, h, activity.resources.displayMetrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, null,
        )
        val t = newToken()
        synchronized(lock) {
            token = t
            frame = null
            frameNo = 0
            lock.notifyAll()
        }
        CallDiagStore.log(activity, "screen:start", "${w}x$h")
        activity.screenShareRunning(true)
        return t
    }

    /** One app shared (Android 14+) or the phone turned: the picture keeps its own shape. */
    private fun resize(contentW: Int, contentH: Int) {
        val handler = workerHandler ?: return
        val vd = display ?: return
        if (contentW <= 0 || contentH <= 0) return
        val (w, h) = fit(contentW, contentH)
        if (w == width && h == height) return
        width = w
        height = h
        val old = reader
        val r = newReader(w, h, handler)
        reader = r
        vd.resize(w, h, activity.resources.displayMetrics.densityDpi)
        vd.surface = r.surface
        old?.close()
    }

    private fun newReader(w: Int, h: Int, handler: Handler): ImageReader {
        val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        r.setOnImageAvailableListener({ encode(it) }, handler)
        return r
    }

    /** Worker thread: the newest picture as a JPEG, at most [MAX_FPS] a second. */
    private fun encode(r: ImageReader) {
        val image = try { r.acquireLatestImage() } catch (t: Throwable) { null } ?: return
        try {
            val now = SystemClock.elapsedRealtime()
            if (now - lastEncodeAt < 1000L / MAX_FPS) return
            lastEncodeAt = now
            val plane = image.planes[0]
            val pixelStride = plane.pixelStride
            val rowPadding = plane.rowStride - pixelStride * image.width
            val padded = Bitmap.createBitmap(image.width + rowPadding / pixelStride, image.height, Bitmap.Config.ARGB_8888)
            padded.copyPixelsFromBuffer(plane.buffer)
            val bmp = if (rowPadding == 0) padded else Bitmap.createBitmap(padded, 0, 0, image.width, image.height)
            val out = ByteArrayOutputStream(64 * 1024)
            bmp.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
            if (bmp !== padded) bmp.recycle()
            padded.recycle()
            synchronized(lock) {
                if (token == null) return
                frame = out.toByteArray()
                frameNo++
                lock.notifyAll()
            }
        } catch (t: Throwable) {
            Log.w(TAG, "screen frame failed", t)
        } finally {
            image.close()
        }
    }

    private fun stopNow() {
        val had = synchronized(lock) {
            val was = token != null
            token = null
            frame = null
            lock.notifyAll()
            was
        }
        try { display?.release() } catch (_: Throwable) {}
        display = null
        try { reader?.close() } catch (_: Throwable) {}
        reader = null
        val mp = projection
        projection = null
        try { mp?.stop() } catch (_: Throwable) {}
        worker?.quitSafely()
        worker = null
        workerHandler = null
        ScreenShareService.end(activity)
        if (had) activity.screenShareRunning(false)
        if (had) CallDiagStore.log(activity, "screen:stop", null)
    }

    /**
     * `screen_capture_frame {token, after}` — the next picture newer than
     * number `after` as `{n, jpegB64}`, null when none came within [WAIT_MS]
     * (the screen stood still). A token that is not the running share's —
     * ended, never started — is refused with [ENDED]: the page ends the track.
     * Runs on the bridge's worker thread and may wait there.
     */
    fun frame(call: Call, asked: String, after: Long) {
        val deadline = SystemClock.elapsedRealtime() + WAIT_MS
        val picture: Pair<Long, ByteArray>? = synchronized(lock) {
            var found: Pair<Long, ByteArray>? = null
            while (true) {
                val t = token
                if (t == null || asked != t) {
                    call.reject(ENDED)
                    return
                }
                val f = frame
                if (f != null && frameNo > after) {
                    found = frameNo to f
                    break
                }
                val left = deadline - SystemClock.elapsedRealtime()
                if (left <= 0) break
                lock.wait(left)
            }
            found
        }
        if (picture == null) {
            call.resolve(null)
            return
        }
        call.resolve(JSONObject().put("n", picture.first).put("jpegB64", Base64.encodeToString(picture.second, Base64.NO_WRAP)))
    }

    /** The screen's own size, the long side cut to [MAX_SIDE]. */
    private fun captureSize(): Pair<Int, Int> {
        val bounds = activity.windowManager.maximumWindowMetrics.bounds
        return fit(bounds.width(), bounds.height())
    }

    private fun fit(w: Int, h: Int): Pair<Int, Int> {
        val scale = minOf(1.0, MAX_SIDE.toDouble() / maxOf(w, h))
        // Even sides: the video encoders want them.
        val sw = maxOf(2, (w * scale).toInt() and 1.inv())
        val sh = maxOf(2, (h * scale).toInt() and 1.inv())
        return sw to sh
    }

    private fun newToken(): String {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    companion object {
        /** The refusal the page reads as „the person said no" (screen-capture.ts). */
        const val CANCELLED = "screen_capture_cancelled"
        private const val TAG = "AregolandScreenShare"
        private const val MAX_SIDE = 1280
        private const val MAX_FPS = 12
        private const val JPEG_QUALITY = 70
        private const val WAIT_MS = 1000L
        /** The refusal for a share that is not (or no longer) running. */
        const val ENDED = "screen_capture_ended"
    }
}
