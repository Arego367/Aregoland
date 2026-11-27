package eu.aregoland.plugin.nativebridge

import android.annotation.SuppressLint
import android.app.Activity
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.pm.PackageManager
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.ext.SdkExtensions
import android.provider.MediaStore
import android.util.Log
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * Photos through the system photo picker (cover sheet 4317).
 *
 * wry's RustWebChromeClient opens the document picker (ACTION_GET_CONTENT,
 * `FileChooserParams.createIntent()`) for every `<input type=file>`. That
 * picker is the foreign app „Dateien" (DocumentsUI); on a child phone under
 * Google Family Link it falls under the expired screen-time limit — the child
 * sees „Die Zeit ist um" — although Aregoland itself is always allowed. The
 * photo picker (MediaStore.ACTION_PICK_IMAGES) is part of Android's media
 * provider and needs no further app.
 *
 * This client sits in front of wry's: a chooser for only pictures and videos
 * ([PhotoPickerChoice]) opens the photo picker, every other call — the
 * document chooser, the camera capture, permissions, dialogs, titles — goes
 * unchanged to wry's client. Without a photo picker on the phone (before
 * Android 11, or Android 11/12 without its system update) wry's way stays.
 *
 * 5364: a camera capture (`capture` on an input of only images or only
 * videos) is no longer wry's either: wry's capture asks the package manager
 * for a camera app, which Android 11+ hides without a <queries> entry, and
 * then falls back to the document picker. Here CAMERA is asked first
 * (refused: nothing comes back, the page stays as it was), then
 * ACTION_IMAGE_CAPTURE / ACTION_VIDEO_CAPTURE writes into one cache file
 * behind [CaptureFileProvider] ([CaptureFiles]).
 */
