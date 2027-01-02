package eu.aregoland.app.ui.people

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Size
import android.view.Surface
import android.view.TextureView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import eu.aregoland.app.R
import eu.aregoland.app.qr.QrDecode
import eu.aregoland.app.qr.QrDetect
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.gallery.label
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/*
 * The camera field of the scanner (card 4 adding a contact, 4.140; cover
 * 4477ev) — the web's `qr-scanner.ts` on native, over the platform's own
 * Camera2 API (`android.hardware.camera2`, part of Android; no library —
 * CameraX would be third-party software, rule 203):
 *
 *  * the camera permission is asked when the field first stands; refused, no
 *    back camera, or the camera failing to open all end in the one inline
 *    error `qrScreen.noCamera` (as the web's `cameraError`);
 *  * the back camera shows its picture on a TextureView, cropped into a
 *    square; an ImageReader (YUV_420_888, about 1280×720) takes the frames
 *    beside it;
 *  * each frame's Y plane — the brightness, all the reader needs — is copied
 *    ([QrDetect.fromLuma]) and read by the app's own reader
 *    ([QrDecode.decodeGray], 4477eq) on one background thread; while one
 *    frame is being read the next ones are dropped;
 *  * the first text read is handed up once ([onText]); the field stops
 *    reading until it stands anew (a new key: „Weiteren scannen").
 *
 * Nothing leaves the device: the frames stay in memory and are dropped after
 * reading.
 */
@Composable
fun CameraField(onText: (String) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var allowed by remember { mutableStateOf(hasCamera(context)) }
    var failed by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        allowed = ok
        if (!ok) failed = true
    }
    LaunchedEffect(Unit) { if (!allowed) ask.launch(Manifest.permission.CAMERA) }
    Box(
        modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(24.dp)).background(Color.Black),
        contentAlignment = Alignment.Center,
    ) {
        if (allowed && !failed) {
            CameraPicture(onText, onFail = { failed = true })
        }
    }
    if (failed) {
        ErrorLine(label(R.string.qrScreen__noCamera), Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive })
    }
}

internal fun hasCamera(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

/** The picture and the frame reading, open while the view stands. */
@Composable
private fun CameraPicture(onText: (String) -> Unit, onFail: () -> Unit) {
    val context = LocalContext.current
    val found by rememberUpdatedState(onText)
    val fail by rememberUpdatedState(onFail)
    val cam = remember { BackCamera(context, { found(it) }, { fail() }) }
    DisposableEffect(cam) { onDispose { cam.close() } }
    AndroidView(
        factory = { ctx ->
            TextureView(ctx).also { view ->
                view.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) = cam.open(view, st)
                    override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) = cam.fit(view)
                    override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
                        cam.close()
                        return true
                    }
                    override fun onSurfaceTextureUpdated(st: SurfaceTexture) = Unit
                }
            }
        },
        modifier = Modifier.fillMaxSize(),
    )
}

