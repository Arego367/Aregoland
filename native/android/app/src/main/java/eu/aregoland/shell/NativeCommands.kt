package eu.aregoland.shell

import android.Manifest
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.google.firebase.messaging.FirebaseMessaging
import eu.aregoland.plugin.nativebridge.AppVisibility
import eu.aregoland.plugin.nativebridge.SharedInbox
import eu.aregoland.plugin.nativebridge.DeviceGallery
import eu.aregoland.plugin.nativebridge.TappedTargetStore
import eu.aregoland.plugin.nativebridge.autofill.AutofillSettings
import eu.aregoland.plugin.nativebridge.passkey.PasskeySettings
import eu.aregoland.plugin.nativebridge.passkey.PasskeyVault
import eu.aregoland.plugin.nativebridge.AregolandFcmService
import eu.aregoland.plugin.nativebridge.AregolandGeocoder
import eu.aregoland.plugin.nativebridge.AregolandLocation
import eu.aregoland.plugin.nativebridge.CallAudioRouter
import eu.aregoland.plugin.nativebridge.FolderHands
import eu.aregoland.plugin.nativebridge.PhoneSaves
import eu.aregoland.plugin.nativebridge.CallContactsStore
import eu.aregoland.plugin.nativebridge.CallDiagStore
import eu.aregoland.plugin.nativebridge.CallForegroundService
import eu.aregoland.plugin.nativebridge.HardwareKeyStore
import eu.aregoland.plugin.nativebridge.MirrorSealKey
import eu.aregoland.plugin.nativebridge.IncomingCallNotifier
import eu.aregoland.plugin.nativebridge.MissedCallNotifier
import eu.aregoland.plugin.nativebridge.MutedChatsStore
import eu.aregoland.plugin.nativebridge.NotifPrefsStore
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import eu.aregoland.plugin.nativebridge.PendingWakeStore
import eu.aregoland.plugin.nativebridge.PhotoBackupObserver
import eu.aregoland.plugin.nativebridge.PushTokenStore
import eu.aregoland.plugin.nativebridge.QuietHoursStore
import eu.aregoland.plugin.nativebridge.R
import eu.aregoland.plugin.nativebridge.ReminderAlarms
import eu.aregoland.plugin.nativebridge.RemindersStore
import eu.aregoland.plugin.nativebridge.CallRingProbe
import eu.aregoland.plugin.nativebridge.RingtonePlayer
import eu.aregoland.plugin.nativebridge.RootDetector
import eu.aregoland.plugin.nativebridge.ScreenBrightness
import eu.aregoland.plugin.nativebridge.WakeupNotifier
import eu.aregoland.plugin.nativebridge.day.DayWidgetShared
import eu.aregoland.plugin.nativebridge.weather.WeatherWidgetProvider
import eu.aregoland.shell.core.CommandError
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The plugin commands (`plugin:aregolandnative|<name>`, contract 0.91) and
 * the plugin's duties around them, for the Kotlin shell (2711, stage 2).
 *
 * A PORT of desktop/tauri-plugin-aregolandnative/android/…/AregolandNativePlugin.kt:
 * the same reused classes are called with the same arguments, in the same
 * order, for the same reasons — those reasons stand at each place there and are
 * not repeated here; where this file departs, it says so. What changed is only
 * the frame: a [Call] instead of Tauri's `Invoke`, [ShellEvents.trigger] instead
 * of `trigger`, the activity's permission request instead of
 * `requestPermissionForAlias`. Answers are the ones the page gets from Tauri —
 * after the plugin's Rust layer (desktop/…/src/mobile.rs), which unwraps
 * `{value}` into a bare boolean and `{token}` into a bare string.
 *
 * Push (2711p) runs on the plugin's own FCM service and the existing Firebase
 * entry, the one Tauri uses (Aras, 2711l): the token, the wake-up with the
 * WebView thaw, and the call-cancelled broadcast reach the page as there.
 */
class NativeCommands(private val activity: MainActivity, private val events: ShellEvents) {

    private val ctx: Context get() = activity.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    // ── Call state (497s) — UI thread only, as in the plugin ────────────────
    private var lockCallOverlay: View? = null
    private var lockCallTimeout: Runnable? = null
    private var lockCallTitle: TextView? = null
    private var pendingCallerName: String? = null
    private var callOverLockscreen = false

    // ── The re-deliverable buffer (550aa, 2037a) ─────────────────────────────
    private val callEventLock = Any()
    private var callJsReady = false
    private var callEventSeq = 0L
    private data class PendingCallEvent(val event: String, val data: JSONObject, val at: Long)
    private val pendingCallEvents = ArrayList<PendingCallEvent>()
    private var pendingNotificationTarget: String? = null
    private var notificationTargetSeq = System.currentTimeMillis()
    private var pendingNotificationTargetAt = 0L
    private val notificationTargetTtlMs = 120_000L
    private val callEventTtlMs = 120_000L

    private val rooted: Boolean by lazy { RootDetector.isDeviceRooted() }

    /** 4239: the folder hands of folder sync (shared with the Tauri plugin). */
    private val folders by lazy { FolderHands(ctx) }
    private val saves by lazy { PhoneSaves(ctx) }

    private val photoBackupLazy = lazy {
        PhotoBackupObserver(ctx) { batch -> activity.runOnUiThread { events.trigger("photoBackupBatch", batch) } }
    }
    private val photoBackup: PhotoBackupObserver by photoBackupLazy

    private val location by lazy { AregolandLocation(activity) }

    /** 4317: the phone gallery and its worker (pages and previews off the UI thread), as in the plugin. */
    private val deviceGallery by lazy { DeviceGallery(ctx) }
    private val galleryWorker by lazy { Executors.newFixedThreadPool(3) }

