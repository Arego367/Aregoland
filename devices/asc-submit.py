"""asc-submit.sh's work (3375w) — see there."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asc_api import app_id, call  # noqa: E402

APP = app_id()
OPEN = ("PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED")


def get(path):
    st, j = call("GET", path)
    if st != 200:
        print(f"GET {path} → {st}: {json.dumps(j)[:600]}")
        return {}
    return j


def must(st, j, what):
    ok = st in (200, 201, 204)
    print(f"{'ok ' if ok else 'FAIL'} {what} ({st}){'' if ok else ': ' + json.dumps(j)[:1200]}")
    return ok


def versions():
    return get(f"/v1/apps/{APP}/appStoreVersions?limit=20&include=build").get("data", [])


def builds(platform, version):
    """Processed builds of this platform and marketing version, newest first."""
    j = get(f"/v1/builds?filter[app]={APP}&filter[preReleaseVersion.platform]={platform}"
            f"&filter[preReleaseVersion.version]={version}&filter[processingState]=VALID&filter[expired]=false"
            f"&sort=-uploadedDate&limit=5")
    return j.get("data", [])


def declarations():
    return get(f"/v1/appEncryptionDeclarations?filter[app]={APP}&limit=20").get("data", [])


def status():
    availability()
    for d in declarations():
        a = d["attributes"]
        print("declaration", d["id"], a.get("appEncryptionDeclarationState"), "code:", a.get("codeValue"),
              "france:", a.get("availableOnFrenchStore"))
    for v in versions():
        a = v["attributes"]
        b = (v.get("relationships", {}).get("build", {}) or {}).get("data")
        print("version", v["id"], a.get("platform"), a.get("versionString"), a.get("appStoreState"), "build:", b and b["id"])
        for bd in builds(a.get("platform"), a.get("versionString")):
            ba = bd["attributes"]
            print("   build", bd["id"], ba.get("version"), ba.get("processingState"), "encryption:", ba.get("usesNonExemptEncryption"))
    for s in get(f"/v1/reviewSubmissions?filter[app]={APP}&limit=10").get("data", []):
        a = s["attributes"]
        print("review submission", s["id"], a.get("platform"), a.get("state"), a.get("submittedDate"))


def attach():
    """The newest valid build onto every open version. Export compliance: the
    app uses standard algorithms not supplied by the OS (3375bt), so the build
    says usesNonExemptEncryption = true. It points at our declaration only once
    Apple approved it: linking the one in review clears the answer again
    (measured 19.10.2026), and without France none is needed."""
    decl = next((d for d in declarations() if d["attributes"].get("appEncryptionDeclarationState") == "APPROVED"), None)
    ok = True
    for v in versions():
        a = v["attributes"]
        if a.get("appStoreState") not in OPEN:
            continue
        plat, ver = a.get("platform"), a.get("versionString")
        bs = builds(plat, ver)
        if not bs:
            print(f"FAIL {plat} {ver}: no valid build")
            ok = False
            continue
        b = bs[0]
        if b["attributes"].get("usesNonExemptEncryption") is None or decl:
            st, j = call("PATCH", f"/v1/builds/{b['id']}", {"data": {"type": "builds", "id": b["id"],
                         "attributes": {"usesNonExemptEncryption": True}}})
            ok &= must(st, j, f"{plat} build {b['attributes']['version']} uses standard encryption "
                              f"(Apple now says {(j.get('data') or {}).get('attributes', {}).get('usesNonExemptEncryption')})")
            if decl:
                st, j = call("PATCH", f"/v1/builds/{b['id']}/relationships/appEncryptionDeclaration",
                             {"data": {"type": "appEncryptionDeclarations", "id": decl["id"]}})
                ok &= must(st, j, f"{plat} build → declaration {decl['id']} ({decl['attributes'].get('appEncryptionDeclarationState')})")
        st, j = call("PATCH", f"/v1/appStoreVersions/{v['id']}/relationships/build", {"data": {"type": "builds", "id": b["id"]}})
        ok &= must(st, j, f"{plat} {ver} ← build {b['attributes']['version']}")
    return ok


def availability():
    st, j = call("GET", f"/v1/apps/{APP}/appAvailabilityV2")
    if st != 200:
        print("availability", st, json.dumps(j)[:400])
        return
    aid = j["data"]["id"]
    terr = get(f"/v2/appAvailabilities/{aid}/territoryAvailabilities?limit=200&include=territory").get("data", [])
    on = sorted(t["relationships"]["territory"]["data"]["id"] for t in terr if t["attributes"].get("available"))
    print(f"available in {len(on)} territories: {' '.join(on)}")


# Where the store offers the app: the EU only (Aras 3375eb), free (3375cy).
# France joins once Apple approved the encryption declaration (3375bt).
EU = {"AUT", "BEL", "BGR", "HRV", "CYP", "CZE", "DNK", "EST", "FIN", "FRA", "DEU", "GRC", "HUN", "IRL",
      "ITA", "LVA", "LTU", "LUX", "MLT", "NLD", "POL", "PRT", "ROU", "SVK", "SVN", "ESP", "SWE"}


def wanted():
    approved = any(d["attributes"].get("appEncryptionDeclarationState") == "APPROVED" for d in declarations())
    return EU if approved else EU - {"FRA"}


def set_availability():
    want = wanted()
    st, j = call("GET", f"/v1/apps/{APP}/appAvailabilityV2")
    if st == 200:
        # Already laid: switch each territory that differs (no new availability object).
        aid, ok, changed = j["data"]["id"], True, 0
        path = f"/v2/appAvailabilities/{aid}/territoryAvailabilities?limit=200&include=territory"
        while path:
            j = get(path)
            for t in j.get("data", []):
                code = t["relationships"]["territory"]["data"]["id"]
                if bool(t["attributes"].get("available")) != (code in want):
                    st, r = call("PATCH", f"/v1/territoryAvailabilities/{t['id']}", {"data": {
                        "type": "territoryAvailabilities", "id": t["id"], "attributes": {"available": code in want}}})
                    ok &= st in (200, 201, 204)
                    changed += 1
                    if st not in (200, 201, 204):
                        print(f"FAIL {code} ({st}): {json.dumps(r)[:400]}")
            nxt = (j.get("links") or {}).get("next")
            path = nxt.replace("https://api.appstoreconnect.apple.com", "") if nxt else None
        print(f"{'ok ' if ok else 'FAIL'} availability: {len(want)} EU territories, {changed} switched")
        return ok
    terr, path = [], "/v1/territories?limit=200"
    while path:
        j = get(path)
        terr += [t["id"] for t in j.get("data", [])]
        nxt = (j.get("links") or {}).get("next")
        path = nxt.replace("https://api.appstoreconnect.apple.com", "") if nxt else None
    items = [{"type": "territoryAvailabilities", "id": f"${{{t}}}", "attributes": {"available": t in want},
              "relationships": {"territory": {"data": {"type": "territories", "id": t}}}} for t in terr]
    st, j = call("POST", "/v2/appAvailabilities", {"data": {"type": "appAvailabilities",
                 "attributes": {"availableInNewTerritories": False},
                 "relationships": {"app": {"data": {"type": "apps", "id": APP}},
                                   "territoryAvailabilities": {"data": [{"type": i["type"], "id": i["id"]} for i in items]}}},
                 "included": items})
    return must(st, j, f"available in {len(want)} EU territories")


def free_price():
    """Aregoland costs nothing: one schedule, base territory Germany, price 0."""
    st, j = call("GET", f"/v1/apps/{APP}/appPriceSchedule?include=manualPrices")
    if st == 200 and (j.get("included") or []):
        print("price schedule stands")
        return True
    pts = get(f"/v1/apps/{APP}/appPricePoints?filter[territory]=DEU&limit=5").get("data", [])
    zero = next((p for p in pts if float(p["attributes"].get("customerPrice") or 1) == 0), None)
    if not zero:
        print("FAIL no free price point:", json.dumps(pts)[:400])
        return False
    st, j = call("POST", "/v1/appPriceSchedules", {
        "data": {"type": "appPriceSchedules", "relationships": {
            "app": {"data": {"type": "apps", "id": APP}},
            "baseTerritory": {"data": {"type": "territories", "id": "DEU"}},
            "manualPrices": {"data": [{"type": "appPrices", "id": "${free}"}]}}},
        "included": [{"type": "appPrices", "id": "${free}", "attributes": {"startDate": None},
                      "relationships": {"appPricePoint": {"data": {"type": "appPricePoints", "id": zero["id"]}}}}]})
    return must(st, j, "price: free")


def submit():
    if not free_price() or not set_availability():
        raise SystemExit("not submitted: no price or no availability")
    if not attach():
        raise SystemExit("not submitted: attaching failed")
    for v in versions():
        a = v["attributes"]
        if a.get("appStoreState") not in OPEN:
            print(f"skip {a.get('platform')} {a.get('versionString')}: {a.get('appStoreState')}")
            continue
        plat = a.get("platform")
        open_subs = [s for s in get(f"/v1/reviewSubmissions?filter[app]={APP}&filter[platform]={plat}"
                                    f"&filter[state]=READY_FOR_REVIEW&limit=5").get("data", [])]
        if open_subs:
            sub = open_subs[0]["id"]
        else:
            st, j = call("POST", "/v1/reviewSubmissions", {"data": {"type": "reviewSubmissions", "attributes": {"platform": plat},
                         "relationships": {"app": {"data": {"type": "apps", "id": APP}}}}})
            if not must(st, j, f"{plat} review submission"):
                continue
            sub = j["data"]["id"]
        items = get(f"/v1/reviewSubmissions/{sub}/items").get("data", [])
        if not items:
            st, j = call("POST", "/v1/reviewSubmissionItems", {"data": {"type": "reviewSubmissionItems", "relationships": {
                         "reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub}},
                         "appStoreVersion": {"data": {"type": "appStoreVersions", "id": v["id"]}}}}})
            if not must(st, j, f"{plat} version into the submission"):
                continue
        st, j = call("PATCH", f"/v1/reviewSubmissions/{sub}", {"data": {"type": "reviewSubmissions", "id": sub,
                     "attributes": {"submitted": True}}})
        must(st, j, f"{plat} submitted to App Review")
    status()


mode = sys.argv[1] if len(sys.argv) > 1 else "status"
{"status": status, "attach": attach, "submit": submit, "countries": set_availability}.get(mode, lambda: sys.exit("asc-submit: status | attach | submit"))()
