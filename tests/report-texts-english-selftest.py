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

WHAT IS SCANNED: the text a report site can put into a ticket — titles,
bodies, comments. Code comments and regular expressions are out of scope: the
first are not strings, the second read what other programs print. Markdown code
(`…`, ```…```) is skipped too — a quoted log tail or a command stays as it is —
and so are HTML-comment markers and counting keys: programs read those back.

NO LIST TO KEEP (2458): the report sites are found, not listed — every tracked
code file outside tests/ that names report-failure, plus every Python script
such a file runs. A Python site is read whole (all its string constants: log
lines are code, and code is English too, A14); a shell site by its quoted
strings and heredocs; a workflow by its issue.json payloads. A new report site
is scanned the day it appears, without anybody adding it here.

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

# Only code can post a ticket; tests name report-failure to test it.
SITE_SUFFIXES = (".py", ".sh", ".yml")
# A Python script a report site runs is a report site too — it may write the
# payload without naming report-failure itself.
RUN_SCRIPT = re.compile(r"(?:\.forgejo|deploy)/scripts/[\w-]+\.py\b|deploy/[\w-]+\.py\b")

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

def is_environ(node):
    """`os.environ` (or a bare `environ` imported from os)."""
    return ((isinstance(node, ast.Attribute) and node.attr == "environ")
            or (isinstance(node, ast.Name) and node.id == "environ"))


def env_name_args(node):
    """The variable-name constants of one environment lookup: the first
    argument of `os.environ.get/pop/setdefault(…)` and `os.getenv(…)`, or the
    subscript of `os.environ[…]`."""
    if isinstance(node, ast.Call) and node.args:
        f = node.func
        if ((isinstance(f, ast.Attribute) and f.attr in ("get", "pop", "setdefault") and is_environ(f.value))
                or (isinstance(f, ast.Attribute) and f.attr == "getenv")
                or (isinstance(f, ast.Name) and f.id == "getenv")):
            return [node.args[0]]
    if isinstance(node, ast.Subscript) and is_environ(node.value):
        return [node.slice]
    return []


def strings_in(node):
    """All string constants below an AST node, in source order — without
    docstrings (they are code comments) and without bare identifiers such as
    dict keys ("oberflaeche")."""
    docstrings = {id(n.body[0].value) for n in ast.walk(node)
                  if isinstance(n, (ast.FunctionDef, ast.Module)) and n.body
                  and isinstance(n.body[0], ast.Expr) and isinstance(n.body[0].value, ast.Constant)}
    # A counting key (`"%s :: %s" % …`, report-failure.py `schluessel`) is data
    # CC reads back, not prose — its words are a protocol, fixed on both sides.
    keys = {id(a) for n in ast.walk(node)
            if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Mod)
            and isinstance(n.left, ast.Constant) and isinstance(n.left.value, str) and " :: " in n.left.value
            for a in ast.walk(n)}
    # Patterns read what other programs print — they are code, not ticket text.
    patterns = {id(a) for n in ast.walk(node)
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                and isinstance(n.func.value, ast.Name) and n.func.value.id == "re"
                for arg in n.args[:1] for a in ast.walk(arg)}
    # An environment variable name (`os.environ.get("GEPRUEFT")`,
    # `os.getenv(…)`, `os.environ["…"]`) is a name the workflow hands over —
    # code, not ticket text (6004: it read "GEPRUEFT" as German prose).
    env_names = {id(a) for n in ast.walk(node) for a in env_name_args(n)}
    found = [n for n in ast.walk(node)
             if isinstance(n, ast.Constant) and isinstance(n.value, str)
             and id(n) not in docstrings and id(n) not in patterns and id(n) not in keys
             and id(n) not in env_names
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


def python_texts(rel):
    """Every string of a Python site, as one text."""
    return [strings_in(ast.parse(read(rel)))]


HEREDOC = re.compile(r"<<-?\s*['\"]?(\w+)['\"]?[^\n]*\n(.*?)\n[ \t]*\1[ \t]*$", re.S | re.M)


def shell_texts(rel):
    """Heredoc bodies and double-quoted strings of a shell site — without
    comment lines. Bare words are commands and variables, not text."""
    src = "\n".join(l for l in read(rel).splitlines() if not l.lstrip().startswith("#"))
    texts = [m.group(2) for m in HEREDOC.finditer(src)]
    rest = HEREDOC.sub("", src)
    texts.extend(m.group(1) for m in re.finditer(r'"((?:[^"\\]|\\.)*)"', rest, re.S))
    return texts


def report_sites():
    """The report sites, found: code outside tests/ naming report-failure, plus
    the Python scripts those files run."""
    listed = subprocess.run(["git", "grep", "-l", "report-failure", "--", ":!node_modules", ":!tests/"],
                            cwd=ROOT, capture_output=True, text=True).stdout.split()
    sites = {f for f in listed if f.endswith(SITE_SUFFIXES)}
    for rel in list(sites):
        sites.update(m.group(0) for m in RUN_SCRIPT.finditer(read(rel))
                     if os.path.isfile(os.path.join(ROOT, m.group(0))))
    return sorted(sites)


def prose(text):
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    # An HTML comment is a marker a program searches for, never shown.
    text = re.sub(r"<!--.*?-->", " ", text, flags=re.S)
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

    # Sanity: an environment variable name is code, never ticket text — but
    # the text around it still is (6004).
    env_probe = strings_in(ast.parse(
        "t = 'Tested: ' + os.environ.get('GEPRUEFT', '') + os.getenv('WAECHTER', '')"
        " + os.environ['PRUEFUNG']\nu = 'Der Lauf'"))
    check("environment variable names are not ticket text",
          german(env_probe, proper, ui) == ["Der"], repr(env_probe))

    sites = report_sites()
    check("report sites found", len(sites) >= 8, f"({len(sites)})")

    for rel in sites:
        missing = []
        if rel.startswith(".forgejo/workflows/"):
            texts = workflow_payloads(rel)
            calls_with_file = re.search(r"report-failure\.py /tmp/issue\.json", read(rel))
            script_made = re.search(r"\.forgejo/scripts/(?!report-failure)[\w-]+\.py\b[^\n]*/tmp/", read(rel))
            if calls_with_file and not texts and not script_made:
                missing = ["an issue.json heredoc this test can read"]
        elif rel.endswith(".py"):
            texts = python_texts(rel)
        else:
            texts = shell_texts(rel)
            if not texts:
                missing = ["a quoted string or heredoc"]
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
