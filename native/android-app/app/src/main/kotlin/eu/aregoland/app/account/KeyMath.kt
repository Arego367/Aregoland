package eu.aregoland.app.account

import java.math.BigInteger
import java.security.MessageDigest

/**
 * The plain arithmetic around the device key (card 0 App Module.md 0.135,
 * „The device key"; cover 4476e): no key store, no Android class, so the JVM
 * tests run it as it runs on the phone.
 *
 *  * the public key as the JWK the web and the server read — members in the
 *    order `kty, crv, x, y`, coordinates 32 bytes base64url without padding
 *    (the Tauri plugin's `ecPublicKeyToJwk`, the core's `canonical_public_jwk`);
 *  * the device id: the first 12 bytes of SHA-256 over the uncompressed point
 *    `04‖x‖y`, lower-case hex (TS `deriveDeviceIdFromJwk`, core
 *    `formats::account::device_id`; vector `account-core.json` `deviceIds`);
 *  * a DER ECDSA signature as the raw IEEE-P1363 `r‖s` (64 bytes) the server
 *    verifies, base64 with padding (TS `signData`).
 *
 * Base64 is written here because `java.util.Base64` needs Android 8 and the
 * app runs from Android 7 (minSdk 24).
 */
object KeyMath {
    const val DEVICE_ID_BYTES = 12

    fun jwkText(x: ByteArray, y: ByteArray): String =
        "{\"kty\":\"EC\",\"crv\":\"P-256\",\"x\":\"${b64url(fixed32(x))}\",\"y\":\"${b64url(fixed32(y))}\"}"

    fun deviceId(x: ByteArray, y: ByteArray): String {
        val point = byteArrayOf(4) + fixed32(x) + fixed32(y)
        val hash = MessageDigest.getInstance("SHA-256").digest(point)
        return hash.copyOf(DEVICE_ID_BYTES).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    /** A coordinate or a signature half as exactly 32 bytes (sign byte cut, short ones padded). */
    fun fixed32(n: ByteArray): ByteArray {
        var b = BigInteger(1, n).toByteArray()
        if (b.size == 33 && b[0] == 0.toByte()) b = b.copyOfRange(1, 33)
        require(b.size <= 32) { "more than 32 bytes (${b.size})" }
        return ByteArray(32 - b.size) + b
    }

    /** DER `SEQUENCE { INTEGER r, INTEGER s }` → `r‖s`; null when it is no such DER. */
    fun derToRaw(der: ByteArray): ByteArray? {
        fun at(i: Int) = der[i].toInt() and 0xff
        try {
            if (der.size < 8 || at(0) != 0x30) return null
            var p = 1
            val len = at(p++)
            if (len and 0x80 != 0) p += len and 0x7f
            if (at(p++) != 0x02) return null
            val rLen = at(p++)
            val r = der.copyOfRange(p, p + rLen)
            p += rLen
            if (at(p++) != 0x02) return null
            val sLen = at(p++)
            if (p + sLen != der.size) return null
            val s = der.copyOfRange(p, p + sLen)
            return fixed32(r) + fixed32(s)
        } catch (_: IndexOutOfBoundsException) {
            return null
        } catch (_: IllegalArgumentException) {
            return null
        }
    }

    private const val STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private const val URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    fun b64(bytes: ByteArray): String = encode(bytes, STD, pad = true)

    fun b64url(bytes: ByteArray): String = encode(bytes, URL, pad = false)

    private fun encode(bytes: ByteArray, alphabet: String, pad: Boolean): String {
        val out = StringBuilder((bytes.size + 2) / 3 * 4)
        var i = 0
        while (i < bytes.size) {
            val n = bytes.size - i
            val b0 = bytes[i].toInt() and 0xff
            val b1 = if (n > 1) bytes[i + 1].toInt() and 0xff else 0
            val b2 = if (n > 2) bytes[i + 2].toInt() and 0xff else 0
            out.append(alphabet[b0 shr 2])
            out.append(alphabet[((b0 and 3) shl 4) or (b1 shr 4)])
            if (n > 1) out.append(alphabet[((b1 and 15) shl 2) or (b2 shr 6)]) else if (pad) out.append('=')
            if (n > 2) out.append(alphabet[b2 and 63]) else if (pad) out.append('=')
            i += 3
        }
        return out.toString()
    }

    /** base64 or base64url, with or without padding. */
    fun unb64(text: String): ByteArray {
        val clean = text.trimEnd('=').replace('-', '+').replace('_', '/')
        val out = java.io.ByteArrayOutputStream(clean.length * 3 / 4)
        var acc = 0
        var bits = 0
        for (c in clean) {
            val v = STD.indexOf(c)
            require(v >= 0) { "not base64: '$c'" }
            acc = (acc shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out.write((acc shr bits) and 0xff)
            }
        }
        return out.toByteArray()
    }
}
