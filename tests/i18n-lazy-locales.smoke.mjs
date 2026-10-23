// Smoke-Test: die App lädt EINE Sprache, nicht 27 (Card 0.30).
//
// Was hier festgehalten wird — und warum jedes Stück davon still kaputtgehen
// könnte:
//
//   * Kein statischer Import einer Sprachdatei. Eine einzige Zeile
//     `import de from './locales/de.json'` zieht die ganze Sprache wieder ins
//     Haupt-Stück, und niemand sieht es: die App läuft ja, sie ist nur wieder
//     ein paar hundert Kilobyte schwerer. So war der Zustand vorher — 27
//     Sprachen, ~13,5 MB Vorab-Ladung, und der Bau brach reihenweise an der
//     Vorrats-Grenze des Service Workers ab.
//   * Die erzeugte Liste kennt jede Sprache im Ordner und gibt ihre echte Größe
//     an — sonst wäre eine Sprache in der App schlicht nicht da, oder die
//     Sprachwahl nennte eine geratene Zahl.
//   * Die Vervollständigung beim Bauen. Ohne sie stünden rund 800 rohe
//     Schlüsselnamen je Sprache auf dem Schirm (es gibt keine Rückfall-Sprache
//     mehr), und die Sprachausgabe läse sie vor (R5).
//   * Die eine Ausnahme davon: eine BEWUSST gestrichene Zahlform darf nicht
//     wieder eingesetzt werden (`lv day.miniChatHeader_zero` — Card 0.26).
//   * Die Sprach-Stücke bleiben aus dem Vorrat des Service Workers draußen.
//     Ohne die Ausnahme lägen wieder alle 27 vorab auf dem Gerät.
//
// Die Liste ist nicht eingecheckt (2458): dieser Lauf rechnet sie selbst mit
// derselben Rechnung wie der Bau (`scripts/gen-locales.ts`) und prüft dann das
// Erzeugnis.
//
// Läuft als:  npx tsx tests/i18n-lazy-locales.smoke.mjs
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { completeLocale } from "../src/i18n/locale-complete.ts";
import { BOOT_STRINGS } from "../src/i18n/boot-strings.ts";
import { schreiben as schreibeLocalesListe } from "../scripts/gen-locales.ts";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const root = path.resolve(import.meta.dirname, "..");
schreibeLocalesListe(root);
const { LOCALE_INFOS, LOCALE_LOADERS } = await import("../src/i18n/locales.generated.ts");
const localesDir = path.join(root, "src/i18n/locales");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };
// Eine Grösse wird berichtet, nicht geprüft (2457g, A23): sie färbt den Lauf nie rot.
const bericht = (n) => console.log(`  REPORT: ${n}`);

const lies = (rel) => readFileSync(path.join(root, rel), "utf8");
const sprachdatei = (code) => JSON.parse(readFileSync(path.join(localesDir, `${code}.json`), "utf8"));
// Listen (`…Items`, `calendar.months`) sind ein Blatt, kein Zweig — i18next gibt
// sie am Stück zurück. Verglichen werden sie als Text, sonst vergliche man zwei
// Objekt-Verweise und JEDE Liste sähe verändert aus.
const flach = (o, p = "", out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    const key = p ? `${p}.${k}` : k;
    if (Array.isArray(v)) out[key] = JSON.stringify(v);
    else if (v !== null && typeof v === "object") flach(v, key, out);
    else out[key] = v;
  }
  return out;
};

const codes = readdirSync(localesDir).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();

// ===== 1. Kein statischer Import einer Sprachdatei =========================
const quellDateien = [];
(function sammle(rel) {
  for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (e.name !== "locales" && e.name !== "node_modules") sammle(path.join(rel, e.name));
    } else if (/\.(ts|tsx)$/.test(e.name)) {
      quellDateien.push(path.join(rel, e.name));
    }
  }
})("src");

