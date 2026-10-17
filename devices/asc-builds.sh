#!/bin/bash
# What App Store Connect did with the uploads (cover sheet 3375): the last
# builds of „Aregoland" per platform with version, build number and
# processing state (PROCESSING, VALID, INVALID, FAILED). Reads the API with
# the key named in $KZ_CONFIG; prints no token and no key.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
python3 - "$ASC_KEY_FILE" "$ASC_KEY_ID" "$ASC_ISSUER_ID" <<'PY'
import base64, json, subprocess, sys, time, urllib.request
key_file, key_id, issuer = sys.argv[1:4]
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
head = b64(json.dumps({"alg": "ES256", "kid": key_id, "typ": "JWT"}).encode())
now = int(time.time())
body = b64(json.dumps({"iss": issuer, "iat": now, "exp": now + 600, "aud": "appstoreconnect-v1"}).encode())
der = subprocess.run(["openssl", "dgst", "-sha256", "-sign", key_file], input=f"{head}.{body}".encode(),
                     capture_output=True, check=True).stdout
# DER ECDSA signature → the raw r||s a JWT carries
def ints(d):
    i, out = 2 + (1 if d[1] & 0x80 else 0), []
    while len(out) < 2:
        n = d[i + 1]; out.append(d[i + 2:i + 2 + n].lstrip(b"\0").rjust(32, b"\0")); i += 2 + n
    return out
token = f"{head}.{body}.{b64(b''.join(ints(der)))}"
def get(path):
    req = urllib.request.Request("https://api.appstoreconnect.apple.com" + path, headers={"Authorization": "Bearer " + token})
    return json.load(urllib.request.urlopen(req, timeout=60))
app = get("/v1/apps?filter[bundleId]=eu.aregoland.app")["data"][0]
print(f"app {app['attributes']['name']} ({app['id']})")
builds = get(f"/v1/builds?filter[app]={app['id']}&sort=-uploadedDate&limit=10&include=preReleaseVersion")
versions = {v["id"]: v["attributes"] for v in builds.get("included", [])}
for b in builds["data"]:
    a = b["attributes"]; pv = versions.get(b["relationships"]["preReleaseVersion"]["data"]["id"], {})
    print(f"{pv.get('platform','?'):6} {pv.get('version','?'):8} build {a['version']:14} {a['processingState']:11} "
          f"uploaded {a['uploadedDate']}  expired={a.get('expired')}  encryption={a.get('usesNonExemptEncryption')}")
PY
