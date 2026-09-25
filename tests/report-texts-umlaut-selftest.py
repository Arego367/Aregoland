#!/usr/bin/env python3
"""Guard: every text that lands in a Forgejo ticket is written with real umlauts.

WHY: a report ticket becomes an AL task and is read by humans, so it is proper
German — "Geräte-Abgleich", not "Geraete-Abgleich". The posting path carries
umlauts fine (json.dumps escapes them to \\uXXXX, Forgejo decodes them); the
transliteration only ever came from our own source text, and it crept in
unnoticed at several report sites at once.

HOW IT DECIDES without firing on legitimate spellings: a naive ae/oe/ue scan
would flag "manuell", "neue", "Bauen", "Messwerte". So a word only counts as
transliterated when its umlaut form (ae→ä, oe→ö, ue→ü, ss→ß, any combination)
is a word we spell that way somewhere else in the repo, AND the word itself is
not used as-is in the German UI texts (de.json), which are proper German by
definition. "Geraete" → "Geräte" exists → red. "manuell" → "manüll" does not →
quiet. "muss" → "muß" might exist in some old file, but "muss" stands in de.json
→ quiet.

WHAT IS SCANNED: only ticket text — titles, bodies, comments. Code comments and
log lines in the same files are out of scope. Markdown code (`…`, ```…```) is
skipped too: commands and identifiers stay as they are ("backup-secrets.sh
pruefen").

NO SILENT GAPS: every tracked file that calls report-failure.py must be covered
here, and every selector must still find its text. A new report site or a
renamed function turns this test red instead of dropping out of the scan.

Pure computation: no network, no server. Runs in phase 0 of the deploy gate.
"""

import ast
import itertools
import json
import os
import re
import subprocess
import sys
import textwrap

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
WORD = re.compile(r"[A-Za-zÄÖÜäöüß]+")
UMLAUT = re.compile(r"[ÄÖÜäöüß]")
IDENTIFIER = re.compile(r"^[a-z_][a-z0-9_]*$")
# A token with a digit, underscore, slash, inner dot or `$` is a name, a path or
# a variable ("erlaubt4_eintraege", "/tmp/waechter-diagnose.txt", "$koerper").
TOKEN = re.compile(r"[\w$./-]+")
NAME_LIKE = re.compile(r"[\d_/.$]")
PAIRS = (("ae", "ä"), ("oe", "ö"), ("ue", "ü"), ("ss", "ß"))

# Tracked files that mention report-failure.py without posting through it.
NOT_REPORT_SITES = {
    ".gitignore",
    "tests/core-flows-gate.sh",
    "tests/deploy-gate-stand-selftest.sh",
    "tests/deploy-watchdog-selftest.py",
    "tests/report-failure-address.smoke.mjs",
    "tests/report-failure-befund.smoke.mjs",
    "tests/report-failure-outdated.smoke.mjs",
    "tests/ssh-flut-waechter-selftest.py",
    "tests/report-texts-umlaut-selftest.py",
}

failures = []


def check(name, condition, hint=""):
    if condition:
        print(f"  ok   {name}")
    else:
        print(f"  RED  {name}  {hint}")
        failures.append(name)


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


# ── Corpus ───────────────────────────────────────────────────────────────────

def ui_words():
    words = set()

    def walk(node):
        if isinstance(node, dict):
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)
        elif isinstance(node, str):
            words.update(w.lower() for w in WORD.findall(node))

    walk(json.loads(read("src/i18n/locales/de.json")))
    return words


def umlaut_words():
    out = subprocess.run(
        ["git", "grep", "-hoI", "-E", "[A-Za-zÄÖÜäöüß]*[ÄÖÜäöüß][A-Za-zÄÖÜäöüß]*",
         "--", ":!node_modules"],
        cwd=ROOT, capture_output=True, check=False)
    # 0 = hits, 1 = no hits; anything else means git itself failed.
    if out.returncode not in (0, 1):
        raise SystemExit("git grep failed: " + out.stderr.decode("utf-8", "replace"))
    return {w.lower() for w in out.stdout.decode("utf-8", "replace").split()}


