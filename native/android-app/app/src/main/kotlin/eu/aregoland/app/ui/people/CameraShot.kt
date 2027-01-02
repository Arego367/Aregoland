package eu.aregoland.app.ui.people

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.media.ExifInterface
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Size
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The chat's camera (7428c) — the web's `CameraViewfinder` in photo mode over
 * Android's own Camera2 (no library, rule 203): the picture over the whole
 * window on black (a media surface, no theme's), the white shutter below,
 * the X and back keep nothing. The photo stays in memory: turned as it was
 * seen, its longest edge 1280 px (`PHOTO_MAX_EDGE`), JPEG, without anything
 * the camera wrote beside it. The camera permission is the caller's to ask.
 */
@Composable
internal fun CameraShot(onPhoto: (ByteArray) -> Unit, onFail: () -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val photo by rememberUpdatedState(onPhoto)
    val fail by rememberUpdatedState(onFail)
    val cam = remember { PhotoCamera(context, { photo(it) }, { fail() }) }
    DisposableEffect(cam) { onDispose { cam.close() } }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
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
            val c = Aregoland.colors
            Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                IconButton(onClick = onClose, modifier = Modifier.align(Alignment.TopEnd).padding(16.dp).size(48.dp).background(c.surface.copy(alpha = 0.8f), CircleShape)) {
                    Glyph(R.drawable.ic_x, label(R.string.common__close), tint = c.text)
                }
                val shutter = label(R.string.chat__camera__capture)
                Box(
                    Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp).size(64.dp).clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.2f)).border(4.dp, Color.White, CircleShape)
                        .clickable(role = Role.Button, onClick = cam::shoot)
                        .semantics { contentDescription = shutter },
                )
            }
        }
    }
}

/** The back camera with its preview and one photo; every call to Camera2 runs on its own thread. */
private class PhotoCamera(private val context: Context, private val onPhoto: (ByteArray) -> Unit, private val onFail: () -> Unit) {
    private val thread = HandlerThread("aregoland-photo").also { it.start() }
    private val handler = Handler(thread.looper)
    private val main = Handler(Looper.getMainLooper())
    private val closed = AtomicBoolean(false)
    private val shot = AtomicBoolean(false)
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    /** How the sensor lies in the phone, and whether it looks at the person; for the photo's turn. */
    private var sensor = 90
    private var front = false
    /** The camera was asked for and has not answered yet; only on the camera thread. */
    private var opening = false
    @Volatile private var preview: Size? = null
    /** How the window is turned, in degrees; read on the main thread. */
    @Volatile private var turned = 0

