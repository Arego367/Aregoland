"""asc-encryption.sh's work (3375bt) — see there."""
import hashlib, json, os, sys, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asc_api import app_id, call  # noqa: E402

mode, doc = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "")
APP = app_id()

# Apple takes at most 300 characters here.
DESCRIPTION = ("End-to-end encryption of messages, files, calls and backups with standard algorithms "
               "(Signal protocol, MLS, AES-GCM, ECDSA/ECDH P-256, X25519, Ed25519), TLS for transport. "
               "No proprietary cryptography. ANSSI declaration 34791764.")
assert len(DESCRIPTION) <= 300


def show():
    st, j = call("GET", f"/v1/appEncryptionDeclarations?filter[app]={APP}&limit=20")
    print(f"declarations ({st}):")
    for d in j.get("data", []):
        a = d["attributes"]
        print(json.dumps({"id": d["id"], **{k: a.get(k) for k in (
            "appEncryptionDeclarationState", "codeValue", "availableOnFrenchStore", "containsProprietaryCryptography",
            "containsThirdPartyCryptography", "exempt", "usesEncryption", "createdDate")}}, ensure_ascii=False))
    if st != 200:
        print(json.dumps(j)[:1500])


if mode == "status":
    show()
    sys.exit(0)

if mode != "create":
    raise SystemExit("asc-encryption: status | create")
if not doc or not os.path.isfile(doc):
    raise SystemExit("no ANSSI attestation on this Mac (~/kz/anssi-attestation-*.pdf)")

body = {"data": {"type": "appEncryptionDeclarations",
                 "attributes": {"appDescription": DESCRIPTION, "containsProprietaryCryptography": False,
                                "containsThirdPartyCryptography": True, "availableOnFrenchStore": True},
                 "relationships": {"app": {"data": {"type": "apps", "id": APP}}}}}
st, j = call("POST", "/v1/appEncryptionDeclarations", body)
print(f"create declaration: {st}")
if st not in (200, 201):
    print(json.dumps(j)[:2000])
    sys.exit(1)
decl = j["data"]["id"]
data = open(doc, "rb").read()
st, j = call("POST", "/v1/appEncryptionDeclarationDocuments", {"data": {
    "type": "appEncryptionDeclarationDocuments",
    "attributes": {"fileName": os.path.basename(doc), "fileSize": len(data)},
    "relationships": {"appEncryptionDeclaration": {"data": {"type": "appEncryptionDeclarations", "id": decl}}}}})
print(f"reserve document: {st}")
if st not in (200, 201):
    print(json.dumps(j)[:2000])
    sys.exit(1)
docid = j["data"]["id"]
for op in j["data"]["attributes"].get("uploadOperations") or []:
    part = data[op["offset"]:op["offset"] + op["length"]]
    req = urllib.request.Request(op["url"], data=part, method=op["method"],
                                 headers={h["name"]: h["value"] for h in op.get("requestHeaders", [])})
    with urllib.request.urlopen(req, timeout=120) as r:
        print(f"upload part @{op['offset']}: {r.status}")
st, j = call("PATCH", f"/v1/appEncryptionDeclarationDocuments/{docid}", {"data": {
    "type": "appEncryptionDeclarationDocuments", "id": docid,
    "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()}}})
print(f"commit document: {st}")
if st not in (200, 201):
    print(json.dumps(j)[:2000])
    sys.exit(1)
show()