# ── Extraction ───────────────────────────────────────────────────────────────

def strings_in(node):
    """All string constants below an AST node, in source order — without
    docstrings (they are code comments) and without bare identifiers such as
    dict keys ("oberflaeche")."""
    docstrings = {id(n.body[0].value) for n in ast.walk(node)
                  if isinstance(n, (ast.FunctionDef, ast.Module)) and n.body
                  and isinstance(n.body[0], ast.Expr) and isinstance(n.body[0].value, ast.Constant)}
    found = [n for n in ast.walk(node)
             if isinstance(n, ast.Constant) and isinstance(n.value, str)
             and id(n) not in docstrings and not IDENTIFIER.match(n.value)]
    found.sort(key=lambda n: (n.lineno, n.col_offset))
    return "\n".join(n.value for n in found)


def workflow_payloads(rel):
    src = read(rel)
    texts = []
    for m in re.finditer(r"python3 - > /tmp/issue\.json <<'PYEOF'\n(.*?)\n[ \t]*PYEOF\n", src, re.S):
        texts.append(strings_in(ast.parse(textwrap.dedent(m.group(1)))))
    for m in re.finditer(r"cat > /tmp/issue\.json <<JSON\n(.*?)\n[ \t]*JSON\n", src, re.S):
        texts.append(m.group(1))
    return texts


def python_selectors(rel, functions=(), constants=(), assigned=()):
    """Texts from named functions, module constants, and names assigned or
    appended to inside any function (e.g. `zeilen = [...]`, `zeilen.append(...)`)."""
    tree = ast.parse(read(rel))
    texts, missing = [], []
    by_name = {n.name: n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
    for name in functions:
        if name in by_name:
            texts.append(strings_in(by_name[name]))
        else:
            missing.append(name + "()")
    for name in constants:
        hits = [n for n in tree.body if isinstance(n, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == name for t in n.targets)]
        if hits:
            texts.extend(strings_in(n.value) for n in hits)
        else:
            missing.append(name)
    for name in assigned:
        hits = []
        for n in ast.walk(tree):
            if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in n.targets):
                hits.append(n.value)
            elif (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                  and isinstance(n.func.value, ast.Name) and n.func.value.id == name
                  and n.func.attr in ("append", "extend")):
                hits.extend(n.args)
        if hits:
            texts.extend(strings_in(h) for h in hits)
        else:
            missing.append(name + " = …")
    return texts, missing


def shell_selectors(rel):
    src = read(rel)
    texts, missing = [], []
    for label, pattern in (
            ("TITEL=", r"^\s*TITEL=\"\[[^\n]*"),
            ("koerper_bauen()", r"^koerper_bauen\(\) \{\n.*?\n\}"),
            ("melde-test)", r"^\s*melde-test\)\n.*?;;")):
        hits = re.findall(pattern, src, re.S | re.M)
        if hits:
            texts.extend("\n".join(l for l in h.splitlines() if not l.lstrip().startswith("#"))
                         for h in hits)
        else:
            missing.append(label)
    return texts, missing


# Script report sites: which parts of the file are ticket text.
SCRIPTS = {
    ".forgejo/scripts/report-failure.py": dict(assigned=("kommentar",)),
    ".forgejo/scripts/deploy-watchdog.py": dict(
        functions=("text_bauen", "messung_text", "grund_text", "ursache_finden", "ursache_ermitteln",
                   "anhang_text", "deckung_urteil", "deckung_text",
                   "rueckwaerts_text", "letzte_laeufe",
                   "entwarnung_text", "dauer", "utc_text"),
        constants=("TITEL_STILLSTAND", "TITEL_UNGEPRUEFT", "TITEL_RUECKWAERTS")),
    ".forgejo/scripts/ssh-flut-waechter.py": dict(
        functions=("beurteilen",), constants=("TITEL",), assigned=("zeilen",)),
    ".forgejo/scripts/worktree-foreign.py": dict(
        functions=("urteilen", "text_bauen"), constants=("TITEL",)),
    ".forgejo/scripts/delivery-check.py": dict(
        functions=("ziel_pruefen", "minisign_pruefen", "text_bauen", "main"),
        constants=("TITEL",)),
}
SHELL = ("deploy/backup-waechter.sh",)