/** The back camera with its preview and its frame reader; every call to Camera2 runs on its own thread. */
private class BackCamera(
    private val context: Context,
    private val onText: (String) -> Unit,
    private val onFail: () -> Unit,
) {
    private val thread = HandlerThread("aregoland-camera").also { it.start() }
    private val handler = Handler(thread.looper)
    private val main = Handler(Looper.getMainLooper())
    private val reading = Executors.newSingleThreadExecutor()
    private val busy = AtomicBoolean(false)
    private val done = AtomicBoolean(false)
    private val closed = AtomicBoolean(false)
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    private var preview: Size? = null

    /** The camera was asked for and has not answered yet; only on the camera thread. */
    private var opening = false

    fun fit(view: TextureView) {
        val size = preview ?: return
        main.post { cropToSquare(view, size) }
    }

    @SuppressLint("MissingPermission")
    fun open(view: TextureView, texture: SurfaceTexture) {
        handler.post {
            if (closed.get()) return@post
            try {
                val manager = context.getSystemService(CameraManager::class.java) ?: return@post failed()
                val id = manager.cameraIdList.firstOrNull {
                    manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
                } ?: manager.cameraIdList.firstOrNull() ?: return@post failed()
                val map = manager.getCameraCharacteristics(id).get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return@post failed()
                val size = nearest(map.getOutputSizes(ImageFormat.YUV_420_888) ?: return@post failed())
                val viewSize = nearest(map.getOutputSizes(SurfaceTexture::class.java) ?: arrayOf(size))
                preview = viewSize
                texture.setDefaultBufferSize(viewSize.width, viewSize.height)
                main.post { cropToSquare(view, viewSize) }
                val frames = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2)
                frames.setOnImageAvailableListener({ r -> frame(r) }, handler)
                reader = frames
                opening = true
                manager.openCamera(id, object : CameraDevice.StateCallback() {
                    override fun onOpened(camera: CameraDevice) {
                        if (answered()) return camera.close()
                        device = camera
                        start(camera, Surface(texture), frames.surface)
                    }
                    override fun onDisconnected(camera: CameraDevice) {
                        answered()
                        camera.close()
                    }
                    override fun onError(camera: CameraDevice, error: Int) {
                        answered()
                        camera.close()
                        failed()
                    }
                }, handler)
            } catch (_: Exception) {
                opening = false
                failed()
            }
        }
    }

    /** The camera answered; true when the view has gone meanwhile, and the thread that waited for the answer ends. */
    private fun answered(): Boolean {
        val waited = opening
        opening = false
        if (closed.get() && waited) handler.post { end() }
        return closed.get()
    }

    @Suppress("DEPRECATION")
    private fun start(camera: CameraDevice, view: Surface, frames: Surface) {
        try {
            camera.createCaptureSession(listOf(view, frames), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    if (closed.get()) return s.close()
                    session = s
                    val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                        addTarget(view)
                        addTarget(frames)
                        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                    }
                    runCatching { s.setRepeatingRequest(request.build(), null, handler) }.onFailure { failed() }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) = failed()
            }, handler)
        } catch (_: Exception) {
            failed()
        }
    }

    /** One frame: its Y plane copied and read in the background; dropped while the last one is still being read. */
    private fun frame(r: ImageReader) {
        val image = runCatching { r.acquireLatestImage() }.getOrNull() ?: return
        if (closed.get() || done.get() || !busy.compareAndSet(false, true)) {
            image.close()
            return
        }
        val width = image.width
        val height = image.height
        val gray = try {
            val plane = image.planes[0]
            val buf = plane.buffer
            val bytes = ByteArray(buf.remaining())
            buf.get(bytes)
            QrDetect.fromLuma(bytes, width, height, plane.rowStride)
        } catch (_: Exception) {
            null
        } finally {
            image.close()
        }
        if (gray == null) {
            busy.set(false)
            return
        }
        reading.execute {
            val text = runCatching { QrDecode.decodeGray(gray, width, height) }.getOrNull()
            if (!text.isNullOrEmpty() && done.compareAndSet(false, true)) main.post { onText(text) }
            busy.set(false)
        }
    }

    private fun failed() {
        if (closed.get()) return
        main.post(onFail)
    }

    fun close() {
        if (!closed.compareAndSet(false, true)) return
        handler.post {
            runCatching { session?.close() }
            runCatching { device?.close() }
            runCatching { reader?.close() }
            session = null
            device = null
            reader = null
            // A camera still on its way answers on this thread, which stays until then.
            if (!opening) end()
        }
    }

    /** On the camera thread, after the reader: no frame reaches the reading once it is shut (4478fs). */
    private fun end() {
        reading.shutdown()
        thread.quitSafely()
    }

    /** The size closest to 1280×720 by its pixel count. */
    private fun nearest(sizes: Array<Size>): Size =
        sizes.minByOrNull { kotlin.math.abs(it.width * it.height - TARGET_PIXELS) } ?: Size(1280, 720)

    /**
     * The camera's picture fills the square without stretching: the sensor
     * lies across a phone held upright, so its width is the view's height; the
     * longer side is scaled past the edge and cut off.
     */
    private fun cropToSquare(view: TextureView, size: Size) {
        val w = view.width.toFloat()
        val h = view.height.toFloat()
        if (w == 0f || h == 0f) return
        val upright = view.display?.rotation.let { it == null || it == Surface.ROTATION_0 || it == Surface.ROTATION_180 }
        val (bufW, bufH) = if (upright) size.height.toFloat() to size.width.toFloat() else size.width.toFloat() to size.height.toFloat()
        val scale = maxOf(w / bufW, h / bufH)
        val m = android.graphics.Matrix()
        m.setScale(bufW * scale / w, bufH * scale / h, w / 2f, h / 2f)
        view.setTransform(m)
    }

    private companion object {
        const val TARGET_PIXELS = 1280 * 720
    }
}
