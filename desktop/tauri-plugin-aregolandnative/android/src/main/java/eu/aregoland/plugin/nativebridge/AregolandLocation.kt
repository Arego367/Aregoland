package eu.aregoland.plugin.nativebridge

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ungefaehrer Standort ueber Androids eigenen [LocationManager] (Deckblatt 1185,
 * Support #108). Ersetzt fuer die native Huelle den Weg ueber
 * `navigator.geolocation` — der ist in der Tauri/wry-WebView nachweislich kaputt:
 *
 * wry 0.55.1 beantwortet `onGeolocationPermissionsShowPrompt` erst, nachdem
 * `PermissionHelper.hasPermissions(activity, [COARSE, FINE])` geprueft wurde —
 * und diese Pruefung verlangt BEIDE Berechtigungen. Ist auch nur eine davon
 * nicht erteilt, startet wry ueber `permissionLauncher.launch()` eine
 * Berechtigungs-Activity. Genau das passiert auf jedem heutigen Geraet: FINE
 * fragen wir aus Datenminimierung (R6) nicht an, also ist es nie erteilt, also
 * laeuft der Activity-Zweig bei JEDER Standort-Anfrage. Die Activity schiebt die
 * WebView in den Hintergrund, die WebView bricht die laufende Standort-Anfrage
 * ab und stellt sie beim Zurueckkommen neu — eine Schleife, die sich selbst
 * naehrt (im Mitschnitt zu #108: ~150 Sichtbarkeits-Wechsel, danach unser
 * eigener 15-s-Timeout). Belegt: Build 677 (gar keine Berechtigung deklariert)
 * und Build 678 (COARSE deklariert UND erteilt) zeigen dieselbe Signatur —
 * genau das sagt „hasPermissions verlangt beide" voraus.
 *
 * Darum hier ein eigener Weg, der wrys Zweig gar nicht erst betritt. Kein
 * Fremd-Paket (P2): [LocationManager] gehoert zum Android-Framework, Googles
 * `play-services-location` bleibt draussen.
 *
 * Datenschutz: Wir fragen NUR [Manifest.permission.ACCESS_COARSE_LOCATION] —
 * Wetter und Tagebuch brauchen die Stadt, nicht den Hauseingang (R6). Deshalb
 * auch nie [LocationManager.GPS_PROVIDER] (der verlangt FINE). Koordinaten
 * gehen an niemanden ausser dem Aufrufer in der WebView; sie werden NIE
 * geloggt — die Log-Zeilen halten nur die Tatsache fest (S2/R7).
 */
class AregolandLocation(private val activity: Activity) {

    sealed class Result {
        /** Treffer. [ageMs] = Alter des Fixes, 0 bei frisch gemessen. */
        data class Fix(
            val latitude: Double,
            val longitude: Double,
            val accuracyMeters: Float?,
            val ageMs: Long,
        ) : Result()

        /**
         * Kein Standort — mit Grund, damit die App sagen kann WARUM und WER es
         * aufloesen kann (P14). Werte: "permission-denied", "location-disabled",
         * "no-provider", "no-fix", "timeout".
         */
        data class Failure(val reason: String) : Result()
    }

    private val locationManager: LocationManager?
        get() = activity.getSystemService(Context.LOCATION_SERVICE) as? LocationManager

    /** Ist der ungefaehre Standort erteilt? (FINE fragen wir nie an.) */
    fun hasPermission(): Boolean =
        ContextCompat.checkSelfPermission(activity, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /**
     * Einen ungefaehren Standort besorgen und genau einmal [onResult] rufen.
     *
     * Erst der zuletzt bekannte Standort, wenn er juenger als [MAX_AGE_MS] ist —
     * das ist der Normalfall, kostet keinen Sensor und keine Wartezeit. Sonst
     * eine einzelne frische Messung mit hartem Zeitlimit; wir halten NIE einen
     * laufenden Standort-Abruf offen.
     */
    fun current(timeoutMs: Long, onResult: (Result) -> Unit) {
        val main = Handler(Looper.getMainLooper())
        main.post { currentOnMain(timeoutMs, main, onResult) }
    }

    private fun currentOnMain(timeoutMs: Long, main: Handler, onResult: (Result) -> Unit) {
        if (!hasPermission()) {
            onResult(Result.Failure("permission-denied"))
            return
        }
        val lm = locationManager
        if (lm == null) {
            onResult(Result.Failure("no-provider"))
            return
        }

        lastKnownFresh(lm)?.let { onResult(it); return }

        val provider = enabledProvider(lm)
        if (provider == null) {
            // Standort systemweit aus, oder dieses Geraet hat keinen Anbieter,
            // der uns ohne FINE etwas liefern koennte.
            onResult(Result.Failure(if (locationOff(lm)) "location-disabled" else "no-provider"))
            return
        }

        // Ab hier genau EINE Antwort: der Timeout und der Anbieter rennen um die Wette.
        val answered = AtomicBoolean(false)
        var cancel: (() -> Unit)? = null
        val finish: (Result) -> Unit = { result ->
            if (answered.compareAndSet(false, true)) {
                cancel?.invoke()
                onResult(result)
            }
        }
        val timeoutRunnable = Runnable { finish(Result.Failure("timeout")) }
        main.postDelayed(timeoutRunnable, timeoutMs)

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val signal = CancellationSignal()
                cancel = {
                    main.removeCallbacks(timeoutRunnable)
                    runCatching { signal.cancel() }
                }
                lm.getCurrentLocation(provider, signal, activity.mainExecutor) { loc ->
                    finish(loc?.let { fixOf(it) } ?: Result.Failure("no-fix"))
                }
            } else {
                val listener = object : LocationListener {
                    override fun onLocationChanged(location: Location) = finish(fixOf(location))
                    override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
                    override fun onProviderEnabled(p: String) {}
                    override fun onProviderDisabled(p: String) = finish(Result.Failure("location-disabled"))
                }
                cancel = {
                    main.removeCallbacks(timeoutRunnable)
                    runCatching { lm.removeUpdates(listener) }
                }
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(provider, listener, Looper.getMainLooper())
            }
        } catch (se: SecurityException) {
            // Berechtigung zwischen Pruefung und Abruf entzogen — kein Absturz.
            finish(Result.Failure("permission-denied"))
        } catch (t: Throwable) {
            Log.w(TAG, "location request failed", t)
            finish(Result.Failure("no-provider"))
        }
    }

    /**
     * Zuletzt bekannter Standort ueber alle erlaubten Anbieter, juengster
     * gewinnt — aber nur, wenn er frisch genug ist. Ein uralter Fix waere eine
     * falsche Auskunft, kein Sparen.
     */
    private fun lastKnownFresh(lm: LocationManager): Result.Fix? {
        var best: Location? = null
        for (provider in lastKnownProviders(lm)) {
            val loc = try {
                lm.getLastKnownLocation(provider)
            } catch (se: SecurityException) {
                null
            } ?: continue
            if (best == null || loc.time > best!!.time) best = loc
        }
        val found = best ?: return null
        val fix = fixOf(found)
        return if (fix.ageMs in 0..MAX_AGE_MS) fix else null
    }

    private fun fixOf(loc: Location) = Result.Fix(
        latitude = loc.latitude,
        longitude = loc.longitude,
        accuracyMeters = if (loc.hasAccuracy()) loc.accuracy else null,
        ageMs = (System.currentTimeMillis() - loc.time).coerceAtLeast(0L),
    )

    /**
     * Anbieter fuer den zuletzt bekannten Standort. PASSIVE darf mit, weil er
     * nur mitliest, was andere Apps ohnehin schon geholt haben — kostet nichts
     * und weckt keinen Sensor.
     */
    private fun lastKnownProviders(lm: LocationManager): List<String> = buildList {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
        add(LocationManager.NETWORK_PROVIDER)
        add(LocationManager.PASSIVE_PROVIDER)
    }.filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }

    /**
     * Anbieter fuer eine FRISCHE Messung. PASSIVE kann das nicht (er wartet auf
     * fremde Abrufe, die nie kommen muessen) und GPS duerfen wir ohne FINE nicht.
     */
    private fun enabledProvider(lm: LocationManager): String? {
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
        }
        return candidates.firstOrNull { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
    }

    /** Standort systemweit aus? (Ab API 28 fragt man das direkt.) */
    private fun locationOff(lm: LocationManager): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            !runCatching { lm.isLocationEnabled }.getOrDefault(true)
        } else {
            !runCatching { lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }.getOrDefault(true)
        }

    companion object {
        private const val TAG = "AregoLocation"

        /** So alt darf ein zuletzt bekannter Standort sein (wie das Web-Pendant). */
        const val MAX_AGE_MS = 5 * 60 * 1000L

        /** Permission-Alias fuer die Laufzeit-Anfrage im Plugin. */
        const val PERMISSION_ALIAS = "location"
    }
}
