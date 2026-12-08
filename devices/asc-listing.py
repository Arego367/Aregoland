"""App Store entry through the App Store Connect API (3375w/3375do) — see asc-listing.sh."""
import hashlib, json, os, sys, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from asc_api import call, app_id

HERE = os.path.dirname(__file__)
CFG = json.load(open(os.path.join(HERE, "asc-listing.json")))


def get(path):
    st, j = call("GET", path)
    if st != 200:
        print(f"GET {path} → {st}: {json.dumps(j)[:400]}")
        return []
    return j.get("data", [])


def status():
    app = app_id()
    print("app", app)
    for v in get(f"/v1/apps/{app}/appStoreVersions?limit=20"):
        a = v["attributes"]
        print("version", v["id"], a.get("platform"), a.get("versionString"), a.get("appStoreState") or a.get("appVersionState"), "copyright:", a.get("copyright"))
        for loc in get(f"/v1/appStoreVersions/{v['id']}/appStoreVersionLocalizations"):
            la = loc["attributes"]
            print("  loc", loc["id"], la.get("locale"), "desc:", bool(la.get("description")), "kw:", bool(la.get("keywords")), "support:", la.get("supportUrl"))
            for s in get(f"/v1/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets"):
                print("    shots", s["attributes"].get("screenshotDisplayType"), s["id"])
        st, rd = call("GET", f"/v1/appStoreVersions/{v['id']}/appStoreReviewDetail")
        print("  review detail", st, (rd.get("data") or {}).get("id") if isinstance(rd, dict) else "")
    for info in get(f"/v1/apps/{app}/appInfos"):
        ia = info["attributes"]
        print("appInfo", info["id"], ia.get("appStoreState") or ia.get("state"), "ageRating:", ia.get("appStoreAgeRating"))
        for loc in get(f"/v1/appInfos/{info['id']}/appInfoLocalizations"):
            la = loc["attributes"]
            print("  info loc", loc["id"], la.get("locale"), la.get("name"), "|", la.get("subtitle"), "| privacy:", la.get("privacyPolicyUrl"))
        st, cat = call("GET", f"/v1/appInfos/{info['id']}/primaryCategory")
        print("  category", st, (cat.get("data") or {}).get("id") if isinstance(cat, dict) and cat.get("data") else None)
        st, ar = call("GET", f"/v1/appInfos/{info['id']}/ageRatingDeclaration")
        print("  age rating fields", st, json.dumps((ar.get("data") or {}).get("attributes", {}) if isinstance(ar, dict) else ar)[:900])
    st, j = call("GET", f"/v1/apps/{app}?fields[apps]=primaryLocale,name,contentRightsDeclaration")
    print("app attrs", st, json.dumps(j.get("data", {}).get("attributes", {})))


def must(st, j, what):
    ok = st in (200, 201, 204)
    print(f"{'ok ' if ok else 'FAIL'} {what} ({st}){'' if ok else ': ' + json.dumps(j)[:500]}")
    return ok


def upsert_localization(kind, parent_rel, parent_id, attrs, locale):
    """kind: appStoreVersionLocalizations | appInfoLocalizations."""
    rel = "appStoreVersion" if kind == "appStoreVersionLocalizations" else "appInfo"
    existing = [l for l in get(f"/v1/{parent_rel}/{parent_id}/{kind}") if l["attributes"].get("locale") == locale]
    if existing:
        st, j = call("PATCH", f"/v1/{kind}/{existing[0]['id']}",
                     {"data": {"type": kind, "id": existing[0]["id"], "attributes": attrs}})
        must(st, j, f"{kind} {locale}")
        return existing[0]["id"]
    st, j = call("POST", f"/v1/{kind}", {"data": {"type": kind, "attributes": {"locale": locale, **attrs},
                 "relationships": {rel: {"data": {"type": parent_rel, "id": parent_id}}}}})
    must(st, j, f"{kind} {locale} (new)")
    return (j.get("data") or {}).get("id")


def upload_shot(set_id, path):
    data = open(path, "rb").read()
    name = os.path.basename(path)
    st, j = call("POST", "/v1/appScreenshots", {"data": {"type": "appScreenshots",
                 "attributes": {"fileName": name, "fileSize": len(data)},
                 "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": set_id}}}}})
    if not must(st, j, f"reserve {name}"):
        return
    shot = j["data"]
    for op in shot["attributes"]["uploadOperations"]:
        chunk = data[op["offset"]:op["offset"] + op["length"]]
        req = urllib.request.Request(op["url"], data=chunk, method=op["method"],
                                     headers={h["name"]: h["value"] for h in op.get("requestHeaders", [])})
        urllib.request.urlopen(req, timeout=120).read()
    st, j = call("PATCH", f"/v1/appScreenshots/{shot['id']}", {"data": {"type": "appScreenshots", "id": shot["id"],
                 "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()}}})
    must(st, j, f"commit {name}")


def screenshots(loc_id, display, files):
    sets = {s["attributes"]["screenshotDisplayType"]: s["id"] for s in get(f"/v1/appStoreVersionLocalizations/{loc_id}/appScreenshotSets")}
    set_id = sets.get(display)
    if not set_id:
        st, j = call("POST", "/v1/appScreenshotSets", {"data": {"type": "appScreenshotSets", "attributes": {"screenshotDisplayType": display},
                     "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": loc_id}}}}})
        if not must(st, j, f"screenshot set {display}"):
            return
        set_id = j["data"]["id"]
    for old in get(f"/v1/appScreenshotSets/{set_id}/appScreenshots"):  # a second run replaces, never doubles
        st, j = call("DELETE", f"/v1/appScreenshots/{old['id']}")
        must(st, j, f"drop old {old['attributes'].get('fileName')}")
    for f in sorted(files):
        upload_shot(set_id, f)