def prose(text):
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    return re.sub(r"`[^`]*`", " ", text)


def spellings(word):
    """Every umlaut spelling reachable by replacing some of the digraphs."""
    lower = word.lower()
    spots = [(i, a, b) for a, b in PAIRS for i in range(len(lower)) if lower.startswith(a, i)]
    out = set()
    for size in range(1, min(len(spots), 4) + 1):
        for combo in itertools.combinations(spots, size):
            starts = sorted(i for i, _, _ in combo)
            if any(y - x < 2 for x, y in zip(starts, starts[1:])):
                continue  # overlapping digraphs ("sss", "uee")
            s = lower
            for i, a, b in sorted(combo, reverse=True):
                s = s[:i] + b + s[i + len(a):]
            out.add(s)
    return out


def transliterated(text, proper, ui):
    bad = set()
    words = []
    for token in TOKEN.findall(prose(text)):
        token = token.strip(".-")
        if not NAME_LIKE.search(token):
            words.extend(WORD.findall(token))
    for word in words:
        if UMLAUT.search(word) and not any(a in word.lower() for a, _ in PAIRS):
            continue
        if word.lower() in ui:
            continue
        hits = sorted(s for s in spellings(word) if s in proper)
        if hits:
            bad.add(f"{word}→{hits[0]}")
    return sorted(bad)


def main():
    proper = umlaut_words()
    ui = ui_words()
    check("corpus is not empty", len(proper) > 1000 and len(ui) > 1000,
          f"({len(proper)} umlaut words, {len(ui)} UI words)")

    # Sanity: the rule separates at all — a known transliteration fires,
    # legitimate spellings from these very payloads stay quiet.
    check("rule fires on a transliteration",
          transliterated("Geraete-Abgleich ausgefuehrt, Aenderung dafuer", proper, ui)
          == ["Aenderung→änderung", "Geraete→geräte", "ausgefuehrt→ausgeführt", "dafuer→dafür"])
    check("rule stays quiet on legitimate spellings",
          transliterated("manuell neue Bauen Messwerte Regressionstest nachschauen muss "
                         "`backup-secrets.sh pruefen`", proper, ui) == [])

    listed = subprocess.run(["git", "grep", "-l", "report-failure", "--", ":!node_modules"],
                            cwd=ROOT, capture_output=True, text=True).stdout.split()
    sites = [f for f in listed if f not in NOT_REPORT_SITES]
    check("report sites found", len(sites) >= 8, f"({len(sites)})")

    for rel in sorted(sites):
        if rel.startswith(".forgejo/workflows/"):
            texts, missing = workflow_payloads(rel), []
            calls_with_file = re.search(r"report-failure\.py /tmp/issue\.json", read(rel))
            script_made = re.search(r"\.forgejo/scripts/(?!report-failure)[\w-]+\.py\b[^\n]*/tmp/", read(rel))
            if calls_with_file and not texts and not script_made:
                missing = ["an issue.json heredoc this test can read"]
        elif rel in SCRIPTS:
            texts, missing = python_selectors(rel, **SCRIPTS[rel])
        elif rel in SHELL:
            texts, missing = shell_selectors(rel)
        else:
            texts, missing = [], ["an entry in SCRIPTS or SHELL (new report site?)"]
        check(f"{rel}: every ticket text located", not missing, "missing: " + ", ".join(missing))
        bad = sorted({b for t in texts for b in transliterated(t, proper, ui)})
        check(f"{rel}: ticket text with real umlauts ({len(texts)} text(s))", not bad,
              "transliterated: " + ", ".join(bad))

    if failures:
        print(f"Report-text umlaut guard RED — {len(failures)} check(s): {', '.join(failures)}",
              file=sys.stderr)
        return 1
    print("Report-text umlaut guard green.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