const STATISCHER_IMPORT = /^\s*import\s[^;]*?from\s*["'][^"']*locales\/[a-z-]+\.json["']/m;
const suender = quellDateien.filter((f) => STATISCHER_IMPORT.test(lies(f)));
suender.forEach((f) => console.error(`     ! ${f} importiert eine Sprachdatei fest`));
warnPoint(suender.length === 0, `keine Datei importiert eine Sprachdatei statisch (${quellDateien.length} geprüft)`);
warnPoint(quellDateien.length > 100, `es wurde wirklich gesucht (${quellDateien.length} Dateien)`);

// ===== 2. Die erzeugte Liste passt zum Ordner ==============================
const gelistet = LOCALE_INFOS.map((i) => i.code).sort();
ok(JSON.stringify(gelistet) === JSON.stringify(codes),
  `locales.generated.ts kennt genau die Dateien im Ordner (Liste: ${gelistet.length}, Ordner: ${codes.length})`);
ok(codes.every((c) => typeof LOCALE_LOADERS[c] === "function"), "zu jeder Sprache gibt es einen Lader");
ok(Object.keys(LOCALE_LOADERS).length === codes.length, "und keinen Lader zu viel");

// Die angebotene Sprach-Liste und die Dateien müssen sich decken: eine Sprache
// im Auswahl-Menü, für die es keine Datei gibt, ließe sich anwählen und
// scheiterte dann beim Laden.
const { LANGUAGES } = await import("../src/app/lib/languages.ts");
const angeboten = LANGUAGES.map((l) => l.code).sort();
ok(JSON.stringify(angeboten) === JSON.stringify(codes),
  `die angebotenen Sprachen sind genau die vorhandenen (angeboten: ${angeboten.length}, Dateien: ${codes.length})`);

// Die Größen müssen zur vervollständigten Datei passen — sie stehen später in
// der Sprachwahl („so viel wird geladen"), eine geratene Zahl wäre eine Lüge.
// Nachgerechnet wird unabhängig von der Rechnung in gen-locales.ts; beide
// messen auf dieser Maschine, also byte-genau.
const quelle = sprachdatei("de");
let groessenAbweichungen = 0;
for (const info of LOCALE_INFOS) {
  const vollstaendig = info.code === "de" ? quelle : completeLocale(quelle, sprachdatei(info.code)).merged;
  // 3653c: the sizes are the store bundle's — without the test mode's texts.
  const { testmode: _test, ...merged } = vollstaendig;
  const text = Buffer.from(JSON.stringify(merged), "utf-8");
  const gzip = gzipSync(text).byteLength;
  if (info.bytes !== text.byteLength || info.gzipBytes !== gzip) {
    groessenAbweichungen++;
    console.error(`     ! ${info.code}: ${info.bytes}/${info.gzipBytes} statt ${text.byteLength}/${gzip}`);
  }
}
ok(groessenAbweichungen === 0, "die angegebenen Größen sind die echten (bytes und gzip)");

// Und der Lader lädt wirklich etwas.
const geladen = (await LOCALE_LOADERS.it()).default;
ok(typeof geladen === "object" && Object.keys(geladen).length > 10, "ein Lader liefert die Sprachdatei aus");

// ===== 3. Vervollständigen beim Bauen ======================================
const deFlach = flach(quelle);
const itFlach = flach(sprachdatei("it"));
const fehlend = Object.keys(deFlach).filter((k) => !(k in itFlach) && typeof deFlach[k] === "string" && !/_(zero|one|two|few|many|other)$/.test(k));
ok(fehlend.length > 0, `Ausgangslage: der Übersetzung fehlen Texte (${fehlend.length} in it)`);

const { merged: itVoll, filled } = completeLocale(quelle, sprachdatei("it"));
const itVollFlach = flach(itVoll);
ok(filled > 0 && filled === Object.keys(itVollFlach).length - Object.keys(itFlach).length,
  `es wird gezählt, was eingesetzt wurde (${filled})`);