def apply(shots_dir):
    app = app_id()
    loc = CFG["primaryLocale"]
    st, j = call("PATCH", f"/v1/apps/{app}", {"data": {"type": "apps", "id": app, "attributes": {
                 "primaryLocale": loc, "contentRightsDeclaration": CFG["contentRightsDeclaration"]}}})
    must(st, j, "primary language, third-party content")
    infos = get(f"/v1/apps/{app}/appInfos")
    info = next((i for i in infos if (i["attributes"].get("appStoreState") or i["attributes"].get("state")) not in ("READY_FOR_SALE", "READY_FOR_DISTRIBUTION")), infos[0])
    upsert_localization("appInfoLocalizations", "appInfos", info["id"], CFG["appInfo"], loc)
    st, j = call("PATCH", f"/v1/appInfos/{info['id']}", {"data": {"type": "appInfos", "id": info["id"],
                 "relationships": {"primaryCategory": {"data": {"type": "appCategories", "id": CFG["category"]}}}}})
    must(st, j, "category")
    st, ar = call("GET", f"/v1/appInfos/{info['id']}/ageRatingDeclaration")
    if st == 200 and ar.get("data"):
        st, j = call("PATCH", f"/v1/ageRatingDeclarations/{ar['data']['id']}", {"data": {"type": "ageRatingDeclarations",
                     "id": ar["data"]["id"], "attributes": CFG["ageRating"]}})
        must(st, j, "age rating")
    for v in get(f"/v1/apps/{app}/appStoreVersions?limit=20"):
        a = v["attributes"]
        state = a.get("appStoreState") or a.get("appVersionState")
        if state not in ("PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED"):
            continue
        plat = a.get("platform")
        st, j = call("PATCH", f"/v1/appStoreVersions/{v['id']}", {"data": {"type": "appStoreVersions", "id": v["id"],
                     "attributes": {"copyright": CFG["version"]["copyright"], "versionString": CFG["versionString"]}}})
        must(st, j, f"{plat} copyright, version {CFG['versionString']}")
        attrs = {k: CFG["version"][k] for k in ("description", "keywords", "supportUrl", "marketingUrl")}
        loc_id = upsert_localization("appStoreVersionLocalizations", "appStoreVersions", v["id"], attrs, loc)
        review = {k: val for k, val in CFG["review"].items() if val != ""}  # no phone here → Apple keeps the one entered
        st, rd = call("GET", f"/v1/appStoreVersions/{v['id']}/appStoreReviewDetail")
        if st == 200 and rd.get("data"):
            st, j = call("PATCH", f"/v1/appStoreReviewDetails/{rd['data']['id']}", {"data": {"type": "appStoreReviewDetails",
                         "id": rd["data"]["id"], "attributes": review}})
        else:
            st, j = call("POST", "/v1/appStoreReviewDetails", {"data": {"type": "appStoreReviewDetails", "attributes": review,
                         "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": v["id"]}}}}})
        must(st, j, f"{plat} review details")
        if shots_dir and loc_id:
            for prefix, display in CFG["screenshots"].get(plat, {}).items():
                files = [os.path.join(shots_dir, f) for f in os.listdir(shots_dir) if f.startswith(prefix + "-") and f.endswith(".png")]
                if files:
                    screenshots(loc_id, display, files)


def review_phone(phone):
    """Sets the contact phone of App Review on every version that has review
    details (6089). The number is a job argument, never kept in the repo; the
    old one is shown only by its last three digits."""
    app = app_id()
    for v in get(f"/v1/apps/{app}/appStoreVersions?limit=20"):
        a = v["attributes"]
        what = f"{a.get('platform')} {a.get('versionString')} ({a.get('appStoreState') or a.get('appVersionState')})"
        st, rd = call("GET", f"/v1/appStoreVersions/{v['id']}/appStoreReviewDetail")
        if st != 200 or not rd.get("data"):
            print(f"skip {what}: no review details ({st})")
            continue
        old = rd["data"]["attributes"].get("contactPhone") or ""
        st, j = call("PATCH", f"/v1/appStoreReviewDetails/{rd['data']['id']}", {"data": {"type": "appStoreReviewDetails",
                     "id": rd["data"]["id"], "attributes": {"contactPhone": phone}}})
        must(st, j, f"{what} contact phone …{old[-3:]} → {phone}")
        st, rd = call("GET", f"/v1/appStoreReviewDetails/{rd['data']['id']}")
        print(f"  read back: {(rd.get('data') or {}).get('attributes', {}).get('contactPhone')}")


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "status"
    if mode == "status":
        status()
    elif mode == "apply":
        shots = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else ""
        apply(os.path.join(os.environ.get("KZ_SRC", "."), shots) if shots else "")
    elif mode == "review-phone":
        if len(sys.argv) < 3 or not sys.argv[2]:
            raise SystemExit("review-phone needs the number")
        review_phone(sys.argv[2])
    else:
        raise SystemExit(f"unknown mode {mode}")
