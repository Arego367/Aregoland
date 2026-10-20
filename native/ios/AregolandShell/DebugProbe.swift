#if DEBUG
import WebKit

/// The measuring probe of the device checks (cover sheet 3375t) — Debug builds
/// only, and only when the app is started with `-KZProbe` (the UI test and
/// devices/ios-probe.sh do that). It measures inside the started page what
/// nobody can check by hand on the iPhone or the Mac: WebCrypto under
/// `aregoland://app.localhost` (a secure context?), and whether the CSP from
/// tauri.conf.json really holds on the custom scheme (an inline script must
/// not run), and what the shell reports (shell_info; whether an APNs token is
/// there — never the token itself, 3375ab). The answer is printed (`KZPROBE {…}`, the device console) and laid
/// over the page as one line of text the UI test reads.
enum DebugProbe {
    static var wanted: Bool { ProcessInfo.processInfo.arguments.contains("-KZProbe") }

    static func run(in webView: WKWebView) {
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): print("KZPROBE \(value as? String ?? "\(String(describing: value))")")
            case .failure(let error): print("KZPROBE {\"probeError\":\"\(error.localizedDescription)\"}")
            }
        }
    }

    private static let script = """
    const r = { origin: location.origin, secure: window.isSecureContext, subtle: !!(window.crypto && crypto.subtle) };
    try {
        const ec = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
        r.ecdh = !!ec.privateKey;
        const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode('kz'));
        r.aesgcm = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, box)) === 'kz';
        r.ed25519 = await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign']).then(() => true, () => false);
    } catch (e) { r.cryptoError = String(e); }
    try {
        const head = await fetch(location.origin + '/', { cache: 'no-store' });
        r.csp = head.headers.get('content-security-policy');
    } catch (e) { r.cspFetchError = String(e); }
    const violations = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
    window.__kzInline = false;
    const inline = document.createElement('script');
    inline.textContent = 'window.__kzInline = true';
    document.head.appendChild(inline);
    await new Promise((done) => setTimeout(done, 300));
    r.inlineScriptRan = window.__kzInline;
    r.violations = violations;
    r.foreignScripts = [...document.scripts].filter((s) => s.src && new URL(s.src).origin !== location.origin).length;
    r.mediaDevices = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    r.indexedDB = !!window.indexedDB;
    r.bridge = !!window.__TAURI_INTERNALS__;
    // 3375de: can IndexedDB keep a Blob here? (the file receiver stores its chunks so)
    try {
        r.idbBlob = await new Promise((done) => {
            const open = indexedDB.open('kz-probe-3375de', 1);
            open.onupgradeneeded = () => open.result.createObjectStore('s');
            open.onerror = () => done('open failed: ' + (open.error && open.error.message));
            open.onsuccess = () => {
                const db = open.result;
                const tx = db.transaction('s', 'readwrite');
                tx.objectStore('s').put(new Blob([new Uint8Array([1, 2, 3])]), 'k');
                tx.onerror = () => done('put failed: ' + (tx.error && tx.error.message));
                tx.oncomplete = () => {
                    const get = db.transaction('s').objectStore('s').get('k');
                    get.onsuccess = async () => { const b = get.result; done(b && (await b.arrayBuffer()).byteLength === 3 ? 'ok' : 'read back wrong'); };
                    get.onerror = () => done('get failed');
                };
            };
        });
    } catch (e) { r.idbBlob = 'threw: ' + e; }
    // 3435o: can IndexedDB keep a non-extractable CryptoKey here? (the media at-rest and cloud master keys live so)
    try {
        const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        r.idbCryptoKey = await new Promise((done) => {
            const open = indexedDB.open('kz-probe-3435o', 1);
            open.onupgradeneeded = () => open.result.createObjectStore('s');
            open.onerror = () => done('open failed: ' + (open.error && open.error.message));
            open.onsuccess = () => {
                const db = open.result;
                const tx = db.transaction('s', 'readwrite');
                try { tx.objectStore('s').put(key, 'k'); } catch (e) { done('put threw: ' + e); return; }
                tx.onabort = () => done('aborted: ' + (tx.error && tx.error.message));
                tx.oncomplete = () => {
                    const get = db.transaction('s').objectStore('s').get('k');
                    get.onsuccess = async () => {
                        try {
                            const iv = new Uint8Array(12);
                            await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, get.result, new Uint8Array([1]));
                            done('ok');
                        } catch (e) { done('read back unusable: ' + e); }
                    };
                    get.onerror = () => done('get failed');
                };
            };
        });
    } catch (e) { r.idbCryptoKey = 'threw: ' + e; }
    try {
        r.shell = await window.__TAURI_INTERNALS__.invoke('plugin:aregolandnative|shell_info', {});
        if (r.shell && 'voipToken' in r.shell) r.shell.voipToken = !!r.shell.voipToken; // present or not — never the token
        const token = await window.__TAURI_INTERNALS__.invoke('plugin:aregolandnative|get_fcm_token', {});
        r.pushToken = typeof token === 'string' && token.length > 0; // present or not — never the token
    } catch (e) { r.shellError = String(e); }
    const line = document.createElement('div');
    line.setAttribute('role', 'status');
    line.textContent = 'KZPROBE ' + JSON.stringify(r);
    line.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#fff;color:#000;font:11px monospace;word-break:break-all;padding:6px';
    document.body.appendChild(line);
    return JSON.stringify(r);
    """
}
#endif