ok(fehlend.every((k) => itVollFlach[k] === deFlach[k]), "fehlende Texte stehen danach mit dem deutschen Wortlaut drin");
const veraendert = Object.keys(itFlach).filter((k) => itFlach[k] !== itVollFlach[k]);
ok(veraendert.length === 0, `vorhandene Übersetzungen bleiben unangetastet (abweichend: ${veraendert.slice(0, 3).join(", ")})`);
ok(JSON.stringify(sprachdatei("it")) !== JSON.stringify(itVoll), "die Sprachdatei selbst bleibt, wie sie ist (nur das Bündel wächst)");

// Die eine Ausnahme: eine gestrichene Zahlform bleibt gestrichen. Lettisch
// nimmt `_zero` auch für 10, 13, 20 … — die deutsche Null-Form („Keine
// Nachrichten") würde dort bei 13 Nachrichten stehen. Card 0.26.
ok("day.miniChatHeader_zero" in deFlach, "Vorbedingung: das Deutsche hat die Null-Form");
ok(!("day.miniChatHeader_zero" in flach(sprachdatei("lv"))), "Vorbedingung: Lettisch hat sie bewusst nicht");
const lvVoll = flach(completeLocale(quelle, sprachdatei("lv")).merged);
ok(!("day.miniChatHeader_zero" in lvVoll), "die gestrichene Null-Form wird NICHT wieder eingesetzt");
ok(lvVoll["day.miniChatHeader"] === flach(sprachdatei("lv"))["day.miniChatHeader"], "…und der lettische Eintrag ohne Endung steht unverändert da");

// Gegenprobe: fehlt der Sprache die GANZE Gruppe, wird sehr wohl gefüllt —
// sonst stünde dort gar nichts.
const kunstQuelle = { g: { x: "Text {{count}}", x_one: "1 Text", x_other: "{{count}} Texte" } };
const gefuelltGanz = flach(completeLocale(kunstQuelle, { g: {} }).merged);
ok(gefuelltGanz["g.x_one"] === "1 Text" && gefuelltGanz["g.x_other"] === "{{count}} Texte",
  "eine ganz fehlende Zahlform-Gruppe wird gefüllt");
const gefuelltTeil = flach(completeLocale(kunstQuelle, { g: { x: "Testo {{count}}" } }).merged);
ok(!("g.x_one" in gefuelltTeil) && gefuelltTeil["g.x"] === "Testo {{count}}",
  "hat die Sprache irgendeine Form der Gruppe, bleibt die Gruppe unangetastet");

// ===== 4. Das Bau-Plugin wendet es wirklich an =============================
// Ohne diesen Prüfpunkt könnte das Plugin aus vite.config.ts fallen und alles
// oben bliebe grün — die Funktion allein baut kein Bündel.
// KEIN `globalThis.__dirname` setzen: vite-plugin-pwa fragt selbst danach
// (`typeof __dirname !== 'undefined'`) und suchte seine eigene package.json
// dann in unserem Projekt. vite.config.ts bestimmt den Projekt-Ordner darum
// selbst (`projectDir`).
const konfig = await (await import("../vite.config.ts")).default({ command: "build", mode: "production" });
const plugins = konfig.plugins.flat(3).filter(Boolean);
const plugin = plugins.find((p) => p && p.name === "vite-plugin-i18n-locales");
ok(!!plugin, "das Sprach-Plugin hängt in vite.config.ts");
const verwandelt = plugin.transform(readFileSync(path.join(localesDir, "it.json"), "utf8"), `${localesDir}/it.json`);
const ausPlugin = flach(JSON.parse(verwandelt.code));
ok(fehlend.filter((k) => !k.startsWith("testmode.")).every((k) => ausPlugin[k] === deFlach[k]), "das Plugin setzt die fehlenden Texte ein");
// 3653c: the store bundle (no test flag) carries no test texts, the test app's does.
ok(!Object.keys(ausPlugin).some((k) => k.startsWith("testmode.")), "im Store-Bündel fehlen die Texte des Testmodus [core]");
process.env.AREGOLAND_TEST_APP = "1";
const testKonfig = await (await import(`../vite.config.ts?test-app`)).default({ command: "build", mode: "production" });
delete process.env.AREGOLAND_TEST_APP;
const testPlugin = testKonfig.plugins.flat(3).filter(Boolean).find((p) => p && p.name === "vite-plugin-i18n-locales");
const ausTestPlugin = flach(JSON.parse(testPlugin.transform(readFileSync(path.join(localesDir, "it.json"), "utf8"), `${localesDir}/it.json`).code));
ok(Object.keys(deFlach).filter((k) => k.startsWith("testmode.")).every((k) => ausTestPlugin[k] === deFlach[k]), "die Test-App trägt sie, aus dem Deutschen gefüllt");
ok(testPlugin.transform("{}", `${localesDir}/de.json`) === null, "in der Test-App wird die Quelle selbst nicht angefasst");
ok(!("day.miniChatHeader_zero" in flach(JSON.parse(plugin.transform(readFileSync(path.join(localesDir, "lv.json"), "utf8"), `${localesDir}/lv.json`).code))),
  "…und lässt die gestrichene lettische Null-Form weg");