    @SuppressLint("MissingPermission")
    fun open(view: TextureView, texture: SurfaceTexture) {
        handler.post {
            if (closed.get()) return@post
            try {
                val manager = context.getSystemService(CameraManager::class.java) ?: return@post failed()
                val ids = manager.cameraIdList
                val id = ids.firstOrNull { manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK }
                    ?: ids.firstOrNull() ?: return@post failed()
                val facts = manager.getCameraCharacteristics(id)
                sensor = facts.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
                front = facts.get(CameraCharacteristics.LENS_FACING) == CameraMetadata.LENS_FACING_FRONT
                val map = facts.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return@post failed()
                val size = nearest(map.getOutputSizes(ImageFormat.JPEG) ?: return@post failed())
                // The preview in the photo's own shape where the camera offers one: what is seen is what is taken.
                val views = map.getOutputSizes(SurfaceTexture::class.java) ?: arrayOf(size)
                val alike = views.filter { it.width.toLong() * size.height == it.height.toLong() * size.width }
                val shown = nearest(if (alike.isEmpty()) views else alike.toTypedArray())
                preview = shown
                texture.setDefaultBufferSize(shown.width, shown.height)
                fit(view)
                val photos = ImageReader.newInstance(size.width, size.height, ImageFormat.JPEG, 2)
                photos.setOnImageAvailableListener({ r -> taken(r) }, handler)
                reader = photos
                opening = true
                manager.openCamera(id, object : CameraDevice.StateCallback() {
                    override fun onOpened(camera: CameraDevice) {
                        if (answered()) return camera.close()
                        device = camera
                        start(camera, Surface(texture), photos.surface)
                    }
                    override fun onDisconnected(camera: CameraDevice) {
                        answered()
                        camera.close()
                        failed()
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

    /** The camera answered; true when the view has gone meanwhile. */
    private fun answered(): Boolean {
        val waited = opening
        opening = false
        if (closed.get() && waited) handler.post { thread.quitSafely() }
        return closed.get()
    }

    @Suppress("DEPRECATION")
    private fun start(camera: CameraDevice, view: Surface, photos: Surface) {
        try {
            camera.createCaptureSession(listOf(view, photos), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    if (closed.get()) return s.close()
                    session = s
                    runCatching {
                        val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(view)
                            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                        }
                        s.setRepeatingRequest(request.build(), null, handler)
                    }.onFailure { failed() }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) = failed()
            }, handler)
        } catch (_: Exception) {
            failed()
        }
    }

    /** The shutter; a second press while a photo is being taken does nothing, and none before the picture stands. */
    fun shoot() {
        handler.post {
            val camera = device ?: return@post
            val s = session ?: return@post
            val photos = reader ?: return@post
            if (closed.get() || !shot.compareAndSet(false, true)) return@post
            runCatching {
                val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                    addTarget(photos.surface)
                    set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                    set(CaptureRequest.JPEG_ORIENTATION, if (front) (sensor + turned) % 360 else (sensor - turned + 360) % 360)
                }
                s.capture(request.build(), null, handler)
            }.onFailure { failed() }
        }
    }

    private fun taken(r: ImageReader) {
        val bytes = runCatching {
            r.acquireLatestImage()?.use { image ->
                val buf = image.planes[0].buffer
                ByteArray(buf.remaining()).also { buf.get(it) }
            }
        }.getOrNull() ?: return
        val photo = runCatching { upright(bytes) }.getOrNull()
        if (closed.get()) return
        if (photo == null) return failed()
        main.post { if (!closed.get()) onPhoto(photo) }
    }

    private fun failed() {
        if (!closed.get()) main.post(onFail)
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
            if (!opening) thread.quitSafely()
        }
    }

    /** The picture over the whole view without stretching, also with the phone on its side. */
    fun fit(view: TextureView) {
        main.post {
            val size = preview ?: return@post
            val rotation = view.display?.rotation ?: Surface.ROTATION_0
            turned = rotation * 90
            val w = view.width.toFloat()
            val h = view.height.toFloat()
            if (w == 0f || h == 0f) return@post
            val m = Matrix()
            val short = size.height.toFloat()
            val long = size.width.toFloat()
            if (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270) {
                val buffer = RectF(0f, 0f, short, long).apply { offset(w / 2f - centerX(), h / 2f - centerY()) }
                m.setRectToRect(RectF(0f, 0f, w, h), buffer, Matrix.ScaleToFit.FILL)
                val scale = maxOf(h / short, w / long)
                m.postScale(scale, scale, w / 2f, h / 2f)
                m.postRotate(90f * (rotation - 2), w / 2f, h / 2f)
            } else {
                val scale = maxOf(w / short, h / long)
                m.setScale(short * scale / w, long * scale / h, w / 2f, h / 2f)
                if (rotation == Surface.ROTATION_180) m.postRotate(180f, w / 2f, h / 2f)
            }
            view.setTransform(m)
        }
    }

    /** The size closest to 1920×1080 by its pixel count (`cameraConstraints`). */
    private fun nearest(sizes: Array<Size>): Size =
        sizes.minByOrNull { kotlin.math.abs(it.width.toLong() * it.height - TARGET_PIXELS) } ?: Size(1920, 1080)

    private companion object {
        const val TARGET_PIXELS = 1920L * 1080
        const val EDGE = 1280
        const val QUALITY = 85

        /** The photo turned as it was seen and scaled to [EDGE]; drawn anew, so nothing the camera wrote beside it is left. */
        fun upright(bytes: ByteArray): ByteArray? {
            val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            val turn = when (ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
            val scale = minOf(1f, EDGE.toFloat() / maxOf(raw.width, raw.height))
            val m = Matrix().apply { postScale(scale, scale); postRotate(turn) }
            val shown = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
            return ByteArrayOutputStream().also { shown.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }.toByteArray().takeIf { it.isNotEmpty() }
        }
    }
}
