import Foundation

/// `native_http_request` (contract 0.91, card 0.14): how the embedded page
/// reaches the backend at all — from the local origin every backend call is
/// cross-origin, and the page's fetch wrapper sends it through here instead.
/// Also the path of the S3 backup transfer.
///
/// Through URLSession, the platform stack: the pin set in Info.plist
/// (`NSPinnedDomains`) applies to it. The same guards as the desktop door
/// (lib.rs, 2912y/2941ca) and the Android shell (NativeHttp.kt, 2941cm/co),
/// ported for 3198: http(s) only, never this device or link-local, every
/// redirect hop followed by hand and checked, no https→http step, credentials
/// never follow a hop to another origin, the answer capped at 256 MiB.
///
/// Same answers as the Rust command: an HTTP error status resolves normally
/// with its body; only a transport failure is a refusal (`request_failed: …`).
enum NativeHttp {

    struct Response {
        let status: Int
        let headers: [String: String]
        let body: Data
    }

    static let maxRedirects = 10
    static let redirectCodes: Set<Int> = [301, 302, 303, 307, 308]
    /// Largest answer handed to the page — the same 256 MiB as the desktop door
    /// (lib.rs `HTTP_RESPONSE_MAX_BYTES`). Large files travel in chunks of at
    /// most 64 MiB.
    static let responseMaxBytes: Int64 = 256 * 1024 * 1024
    /// URLSession has no separate connect timeout: this one covers the connect
    /// and the silence between two reads. No total deadline, so a large
    /// transfer keeps going while bytes flow.
    static let idleTimeout: TimeInterval = 120

    private static let sensitiveHeaders: Set<String> = ["authorization", "cookie", "proxy-authorization"]

    static func request(method: String, url: URL, headers: [String: String], body: Data?) async throws -> Response {
        var current = url
        var currentMethod = method.uppercased()
        var currentBody = body
        var currentHeaders = headers
        // Redirects by hand (the session refuses to follow them, `Hop`), so
        // every hop passes the same target check.
        for hop in 0...maxRedirects {
            try checkTarget(current)
            let (http, data) = try await Hop().run(urlRequest(currentMethod, current, currentHeaders, currentBody))
            var responseHeaders: [String: String] = [:]
            for (name, value) in http.allHeaderFields {
                if let n = name as? String, let v = value as? String { responseHeaders[n.lowercased()] = v }
            }
            guard redirectCodes.contains(http.statusCode), let location = responseHeaders["location"] else {
                return Response(status: http.statusCode, headers: responseHeaders, body: data)
            }
            if hop == maxRedirects { throw CommandError("request_failed: too_many_redirects") }
            guard let next = URL(string: location, relativeTo: current)?.absoluteURL else {
                throw CommandError("request_failed: bad redirect: \(location)")
            }
            currentHeaders = try headersForHop(from: current, to: next, currentHeaders)
            current = next
            // 307/308 keep method and body; the others become a GET without body
            // (HEAD stays HEAD) — the same rule reqwest follows.
            if http.statusCode != 307 && http.statusCode != 308 && currentMethod != "HEAD" {
                currentMethod = "GET"
                currentBody = nil
            }
        }
        throw CommandError("request_failed: too_many_redirects")
    }

