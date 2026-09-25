#!/usr/bin/env python3
"""Guard: every text that lands in a Forgejo ticket is English.

WHY: nobody reads Forgejo but people who read code, and they read English
(cover sheet 2036, Aras in 2035a). A report ticket becomes a CC task, so the
rule for everything we read among ourselves holds for it too. Until 2036 this
guard held the opposite — real umlauts in German ticket text — which is why it
already knows every report site.

HOW IT DECIDES: a word in the prose of a ticket text counts as German when it
carries an umlaut or ß, when it is one of the German function words below
(none of them an English word), or when it is a transliteration of a German
word we spell with an umlaut elsewhere in the repo ("Waechter" → "Wächter")
and does not stand in the German UI texts (de.json) as it is.

WHAT IS SCANNED: only ticket text — titles, bodies, comments. Code comments
and log lines in the same files are out of scope, and so are regular
expressions: they read what other programs print. Markdown code (`…`, ```…```)
is skipped too — a quoted log tail or a command stays as it is.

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
    "tests/report-texts-english-selftest.py",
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
    # Patterns read what other programs print — they are code, not ticket text.
    patterns = {id(a) for n in ast.walk(node)
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                and isinstance(n.func.value, ast.Name) and n.func.value.id == "re"
                for arg in n.args[:1] for a in ast.walk(arg)}
    found = [n for n in ast.walk(node)
             if isinstance(n, ast.Constant) and isinstance(n.value, str)
             and id(n) not in docstrings and id(n) not in patterns
             and not IDENTIFIER.match(n.value)]
    found.sort(key=lambda n: (n.lineno, n.col_offset))
    return "\n".join(n.value for n in found)


def workflow_payloads(rel):
    src = read(rel)
    texts = []
    for m in re.finditer(r"python3 - > /tmp/issue\.json <<'PYEOF'\n(.*?)\n[ \t]*PYEOF\n", src, re.S):
        texts.append(strings_in(ast.parse(textwrap.dedent(m.group(1)))))
    for m in re.finditer(r"cat > /tmp/issue\.json <<JSON\n(.*?)\n[ \t]*JSON\n", src, re.S):
        texts.append(m.group(1))
    for m in re.finditer(r"printf '%s' '(\{[^\n]*\})' > /tmp/issue\.json", src):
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
    ".forgejo/scripts/report-failure.py": dict(
        functions=("rote_pruefungen", "_phase2", "befund_feld", "main"),
        constants=("NUR_PHASE",), assigned=("kommentar", "kopf")),
    ".forgejo/scripts/nachbau-waechter.py": dict(
        functions=("liste", "text"), constants=("TITEL",)),
    ".forgejo/scripts/deploy-watchdog.py": dict(
        functions=("text_bauen", "messung_text", "grund_text", "ursache_finden", "ursache_ermitteln",
                   "anhang_text", "deckung_urteil", "deckung_text",
                   "rueckwaerts_text", "letzte_laeufe",
                   "entwarnung_text", "dauer", "utc_text"),
        constants=("TITEL_STILLSTAND", "TITEL_UNGEPRUEFT", "TITEL_RUECKWAERTS")),
    ".forgejo/scripts/ssh-flut-waechter.py": dict(
        functions=("beurteilen",), constants=("TITEL",), assigned=("zeilen",)),
    ".forgejo/scripts/version-watchdog.py": dict(
        functions=("judge", "text"), constants=("TITLE",)),
    ".forgejo/scripts/worktree-foreign.py": dict(
        functions=("urteilen", "text_bauen"), constants=("TITEL",)),
    ".forgejo/scripts/delivery-check.py": dict(
        functions=("ziel_pruefen", "minisign_pruefen", "text_bauen", "main"),
        constants=("TITEL", "TITEL_STUMM")),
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


# German function words that are not English words. „die", „was", „war",
# „hat", „an", „in", „so", „also" and the like are left out on purpose.
GERMAN_WORDS = frozenset("""
aber alle alles auch auf aus bei beim bereits bitte bleibt dann darf das dass
dem den der des diese diesem diesen dieser dieses doch dort durch ein eine
einem einen einer eines erst fehlgeschlagen fuer gegen geht gibt hier ist
jetzt kann kein keine keinen keiner liegt laeuft lief mehr mit muss nach nicht
nichts noch nur oder ohne schon seit sich sind soll steht ueber und uns unter
vom von vor warum weil weiter wenn werden wie wieder wird wurde zum zur zwischen
""".split())


def german(text, proper, ui):
    bad = set()
    words = []
    for token in TOKEN.findall(prose(text)):
        token = token.strip(".-")
        if not NAME_LIKE.search(token):
            words.extend(WORD.findall(token))
    for word in words:
        lower = word.lower()
        if UMLAUT.search(word) or lower in GERMAN_WORDS:
            bad.add(word)
            continue
        if lower in ui:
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

    # Sanity: the rule separates at all — German fires three ways, English
    # from these very payloads stays quiet.
    check("rule fires on German",
          german("Der Lauf ist rot, Geraete-Abgleich prüfen", proper, ui)
          == ["Der", "Geraete→geräte", "ist", "prüfen"])
    check("rule stays quiet on English",
          german("The deploy was stopped: the gate is red, so nothing went out. "
                 "Please fix and push again; `backup-secrets.sh pruefen` stays.", proper, ui) == [])

    listed = subprocess.run(["git", "grep", "-l", "report-failure", "--", ":!node_modules"],
                            cwd=ROOT, capture_output=True, text=True).stdout.split()
    # A script that only WRITES the payload a workflow posts does not name
    # report-failure.py itself — its entry in SCRIPTS brings it in.
    sites = sorted(set(f for f in listed if f not in NOT_REPORT_SITES) | set(SCRIPTS))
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
        bad = sorted({b for t in texts for b in german(t, proper, ui)})
        check(f"{rel}: ticket text is English ({len(texts)} text(s))", not bad,
              "German: " + ", ".join(bad))

    if failures:
        print(f"Report-text English guard RED — {len(failures)} check(s): {', '.join(failures)}",
              file=sys.stderr)
        return 1
    print("Report-text English guard green.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