class PhotoPickerChromeClient private constructor(
    private val activity: ComponentActivity,
    private val inner: WebChromeClient,
) : WebChromeClient() {

    // ACTION_PICK_IMAGES and its limit exist from Android 13, or Android 11/12
    // with SDK extension 2 — photoPickerAvailable() checks exactly that first.
    @SuppressLint("NewApi")
    override fun onShowFileChooser(
        webView: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: FileChooserParams?,
    ): Boolean {
        val params = fileChooserParams
        val callback = filePathCallback
        if (params == null || callback == null || !photoPickerAvailable()) {
            return inner.onShowFileChooser(webView, filePathCallback, fileChooserParams)
        }
        PhotoPickerChoice.captureKind(params.acceptTypes ?: emptyArray(), params.isCaptureEnabled)?.let { kind ->
            startCapture(kind, callback)
            return true
        }
        val choice = PhotoPickerChoice.of(params.acceptTypes ?: emptyArray(), params.isCaptureEnabled)
        if (choice == PhotoPickerChoice.DOCUMENTS) {
            return inner.onShowFileChooser(webView, filePathCallback, fileChooserParams)
        }
        val multiple = params.mode == FileChooserParams.MODE_OPEN_MULTIPLE
        val intent = Intent(MediaStore.ACTION_PICK_IMAGES)
        choice.mimeType?.let { intent.type = it }
        if (multiple) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())

        val key = "aregoland-photo-picker-" + nextKey.incrementAndGet()
        val launcher = activity.activityResultRegistry.register(
            key,
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            val data = result.data
            val uris: Array<Uri>? = if (result.resultCode != Activity.RESULT_OK || data == null) {
                null
            } else {
                val clip = data.clipData
                val list = if (clip != null) {
                    (0 until clip.itemCount).mapNotNull { clip.getItemAt(it)?.uri }
                } else {
                    listOfNotNull(data.data)
                }
                list.takeIf { it.isNotEmpty() }?.toTypedArray()
            }
            callback.onReceiveValue(uris)
            unregisterLater(key)
        }
        launchers[key] = launcher
        return try {
            launcher.launch(intent)
            true
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "photo picker missing, document picker instead", e)
            launchers.remove(key)?.unregister()
            inner.onShowFileChooser(webView, filePathCallback, fileChooserParams)
        }
    }

    /** 5364: CAMERA first, then the camera; [callback] gets the file, or null. */
    private fun startCapture(kind: CaptureKind, callback: ValueCallback<Array<Uri>>) {
        if (activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            openCamera(kind, callback)
            return
        }
        val key = "aregoland-capture-permission-" + nextKey.incrementAndGet()
        val launcher = activity.activityResultRegistry.register(
            key,
            ActivityResultContracts.RequestPermission(),
        ) { granted ->
            if (granted) openCamera(kind, callback) else callback.onReceiveValue(null)
            unregisterLater(key)
        }
        launchers[key] = launcher
        launcher.launch(Manifest.permission.CAMERA)
    }

    private fun openCamera(kind: CaptureKind, callback: ValueCallback<Array<Uri>>) {
        // Captures of earlier pages, and of this one older than a day, go.
        CaptureFiles.sweep(activity, olderThanMs = DAY_MS)
        val file: File = CaptureFiles.newFile(activity, kind.fileSuffix) ?: run {
            callback.onReceiveValue(null)
            return
        }
        val uri = CaptureFiles.uriFor(activity, file)
        val action = if (kind == CaptureKind.PHOTO) MediaStore.ACTION_IMAGE_CAPTURE else MediaStore.ACTION_VIDEO_CAPTURE
        val intent = Intent(action)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        val key = "aregoland-capture-" + nextKey.incrementAndGet()
        val launcher = activity.activityResultRegistry.register(
            key,
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            // A video camera that ignores EXTRA_OUTPUT answers with its own Uri.
            val own = result.data?.data
            val answer: Uri? = when {
                result.resultCode != Activity.RESULT_OK -> null
                file.length() > 0 -> uri
                else -> own
            }
            if (answer != uri) file.delete()
            callback.onReceiveValue(answer?.let { arrayOf(it) })
            unregisterLater(key)
        }
        launchers[key] = launcher
        try {
            launcher.launch(intent)
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "no camera app for $action", e)
            launchers.remove(key)?.unregister()
            file.delete()
            callback.onReceiveValue(null)
        }
    }

    /** Unregister after the result callback has returned, not inside it. */
    private fun unregisterLater(key: String) {
        Handler(Looper.getMainLooper()).post {
            launchers.remove(key)?.unregister()
        }
    }

    // Everything else: wry's client, as before.
    override fun onProgressChanged(view: WebView?, newProgress: Int) = inner.onProgressChanged(view, newProgress)
    override fun onReceivedTitle(view: WebView?, title: String?) = inner.onReceivedTitle(view, title)
    override fun onReceivedIcon(view: WebView?, icon: Bitmap?) = inner.onReceivedIcon(view, icon)
    override fun onReceivedTouchIconUrl(view: WebView?, url: String?, precomposed: Boolean) =
        inner.onReceivedTouchIconUrl(view, url, precomposed)
    override fun onShowCustomView(view: View?, callback: CustomViewCallback?) = inner.onShowCustomView(view, callback)
    override fun onHideCustomView() = inner.onHideCustomView()
    override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean =
        inner.onCreateWindow(view, isDialog, isUserGesture, resultMsg)
    override fun onRequestFocus(view: WebView?) = inner.onRequestFocus(view)
    override fun onCloseWindow(window: WebView?) = inner.onCloseWindow(window)
    override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
        inner.onJsAlert(view, url, message, result)
    override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
        inner.onJsConfirm(view, url, message, result)
    override fun onJsPrompt(view: WebView?, url: String?, message: String?, defaultValue: String?, result: JsPromptResult?): Boolean =
        inner.onJsPrompt(view, url, message, defaultValue, result)
    override fun onJsBeforeUnload(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
        inner.onJsBeforeUnload(view, url, message, result)
    override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) =
        inner.onGeolocationPermissionsShowPrompt(origin, callback)
    override fun onGeolocationPermissionsHidePrompt() = inner.onGeolocationPermissionsHidePrompt()
    override fun onPermissionRequest(request: PermissionRequest?) = inner.onPermissionRequest(request)
    override fun onPermissionRequestCanceled(request: PermissionRequest?) = inner.onPermissionRequestCanceled(request)
    override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean = inner.onConsoleMessage(consoleMessage)
    override fun getDefaultVideoPoster(): Bitmap? = inner.defaultVideoPoster
    override fun getVideoLoadingProgressView(): View? = inner.videoLoadingProgressView
    override fun getVisitedHistory(callback: ValueCallback<Array<String>>?) = inner.getVisitedHistory(callback)

    companion object {
        private const val TAG = "AregolandPhotoPicker"
        private const val DAY_MS = 24L * 60 * 60 * 1000
        private val nextKey = AtomicInteger()
        /** Main thread only. Photo picker and camera take an Intent, the CAMERA ask a String (5364). */
        private val launchers = HashMap<String, ActivityResultLauncher<*>>()

        /**
         * The system photo picker: built in from Android 13; on Android 11 and 12
         * it comes with the media-provider system update (SDK extension 2).
         */
        fun photoPickerAvailable(): Boolean = when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> true
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ->
                SdkExtensions.getExtensionVersion(Build.VERSION_CODES.R) >= 2
            else -> false
        }

        /**
         * Put the client in front of wry's. Plugins load inside wry's
         * `setWebView`, before wry sets its chrome client — hence the post: it
         * runs once the webview is fully set up. Reading the current client
         * needs Android 8; the photo picker needs Android 11 anyway.
         */
        fun install(activity: Activity, webView: WebView, triesLeft: Int = 5) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !photoPickerAvailable()) return
            val component = activity as? ComponentActivity ?: return
            // 5364: a fresh page holds no File of an earlier capture.
            CaptureFiles.sweep(activity)
            webView.post {
                val current = webView.webChromeClient
                when {
                    current is PhotoPickerChromeClient -> Unit
                    current == null -> if (triesLeft > 0) install(activity, webView, triesLeft - 1)
                    else -> webView.webChromeClient = PhotoPickerChromeClient(component, current)
                }
            }
        }
    }
}
