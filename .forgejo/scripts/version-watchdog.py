#!/usr/bin/env python3
"""Verdict of the version watchdog (cover sheet 1416d, card 0.100).

WHY IT EXISTS: on 25.09.2026 Forgejo stood seven fix releases behind its own
line and the runner seven majors behind — and nothing and nobody was meant to
notice. Not an old version was the hole, but that nobody was in charge. This
verdict is the one in charge: it compares what RUNS against what its own line
has published, and stays silent otherwise.

WHAT COUNTS AS A FINDING — deliberately not "there is a new release":
  * Forgejo is behind the newest fix release of ITS OWN major (15.0.7 while
    15.0.9 exists). A newer major alone is not a finding.
  * Forgejo's major reaches its end of life within EOL_WARN_DAYS (the dates
    come from Forgejo's own release schedule) — then the next LTS is named.
  * The runner is behind the newest release of its own major. The runner has
    no fix-only line: fixes land in the newest minor of the current major.
  * The runner's major has been superseded for more than SUPERSEDED_DAYS —
    an old runner major gets no fixes at all. A fresh major is left alone for
    that long, so a release day is never a finding.

INPUT (files the workflow fetched; this script touches no network):
  --forgejo-version  JSON of GET /api/v1/version of the running Forgejo
  --runner-version   output of `forgejo-runner --version` of the running runner
  --forgejo-releases JSON list of Forgejo releases (Codeberg API)
  --runner-releases  JSON list of runner releases (code.forgejo.org API)
  --schedule         Forgejo's release-schedule.json
  --today            YYYY-MM-DD (the workflow passes the date; tests pin it)

EXIT: 0 = quiet, 1 = finding (ticket text in /tmp/issue.json, or --out),
      2 = the measurement is unusable — the watchdog is blind and reports
      itself through the failure branch of the workflow.
"""

import argparse
import datetime
import json
import re
import sys

TITLE = "[Version-Watchdog-Failure] Forgejo or its runner is behind its own release line"
# 2459a — the check ID the central ledger counts under: language-neutral, never the title.
CHECK_ID = "version-watchdog/finding"
EOL_WARN_DAYS = 30
SUPERSEDED_DAYS = 30
RELEASE = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)$")
FORGEJO_RUNNING = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:[+-].*)?$")
RUNNER_RUNNING = re.compile(r"\bv?(\d+)\.(\d+)\.(\d+)\b")


class Blind(Exception):
    """The measurement cannot carry a verdict."""


def version_text(v):
    return "%d.%d.%d" % v


def releases(entries, what):
    """Published, final releases as [(version, date, url)] — newest first."""
    if not isinstance(entries, list) or not entries:
        raise Blind(f"the {what} release list is empty or not a list")
    found = []
    for e in entries:
        if not isinstance(e, dict) or e.get("prerelease") or e.get("draft"):
            continue
        m = RELEASE.match(str(e.get("tag_name", "")))
        if not m:
            continue
        date = str(e.get("published_at") or e.get("created_at") or "")[:10]
        found.append((tuple(int(x) for x in m.groups()), date, e.get("html_url") or ""))
    if not found:
        raise Blind(f"the {what} release list holds no final release")
    return sorted(found, reverse=True)


def running_forgejo(data):
    m = FORGEJO_RUNNING.match(str((data or {}).get("version", "")).strip()) if isinstance(data, dict) else None
    if not m:
        raise Blind(f"the running Forgejo version is not readable: {data!r}")
    return tuple(int(x) for x in m.groups())


def running_runner(text):
    m = RUNNER_RUNNING.search(text or "")
    if not m or "runner" not in (text or ""):
        raise Blind(f"the running runner version is not readable: {text!r}")
    return tuple(int(x) for x in m.groups())


def day(text):
    return datetime.date.fromisoformat(text)


def found(findings, check, plain, sentence):
    """One finding: `check` is its fixed name (the ledger counts under it,
    6357), `plain` the short reason without markdown, `sentence` the line
    for the ticket."""
    findings.append({"check": check, "plain": plain, "sentence": sentence})


def befund(findings):
    """6357 — the finding NAMED for report-failure.py (field `befund`).

    A finding is no red check of a log: without this the reader found no red
    step in the body and every report stood as „nicht ablesbar ::
    version-watchdog/finding" — three times, nobody could tell from the count
    what was behind. Now each finding is its own check with its reason.
    """
    return {"lesbar": True, "phase": None, "weitere": 0, "grund": None,
            "pruefungen": [{"pruefung": "version-watchdog: " + f["check"],
                            "zusicherung": f["plain"]} for f in findings]}


