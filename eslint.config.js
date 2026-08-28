import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import fs from "node:fs";

// Was nicht ins Repo gehört, lintet auch niemand — .gitignore ist dafür die eine
// Quelle, statt einer zweiten Liste von Hand daneben.
//
// Anlass: `dist-app/` (der fertige Live-Build) stand in .gitignore, aber nicht in
// dieser Liste. eslint liest die .gitignore nicht von sich aus, hat sich also bei
// jedem `eslint .` die fertigen Bundles gegriffen — 4,6 MB zusammengepressten Code
// in ein paar Zeilen. Daran ist der Speicher gerissen (Abbruch mit "heap out of
// memory"), seit das Gate den Linter scharf schaltet: Deploy blockiert, ohne dass
// am Code etwas falsch war. Zwei getrennt gepflegte Listen laufen zwangsläufig
// auseinander, und die Lücke fällt erst auf, wenn sie kracht — darum nur noch eine.
//
// Wo git den Schrägstrich anders liest als eslint, wird übersetzt. Sonst greift ein
// Muster stillschweigend nicht: kein Fehler, nur ein Ordner mehr im Linter.
const gitignored = fs
  .readFileSync(new URL(".gitignore", import.meta.url), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => {
    const negated = line.startsWith("!");
    let pattern = negated ? line.slice(1) : line;
    if (pattern.startsWith("/")) {
      // "/dist" — bei git an die Wurzel geheftet. Bei eslint ist genau das der
      // Normalfall; der Schrägstrich vorne wäre dort nur ein Pfad-Teil und träfe nie.
      pattern = pattern.slice(1);
    } else if (!pattern.replace(/\/$/, "").includes("/")) {
      // "dist", "secrets/" — bei git auf JEDER Ebene, bei eslint nur an der Wurzel.
      // Steht ein Schrägstrich mitten im Muster ("daemon/data"), heftet git es
      // ohnehin an die Wurzel, dann passt es schon. Der Schrägstrich am Ende bleibt
      // dran: eslint versteht ihn und trifft damit nur Ordner, nie eine gleichnamige
      // Datei.
      pattern = `**/${pattern}`;
    }
    return negated ? `!${pattern}` : pattern;
  });

