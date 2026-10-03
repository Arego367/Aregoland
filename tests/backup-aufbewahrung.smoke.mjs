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
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
// The app's own SQLite — the backup copies with it since 2728h.
const Database = createRequire(path.join(root, "signaling-server/package.json"))("better-sqlite3");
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
    stand: true,
    umgebung: (o) => ({
      AREGOLAND_BACKUP_EINGANG: o,
      AREGOLAND_BACKUP_LOG: path.join(arbeit, "annahme.log"),
    }),
  },
  {
    name: "forgejo-backup.sh (Forgejo-Pakete auf dem Bau-Server)",
    skript: path.join(root, "deploy/forgejo-backup.sh"),
    ordner: path.join(arbeit, "forgejo-backups"),
    // Its packages have no period since 2851h (pinned in 10.); the period
    // holds for what else lies there — a killed run's partial, for one.
    datei: (i) => `.forgejo-backup-2026-01-0${i % 10}_03${String(i).padStart(4, "0")}.tar.gz.partial`,
    paket: (i) => `forgejo-backup-2026-01-0${i % 10}_03${String(i).padStart(4, "0")}.tar.gz`,
    // Its own period is 14 days; set to 7 here so the same edges apply — the
    // arithmetic is the same text in all three scripts (point 8).
    umgebung: (o) => ({ FORGEJO_BACKUP_DIR: o, FORGEJO_BACKUP_DAYS: String(FRIST_TAGE) }),
  },
];

const LEISE = /ERROR/;
const ZU_ALT = /ERROR: .*(past the retention period|older than)/;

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
  // The inbox also wants the sender's word on its newest delivery (2728,
  // pinned in 9.); here only the period is under test, so it says „whole".
  if (seite.stand) writeFileSync(path.join(seite.ordner, seite.datei(6).replace(/\.cms$/, ".stand")), "stand dateien=5 fehler=0 datenbank=ja\n");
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

// ── 10. A Forgejo package has no period (2851h) ─────────────────────────────
// Aras, 03.10.2026: the packages live in the bucket; the morning routine
// moves each one the bucket holds complete into the Datenmülltonne (CC, `cc-action backup-in-tonne`).
// One the bucket lacks stays and is reported — a period here would delete the
// only copy. So: a package far past the period stays, `pruefen` is quiet
// about it, and what lies beside it past the period still goes.
{
  const seite = SEITEN.find((s) => s.paket);
  console.log(`\n── ${seite.name}: packages`);
  rmSync(seite.ordner, { recursive: true, force: true });
  mkdirSync(seite.ordner, { recursive: true });
  const alt = FRIST_S * 3;
  const paket = lege(seite, seite.paket(1), alt);
  const partial = lege(seite, seite.datei(2), alt);
  const fremd = lege(seite, "hand-sicherung.tar.gz", alt);
  const r = ruf(seite, "aufraeumen");
  const nach = dumm(seite);
  ok(r.rc === 0 && nach.has(paket), `Paket weit über der Frist bleibt (Ausgang ${r.rc})`);
  ok(!nach.has(partial) && !nach.has(fremd), "daneben über der Frist: Partial und fremder Name gehen weiter weg");
  const p = ruf(seite, "pruefen");
  ok(p.rc === 0 && !LEISE.test(p.text), `Prüflauf schweigt zum Paket über der Frist (Ausgang ${p.rc}: ${p.text.trim()})`);
  lege(seite, "noch-ein-fremder.tar", FRIST_S + 60);
  const p2 = ruf(seite, "pruefen");
  ok(p2.rc !== 0 && ZU_ALT.test(p2.text), `… und schlägt weiter an, wenn daneben etwas über der Frist liegt (Ausgang ${p2.rc})`);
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
        .filter((m) => /intake point differs from the repo/.test(m.title));
    } catch { return []; }
  };

  writeFileSync(kopie, inhalt, { mode: 0o700 });
  chmodSync(kopie, 0o700);
  ok(w("kopie").rc === 0, "Kopie gleich dem Checkout → `kopie` grün");
  w("wachen");
  ok(kopieMeldungen().length === 0, "Kopie gleich → `wachen` meldet keine Abweichung");

  writeFileSync(kopie, inhalt.replace("7 Tage", "8 Tage"));
  const rot = w("kopie");
  ok(rot.rc === 1 && /Content differs/.test(rot.text) && /^-# Frist: 8 Tage$/m.test(rot.text),
    `Inhalt anders → \`kopie\` rot mit Diff (Ausgang ${rot.rc})`);
  ok(rot.text.includes("printf 'a\\nb'"), "Diff geht roh hinaus — der Backslash im Quelltext bleibt stehen");
  w("wachen");
  const m = kopieMeldungen();
  ok(m.length === 1 && /nachziehen/.test(m[0].body) && /# Frist: 8 Tage/.test(m[0].body),
    "Inhalt anders → `wachen` meldet unter eigenem Titel, mit Diff und dem Befehl `nachziehen`");

  writeFileSync(kopie, inhalt);
  chmodSync(kopie, 0o644);
  const rechte = w("kopie");
  ok(rechte.rc === 1 && /owner\/mode/.test(rechte.text), "Inhalt gleich, Rechte 644 → `kopie` rot");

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
        .filter((m) => /Forgejo backup differs from the repo/.test(m.title));
    } catch { return []; }
  })();
  ok(fm.length === 1 && /15 Tage/.test(fm[0].body), "Forgejo-Kopie anders → `wachen` meldet unter eigenem Titel");
  const fNach = w("nachziehen");
  ok(fNach.rc === 0 && readFileSync(fKopie, "utf8") === fInhalt && (statSync(fKopie).mode & 0o777) === 0o755,
    `\`nachziehen\` legt die Forgejo-Kopie mit 755 hin (Ausgang ${fNach.rc})`);
}

