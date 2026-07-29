package eu.aregoland.plugin.nativebridge

import android.util.Base64
import android.util.Log
import java.security.MessageDigest

/**
 * Kurzlebige Zufalls-Kennung für Anruf-Weckrufe (Deckblatt 905 Schritt A).
 *
 * PROBLEM: Der Anruf-Push trug die Anruf-Raum-ID im Klartext (`room` = beide
 * Arego-IDs, sortiert und mit `:` verbunden). FCM-Datenfelder sind NICHT
 * Ende-zu-Ende verschlüsselt — Google las damit bei jedem Anruf-Weckruf mit,
 * WER WEN anruft, mit eigenem Zeitstempel.
 *
 * LÖSUNG: Statt `room` reisen zwei kurzlebige Zufallswerte mit:
 *   • `rn` — frischer Zufalls-Wert (Nonce), vom Vermittler pro Push neu gewürfelt.
 *   • `rt` — SHA-256(rn ‖ 0x00 ‖ room), auf 16 Byte gekürzt, base64url.
 * Für den Push-Vermittler ist das jedes Mal ein anderes, bedeutungsloses Paar —
 * selbst Klingeln und Rücknahme desselben Anrufs sehen unverwandt aus. Dieses
 * Gerät findet seinen Raum wieder, indem es `rt` gegen die Räume nachrechnet, die
 * es ohnehin kennt (die von der WebView gespiegelte Anruf-Liste, siehe
 * [CallContactsStore]).
 *
 * KEIN Server-Speicher (eiserne Regel): der Vermittler merkt sich keine Zuordnung
 * — er würfelt `rn`, rechnet `rt` und vergisst beides sofort.
 *
 * Gegenstücke: `blindCallRoom` in `signaling-server/server.js` (Sender) und
 * `src/app/lib/signal/call-room-token.ts` (WebView). Alle drei müssen dasselbe
 * rechnen — Referenz-Vektor siehe [tag].
 */
object CallRoomToken {
    private const val TAG = "AregoCallRoomToken"
    private const val TAG_BYTES = 16

    /**
     * Rechnet die Kennung für einen KONKRETEN Raum nach.
     *
     * Trennzeichen ist ein Null-Byte, das weder in einer Arego-ID noch in einem
     * base64url-Nonce vorkommt — so lässt sich die Grenze zwischen Nonce und Raum
     * nicht verschieben.
     *
     * Referenz-Vektor (muss in allen drei Umsetzungen gleich herauskommen):
     * nonce `Tk9OQ0UtMTIzNA`, room `aaaa1111:bbbb2222` → `Y5wB74qehsHvnU5mbJ9UqQ`.
     */
    fun tag(nonce: String, room: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("$nonce\u0000$room".toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(
            digest.copyOf(TAG_BYTES),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
    }

    /**
     * Löst eine Kennung gegen die Räume auf, die dieses Gerät ohnehin kennt.
     *
     * @return der passende Raum, oder null wenn keiner passt (dann gehört der
     *   Weckruf zu niemandem, den dieses Gerät kennt).
     */
    fun resolve(nonce: String?, expected: String?, candidates: Iterable<String>): String? {
        if (nonce.isNullOrEmpty() || expected.isNullOrEmpty()) return null
        return try {
            candidates.firstOrNull { it.isNotEmpty() && tag(nonce, it) == expected }
        } catch (t: Throwable) {
            // Ohne SHA-256 wäre das Gerät sowieso verloren — nie den Anruf-Pfad
            // an einer Krypto-Ausnahme sterben lassen.
            Log.w(TAG, "resolve failed", t)
            null
        }
    }
}
