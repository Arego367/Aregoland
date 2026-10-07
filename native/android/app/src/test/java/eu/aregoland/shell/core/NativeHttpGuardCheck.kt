package eu.aregoland.shell.core

import java.net.InetAddress
import java.net.URL

/**
 * 3041n (Tages-Review 3040, T6): the target and redirect guard of
 * `native_http_request` (2941cm, 2941co) — checked against the REAL
 * [NativeHttp] companion functions, not a rebuild of them.
 *
 * WITHOUT a test framework, on purpose and for the same reason as the plugin's
 * `ReminderDueLogicCheck`: JUnit is nowhere in the tree; taking it in would be
 * a new third-party dependency and a download in the middle of the build. A
 * `main` counts what went wrong and exits non-zero — the build turns red.
 *
 * Holds:
 *  - headersForHop: the same origin keeps Authorization/Cookie/
 *    Proxy-Authorization; another host, port or protocol loses them (and only
 *    them); https → http is refused outright.
 *  - checkTarget: http(s) only, never localhost, never a name of which ANY
 *    resolved address is refused (the rebinding trick); a private LAN host (a
 *    NAS) stays allowed. No real lookup — the resolver is handed in.
 *  - ipRefused: loopback, link-local (cloud metadata), any, multicast,
 *    broadcast.
 *  - responseTooLarge: the 256 MiB cap, exact at the edge, without overflow.
 *
 * In the `test` source set — it does not go into the APK.
 *
 * Run: `gradle -p native/android :app:checkNativeHttpGuard`
 * (native/android/build-shell.sh runs it before `assembleDebug`).
 */
object NativeHttpGuardCheck {

    private var failures = 0

    private fun check(what: String, actual: Any?, expected: Any?) {
        if (actual == expected) {
            println("OK $what")
        } else {
            System.err.println("X $what\n  expected: $expected\n  got:      $actual")
            failures++
        }
    }

    /** The CommandError message of the block, or null when it went through. */
    private fun refusal(block: () -> Unit): String? =
        try {
            block()
            null
        } catch (e: CommandError) {
            e.message ?: ""
        }

    /** A literal address — no DNS lookup for a literal. */
    private fun ip(literal: String): InetAddress = InetAddress.getByName(literal)

    private fun resolverOf(vararg addrs: String): (String) -> Array<InetAddress> =
        { _ -> addrs.map { ip(it) }.toTypedArray() }

