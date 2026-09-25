#!/usr/bin/env python3
"""Self-test of the version watchdog's verdict (cover sheet 1416d, card 0.100).

WHY: the watchdog is silent in the normal case, weekly. Whether it still judges
right is invisible — a rule that slips shows only when a fix release comes and
nobody hears of it, which is the very hole it was built against. Or it reports
every new major and gets switched off as noise.

Pure computation on made-up release lists: no network, no server. Runs in
phase 0 of the deploy gate. Every rule was checked by mutation — rule turned
around, this test red.
"""

import importlib.util
import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", ".forgejo", "scripts", "version-watchdog.py")
spec = importlib.util.spec_from_file_location("version_watchdog", SCRIPT)
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)

failures = []


def check(name, condition, hint=""):
    if condition:
        print(f"  ok   {name}")
    else:
        print(f"  RED  {name}  {hint}")
        failures.append(name)


def rel(tag, date, pre=False, draft=False):
    return {"tag_name": tag, "published_at": date + "T10:00:00Z", "prerelease": pre, "draft": draft,
            "html_url": "https://example.invalid/" + tag}


FORGEJO = [rel("v16.0.5", "2026-09-17"), rel("v15.0.9", "2026-09-17"), rel("v16.0.4", "2026-09-10"),
           rel("v15.0.8", "2026-09-10"), rel("v15.0.7", "2026-08-20"), rel("v11.0.16", "2026-07-09")]
RUNNER = [rel("v13.2.0", "2026-09-18"), rel("v13.1.0", "2026-08-31"), rel("v13.0.0", "2026-08-03"),
          rel("v12.13.2", "2026-07-23"), rel("v12.13.1", "2026-07-18")]
SCHEDULE = [{"major": "15", "minor": "0", "release": "2026-04-16", "eol": "2027-07-15", "lts": True},
            {"major": "16", "minor": "0", "release": "2026-07-16", "eol": "2026-10-29", "lts": False},
            {"major": "19", "minor": "0", "release": "2027-04-15", "eol": "2028-07-13", "lts": True}]
TODAY = w.day("2026-09-25")


def verdict(forgejo="15.0.9+gitea-1.22.0", runner="forgejo-runner version v13.2.0",
            frel=None, rrel=None, schedule=None, today=TODAY):
    return w.judge(w.running_forgejo({"version": forgejo}), w.running_runner(runner),
                   w.releases(FORGEJO if frel is None else frel, "Forgejo"),
                   w.releases(RUNNER if rrel is None else rrel, "runner"),
                   SCHEDULE if schedule is None else schedule, today)[0]


def blind(**kw):
    try:
        verdict(**kw)
    except w.Blind:
        return True
    return False


# The healthy state: newest of both lines, a newer Forgejo major exists.
check("newest of own line, newer major exists: quiet", verdict() == [])

# Forgejo behind its own fix line.
f = verdict(forgejo="15.0.7+gitea-1.22.0")
check("Forgejo 15.0.7 while 15.0.9 exists: one finding", len(f) == 1 and "15.0.9" in f[0], f)
check("the finding counts the skipped fix releases", "2 fix release(s)" in f[0], f)

check("a newer major is quiet even with several releases of it",
      verdict(frel=[rel("v17.0.0", "2026-10-15"), rel("v17.0.1", "2026-10-20")] + FORGEJO) == [])
check("pre-releases and drafts do not count",
      verdict(frel=[rel("v15.0.10", "2026-09-20", pre=True), rel("v15.0.11", "2026-09-21", draft=True)] + FORGEJO) == [])
check("a tag that is not a plain version does not count",
      verdict(frel=[rel("v15.0.10-rc1", "2026-09-20"), rel("nightly", "2026-09-20")] + FORGEJO) == [])

# End of life of our line.
check("end of life far away: quiet", verdict(today=w.day("2027-06-01")) == [])
f = verdict(today=w.day("2027-06-20"))
check("end of life within 30 days: finding naming the next LTS",
      len(f) == 1 and "2027-07-15" in f[0] and "19" in f[0], f)
