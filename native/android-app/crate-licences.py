"""The crates inside the Android core, with their licence files (cover 6097an).

build-app.sh pipes `cargo metadata --filter-platform aarch64-linux-android` of
core/Cargo.toml into this and names the output file; the app's Gradle task
`writeLicences` puts the rows into the „Lizenzen" page's list (card 2.3.11).
The same collection as the WebAssembly core's THIRD-PARTY.json
(scripts/core-wasm.sh): every crate the library is built from (build-time
macros included), its licence as the crate declares it, its licence files kept
once per text by SHA-256. Written at build time, never committed.
"""
import hashlib
import json
import os
import sys

out = sys.argv[1]
d = json.load(sys.stdin)
pk = {p["id"]: p for p in d["packages"]}
nodes = {n["id"]: n for n in d["resolve"]["nodes"]}
root = d["resolve"]["root"]
seen, todo = set(), [root]
while todo:
    i = todo.pop()
    if i in seen:
        continue
    seen.add(i)
    for dep in nodes[i]["deps"]:
        if any(k["kind"] in (None, "normal") for k in dep["dep_kinds"]):
            todo.append(dep["pkg"])

texts = {}


def licence_files(p):
    base = os.path.dirname(p["manifest_path"])
    names = set()
    for n in os.listdir(base):
        u = n.upper()
        if u.startswith(("LICENSE", "LICENCE", "COPYING", "UNLICENSE", "COPYRIGHT", "NOTICE")) and os.path.isfile(os.path.join(base, n)):
            names.add(n)
    if p.get("license_file"):
        names.add(os.path.relpath(os.path.join(base, p["license_file"]), base))
    files = []
    for n in sorted(names):
        path = os.path.normpath(os.path.join(base, n))
        if os.path.isfile(path):
            with open(path, encoding="utf-8", errors="replace") as fh:
                text = fh.read()
            h = hashlib.sha256(text.encode()).hexdigest()
            texts[h] = text
            files.append({"file": os.path.basename(n), "text": h})
    return files


crates = []
for i in sorted((i for i in seen if i != root), key=lambda i: (pk[i]["name"], pk[i]["version"])):
    p = pk[i]
    row = {
        "name": p["name"],
        "version": p["version"],
        "license": p.get("license") or "see crate",
        "repository": p.get("repository") or "",
        "files": licence_files(p),
    }
    # A crate without a licence file: its holder from Cargo.toml, for the MIT
    # standard text the Gradle task writes under it (as scripts/licences.ts does).
    if not row["files"] and p.get("authors"):
        row["author"] = ", ".join(p["authors"])
    crates.append(row)

os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w") as f:
    json.dump({"crates": crates, "texts": texts}, f, ensure_ascii=False, sort_keys=True)