    @JvmStatic
    fun main(args: Array<String>) {
        val creds = mapOf(
            "Authorization" to "Basic dXNlcjpwYXNz",
            "cookie" to "s=1",
            "Proxy-Authorization" to "Basic eA==",
            "Content-Type" to "application/octet-stream",
            "x-amz-date" to "20261008T000000Z",
        )
        val plain = setOf("Content-Type", "x-amz-date")

        // ── headersForHop ──────────────────────────────────────────────────
        check(
            "same origin keeps every header",
            NativeHttp.headersForHop(URL("https://dav.example/a"), URL("https://dav.example/b"), creds),
            creds,
        )
        check(
            "same origin: the default port and an explicit :443 are one origin",
            NativeHttp.headersForHop(URL("https://dav.example:443/a"), URL("https://dav.example/b"), creds),
            creds,
        )
        check(
            "same origin: the host compares without case",
            NativeHttp.headersForHop(URL("https://DAV.example/a"), URL("https://dav.example/b"), creds),
            creds,
        )
        check(
            "another host loses Authorization, Cookie and Proxy-Authorization — and only them",
            NativeHttp.headersForHop(URL("https://dav.example/a"), URL("https://cdn.example/b"), creds).keys,
            plain,
        )
        check(
            "another port is another origin",
            NativeHttp.headersForHop(URL("https://dav.example/a"), URL("https://dav.example:8443/b"), creds).keys,
            plain,
        )
        check(
            "http → https (another protocol) is another origin",
            NativeHttp.headersForHop(URL("http://nas.local/a"), URL("https://nas.local/b"), creds).keys,
            plain,
        )
        check(
            "http → http on the same host keeps them",
            NativeHttp.headersForHop(URL("http://nas.local/a"), URL("http://nas.local/b"), creds),
            creds,
        )
        check(
            "https → http is refused",
            refusal { NativeHttp.headersForHop(URL("https://dav.example/a"), URL("http://dav.example/b"), creds) }
                ?.startsWith("request_failed: redirect from https to http refused"),
            true,
        )

        // ── checkTarget ────────────────────────────────────────────────────
        val publicHost = resolverOf("93.184.216.34")
        check("a public host passes", refusal { NativeHttp.checkTarget(URL("https://dav.example/x"), publicHost) }, null)
        check(
            "a private LAN host (a NAS) passes",
            refusal { NativeHttp.checkTarget(URL("http://nas.local/x"), resolverOf("192.168.1.10", "10.0.0.5")) },
            null,
        )
        check(
            "another scheme is refused",
            refusal { NativeHttp.checkTarget(URL("ftp://dav.example/x"), publicHost) },
            "bad_url: scheme ftp",
        )
        var asked = 0
        val counting: (String) -> Array<InetAddress> = { _ -> asked++; arrayOf(ip("93.184.216.34")) }
        for (host in listOf("localhost", "LOCALHOST", "app.localhost", "localhost.")) {
            check(
                "$host is refused before any lookup",
                refusal { NativeHttp.checkTarget(URL("http://$host/x"), counting) }?.startsWith("target_not_allowed"),
                true,
            )
        }
        check("… no lookup was made for them", asked, 0)
        for (addr in listOf("127.0.0.1", "169.254.169.254", "0.0.0.0", "255.255.255.255", "224.0.0.1", "::1", "fe80::1")) {
            check(
                "a name resolving to $addr is refused",
                refusal { NativeHttp.checkTarget(URL("https://evil.example/x"), resolverOf(addr)) },
                "target_not_allowed: evil.example",
            )
        }
        check(
            "one refused address among public ones is enough (rebinding)",
            refusal { NativeHttp.checkTarget(URL("https://evil.example/x"), resolverOf("93.184.216.34", "127.0.0.1")) },
            "target_not_allowed: evil.example",
        )
        check(
            "an IPv6 literal host is looked at without its brackets",
            refusal { NativeHttp.checkTarget(URL("http://[::1]/x")) },
            "target_not_allowed: ::1",
        )
        check(
            "no address → refused",
            refusal { NativeHttp.checkTarget(URL("https://void.example/x")) { _ -> emptyArray() } },
            "request_failed: no address for void.example",
        )
        check(
            "a failed lookup → refused, not let through",
            refusal { NativeHttp.checkTarget(URL("https://void.example/x")) { _ -> throw java.net.UnknownHostException("void.example") } }
                ?.startsWith("request_failed: UnknownHostException"),
            true,
        )

        // ── ipRefused ──────────────────────────────────────────────────────
        check("ipRefused: 8.8.8.8 is allowed", NativeHttp.ipRefused(ip("8.8.8.8")), false)
        check("ipRefused: 192.168.0.1 is allowed (LAN)", NativeHttp.ipRefused(ip("192.168.0.1")), false)
        check("ipRefused: 2001:db8::1 is allowed", NativeHttp.ipRefused(ip("2001:db8::1")), false)
        check("ipRefused: ::ffff:127.0.0.1 (mapped) is refused", NativeHttp.ipRefused(ip("::ffff:127.0.0.1")), true)

        // ── responseTooLarge ───────────────────────────────────────────────
        val max = NativeHttp.RESPONSE_MAX_BYTES
        check("256 MiB is the cap", max, 256L * 1024 * 1024)
        check("exactly the cap in one piece passes", NativeHttp.responseTooLarge(0L, max), false)
        check("one byte over in one piece is refused", NativeHttp.responseTooLarge(0L, max + 1), true)
        check("filling up to the cap passes", NativeHttp.responseTooLarge(max - 10, 10L), false)
        check("one byte past the cap is refused", NativeHttp.responseTooLarge(max - 10, 11L), true)
        check("a huge stated length does not overflow into a pass", NativeHttp.responseTooLarge(max, Long.MAX_VALUE), true)

        if (failures > 0) {
            System.err.println("\n$failures check(s) FAILED")
            kotlin.system.exitProcess(1)
        }
        println("\nNativeHttp guard: all checks passed")
    }
}
