"""App Store Connect API from a device job (cover sheet 3375) — the provider
token from the key named in $KZ_CONFIG (ES256, signed with openssl; no
library), and JSON requests. The key and the token are never printed."""
import base64, json, os, subprocess, time, urllib.error, urllib.request

API = "https://api.appstoreconnect.apple.com"


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def token():
    key_file, key_id, issuer = os.environ["ASC_KEY_FILE"], os.environ["ASC_KEY_ID"], os.environ["ASC_ISSUER_ID"]
    head = _b64(json.dumps({"alg": "ES256", "kid": key_id, "typ": "JWT"}).encode())
    now = int(time.time())
    body = _b64(json.dumps({"iss": issuer, "iat": now, "exp": now + 1200, "aud": "appstoreconnect-v1"}).encode())
    der = subprocess.run(["openssl", "dgst", "-sha256", "-sign", key_file], input=f"{head}.{body}".encode(),
                         capture_output=True, check=True).stdout
    i, parts = 2 + (1 if der[1] & 0x80 else 0), []
    while len(parts) < 2:  # DER ECDSA signature → raw r||s
        n = der[i + 1]
        parts.append(der[i + 2:i + 2 + n].lstrip(b"\0").rjust(32, b"\0"))
        i += 2 + n
    return f"{head}.{body}.{_b64(b''.join(parts))}"


_TOKEN = None


def call(method, path, body=None):
    """Returns (status, json). Apple's error body comes back as json too."""
    global _TOKEN
    _TOKEN = _TOKEN or token()
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method,
                                 headers={"Authorization": "Bearer " + _TOKEN, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"raw": raw[:500].decode("utf-8", "replace")}


def app_id(bundle="eu.aregoland.app"):
    st, j = call("GET", f"/v1/apps?filter[bundleId]={bundle}")
    if st != 200 or not j.get("data"):
        raise SystemExit(f"app {bundle} not found ({st}): {j}")
    return j["data"][0]["id"]
