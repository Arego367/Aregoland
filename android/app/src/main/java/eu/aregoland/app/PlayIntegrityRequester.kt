package eu.aregoland.app

import android.content.Context
import android.util.Log
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Play-Integrity-API-Wrapper (Aufgabe 1261d).
 *
 * Forderte ein Google-signiertes Token an, das die Authentizität von
 * Gerät und APK bestätigt. Der Signaling-Server prüft das Token bei
 * kritischen Aktionen (Konto-Erstellung, Aregoland-ID-Bestätigung,
 * EUDI-Verifikation). Voll-Chain-Verifikation gegen Google's
 * Integrity-Decoder ist Folge-Sub — Phase 1 macht der Server eine
 * Format-Plausibilitäts-Prüfung des JWE-Tokens (3-Segment-Format).
 *
 * Cloud-Project-Number: 824062233969 (das aregoland-3c3f3-Firebase-
 * Projekt, in dem die Play-Integrity-API per Play Console verlinkt
 * sein muss). Liegt redundant in google-services.json — wir lesen ihn
 * dort NICHT, damit die Klasse auch ohne FCM-Config compiliert.
 *
 * Die Token-Anfrage ist asynchron. Wir cachen das letzte Token plus
 * Zeitstempel — die JS-Brücke holt das Token synchron ab und triggert
 * eine Aktualisierung im Hintergrund.
 */
object PlayIntegrityRequester {

    private const val TAG = "PlayIntegrity"
    private const val CLOUD_PROJECT_NUMBER = 824062233969L
    // Max-Alter eines gecachten Tokens, ab dem wir refreshen. Play-Integrity
    // empfiehlt, das Token nicht länger als ~5 Min zu wiederverwenden.
    private const val TOKEN_MAX_AGE_MS = 5 * 60 * 1000L

    private data class TokenEntry(val token: String, val createdAt: Long)

    private val cache = ConcurrentHashMap<String, TokenEntry>()
    @Volatile private var pendingRefresh: String? = null

    /**
     * Holt das gecachte Token (falls vorhanden + frisch) und stoesst
     * asynchron eine Refresh-Anfrage an. Ergebnis-JSON:
     *   { ok:true, token, ageMs }      ← gecacht
     *   { ok:true, token:null, refreshing:true } ← Refresh laeuft
     *   { ok:false, error:"<code>" }   ← Fehler
     *
     * Param `nonce`: Base64URL-encoded 16-32 Byte Nonce vom Server, der
     * spaeter im Token verifiziert wird (Replay-Schutz).
     */
    fun requestToken(ctx: Context, nonce: String): String {
        if (nonce.isEmpty()) return errorJson("invalid_nonce")
        val cached = cache[nonce]
        val now = System.currentTimeMillis()
        if (cached != null && now - cached.createdAt < TOKEN_MAX_AGE_MS) {
            return JSONObject().apply {
                put("ok", true)
                put("token", cached.token)
                put("ageMs", now - cached.createdAt)
            }.toString()
        }
        triggerRefresh(ctx, nonce)
        return JSONObject().apply {
            put("ok", true)
            put("token", JSONObject.NULL)
            put("refreshing", true)
        }.toString()
    }

    /**
     * Anstossen einer Token-Anfrage. Nicht-blockierend; das Ergebnis landet
     * im Cache. Bei Erfolg dispatcht MainActivity ein Event in die WebView.
     */
    private fun triggerRefresh(ctx: Context, nonce: String) {
        if (pendingRefresh == nonce) return
        pendingRefresh = nonce
        try {
            val integrityManager = IntegrityManagerFactory.create(ctx.applicationContext)
            val request = IntegrityTokenRequest.builder()
                .setNonce(nonce)
                .setCloudProjectNumber(CLOUD_PROJECT_NUMBER)
                .build()
            integrityManager.requestIntegrityToken(request)
                .addOnSuccessListener { response ->
                    val token = response.token()
                    if (!token.isNullOrEmpty()) {
                        cache[nonce] = TokenEntry(token, System.currentTimeMillis())
                        Log.i(TAG, "Token erhalten (Nonce-Hash=${nonce.hashCode()}, Länge=${token.length})")
                    } else {
                        Log.w(TAG, "Token leer")
                    }
                    pendingRefresh = null
                }
                .addOnFailureListener { e ->
                    Log.w(TAG, "Token-Anforderung fehlgeschlagen", e)
                    pendingRefresh = null
                }
        } catch (t: Throwable) {
            Log.w(TAG, "IntegrityManager-Init fehlgeschlagen", t)
            pendingRefresh = null
        }
    }

    private fun errorJson(code: String): String =
        JSONObject().apply { put("ok", false); put("error", code) }.toString()
}
