package eu.aregoland.plugin.nativebridge.passkey

import java.io.File
import java.security.Signature

/**
 * The checker of the Android authenticator (597cw) — against the REAL
 * [PasskeyAuthenticator], no framework (same reason as `AutofillLogicCheck`).
 *
 * The vectors (`src/test/resources/passkey-vectors.txt`) were made by the app's
 * `webauthn.ts` and node's crypto, and `tests/passkeys.smoke.mjs` holds the app
 * to the same file — so a passkey made on the phone is byte for byte what the
 * extension signs with on the PC:
 *
 * * the authenticator data at creation and sign-in (flags UP·UV·BE·BS, AT,
 *   counter 0, AAGUID 0, credential id, COSE key) and the attestation object;
 * * the clientDataJSON a browser makes;
 * * a signature made by node verifies with the key's public part here, and one
 *   made here verifies — and not for other data;
 * * the rpId rule, case by case;
 * * base64url both ways, a fresh key is 32-byte coordinates.
 *
 * Run: `./gradlew :tauri-plugin-aregolandnative:pruefePasskeyLogik`
 * (called by the release build in `desktop/android-release.sh` and the seat build).
 */
object PasskeyLogicCheck {
    private var failed = 0

    private fun check(what: String, actual: Any?, expected: Any?) {
        if (actual == expected) {
            println("OK $what")
        } else {
            System.err.println("X $what\n  expected: $expected\n  got: $actual")
            failed++
        }
    }

    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
    private fun unhex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    @JvmStatic
    fun main(args: Array<String>) {
        val lines = File(args.firstOrNull() ?: "src/test/resources/passkey-vectors.txt").readLines()
            .filter { it.isNotBlank() && !it.startsWith("#") }
        val v = lines.filter { !it.startsWith("rule=") }.associate { it.substringBefore('=') to it.substringAfter('=') }
        val key = PasskeyAuthenticator.Jwk(v.getValue("d"), v.getValue("x"), v.getValue("y"))
        val rpId = v.getValue("rpId")
        val credId = PasskeyAuthenticator.fromB64url(v.getValue("credentialId"))

        // ── base64url ───────────────────────────────────────────────────────
        check("base64url round trip", PasskeyAuthenticator.toB64url(credId), v.getValue("credentialId"))
        check("base64url of 1, 2, 3 bytes", listOf(byteArrayOf(-1), byteArrayOf(-1, 0), byteArrayOf(-1, 0, 1)).map { PasskeyAuthenticator.toB64url(it) }, listOf("_w", "_wA", "_wAB"))
        check("standard Base64 with padding is read too", PasskeyAuthenticator.fromB64url("/wA=").toList(), byteArrayOf(-1, 0).toList())

        // ── creation ────────────────────────────────────────────────────────
        val (authData, attestation) = PasskeyAuthenticator.attestation(rpId, credId, key, true)
        check("creation authData = webauthn.ts", hex(authData), v.getValue("createAuthData"))
        check("attestation object = webauthn.ts", hex(attestation), v.getValue("attestationObject"))

        // ── sign-in ─────────────────────────────────────────────────────────
        check("sign-in authData = webauthn.ts", hex(PasskeyAuthenticator.authenticatorData(rpId, PasskeyAuthenticator.flags(true))), v.getValue("getAuthData"))
        check("without verification UV stays off", hex(PasskeyAuthenticator.authenticatorData(rpId, PasskeyAuthenticator.flags(false))), v.getValue("getAuthDataNoUv"))
        val challenge = v.getValue("challenge")
        val origin = v.getValue("origin")
        val clientData = PasskeyAuthenticator.clientDataJSON("webauthn.get", challenge, origin)
        check("clientDataJSON get = webauthn.ts", hex(clientData), v.getValue("clientDataGet"))
        check("clientDataJSON create = webauthn.ts", hex(PasskeyAuthenticator.clientDataJSON("webauthn.create", challenge, origin)), v.getValue("clientDataCreate"))

        val pub = PasskeyAuthenticator.publicKey(key.x, key.y)
        fun verifies(data: ByteArray, sig: ByteArray): Boolean = Signature.getInstance("SHA256withECDSA").run {
            initVerify(pub)
            update(data)
            verify(sig)
        }
        val hash = PasskeyAuthenticator.sha256(clientData)
        val getAuth = unhex(v.getValue("getAuthData"))
        check("node's signature verifies here", verifies(getAuth + hash, unhex(v.getValue("nodeSignature"))), true)
        val (ad, sig) = PasskeyAuthenticator.assertion(rpId, key, hash, true)
        check("our signature verifies over authData | hash", verifies(ad + hash, sig), true)
        check("and not for another challenge", verifies(ad + PasskeyAuthenticator.sha256(byteArrayOf(9)), sig), false)
        check("the signature is DER (SEQUENCE)", sig[0].toInt() and 0xff, 0x30)

        // ── a fresh key ─────────────────────────────────────────────────────
        val fresh = PasskeyAuthenticator.newKey()
        check("fresh key: 32-byte coordinates", listOf(fresh.d, fresh.x, fresh.y).map { PasskeyAuthenticator.fromB64url(it).size }, listOf(32, 32, 32))
        val (freshAd, freshSig) = PasskeyAuthenticator.assertion(rpId, fresh, hash, true)
        check("fresh key signs and verifies", Signature.getInstance("SHA256withECDSA").run {
            initVerify(PasskeyAuthenticator.publicKey(fresh.x, fresh.y)); update(freshAd + hash); verify(freshSig)
        }, true)
        check("fresh credential id: 16 bytes", PasskeyAuthenticator.newCredentialId().size, 16)

        // ── the rpId rule ───────────────────────────────────────────────────
        for (line in lines.filter { it.startsWith("rule=") }) {
            val (want, rp, host) = line.removePrefix("rule=").split(' ')
            check("rpId $rp on $host", if (PasskeyAuthenticator.rpIdAllowed(rp, host)) "ok" else "no", want)
        }
        check("origin host of https", PasskeyAuthenticator.originHost("https://Login.GitHub.com:443"), "login.github.com")
        check("no origin host for http", PasskeyAuthenticator.originHost("http://github.com"), null)

        if (failed > 0) {
            System.err.println("$failed passkey check(s) failed")
            kotlin.system.exitProcess(1)
        }
        println("passkey logic: all green")
    }
}
