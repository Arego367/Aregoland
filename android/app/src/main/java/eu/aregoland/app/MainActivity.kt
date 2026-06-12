package eu.aregoland.app

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.method.LinkMovementMethod
import android.text.util.Linkify
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import androidx.webkit.WebViewAssetLoader
import eu.aregoland.app.ota.BundlePathHandler
import eu.aregoland.app.ota.OtaManager
import eu.aregoland.app.weather.WeatherWidgetProvider
import org.json.JSONObject
import java.net.URL

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var ota: OtaManager
    private var initialUrl: String? = null
    private var pageReady = false
    private val pendingScripts = ArrayDeque<String>()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* keine UI-Reaktion noetig — Permission ist optional */ }

    // File-Picker fuer <input type="file"> im WebView (Support-Chat Screenshot-Upload etc.).
    // FileChooserParams.parseResult uebersetzt das Activity-Result in das vom WebView
    // erwartete Array<Uri>-Format; bei Abbruch liefert es null.
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        if (cb != null) {
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            cb.onReceiveValue(uris)
        }
    }

    // 1228b: Foto-Backup-Observer braucht READ_MEDIA_IMAGES + READ_MEDIA_VIDEO
    // (Android 13+) bzw. READ_EXTERNAL_STORAGE (<= 12). Eigener Launcher mit
    // RequestMultiplePermissions, weil PhotoBackupObserver beide Familien
    // beobachtet. Ausgang als Event ans WebView, damit der JS-Toggle den Status
    // sehen kann.
    private val photoBackupPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        val granted = result.values.all { it }
        val payload = JSONObject().put("granted", granted)
        dispatchEvent("aregolandnative:photo-backup-permission-result", payload)
    }

    // Medien-Berechtigung fuer getUserMedia im WebView. Zwei Pfade teilen sich
    // diesen Mechanismus: QR-Scan (nur Video, CAMERA) und WebRTC-Anrufe
    // (Audio-Anruf nur Audio, Video-Anruf Audio + Video in einer Anfrage). Der
    // WebView fragt ueber onPermissionRequest an; selbst nach dem Grant an die
    // Web-Origin braucht der App-Prozess die Laufzeit-Permissions (CAMERA und/
    // oder RECORD_AUDIO). Wir fordern die fehlenden beim ersten Einsatz an und
    // loesen die haengende WebView-Anfrage im Callback auf.
    private var pendingMediaPermissionRequest: PermissionRequest? = null

    private val captureMediaPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val req = pendingMediaPermissionRequest
        pendingMediaPermissionRequest = null
        if (req != null) grantAllowedMediaResources(req)
    }

    private val fcmReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                AregolandFirebaseMessagingService.ACTION_NEW_TOKEN -> {
                    val token = intent.getStringExtra(AregolandFirebaseMessagingService.EXTRA_TOKEN) ?: return
                    dispatchEvent("aregolandnative:fcm-token-changed", JSONObject().put("token", token))
                }
                AregolandFirebaseMessagingService.ACTION_WAKEUP -> {
                    val raw = intent.getStringExtra(AregolandFirebaseMessagingService.EXTRA_PAYLOAD)
                    val payload = parseJson(raw)
                    dispatchEvent("aregolandnative:push-wakeup", payload)
                }
                CallActionReceiver.ACTION_CALL_REJECTED -> {
                    // 84b: "Ablehnen" aus der Anruf-Benachrichtigung → Auflegen-
                    // Signal an die WebView. Das Frontend sendet den P2P-Hangup.
                    val room = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_ROOM) ?: ""
                    val callType = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_TYPE) ?: "audio"
                    dispatchEvent(
                        "aregolandnative:call-rejected",
                        JSONObject().put("room", room).put("callType", callType),
                    )
                }
                PhotoBackupObserver.ACTION_REQUEST_MEDIA_PERMISSIONS -> {
                    launchPhotoBackupPermissionRequest()
                }
            }
        }
    }

    // 1228b: PhotoBackupObserver-Instanz fuer die Lebensdauer der Activity. Wird
    // im onCreate gebaut, in onDestroy nicht aktiv abgemeldet — der
    // ContentObserver klemmt sich an den Application-Context, somit auch wenn
    // die Activity neu erstellt wird; Disable-Pfad ist explizit per JS-Toggle.
    private lateinit var photoBackupObserver: PhotoBackupObserver

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 1261d: Root-/Jailbreak-Detection vor allem anderen. Bei Befund
        // zeigen wir einen Hard-Block-Screen statt der WebView — der
        // Banking-Standard-Schutz wäre auf einem manipulierten System
        // nutzlos, weil der Angreifer Native-Code modifizieren kann.
        // Web-/Browser-Pfad (app.aregoland.eu im Browser) bleibt davon
        // unberührt — wer rootet, hat die Wahl.
        if (RootDetector.isDeviceRooted()) {
            showRootedDeviceBlock()
            Log.w(TAG, "Hard-Block: gerootetes Gerät erkannt")
            return
        }

        ota = OtaManager(this, BuildConfig.WEBVIEW_URL)
        val launchSource = ota.prepareLaunchSource()

        val client = when (launchSource) {
            is OtaManager.LaunchSource.LocalBundle -> {
                val origin = URL(launchSource.originUrl)
                val assetLoader = WebViewAssetLoader.Builder()
                    .setDomain(origin.host)
                    .setHttpAllowed(false)
                    .addPathHandler("/", BundlePathHandler { launchSource.rootDir })
                    .build()
                initialUrl = launchSource.originUrl
                BundleWebViewClient(assetLoader, ::onFirstPageHealthy, ::onFirstPageReady)
            }
            is OtaManager.LaunchSource.RemoteOnly -> {
                initialUrl = launchSource.url
                BundleWebViewClient(null, ::onFirstPageHealthy, ::onFirstPageReady)
            }
        }

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(NativeBridge(applicationContext), NativeBridge.NAME)
            // 1228b: Foto-Backup-Bruecke — separate JS-Interface-Klasse, damit
            // die Verantwortlichkeiten klar bleiben (AregoNative = Shell/Push/
            // Keystore; AregoPhotoBackup = MediaStore-Observer + Bytes-Lesen).
            photoBackupObserver = PhotoBackupObserver(applicationContext) { name, detail ->
                dispatchEvent(name, detail)
            }
            addJavascriptInterface(photoBackupObserver, NAME_PHOTO_BACKUP)
            webViewClient = client
            webChromeClient = AregolandWebChromeClient()
        }
        // Edge-to-edge ab targetSdk 35: ohne Insets-Durchreichung wuerde die
        // WebView unter Status-Bar/Notch und ueber die Navigations-Gesten zeichnen.
        // Container faengt systemBars + displayCutout als Padding ab und fuellt
        // den Restbereich im Aregoland-Blau (passt zur theme-color in index.html).
        // 1330: Type.ime() im Mask, damit der Container beim Erscheinen der
        // Soft-Tastatur entsprechend Bottom-Padding bekommt. Ohne diesen Inset
        // wird windowSoftInputMode="adjustResize" bei Edge-to-edge ignoriert
        // und die Tastatur ueberdeckt die untere Eingabezeile; der reine
        // Viewport-Meta-Tag (1279) reichte hier nicht, weil die WebView in
        // voller Hoehe stehen blieb. getInsets(systemBars|ime) liefert die
        // Union, d.h. ohne Tastatur greift weiterhin systemBars.bottom, mit
        // Tastatur greift der hoehere ime.bottom-Wert.
        val rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(ContextCompat.getColor(this@MainActivity, R.color.aregoland_blue))
            addView(webView)
        }
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, insets ->
            val typeMask = WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime()
            val bars = insets.getInsets(typeMask)
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(rootContainer)

        AregolandFirebaseMessagingService.ensureChannel(applicationContext)
        maybeRequestNotificationPermission()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        if (savedInstanceState == null) {
            initialUrl?.let { webView.loadUrl(it) }
        }

        consumeNotificationPayload(intent)
        consumeWidgetIntent(intent)
        consumeCallIntent(intent)

        // Hintergrund-Update gegen den konfigurierten Endpoint.
        ota.triggerBackgroundUpdate()
    }

    override fun onStart() {
        super.onStart()
        // 440: App ist sichtbar — der FCM-Dienst unterdrückt jetzt die native
        // Anruf-Notification und überlässt dem In-App-Banner den Vortritt.
        isAppVisible.set(true)
        val filter = IntentFilter().apply {
            addAction(AregolandFirebaseMessagingService.ACTION_NEW_TOKEN)
            addAction(AregolandFirebaseMessagingService.ACTION_WAKEUP)
            addAction(CallActionReceiver.ACTION_CALL_REJECTED)
            addAction(PhotoBackupObserver.ACTION_REQUEST_MEDIA_PERMISSIONS)
        }
        LocalBroadcastManager.getInstance(this).registerReceiver(fcmReceiver, filter)
    }

    override fun onStop() {
        // 440: App nicht mehr sichtbar (Hintergrund/gesperrt) — ab jetzt zeigt der
        // FCM-Dienst wieder die native Anruf-Notification.
        isAppVisible.set(false)
        LocalBroadcastManager.getInstance(this).unregisterReceiver(fcmReceiver)
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        consumeNotificationPayload(intent)
        consumeWidgetIntent(intent)
        consumeCallIntent(intent)
    }

    private fun onFirstPageHealthy() {
        ota.markActiveBundleHealthy()
    }

    private fun onFirstPageReady() {
        pageReady = true
        flushPendingScripts()
        maybeRequestBatteryExemption()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onRestoreInstanceState(savedInstanceState: Bundle) {
        super.onRestoreInstanceState(savedInstanceState)
        webView.restoreState(savedInstanceState)
    }

    private fun consumeNotificationPayload(intent: Intent?) {
        val raw = intent?.getStringExtra(AregolandFirebaseMessagingService.EXTRA_NOTIFICATION_PAYLOAD)
            ?: return
        val payload = parseJson(raw)
        dispatchEvent("aregolandnative:notification-clicked", payload)
    }

    /**
     * Wetter-Widget (Aufgabe 1311): Tap aufs Widget startet uns mit
     * Extra `aregoland_action=open-weather`. Wir leiten das als
     * CustomEvent in die WebView, dort schaltet App.tsx auf den Wetter-Screen.
     * Intent-Extra wird konsumiert (auf null gesetzt), damit ein erneutes
     * onResume nicht wieder navigiert.
     */
    private fun consumeWidgetIntent(intent: Intent?) {
        val action = intent?.getStringExtra(WeatherWidgetProvider.EXTRA_OPEN_WEATHER)
        if (action != WeatherWidgetProvider.OPEN_WEATHER_VALUE) return
        intent.removeExtra(WeatherWidgetProvider.EXTRA_OPEN_WEATHER)
        dispatchEvent("aregolandnative:open-weather", JSONObject())
    }

    /**
     * Eingehender Anruf (Aufgabe 84b). Zwei Start-Intents kommen aus
     * IncomingCallNotifier:
     *  - ACTION_CALL_INCOMING: Full-Screen-Intent bei gesperrtem/dunklem
     *    Bildschirm. Bringt die App ueber den Sperrbildschirm und meldet den
     *    eingehenden Anruf neutral — der Nutzer entscheidet im In-App-Banner
     *    oder ueber die Benachrichtigungs-Knoepfe.
     *  - ACTION_CALL_ACCEPT: "Annehmen"-Knopf. Bricht die Benachrichtigung ab
     *    und meldet die Annahme an die WebView; der WebRTC-Aufbau laeuft dort
     *    weiter. Bei gesperrtem Geraet zusaetzlich Entsperren anstossen.
     * Intent-Action wird konsumiert, damit ein erneutes onResume nicht wieder
     * annimmt.
     */
    private fun consumeCallIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action
        if (action != IncomingCallNotifier.ACTION_CALL_INCOMING &&
            action != IncomingCallNotifier.ACTION_CALL_ACCEPT
        ) return
        val room = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_ROOM) ?: ""
        val callType = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_TYPE) ?: "audio"
        intent.action = null

        showOverLockscreen(dismissKeyguard = action == IncomingCallNotifier.ACTION_CALL_ACCEPT)

        if (action == IncomingCallNotifier.ACTION_CALL_ACCEPT) {
            IncomingCallNotifier.cancel(applicationContext)
            dispatchEvent(
                "aregolandnative:call-accepted",
                JSONObject().put("room", room).put("callType", callType),
            )
        } else {
            dispatchEvent(
                "aregolandnative:call-incoming",
                JSONObject().put("room", room).put("callType", callType),
            )
        }
    }

    /**
     * Zeigt die Activity ueber dem Sperrbildschirm und weckt den Bildschirm
     * (Anruf-Standard). Beim Annehmen zusaetzlich den Entsperr-Dialog
     * anstossen, damit der Nutzer direkt in die App kommt.
     */
    private fun showOverLockscreen(dismissKeyguard: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            if (dismissKeyguard) {
                val km = getSystemService(Context.KEYGUARD_SERVICE) as? android.app.KeyguardManager
                km?.requestDismissKeyguard(this, null)
            }
        }
    }

    // 435a: Einmal pro Prozess gemerkt, damit der Dialog nicht bei jedem
    // onPageFinished erneut auftaucht.
    private var batteryExemptionPrompted = false

    /**
     * Bittet einmalig darum, Aregoland von der Akku-Optimierung auszunehmen
     * (Aufgabe 435a). Ohne diese Ausnahme hält Android im Doze-/Standby-Zustand
     * (Bildschirm gesperrt/aus) selbst hochpriorisierte FCM-Anruf-Pushes zurück
     * — der eingehende Anruf klingelt dann erst beim Entsperren statt sofort.
     *
     * Wir zeigen zuerst eine kurze, alltagsdeutsche Erklärung und öffnen erst nach
     * Zustimmung den System-Dialog (ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).
     * Gefragt wird nur, solange die Ausnahme noch nicht gilt UND der Nutzer nicht
     * schon einmal „Später" gewählt hat (Flag in SharedPreferences) — kein Nerven.
     */
    private fun maybeRequestBatteryExemption() {
        if (batteryExemptionPrompted) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_BATTERY_OPT_DISMISSED, false)) return
        batteryExemptionPrompted = true

        AlertDialog.Builder(this)
            .setTitle(R.string.battery_opt_title)
            .setMessage(R.string.battery_opt_message)
            .setCancelable(true)
            .setPositiveButton(R.string.battery_opt_confirm) { _, _ ->
                try {
                    val intent = Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:$packageName"),
                    )
                    startActivity(intent)
                } catch (t: Throwable) {
                    Log.w(TAG, "battery optimization request failed", t)
                    // Fallback: allgemeine Einstellungsliste, falls der direkte
                    // Dialog auf diesem Gerät nicht verfügbar ist.
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (t2: Throwable) {
                        Log.w(TAG, "battery optimization settings unavailable", t2)
                    }
                }
            }
            .setNegativeButton(R.string.battery_opt_later) { _, _ ->
                // Einmal „Später" → nicht erneut fragen (über den System-Schalter
                // in den Geräte-Einstellungen bleibt die Ausnahme jederzeit setzbar).
                prefs.edit().putBoolean(KEY_BATTERY_OPT_DISMISSED, true).apply()
            }
            .show()
    }

    private fun maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                notifPermissionLauncher.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            } catch (t: Throwable) {
                Log.w(TAG, "requestPermission failed", t)
            }
        }
    }

    // 1228b: Vom PhotoBackupObserver via LocalBroadcast getriggert — die
    // Berechtigungen muessen ueber den Activity-Result-Launcher angefordert
    // werden (Android verbietet checkSelfPermission-Bypass in JS-Interface).
    private fun launchPhotoBackupPermissionRequest() {
        val perms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(
                android.Manifest.permission.READ_MEDIA_IMAGES,
                android.Manifest.permission.READ_MEDIA_VIDEO,
            )
        } else {
            arrayOf(android.Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        try {
            photoBackupPermissionLauncher.launch(perms)
        } catch (t: Throwable) {
            Log.w(TAG, "photo-backup permission request failed", t)
            dispatchEvent(
                "aregolandnative:photo-backup-permission-result",
                JSONObject().put("granted", false).put("error", t.javaClass.simpleName)
            )
        }
    }

    private fun dispatchEvent(name: String, detail: JSONObject) {
        val script = "window.dispatchEvent(new CustomEvent(${jsString(name)}, {detail: ${detail}}));"
        if (pageReady) {
            webView.post { webView.evaluateJavascript(script, null) }
        } else {
            pendingScripts.addLast(script)
        }
    }

    private fun flushPendingScripts() {
        while (pendingScripts.isNotEmpty()) {
            val s = pendingScripts.removeFirst()
            webView.evaluateJavascript(s, null)
        }
    }

    private fun parseJson(raw: String?): JSONObject = try {
        if (raw.isNullOrEmpty()) JSONObject() else JSONObject(raw)
    } catch (_: Throwable) { JSONObject() }

    private fun jsString(s: String): String =
        '"' + s.replace("\\", "\\\\").replace("\"", "\\\"") + '"'

    /**
     * Nur die eigene WebView-Origin (app.aregoland.eu, in BuildConfig.WEBVIEW_URL
     * fest verdrahtet) darf Kamera/Mikrofon anfordern — fremder Inhalt, der evtl.
     * ueber einen Link in die WebView geraet, bekommt kein getUserMedia.
     */
    private fun isTrustedOrigin(origin: Uri?): Boolean {
        val expectedHost = try { URL(BuildConfig.WEBVIEW_URL).host } catch (_: Throwable) { return false }
        return origin?.host == expectedHost
    }

    private fun hasRuntimePermission(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED

    /**
     * Gibt dem WebView genau die angefragten Capture-Ressourcen frei, fuer die
     * die zugehoerige Laufzeit-Permission inzwischen vorliegt — Video braucht
     * CAMERA, Audio braucht RECORD_AUDIO. Ist keine erlaubt, wird die Anfrage
     * abgewiesen. Eine Teil-Freigabe ist gewollt: lehnt der Nutzer z.B. die
     * Kamera ab, gewaehrt der Audio-Anruf trotzdem das Mikrofon, und der
     * Video-Anruf faellt JS-seitig auf Audio-only zurueck (media-stream-manager).
     */
    private fun grantAllowedMediaResources(request: PermissionRequest) {
        val granted = mutableListOf<String>()
        val res = request.resources
        if (res.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
            hasRuntimePermission(android.Manifest.permission.CAMERA)
        ) {
            granted.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
        }
        if (res.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
            hasRuntimePermission(android.Manifest.permission.RECORD_AUDIO)
        ) {
            granted.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
        }
        if (granted.isEmpty()) request.deny()
        else request.grant(granted.toTypedArray())
    }

    /**
     * Hard-Block-Screen bei gerootetem Gerät (Aufgabe 1261d). Reine
     * View-Hierarchie, kein XML-Layout — wir wollen keinen Resource-
     * Lookup riskieren falls das System komisch reagiert. Klare
     * alltagsdeutsche Sprache, Hinweis auf den Browser-Pfad.
     */
    private fun showRootedDeviceBlock() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(ContextCompat.getColor(this@MainActivity, R.color.aregoland_blue))
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }
        val title = TextView(this).apply {
            text = "Dieses Gerät ist gerootet"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(16))
        }
        val body = TextView(this).apply {
            text = """
                Aregoland startet auf gerooteten Geräten nicht. Auf so einem System können andere Apps die
                Aregoland-App heimlich manipulieren — die Schutzmaßnahmen, die Aregoland selbst einbaut, wären dort
                wirkungslos.

                Wenn du Aregoland trotzdem nutzen willst: öffne app.aregoland.eu in einem Browser. Die Browser-
                Variante kommt mit einer anderen Sicherheits-Stufe und blockt nicht auf Root.

                Wenn dein Gerät ohne dein Wissen gerootet wurde, ist das ein ernster Hinweis. Setz das Gerät am
                besten neu auf.
            """.trimIndent()
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.START
            autoLinkMask = Linkify.WEB_URLS
            movementMethod = LinkMovementMethod.getInstance()
        }
        root.addView(title)
        root.addView(body)
        setContentView(root)
    }

    private fun dp(value: Int): Int {
        val density = resources.displayMetrics.density
        return (value * density).toInt()
    }

    companion object {
        private const val TAG = "MainActivity"
        /**
         * Ist die App gerade sichtbar im Vordergrund (440)? Der FCM-Dienst fragt
         * das beim eingehenden Anruf ab: ist die App offen, zeigt sie ihr eigenes
         * In-App-Klingel-Banner (über das WebRTC-Offer im verschlüsselten Kanal) —
         * dann KEINE zusätzliche native Anruf-Benachrichtigung (sonst doppelt:
         * System-Notification + In-App-Banner). Nur bei nicht sichtbarer App
         * (Hintergrund/gesperrt) zeigt der Dienst die native Anruf-Notification.
         */
        val isAppVisible = java.util.concurrent.atomic.AtomicBoolean(false)
        /** Name des JS-Interfaces des Foto-Backup-Observers (Aufgabe 1228b). */
        const val NAME_PHOTO_BACKUP = "AregoPhotoBackup"
        /** SharedPreferences für native Hüllen-Flags (435a). */
        private const val PREFS_NAME = "aregoland_shell"
        /** Nutzer hat die Akku-Optimierungs-Ausnahme einmal weggetippt (435a). */
        private const val KEY_BATTERY_OPT_DISMISSED = "battery_opt_dismissed"
    }

    /**
     * Hook fuer <input type="file"> aus der WebView. Ohne diesen Override macht
     * der nackte Android-WebView beim Tap auf einen File-Input gar nichts —
     * Browser haben den File-Picker eingebaut, eine WebView-App muss ihn
     * selbst aus FileChooserParams.createIntent() starten.
     */
    private inner class AregolandWebChromeClient : WebChromeClient() {
        /**
         * Kamera-/Mikrofon-Freigabe fuer getUserMedia. Der nackte WebView lehnt
         * jede Permission-Anfrage stumm ab, solange dieser Override fehlt —
         * deshalb lief sowohl der QR-Scan (Aufgabe 37) als auch jeder WebRTC-
         * Anruf (Aufgabe 45) in der Huelle ins Leere. Wir geben ausschliesslich
         * Video- und Audio-Capture frei, und nur fuer die eigene Origin. Ein
         * Video-Anruf fragt Audio + Video gemeinsam an, ein Audio-Anruf nur
         * Audio, der QR-Scan nur Video. Fehlende Laufzeit-Permissions (CAMERA /
         * RECORD_AUDIO) werden zuerst beim Nutzer abgefragt; im Callback gibt
         * grantAllowedMediaResources die inzwischen erlaubten Ressourcen frei.
         */
        override fun onPermissionRequest(request: PermissionRequest) {
            if (!isTrustedOrigin(request.origin)) {
                request.deny()
                return
            }
            val res = request.resources
            val wantsVideo = res.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
            val wantsAudio = res.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
            if (!wantsVideo && !wantsAudio) {
                request.deny()
                return
            }
            val missing = mutableListOf<String>()
            if (wantsVideo && !hasRuntimePermission(android.Manifest.permission.CAMERA)) {
                missing.add(android.Manifest.permission.CAMERA)
            }
            if (wantsAudio && !hasRuntimePermission(android.Manifest.permission.RECORD_AUDIO)) {
                missing.add(android.Manifest.permission.RECORD_AUDIO)
            }
            if (missing.isEmpty()) {
                grantAllowedMediaResources(request)
                return
            }
            // Doppel-Tap-Schutz: eine noch offene Anfrage abweisen.
            pendingMediaPermissionRequest?.deny()
            pendingMediaPermissionRequest = request
            try {
                captureMediaPermissionLauncher.launch(missing.toTypedArray())
            } catch (t: Throwable) {
                Log.w(TAG, "media permission request failed", t)
                pendingMediaPermissionRequest = null
                request.deny()
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pendingMediaPermissionRequest === request) {
                pendingMediaPermissionRequest = null
            }
        }

        override fun onShowFileChooser(
            view: WebView?,
            filePathCallback: ValueCallback<Array<Uri>>?,
            fileChooserParams: FileChooserParams?
        ): Boolean {
            // Falls noch ein alter Callback offen ist (User taps mehrfach), verwerfen.
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = filePathCallback

            val intent = fileChooserParams?.createIntent()
            if (intent == null) {
                pendingFileCallback = null
                return false
            }

            // Hier KEIN Laufzeit-Permission-Dialog (READ_MEDIA_IMAGES o.ae.) starten:
            // Der System-Picker liefert content://-URIs mit eigener URI-Permission,
            // braucht die App-Permission also gar nicht. Ein parallel gestarteter
            // Permission-Dialog war zudem der Bug aus Aufgabe 40 — zwei zugleich
            // gestartete Activities-for-Result vertragen sich nicht, das Picker-
            // Ergebnis kam nie beim WebView an und der Screenshot "verschwand".
            return try {
                fileChooserLauncher.launch(intent)
                true
            } catch (t: Throwable) {
                Log.w(TAG, "fileChooser launch failed", t)
                pendingFileCallback = null
                filePathCallback?.onReceiveValue(null)
                false
            }
        }
    }

    /**
     * WebViewClient mit zwei Aufgaben:
     * - shouldInterceptRequest delegiert an den AssetLoader (lokales Bundle),
     *   liefert null bei nicht-gematchten Pfaden → reguläre Network-Requests.
     * - onPageFinished beim ersten erfolgreichen Render markiert das aktive
     *   Bundle als healthy und startet die FCM-Bridge in die WebView.
     */
    private class BundleWebViewClient(
        private val assetLoader: WebViewAssetLoader?,
        private val onHealthy: () -> Unit,
        private val onReady: () -> Unit
    ) : WebViewClient() {
        private var firstFinishConsumed = false

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            return assetLoader?.shouldInterceptRequest(request.url)
        }

        @Deprecated("Deprecated in Java")
        override fun shouldInterceptRequest(view: WebView, url: String): WebResourceResponse? {
            return assetLoader?.shouldInterceptRequest(Uri.parse(url))
        }

        override fun onPageFinished(view: WebView, url: String) {
            super.onPageFinished(view, url)
            onReady()
            if (!firstFinishConsumed) {
                firstFinishConsumed = true
                onHealthy()
            }
        }
    }
}
