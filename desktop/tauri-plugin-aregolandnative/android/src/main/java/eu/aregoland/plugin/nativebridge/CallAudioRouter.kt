package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import app.tauri.plugin.JSObject
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executor

/**
 * The call's sound route over the native AudioManager (504o, 4470).
 *
 * The WebRTC sound of the Android system WebView lands wherever the system
 * puts it — the web platform has no API to choose the route. So the route is
 * chosen here, natively, for the whole call:
 *
 *  - **bluetooth** — a Bluetooth headset (SCO / LE audio / hearing aid),
 *  - **wired** — a headset on the cable or USB,
 *  - **earpiece** — the phone's own earpiece (a normal phone call),
 *  - **speaker** — the loudspeaker.
 *
 * Before 4470 the router knew only earpiece and speaker and forced one of
 * them at every call start. With a Bluetooth headset connected the ring came
 * over the headset (that is the media/ring stream), but the call itself was
 * pulled onto the earpiece — nobody could talk over the headset (Aras 4470a).
 *
 * **The rule.** At the start of a call the best route that is there wins:
 * Bluetooth before cable before earpiece; the loudspeaker never by itself. A
 * route the person picks holds until the devices change: a headset that
 * arrives during the call takes the sound (as on every phone), one that goes
 * leaves it to the next best — never to the loudspeaker. Every change is
 * reported to the page (`onChange` → plugin event `callAudioRoutes`), so the
 * call view always marks the route that really plays.
 *
 * From API 31 through `setCommunicationDevice`, below through the deprecated
 * `startBluetoothSco` / `setSpeakerphoneOn` (in MODE_IN_COMMUNICATION a wired
 * headset takes the sound by itself when the speaker is off). No Bluetooth
 * permission: the AudioManager's communication device and SCO need only
 * MODIFY_AUDIO_SETTINGS, which the plugin manifest declares; BLUETOOTH_CONNECT
 * is for talking to the Bluetooth stack itself, which we never do.
 * AudioManager is a platform service of the OS — no third-party library.
 */
object CallAudioRouter {
    private const val TAG = "AregoCallAudio"

    const val BLUETOOTH = "bluetooth"
    const val WIRED = "wired"
    const val EARPIECE = "earpiece"
    const val SPEAKER = "speaker"

    /** Best first — the order a route is chosen in when nobody picked one. */
    private val PREFERENCE = listOf(BLUETOOTH, WIRED, EARPIECE, SPEAKER)

    /** Set by the plugin: carries every change of the routes to the page. */
    @Volatile
    var onChange: ((JSObject) -> Unit)? = null

    private var active = false
    private var chosen: String? = null
    private var current: String? = null
    private var deviceCallback: AudioDeviceCallback? = null
    private var commListener: Any? = null
    private val main = Handler(Looper.getMainLooper())

    private class Route(val id: String, val name: String?, val device: AudioDeviceInfo?)

    /**
     * [active]=true: phone-call mode and the route — [route] when it names one
     * that is there (the person's pick), else the pick that stands, else the
     * best. [active]=false: release the route and back to MODE_NORMAL.
     * Answers the routes and the current one (see [state]).
     */
    @Synchronized
    fun setMode(ctx: Context, active: Boolean, route: String?): JSObject {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            ?: return JSObject().put("active", false)
        try {
            if (active) {
                if (!this.active) {
                    this.active = true
                    chosen = null
                    am.mode = AudioManager.MODE_IN_COMMUNICATION
                    listen(am)
                }
                if (route != null && route in PREFERENCE) chosen = route
                apply(am)
            } else {
                stopListening(am)
                clearRoute(am)
                am.mode = AudioManager.MODE_NORMAL
                this.active = false
                chosen = null
                current = null
            }
        } catch (t: Throwable) {
            Log.w(TAG, "setMode(active=$active, route=$route) failed", t)
        }
        return state(am)
    }

    @Synchronized
    private fun apply(am: AudioManager) {
        val routes = available(am)
        val pick = routes.firstOrNull { it.id == chosen }
            ?: PREFERENCE.firstNotNullOfOrNull { id -> routes.firstOrNull { it.id == id && id != SPEAKER } }
            ?: routes.firstOrNull { it.id == SPEAKER }
        if (pick == null) return
        if (chosen != null && pick.id != chosen) chosen = null
        routeTo(am, pick)
        current = pick.id
        Log.i(TAG, "route=${pick.id} chosen=${chosen ?: "-"} there=${routes.joinToString(",") { it.id }}")
    }

