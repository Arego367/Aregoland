package eu.aregoland.shell

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.util.Rational
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import android.content.ActivityNotFoundException
import android.content.ClipData
import androidx.core.content.FileProvider
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import eu.aregoland.plugin.nativebridge.FolderHands
import android.provider.MediaStore
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import eu.aregoland.plugin.nativebridge.BootCover
import eu.aregoland.plugin.nativebridge.CallDiagStore
import eu.aregoland.shell.core.AppStore
import eu.aregoland.shell.core.CaptureKind
import eu.aregoland.shell.core.MediaPickerChoice
import eu.aregoland.shell.core.NativeHttp
import java.io.File

/**
 * The Kotlin shell (cover sheet 2711): one WebView carrying the embedded bundle
 * under http://tauri.localhost, the seam answered by [IpcBridge] → [Commands]
 * → [NativeCommands]. Plan: Doku/Operations/Native-Shells.md; contract: 0.91.
 *
 * Besides the commands, the activity gives the page what wry gives it in
 * Tauri: camera and microphone for calls (asked at run time, then granted to
 * the page's own origin only), the file picker, and the `regal` scheme. It
 * also asks for the notification permission (Android 13 minimum, 2711n).
 */
class MainActivity : Activity() {

    var shellWebView: WebView? = null
        private set
    private var bridge: IpcBridge? = null
    private var native: NativeCommands? = null

    private var nextRequestCode = FIRST_PERMISSION_REQUEST
    private val permissionWaiters = HashMap<Int, () -> Unit>()
    private val folderWaiters = HashMap<Int, (Uri?) -> Unit>()
    private val resultWaiters = HashMap<Int, (Int, Intent?) -> Unit>()

    /** 5059: the screen share of calls (MediaProjection → the page). */
    val screenCapture = ScreenCapture(this)
    private var events: ShellEvents? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    /** 5364: the cache file the camera is writing into right now, if any. */
    private var captureFile: File? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 3536d: a call died with a fresh page (#105, #102) and the report could
        // not say why — a new process (killed) or a new activity in the same one.
        val firstInProcess = !processStarted
        processStarted = true
        CallDiagStore.log(
            this,
            "activity:create",
            "prozess=${if (firstInProcess) "neu" else "lief weiter"} gespeichert=${savedInstanceState != null}",
        )

        if (!IpcBridge.isSupported()) {
            setContentView(TextView(this).apply {
                setText(R.string.webview_too_old)
                gravity = Gravity.CENTER
                setPadding(48, 48, 48, 48)
            })
            return
        }

        // 3653d: the store app clears what the switch once left (AppVariant).
        AppVariant.onStart(applicationContext)
        val hub = ShellEvents()
        events = hub
        val nativeCommands = NativeCommands(this, hub)
        if (!nativeCommands.admitDevice()) {
            finish()
            return
        }
        val regal = RegalStream(hub)
        val store = AppStore(File(applicationContext.dataDir, AppStore.DIR_NAME))
        val ipc = IpcBridge(Commands(store, NativeHttp(), hub, regal, nativeCommands), hub)
        val bundle = BundleAssets(assets, BuildConfig.CONTENT_SECURITY_POLICY)

        val view = WebView(this)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // The page is served by the shell, not read from files.
            allowFileAccess = false
            allowContentAccess = false
            // Calls start audio without a tap on the media element itself.
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(false)
        }
        view.webViewClient = ShellClient(bundle, regal, screenCapture, hub, nativeCommands)
        view.webChromeClient = ShellChrome()
        // 3653d: the test app's view can be read over the cable, its screen stays on.
        AppVariant.onWebViewMade(this, view)

        ipc.install(view, resources.openRawResource(R.raw.ipc_shim).bufferedReader().use { it.readText() })