    private val userPresentReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != Intent.ACTION_USER_PRESENT) return
            events.trigger("userUnlocked", JSONObject())
        }
    }
    private var userPresentRegistered = false

    // ── Push: the plugin's fcmReceiver (497p) ───────────────────────────────
    private val fcmReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                AregolandFcmService.ACTION_NEW_TOKEN -> {
                    val token = intent.getStringExtra(AregolandFcmService.EXTRA_TOKEN) ?: return
                    events.trigger("fcmTokenChanged", JSONObject().put("token", token))
                }
                AregolandFcmService.ACTION_WAKEUP -> {
                    val raw = intent.getStringExtra(AregolandFcmService.EXTRA_PAYLOAD) ?: "{}"
                    val t = runCatching { JSONObject(raw).optString("_t") }.getOrDefault("")
                    if (t == "wakeup") thawWebViewForWakeup()
                    events.trigger("pushWakeup", runCatching { JSONObject(raw) }.getOrElse { JSONObject() })
                }
                AregolandFcmService.ACTION_CALL_CANCELLED -> {
                    activity.runOnUiThread {
                        if (lockCallOverlay != null) {
                            dismissLockCallOverlay()
                            moveToBackground()
                        }
                    }
                }
            }
        }
    }
    private var fcmRegistered = false
    private var thawUntilElapsed = 0L
    /** 3378: the plugin's frozenByThaw — the thaw froze the WebView again. */
    private var frozenByThaw = false

    // ── Lifecycle (the plugin's load/onNewIntent, and its visibility tracking) ─

    /**
     * Rooted device → the hard block of the plugin's load(): open the web app in
     * the browser and end. Returns false then; the activity loads nothing.
     */
    fun admitDevice(): Boolean {
        if (!rooted) return true
        Log.w(TAG, "Root erkannt — native Hülle wird beendet, Browser-Fallback")
        try {
            android.widget.Toast.makeText(ctx, NotifTextsStore.text(ctx, R.string.rooted_browser_only), android.widget.Toast.LENGTH_LONG).show()
        } catch (_: Throwable) {}
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://app.aregoland.eu")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (t: Throwable) {
            Log.w(TAG, "Browser-Fallback fehlgeschlagen", t)
        }
        return false
    }

    /** Once, when the activity is created (the plugin's load()). */
    fun start(launchIntent: Intent?) {
        // 4317: what another app shared — the page reads the inbox when it changes.
        SharedInbox.onChanged = { activity.runOnUiThread { events.trigger("sharedFilesChanged", JSONObject()) } }
        if (!userPresentRegistered) {
            try {
                ContextCompat.registerReceiver(ctx, userPresentReceiver, IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_NOT_EXPORTED)
                userPresentRegistered = true
            } catch (t: Throwable) {
                Log.w(TAG, "registerReceiver(USER_PRESENT) failed", t)
            }
        }
        if (!fcmRegistered) {
            LocalBroadcastManager.getInstance(ctx).registerReceiver(
                fcmReceiver,
                IntentFilter().apply {
                    addAction(AregolandFcmService.ACTION_NEW_TOKEN)
                    addAction(AregolandFcmService.ACTION_WAKEUP)
                    addAction(AregolandFcmService.ACTION_CALL_CANCELLED)
                },
            )
            fcmRegistered = true
        }
        consumeCallIntent(launchIntent)
        consumeNotificationTargetIntent(launchIntent)
    }

    fun stop() {
        // 3378: pauseTimers outlives this WebView; the next activity's would start frozen.
        unfreezeWebView("destroyed")
        if (userPresentRegistered) {
            try { ctx.unregisterReceiver(userPresentReceiver) } catch (_: Throwable) {}
            userPresentRegistered = false
        }
        // Departs from the plugin, whose receiver lives with the process: here the
        // activity owns it, and a second activity registers its own.
        if (fcmRegistered) {
            LocalBroadcastManager.getInstance(ctx).unregisterReceiver(fcmReceiver)
            fcmRegistered = false
        }
    }

    /**
     * A new document in the WebView (the plugin did this in load()): it is not
     * ready until its own drain_pending_call_events says so; buffered events stay.
     */
    fun pageStarted() {
        synchronized(callEventLock) { callJsReady = false }
        // 7169: half-written files of the page before this one go.
        saves.dropAll()
        // 5406j: new native trail lines go to a listening page at once, as in the plugin.
        CallDiagStore.onWritten = { entries ->
            if (synchronized(callEventLock) { callJsReady }) {
                activity.runOnUiThread { events.trigger("callNativeDiag", JSONObject().put("entries", entries)) }
            }
        }
        CallDiagStore.log(ctx, "webview:load", null)
    }

    fun newIntent(intent: Intent) {
        consumeCallIntent(intent)
        consumeNotificationTargetIntent(intent)
    }

    fun resumed() {
        isAppVisible.set(true)
        unfreezeWebView("resumed")
        if (photoBackupLazy.isInitialized() && photoBackup.isRunning() && photoBackup.accessModeName() == "partial") {
            photoBackup.refreshAccess()
        }
    }

    fun paused() {
        isAppVisible.set(false)
    }

    // ── The closed list ──────────────────────────────────────────────────────

    fun dispatch(name: String, call: Call) {
        when (name) {
            "shell_info" -> call.resolve(shellInfo())
            "open_play_store" -> { openPlayStore(); call.resolve() }
            "get_fcm_token" -> call.resolve(fcmToken())
            // 3407: the install's wake key — the server seals the wake-up kind under it.
            "get_push_wake_key" -> call.resolve(PushTokenStore.wakeKey(ctx))
            "set_quiet_hours" -> { QuietHoursStore.save(ctx, call.str("windowsJson")); call.resolve() }
            // 3495cd: the muted chats — AregolandFcmService posts nothing for a wake-up naming only them.
            "set_muted_chats" -> { MutedChatsStore.save(ctx, call.str("mutedJson")); call.resolve() }
            // 4998: the call diagnostics switch — CallDiagStore records only while it is on.
            "set_call_diag" -> { CallDiagStore.setEnabled(ctx, call.bool("on")); call.resolve() }
            "set_notif_prefs" -> { NotifPrefsStore.save(ctx, call.str("prefsJson")); call.resolve() }
            "set_notif_texts" -> { NotifTextsStore.save(ctx, call.str("textsJson")); call.resolve() }
            "set_call_contacts" -> { CallContactsStore.save(ctx, call.str("contactsJson")); call.resolve() }
            "set_reminders" -> {
                RemindersStore.save(ctx, call.str("remindersJson"))
                ReminderAlarms.reschedule(ctx)
                call.resolve(JSONObject().put("local", true))
            }
            "call_readiness" -> call.resolve(
                JSONObject()
                    .put("fullScreenIntent", canUseFullScreenIntent())
                    .put("postNotifications", NotificationManagerCompat.from(ctx).areNotificationsEnabled()),
            )
            "open_full_screen_intent_settings" -> { openFullScreenIntentSettings(); call.resolve() }
            "battery_unrestricted" -> call.resolve(JSONObject().put("unrestricted", isBatteryUnrestricted()))
            "request_battery_unrestricted" -> { requestBatteryUnrestricted(); call.resolve() }
            "request_notification_permission" -> requestNotificationPermission(call)
            "notification_permission_state" -> call.resolve(JSONObject().put("state", notificationPermissionState()))
            "open_notification_settings" -> { openNotificationSettings(); call.resolve() }

            "has_hardware_key" -> call.resolve(HardwareKeyStore.has(call.str("alias")))
            "generate_hardware_key" -> {
                val result = try {
                    HardwareKeyStore.generate(call.str("alias"), call.str("attestationChallengeB64"))
                } catch (e: CommandError) {
                    throw e
                } catch (t: Throwable) {
                    Log.w(TAG, "generateHardwareKey failed", t)
                    throw CommandError(t.message ?: t.javaClass.simpleName)
                }
                call.resolve(
                    JSONObject()
                        .put("publicKeyJwk", result.publicKeyJwk)
                        .put("securityLevel", result.securityLevel)
                        .put("unlockedDeviceRequired", result.unlockedDeviceRequired)
                        .put("attestationChain", result.attestationChain?.let { JSONArray(it) } ?: JSONObject.NULL),
                )
            }
            "sign_with_hardware_key" -> {
                val sig = try {
                    HardwareKeyStore.sign(call.str("alias"), call.str("dataB64"))
                } catch (e: CommandError) {
                    throw e
                } catch (t: Throwable) {
                    Log.w(TAG, "signWithHardwareKey failed", t)
                    // 3712: a locked phone cannot sign (setUnlockedDeviceRequired) — one
                    // word, so the app keeps the job for the unlock (sign-unlock.ts).
                    val km = ctx.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                    throw CommandError(if (km?.isDeviceLocked == true) "device_locked" else t.message ?: t.javaClass.simpleName)
                }
                call.resolve(JSONObject().put("signatureBase64", sig))
            }
            "delete_hardware_key" -> call.resolve(HardwareKeyStore.delete(call.str("alias")))
            // 2949be: the native IndexedDB mirror, sealed with an AndroidKeyStore key.
            "mirror_seal" -> {
                val out = try {
                    MirrorSealKey.seal(call.str("dataB64"))
                } catch (e: CommandError) {
                    throw e
                } catch (t: Throwable) {
                    Log.w(TAG, "mirrorSeal failed", t)
                    throw CommandError(t.message ?: t.javaClass.simpleName)
                }
                call.resolve(JSONObject().put("dataB64", out))
            }
            // 597j: Android autofill — the copy it fills from, the settings card's status, the system choice.
            "set_autofill_items" -> {
                val error = AutofillSettings.save(ctx, call.str("itemsJson"))
                if (error != null) Log.w(TAG, "setAutofillItems: $error")
                call.resolve(JSONObject().put("stored", error == null).put("error", error ?: ""))
            }
            "autofill_status" -> {
                val st = AutofillSettings.status(ctx)
                call.resolve(
                    JSONObject().put("supported", st.supported).put("enabled", st.enabled)
                        .put("screenLock", st.screenLock).put("stored", st.stored),
                )
            }
            "open_autofill_settings" -> call.resolve(JSONObject().put("value", AutofillSettings.openSettings(activity)))
            // 597cw: Android passkey provider — the copy, the new ones for the vault, the status card, the system choice.
            "set_passkeys" -> {
                val error = PasskeySettings.save(ctx, call.str("itemsJson"), call.optBool("wipe") ?: false)
                if (error != null) Log.w(TAG, "setPasskeys: $error")
                call.resolve(JSONObject().put("stored", error == null).put("error", error ?: ""))
            }
            "take_new_passkeys" -> call.resolve(JSONObject().put("itemsJson", PasskeyVault.takeNew(ctx)))
            "passkey_status" -> {
                val st = PasskeySettings.status(ctx)
                call.resolve(
                    JSONObject().put("supported", st.supported).put("enabled", st.enabled)
                        .put("screenLock", st.screenLock).put("stored", st.stored),
                )
            }
            "open_passkey_settings" -> call.resolve(JSONObject().put("value", PasskeySettings.openSettings(activity)))
            "set_full_brightness" -> {
                val on = call.bool("on")
                activity.runOnUiThread {
                    ScreenBrightness.set(activity, on)
                    call.resolve(JSONObject().put("value", true))
                }
            }
            "mirror_open" -> {
                val out = try {
                    MirrorSealKey.open(call.str("dataB64"))
                } catch (e: CommandError) {
                    throw e
                } catch (t: Throwable) {
                    Log.w(TAG, "mirrorOpen failed", t)
                    throw CommandError(t.message ?: t.javaClass.simpleName)
                }
                call.resolve(JSONObject().put("dataB64", out))
            }

            "is_photo_backup_running" -> call.resolve(photoBackup.isRunning())
            "has_media_permissions" -> call.resolve(photoBackup.hasPermissions())
            "request_media_permissions" -> requestMediaPermissions(call)
            "enable_photo_backup" -> guarded("enablePhotoBackup") { photoBackup.enable(call.bool("includeExisting")); call.resolve() }
            "disable_photo_backup" -> guarded("disablePhotoBackup") { photoBackup.disable(); call.resolve() }
            "read_media_item_bytes" -> guarded("readMediaItemBytes") {
                call.resolve(JSONObject().put("base64", photoBackup.readBytesBase64(call.str("uri"))))
            }
            "read_media_item_range" -> guarded("readMediaItemRange") {
                val (base64, size) = photoBackup.readRangeBase64(call.str("uri"), call.long("offset"), call.long("length"))
                call.resolve(JSONObject().put("base64", base64).put("size", size))
            }
            // 4317: the phone gallery and the share inbox (the plugin's commands of the same names).
            "list_device_media" -> {
                val before = call.optStr("before")
                val limit = if (call.args.has("limit") && !call.args.isNull("limit")) call.int("limit") else 60
                galleryWorker.execute {
                    try {
                        val mode = photoBackup.accessModeName()
                        val page = if (mode == "none") JSONObject().put("items", JSONArray()).put("next", "")
                            else deviceGallery.list(before, limit)
                        call.resolve(page.put("mode", mode))
                    } catch (t: Throwable) {
                        Log.w(TAG, "listDeviceMedia failed", t)
                        call.reject(t.message ?: t.javaClass.simpleName)
                    }
                }
            }
            "device_media_thumbnail" -> {
                val uri = call.str("uri")
                val size = if (call.args.has("size") && !call.args.isNull("size")) call.int("size") else 256
                galleryWorker.execute {
                    try {
                        call.resolve(JSONObject().put("base64", deviceGallery.thumbnail(uri, size)))
                    } catch (t: Throwable) {
                        call.reject(t.message ?: t.javaClass.simpleName)
                    }
                }
            }
            "media_access_mode" -> call.resolve(photoBackup.accessModeName())
            "open_app_settings" -> {
                try {
                    activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (t: Throwable) {
                    Log.w(TAG, "openAppSettings failed", t)
                }
                call.resolve()
            }
            "list_shared_files" -> galleryWorker.execute {
                try {
                    call.resolve(JSONObject().put("items", SharedInbox.list(ctx)))
                } catch (t: Throwable) {
                    call.reject(t.message ?: t.javaClass.simpleName)
                }
            }
            "read_shared_file_range" -> {
                val id = call.str("id")
                val offset = call.long("offset")
                val length = call.long("length")
                galleryWorker.execute {
                    try {
                        val (base64, size) = SharedInbox.readRange(ctx, id, offset, length)
                        call.resolve(JSONObject().put("base64", base64).put("size", size))
                    } catch (t: Throwable) {
                        call.reject(t.message ?: t.javaClass.simpleName)
                    }
                }
            }
            "remove_shared_file" -> {
                val id = call.str("id")
                galleryWorker.execute {
                    try {
                        SharedInbox.remove(ctx, id)
                        call.resolve()
                    } catch (t: Throwable) {
                        call.reject(t.message ?: t.javaClass.simpleName)
                    }
                }
            }
            "get_location" -> getLocation(call)
            "reverse_geocode" -> reverseGeocode(call, call.optDouble("latitude"), call.optDouble("longitude"), call.optStr("language"))

            "set_weather_widget_location" -> guarded("setWeatherWidgetLocation") {
                WeatherWidgetProvider.saveLocation(ctx, call.str("locationJson")); call.resolve()
            }
            "refresh_weather_widget" -> guarded("refreshWeatherWidget") { WeatherWidgetProvider.requestUpdate(ctx); call.resolve() }
            "set_day_widget_data" -> guarded("setDayWidgetData") { DayWidgetShared.save(ctx, call.str("dataJson")); call.resolve() }
            "refresh_day_widget" -> guarded("refreshDayWidget") { DayWidgetShared.requestUpdateAll(ctx); call.resolve() }

            "start_ringtone" -> {
                try { RingtonePlayer.start(ctx) } catch (t: Throwable) { Log.w(TAG, "startRingtone failed", t) }
                call.resolve()
            }
            // 6216g: the one-ringtone probe of the test devices (CallRingProbe.kt).
            "call_ring_probe" -> call.resolve(CallRingProbe.run(ctx, call.optStr("step") ?: "state"))
            "stop_ringtone" -> {
                try { RingtonePlayer.stop() } catch (t: Throwable) { Log.w(TAG, "stopRingtone failed", t) }
                call.resolve()
            }
            "set_incoming_caller_name" -> { setIncomingCallerName(call.str("name")); call.resolve() }
            "enrich_wakeup" -> {
                val kind = call.str("kind")
                if (kind.isNotBlank() && !isAppVisible.get()) {
                    try {
                        WakeupNotifier.enrich(ctx, kind, call.optStr("title"), call.optStr("body"), call.optStr("target"))
                    } catch (t: Throwable) {
                        Log.w(TAG, "enrichWakeup failed", t)
                    }
                }
                call.resolve()
            }
            // 3495c: the coarse wake notice of this kind goes — the WebView saw
            // the content and there is nothing to tell (muted chat, quiet time,
            // switch off). No-op once it is enriched.
            "withdraw_wakeup" -> {
                try { WakeupNotifier.withdraw(ctx, call.optStr("kind")) } catch (t: Throwable) { Log.w(TAG, "withdrawWakeup failed", t) }
                call.resolve()
            }
            // 3495j: read on another own device — this chat's notice goes (no
            // target: nothing is unread, all message notices go).
            // 3495bs: a content-free line of the page (push probe) into logcat, tag AregoPage.
            "log_line" -> {
                call.optStr("line")?.takeIf { it.isNotBlank() }?.let { Log.i("AregoPage", it.take(300)) }
                call.resolve()
            }
            "clear_read_wakeup" -> {
                try { WakeupNotifier.clearRead(ctx, call.optStr("target")?.takeIf { it.isNotBlank() }) } catch (t: Throwable) { Log.w(TAG, "clearReadWakeup failed", t) }
                call.resolve()
            }
            "notify_call_screen_visible" -> { notifyCallScreenVisible(call.optBool("video") ?: false); call.resolve() }
            "notify_call_ended" -> {
                CallForegroundService.stop(ctx)
                CallDiagStore.log(ctx, "webview:call-ended", "lock=$callOverLockscreen")
                activity.runOnUiThread { relockAfterCall() }
                call.resolve()
            }
            "cancel_incoming_call_notification" -> {
                if (!callOverLockscreen && !isDeviceLocked()) IncomingCallNotifier.claimByVisibleClient(ctx, call.optStr("room"))
                call.resolve()
            }
            "notify_missed_call_caller" -> {
                val name = call.str("name")
                if (name.isNotBlank()) {
                    try { MissedCallNotifier.updateCaller(ctx, name) } catch (t: Throwable) { Log.w(TAG, "notifyMissedCallCaller failed", t) }
                }
                call.resolve()
            }
            "drain_pending_call_events" -> { drainPendingCallEvents(); call.resolve() }
            "ack_notification_target" -> {
                val tid = call.long("tid")
                synchronized(callEventLock) { if (tid == notificationTargetSeq) pendingNotificationTarget = null }
                call.resolve()
            }
            "leave_app" -> { activity.runOnUiThread { activity.leaveApp() }; call.resolve() }
            // 5059: screen share in calls — the system dialog, then the pictures one by one (ScreenCapture).
            "screen_capture_start" -> activity.screenCapture.start(call)
            "screen_capture_frame" -> activity.screenCapture.frame(call, call.str("token"), call.long("after"))
            "screen_capture_stop" -> { activity.screenCapture.stop(call.str("token")); call.resolve() }
            // 4193u: „Jetzt neu starten" — the same as the plugin: a fresh task, then this process ends.
            "restart_app" -> {
                val component = activity.packageManager.getLaunchIntentForPackage(activity.packageName)?.component
                    ?: throw CommandError("no launch activity")
                call.resolve()
                activity.runOnUiThread {
                    try {
                        activity.startActivity(Intent.makeRestartActivityTask(component))
                    } catch (t: Throwable) {
                        Log.w(TAG, "restartApp: start failed", t)
                        return@runOnUiThread
                    }
                    Runtime.getRuntime().exit(0)
                }
            }
            // 4470: the route the call view picked (earpiece, speaker, bluetooth, wired),
            // `speaker` the older form; every later route change reaches the page as
            // `callAudioRoutes`. The answer is the router's state, as in the Tauri glue.
            "set_call_audio_mode" -> {
                CallAudioRouter.onChange = { state -> activity.runOnUiThread { events.trigger("callAudioRoutes", state) } }
                val route = call.optStr("route") ?: if (call.optBool("speaker") == true) CallAudioRouter.SPEAKER else null
                call.resolve(CallAudioRouter.setMode(ctx, call.bool("active"), route))
            }

            "register_listener" -> { events.registerChannel(call.str("event"), call.str("handler")); call.resolve() }
            "remove_listener" -> { events.removeChannel(call.str("event"), call.long("channelId")); call.resolve() }

            // 4239: folder sync — the same FolderHands as the Tauri plugin; the answers
            // are the PC shell's (no Rust in between here, so unwrapped already).
            "folder_roots" -> guarded("folderRoots") { call.resolve(JSONArray(folders.roots())) }
            "folder_pick" -> activity.pickFolder { tree ->
                if (tree == null) {
                    call.resolve(null)
                } else {
                    try {
                        call.resolve(folders.adopt(tree))
                    } catch (t: Throwable) {
                        call.reject(t.message ?: t.javaClass.simpleName)
                    }
                }
            }
            "folder_forget" -> guarded("folderForget") { folders.forget(call.str("root")); call.resolve() }
            "folder_list" -> guarded("folderList") { call.resolve(folders.list(call.str("root"))) }
            "folder_stamp" -> guarded("folderStamp") { call.resolve(folders.stamp(call.str("root"))) }
            "folder_read_chunk" -> guarded("folderReadChunk") {
                call.resolve(folders.readChunk(call.str("root"), call.str("path"), call.long("offset"), call.long("len")))
            }
            "folder_write_chunk" -> guarded("folderWriteChunk") {
                folders.writeChunk(call.str("root"), call.str("path"), call.str("dataB64"), call.bool("append"))
                call.resolve()
            }
            "folder_write_done" -> guarded("folderWriteDone") { folders.writeDone(call.str("root"), call.str("path")); call.resolve() }
            "folder_remove" -> guarded("folderRemove") { folders.remove(call.str("root"), call.str("path")); call.resolve() }
            "folder_free_space" -> guarded("folderFreeSpace") { call.resolve(folders.freeSpace(call.str("root"))) }

            // 7169: files the page saves — the same PhoneSaves as the Tauri plugin.
            "save_begin" -> guarded("saveBegin") { call.resolve(saves.begin(call.str("name"), call.str("mime"))) }
            "save_chunk" -> guarded("saveChunk") { saves.chunk(call.str("id"), call.str("dataB64")); call.resolve() }
            "save_done" -> guarded("saveDone") { call.resolve(saves.done(call.str("id"))) }
            "save_drop" -> guarded("saveDrop") { saves.drop(call.str("id")); call.resolve() }
            "save_folder_open" -> guarded("saveFolderOpen") { ctx.startActivity(PhoneSaves.folderIntent()); call.resolve() }

            else -> throw CommandError("command plugin:aregolandnative|$name not found")
        }
    }

    /** The plugin's catch-and-reject around a reused call: the reason as the message. */
    private inline fun guarded(what: String, block: () -> Unit) {
        try {
            block()
        } catch (e: CommandError) {
            throw e
        } catch (t: Throwable) {
            Log.w(TAG, "$what failed", t)
            throw CommandError(t.message ?: t.javaClass.simpleName)
        }
    }

    // ── Shell and store ──────────────────────────────────────────────────────

    /** As the plugin's shellInfo. */
    private fun shellInfo(): JSONObject {
        var versionName = ""
        var versionCode = 0L
        try {
            val pi = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
            versionName = pi.versionName ?: ""
            versionCode = pi.longVersionCode
        } catch (t: Throwable) {
            Log.w(TAG, "getPackageInfo failed", t)
        }
        return JSONObject()
            .put("platform", "android")
            .put("applicationId", ctx.packageName)
            .put("versionName", versionName)
            .put("versionCode", versionCode)
            .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            .put("fcmAvailable", true)
            // 2952mh/3653d: this install's Keystore holds one world's keys only —
            // the test app is an install of its own — so a page on dev uses it too.
            .put("hardwareKeystore", true)
            .put("keystoreWorldScoped", true)
            .put("rootDetected", rooted)
            .put("certPinning", true)
            .put("playIntegrityAvailable", false)
            // 5059: this shell shares the screen in calls (ScreenCapture) — the page's door asks this.
            .put("screenCapture", true)
    }


    /**
     * The store entry. The test shell has none of its own; like the plugin it
     * strips a debug suffix only — so it opens the entry of its own id, which
     * does not exist until stage 4 publishes the switch-over under eu.aregoland.app.
     */
    private fun openPlayStore() {
        val packageId = activity.packageName.removeSuffix(".debug")
        try {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageId")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: ActivityNotFoundException) {
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$packageId")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        } catch (t: Throwable) {
            Log.w(TAG, "openPlayStore failed", t)
        }
    }

    private fun canUseFullScreenIntent(): Boolean = AregolandFcmService.canUseFullScreenIntent(ctx)

    /**
     * The plugin's getFcmToken: the last known token (or ""), and a refresh — a
     * rotated token is stored and goes out as `fcmTokenChanged` (fcmReceiver).
     * Answered as a bare string, as the plugin's Rust layer unwraps `{token}`.
     */
    private fun fcmToken(): String {
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful) {
                    val token = task.result
                    if (!token.isNullOrEmpty() && token != PushTokenStore.getToken(ctx)) {
                        PushTokenStore.setToken(ctx, token)
                        LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                            Intent(AregolandFcmService.ACTION_NEW_TOKEN).putExtra(AregolandFcmService.EXTRA_TOKEN, token),
                        )
                    }
                } else {
                    Log.w(TAG, "FirebaseMessaging.token failed", task.exception)
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "FirebaseMessaging.token threw", t)
        }
        return PushTokenStore.getToken(ctx) ?: ""
    }

    /** The plugin's thawWebViewForWakeup: a silent wake-up thaws the paused WebView for a window. */
    private fun thawWebViewForWakeup() {
        val wv = activity.shellWebView ?: return
        if (isAppVisible.get()) return
        thawUntilElapsed = SystemClock.elapsedRealtime() + WAKEUP_THAW_MS
        try {
            val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aregoland:wakeup-thaw").acquire(WAKEUP_THAW_MS)
        } catch (_: Throwable) {}
        try { wv.onResume() } catch (_: Throwable) {}
        try { wv.resumeTimers() } catch (_: Throwable) {}
        CallDiagStore.log(ctx, "push:thaw", "windowMs=$WAKEUP_THAW_MS")
        mainHandler.postDelayed(Runnable {
            if (SystemClock.elapsedRealtime() < thawUntilElapsed) return@Runnable
            if (isAppVisible.get() || CallForegroundService.isActive()) return@Runnable
            if (activity.isFinishing || activity.isDestroyed) return@Runnable
            try { wv.onPause() } catch (_: Throwable) {}
            try { wv.pauseTimers() } catch (_: Throwable) {}
            frozenByThaw = true
            CallDiagStore.log(ctx, "push:thaw-end", "wieder eingefroren")
        }, WAKEUP_THAW_MS)
    }

    /**
     * The plugin's unfreezeWebView (3378): the activity's onResume does not resume
     * the WebView by itself, and pauseTimers holds process-wide — after a wake-up
     * thaw the person opened a WebView that drew nothing, the black window.
     */
    private fun unfreezeWebView(reason: String) {
        thawUntilElapsed = 0L
        val wv = activity.shellWebView ?: return
        try { wv.onResume() } catch (_: Throwable) {}
        try { wv.resumeTimers() } catch (_: Throwable) {}
        if (frozenByThaw) {
            frozenByThaw = false
            CallDiagStore.log(ctx, "push:thaw-undo", reason)
        }
    }

    private fun openFullScreenIntentSettings() {
        val uri = Uri.parse("package:${activity.packageName}")
        try {
            val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT
            } else {
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS
            }
            activity.startActivity(Intent(action, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (t: Throwable) {
            try {
                activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (t2: Throwable) {
                Log.w(TAG, "openFullScreenIntentSettings failed", t2)
            }
        }
    }

    private fun isBatteryUnrestricted(): Boolean =
        try {
            val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.isIgnoringBatteryOptimizations(activity.packageName)
        } catch (t: Throwable) {
            Log.w(TAG, "batteryUnrestricted check failed", t)
            true
        }

    private fun requestBatteryUnrestricted() {
        val uri = Uri.parse("package:${activity.packageName}")
        try {
            activity.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (t: Throwable) {
            Log.w(TAG, "battery dialog unavailable, falling back to list", t)
            try {
                activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (t2: Throwable) {
                try {
                    activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (t3: Throwable) {
                    Log.w(TAG, "requestBatteryUnrestricted failed", t3)
                }
            }
        }
    }

    // ── Photo backup and location: the permission paths ─────────────────────

    /** As the plugin: full access → result at once; otherwise the dialog, then the result as event. */
    private fun requestMediaPermissions(call: Call) {
        if (photoBackup.hasFullPermissions()) {
            events.trigger("photoBackupPermissionResult", JSONObject().put("granted", true).put("mode", photoBackup.accessModeName()))
            call.resolve()
            return
        }
        activity.askPermissions(MEDIA_PERMISSIONS) {
            events.trigger(
                "photoBackupPermissionResult",
                JSONObject().put("granted", photoBackup.hasPermissions()).put("mode", photoBackup.accessModeName()),
            )
            photoBackup.refreshAccess()
            call.resolve()
        }
    }

    /**
     * 3412: POST_NOTIFICATIONS when a notification feature is used for the first
     * time (notif-permission-ask.ts) — never at start, so never before the
     * privacy consent. No dialog while it stands; Android itself stops showing
     * it after two refusals. Resolves granted yes/no.
     */
    private fun requestNotificationPermission(call: Call) {
        // 3547: from here on the person has been asked — a "no" reads as refused.
        ctx.getSharedPreferences(NOTIF_ASK_PREFS, Context.MODE_PRIVATE).edit().putBoolean("asked", true).apply()
        activity.askPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) {
            call.resolve(NotificationManagerCompat.from(ctx).areNotificationsEnabled())
        }
    }

    /**
     * 3547: `granted`, `default` (never asked — the dialog can still come) or
     * `denied` (refused, or switched off in the phone's settings — only the
     * settings page helps). Only looks, never asks.
     */
    private fun notificationPermissionState(): String = when {
        NotificationManagerCompat.from(ctx).areNotificationsEnabled() -> "granted"
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED -> "denied"
        ctx.getSharedPreferences(NOTIF_ASK_PREFS, Context.MODE_PRIVATE).getBoolean("asked", false) -> "denied"
        else -> "default"
    }

    /** 3547: this app's notification page in the phone's settings, the way back after a refusal. */
    private fun openNotificationSettings() {
        try {
            activity.startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (t: Throwable) {
            try {
                activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (t2: Throwable) {
                Log.w(TAG, "openNotificationSettings failed", t2)
            }
        }
    }

    /** One dialog if needed, then the fix or the reason word the page reads (1185, P14). */
    private fun getLocation(call: Call) {
        if (location.hasPermission()) {
            deliverLocation(call)
            return
        }
        activity.askPermissions(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            if (!location.hasPermission()) call.reject("permission-denied") else deliverLocation(call)
        }
    }

    private fun deliverLocation(call: Call) {
        location.current(LOCATION_TIMEOUT_MS) { result ->
            when (result) {
                is AregolandLocation.Result.Fix -> {
                    val payload = JSONObject()
                        .put("latitude", result.latitude)
                        .put("longitude", result.longitude)
                        .put("ageMs", result.ageMs)
                    result.accuracyMeters?.let { payload.put("accuracyMeters", it.toDouble()) }
                    call.resolve(payload)
                }
                is AregolandLocation.Result.Failure -> call.reject(result.reason)
            }
        }
    }

    // 3526: the town of a coordinate through the phone's own lookup; always
    // resolves, `name` absent when nothing was found.
    private fun reverseGeocode(call: Call, lat: Double?, lon: Double?, language: String?) {
        if (lat == null || lon == null) {
            call.reject("bad-coordinates")
            return
        }
        AregolandGeocoder.placeName(ctx, lat, lon, language, GEOCODE_TIMEOUT_MS) { name ->
            val payload = JSONObject()
            if (name != null) payload.put("name", name)
            call.resolve(payload)
        }
    }

    // ── Calls ────────────────────────────────────────────────────────────────

    private fun setIncomingCallerName(name: String) {
        if (name.isBlank()) return
        try {
            IncomingCallNotifier.updateCaller(ctx, name)
        } catch (t: Throwable) {
            Log.w(TAG, "updateCaller failed", t)
        }
        activity.runOnUiThread {
            pendingCallerName = name
            lockCallTitle?.text = name
        }
    }

    private fun notifyCallScreenVisible(video: Boolean) {
        CallForegroundService.ensureStarted(ctx, video)
        CallDiagStore.log(ctx, "webview:call-screen-visible", "lock=$callOverLockscreen")
        activity.runOnUiThread { if (callOverLockscreen) removeLockCallOverlayView() }
    }

    private fun drainPendingCallEvents() {
        val now = SystemClock.elapsedRealtime()
        val toFlush: List<PendingCallEvent>
        synchronized(callEventLock) {
            callJsReady = true
            pruneStaleCallEvents(now)
            toFlush = ArrayList(pendingCallEvents)
        }
        val nativeDiag = CallDiagStore.readJson(ctx)
        val pendingWakes = runCatching { JSONArray(PendingWakeStore.readJson(ctx)) }.getOrElse { JSONArray() }
        activity.runOnUiThread {
            toFlush.forEach { events.trigger(it.event, it.data) }
            events.trigger("callNativeDiag", JSONObject().put("entries", nativeDiag))
            for (i in 0 until pendingWakes.length()) {
                val entry = pendingWakes.optJSONObject(i) ?: continue
                events.trigger("pushWakeup", JSONObject(entry.toString()).put("replayed", true))
            }
        }
        if (pendingWakes.length() > 0) CallDiagStore.log(ctx, "push:wake-replay", "n=${pendingWakes.length()}")
        flushPendingNotificationTarget()
    }

    private fun pruneStaleCallEvents(now: Long) {
        pendingCallEvents.removeAll { now - it.at > callEventTtlMs }
    }

    private fun consumeNotificationTargetIntent(intent: Intent?) {
        if (intent == null) return
        val target = intent.getStringExtra(WakeupNotifier.EXTRA_TARGET)
        if (intent.action == WakeupNotifier.ACTION_NOTIFICATION_TAP) intent.action = null
        if (target == null) return
        intent.removeExtra(WakeupNotifier.EXTRA_TARGET)
        if (target.isBlank()) return
        // 3522cj: it came with the intent — the tap activity's stored copy is not needed.
        TappedTargetStore.clear(ctx)
        // 3495bn: the tapped notice's target, screen only (no chat id in the log).
        Log.i(TAG, "notification tap target=${WakeupNotifier.screenOf(target) ?: "?"}")
        val deliverLive: Boolean
        val tid: Long
        synchronized(callEventLock) {
            tid = ++notificationTargetSeq
            pendingNotificationTarget = target
            pendingNotificationTargetAt = SystemClock.elapsedRealtime()
            deliverLive = callJsReady
        }
        if (deliverLive) emitNotificationTarget(target, tid, replayed = false)
    }

    private fun flushPendingNotificationTarget() {
        val target: String?
        val tid: Long
        // 3522cj: a tap whose intent never reached this activity left its target with the tap activity.
        val stored = TappedTargetStore.take(ctx)
        synchronized(callEventLock) {
            if (pendingNotificationTarget != null &&
                SystemClock.elapsedRealtime() - pendingNotificationTargetAt > notificationTargetTtlMs
            ) {
                pendingNotificationTarget = null
            }
            if (stored != null) {
                notificationTargetSeq++
                pendingNotificationTarget = stored
                pendingNotificationTargetAt = SystemClock.elapsedRealtime()
                Log.i(TAG, "notification tap target taken from the tap activity: ${WakeupNotifier.screenOf(stored) ?: "?"}")
            }
            target = pendingNotificationTarget
            tid = notificationTargetSeq
        }
        if (target != null) emitNotificationTarget(target, tid, replayed = true)
    }

    private fun emitNotificationTarget(target: String, tid: Long, replayed: Boolean) {
        activity.runOnUiThread {
            events.trigger("notificationClicked", JSONObject().put("target", target).put("tid", tid).put("replayed", replayed))
        }
    }

    private fun emitCall(event: String, data: JSONObject) {
        val now = SystemClock.elapsedRealtime()
        val deliverLive: Boolean
        synchronized(callEventLock) {
            pruneStaleCallEvents(now)
            data.put("cid", ++callEventSeq)
            pendingCallEvents.add(PendingCallEvent(event, data, now))
            deliverLive = callJsReady
        }
        if (deliverLive) activity.runOnUiThread { events.trigger(event, data) }
    }

    private fun consumeCallIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action ?: return
        val rawRoom = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_ROOM)
        val rawType = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_TYPE)
        val room = rawRoom ?: ""
        val callType = rawType ?: "audio"
        val hasCallExtras = rawRoom != null || rawType != null
        CallDiagStore.log(
            ctx,
            "intent:$action",
            if (hasCallExtras) {
                "room=${CallDiagStore.shortId(room)} type=$callType locked=${isDeviceLocked()}"
            } else {
                "ohne Anruf-Daten locked=${isDeviceLocked()}"
            },
        )
        when (action) {
            IncomingCallNotifier.ACTION_CALL_DECLINE -> {
                intent.action = null
                IncomingCallNotifier.cancel(ctx)
                emitCall("callRejected", JSONObject().put("room", room).put("callType", callType))
                activity.runOnUiThread {
                    if (lockCallOverlay != null) dismissLockCallOverlay()
                    moveToBackground()
                }
            }
            IncomingCallNotifier.ACTION_CALL_INCOMING, IncomingCallNotifier.ACTION_CALL_ACCEPT -> {
                intent.action = null
                emitCall("callIncoming", JSONObject().put("room", room).put("callType", callType))
                val autoAccept = action == IncomingCallNotifier.ACTION_CALL_ACCEPT
                activity.runOnUiThread {
                    if (isDeviceLocked()) {
                        wakeOverLockscreen()
                        showLockCallOverlay(room, callType, autoAccept)
                    } else if (autoAccept) {
                        acceptCall(room, callType)
                        wakeWebViewForCall(room, callType)
                    }
                }
            }
        }
    }

    private fun isDeviceLocked(): Boolean {
        val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        return km?.isKeyguardLocked == true
    }

    private fun wakeOverLockscreen() {
        activity.setShowWhenLocked(true)
        activity.setTurnScreenOn(true)
    }

    private fun acceptCall(room: String, callType: String) {
        CallForegroundService.start(ctx, callType == "video")
        CallDiagStore.log(ctx, "fg-service:start", "video=${callType == "video"}")
        IncomingCallNotifier.cancel(ctx)
        val live = synchronized(callEventLock) { callJsReady }
        CallDiagStore.log(
            ctx,
            "emit:callAccepted",
            "room=${CallDiagStore.shortId(room)} ${if (live) "live (WebView bereit)" else "gepuffert (WebView nicht bereit)"}",
        )
        emitCall("callAccepted", JSONObject().put("room", room).put("callType", callType))
    }

    private fun rootContainer(): ViewGroup? = activity.findViewById(android.R.id.content)

    private fun applyBarInsets(view: View, basePadding: Int) {
        fun pad(insets: WindowInsetsCompat?) {
            val bars = insets?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(
                basePadding + (bars?.left ?: 0),
                basePadding + (bars?.top ?: 0),
                basePadding + (bars?.right ?: 0),
                basePadding + (bars?.bottom ?: 0),
            )
        }
        try {
            pad(ViewCompat.getRootWindowInsets(view) ?: ViewCompat.getRootWindowInsets(activity.window.decorView))
        } catch (t: Throwable) {
            Log.w(TAG, "Insets initial nicht lesbar", t)
            view.setPadding(basePadding, basePadding, basePadding, basePadding)
        }
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            pad(insets)
            insets
        }
        try { ViewCompat.requestApplyInsets(view) } catch (_: Throwable) {}
    }

    private fun moveToBackground() {
        try { activity.moveTaskToBack(true) } catch (_: Throwable) {}
    }

    private fun showLockCallOverlay(room: String, callType: String, autoAccept: Boolean) {
        CallDiagStore.log(ctx, "lock:overlay-shown", "room=${CallDiagStore.shortId(room)} type=$callType autoAccept=$autoAccept")
        val container = rootContainer() ?: return
        if (lockCallOverlay == null) {
            val overlay = buildLockCallOverlay(room, callType)
            lockCallOverlay = overlay
            container.addView(overlay)
            val timeout = Runnable { declineFromLock(room, callType) }
            lockCallTimeout = timeout
            mainHandler.postDelayed(timeout, 35_000L)
        }
        if (autoAccept) acceptFromLock(room, callType)
    }

    private fun coverLayout(): LinearLayout =
        LinearLayout(activity).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            setBackgroundColor(ContextCompat.getColor(activity, R.color.aregoland_blue))
        }.also { applyBarInsets(it, dp(24)) }

    private fun coverTitle(): TextView =
        TextView(activity).apply {
            text = pendingCallerName ?: NotifTextsStore.text(activity, R.string.call_incoming_title)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        }

    private fun buildLockCallOverlay(room: String, callType: String): View {
        val layout = coverLayout()
        val title = coverTitle()
        lockCallTitle = title
        val hint = TextView(activity).apply {
            text = NotifTextsStore.text(activity, R.string.call_locked_hint)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(40))
        }
        layout.addView(title)
        layout.addView(hint)
        layout.addView(lockCallButton(NotifTextsStore.text(activity, R.string.call_accept), 0xFF15803D.toInt()) { acceptFromLock(room, callType) })
        layout.addView(lockCallButton(NotifTextsStore.text(activity, R.string.call_decline), 0xFFB91C1C.toInt()) { declineFromLock(room, callType) })
        layout.addView(lockCallButton(NotifTextsStore.text(activity, R.string.call_decline_message), 0xFF374151.toInt()) { declineWithMessageFromLock(room, callType) })
        return layout
    }

    private fun lockCallButton(label: String, bgColor: Int, onClick: () -> Unit): Button =
        Button(activity).apply {
            text = label
            contentDescription = label
            isAllCaps = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            minHeight = dp(56)
            minimumHeight = dp(56)
            minWidth = dp(220)
            minimumWidth = dp(220)
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                setColor(bgColor)
            }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) }
            setOnClickListener { onClick() }
        }

    private fun acceptFromLock(room: String, callType: String) {
        CallDiagStore.log(ctx, "lock:accept", "room=${CallDiagStore.shortId(room)}")
        callOverLockscreen = true
        showConnectingCover()
        acceptCall(room, callType)
        wakeWebViewForCall(room, callType)
    }

    private fun wakeWebViewForCall(room: String, callType: String) {
        val wv = activity.shellWebView ?: return
        try { wv.onResume() } catch (_: Throwable) {}
        try { wv.resumeTimers() } catch (_: Throwable) {}
        val roomJs = JSONObject.quote(room)
        val typeJs = JSONObject.quote(callType)
        val js = """
            (function(){
              try {
                var d = { room: $roomJs, callType: $typeJs };
                window.dispatchEvent(new CustomEvent('aregolandnative:call-incoming', { detail: d }));
                window.dispatchEvent(new CustomEvent('aregolandnative:call-accepted', { detail: d }));
              } catch (e) {}
            })();
        """.trimIndent()
        mainHandler.postDelayed({
            try { wv.evaluateJavascript(js, null) } catch (_: Throwable) {}
            CallDiagStore.log(ctx, "call:webview-wake", "room=${CallDiagStore.shortId(room)} locked=${isDeviceLocked()}")
        }, 250L)
    }

    private fun showConnectingCover() {
        val container = rootContainer() ?: return
        removeLockCallOverlayView()
        val cover = coverLayout()
        cover.addView(coverTitle())
        cover.addView(TextView(activity).apply {
            text = NotifTextsStore.text(activity, R.string.call_connecting)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
        })
        lockCallOverlay = cover
        container.addView(cover)
        val timeout = Runnable {
            CallDiagStore.log(ctx, "lock:connect-timeout (90s)", null)
            relockAfterCall()
        }
        lockCallTimeout = timeout
        mainHandler.postDelayed(timeout, 90_000L)
    }

    private fun declineFromLock(room: String, callType: String) {
        dismissLockCallOverlay()
        IncomingCallNotifier.cancel(ctx)
        emitCall("callRejected", JSONObject().put("room", room).put("callType", callType))
        moveToBackground()
    }

    private fun declineWithMessageFromLock(room: String, callType: String) {
        dismissLockCallOverlay()
        IncomingCallNotifier.cancel(ctx)
        emitCall("callRejected", JSONObject().put("room", room).put("callType", callType).put("rejectMessage", true))
        moveToBackground()
    }

    private fun removeLockCallOverlayView() {
        lockCallTimeout?.let { mainHandler.removeCallbacks(it) }
        lockCallTimeout = null
        lockCallOverlay?.let { rootContainer()?.removeView(it) }
        lockCallOverlay = null
        lockCallTitle = null
    }

    private fun dismissLockCallOverlay() {
        removeLockCallOverlayView()
        pendingCallerName = null
        callOverLockscreen = false
        activity.setShowWhenLocked(false)
        activity.setTurnScreenOn(false)
    }

    private fun relockAfterCall() {
        if (!callOverLockscreen) return
        CallForegroundService.stop(ctx)
        removeLockCallOverlayView()
        pendingCallerName = null
        callOverLockscreen = false
        activity.setShowWhenLocked(false)
        activity.setTurnScreenOn(false)
        moveToBackground()
    }

    private fun dp(v: Int): Int = (v * activity.resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "AregoShellNative"
        /** 3547: whether the notification dialog was ever shown (notificationPermissionState). */
        private const val NOTIF_ASK_PREFS = "aregoland_notif_ask"
        const val LOCATION_TIMEOUT_MS = 12_000L
        const val GEOCODE_TIMEOUT_MS = 8_000L
        /** The plugin's thaw window after a silent wake-up. */
        const val WAKEUP_THAW_MS = 45_000L

        /**
         * The plugin's „media" alias (497ap), without its READ_EXTERNAL_STORAGE:
         * that one is for Android 12 and older, which the shell does not run on (2711n).
         */
        val MEDIA_PERMISSIONS = arrayOf(
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VIDEO,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
        )

        /** Is the activity visible? The one value the FCM service reads too (AppVisibility, 2711p). */
        val isAppVisible: AtomicBoolean = AppVisibility.visible
    }
}