export default tseslint.config(
  {
    ignores: [
      // Build-Ausgaben, Fremd-Pakete, lokale Daten — siehe .gitignore.
      ...gitignored,
      // Der Rest liegt im Repo, wird aber bewusst nicht gelintet.
      "android",
      "desktop",
      "daemon",
      "deploy",
      "icon",
      "public",
      "signaling-server",
      "tests",
      "**/*.generated.ts",
      "vite.config.ts",
      "playwright.config.ts",
      "playwright.prod.config.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node-Umgebung für Konfig- und Hilfsskripte außerhalb von src/. Ohne diesen
    // Block kennt eslint dort process/console nicht und meldet no-undef.
    files: ["*.{js,mjs,cjs,ts}", "scripts/**/*.{js,mjs,cjs,ts}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    // Skripte, die einen echten Browser fahren (Playwright). Die Rückrufe von
    // `addInitScript`/`evaluate` sehen aus wie Teil des Skripts, laufen aber
    // drüben in der Seite — dort ist `localStorage`/`document`/`window` ganz
    // normales Seiten-JS, für eslint mit reinen Node-Globals dagegen `no-undef`.
    // Ein Skript, das keinen Browser hochfährt, gehört NICHT hier rein: sonst
    // fällt ein verirrtes `document` in einem reinen Node-Skript nicht mehr auf.
    // (`tests/` steht oben ganz auf der Ignorier-Liste und braucht das nicht.)
    files: ["scripts/check-split-runtime.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.worker,
        __GIT_HASH__: "readonly",
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      // Bestand pragmatisch lassen: explizite Lärm-Regeln aus
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-empty-object-type": "off",
      // @ts-nocheck/@ts-ignore verboten (true = verbieten): beide schalten die
      // Typprüfung still ab — @ts-nocheck sogar für die GANZE Datei, am
      // Typcheck des Gates (Phase 0, tests/core-flows-gate.sh) vorbei, ohne dass
      // irgendetwas meckert. NICHT "am Deploy-Build vorbei": der Deploy baut über
      // restart-frontend.sh mit `pnpm exec vite build` und prüft gar keine Typen.
      // @ts-expect-error bleibt erlaubt, aber nur mit Begründung: es gilt nur für
      // die nächste Zeile und meldet sich selbst, sobald es unnötig wird.
      // @ts-check schaltet Prüfung EIN und bleibt darum frei (false = erlaubt).
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-expect-error": "allow-with-description", "ts-ignore": true, "ts-nocheck": true, "ts-check": false },
      ],
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "no-useless-escape": "warn",
      "no-control-regex": "off",
      "no-misleading-character-class": "off",
      "prefer-const": ["warn", { destructuring: "all" }],
      "no-cond-assign": ["error", "except-parens"],
      "no-prototype-builtins": "off",
      // ── Der Riegel gegen den direkten Speicher-Zugriff (Deckblatt 1409) ────
      //
      // `local-store.ts` ist der EINE ehrliche Schreibweg: er gibt zurück, ob
      // wirklich etwas abgelegt wurde, merkt sich den abgewiesenen Schlüssel für
      // die Status-Karte und legt den Stand aufs Nachhol-Brett. Solange
      // `localStorage.setItem` überall daneben aufrufbar bleibt, ist dieser Weg
      // eine BITTE an den nächsten Bauenden und kein Schutz (**S12**) — genau
      // die Lage, aus der die 94 stillen `catch { }` aus 1381/1409 entstanden
      // sind. Der Linter läuft in Phase 0 des Deploy-Gates, ist also scharf.
      //
      // Bewusst auf die EIGENSCHAFT statt auf `localStorage.setItem`: der
      // Zugriff läuft nicht immer über den globalen Namen. In
      // `cloud-backup-engine.ts` geht er über eine Variable (`store.setItem`),
      // und `window.localStorage.setItem` sähe eine Objekt-gebundene Regel
      // ebenfalls nie. Was hier trifft, muss sich erklären — auch wenn es am
      // Ende erlaubt ist.
      //
      // `sessionStorage` ist AUSDRÜCKLICH mit drin. Es ist ein anderer Speicher
      // (eine Sitzung lang, kein Nachhol-Brett, kein gemeinsamer Weg dorthin) —
      // aber es lehnt genauso ab, und ein stilles `catch` ist dort derselbe
      // Fehler. Es gibt dafür keinen fertigen Griff; wer ihn braucht, trägt
      // seine Datei unten als Ausnahme ein und schreibt den Grund dazu.
      //
      // Gegengeprüft, dass der Riegel wirklich beißt (nicht geschätzt): eine
      // eingebaute Probe `localStorage.setItem(…)` wird gemeldet, und der Umweg
      // `s["setItem"](…)` ebenfalls — `no-restricted-properties` sieht auch den
      // eckigen Zugriff, ein eigener Syntax-Selektor dafür wäre doppelt.
      "no-restricted-properties": [
        "error",
        {
          property: "setItem",
          message:
            "Nicht direkt in den Speicher schreiben: `writeLocal`/`writeLocalList` aus `src/app/lib/local-store.ts` benutzen — die melden, ob es wirklich geklappt hat (1409). Muss eine Stelle blind bleiben (Hintergrund-Marker, `sessionStorage`), gehört sie mit Grund in die Ausnahme-Liste in `eslint.config.js`, nicht in ein eslint-disable an der Fundstelle.",
        },
      ],
    },
  },
  {
    // ── Die Ausnahmen vom Riegel oben, jede mit ihrem Grund ─────────────────
    //
    // Die Begründung steht HIER und nicht als Unterdrückung an der Fundstelle:
    // so steht die vollständige Liste an einer Stelle, und wer eine neue
    // aufmachen will, muss sie hier eintragen — sichtbar für jeden, der die
    // Regel liest.
    files: [
      // Der ehrliche Schreibweg selbst. Hier MUSS der direkte Zugriff stehen.
      "src/app/lib/local-store.ts",
      // Hintergrund-Marker und Zwischenspeicher, die bewusst blind bleiben: der
      // ehrliche Weg zählt jede Ablehnung mit, und an diesem Zähler hängt der
      // Riegel des Daten-Verteilers („ist bei DIESEM Vorgang etwas nicht in den
      // Speicher gekommen?"). Diese Stellen laufen im Hintergrund, nicht dort,
      // wo ein Mensch gerade etwas ablegen wollte — sie dürfen einen nebenher
      // laufenden Abgleich nicht umstoßen. Der Grund steht in jeder Datei am
      // Schreib-Helfer noch einmal ausführlich.
      "src/app/lib/weather.ts",
      "src/app/lib/chat-media.ts",
      "src/app/lib/outbox-stall-check.ts",
      // `sessionStorage` — eine Sitzung lang, überlebt keinen Neustart und hat
      // darum kein Nachhol-Brett. Es gibt keinen gemeinsamen Griff dorthin; die
      // drei Stellen sind Merker, deren Verlust folgenlos ist (ein Hinweis
      // doppelt, eine Sprachwahl beim Neuladen weg, eine Neulade-Bremse fällt
      // auf „nicht neu laden" zurück — die sichere Seite).
      "src/i18n/i18n.ts",
      "src/app/hooks/use-child-actions.ts",
      "src/app/screen-chunks.ts",
      // Der Sicherungs-Motor spricht mit einem KVStore, nicht mit dem Speicher:
      // `KVStore.setItem` GIBT seit 1409g zurück, ob abgelegt wurde, und die
      // eine echte Umsetzung (`localStorageKVStore`) ruft intern `writeLocal`.
      // Der Riegel sieht die Variable trotzdem — darum steht die Datei hier und
      // nicht stillschweigend außerhalb.
      "src/app/lib/cloud-backup-engine.ts",
      // Der native Spiegel SCHREIBT nicht, er umhüllt: er ersetzt
      // `Storage.prototype.setItem` durch eine Fassung, die den Originalaufruf
      // weiterreicht und den Schlüssel zusätzlich in die native Ablage spiegelt.
      // Genau diese Stelle hat der Riegel gefunden, obwohl sie in keiner
      // abgezählten Liste stand — sie heißt nirgends `localStorage.setItem`.
      "src/app/lib/native/storage-mirror.ts",
    ],
    rules: {
      "no-restricted-properties": "off",
    },
  },
);