        shellWebView = view
        bridge = ipc
        native = nativeCommands
        // 3529: the device back goes to the page first. A callback, not
        // onBackPressed: with targetSdk 36 the system no longer calls that
        // (the manifest opts in for Android 13–15 as well).
        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, backToPage)
        // 3378: the WebView sits in a frame so the native first frame (BootCover)
        // can lie over it until the page has drawn.
        val frame = FrameLayout(this)
        frame.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(frame)
        BootCover.show(this, frame, view)

        nativeCommands.start(intent)
        // 4937ab (card 0 P146): restore the page only when the process ran on
        // (a recreated activity). After Android killed the process the saved
        // state would bring the old session back — sessionStorage with the
        // run mark of 4872 included — and the page would take the cold start
        // for a reload inside the run and reopen the last place (the open
        // chat). A new process starts the page fresh: it opens „App öffnet mit".
        val restored = savedInstanceState != null && !firstInProcess &&
            view.restoreState(savedInstanceState) != null
        if (!restored) {
            view.loadUrl(AppVariant.START_URL)
        }
        // POST_NOTIFICATIONS is not asked here (3412): the page asks through
        // `request_notification_permission` when a notification feature is used.
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // 5059b: „Teilen beenden" in the picture-in-picture window — the share
        // ends (the page's track ends with it) and the call comes back full size.
        if (intent.action == ACTION_STOP_SCREEN_SHARE) {
            screenCapture.stopAll()
            return
        }
        setIntent(intent)
        native?.newIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        native?.resumed()
    }

    override fun onPause() {
        native?.paused()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        shellWebView?.saveState(outState)
    }

    /**
     * 3529: the device back follows the in-app back. The app keeps no browser
     * history, so the page decides (`__aregolandDeviceBack`, device-back.ts): it
     * presses the visible back arrow and answers true, or answers false on its
     * start page — then the app leaves as Android's own back would leave it. A
     * page that has not loaded yet answers nothing, which is false as well.
     */
    private val backToPage = OnBackInvokedCallback {
        val view = shellWebView
        if (view == null) {
            leaveApp()
            return@OnBackInvokedCallback
        }
        view.evaluateJavascript(DEVICE_BACK_JS) { answer ->
            if (answer != "true") leaveApp()
        }
    }

    // ── 5059b: picture-in-picture while the screen is shared ────────────────

    /**
     * While a share runs, leaving the app (home, another app) shrinks the call
     * into the system's own picture-in-picture window: the page shows only the
     * active speaker there, and the window carries „Teilen beenden" — touches
     * inside it are not delivered, so the button is the window's own action.
     * Moving it and swiping it to the edge are the system's. Without a share
     * the app leaves as always. Called by [ScreenCapture] on the UI thread.
     */
    fun screenShareRunning(running: Boolean) {
        if (isDestroyed) return
        try {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(3, 4))
                .setAutoEnterEnabled(running)
                .setActions(if (running) listOf(stopShareAction()) else emptyList())
                .build()
            setPictureInPictureParams(params)
        } catch (t: Throwable) {
            Log.w("AregolandShell", "picture-in-picture params failed", t)
        }
    }

    private fun stopShareAction(): RemoteAction {
        val title = NotifTextsStore.text(this, eu.aregoland.plugin.nativebridge.R.string.screen_share_stop)
        val tap = PendingIntent.getActivity(
            this,
            STOP_SHARE_REQUEST,
            Intent(this, MainActivity::class.java).setAction(ACTION_STOP_SCREEN_SHARE).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return RemoteAction(Icon.createWithResource(this, R.drawable.ic_screen_share_stop), title, title, tap)
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        CallDiagStore.log(this, "activity:pip", if (isInPictureInPictureMode) "an" else "aus")
        events?.trigger("pictureInPictureChanged", org.json.JSONObject().put("active", isInPictureInPictureMode))
    }

    /** Also `leave_app` (NativeCommands) — the same way out for a page that asks. */
    fun leaveApp() {
        if (isFinishing) return
        if (isTaskRoot) moveTaskToBack(true) else finish()
    }

    override fun onDestroy() {
        // 3536d: the other half — who ended the activity (finish, a config change, or the system).
        CallDiagStore.log(this, "activity:destroy", "finishing=$isFinishing config=$isChangingConfigurations")
        onBackInvokedDispatcher.unregisterOnBackInvokedCallback(backToPage)
        // 5059: the page that shared goes with the activity — so does its share.
        screenCapture.stopAll()
        native?.stop()
        shellWebView?.destroy()
        shellWebView = null
        bridge?.shutdown()
        bridge = null
        super.onDestroy()
    }

    /** Is (scheme, host, port) this app's page — the bundle, or dev's in the test app (3653d)? */
    fun isOwnPage(scheme: String?, host: String?, port: Int): Boolean = AppVariant.isPageOrigin(scheme, host, port)

    // ── Run-time permissions ─────────────────────────────────────────────────

    /**
     * Ask for what is missing of [permissions], then run [then] on the UI thread —
     * also when nothing was missing, and whatever the person answered: the caller
     * reads the result itself (as the plugin's permission callbacks do).
     */
    fun askPermissions(permissions: Array<String>, then: () -> Unit) {
        runOnUiThread {
            val missing = permissions.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
            if (missing.isEmpty()) {
                then()
                return@runOnUiThread
            }
            val code = nextRequestCode++
            permissionWaiters[code] = then
            requestPermissions(missing.toTypedArray(), code)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        permissionWaiters.remove(requestCode)?.invoke()
    }

    /**
     * 4239: the system's folder picker (folder sync); [then] gets the picked tree,
     * null when cancelled. Runs [then] on the UI thread.
     */
    fun pickFolder(then: (Uri?) -> Unit) {
        runOnUiThread {
            val code = nextRequestCode++
            folderWaiters[code] = then
            try {
                startActivityForResult(FolderHands.pickIntent(), code)
            } catch (e: ActivityNotFoundException) {
                folderWaiters.remove(code)
                then(null)
            }
        }
    }

    /**
     * 5059: a system screen that answers with a result (the screen share's
     * consent dialog); [then] gets its result code and data on the UI thread.
     */
    fun askForResult(intent: Intent, then: (Int, Intent?) -> Unit) {
        runOnUiThread {
            val code = nextRequestCode++
            resultWaiters[code] = then
            try {
                startActivityForResult(intent, code)
            } catch (e: ActivityNotFoundException) {
                resultWaiters.remove(code)
                then(RESULT_CANCELED, null)
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        resultWaiters.remove(requestCode)?.let { then ->
            then(resultCode, data)
            return
        }
        folderWaiters.remove(requestCode)?.let { then ->
            val tree = data?.data
            then(if (resultCode == RESULT_OK) tree else null)
            return
        }
        if (requestCode == CAPTURE_REQUEST) {
            captureDone(resultCode, data)
            return
        }
        if (requestCode != FILE_CHOOSER_REQUEST) return
        val callback = fileCallback ?: return
        fileCallback = null
        if (resultCode != RESULT_OK || data == null) {
            callback.onReceiveValue(null)
            return
        }
        val clip = data.clipData
        val uris = if (clip != null && clip.itemCount > 0) {
            Array(clip.itemCount) { clip.getItemAt(it).uri }
        } else {
            WebChromeClient.FileChooserParams.parseResult(resultCode, data)
        }
        callback.onReceiveValue(uris)
    }

    // ── WebView clients ──────────────────────────────────────────────────────

    private inner class ShellClient(
        private val bundle: BundleAssets,
        private val regal: RegalStream,
        private val screen: ScreenCapture,
        private val hub: ShellEvents,
        private val nativeCommands: NativeCommands,
    ) : WebViewClient() {

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.scheme == BundleAssets.SCHEME && url.port == -1) {
                // The embedded bundle is the store app's page; the test app's comes from dev (3653d).
                if (url.host == BundleAssets.HOST) return if (!AppVariant.TEST_APP) bundle.serve(url.encodedPath) else null
                if (url.host == RegalStream.HOST) return regal.intercept(request)
            }
            // Everything else (signaling WebSocket, images by URL) goes to the
            // network as in any WebView; backend calls come through native_http_request.
            return null
        }

        /** The WebView stays on its page origin; any other link opens outside. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (isOwnPage(url.scheme, url.host, url.port)) return false
            // 3304q: `openid4vp` hands the EU-wallet request to the wallet app
            // (FSK page, „Wallet auf diesem Gerät öffnen"); swallowed before.
            if (url.scheme == "https" || url.scheme == "http" || url.scheme == "mailto" || url.scheme == "tel" ||
                url.scheme == "openid4vp") {
                openOutside(url)
            }
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            super.onPageStarted(view, url, favicon)
            hub.pageStarted()
            nativeCommands.pageStarted()
            // 5364: a new page holds no File of an earlier capture any more.
            sweepCaptures()
            // 5059: a new page holds no share token — the old page's share ends.
            screen.stopAll()
        }

        /**
         * 3536d: the system may end the WebView's renderer on its own (memory).
         * Unhandled, Android then ends the whole app — the call service and every
         * buffered event with it, and the report shows only a fresh start. Here
         * it is logged and the activity starts a new page; what ran in the old
         * one (a call) is gone either way.
         */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            CallDiagStore.log(this@MainActivity, "webview:renderer-gone", "crash=${detail.didCrash()}")
            if (view !== shellWebView || isFinishing) return true
            // A dead renderer's view must leave the hierarchy and not be saved
            // (onSaveInstanceState skips a missing view; onCreate then loads fresh).
            (view.parent as? ViewGroup)?.removeView(view)
            shellWebView = null
            view.destroy()
            recreate()
            return true
        }
    }

    private inner class ShellChrome : WebChromeClient() {

        /**
         * Camera and microphone for calls: only for the page's own origin, only
         * what the person grants at run time. Without MODIFY_AUDIO_SETTINGS (in
         * the plugin manifest) Android would hand out a silent microphone.
         */
        override fun onPermissionRequest(request: PermissionRequest) {
            val origin = request.origin
            if (!isOwnPage(origin.scheme, origin.host, origin.port)) {
                request.deny()
                return
            }
            val wanted = request.resources.filter {
                it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE
            }
            if (wanted.isEmpty()) {
                request.deny()
                return
            }
            val androidPermissions = wanted.map { androidPermissionFor(it) }.toTypedArray()
            askPermissions(androidPermissions) {
                val granted = wanted.filter { checkSelfPermission(androidPermissionFor(it)) == PackageManager.PERMISSION_GRANTED }
                if (granted.isEmpty()) request.deny() else request.grant(granted.toTypedArray())
            }
        }

        /**
         * A chooser that takes only pictures and videos opens the system photo
         * picker (MediaStore.ACTION_PICK_IMAGES, built in from Android 13 — the
         * shell's minimum); everything else keeps the document picker that
         * createIntent() builds (ACTION_GET_CONTENT). Cover sheet 3338: on a
         * child phone under Family Link, the document picker is a foreign app
         * that falls under the expired screen-time limit ("Die Zeit ist um")
         * while Aregoland itself is always allowed. The test build names the
         * package the picker resolves to, so the phone shows which app it is.
         */
        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: WebChromeClient.FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = filePathCallback
            // 5364: `capture` on an image-only or video-only input opens the camera.
            MediaPickerChoice.of(fileChooserParams.acceptTypes)
                .captureFor(fileChooserParams.isCaptureEnabled)
                ?.let { kind ->
                    startCapture(kind)
                    return true
                }
            val multiple = fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
            val pick = mediaPickerIntent(fileChooserParams.acceptTypes, multiple)
                ?: fileChooserParams.createIntent().also {
                    if (multiple) it.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
            if (BuildConfig.DEBUG) showPickerTarget(pick)
            return try {
                startActivityForResult(pick, FILE_CHOOSER_REQUEST)
                true
            } catch (e: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }
    }

    // ── Camera for capture inputs (5364) ─────────────────────────────────────

    /**
     * An input with `capture` (accept only images or only videos) opens the
     * camera, as iOS and the phone browsers do: CAMERA is asked first (the
     * app declares it, so the camera intent needs it granted); refused, the
     * page gets nothing back and its sheet stays as it was. The camera app
     * writes into one cache file under [CAPTURE_DIR], reached only through
     * the FileProvider Uri granted to it. Nothing leaves the device here —
     * the page decides what it does with the File, through its own paths.
     */
    private fun startCapture(kind: CaptureKind) {
        askPermissions(arrayOf(android.Manifest.permission.CAMERA)) {
            if (checkSelfPermission(android.Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                handBackCapture(null)
                return@askPermissions
            }
            val file = try {
                File.createTempFile("capture-", kind.fileSuffix, File(cacheDir, CAPTURE_DIR).apply { mkdirs() })
            } catch (e: java.io.IOException) {
                handBackCapture(null)
                return@askPermissions
            }
            val uri = FileProvider.getUriForFile(this, captureAuthority(), file)
            val action = if (kind == CaptureKind.PHOTO) MediaStore.ACTION_IMAGE_CAPTURE else MediaStore.ACTION_VIDEO_CAPTURE
            val intent = Intent(action)
                .putExtra(MediaStore.EXTRA_OUTPUT, uri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            // The grant travels with the clip, also to a camera app that reads only that.
            intent.clipData = ClipData.newRawUri("", uri)
            if (BuildConfig.DEBUG) showPickerTarget(intent)
            captureFile = file
            try {
                startActivityForResult(intent, CAPTURE_REQUEST)
            } catch (e: ActivityNotFoundException) {
                captureFile = null
                file.delete()
                handBackCapture(null)
            }
        }
    }

    /**
     * The camera came back: the written cache file goes to the page. A video
     * camera that ignored EXTRA_OUTPUT answers with its own Uri instead; that
     * one is handed on and the empty cache file goes. Cancelled: nothing.
     */
    private fun captureDone(resultCode: Int, data: Intent?) {
        val file = captureFile
        captureFile = null
        if (file == null) {
            handBackCapture(null)
            return
        }
        if (resultCode == RESULT_OK && file.length() > 0) {
            handBackCapture(FileProvider.getUriForFile(this, captureAuthority(), file))
            return
        }
        file.delete()
        val own = data?.data
        handBackCapture(if (resultCode == RESULT_OK && own != null) own else null)
    }

    private fun handBackCapture(uri: Uri?) {
        val callback = fileCallback ?: return
        fileCallback = null
        callback.onReceiveValue(uri?.let { arrayOf(it) })
    }

    /**
     * The page reads a picked File lazily (when it reads its bytes), so the
     * cache file cannot go at hand-back; it goes once that page is gone — at
     * the next page start, which also covers a new activity. The file the
     * camera is writing into right now stays.
     */
    private fun sweepCaptures() {
        val keep = captureFile
        File(cacheDir, CAPTURE_DIR).listFiles()?.forEach { if (it != keep) it.delete() }
    }

    private fun captureAuthority(): String = "$packageName.capture"

    /** The photo picker for an accept list of only image and video types, else null. */
    private fun mediaPickerIntent(acceptTypes: Array<String>, multiple: Boolean): Intent? {
        val choice = MediaPickerChoice.of(acceptTypes)
        if (choice == MediaPickerChoice.DOCUMENTS) return null
        val intent = Intent(MediaStore.ACTION_PICK_IMAGES)
        choice.mimeType?.let { intent.type = it }
        if (multiple) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
        return intent
    }

    /** Test build only: which app the picker intent starts (cover sheet 3338, step 1). */
    private fun showPickerTarget(intent: Intent) {
        val target = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo
        val line = "picker ${intent.action} -> ${target?.packageName ?: "none"}/${target?.name ?: ""}"
        Log.i("AregolandShell", line)
        Toast.makeText(this, line, Toast.LENGTH_LONG).show()
    }

    private fun androidPermissionFor(resource: String): String =
        if (resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE) android.Manifest.permission.CAMERA
        else android.Manifest.permission.RECORD_AUDIO

    private fun openOutside(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            // No app for the link — the page stays where it is.
        }
    }

    companion object {
        /** 3536d: has an activity already started in this process? */
        @Volatile
        private var processStarted = false
        private const val FILE_CHOOSER_REQUEST = 1
        private const val STOP_SHARE_REQUEST = 2
        /** 5364: the camera of a capture input. */
        private const val CAPTURE_REQUEST = 3
        /** 5364: under cacheDir; also in res/xml/shell_capture_paths.xml. */
        private const val CAPTURE_DIR = "capture"
        private const val ACTION_STOP_SCREEN_SHARE = "eu.aregoland.shell.STOP_SCREEN_SHARE"
        private const val FIRST_PERMISSION_REQUEST = 100
        private const val DEVICE_BACK_JS =
            "(function(){try{return window.__aregolandDeviceBack ? window.__aregolandDeviceBack() === true : false;}catch(e){return false;}})()"
    }
}
