// Smoke-Test: die Sicherungen leben genau so lange wie zugesagt (R6) — und der
// Prüflauf meldet nur, was das Aufräumen auch wirklich hätte wegräumen können.
//
// DER FEHLER, DEN ES HIER GAB (Deckblatt 1335, Forgejo #89):
// Zwei Dinge zusammen, und nur beide zusammen erklären den Zustand.
//   (a) Beide Skripte fragten mit `find -mtime +7`, was über der Frist liegt.
//       Das rundet das Alter auf ganze Tage AB und verlangt dann „mehr als 7" —
//       es greift also erst ab acht vollen Tagen. Was täglich zur selben Uhrzeit
//       entsteht, lebt damit einen ganzen Tag zu lang.
//   (b) Das Aufräumen läuft einmal am Tag. Alles, was NACH einem Lauf über die
//       Frist wandert, liegt bis zum nächsten Lauf über der Frist — bis zu 24
//       Stunden, und kein Aufräumen kann in dieser Zeit etwas daran ändern.
// Beobachtet am 25.08.2026: neun Stände statt sieben auf dem Bau-Server
// (17.–25.08.), acht statt sieben im Eingang. Der Wächter zwei Stunden nach dem
// Aufräum-Lauf sah täglich denselben zu alten Stand und meldete „Aufräumen
// greift nicht (R6)" — und das war wahr und mit (a)+(b) nicht abstellbar.
//
// DIE REGEL, DIE DARAUS FOLGT: ein Aufräumen im Tagestakt hält „höchstens sieben
// Tage" nur ein, wenn es schon wegräumt, was vor seinem NÄCHSTEN Lauf sieben
// Tage erreicht — der Vorlauf ist also keine gewählte Marge, sondern genau ein
// Aufräum-Takt. Geprüft wird gegen die Frist selbst, damit der Alarm ehrlich
// bleibt.
//
// WAS HIER FESTGENAGELT WIRD — die drei Aussagen, die zusammen den Fall decken:
//   1. Was über der Frist liegt, ist nach dem Aufräum-Lauf WEG. Auch die Datei,
//      die exakt eine Sekunde nach dem Lauf entstanden ist (der Fall oben).
//   2. Was noch nicht über der Frist liegt, BLEIBT. Sonst wäre die Frist nur
//      dadurch eingehalten, dass zu früh gelöscht wird.
//   3. Nach dem Aufräumen findet `pruefen` nichts mehr — auch nicht Stunden
//      später, wenn der Wächter läuft. Und umgekehrt: läuft das Aufräumen NICHT,
//      schlägt `pruefen` an. Das ist der Punkt, an dem sich „repariert" von
//      „Alarm abgestellt" unterscheidet.
// Dazu der Dauerlauf über 14 Tage, der den beobachteten Zustand nachstellt:
// jeden Tag erst aufräumen, dann sichern. Im Eingang dürfen nie mehr als
// $AUFBEWAHRUNG_TAGE Stände liegen (beobachtet waren es 9).
//
// Die Uhr wird nicht gestellt — stattdessen tragen die Testdateien ihr Alter im
// Zeitstempel, und „zwei Stunden später" heißt: alle Zeitstempel zwei Stunden
// zurücksetzen. Damit ist der Test frei von Wartezeiten und kann nicht flackern.
//
// THE PERIOD HANGS ON THE PLACE, NOT ON THE NAME (1368):
// Until then each cleanup matched only its own name pattern, and whatever lay
// beside it never ran out — a hand backup made before an upgrade lay 103 days
// past its period on the build server (1366). Pinned here, for all three
// scripts alike:
//   6. Whatever lies in the folder past the period goes, whatever it is called,
//      file or folder; a folder counts as old as the youngest thing in it.
//   7. The wider delete has a tight bolt: a folder that is not unambiguous
//      (empty, relative, a symlink, `..`, fewer than two levels below `/`) is
//      refused and nothing is deleted. The predicate is checked on its own,
//      NEVER by pointing a real cleanup at `/`.
//   8. The guard and the delete are the same text in all three scripts.
//
// Läuft als:  npx tsx tests/backup-aufbewahrung.smoke.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, utimesSync, statSync, chmodSync, realpathSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const TAG = 86400;
const FRIST_TAGE = 7;              // AUFBEWAHRUNG_TAGE, Standard beider Skripte
const VORLAUF_S = 24 * 60 * 60;    // AUFRAEUM_VORLAUF_MIN, Standard beider Skripte
const TAKT_S = 24 * 60 * 60;       // so oft läuft das Aufräumen (Cron, täglich)
const FRIST_S = FRIST_TAGE * TAG;

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// Canonical, because the guard refuses a folder behind a symlink.
const arbeit = realpathSync(mkdtempSync(path.join(tmpdir(), "backup-frist-")));
const zertifikat = path.join(arbeit, "zertifikat-attrappe.pem");
writeFileSync(zertifikat, "nur da, damit `pruefen` nicht am fehlenden Zertifikat scheitert\n");

