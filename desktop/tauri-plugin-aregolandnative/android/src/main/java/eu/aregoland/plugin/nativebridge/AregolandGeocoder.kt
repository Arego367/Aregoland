package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.location.Address
import android.location.Geocoder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Place name of a coordinate through Android's own [Geocoder] (3526, Aras 3526d:
 * „lieber die Handys selber"). Open-Meteo, the weather provider, only maps a name
 * to coordinates, never back — the phone's own lookup names the GPS entry of
 * the weather screen instead of the bare „Mein Standort".
 *
 * The framework class, no third-party package (P2). Behind it sits the lookup
 * of the phone's system (on most phones Google's): the coordinate leaves the
 * device to it — the caller passes it already coarse (the forecast grid,
 * ~2 km), and the privacy page names it. It is never logged (S2/R7).
 *
 * Answers exactly once: the town, or null (no lookup on this phone, no network,
 * nothing found, timeout) — the app then keeps „Mein Standort".
 */
object AregolandGeocoder {
    private const val TAG = "AregolandGeocoder"

    fun placeName(
        ctx: Context,
        latitude: Double,
        longitude: Double,
        language: String?,
        timeoutMs: Long,
        done: (String?) -> Unit,
    ) {
        val answered = AtomicBoolean(false)
        val main = Handler(Looper.getMainLooper())
        val finish: (String?) -> Unit = { name ->
            if (answered.compareAndSet(false, true)) main.post { done(name) }
        }
        if (!Geocoder.isPresent()) {
            Log.i(TAG, "no geocoder on this device")
            finish(null)
            return
        }
        val locale = language?.takeIf { it.isNotBlank() }?.let { Locale.forLanguageTag(it) } ?: Locale.getDefault()
        val geocoder = Geocoder(ctx, locale)
        main.postDelayed({
            if (!answered.get()) Log.i(TAG, "lookup timed out")
            finish(null)
        }, timeoutMs)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                geocoder.getFromLocation(latitude, longitude, 1, object : Geocoder.GeocodeListener {
                    override fun onGeocode(addresses: MutableList<Address>) {
                        finish(townOf(addresses.firstOrNull()))
                    }

                    override fun onError(errorMessage: String?) {
                        Log.i(TAG, "lookup failed")
                        finish(null)
                    }
                })
            } else {
                // The old call blocks on the network: off the main thread.
                Thread {
                    val name = try {
                        @Suppress("DEPRECATION")
                        townOf(geocoder.getFromLocation(latitude, longitude, 1)?.firstOrNull())
                    } catch (t: Throwable) {
                        Log.i(TAG, "lookup failed: ${t.javaClass.simpleName}")
                        null
                    }
                    finish(name)
                }.start()
            }
        } catch (t: Throwable) {
            Log.i(TAG, "lookup failed: ${t.javaClass.simpleName}")
            finish(null)
        }
    }

    /** The town, else the district, else the region — never the street. */
    private fun townOf(address: Address?): String? {
        if (address == null) return null
        return listOf(address.locality, address.subAdminArea, address.adminArea)
            .firstOrNull { !it.isNullOrBlank() }
            ?.trim()
    }
}