def judge(forgejo_now, runner_now, forgejo_rel, runner_rel, schedule, today):
    """Return (findings, facts): findings are sentences for the ticket, facts
    are what was measured — printed on every run, quiet or not."""
    findings = []
    major = forgejo_now[0]

    own = [r for r in forgejo_rel if r[0][0] == major]
    if not own:
        raise Blind(f"no Forgejo release of our line {major}.x in the list — the list is too short or our line is gone")
    newest = own[0]
    facts = [f"Forgejo running {version_text(forgejo_now)}, newest of line {major}: {version_text(newest[0])}"]
    if newest[0] > forgejo_now:
        behind = sum(1 for r in own if r[0] > forgejo_now)
        found(findings, "Forgejo behind its own line",
            f"runs {version_text(forgejo_now)}, its line has {version_text(newest[0])}",
            f"**Forgejo** runs `{version_text(forgejo_now)}`, its own line has `{version_text(newest[0])}` "
            f"(published {newest[1]}) — {behind} fix release(s) behind. Release: {newest[2]}")

    if not isinstance(schedule, list):
        raise Blind("the release schedule is not a list")
    line = [s for s in schedule if isinstance(s, dict) and str(s.get("major")) == str(major)]
    if not line or not line[0].get("eol"):
        raise Blind(f"the release schedule does not name line {major}")
    eol = day(line[0]["eol"])
    facts.append(f"line {major} ends on {eol.isoformat()}")
    if (eol - today).days <= EOL_WARN_DAYS:
        after = [s for s in schedule if isinstance(s, dict) and s.get("lts") and s.get("release")
                 and int(s.get("major", 0)) > major]
        nxt = f"the next LTS line is {after[0]['major']} (released {after[0]['release']})" if after else "no later LTS line is scheduled yet"
        state = "has ended" if eol < today else "ends"
        found(findings, "Forgejo line near its end of life",
            f"line {major} {state} on {eol.isoformat()}",
            f"**Forgejo line {major}** {state} on {eol.isoformat()} (Forgejo's release schedule) — {nxt}.")

    rmajor = runner_now[0]
    rown = [r for r in runner_rel if r[0][0] == rmajor]
    later = [r for r in runner_rel if r[0][0] > rmajor]
    if not rown and not later:
        raise Blind(f"no runner release of our major {rmajor}.x or later in the list")
    if not rown:
        # So far behind that the whole list is later majors: that is the
        # finding at its strongest, never a reason to go blind.
        facts.append(f"runner running {version_text(runner_now)}, not among the listed releases")
        found(findings, "runner major not listed",
            f"runs {version_text(runner_now)}, newest is {version_text(runner_rel[0][0])}",
            f"**Runner** runs `{version_text(runner_now)}`; none of the newest {len(runner_rel)} runner releases "
            f"belongs to its major {rmajor} — the oldest listed is `{version_text(runner_rel[-1][0])}` "
            f"({runner_rel[-1][1]}), the newest `{version_text(runner_rel[0][0])}`. An old runner major gets no fixes.")
        return findings, facts
    rnewest = rown[0]
    facts.append(f"runner running {version_text(runner_now)}, newest of major {rmajor}: {version_text(rnewest[0])}")
    if rnewest[0] > runner_now:
        found(findings, "runner behind its own major",
            f"runs {version_text(runner_now)}, its major has {version_text(rnewest[0])}",
            f"**Runner** runs `{version_text(runner_now)}`, its own major has `{version_text(rnewest[0])}` "
            f"(published {rnewest[1]}). Release: {rnewest[2]}")
    if later:
        first = min(later, key=lambda r: r[0])
        if first[1] and (today - day(first[1])).days > SUPERSEDED_DAYS:
            found(findings, "runner major superseded",
                f"major {rmajor} superseded since {first[1]}",
                f"**Runner major {rmajor}** is superseded: `{version_text(first[0])}` came out on {first[1]}, "
                f"newest is `{version_text(runner_rel[0][0])}`. An old runner major gets no fixes.")
    return findings, facts


def text(findings, run_url):
    lines = ["The weekly version watchdog found the running Forgejo or its runner behind its own release line.", ""]
    lines += [f"* {f['sentence']}" for f in findings]
    lines += ["",
              "**What to do:** raise the version as card 0.99 in `0 App Module.md` describes (runner image, compose tag, "
              "`validate` before a runner major) and read the release notes of every skipped release first.",
              "",
              "Not a finding: a new Forgejo major while ours is still maintained. The rules are in "
              "`.forgejo/scripts/version-watchdog.py` (card 0.100)."]
    if run_url:
        lines += ["", f"Run: {run_url}"]
    return "\n".join(lines)


def load(path, as_json=True):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f) if as_json else f.read()
    except (OSError, ValueError) as e:
        raise Blind(f"{path} is not readable: {e}")


def main(argv=None):
    p = argparse.ArgumentParser()
    for name in ("forgejo-version", "runner-version", "forgejo-releases", "runner-releases", "schedule", "today"):
        p.add_argument("--" + name, required=True)
    p.add_argument("--run-url", default="")
    p.add_argument("--out", default="/tmp/issue.json")
    a = p.parse_args(argv)
    try:
        findings, facts = judge(
            running_forgejo(load(a.forgejo_version)),
            running_runner(load(a.runner_version, as_json=False)),
            releases(load(a.forgejo_releases), "Forgejo"),
            releases(load(a.runner_releases), "runner"),
            load(a.schedule),
            day(a.today))
    except (Blind, ValueError) as e:
        print(f"[version-watchdog] measurement unusable: {e}")
        return 2
    for f in facts:
        print(f"[version-watchdog] {f}")
    if not findings:
        print("[version-watchdog] Forgejo and runner are on the newest release of their line — no report.")
        return 0
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"title": TITLE, "id": CHECK_ID, "body": text(findings, a.run_url),
                   "befund": befund(findings)}, f, ensure_ascii=False)
    print(f"[version-watchdog] {len(findings)} finding(s) — report written to {a.out}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