// ── Die beiden Skripte hinter einer gemeinsamen Bedienung ────────────────────
// Sie sichern dasselbe Versprechen an zwei Orten: der App-Server liefert, der
// Bau-Server nimmt an und sichert daneben seine eigenen Geheimnisse. Ein Fehler
// in der Frist ist an beiden Orten derselbe Fehler, also wird auch beides
// gleich geprüft.
const SEITEN = [
  {
    name: "backup-secrets.sh (eigene Sicherung des Bau-Servers)",
    skript: path.join(root, "deploy/backup-secrets.sh"),
    ordner: path.join(arbeit, "aregoland"),
    datei: (i) => `sicherung-${String(i).padStart(4, "0")}.cms`,
    umgebung: (o) => ({
      AREGOLAND_BACKUP_DIR: o,
      AREGOLAND_BACKUP_ZERT: zertifikat,
      // Ohne Ziel-Datei gilt die Rolle „lokal sichern" — nur die hat eine
      // Aufbewahrung. Der Pfad darf es darum nicht geben.
      AREGOLAND_BACKUP_ZIEL_DATEI: path.join(arbeit, "kein-ziel.env"),
    }),
  },
  {
    name: "backup-annehmen.sh (Eingang der Lieferungen vom App-Server)",
    skript: path.join(root, "deploy/backup-annehmen.sh"),
    ordner: path.join(arbeit, "eingang"),
    datei: (i) => `sicherung-2026010${i % 10}-033002-${1000 + i}.cms`,
    umgebung: (o) => ({
      AREGOLAND_BACKUP_EINGANG: o,
      AREGOLAND_BACKUP_LOG: path.join(arbeit, "annahme.log"),
    }),
  },
  {
    name: "forgejo-backup.sh (Forgejo-Pakete auf dem Bau-Server)",
    skript: path.join(root, "deploy/forgejo-backup.sh"),
    ordner: path.join(arbeit, "forgejo-backups"),
    datei: (i) => `forgejo-backup-2026-01-0${i % 10}_03${String(i).padStart(4, "0")}.tar.gz`,
    // Its own period is 14 days; set to 7 here so the same edges apply — the
    // arithmetic is the same text in all three scripts (point 8).
    umgebung: (o) => ({ FORGEJO_BACKUP_DIR: o, FORGEJO_BACKUP_DAYS: String(FRIST_TAGE) }),
  },
];

const LEISE = /FEHLER|ERROR/;
const ZU_ALT = /(FEHLER|ERROR): .*(über der Frist|älter als|older than)/;