    private static func urlRequest(_ method: String, _ url: URL, _ headers: [String: String], _ body: Data?) -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.httpShouldHandleCookies = false
        for (name, value) in headers where name.lowercased() != "content-length" {
            req.setValue(value, forHTTPHeaderField: name)
        }
        if let body = body, !body.isEmpty { req.httpBody = body }
        return req
    }

    /// The headers for the next redirect hop. A step down from https to http is
    /// refused outright — the storage account's Basic credentials (WebDAV) or a
    /// bearer would go over the wire in clear text. A hop to another origin
    /// (protocol, host or port) loses Authorization, Cookie and
    /// Proxy-Authorization for itself and every later hop; the same origin
    /// keeps them. As `headersForHop` in NativeHttp.kt.
    static func headersForHop(from: URL, to: URL, _ headers: [String: String]) throws -> [String: String] {
        let fromScheme = from.scheme?.lowercased() ?? ""
        let toScheme = to.scheme?.lowercased() ?? ""
        if fromScheme == "https" && toScheme != "https" {
            throw CommandError("request_failed: redirect from https to \(toScheme) refused")
        }
        let sameOrigin = fromScheme == toScheme &&
            (from.host ?? "").lowercased() == (to.host ?? "").lowercased() &&
            effectivePort(from) == effectivePort(to)
        if sameOrigin { return headers }
        return headers.filter { !sensitiveHeaders.contains($0.key.lowercased()) }
    }

    private static func effectivePort(_ url: URL) -> Int {
        url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)
    }

    static func responseTooLarge(_ soFar: Int64, _ next: Int64) -> Bool {
        next > responseMaxBytes || soFar > responseMaxBytes - next
    }

    /// As lib.rs `native_http_ip_refused`: this device (loopback), link-local
    /// (incl. cloud metadata 169.254.169.254, fe80::/10), unspecified,
    /// broadcast, multicast; an IPv4-mapped IPv6 address is judged as its IPv4.
    /// Private LAN ranges stay allowed — a NAS with WebDAV or MinIO is a real
    /// storage host. `addr` is the address in network order, 4 or 16 bytes.
    static func ipRefused(_ addr: [UInt8]) -> Bool {
        if addr.count == 4 {
            return addr[0] == 127
                || (addr[0] == 169 && addr[1] == 254)
                || addr.allSatisfy({ $0 == 0 })
                || addr.allSatisfy({ $0 == 0xFF })
                || (addr[0] & 0xF0) == 0xE0
        }
        guard addr.count == 16 else { return true }
        if addr[0..<10].allSatisfy({ $0 == 0 }) && addr[10] == 0xFF && addr[11] == 0xFF {
            return ipRefused(Array(addr[12..<16]))
        }
        return (addr[0..<15].allSatisfy({ $0 == 0 }) && addr[15] <= 1)
            || addr[0] == 0xFF
            || (addr[0] == 0xFE && (addr[1] & 0xC0) == 0x80)
    }

    /// Where the request may go: http(s) only, never `localhost`, and never a
    /// host of which ANY resolved address is refused (a name with a public and
    /// a local address is the rebinding trick). Limit, as on Android: URLSession
    /// resolves once more when it connects; a name that answers differently
    /// between the two lookups is not caught here.
    static func checkTarget(_ url: URL, resolve: (String) throws -> [[UInt8]] = NativeHttp.resolveAll) throws {
        let scheme = url.scheme?.lowercased() ?? ""
        guard scheme == "https" || scheme == "http" else { throw CommandError("bad_url: scheme \(scheme)") }
        var bare = (url.host ?? "").lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        while bare.hasSuffix(".") { bare.removeLast() }
        if bare.isEmpty { throw CommandError("target_not_allowed: no host") }
        if bare == "localhost" || bare.hasSuffix(".localhost") { throw CommandError("target_not_allowed: \(bare)") }
        let addrs = try resolve(bare)
        if addrs.isEmpty { throw CommandError("request_failed: no address for \(bare)") }
        if addrs.contains(where: { ipRefused($0) }) { throw CommandError("target_not_allowed: \(bare)") }
    }

    /// Every address the system resolver gives for `host` (an IP literal comes
    /// back as itself), each in network order.
    static func resolveAll(_ host: String) throws -> [[UInt8]] {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        var list: UnsafeMutablePointer<addrinfo>?
        let rc = getaddrinfo(host, nil, &hints, &list)
        guard rc == 0, let first = list else {
            throw CommandError("request_failed: cannot resolve \(host): \(String(cString: gai_strerror(rc)))")
        }
        defer { freeaddrinfo(first) }
        var out: [[UInt8]] = []
        var cursor: UnsafeMutablePointer<addrinfo>? = first
        while let info = cursor {
            if let sa = info.pointee.ai_addr {
                switch Int32(sa.pointee.sa_family) {
                case AF_INET:
                    sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { sin in
                        out.append(withUnsafeBytes(of: sin.pointee.sin_addr) { Array($0) })
                    }
                case AF_INET6:
                    sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { sin6 in
                        out.append(withUnsafeBytes(of: sin6.pointee.sin6_addr) { Array($0) })
                    }
                default:
                    break
                }
            }
            cursor = info.pointee.ai_next
        }
        return out
    }

    /// One hop: its own session, which does not follow redirects, keeps no
    /// cookies or cache, and ends the answer at the cap — a stated length above
    /// it before the first byte, a streamed one at the byte that crosses it.
    private final class Hop: NSObject, URLSessionDataDelegate {
        private var continuation: CheckedContinuation<(HTTPURLResponse, Data), Error>?
        private var response: HTTPURLResponse?
        private var body = Data()
        private var failure: CommandError?

        func run(_ request: URLRequest) async throws -> (HTTPURLResponse, Data) {
            let config = URLSessionConfiguration.ephemeral
            config.httpCookieStorage = nil
            config.httpShouldSetCookies = false
            config.urlCache = nil
            config.requestCachePolicy = .reloadIgnoringLocalCacheData
            config.timeoutIntervalForRequest = NativeHttp.idleTimeout
            // The session holds its delegate until it is invalidated.
            let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
            defer { session.finishTasksAndInvalidate() }
            return try await withCheckedThrowingContinuation { cont in
                continuation = cont
                session.dataTask(with: request).resume()
            }
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            // Never followed here: the 3xx answer ends this hop, `request` checks the next.
            completionHandler(nil)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            self.response = response as? HTTPURLResponse
            if response.expectedContentLength > 0 && NativeHttp.responseTooLarge(0, response.expectedContentLength) {
                failure = CommandError("response_too_large: \(response.expectedContentLength) bytes")
                completionHandler(.cancel)
                return
            }
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            if failure != nil { return }
            if NativeHttp.responseTooLarge(Int64(body.count), Int64(data.count)) {
                failure = CommandError("response_too_large")
                dataTask.cancel()
                return
            }
            body.append(data)
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            guard let cont = continuation else { return }
            continuation = nil
            if let failure = failure {
                cont.resume(throwing: failure)
            } else if let error = error {
                cont.resume(throwing: CommandError("request_failed: \(error.localizedDescription)"))
            } else if let http = response {
                cont.resume(returning: (http, body))
            } else {
                cont.resume(throwing: CommandError("request_failed: no HTTP response"))
            }
        }
    }
}