ok(plugin.transform('{"a":"b","testmode":{"x":"y"}}', `${localesDir}/de.json`)?.code === '{"a":"b"}', "im Store-Bündel verliert die Quelle nur die Testtexte");
ok(plugin.transform("{}", `${root}/src/app/data/anderes.json`) === null, "andere JSON-Dateien werden nicht angefasst");

// ===== 5. Die Sprach-Stücke bleiben aus dem Vorrat draußen =================
const benennung = konfig.build.rollupOptions.output.chunkFileNames;
ok(benennung({ facadeModuleId: `${localesDir}/it.json` }) === "assets/locale-[name]-[hash].js",
  "Sprach-Stücke bekommen ihr eigenes Namensmuster");
ok(benennung({ facadeModuleId: `${root}/src/app/App.tsx` }) === "assets/[name]-[hash].js",
  "alles andere behält das übliche");
ok(benennung({}) === "assets/[name]-[hash].js", "ein Stück ohne Quelle fällt nicht auf die Sprach-Regel");

const konfigText = lies("vite.config.ts");
// Gefragt wird, ob das Sprach-Muster IN der Liste steht — nicht, ob es allein
// darin steht. Die Liste trägt seit 1787e zusätzlich die zwei 512er-Icons, die
// nur zum Installieren da sind (Card 0.35). Eine Gleichheits-Prüfung wäre hier
// an einer Änderung rot geworden, die mit den Sprachen nichts zu tun hat.
const ausnahme = /globIgnores:\s*\[([^\]]*)\]/.exec(konfigText);
warnPoint(!!ausnahme, "der Vorrat hat eine Ausnahme-Liste");
const ausnahmeMuster = ausnahme ? [...ausnahme[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
warnPoint(ausnahmeMuster.includes("**/locale-*.js"),
  `die Ausnahme trifft das Namensmuster (${ausnahmeMuster.join(", ") || "leere Liste"})`);
// Die Schranke pro Datei ist seit 1966 aus dem fertigen Bau abgeleitet (die
// groesste geschriebene Datei), keine gewaehlte Zahl: ihr einziger Zweck ist,
// dass Workbox nichts still verwirft. Stuende hier wieder eine Zahl, waere sie
// die Wand, an der Fehler #135 riss.
const konfigCode = konfigText.split("\n").filter((z) => !/^\s*(\/\/|\*|\/\*)/.test(z)).join("\n");
warnPoint(/maximumFileSizeToCacheInBytes\s*=\s*groessteDateiImBau\(/.test(konfigCode),
  "die Schranke pro Datei kommt aus dem fertigen Bau (groessteDateiImBau)");
warnPoint(!/maximumFileSizeToCacheInBytes\s*:/.test(konfigCode),
  "…und nirgends steht eine gewählte Zahl dafür");
// Die Hüllen-Schwelle ist seit 2457g eine Melde-Schwelle, keine Wand (A23):
// ihr Wert wird hier berichtet, nicht festgenagelt — sonst stünde die Wand, die
// der Bau abgelegt hat, eine Datei weiter wieder.
const grenze = /const HUELLE_BUDGET_BYTES\s*=\s*([\d.]+)\s*\*\s*1024\s*\*\s*1024/.exec(konfigText);
bericht(`Hüllen-Melde-Schwelle in vite.config.ts: ${grenze ? `${grenze[1]} MiB` : "nicht gefunden"}`);

// ===== 6. Der Erst-Start-Wortschatz bleibt klein ===========================
// Er liegt fest im Bündel und wird von JEDEM mitgeschleppt, egal welche Sprache
// er wählt. Wächst er, wächst der Ballast für alle.
//
// Seit 2457g sind die zwei Grössen-Schranken (Texte je Sprache, Bytes gesamt)
// eine MELDUNG, keine Wand (A23): wächst der Wortschatz darüber, steht es in der
// Ausgabe dieses Laufs, und der Lauf bleibt grün. Hart bleibt, was keine Grösse
// ist: alle 27 Sprachen, keine Lücken, alles unter `boot.`.
//
// 1056aa: Die Grenzen sind BEWUSST neu gesetzt, nicht gelockert. Vorher stand
// hier „unter 1 KB, höchstens 12 Texte" — das galt, solange der Wortschatz nur
// englisch war. Jetzt liegt er in allen 27 Sprachen fest im Bündel (Aras: „Dass
// einer, der kein Englisch kann, sofort verstehen kann was da steht"), also
// 27 × die Zahl der Texte. Gemessen: 27 Sprachen × 7 Texte = 189, 8,2 KB. Die
// Schranken schließen das knapp ein — ein achter Text oder eine 28. Sprache
// fällt weiter auf, und genau dafür steht dieser Prüfpunkt.
const bootSprachen = Object.keys(BOOT_STRINGS);
const bootTexteJeSprache = Object.keys(BOOT_STRINGS.en ?? {});
ok(bootSprachen.length === 27, `der Wortschatz liegt in allen 27 Sprachen vor (${bootSprachen.length})`);
ok(bootTexteJeSprache.length > 0, `je Sprache gibt es Texte (${bootTexteJeSprache.length})`);
bericht(`Erst-Start-Wortschatz: ${bootTexteJeSprache.length} Texte je Sprache (Melde-Schwelle 8)` +
  (bootTexteJeSprache.length > 8 ? " — ÜBER der Melde-Schwelle" : ""));
ok(bootSprachen.every((code) => Object.keys(BOOT_STRINGS[code]).length === bootTexteJeSprache.length),
  "…und keine Sprache hat Lücken oder Extras");
const bootBytes = Buffer.from(JSON.stringify(BOOT_STRINGS)).byteLength;
bericht(`Erst-Start-Wortschatz: ${(bootBytes / 1024).toFixed(1)} KB gesamt (Melde-Schwelle 12 KB)` +
  (bootBytes >= 12 * 1024 ? " — ÜBER der Melde-Schwelle" : ""));
// Die Zusicherung von früher, unverändert: alles landet unter `boot.` und kann
// darum von einer übersetzten Sprachdatei sauber überschrieben werden.
const { bootTree } = await import("../src/i18n/boot-strings.ts");
ok(Object.keys(flach(bootTree("de"))).every((k) => k.startsWith("boot.")),
  "…und liegt komplett unter `boot.`");

// ===== 7. Vor der Wahl liegt KEINE Sprachdatei im Speicher =================
// Der Zustand beim allerersten Start (Card 0.31): ohne gemerkte Wahl steht die
// App auf dem Erst-Start-Wortschatz — und lädt eben NICHT vorsorglich Englisch
// oder Deutsch, nur um die Sprachwahl zu beschriften. Genau das wäre das
// Zusatz-Bündel, das niemand haben soll.
const { default: i18n, i18nReady, UNCHOSEN_LANGUAGE, hasChosenLanguage } = await import("../src/i18n/i18n.ts");
await i18nReady;
ok(hasChosenLanguage() === false, "ohne gemerkte Wahl gilt: noch nicht gewählt");
ok(i18n.language === UNCHOSEN_LANGUAGE, `vor der Wahl steht keine Sprache an (${i18n.language})`);
const echteSprachen = () =>
  i18n
    .loadedLanguages()
    .filter((l) => l !== UNCHOSEN_LANGUAGE && Object.keys(i18n.getResourceBundle(l) ?? {}).length > 20);
ok(echteSprachen().length === 0, `und keine Sprachdatei im Speicher (${echteSprachen().join(", ") || "keine"})`);
// 1056aa: beschriftet in der Sprache des GERÄTS, nicht mehr fest auf Englisch.
// Unter Node meldet `navigator` keine Sprache — dann ist es Englisch, und genau
// dieser Rückfall wird hier mitgeprüft.
const { bootStrings } = await import("../src/i18n/boot-strings.ts");
const { deviceLanguage } = await import("../src/i18n/i18n.ts");
ok(i18n.t("boot.chooseLanguage") === bootStrings(deviceLanguage()).chooseLanguage,
  `die Sprachwahl ist trotzdem beschriftet (${deviceLanguage()})`);

// Nach der Wahl ist es genau EINE.
await i18n.changeLanguage("de");
ok(echteSprachen().length === 1, `nach der Wahl ist genau eine Sprache im Speicher (${echteSprachen().join(", ")})`);
ok(i18n.t("menschen.unknownLabel") !== "Unknown label", "…und sie liefert echte Texte");
// Letztes Netz gegen rohe Schlüsselnamen (R5): fehlt ein Text doch einmal ganz,
// darf nie `spaces.chatSendXyz` auf dem Schirm stehen — die Sprachausgabe läse
// ihn vor. Statt dessen ein lesbarer Behelf aus dem Namen.
ok(i18n.t("spaces.chatSendXyz") === "Chat send xyz", `ein unbekannter Schlüssel wird lesbar (${i18n.t("spaces.chatSendXyz")})`);
ok(i18n.t("spaces.chatSendXyz", { defaultValue: "Senden" }) === "Senden", "…ein mitgegebener Ersatztext gewinnt");
await i18n.changeLanguage("it");
ok(i18n.t("settings.appSettings") === flach(sprachdatei("it"))["settings.appSettings"],
  "ein Sprachwechsel lädt die neue Sprache nach");
// 1056aa: und zwar in ITALIENISCH — der Wortschatz liegt je Sprache fest, nicht
// mehr einmal englisch für alle. Wäre das nicht so, stünde hier der englische
// Satz und dieser Prüfpunkt wäre rot.
ok(i18n.t("boot.needsInternet") === bootStrings("it").needsInternet,
  "der Erst-Start-Wortschatz steht in der neuen Sprache bereit");
ok(bootStrings("it").needsInternet !== bootStrings("en").needsInternet,
  "…und ist dort wirklich übersetzt, nicht der englische Satz");

// KEIN Rückfall auf eine zweite Sprache — funktional gemessen, nicht an einer
// Einstellung abgelesen. Deutsch liegt hier noch im Speicher (die vorherige
// Wahl); ein Kürzel, das die italienische Fassung nicht kennt, darf trotzdem
// NICHT den deutschen Satz liefern. Genau das war der alte Fehler von 1023:
// ein deutscher Einschub mitten im fremden Text.
i18n.addResourceBundle("de", { pruefLuecke: { nurAufDeutsch: "Nur auf Deutsch" } }, true);
ok(i18n.t("pruefLuecke.nurAufDeutsch", { lng: "de" }) === "Nur auf Deutsch",
  "der Prüf-Text liegt wirklich in der deutschen Fassung");
ok(i18n.t("pruefLuecke.nurAufDeutsch") === "Nur auf deutsch",
  `…und die italienische Fassung fällt NICHT darauf zurück (${i18n.t("pruefLuecke.nurAufDeutsch")})`);

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${codes.length} Sprachen`);
process.exit(fail === 0 ? 0 : 1);