f = verdict(today=w.day("2027-08-01"))
check("end of life passed: finding says it has ended", len(f) == 1 and "has ended" in f[0], f)

# Runner behind its own major.
f = verdict(runner="forgejo-runner version v13.1.0")
check("runner 13.1.0 while 13.2.0 exists: one finding", len(f) == 1 and "13.2.0" in f[0], f)
check("a fresh runner major (under 30 days) is left alone",
      verdict(rrel=[rel("v14.0.0", "2026-09-20")] + RUNNER) == [])
f = verdict(rrel=[rel("v14.0.0", "2026-08-01")] + RUNNER)
check("a runner major superseded over 30 days ago: finding", len(f) == 1 and "superseded" in f[0], f)
f = verdict(runner="forgejo-runner version v6.3.1")
check("runner so old its major is not listed: finding, not blind",
      len(f) == 1 and "6.3.1" in f[0], f)

# Blind cases end with 2 in main() — never quietly with 0.
check("Forgejo line missing from the list: blind", blind(frel=[rel("v16.0.5", "2026-09-17")]))
check("our line missing from the schedule: blind", blind(schedule=SCHEDULE[1:]))
check("empty release list: blind", blind(frel=[]))
check("unreadable Forgejo version: blind", blind(forgejo="unknown"))
check("unreadable runner version: blind", blind(runner="bash: forgejo-runner: command not found"))

# main(): exit codes, ticket file, stable English title.
with tempfile.TemporaryDirectory() as d:
    def put(name, data):
        p = os.path.join(d, name)
        with open(p, "w", encoding="utf-8") as fh:
            fh.write(data if isinstance(data, str) else json.dumps(data))
        return p

    args = ["--forgejo-releases", put("fr.json", FORGEJO), "--runner-releases", put("rr.json", RUNNER),
            "--schedule", put("s.json", SCHEDULE), "--today", "2026-09-25", "--out", os.path.join(d, "issue.json")]
    rv = put("rv.txt", "forgejo-runner version v13.2.0\n")
    check("main: healthy is exit 0 and writes nothing",
          w.main(["--forgejo-version", put("ok.json", {"version": "15.0.9+gitea-1.22.0"}), "--runner-version", rv] + args) == 0
          and not os.path.exists(os.path.join(d, "issue.json")))
    code = w.main(["--forgejo-version", put("old.json", {"version": "15.0.2+gitea-1.22.0"}), "--runner-version", rv] + args)
    issue = json.load(open(os.path.join(d, "issue.json"), encoding="utf-8")) if code == 1 else {}
    check("main: behind is exit 1 with a ticket", code == 1 and issue.get("body"), code)
    check("main: the title is the stable one (no version in it)", issue.get("title") == w.TITLE, issue.get("title"))
    check("main: blind is exit 2",
          w.main(["--forgejo-version", put("bad.json", "not json"), "--runner-version", rv] + args) == 2)

# Every ticket title must be one CC's poller routes to the Developer as
# „Fehler #…“ (CI_FAILURE_TITLE in the CC server). A title without „failure“
# in its bracket lands with Aras as „Forgejo #…“ — measured with the first
# probes, #166 and #167.
CI_FAILURE_TITLE = re.compile(r"^\s*\[[^\]]*failure[^\]]*\]", re.I)
with open(os.path.join(HERE, "..", ".forgejo", "workflows", "version-watchdog.yml"), encoding="utf-8") as fh:
    titles = [w.TITLE] + re.findall(r'"title": "([^"]*)"', fh.read())
check("three ticket titles found (verdict, probe, blind)", len(titles) == 3, titles)
for t in titles:
    check(f"routed to the Developer: {t[:45]}…", bool(CI_FAILURE_TITLE.match(t)), t)

if failures:
    print(f"version-watchdog-selftest: RED — {len(failures)}: {', '.join(failures)}")
    sys.exit(1)
print("version-watchdog-selftest: green")