    private fun available(am: AudioManager): List<Route> {
        val out = mutableListOf<Route>()
        fun add(id: String, d: AudioDeviceInfo?) {
            if (out.none { it.id == id }) out += Route(id, d?.productName?.toString()?.takeIf { it.isNotBlank() }, d)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            for (d in am.availableCommunicationDevices) routeIdOf(d.type)?.let { add(it, d) }
        } else {
            for (d in am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) routeIdOf(d.type)?.let { add(it, d) }
            // Below API 31 a plugged headset replaces the earpiece by itself —
            // the two cannot be picked apart.
            if (out.any { it.id == WIRED }) out.removeAll { it.id == EARPIECE }
            if (out.none { it.id == SPEAKER }) add(SPEAKER, null)
        }
        return PREFERENCE.mapNotNull { id -> out.firstOrNull { it.id == id } }
    }

    private fun routeIdOf(type: Int): String? = when (type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> BLUETOOTH
        AudioDeviceInfo.TYPE_HEARING_AID -> BLUETOOTH
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_USB_HEADSET -> WIRED
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> EARPIECE
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> SPEAKER
        else -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER)
        ) BLUETOOTH else null
    }

    private fun routeTo(am: AudioManager, route: Route) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && route.device != null) {
            val now = am.communicationDevice
            if (now == null || now.id != route.device.id) {
                if (!am.setCommunicationDevice(route.device)) {
                    Log.w(TAG, "setCommunicationDevice(${route.id}) refused")
                }
            }
            return
        }
        @Suppress("DEPRECATION")
        when (route.id) {
            BLUETOOTH -> {
                am.isSpeakerphoneOn = false
                am.startBluetoothSco()
                am.isBluetoothScoOn = true
            }
            else -> {
                if (am.isBluetoothScoOn) {
                    am.isBluetoothScoOn = false
                    am.stopBluetoothSco()
                }
                am.isSpeakerphoneOn = route.id == SPEAKER
            }
        }
    }

    private fun clearRoute(am: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            am.clearCommunicationDevice()
        } else {
            @Suppress("DEPRECATION")
            if (am.isBluetoothScoOn) {
                am.isBluetoothScoOn = false
                am.stopBluetoothSco()
            }
            @Suppress("DEPRECATION")
            am.isSpeakerphoneOn = false
        }
    }

    /** Headsets coming and going during the call. */
    private fun listen(am: AudioManager) {
        if (deviceCallback == null) {
            val cb = object : AudioDeviceCallback() {
                override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
                    val headset = added.any { val id = routeIdOf(it.type); id == BLUETOOTH || id == WIRED }
                    devicesChanged(am, headsetCame = headset)
                }

                override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
                    devicesChanged(am, headsetCame = false)
                }
            }
            am.registerAudioDeviceCallback(cb, main)
            deviceCallback = cb
        }
        // A route switched from outside (the headset's own button, the system
        // panel) is reported as it is, so the marked route stays the true one.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && commListener == null) {
            val l = AudioManager.OnCommunicationDeviceChangedListener { d ->
                synchronized(this) {
                    if (!active) return@OnCommunicationDeviceChangedListener
                    val id = d?.let { routeIdOf(it.type) } ?: return@OnCommunicationDeviceChangedListener
                    if (id == current) return@OnCommunicationDeviceChangedListener
                    current = id
                    // Moved onto a headset from outside (its own button): that
                    // is the person's pick. Anything else the system did by
                    // itself is only reported, not kept as a pick.
                    if (id == BLUETOOTH || id == WIRED) chosen = id
                    emit(am)
                }
            }
            am.addOnCommunicationDeviceChangedListener(Executor { main.post(it) }, l)
            commListener = l
        }
    }

    private fun stopListening(am: AudioManager) {
        deviceCallback?.let { am.unregisterAudioDeviceCallback(it) }
        deviceCallback = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (commListener as? AudioManager.OnCommunicationDeviceChangedListener)?.let {
                am.removeOnCommunicationDeviceChangedListener(it)
            }
        }
        commListener = null
    }

    @Synchronized
    private fun devicesChanged(am: AudioManager, headsetCame: Boolean) {
        if (!active) return
        // A headset that arrives takes the sound, like on every phone.
        if (headsetCame) chosen = null
        try {
            apply(am)
        } catch (t: Throwable) {
            Log.w(TAG, "devicesChanged failed", t)
        }
        emit(am)
    }

    private fun emit(am: AudioManager) {
        val s = state(am)
        try {
            onChange?.invoke(s)
        } catch (t: Throwable) {
            Log.w(TAG, "route report failed", t)
        }
    }

    /** `{active, current, routes:[{id, name?}]}` — the page's whole view. */
    @Synchronized
    private fun state(am: AudioManager): JSObject {
        val o = JSObject()
        o.put("active", active)
        o.put("current", current ?: JSONObject.NULL)
        val list = JSONArray()
        if (active) {
            for (r in available(am)) {
                val e = JSObject().put("id", r.id)
                if (r.id == BLUETOOTH && r.name != null) e.put("name", r.name)
                list.put(e)
            }
        }
        o.put("routes", list)
        return o
    }
}