// ── 9. A fresh delivery without the database is a finding (2728) ────────────
// From 29.08.2026 the VACUUM on the app server failed every night for 34
// nights: the run sent the secrets alone, logged „fertig: 3 Dateien, 1 Fehler"
// into a log nobody reads, and the watcher on the build server saw a fresh
// package every morning and said ok — it cannot decrypt, so a package without
// `spaces.db` looked whole. Pinned here: the sender names its run as the ssh
// command, the intake keeps it beside the delivery, and `pruefen` is red when
// the newest delivery lacks the database, reports an error count above 0, or
// carries no state at all. Driven end to end — the real `backup-secrets.sh
// sichern` through a stand-in `ssh` into the real `backup-annehmen.sh`, with a
// the helper `deploy/backup-db.cjs` on the app's better-sqlite3, whose VACUUM
// fails on demand (the 29.08 case itself).
{
  const z = path.join(arbeit, "zustand");
  const bin = path.join(z, "bin");
  const eingang = path.join(z, "eingang");
  const checkout = path.join(z, "checkout");
  const marke = path.join(z, "ausgefuehrt");
  mkdirSync(bin, { recursive: true });
  mkdirSync(path.join(checkout, "signaling-server/data"), { recursive: true });
  mkdirSync(path.join(checkout, "secrets"), { recursive: true });
  writeFileSync(path.join(checkout, "secrets/geheim.txt"), "g\n");
  const zert = path.join(z, "zert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(z, "key.pem"),
    "-out", zert, "-days", "1", "-subj", "/CN=test-2728"], { stdio: "ignore" });
  const zielDatei = path.join(z, "backup-ziel.env");
  writeFileSync(zielDatei, "AREGOLAND_BACKUP_ZIEL_HOST=forgejo.test\nAREGOLAND_BACKUP_ZIEL_USER=aregoland-backup\n");
  // ssh: the forced command on the far side — always `annehmen`, and the
  // sender's command arrives as SSH_ORIGINAL_COMMAND, exactly as sshd sets it.
  writeFileSync(path.join(bin, "ssh"), `#!/bin/bash
befehl=""; letztes="\${@: -1}"; case "$letztes" in *@*) ;; *) befehl="$letztes" ;; esac
SSH_CONNECTION="1 2 3 4" SSH_ORIGINAL_COMMAND="$befehl" exec bash ${JSON.stringify(path.join(root, "deploy/backup-annehmen.sh"))}
`, { mode: 0o755 });
  // node: the helper runs with the app's better-sqlite3, as it does in the
  // image; VACUUM_KAPUTT makes it fail the way 29.08 did (2728h).
  writeFileSync(path.join(bin, "node-app"), `#!/bin/bash
[ -n "\${VACUUM_KAPUTT:-}" ] && { echo "FEHLER VACUUM: disk I/O error" >&2; exit 1; }
NODE_PATH=${JSON.stringify(path.join(root, "signaling-server/node_modules"))} exec node "$@"
`, { mode: 0o755 });
  const umgebung = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    AREGOLAND_CHECKOUT: checkout,
    AREGOLAND_BACKUP_ZERT: zert,
    AREGOLAND_BACKUP_ZIEL_DATEI: zielDatei,
    AREGOLAND_BACKUP_DIR: path.join(z, "lokal-nie"),
    AREGOLAND_FORGEJO_KEYS: path.join(z, "keine-keys"),
    AREGOLAND_BACKUP_EINGANG: eingang,
    AREGOLAND_BACKUP_LOG: path.join(z, "annahme.log"),
    AREGOLAND_BACKUP_NODE: path.join(bin, "node-app"),
  };
  for (const k of ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY", "SSH_ORIGINAL_COMMAND"]) delete umgebung[k];
  const lauf = (skript, befehl, extra = {}, eingabe) => {
    try {
      return { rc: 0, text: execFileSync("bash", [path.join(root, "deploy", skript), befehl],
        { env: { ...umgebung, ...extra }, encoding: "utf8", input: eingabe, stdio: [eingabe === undefined ? "ignore" : "pipe", "pipe", "pipe"] }) };
    } catch (e) { return { rc: e.status ?? 1, text: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
  };
  const neu = () => { rmSync(eingang, { recursive: true, force: true }); };
  const zustand = () => {
    const s = readdirSync(eingang).filter((f) => f.endsWith(".stand"));
    return s.length === 1 ? readFileSync(path.join(eingang, s[0]), "utf8").trim() : `(${s.length} .stand)`;
  };
  const db = path.join(checkout, "signaling-server/data/spaces.db");
  const legeDb = (extra = "") => {
    for (const n of ["", "-wal", "-shm"]) rmSync(db + n, { force: true });
    const d = new Database(db);
    d.exec(`CREATE TABLE konten(id TEXT); INSERT INTO konten VALUES ('a'); CREATE TABLE user_directory(x TEXT); INSERT INTO user_directory VALUES ('weg'); ${extra}`);
    d.close();
  };

  // a) healthy night
  neu(); legeDb();
  const a = lauf("backup-secrets.sh", "sichern");
  ok(a.rc === 0 && /fertig: \d+ Dateien, 0 Fehler/.test(a.text), `gesunde Nacht: \`sichern\` endet 0 (Ausgang ${a.rc}: ${a.text.trim().split("\n").pop()})`);
  ok(/^stand dateien=\d+ fehler=0 datenbank=ja$/.test(zustand()), `gesunde Nacht: der Eingang hält den Zustand fest (${zustand()})`);
  // and it really is in the package: decrypted with the test key, as a restore would
  {
    const cmsDatei = readdirSync(eingang).find((f) => f.endsWith(".cms"));
    const auspack = path.join(z, "auspack");
    rmSync(auspack, { recursive: true, force: true }); mkdirSync(auspack);
    execFileSync("bash", ["-c", `openssl cms -decrypt -binary -inform DER -in "$1" -inkey "$2" | tar xz -C "$3"`, "x",
      path.join(eingang, cmsDatei), path.join(z, "key.pem"), auspack]);
    const p = path.join(auspack, "spaces.db");
    const gut = existsSync(p) && (() => { const d = new Database(p, { readonly: true });
      try { return d.prepare("SELECT count(*) FROM konten").pluck().get() === 1 && d.prepare("SELECT count(*) FROM user_directory").pluck().get() === 0; } finally { d.close(); } })();
    ok(gut, "gesunde Nacht: entschlüsselt liegt spaces.db im Paket, mit ihren Konten und ohne die flüchtigen Zeilen");
    rmSync(auspack, { recursive: true, force: true });
  }
  const pa = lauf("backup-annehmen.sh", "pruefen");
  ok(pa.rc === 0 && /with the app database/.test(pa.text), `gesunde Nacht: \`pruefen\` grün (Ausgang ${pa.rc}: ${pa.text.trim()})`);

  // b) the 29.08 case: VACUUM fails, the secrets go out alone
  neu();
  const b = lauf("backup-secrets.sh", "sichern", { VACUUM_KAPUTT: "1" });
  ok(b.rc !== 0 && /VACUUM misslungen/.test(b.text) && /fertig: \d+ Dateien, 1 Fehler/.test(b.text),
    `VACUUM kaputt: der Lauf liefert und endet mit Fehler, wie am 29.08. (Ausgang ${b.rc})`);
  ok(readdirSync(eingang).some((f) => f.endsWith(".cms")), "VACUUM kaputt: ein Paket ist trotzdem angekommen (das sah der Wächter)");
  ok(/fehler=1 datenbank=nein$/.test(zustand()), `VACUUM kaputt: der Zustand sagt es (${zustand()})`);
  const pb = lauf("backup-annehmen.sh", "pruefen");
  ok(pb.rc !== 0 && /spaces\.db\) is NOT in the newest backup/.test(pb.text) && /reported 1 error/.test(pb.text),
    `VACUUM kaputt: \`pruefen\` ist rot und nennt die fehlende Datenbank und den Fehler (Ausgang ${pb.rc})`);

  // c) the database file is gone on the sending side
  neu(); rmSync(db);
  const c = lauf("backup-secrets.sh", "sichern");
  ok(c.rc !== 0 && /spaces\.db fehlt/.test(c.text), `Datenbank-Datei fehlt: ein Fehler im Lauf, kein stilles Auslassen (Ausgang ${c.rc})`);
  const pc = lauf("backup-annehmen.sh", "pruefen");
  ok(pc.rc !== 0 && /NOT in the newest backup/.test(pc.text), `Datenbank-Datei fehlt: \`pruefen\` rot (Ausgang ${pc.rc})`);

  // c2) an emptying that fails is no longer swallowed (2728h): until then every
  // DELETE ran under `2>/dev/null` and only the VACUUM was seen
  neu(); legeDb("CREATE TRIGGER halt BEFORE DELETE ON user_directory BEGIN SELECT RAISE(ABORT, 'leeren verweigert'); END;");
  const c2 = lauf("backup-secrets.sh", "sichern");
  ok(c2.rc !== 0 && /FEHLER Leeren: leeren verweigert/.test(c2.text) && /Kopie verworfen, sie trüge gelöschte Daten weiter/.test(c2.text),
    `Leeren scheitert: sqlites eigene Meldung steht im Log, Kopie verworfen (Ausgang ${c2.rc})`);
  ok(/fehler=1 datenbank=nein$/.test(zustand()), `Leeren scheitert: der Eingang erfährt es (${zustand()})`);

  // d) a sender older than 2728 says nothing — the inbox cannot vouch for it
  neu(); legeDb();
  // any CMS will do — what an old sender sends looks the same, only without a command
  const cms = execFileSync("openssl", ["cms", "-encrypt", "-aes-256-cbc", "-binary", "-outform", "DER", zert], { input: Buffer.from("x".repeat(200)) });
  const d = lauf("backup-annehmen.sh", "annehmen", { SSH_CONNECTION: "1 2 3 4" }, cms);
  ok(d.rc === 0 && /^OK /.test(d.text), `alter Absender: die Lieferung wird angenommen (Ausgang ${d.rc})`);
  ok(zustand() === "stand unbekannt", `alter Absender: festgehalten als „stand unbekannt" (${zustand()})`);
  const pd = lauf("backup-annehmen.sh", "pruefen");
  ok(pd.rc !== 0 && /carries no state from the sender/.test(pd.text), `alter Absender: \`pruefen\` rot (Ausgang ${pd.rc})`);

  // e) sender text is never run and only its exact form is kept
  for (const [text, wofuer] of [
    [`stand dateien=1 fehler=0 datenbank=ja; touch ${marke}`, "angehängter Befehl"],
    [`stand dateien=1 fehler=0 datenbank=ja$(touch ${marke})`, "Befehls-Ersetzung"],
    ["stand dateien=1 fehler=0 datenbank=ja\nstand dateien=1 fehler=0 datenbank=ja", "zweite Zeile"],
    ["pruefen", "ein anderer Befehl"],
  ]) {
    neu();
    const e = lauf("backup-annehmen.sh", "annehmen", { SSH_CONNECTION: "1 2 3 4", SSH_ORIGINAL_COMMAND: text }, cms);
    ok(e.rc === 0 && zustand() === "stand unbekannt" && !existsSync(marke),
      `Absender-Text (${wofuer}): nicht ausgeführt, als „stand unbekannt" festgehalten (${zustand()})`);
  }
  // and the state runs out with its delivery — it lies in the same folder
  neu();
  lauf("backup-annehmen.sh", "annehmen", { SSH_CONNECTION: "1 2 3 4", SSH_ORIGINAL_COMMAND: "stand dateien=3 fehler=0 datenbank=ja" }, cms);
  for (const f of readdirSync(eingang)) { const t = Date.now() / 1000 - FRIST_S - 60; utimesSync(path.join(eingang, f), t, t); }
  lauf("backup-annehmen.sh", "aufraeumen");
  ok(readdirSync(eingang).length === 0, `der Zustand läuft mit seiner Lieferung aus (übrig: ${readdirSync(eingang).join(", ") || "nichts"})`);
}

// ── 10. The copy is made with the app's SQLite and reads what the app wrote (2728h) ──
// The cause of 29.08: the host's sqlite3 3.45.1 could not parse the index
// `idx_al_id_registry_canon` (the expression `alIdCanonSql`, 2704 characters)
// — „parser stack overflow" on every command on the copy. Here the helper runs
// against a database carrying exactly that index, built from the app's own
// `alIdCanonSql`, live in WAL mode with a writer still open. Pinned: the copy
// has the WAL rows and the index, the short-lived data is gone down to its
// bytes, what must stay stays, the source is untouched, and a failure leaves
// no copy and says sqlite's words.
{
  const { alIdCanonSql } = await import(path.join(root, "signaling-server/al-id-policy.js"));
  const h = path.join(arbeit, "helfer");
  mkdirSync(h, { recursive: true });
  const quelle = path.join(h, "spaces.db");
  const ziel = path.join(h, "kopie.db");
  const helfer = path.join(root, "deploy/backup-db.cjs");
  const nodeEnv = { ...process.env, NODE_PATH: path.join(root, "signaling-server/node_modules") };
  const TAB = "user_directory invite_registry pairing_codes codes reminder_schedule space_node_pending_claims";
  const helf = (q, zz, tab = TAB, sp = "public_spaces.caldav_token") => {
    try { return { rc: 0, text: execFileSync("node", [helfer, q, zz, tab, sp], { env: nodeEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
    catch (e) { return { rc: e.status ?? 1, text: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
  };
  const ausdruck = alIdCanonSql("al_id");
  const live = new Database(quelle);
  live.pragma("journal_mode = WAL");
  live.pragma("secure_delete = OFF");
  live.exec(`CREATE TABLE al_id_registry(al_id TEXT, device_id TEXT);
    CREATE INDEX idx_al_id_registry_canon ON al_id_registry(${ausdruck});
    CREATE TABLE user_directory(entry TEXT); CREATE TABLE pairing_codes(code TEXT);
    CREATE TABLE public_spaces(id TEXT, name TEXT, caldav_token TEXT);
    CREATE TABLE device_revocation(device_id TEXT);`);
  live.pragma("wal_autocheckpoint = 0");
  const ins = (t, ...v) => live.prepare(`INSERT INTO ${t} VALUES (${v.map(() => "?").join(",")})`).run(...v);
  for (let i = 0; i < 50; i++) {
    ins("al_id_registry", `AL-München-${i}`, `dev${i}`);
    ins("user_directory", `GEHEIM-VERZEICHNIS-${i}-XYZ-${"p".repeat(400)}`);
    ins("pairing_codes", `GEHEIM-KOPPEL-${i}-XYZ`);
    ins("public_spaces", `s${i}`, `Haus ${i}`, `GEHEIM-TOKEN-${i}-XYZ`);
    ins("device_revocation", `widerrufen-${i}`);
  }
  // the newest row lies only in the WAL — a `cp` of the main file would miss it
  ins("device_revocation", "NUR-IM-WAL");
  ok(existsSync(quelle + "-wal") && !readFileSync(quelle).includes("NUR-IM-WAL"), "Vorlage: die jüngste Zeile steht nur im WAL");
  ok(ausdruck.length > 2000, `Vorlage: der Index trägt den langen Ausdruck der App (${ausdruck.length} Zeichen)`);

  const r = helf(quelle, ziel);
  ok(r.rc === 0 && /geleert: user_directory pairing_codes/.test(r.text) && /spalten: public_spaces\.caldav_token/.test(r.text),
    `Helfer: Kopie, Leeren, VACUUM gelingen mit der SQLite der App (Ausgang ${r.rc}: ${r.text.trim().replace(/\n/g, " | ")})`);
  const k = new Database(ziel, { readonly: true });
  const zahl = (sql) => k.prepare(sql).pluck().get();
  ok(zahl("SELECT count(*) FROM device_revocation WHERE device_id = 'NUR-IM-WAL'") === 1, "Kopie: die Zeile aus dem WAL ist drin");
  ok(zahl("SELECT count(*) FROM sqlite_master WHERE name = 'idx_al_id_registry_canon'") === 1, "Kopie: der Faltungs-Index ist drin");
  ok(zahl("PRAGMA integrity_check") === "ok", "Kopie: integrity_check ok");
  // The VACUUM itself, not only secure_delete beside it: the emptied pages are
  // gone from the file, not just zeroed on its free list.
  ok(zahl("PRAGMA freelist_count") === 0, `Kopie: keine freien Seiten — das VACUUM lief (frei: ${zahl("PRAGMA freelist_count")})`);
  ok(zahl("SELECT count(*) FROM al_id_registry") === 50 && zahl("SELECT count(*) FROM device_revocation") === 51, "Kopie: was bleiben muss, bleibt");
  ok(zahl("SELECT count(*) FROM user_directory") === 0 && zahl("SELECT count(*) FROM pairing_codes") === 0, "Kopie: die flüchtigen Tabellen sind leer");
  ok(zahl("SELECT count(*) FROM public_spaces WHERE caldav_token IS NULL") === 50 && zahl("SELECT count(*) FROM public_spaces") === 50, "Kopie: die Spalte ist geleert, ihre Tabelle bleibt");
  k.close();
  const bytes = readFileSync(ziel);
  ok(!bytes.includes("GEHEIM-"), "Kopie: kein Byte der geleerten Daten steht noch in der Datei");
  ok(!existsSync(ziel + "-wal") && !existsSync(ziel + "-journal"), "Kopie: eine einzige Datei, kein -wal daneben");
  ok(live.prepare("SELECT count(*) FROM user_directory").pluck().get() === 50, "Quelle: unberührt");

  // a failing step: sqlite's own words, exit 1, and no copy left
  live.exec("CREATE TRIGGER halt BEFORE DELETE ON pairing_codes BEGIN SELECT RAISE(ABORT, 'leeren verweigert'); END;");
  rmSync(ziel, { force: true });
  const f = helf(quelle, ziel);
  ok(f.rc === 1 && /^FEHLER Leeren: leeren verweigert$/m.test(f.text), `Helfer: Leeren scheitert laut (Ausgang ${f.rc}: ${f.text.trim()})`);
  ok(!existsSync(ziel), "Helfer: nach dem Fehler liegt keine Kopie");
  live.exec("DROP TRIGGER halt");
  // a list entry is a name, never SQL
  const n = helf(quelle, ziel, 'user_directory x";DROP_TABLE_al_id_registry;--');
  ok(n.rc === 1 && /not plain/.test(n.text) && !existsSync(ziel), `Helfer: ein Listeneintrag, der kein Name ist, wird abgewiesen (Ausgang ${n.rc})`);
  const fehlt = helf(path.join(h, "gibt-es-nicht.db"), ziel);
  ok(fehlt.rc === 1 && /^FEHLER Kopieren:/m.test(fehlt.text) && !existsSync(ziel), "Helfer: fehlende Quelle → FEHLER Kopieren, keine Kopie");
  live.close();
}

rmSync(arbeit, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
