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
        DebugStage.note("probe started")
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                let line = "KZPROBE \(value as? String ?? "\(String(describing: value))")"
                print(line)
                DebugStage.note(line)
            case .failure(let error):
                print("KZPROBE {\"probeError\":\"\(error.localizedDescription)\"}")
                DebugStage.note("probe failed: \(error.localizedDescription)")
            }
        }
    }

    private static let script = """
    const r = { origin: location.origin, secure: window.isSecureContext, subtle: !!(window.crypto && crypto.subtle) };
    // 3435ad: no part may hold the line back — a native call that never answers
    // left the probe without its line (ProbeTests red, nothing measured). Every
    // await below runs under a limit and names itself when it runs out.
    const within = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what + ': no answer after ' + ms + ' ms')), ms))]);
    const running = document.createElement('div');
    running.setAttribute('role', 'status');
    running.textContent = 'KZPROBE-RUNNING';
    document.body.appendChild(running);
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
        const head = await within(fetch(location.origin + '/', { cache: 'no-store' }), 10000, 'fetch');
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
        r.idbBlob = await within(new Promise((done) => {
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
        }), 10000, 'idbBlob');
    } catch (e) { r.idbBlob = String(e); }
    // 3435o: can IndexedDB keep a non-extractable CryptoKey here? (the media at-rest and cloud master keys live so)
    try {
        const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        r.idbCryptoKey = await within(new Promise((done) => {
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
        }), 10000, 'idbCryptoKey');
    } catch (e) { r.idbCryptoKey = String(e); }
    try {
        r.shell = await within(window.__TAURI_INTERNALS__.invoke('plugin:aregolandnative|shell_info', {}), 10000, 'shell_info');
        if (r.shell && 'voipToken' in r.shell) r.shell.voipToken = !!r.shell.voipToken; // present or not — never the token
        const token = await within(window.__TAURI_INTERNALS__.invoke('plugin:aregolandnative|get_fcm_token', {}), 10000, 'get_fcm_token');
        r.pushToken = typeof token === 'string' && token.length > 0; // present or not — never the token
    } catch (e) { r.shellError = String(e); }
    // 3501i: the handover file for the native apps (card 0.132) — the runner may not
    // read the app container (macOS privacy), so the probe lists it from inside:
    // the seal answers, an index and segments lie there, and no index or segment
    // file holds the handover's plaintext (its format name, a record line, the
    // tester's word). The full pass runs 30 s after start: wait up to 40 s for it.
    try {
        const call = (cmd, args) => within(window.__TAURI_INTERNALS__.invoke(cmd, args), 10000, cmd);
        const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
        const h = {};
        try {
            const sealed = await call('plugin:aregolandnative|mirror_seal', { dataB64: b64(new TextEncoder().encode('Übergabeprobe')) });
            h.seal = sealed && sealed.dataB64 && !atob(sealed.dataB64).includes('bergabeprobe') ? 'ok' : 'plain or empty';
        } catch (e) { h.seal = String(e); }
        const deadline = Date.now() + 40000;
        let files = [];
        for (;;) {
            files = (await call('app_storage_list', { prefix: 'handover' })).filter((f) => !f.endsWith('.part'));
            if (files.includes('handover/index') || h.seal !== 'ok' || Date.now() > deadline) break;
            await new Promise((done) => setTimeout(done, 2000));
        }
        h.index = files.includes('handover/index');
        h.segments = files.filter((f) => f.startsWith('handover/s/')).length;
        h.parts = files.filter((f) => f.startsWith('handover/p/')).length;
        h.plain = [];
        for (const f of files.filter((f) => f === 'handover/index' || f.startsWith('handover/s/'))) {
            const size = await call('app_storage_stat', { storageKey: f });
            let text = '';
            for (let off = 0; off < (size || 0); off += 1048576) {
                const chunk = await call('app_storage_read', { storageKey: f, offset: off, maxLen: Math.min(1048576, size - off) });
                if (!chunk) break;
                text += atob(chunk);
            }
            if (text.includes('"aregoland-handover"') || text.includes('{"k":') || text.includes('bergabeprobe')) h.plain.push(f);
        }
        r.handover = h;
    } catch (e) { r.handover = { error: String(e) }; }
    const line = document.createElement('div');
    line.setAttribute('role', 'status');
    running.remove();
    line.textContent = 'KZPROBE ' + JSON.stringify(r);
    line.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#fff;color:#000;font:11px monospace;word-break:break-all;padding:6px';
    document.body.appendChild(line);
    return JSON.stringify(r);
    """
}
#endif