function ruf(seite, befehl, ordner = seite.ordner, cwd = arbeit) {
  const umgebung = { ...process.env, ...seite.umgebung(ordner) };
  // `backup-annehmen.sh` erzwingt `annehmen`, sobald es eine SSH-Sitzung sieht.
  // Der Test läuft aber oft selbst über SSH — ohne dieses Aufräumen der
  // Umgebung würde er die Standardeingabe entgegennehmen statt zu prüfen.
  delete umgebung.SSH_CONNECTION;
  delete umgebung.SSH_CLIENT;
  delete umgebung.SSH_TTY;
  try {
    return { rc: 0, text: execFileSync("bash", [seite.skript, befehl], { env: umgebung, cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (e) {
    return { rc: e.status ?? 1, text: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

/** Legt eine Datei an, deren Zeitstempel `alterS` Sekunden zurückliegt. */
function lege(seite, name, alterS, ordner = seite.ordner) {
  const p = path.join(ordner, name);
  writeFileSync(p, "x".repeat(200));
  const t = Date.now() / 1000 - alterS;
  utimesSync(p, t, t);
  return name;
}

/** Legt einen Ordner an; `inhalt` = [[name, alterS]], der Ordner selbst `alterS` alt. */
function legeOrdner(seite, name, alterS, inhalt) {
  const p = path.join(seite.ordner, name);
  mkdirSync(p);
  for (const [n, a] of inhalt) lege(seite, n, a, p);
  const t = Date.now() / 1000 - alterS;
  utimesSync(p, t, t); // last: writing into it moved its time
  return name;
}

// Everything in the folder — since 1368 the name decides nothing.
const liste = (seite) => readdirSync(seite.ordner).sort();
const dumm = (seite) => new Set(liste(seite));

/** Setzt alle Zeitstempel um `sekunden` zurück — „so viel später". */
function spuleVor(seite, sekunden) {
  for (const f of liste(seite)) {
    const p = path.join(seite.ordner, f);
    const t = statSync(p).mtimeMs / 1000 - sekunden;
    utimesSync(p, t, t);
  }
}

for (const seite of SEITEN) {
  console.log(`\n── ${seite.name}`);
  rmSync(seite.ordner, { recursive: true, force: true });
  mkdirSync(seite.ordner, { recursive: true });

  // ── 1./2. Die Grenze sitzt da, wo sie hingehört ────────────────────────────
  // Aufgeräumt wird ab `Frist − Vorlauf`, und der Vorlauf ist ein voller
  // Aufräum-Takt. Beide Seiten der Kante werden geprüft, sonst wäre „alles
  // löschen" ein bestandener Test.
  //
  // Die Kanten-SEKUNDE selbst steht hier bewusst nicht: `date +%s` in den
  // Skripten rechnet in ganzen Sekunden, die Zeitstempel der Dateien tragen
  // Bruchteile. Wer genau auf der Kante liegt, entscheidet damit ein
  // Rundungsrest — das ist keine Zusicherung, die jemand halten kann, und ein
  // Test, der sie verlangt, flackert. Geprüft wird darum je eine Minute
  // daneben; für die Frist macht eine Sekunde ohnehin keinen Unterschied.
  const faelle = [
    // [Alter in Sekunden, soll es weg?, wofür der Fall steht]
    [FRIST_S - 1,          true,  "eine Sekunde vor der vollen Frist — GENAU der Fall aus 1335"],
    [8 * TAG - 1,          true,  "acht Tage minus eine Sekunde — was `-mtime +7` liegen ließ"],
    [9 * TAG,              true,  "neun Tage — so alt wurden sie tatsächlich"],
    [FRIST_S - VORLAUF_S + 60, true,  "eine Minute nach der Aufräum-Kante"],
    [FRIST_S - VORLAUF_S - 60, false, "eine Minute vor der Aufräum-Kante"],
    [5 * TAG,              false, "fünf Tage — mitten in der Frist"],
    [60,                   false, "eben erst entstanden"],
  ];
  const erwartetWeg = new Set(), erwartetDa = new Set();
  faelle.forEach(([alter, weg], i) => {
    const n = lege(seite, seite.datei(i), alter);
    (weg ? erwartetWeg : erwartetDa).add(n);
  });

  const nachAufraeumen = (ruf(seite, "aufraeumen"), dumm(seite));
  faelle.forEach(([alter, weg, wofuer], i) => {
    const n = seite.datei(i);
    ok(nachAufraeumen.has(n) === !weg,
      `${weg ? "muss weg" : "muss bleiben"}: ${wofuer} (${alter}s alt)`);
  });

  // ── 3. Was übrig ist, überlebt bis zum nächsten Aufräum-Lauf ohne Alarm ───
  // Das ist die Aussage, an der es hing — und zwar in ihrer vollen Länge: der
  // nächste Lauf, der etwas wegräumen KÖNNTE, kommt erst einen Takt später.
  // Alles, was bis dahin über die Frist wandert, hätte das Aufräumen schon
  // jetzt erwischen müssen. Hält der Vorlauf einen ganzen Takt aus, hält er
  // auch den Wächter zwei Stunden nach dem Lauf aus — die kürzere Probe ist
  // darin enthalten.
  spuleVor(seite, TAKT_S);
  const wache = ruf(seite, "pruefen");
  ok(wache.rc === 0 && !LEISE.test(wache.text),
    `Prüflauf einen vollen Aufräum-Takt später ist still (Ausgang ${wache.rc}: ${wache.text.trim().split("\n")[0]})`);

  // ── 3b. Läuft das Aufräumen NICHT, schlägt der Prüflauf an ────────────────
  // Die Gegenprobe zur Reparatur: der Alarm darf nicht dadurch verschwunden
  // sein, dass er leiser gestellt wurde.
  lege(seite, seite.datei(90), FRIST_S + 60);
  const alarm = ruf(seite, "pruefen");
  ok(alarm.rc !== 0 && ZU_ALT.test(alarm.text),
    `Prüflauf schlägt an, wenn wirklich etwas über der Frist liegt (Ausgang ${alarm.rc})`);

  // ── 4. Dauerlauf: 14 Tage „erst aufräumen, dann sichern" ──────────────────
  // Genau die Reihenfolge des echten Cron-Eintrags, und die neue Datei entsteht
  // eine Sekunde NACH dem Aufräumen — das war die Falle. Beobachtet wurden neun
  // Stände im Ordner; liegen dürfen höchstens sieben.
  rmSync(seite.ordner, { recursive: true, force: true });
  mkdirSync(seite.ordner, { recursive: true });
  let hoechststand = 0, aeltestesAmWaechter = 0;
  for (let tag = 0; tag < 14; tag++) {
    spuleVor(seite, TAG);              // ein Tag vergeht
    ruf(seite, "aufraeumen");          // 3:30:00 — der Cron-Lauf räumt zuerst auf
    lege(seite, seite.datei(200 + tag), -1); // 3:30:01 — und legt dann den neuen Stand ab
    hoechststand = Math.max(hoechststand, liste(seite).length);
    // 5:30 — der Wächter schaut zwei Stunden später.
    const alter = liste(seite).map((f) => Date.now() / 1000 - statSync(path.join(seite.ordner, f)).mtimeMs / 1000 + 2 * 60 * 60);
    aeltestesAmWaechter = Math.max(aeltestesAmWaechter, ...alter);
  }
  ok(hoechststand <= FRIST_TAGE,
    `Dauerlauf: nie mehr als ${FRIST_TAGE} Stände im Ordner (waren: ${hoechststand})`);
  ok(aeltestesAmWaechter <= FRIST_S,
    `Dauerlauf: nichts ist zur Wächter-Zeit über der Frist (ältestes: ${(aeltestesAmWaechter / TAG).toFixed(3)} Tage)`);

  // ── 6. Der Ort entscheidet, nicht der Name (1368) ──────────────────────────
  rmSync(seite.ordner, { recursive: true, force: true });
  mkdirSync(seite.ordner, { recursive: true });
  const alt = FRIST_S + 60, jung = 5 * TAG;
  const fremd = [
    // [name, soll weg?, wofür]
    [lege(seite, "forgejo-dump-pre-v15.tar.gz", alt), true, "fremder Name über der Frist (die Hand-Sicherung aus 1366)"],
    [lege(seite, "sicherung-x.cms.unfertig", alt), true, "abgebrochene Lieferung über der Frist"],
    [lege(seite, ".versteckt", alt), true, "Punkt-Datei über der Frist"],
    [legeOrdner(seite, "2026-05-14", alt, [["forgejo-dump.tar", alt], ["docker-compose.yml.bak", alt]]), true,
      "Ordner, alles darin über der Frist (der Mai-Ordner aus 1366)"],
    [legeOrdner(seite, "halb-alt", alt, [["alt.tar", alt], ["frisch.tar", jung]]), false,
      "Ordner mit altem Zeitstempel, aber etwas Jungem darin"],
    [lege(seite, "app.ini.bak", jung), false, "fremder Name mitten in der Frist"],
  ];
  const r5 = ruf(seite, "aufraeumen");
  const nach5 = dumm(seite);
  for (const [n, weg, wofuer] of fremd) ok(nach5.has(n) === !weg, `${weg ? "muss weg" : "muss bleiben"}: ${wofuer}`);
  ok(r5.rc === 0, `Aufräumen endet sauber (Ausgang ${r5.rc})`);
  // And the check sees a foreign entry past the period, not only its own pattern.
  lege(seite, "hand-sicherung.tar.gz", alt);
  lege(seite, seite.datei(300), 60); // a fresh one of its own, so only the period can be red
  const p5 = ruf(seite, "pruefen");
  ok(p5.rc !== 0 && ZU_ALT.test(p5.text), `Prüflauf sieht einen fremden Eintrag über der Frist (Ausgang ${p5.rc})`);

  // ── 7. Ein nicht eindeutiger Ort: nichts wird gelöscht ────────────────────
  // Relative: the run stands in `arbeit`, where `rel` holds only expired
  // entries. If the script took the word, they would go.
  const rel = path.join(arbeit, "rel");
  rmSync(rel, { recursive: true, force: true });
  mkdirSync(rel);
  lege(seite, "alt.cms", alt, rel);
  ruf(seite, "aufraeumen", "rel", arbeit);
  ok(existsSync(path.join(rel, "alt.cms")), "relativer Pfad: nichts gelöscht");
  rmSync(rel, { recursive: true, force: true });
}

// ── 7b. The guard itself, as a pure predicate ───────────────────────────────
// Never a real cleanup against `/` — a broken guard would take the machine.
const marke = (t) => {
  const m = /^# >>> place-period[^\n]*\n([\s\S]*?)^# <<< place-period$/m.exec(t);
  return m ? m[1] : null;
};
const bloecke = SEITEN.map((s) => ({ name: path.basename(s.skript), block: marke(readFileSync(s.skript, "utf8")) }));
{
  const linkZiel = path.join(arbeit, "echt");
  mkdirSync(linkZiel, { recursive: true });
  const link = path.join(arbeit, "verweis");
  if (!existsSync(link)) symlinkSync(linkZiel, link);
  const faelle = [
    ["", false, "leer"],
    ["/", false, "die Wurzel"],
    ["/tmp", false, "eine Ebene unter der Wurzel"],
    ["rel", false, "relativ"],
    [link, false, "Symlink"],
    [`${linkZiel}/../echt`, false, "mit `..`"],
    [path.join(arbeit, "gibt-es-nicht"), false, "nicht vorhanden"],
    [linkZiel, true, "ein echter, kanonischer Ordner"],
  ];
  for (const { name, block } of bloecke) {
    if (!block) { ok(false, `${name}: Block place-period fehlt`); continue; }
    for (const [ort, sicher, wofuer] of faelle) {
      let rc;
      try {
        execFileSync("bash", ["-c", `log() { :; }\n${block}\nbackup_place_is_safe "$1"`, "x", ort], { cwd: arbeit, stdio: "ignore" });
        rc = 0;
      } catch (e) { rc = e.status ?? 1; }
      ok((rc === 0) === sicher, `${name}: Ort ${sicher ? "angenommen" : "abgelehnt"} — ${wofuer}`);
    }
  }
}

// ── 8. Dieselbe Regel in allen drei Skripten ────────────────────────────────
ok(bloecke.every((b) => b.block && b.block === bloecke[0].block),
  `place-period ist in allen drei Skripten derselbe Text (${bloecke.map((b) => b.name).join(", ")})`);

// ── 5. Die Annahme-Stelle ist eine Kopie — weicht sie ab, meldet der Wächter ──
// Die R6-Frist des Eingangs sitzt in `backup-annehmen.sh`, aber auf dem
// Bau-Server läuft eine KOPIE davon, die kein Deploy nachzieht (Deckblatt 1369:
// gemessen lag dort seit dem 16.09. eine ältere Fassung, und nichts schlug an).
// Festgenagelt: gleich → still (auch in `wachen`); Inhalt oder Rechte anders →
// `kopie` rot und `wachen` meldet unter eigenem Titel, mit Diff und dem Weg
// hinaus; `nachziehen` stellt den Soll-Stand her.
{
  const waechter = path.join(root, "deploy/backup-waechter.sh");
  const k = path.join(arbeit, "kopie");
  mkdirSync(k, { recursive: true });
  const quelle = path.join(k, "quelle.sh");
  const kopie = path.join(k, "installiert.sh");
  const meldungen = path.join(k, "meldungen.jsonl");
  const melder = path.join(k, "melder.py");
  const env = path.join(k, "forgejo.env");
  // Ein Backslash im Quelltext muss den Diff roh überstehen (printf %b würde ihn fressen).
  const inhalt = "#!/bin/sh\n# Frist: 7 Tage\nprintf 'a\\nb'\nexit 0\n";
  writeFileSync(quelle, inhalt, { mode: 0o700 });
  writeFileSync(melder, "import os,sys\nopen(os.environ['MELDUNGEN'],'a').write(open(sys.argv[1]).read().strip()+'\\n')\n");
  writeFileSync(env, "FORGEJO_TOKEN=t\nFORGEJO_BASE=http://127.0.0.1:9\nFORGEJO_REPO=a/b\n");
  const ich = execFileSync("id", ["-un"]).toString().trim();
  // The second copy (1368): the installed `forgejo-backup.sh`, 755.
  const fQuelle = path.join(k, "forgejo-quelle.sh");
  const fKopie = path.join(k, "forgejo-installiert.sh");
  const fInhalt = "#!/bin/sh\n# Frist: 14 Tage\nexit 0\n";
  writeFileSync(fQuelle, fInhalt, { mode: 0o755 });
  writeFileSync(fKopie, fInhalt, { mode: 0o755 });
  chmodSync(fKopie, 0o755);
  const umgebung = {
    AREGOLAND_FORGEJO_SICHERUNG: fKopie,
    AREGOLAND_FORGEJO_SICHERUNG_QUELLE: fQuelle,
    AREGOLAND_FORGEJO_SICHERUNG_BESITZER: ich,
    ...process.env,
    AREGOLAND_BACKUP_USER: ich,
    AREGOLAND_ANNAHME: kopie,
    AREGOLAND_ANNAHME_QUELLE: quelle,
    AREGOLAND_SICHERN: "/bin/true",
    AREGOLAND_MELDER: melder,
    AREGOLAND_FORGEJO_ENV: env,
    MELDUNGEN: meldungen,
  };
  const w = (befehl) => {
    try { return { rc: 0, text: execFileSync("bash", [waechter, befehl], { env: umgebung, stdio: "pipe" }).toString() }; }
    catch (e) { return { rc: e.status, text: `${e.stdout}${e.stderr}` }; }
  };
  const kopieMeldungen = () => {
    try {
      return readFileSync(meldungen, "utf8").trim().split("\n").map((z) => JSON.parse(z))
        .filter((m) => /Annahme-Stelle weicht vom Repo ab/.test(m.title));
    } catch { return []; }
  };

  writeFileSync(kopie, inhalt, { mode: 0o700 });
  chmodSync(kopie, 0o700);
  ok(w("kopie").rc === 0, "Kopie gleich dem Checkout → `kopie` grün");
  w("wachen");
  ok(kopieMeldungen().length === 0, "Kopie gleich → `wachen` meldet keine Abweichung");

  writeFileSync(kopie, inhalt.replace("7 Tage", "8 Tage"));
  const rot = w("kopie");
  ok(rot.rc === 1 && /Inhalt weicht ab/.test(rot.text) && /^-# Frist: 8 Tage$/m.test(rot.text),
    `Inhalt anders → \`kopie\` rot mit Diff (Ausgang ${rot.rc})`);
  ok(rot.text.includes("printf 'a\\nb'"), "Diff geht roh hinaus — der Backslash im Quelltext bleibt stehen");
  w("wachen");
  const m = kopieMeldungen();
  ok(m.length === 1 && /nachziehen/.test(m[0].body) && /# Frist: 8 Tage/.test(m[0].body),
    "Inhalt anders → `wachen` meldet unter eigenem Titel, mit Diff und dem Befehl `nachziehen`");

  writeFileSync(kopie, inhalt);
  chmodSync(kopie, 0o644);
  const rechte = w("kopie");
  ok(rechte.rc === 1 && /Besitzer\/Rechte/.test(rechte.text), "Inhalt gleich, Rechte 644 → `kopie` rot");

  writeFileSync(kopie, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const nach = w("nachziehen");
  ok(nach.rc === 0 && readFileSync(kopie, "utf8") === inhalt && (statSync(kopie).mode & 0o777) === 0o700,
    `\`nachziehen\` legt den Checkout-Stand mit 700 hin (Ausgang ${nach.rc})`);
  ok(w("kopie").rc === 0, "nach `nachziehen` → `kopie` grün");

  // The Forgejo copy: same check, its own title, its own mode.
  writeFileSync(fKopie, fInhalt.replace("14 Tage", "15 Tage"));
  const fRot = w("kopie");
  ok(fRot.rc === 1 && /^-# Frist: 15 Tage$/m.test(fRot.text), `Forgejo-Kopie anders → \`kopie\` rot mit Diff (Ausgang ${fRot.rc})`);
  w("wachen");
  const fm = (() => {
    try {
      return readFileSync(meldungen, "utf8").trim().split("\n").map((z) => JSON.parse(z))
        .filter((m) => /Forgejo-Sicherung weicht vom Repo ab/.test(m.title));
    } catch { return []; }
  })();
  ok(fm.length === 1 && /15 Tage/.test(fm[0].body), "Forgejo-Kopie anders → `wachen` meldet unter eigenem Titel");
  const fNach = w("nachziehen");
  ok(fNach.rc === 0 && readFileSync(fKopie, "utf8") === fInhalt && (statSync(fKopie).mode & 0o777) === 0o755,
    `\`nachziehen\` legt die Forgejo-Kopie mit 755 hin (Ausgang ${fNach.rc})`);
}

rmSync(arbeit, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
