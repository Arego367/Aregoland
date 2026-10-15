package eu.aregoland.plugin.nativebridge.autofill

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * One-time codes for the autofill service (597j) — the same RFC 4226/6238
 * arithmetic as `src/app/lib/passwords/totp.ts`, because the service runs
 * outside the WebView and has to compute the code itself. Pure JVM (no Android
 * class), so `AutofillLogicCheck` holds it to the RFC test vectors.
 */
object AutofillTotp {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

    /** Base32 as the vault stores it (canonical, no padding); `null` for anything else. */
    fun base32Decode(text: String): ByteArray? {
        val clean = text.replace(" ", "").replace("-", "").trimEnd('=').uppercase()
        if (clean.isEmpty()) return null
        val out = ByteArray(clean.length * 5 / 8)
        var acc = 0
        var bits = 0
        var o = 0
        for (ch in clean) {
            val v = ALPHABET.indexOf(ch)
            if (v < 0) return null
            acc = (acc shl 5) or v
            bits += 5
            if (bits >= 8) {
                bits -= 8
                out[o++] = ((acc ushr bits) and 0xff).toByte()
                acc = acc and ((1 shl bits) - 1)
            }
        }
        return out
    }

    private fun macName(algorithm: String): String = when (algorithm) {
        "SHA256" -> "HmacSHA256"
        "SHA512" -> "HmacSHA512"
        else -> "HmacSHA1"
    }

    fun hotp(secret: ByteArray, counter: Long, digits: Int, algorithm: String): String {
        val name = macName(algorithm)
        val mac = Mac.getInstance(name)
        mac.init(SecretKeySpec(secret, name))
        val msg = ByteArray(8) { i -> (counter ushr (8 * (7 - i))).toByte() }
        val h = mac.doFinal(msg)
        val o = h[h.size - 1].toInt() and 0x0f
        val bin = ((h[o].toInt() and 0x7f) shl 24) or
            ((h[o + 1].toInt() and 0xff) shl 16) or
            ((h[o + 2].toInt() and 0xff) shl 8) or
            (h[o + 3].toInt() and 0xff)
        var mod = 1
        repeat(digits) { mod *= 10 }
        return (bin % mod).toString().padStart(digits, '0')
    }

    /** The code valid at `timeMs`; `null` when the key does not decode. */
    fun totp(secretBase32: String, timeMs: Long, period: Int, digits: Int, algorithm: String): String? {
        val secret = base32Decode(secretBase32) ?: return null
        if (secret.isEmpty() || period <= 0) return null
        return hotp(secret, timeMs / 1000 / period, digits, algorithm)
    }
}
