package eu.aregoland.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.google.firebase.messaging.FirebaseMessaging
import eu.aregoland.app.weather.WeatherWidgetProvider
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.cert.X509Certificate
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.Executors

/**
 * Bruecke vom WebView in den nativen Shell.
 *
 * Wird in [MainActivity] als "AregoNative" am WebView gehaengt — alle Methoden
 * sind aus JavaScript via window.AregoNative.<methode>() aufrufbar.
 *
 * Nur Strings/primitive Typen ueber die Grenze, JSON wird beidseitig serialisiert.
 *
 * [dispatchToWebView] reicht asynchrone Ergebnisse (z.B. die HTTP-Antwort aus
 * [httpRequest]) als CustomEvent zurueck in die WebView — MainActivity uebergibt
 * dafuer seinen dispatchEvent-Aufruf.
 */
class NativeBridge(
    private val ctx: Context,
    private val dispatchToWebView: ((String, JSONObject) -> Unit)? = null,
) {

    // Aufgabe 486v: kleiner Thread-Pool fuer die nativen HTTP-Anfragen. Netz darf
    // nicht auf dem JavaScript-Bridge-Thread laufen (blockt die WebView-JS), darum
    // wird jede Anfrage hier abgesetzt und die Antwort asynchron als Event geliefert.
    private val httpExecutor = Executors.newFixedThreadPool(4)

    /** Steckbriefkennung — JS prueft window.AregoNative?.getShellInfo() um den nativen Shell zu erkennen. */
    @JavascriptInterface
    fun getShellInfo(): String {
        val info = JSONObject()
        info.put("platform", "android")
        info.put("applicationId", BuildConfig.APPLICATION_ID)
        info.put("versionName", BuildConfig.VERSION_NAME)
        info.put("versionCode", BuildConfig.VERSION_CODE)
        info.put("fcmAvailable", BuildConfig.FCM_AVAILABLE)
        info.put("hardwareKeystore", true)
        // Aufgabe 1261d: Native-Sicherheits-Stack-Indikatoren für den UeberScreen.
        // Wenn die App hier läuft, hat RootDetector grünes Licht gegeben (sonst
        // wäre der WebView gar nicht geladen). Cert-Pinning ist via
        // NetworkSecurityConfig im Manifest aktiv. Play-Integrity ist verfügbar,
        // ob ein Token erfolgreich kommt entscheidet sich pro Aufruf.
        info.put("rootDetected", false)
        info.put("certPinning", true)
        info.put("playIntegrityAvailable", true)
        return info.toString()
    }

    // ── Nativer HTTP-Pfad (Aufgabe 486v) — CORS umgehen ───────────────────────
    //
    // Die WebView signiert ihre S3-Anfragen selbst (SigV4, cloud-backup-transfer.ts)
    // und ruft hier den nativen HTTP-Client (HttpURLConnection) auf, statt ueber
    // WebView-fetch zu gehen. Damit unterliegt der Cloud-Backup-Transfer NICHT der
    // Browser-CORS-Policy und braucht kein CORS am Bucket. Der Aregoland-Server ist
    // NICHT beteiligt — das Geraet spricht den eigenen Cloud-Anbieter direkt an. Die
    // Pakete sind ohnehin schon Ende-zu-Ende verschluesselt (BKv1).
    //
    // Asynchron: die JS-Bridge-Methode darf das Netz nicht blockieren, also kehrt
    // sie sofort zurueck; die Antwort kommt als 'aregolandnative:http-response'-
    // Event mit demselben requestId. Antwort-JSON:
    //   { requestId, ok:true,  status, headersJson, bodyB64 }
    //   { requestId, ok:false, error:"<code>" }   ← Transport nie angekommen

    @JavascriptInterface
    fun httpRequest(
        requestId: String,
        method: String,
        url: String,
        headersJson: String?,
        bodyB64: String?,
    ) {
        httpExecutor.execute {
            val result = try {
                performHttpRequest(method, url, headersJson, bodyB64).apply {
                    put("requestId", requestId)
                    put("ok", true)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "httpRequest failed", t)
                JSONObject().apply {
                    put("requestId", requestId)
                    put("ok", false)
                    put("error", t.message ?: t.javaClass.simpleName)
                }
            }
            dispatchToWebView?.invoke("aregolandnative:http-response", result)
        }
    }

    private fun performHttpRequest(
        method: String,
        url: String,
        headersJson: String?,
        bodyB64: String?,
    ): JSONObject {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method.uppercase()
            conn.connectTimeout = 30_000
            conn.readTimeout = 120_000
            conn.instanceFollowRedirects = false

            if (!headersJson.isNullOrEmpty()) {
                val headers = JSONObject(headersJson)
                for (key in headers.keys()) {
                    conn.setRequestProperty(key, headers.getString(key))
                }
            }

            val body = if (!bodyB64.isNullOrEmpty()) Base64.decode(bodyB64, Base64.DEFAULT) else null
            if (body != null && body.isNotEmpty()) {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }

            val status = conn.responseCode
            val stream = if (status in 200..399) conn.inputStream else conn.errorStream
            val respBytes = stream?.use { readAllBytes(it) } ?: ByteArray(0)

            val respHeaders = JSONObject()
            for ((name, values) in conn.headerFields) {
                if (name != null && values != null && values.isNotEmpty()) {
                    respHeaders.put(name, values.last())
                }
            }

            return JSONObject().apply {
                put("status", status)
                put("headersJson", respHeaders.toString())
                put("bodyB64", Base64.encodeToString(respBytes, Base64.NO_WRAP))
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun readAllBytes(input: java.io.InputStream): ByteArray {
        val buffer = ByteArrayOutputStream()
        val chunk = ByteArray(16 * 1024)
        while (true) {
            val read = input.read(chunk)
            if (read < 0) break
            buffer.write(chunk, 0, read)
        }
        return buffer.toByteArray()
    }

    // ── Play-Integrity-API (Aufgabe 1261d) ────────────────────────────────────
    //
    // Holt ein Google-signiertes Token für die übergebene Nonce. Asynchron —
    // beim ersten Aufruf wird ein Refresh angestoßen; sobald das Token da ist,
    // landet es im Cache und der nächste Aufruf liefert es synchron. Der
    // Signaling-Server verifiziert das Token bei kritischen Aktionen.
    //
    // Result-JSON (siehe PlayIntegrityRequester):
    //   { ok:true, token:"…", ageMs: 12345 }       ← gecacht
    //   { ok:true, token:null, refreshing:true }   ← Refresh läuft, später
    //                                                 nochmal anfragen
    //   { ok:false, error:"<code>" }               ← Fehler

    @JavascriptInterface
    fun requestPlayIntegrityToken(nonceB64: String): String {
        return PlayIntegrityRequester.requestToken(ctx, nonceB64)
    }

    // ── Wetter-Widget (Aufgabe 1311) ─────────────────────────────────────────
    //
    // Die WebView speichert den aktiven Standort in localStorage — das Widget
    // (AppWidgetProvider) hat darauf keinen Zugriff. Diese Bruecke uebernimmt
    // den Hand-over in app-private SharedPreferences und triggert ein Update
    // aller installierten Widgets.
    //
    // JSON-Schema: { "name": "...", "latitude": 52.5, "longitude": 13.4,
    //                "timezone": "Europe/Berlin" }
    // Leerer/null-String entfernt den gespeicherten Standort.

    @JavascriptInterface
    fun setWeatherWidgetLocation(locationJson: String?) {
        try {
            WeatherWidgetProvider.saveLocation(ctx, locationJson)
        } catch (t: Throwable) {
            Log.w(TAG, "setWeatherWidgetLocation failed", t)
        }
    }

    /** Sofortiges Refresh aller installierten Wetter-Widgets (z. B. nach Pull-to-refresh im Web). */
    @JavascriptInterface
    fun refreshWeatherWidget() {
        try {
            WeatherWidgetProvider.requestUpdate(ctx)
        } catch (t: Throwable) {
            Log.w(TAG, "refreshWeatherWidget failed", t)
        }
    }

    /**
     * Play-Store-Deep-Link auf den eigenen App-Eintrag (Aufgabe 1261c).
     *
     * Bevorzugt `market://details?id=...` — oeffnet die Play-Store-App direkt.
     * Faellt auf die Web-URL zurueck, wenn die Play-Store-App nicht installiert
     * ist (z. B. Geraete ohne Google-Services, Custom-ROM). Debug-Builds tragen
     * den Suffix `.debug` im applicationId; fuer den Store-Link wird er
     * abgeschnitten, damit auch lokale Test-Installationen den Live-Eintrag
     * oeffnen koennen.
     *
     * Rueckgabe: true wenn ein Intent gestartet wurde.
     */
    @JavascriptInterface
    fun openPlayStore(): Boolean {
        val packageId = BuildConfig.APPLICATION_ID.removeSuffix(".debug")
        val marketUri = Uri.parse("market://details?id=$packageId")
        val webUri = Uri.parse("https://play.google.com/store/apps/details?id=$packageId")
        return try {
            val market = Intent(Intent.ACTION_VIEW, marketUri)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                ctx.startActivity(market)
                true
            } catch (_: ActivityNotFoundException) {
                val web = Intent(Intent.ACTION_VIEW, webUri)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(web)
                true
            }
        } catch (t: Throwable) {
            Log.w(TAG, "openPlayStore failed", t)
            false
        }
    }

    /**
     * Liefert den zuletzt bekannten FCM-Token. Stoesst zugleich einen
     * Refresh ueber FirebaseMessaging.token an — ein neues Token kommt
     * asynchron als 'aregolandnative:fcm-token-changed'-Event in die WebView
     * (ueber MainActivity-Broadcast-Listener).
     *
     * Gibt einen leeren String zurueck wenn FCM nicht konfiguriert ist
     * (kein google-services.json) oder noch kein Token verfuegbar.
     */
    @JavascriptInterface
    fun getFcmToken(): String {
        if (!BuildConfig.FCM_AVAILABLE) return ""
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful) {
                    val token = task.result
                    if (!token.isNullOrEmpty() && token != PushTokenStore.getToken(ctx)) {
                        PushTokenStore.setToken(ctx, token)
                        val intent = Intent(AregolandFirebaseMessagingService.ACTION_NEW_TOKEN)
                            .putExtra(AregolandFirebaseMessagingService.EXTRA_TOKEN, token)
                        LocalBroadcastManager.getInstance(ctx).sendBroadcast(intent)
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

    // ── Standard-Klingelton im Vordergrund (Aufgabe 440f) ────────────────────
    //
    // Spielt den ECHTEN Standard-Klingelton des Geraets geloopt ab — fuer das
    // In-App-Anruf-Banner, wenn die App offen ist. Gleicher Klang wie die
    // System-Anruf-Benachrichtigung im Hintergrund, kein synthetisierter
    // Eigenbau-Ton. stopRingtone() beendet ihn (annehmen/ablehnen/Timeout).

    @JavascriptInterface
    fun startRingtone() {
        try { RingtonePlayer.start(ctx) } catch (t: Throwable) { Log.w(TAG, "startRingtone failed", t) }
    }

    @JavascriptInterface
    fun stopRingtone() {
        try { RingtonePlayer.stop() } catch (t: Throwable) { Log.w(TAG, "stopRingtone failed", t) }
    }

    // ── Anrufer-Name am Sperrbildschirm/Benachrichtigung (Aufgabe 440y) ──────
    //
    // Die WebView löst den Anrufer-Namen REIN lokal auf (Kontakt/Profil, gleiche
    // Quelle wie das In-App-Banner) — er steht NIE im Push und läuft nie über
    // Firebase. Hier reicht die Hülle ihn an die System-Anruf-Benachrichtigung
    // UND (über LocalBroadcast) an das native Sperrbildschirm-Deckblatt in
    // MainActivity durch, damit dort steht, WER anruft, statt nur „Eingehender
    // Anruf". Greift nur, solange ein Anruf klingelt.

    @JavascriptInterface
    fun setIncomingCallerName(name: String) {
        if (name.isBlank()) return
        try {
            IncomingCallNotifier.updateCaller(ctx, name)
            LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                Intent(MainActivity.ACTION_CALL_CALLER_NAME)
                    .putExtra(MainActivity.EXTRA_CALLER_NAME, name)
            )
        } catch (t: Throwable) {
            Log.w(TAG, "setIncomingCallerName failed", t)
        }
    }

    // ── Nachrichten-Inhalt am Sperrbildschirm (Aufgabe 448aq) ────────────────
    //
    // Gegenstück zu setIncomingCallerName, aber für die Nachrichten-
    // Benachrichtigung. Die kurz geweckte WebView löst Absender-Namen und
    // Vorschau REIN LOKAL auf (Kontakt/Profil, gleiche Quelle wie das In-App-
    // Banner) — beides steht NIE im Push und läuft nie über Firebase. Hier
    // reicht die Hülle es an die bereits gezeigte generische Meldung nach. Nur
    // wenn der Nutzer die Chat-Vorschau bewusst hochgestellt hat (sonst kommen
    // leere Strings). Bei sichtbarer App No-Op — dort greift das In-App-Banner.

    // 448bx: chatId zusätzlich durchreichen — die Hülle merkt sie für den Tap auf
    // die Nachrichten-Benachrichtigung (öffnet exakt diesen Chat). Sie läuft nie
    // über Push/Firebase und steht nicht auf dem Sperrbildschirm. Web + Hülle
    // werden gemeinsam ausgeliefert und rufen immer mit 3 Argumenten; ein neuer
    // Web-Stand auf einer noch alten Hülle (2-Arg-Methode) fällt über das
    // try/catch in bridge.ts sauber zurück (kein Crash, nur kein Nachreichen).
    @JavascriptInterface
    fun setIncomingMessageContent(title: String, body: String, chatId: String) {
        try {
            if (MainActivity.isAppVisible.get()) return
            MessageNotifier.update(ctx, title, body, chatId)
        } catch (t: Throwable) {
            Log.w(TAG, "setIncomingMessageContent failed", t)
        }
    }

    // ── Anruf über dem Sperrbildschirm (Aufgabe 440am) ───────────────────────
    //
    // Ein bei gesperrtem Gerät angenommener Anruf läuft über dem Sperrbildschirm
    // (ohne Entsperren). Die WebView meldet der Hülle, wann ihr Anruf-Screen
    // wirklich sichtbar ist (native „Verbindung wird aufgebaut"-Abdeckung
    // entfernen) und wann der Anruf endet (Gerät wieder sperren). MainActivity
    // prüft selbst, ob der Anruf über dem Sperrbildschirm lief — auf entsperrtem
    // Gerät/im Browser ist beides ein No-Op.

    @JavascriptInterface
    fun notifyCallScreenVisible() {
        try {
            LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                Intent(MainActivity.ACTION_CALL_SCREEN_VISIBLE)
            )
        } catch (t: Throwable) {
            Log.w(TAG, "notifyCallScreenVisible failed", t)
        }
    }

    @JavascriptInterface
    fun notifyCallEnded() {
        try {
            LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                Intent(MainActivity.ACTION_CALL_ENDED)
            )
        } catch (t: Throwable) {
            Log.w(TAG, "notifyCallEnded failed", t)
        }
    }

    /**
     * 509a: Die WebView zeigt ihr eigenes In-App-Klingel-Banner. Ist die App im
     * Vordergrund (entsperrt), ist das der ALLEINIGE sichtbare Kanal — die native
     * System-Anruf-Benachrichtigung wegräumen, damit nicht Banner UND
     * Benachrichtigung doppelt klingeln (und nach dem Annehmen nicht weiterklingeln).
     * Den Sperrbildschirm-Schutz (508) prüft MainActivity (callOverLockscreen/
     * Keyguard); der Empfänger ist ohnehin nur im Vordergrund registriert.
     */
    @JavascriptInterface
    fun cancelIncomingCallNotification() {
        try {
            LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                Intent(MainActivity.ACTION_CALL_NOTIFICATION_CANCEL)
            )
        } catch (t: Throwable) {
            Log.w(TAG, "cancelIncomingCallNotification failed", t)
        }
    }

    // ── Ruhezeiten / „Nicht stören" (Aufgabe 446f) ───────────────────────────
    //
    // Die WebView spiegelt die aktuell scharfen Ruhezeit-Fenster hierher in
    // app-private SharedPreferences (QuietHoursStore). Der FCM-Dienst prüft beim
    // Eintreffen eines Nachrichten-Wecksignals, ob gerade eine Ruhezeit greift,
    // und unterdrückt dann die Benachrichtigung am gesperrten Gerät. Inhaltsfrei
    // — nur Zeitfenster + Wochentage, keine Kontakte.

    @JavascriptInterface
    fun setQuietHours(windowsJson: String?) {
        try {
            QuietHoursStore.save(ctx, windowsJson)
        } catch (t: Throwable) {
            Log.w(TAG, "setQuietHours failed", t)
        }
    }

    // ── Master-Schalter der Benachrichtigungen (Aufgabe 448aj) ───────────────
    //
    // Die WebView spiegelt push/messages/calls/sounds hierher in app-private
    // SharedPreferences (NotifPrefsStore). Der FCM-Dienst liest sie, bevor er am
    // gesperrten/geschlossenen Gerät eine Anruf-/Nachrichten-Benachrichtigung
    // zeigt — so wirken die Ein/Aus-Schalter wirklich auch ohne lebende WebView.
    // Inhaltsfrei — nur vier Wahr/Falsch-Werte, keine Kontakte.

    @JavascriptInterface
    fun setNotifPrefs(prefsJson: String?) {
        try {
            NotifPrefsStore.save(ctx, prefsJson)
        } catch (t: Throwable) {
            Log.w(TAG, "setNotifPrefs failed", t)
        }
    }

    // ── Hardware-Keystore (Aufgabe 1074b) ────────────────────────────────────
    //
    // ECDSA-P-256-Schluessel im AndroidKeyStore — der private Teil verlaesst die
    // sichere Hardware (StrongBox/TEE) niemals. Sign-Aufrufe sind synchron, weil
    // wir setUserAuthenticationRequired(false) setzen — die App ist ein
    // Service-Layer, jede signierte Operation soll ohne Biometric-Prompt laufen.
    // setUnlockedDeviceRequired(true) verhindert Sign-Operationen am gesperrten
    // Geraet (Diebstahl-Schutz). Ergebnis ist eine raw IEEE-P1363-Signatur (64 B
    // r||s) als Base64 — drop-in-kompatibel zum bestehenden WebCrypto-Pfad,
    // damit der Server-Verifier (ECDSA SHA-256 ueber JWK) ohne Sonderfall greift.

    @JavascriptInterface
    fun hasHardwareKey(alias: String): Boolean {
        if (alias.isEmpty()) return false
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            ks.containsAlias(alias)
        } catch (t: Throwable) {
            Log.w(TAG, "hasHardwareKey failed", t); false
        }
    }

    @JavascriptInterface
    fun deleteHardwareKey(alias: String): Boolean {
        if (alias.isEmpty()) return false
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            if (ks.containsAlias(alias)) {
                ks.deleteEntry(alias); true
            } else false
        } catch (t: Throwable) {
            Log.w(TAG, "deleteHardwareKey failed", t); false
        }
    }

    /**
     * Legt einen neuen ECDSA-P-256-Schluessel im AndroidKeyStore an.
     *
     * Result-JSON: { ok: true, publicKeyJwk, securityLevel, attestation? }
     *  - publicKeyJwk: { kty:"EC", crv:"P-256", x, y } (Base64URL)
     *  - securityLevel: "STRONGBOX" | "TEE" | "SOFTWARE" | "UNKNOWN"
     *  - attestation: Base64URL des Leaf-Cert-DER (Android-Key-Attestation,
     *    enthaelt OID 1.3.6.1.4.1.11129.2.1.17). Optional — fehlt wenn der
     *    Hersteller keine Attestation-Chain liefert.
     *
     * Fehler: { ok:false, error:"<klassenname>" }.
     */
    @JavascriptInterface
    fun generateHardwareKey(alias: String, attestationChallengeB64: String): String {
        if (alias.isEmpty()) return errorJson("invalid_alias")
        return try {
            val challenge = decodeBase64Loose(attestationChallengeB64)
            val (kp, securityLevel) = generateKeyPair(alias, challenge)
            val pub = kp.public as ECPublicKey
            val publicKeyJwk = ecPublicKeyToJwk(pub)

            val attestation = try {
                val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
                val chain = ks.getCertificateChain(alias)
                val leaf = chain?.firstOrNull() as? X509Certificate
                leaf?.encoded?.let { base64UrlEncode(it) }
            } catch (t: Throwable) {
                Log.w(TAG, "attestation chain extract failed", t); null
            }

            JSONObject().apply {
                put("ok", true)
                put("publicKeyJwk", publicKeyJwk)
                put("securityLevel", securityLevel)
                if (attestation != null) put("attestation", attestation)
            }.toString()
        } catch (t: Throwable) {
            Log.w(TAG, "generateHardwareKey failed", t)
            errorJson(t.javaClass.simpleName)
        }
    }

    /**
     * Signiert UTF-8-Bytes (Base64-encoded auf der JS-Grenze) mit dem
     * Hardware-Schluessel.
     *
     * Result-JSON: { ok:true, signatureBase64 } — raw IEEE-P1363 r||s, 64 B,
     * Standard-Base64 ohne URL-Safe.
     */
    @JavascriptInterface
    fun signWithHardwareKey(alias: String, dataB64: String): String {
        if (alias.isEmpty()) return errorJson("invalid_alias")
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            val key = ks.getKey(alias, null) as? PrivateKey ?: return errorJson("alias_not_found")
            val data = decodeBase64Loose(dataB64)
            val der = Signature.getInstance("SHA256withECDSA").run {
                initSign(key); update(data); sign()
            }
            val raw = derToRawP256(der) ?: return errorJson("der_decode_failed")
            JSONObject().apply {
                put("ok", true)
                put("signatureBase64", Base64.encodeToString(raw, Base64.NO_WRAP))
            }.toString()
        } catch (t: Throwable) {
            Log.w(TAG, "signWithHardwareKey failed", t)
            errorJson(t.javaClass.simpleName)
        }
    }

    private fun generateKeyPair(alias: String, challenge: ByteArray): Pair<KeyPair, String> {
        fun newSpecBuilder(): KeyGenParameterSpec.Builder {
            val b = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                b.setUnlockedDeviceRequired(true)
            }
            if (challenge.isNotEmpty()) {
                b.setAttestationChallenge(challenge)
            }
            return b
        }

        fun build(spec: KeyGenParameterSpec): KeyPair {
            val gen = KeyPairGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_EC, KEYSTORE_PROVIDER
            )
            gen.initialize(spec)
            return gen.generateKeyPair()
        }

        // 1) Versuch: StrongBox (hardware-isoliertes Sicherheitselement, API >= 28).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val kp = build(newSpecBuilder().setIsStrongBoxBacked(true).build())
                Log.i(TAG, "Hardware-Key in StrongBox angelegt: $alias")
                return kp to "STRONGBOX"
            } catch (e: StrongBoxUnavailableException) {
                Log.i(TAG, "StrongBox nicht verfuegbar, fallback auf TEE")
            } catch (t: Throwable) {
                // Manche Hersteller melden StrongBox falsch — sauberen Fallback erzwingen.
                Log.w(TAG, "StrongBox-Pfad fehlgeschlagen, fallback auf TEE", t)
                try {
                    val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
                    if (ks.containsAlias(alias)) ks.deleteEntry(alias)
                } catch (_: Throwable) {}
            }
        }

        val kp = build(newSpecBuilder().build())
        val level = detectSecurityLevel(kp.private)
        Log.i(TAG, "Hardware-Key in $level angelegt: $alias")
        return kp to level
    }

    private fun detectSecurityLevel(privateKey: PrivateKey): String {
        return try {
            val factory = KeyFactory.getInstance(privateKey.algorithm, KEYSTORE_PROVIDER)
            val info = factory.getKeySpec(privateKey, KeyInfo::class.java) as KeyInfo
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                when (info.securityLevel) {
                    KeyProperties.SECURITY_LEVEL_STRONGBOX -> "STRONGBOX"
                    KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "TEE"
                    KeyProperties.SECURITY_LEVEL_SOFTWARE -> "SOFTWARE"
                    else -> "UNKNOWN"
                }
            } else {
                @Suppress("DEPRECATION")
                if (info.isInsideSecureHardware) "TEE" else "SOFTWARE"
            }
        } catch (t: Throwable) {
            Log.w(TAG, "detectSecurityLevel failed", t)
            "UNKNOWN"
        }
    }

    private fun ecPublicKeyToJwk(pub: ECPublicKey): JSONObject {
        val x = bigIntegerToFixed32(pub.w.affineX)
        val y = bigIntegerToFixed32(pub.w.affineY)
        return JSONObject().apply {
            put("kty", "EC")
            put("crv", "P-256")
            put("x", base64UrlEncode(x))
            put("y", base64UrlEncode(y))
        }
    }

    private fun bigIntegerToFixed32(n: BigInteger): ByteArray {
        var bytes = n.toByteArray()
        // Zwei-Komplement-Vorzeichenbyte abschneiden (BigInteger.toByteArray fuegt es ein
        // wenn das hoechstwertige Bit gesetzt ist).
        if (bytes.size == 33 && bytes[0] == 0.toByte()) {
            bytes = bytes.copyOfRange(1, 33)
        }
        if (bytes.size > 32) {
            throw IllegalStateException("EC-Koordinate > 32 Bytes (${bytes.size})")
        }
        if (bytes.size == 32) return bytes
        val padded = ByteArray(32)
        System.arraycopy(bytes, 0, padded, 32 - bytes.size, bytes.size)
        return padded
    }

    /**
     * DER-encoded ECDSA-Signatur → IEEE-P1363 raw r||s, 64 Byte (P-256).
     * Format: 0x30 totalLen (0x02 rLen R) (0x02 sLen S).
     */
    private fun derToRawP256(der: ByteArray): ByteArray? {
        return try {
            if (der.size < 8 || der[0] != 0x30.toByte()) return null
            var p = 1
            val first = der[p].toInt() and 0xff
            p++
            if (first and 0x80 != 0) p += first and 0x7f
            if (p >= der.size || der[p] != 0x02.toByte()) return null
            p++
            val rLen = der[p].toInt() and 0xff
            p++
            if (p + rLen > der.size) return null
            val r = der.copyOfRange(p, p + rLen)
            p += rLen
            if (p >= der.size || der[p] != 0x02.toByte()) return null
            p++
            val sLen = der[p].toInt() and 0xff
            p++
            if (p + sLen > der.size) return null
            val s = der.copyOfRange(p, p + sLen)
            val rFixed = bigIntegerToFixed32(BigInteger(1, r))
            val sFixed = bigIntegerToFixed32(BigInteger(1, s))
            rFixed + sFixed
        } catch (t: Throwable) {
            Log.w(TAG, "derToRawP256 failed", t)
            null
        }
    }

    private fun decodeBase64Loose(s: String): ByteArray {
        if (s.isEmpty()) return ByteArray(0)
        return try {
            Base64.decode(s, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        } catch (_: Throwable) {
            Base64.decode(s, Base64.DEFAULT)
        }
    }

    private fun base64UrlEncode(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    private fun errorJson(code: String): String =
        JSONObject().apply { put("ok", false); put("error", code) }.toString()

    companion object {
        private const val TAG = "AregoNativeBridge"
        const val NAME = "AregoNative"
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    }
}
