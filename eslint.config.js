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

/**
 * THE SEND BOLTS (2148j, slice S2 of the door form 2148h).
 *
 * Every way out of this app has to answer „what if the other side is
 * offline?" and „when does the trying end?" (2148). The wire-tag table
 * (`src/app/lib/outbound-p2p.ts`) holds that for every p2p send — but only for
 * a send that goes through the primitive of the `P2PManager`. These three
 * rules hold that nothing starts sending BESIDE the known modules: a module
 * that is not listed below cannot open a data channel, cannot open a socket,
 * and cannot call our server. Whoever needs one lands in the list with a
 * reason. By module, not by call site (2148j).
 *
 * Three rules and not one `no-restricted-syntax`: a flat-config block that
 * lists exceptions REPLACES a rule's options, so one shared rule would let an
 * exception for one bolt switch off the other two — and the storage bolt with
 * them.
 */
const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

/** `window.x`, `globalThis.x`, `self.x`, also with `["x"]`. */
function isGlobalMember(node, name) {
  if (node?.type !== "MemberExpression") return false;
  const prop = node.computed
    ? node.property.type === "Literal" && node.property.value === name
    : node.property.type === "Identifier" && node.property.name === name;
  return prop && node.object.type === "Identifier" && GLOBAL_OBJECTS.has(node.object.name);
}

/**
 * Reports every reference to a global that no local declaration shadows. Both
 * places count: a configured global (`globals.browser`) is a variable of the
 * global scope, an unconfigured one stays in `through`.
 */
function globalReferences(context, name, report) {
  return {
    "Program:exit"(program) {
      const scope = context.sourceCode.getScope(program);
      for (const ref of scope.set.get(name)?.references ?? []) report(ref.identifier);
      for (const ref of scope.through) {
        if (ref.identifier.name === name) report(ref.identifier);
      }
    },
  };
}

const sendBolts = {
  rules: {
    "no-own-fetch": {
      meta: { type: "problem", schema: [], messages: { m: "No request to a server from this module: `fetch` is allowed only in the modules listed in `eslint.config.js` (2148j), each with its reason. A module that starts sending on its own lands there with one line saying what it sends." } },
      create(context) {
        const report = (node) => context.report({ node, messageId: "m" });
        return {
          ...globalReferences(context, "fetch", report),
          MemberExpression(node) { if (isGlobalMember(node, "fetch")) report(node); },
        };
      },
    },
    "no-own-websocket": {
      meta: { type: "problem", schema: [], messages: { m: "No socket from this module: `new WebSocket` is allowed only in the modules listed in `eslint.config.js` (2148j), each with its reason." } },
      create(context) {
        return {
          NewExpression(node) {
            const c = node.callee;
            if ((c.type === "Identifier" && c.name === "WebSocket") || isGlobalMember(c, "WebSocket")) {
              context.report({ node, messageId: "m" });
            }
          },
        };
      },
    },
    "no-disable": {
      meta: { type: "problem", schema: [], messages: { m: "A send bolt is not switched off at the call site: an exception belongs in the list in `eslint.config.js` with its reason (2148j). This covers a directive naming a `send/` rule, a blanket `eslint-disable`, and inline config for a `send/` rule." } },
      create(context) {
        return {
          Program() {
            for (const c of context.sourceCode.getAllComments()) {
              const t = c.value.trim();
              const d = /^eslint-disable(?:-next-line|-line)?(?:\s+([^]*))?$/.exec(t);
              const rules = d ? (d[1] ?? "").split(/\s--\s/)[0].trim() : null;
              const blanket = d && rules === "";
              const namesBolt = (d && /(^|[\s,])send\//.test(rules)) || (/^eslint\s/.test(t) && /(^|[\s,])send\//.test(t));
              if (blanket || namesBolt) context.report({ loc: c.loc, messageId: "m" });
            }
          },
        };
      },
    },
    "no-own-data-channel": {
      meta: { type: "problem", schema: [], messages: { m: "No peer line from this module: `new RTCPeerConnection`, `createDataChannel`, `ondatachannel` and `….channel.send(` are allowed only in the modules listed in `eslint.config.js` (2148j). A p2p send goes through the `P2PManager` and its wire-tag table." } },
      create(context) {
        const report = (node) => context.report({ node, messageId: "m" });
        const unwrap = (n) => (n?.type === "TSNonNullExpression" ? n.expression : n);
        const named = (n, name) => n && !n.computed && n.property?.type === "Identifier" && n.property.name === name;
        return {
          NewExpression(node) {
            const c = node.callee;
            if ((c.type === "Identifier" && c.name === "RTCPeerConnection") || isGlobalMember(c, "RTCPeerConnection")) report(node);
          },
          CallExpression(node) {
            const c = unwrap(node.callee);
            if (c?.type !== "MemberExpression") return;
            if (named(c, "createDataChannel")) report(node);
            if (named(c, "send") && named(unwrap(c.object), "channel")) report(node);
          },
          MemberExpression(node) { if (named(node, "ondatachannel")) report(node); },
        };
      },
    },
  },
};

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
      // 3534c — wasm-bindgen's glue for the core, generated by `pnpm core:wasm`
      // and held byte-exact by its manifest; core/ is Rust (its target/ too).
      "src/app/lib/core/wasm",
      "core",
      // 2648cy — the native shells' build output (gradle copies the web bundle
      // into native/android/app/build/…/assets). Ignored in their own
      // .gitignore, which `gitignored` (the root file only) does not read; on
      // the runner's kept checkout eslint then linted the minified bundle and
      // the gate fell with 16756 errors.
      "native/**/build",
      "native/**/.gradle",
      "vite.config.ts",
      "playwright.config.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node-Umgebung für Konfig- und Hilfsskripte außerhalb von src/. Ohne diesen
    // Block kennt eslint dort process/console nicht und meldet no-undef.
    // 6002: `devices/` holds the test-device drivers — Node scripts too.
    files: ["*.{js,mjs,cjs,ts}", "scripts/**/*.{js,mjs,cjs,ts}", "devices/**/*.{js,mjs,cjs}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    // 6002: a `.cjs` file is CommonJS — `require` is its only import.
    files: ["**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    // 6002: the tools beside the app (scripts/, the native vector writers in
    // scripts/native-shared, the extension's stand-ins) get the app's own two
    // lenient settings (the `src/**` block below): `any` allowed, and an unused
    // name is fine when it starts with `_`. Until 6002 they stood under the
    // strict defaults while nothing linted them before main (2869), and 120
    // hits gathered unseen. As an error, not a warning: `--quiet` drops
    // warnings, so here a warning would be silence.
    files: ["scripts/**/*.{ts,mts,js,mjs}", "extension/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // 6002: the native vector writers feed numbers past what a double holds
    // on purpose (`1e400` is Infinity, a 2^64 edge) — the core must refuse
    // them the same way on every shell.
    files: ["scripts/native-shared/vectors/**/*.ts"],
    rules: {
      "no-loss-of-precision": "off",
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
    files: [
      "scripts/check-split-runtime.mjs",
      // 6002: these drive a browser or a WebView over CDP too — their
      // `evaluate` bodies run in the page.
      "scripts/listen-latch-start-check.mjs",
      "scripts/measure-cold-start.mjs",
      "scripts/devices/server-sender.mjs",
      "scripts/devices/server-recommender.mjs",
      "devices/store-shots.cjs",
      "devices/webkit-reload-probe.cjs",
    ],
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
      // Red, not a warning (2077). This rule warned at the exact line of a
      // shipped defect (Support #129 / 2037: an unstable callback re-ran the
      // "frontend is ready" effect on every render) — and the gate runs
      // `pnpm lint --quiet`, which drops warnings, so it never bit. The hits
      // that already stood on 25.09.2026 are listed per file and counted in
      // `eslint-suppressions.json` (ESLint's own bulk suppressions). A new hit
      // beyond a file's count is red, and so is a count that has dropped
      // without the file being pruned (`npx eslint . --prune-suppressions`) —
      // the list only ever shrinks. Never `--suppress-rule` again to get a new
      // hit through: that is the same warning again, one level quieter.
      "react-hooks/exhaustive-deps": "error",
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
      // ── Am Geräte-Tresor vorbei lesen (1841a, `0 App Module.md` 0.88) ───────
      //
      // Der Tresor beantwortet `localStorage` über `Storage.prototype`
      // (getItem, key, length). Zwei Schreibweisen gehen daran vorbei und lesen
      // den ROHEN Browser-Speicher: der Index-Zugriff `localStorage[x]` bzw.
      // `localStorage.x` und `Object.keys/entries/values(localStorage)`. Beide
      // liefern die versiegelten Namen und Werte — eine Stelle, die so liest,
      // findet ihre Daten nicht mehr, und niemand merkt warum.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.name='localStorage'][computed=true], MemberExpression[object.property.name='localStorage'][computed=true], MemberExpression:not([property.name=/^(getItem|setItem|removeItem|clear|key|length)$/]) > TSAsExpression.object Identifier[name='localStorage']",
          message:
            "Kein Index-Zugriff auf `localStorage`: er liest am Geräte-Tresor vorbei den versiegelten Rohbestand (0.88). `localStorage.getItem`/`key(i)`/`length` benutzen.",
        },
        {
          selector:
            "MemberExpression[object.name='localStorage'][computed=false]:not([property.name=/^(getItem|setItem|removeItem|clear|key|length)$/]), MemberExpression[object.property.name='localStorage'][computed=false]:not([property.name=/^(getItem|setItem|removeItem|clear|key|length)$/])",
          message:
            "Nur die Methoden von `Storage` auf `localStorage`: ein benannter Eintrag (`localStorage.x`) liest am Geräte-Tresor vorbei den versiegelten Rohbestand (0.88).",
        },
        {
          selector:
            "CallExpression[callee.object.name='Object'][callee.property.name=/^(keys|entries|values|getOwnPropertyNames)$/] > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage']).arguments",
          message:
            "`Object.keys(localStorage)` liest am Geräte-Tresor vorbei die versiegelten Namen (0.88). Über `localStorage.key(i)` bis `localStorage.length` gehen.",
        },
        {
          selector:
            "ForInStatement > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage']).right, BinaryExpression[operator='in'] > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage']).right, SpreadElement > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage'])",
          message:
            "`for … in localStorage`, `x in localStorage` und `{...localStorage}` lesen am Geräte-Tresor vorbei die versiegelten Namen (0.88). `localStorageKeys()` aus `local-store.ts` oder `getItem` benutzen.",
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
      // (Bis 1685 standen hier `weather.ts`, `chat-media.ts` und
      // `outbox-stall-check.ts` — Hintergrund-Marker, die bewusst am ehrlichen
      // Weg vorbei schrieben, damit sie den Zähler des Verteilers nicht bewegen.
      // Sie gehen jetzt durch `writeLocalBackground` in `local-store.ts`: dasselbe
      // stille Verhalten, aber durch die Speicher-Tür, die die Reichweite des
      // Schlüssels verlangt.)
      // `sessionStorage` — eine Sitzung lang, überlebt keinen Neustart und hat
      // darum kein Nachhol-Brett. Es gibt keinen gemeinsamen Griff dorthin; die
      // Stellen sind Merker, deren Verlust folgenlos ist (ein Hinweis
      // doppelt, eine Sprachwahl beim Neuladen weg, eine Neulade-Bremse fällt
      // auf „nicht neu laden" zurück — die sichere Seite). 3483: die Neulade-
      // Bremse des Testlaufs für einen neueren dev-Stand ist die vierte.
      "src/i18n/i18n.ts",
      "src/app/hooks/use-child-actions.ts",
      "src/app/lib/chunk-reload-guard.ts",
      "src/app/lib/testmode/new-code.ts",
      // 3653ar: the setup wish of a test app (`--einrichten <role>`) for this
      // session — lost, the drive simply does not go on after a reload.
      "src/app/lib/testmode/setup-drive.ts",
      // 5930: the test child's „leave begun for this nonce" mark for this tab
      // (sessionStorage) — lost, a reread `house.leave` says „kein Testhaus"
      // as before 5930 and the founder's run names it.
      "src/app/lib/testmode/house-partner.ts",
      // 3657c: the page-load probe of a test run (connection.page-load)
      // counts every read and write of the page: it wraps
      // `Storage.prototype.getItem/setItem` for the run and puts them back
      // at its end — a layer under the doors, like the vault below.
      "src/app/lib/testmode/page-load.ts",
      // 4872: the run mark of the remembered spot (`ui-restore.ts`) — a random
      // value that must die with the process; lost, the spot is simply not
      // reopened and the start-screen setting applies (the safe side).
      "src/app/lib/ui-restore.ts",
      // 6141: a desktop shell restart this process could not do, for the head
      // of the diagnosis reports — must die with the process (a real restart
      // clears it); lost, the head simply does not name the failure.
      "src/app/lib/native/shell-restart.ts",
      // Der Sicherungs-Motor spricht mit einem KVStore, nicht mit dem Speicher:
      // `KVStore.setItem` GIBT seit 1409g zurück, ob abgelegt wurde, und die
      // eine echte Umsetzung (`localStorageKVStore`) ruft intern `writeLocal`.
      // Der Riegel sieht die Variable trotzdem — darum steht die Datei hier und
      // nicht stillschweigend außerhalb.
      "src/app/lib/cloud-backup-engine.ts",
      // Der Geräte-Tresor (0.88) ist die Schicht UNTER dem ehrlichen
      // Schreibweg: er ersetzt `Storage.prototype.setItem` durch die Fassung,
      // die versiegelt ablegt, und schreibt dafür selbst roh in den Speicher.
      // (Bis 1841a stand hier der native Spiegel, der `setItem` umhüllte; er
      // hängt jetzt am Tresor und schreibt nichts mehr in den Browser-Speicher.)
      "src/app/lib/vault/local-vault.ts",
    ],
    rules: {
      "no-restricted-properties": "off",
    },
  },
  {
    // ── 2943 (I MED 1): raw reads, too ──────────────────────────────────────
    //
    // `localStorage.getItem` does not see the catch-up shelf: a value that the
    // full store refused lies there, and a raw read reports the key as empty
    // (an outbox "with nothing in it", a correction that never flushes). The
    // honest read is `readLocal` from `local-store.ts`.
    //
    // Covers ALL of `src/app` — a new file is held to the honest read from its
    // first line. `ignores` below is the ratchet: the files that still read raw
    // (generated 2026-10-05: every file under `src/app` with a raw
    // `localStorage.getItem`). A file LEAVES the list once its reads go through
    // `readLocal`; nothing joins it. When the list is empty, drop `ignores`.
    //
    // This block repeats the setItem entry: a later block REPLACES the rule's
    // options for its files, it does not add to them. The files of the
    // exception block above (setItem allowed) are therefore ignored here too.
    files: ["src/app/**/*.{ts,tsx}"],
    ignores: [
      // setItem exceptions (block above) without a raw read:
      "src/app/lib/chunk-reload-guard.ts",
      "src/app/lib/native/shell-restart.ts",
      "src/app/lib/testmode/new-code.ts",
      "src/app/lib/testmode/setup-drive.ts",
      "src/app/lib/testmode/house-partner.ts",
      // 3657c: setItem exception above that also reads raw ON PURPOSE — it
      // sums the size of the browser store itself (what the page has to
      // parse), so the catch-up shelf of `readLocal` would falsify it.
      "src/app/lib/testmode/page-load.ts",
      // 3642bf: the core's store door reads past the shelf on purpose
      // (`committed`) — a permission (the age level) must not open on a write
      // the store refused (card 2 2.5.1b).
      "src/app/lib/core/app-core.ts",
      "src/app/lib/cloud-backup-engine.ts",
      "src/app/lib/vault/local-vault.ts",
      // Still reading raw:
      "src/app/App.tsx",
      "src/app/auth/account-deletion.ts",
      "src/app/auth/account-secret-rotation.ts",
      "src/app/auth/account-secret.ts",
      "src/app/auth/app-lock.ts",
      "src/app/auth/device-lock.ts",
      "src/app/auth/device-suspension.ts",
      "src/app/auth/device-trust.ts",
      "src/app/auth/eudi-recovery.ts",
      "src/app/auth/security-lock.ts",
      "src/app/auth/session-token.ts",
      "src/app/auth/unlock-secret.ts",
      "src/app/components/AccountLockedModal.tsx",
      "src/app/components/CalendarScreen.tsx",
      "src/app/components/CloudFirstSetupWizard.tsx",
      "src/app/components/DayView.tsx",
      "src/app/components/IcsExportModal.tsx",
      "src/app/components/MenschenTabEditor.tsx",
      "src/app/components/ProfileScreen.tsx",
      "src/app/components/SpacesScreen.tsx",
      "src/app/components/settings/CalendarSettingsTab.tsx",
      "src/app/components/settings/CloudSettingsTab.tsx",
      "src/app/components/settings/HausSettingsTab.tsx",
      "src/app/components/settings/ShowThisDeviceCodePanel.tsx",
      "src/app/hooks/use-child-actions.ts",
      "src/app/hooks/use-push-routing.ts",
      "src/app/lib/absence-pending.ts",
      "src/app/lib/absence-sync.ts",
      "src/app/lib/account-devices.ts",
      "src/app/lib/al-id-forced-notice.ts",
      "src/app/lib/allow-links.ts",
      "src/app/lib/auto-fetch-limit.ts",
      "src/app/lib/auto-upload-policy.ts",
      "src/app/lib/background.ts",
      "src/app/lib/battery-exemption.ts",
      "src/app/lib/block-dnd.ts",
      "src/app/lib/block-types.ts",
      "src/app/lib/booking-pending.ts",
      "src/app/lib/booking-sync.ts",
      "src/app/lib/booking.ts",
      "src/app/lib/calendar-events-store.ts",
      "src/app/lib/calendar-invitations.ts",
      "src/app/lib/calendar-proposals.ts",
      "src/app/lib/calendar-subscriptions.ts",
      "src/app/lib/chat-mute.ts",
      "src/app/lib/child-cloud-log.ts",
      "src/app/lib/child-device-aliases.ts",
      "src/app/lib/child-guardian-state.ts",
      "src/app/lib/child-link-consent.ts",
      "src/app/lib/child-link-requests.ts",
      "src/app/lib/child-link-tickets.ts",
      "src/app/lib/child-lock.ts",
      "src/app/lib/cloud-backup-scope.ts",
      "src/app/lib/cloud-crypto.ts",
      "src/app/lib/cloud-folder-mode.ts",
      "src/app/lib/cloud-oauth-pkce.ts",
      "src/app/lib/cloud-transfer-engine.ts",
      "src/app/lib/co-guardian-consents.ts",
      "src/app/lib/contact-device-rosters.ts",
      "src/app/lib/contact-notes.ts",
      "src/app/lib/contact-request-policy.ts",
      "src/app/lib/contact-requests.ts",
      "src/app/lib/contact-shares.ts",
      "src/app/lib/cross-owner-delivery.ts",
      "src/app/lib/day-preferences.ts",
      "src/app/lib/day-widget.ts",
      "src/app/lib/desktop-updater.ts",
      "src/app/lib/device-keep-mode.ts",
      "src/app/lib/device-last-seen.ts",
      "src/app/lib/device-roster-share.ts",
      "src/app/lib/device-seal-key.ts",
      "src/app/lib/device-sync-tombstones.ts",
      "src/app/lib/device-unlisted.ts",
      "src/app/lib/diagnostics.ts",
      "src/app/lib/directory.ts",
      "src/app/lib/drafts.ts",
      "src/app/lib/duration-presets.ts",
      "src/app/lib/event-alternative-proposals.ts",
      "src/app/lib/family-group-migrate.ts",
      "src/app/lib/family-round.ts",
      "src/app/lib/gdpr-export.ts",
      "src/app/lib/group-event-pending.ts",
      "src/app/lib/group-move-log.ts",
      "src/app/lib/group-move-refused.ts",
      "src/app/lib/group-move.ts",
      "src/app/lib/group-to-space-rollback.ts",
      "src/app/lib/guardian-anchors-read.ts",
      "src/app/lib/guardian-calendar-scope.ts",
      "src/app/lib/guardian-children.ts",
      "src/app/lib/guardian-drop-note.ts",
      "src/app/lib/guardian-grant-ledger.ts",
      "src/app/lib/guardian-locks.ts",
      "src/app/lib/guardian-settings.ts",
      "src/app/lib/header-appearance.ts",
      "src/app/lib/learned-identity-keys.ts",
      "src/app/lib/link-safety-lists.ts",
      "src/app/lib/link-safety.ts",
      "src/app/lib/local-store.ts",
      "src/app/lib/media-holders.ts",
      "src/app/lib/media-reduce-consent.ts",
      "src/app/lib/member-absence.ts",
      "src/app/lib/menschen-groups.ts",
      "src/app/lib/menschen-kind-schutz.ts",
      "src/app/lib/menschen-unknown.ts",
      "src/app/lib/mls/key-package.ts",
      "src/app/lib/mls/threshold.ts",
      "src/app/lib/mls/welcome-pending.ts",
      "src/app/lib/moments.ts",
      "src/app/lib/native/media-permission.ts",
      "src/app/lib/native/storage-mirror-boot.ts",
      "src/app/lib/nest/nest-byte-transport.ts",
      "src/app/lib/nest/nest-capture-manager.ts",
      "src/app/lib/nest/nest-capture-settings.ts",
      "src/app/lib/nest/nest-recovery.ts",
      "src/app/lib/nest/nest-sync-bridge.ts",
      "src/app/lib/notif-content.ts",
      "src/app/lib/notification-target.ts",
      "src/app/lib/outbox-stall-check.ts",
      "src/app/lib/parent-inbox.ts",
      "src/app/lib/peer-device-names.ts",
      "src/app/lib/pending-file-store.ts",
      "src/app/lib/person-identity.ts",
      "src/app/lib/photo-backup-manager.ts",
      "src/app/lib/privacy-consent.ts",
      "src/app/lib/profiles.ts",
      "src/app/lib/push-triggers.ts",
      "src/app/lib/quiet-hours.ts",
      "src/app/lib/reminder-sync.ts",
      "src/app/lib/room-task-pending.ts",
      "src/app/lib/room-task-templates.ts",
      "src/app/lib/room-tasks-aggregator.ts",
      "src/app/lib/room-tasks.ts",
      "src/app/lib/safe-space.ts",
      "src/app/lib/school-schedule.ts",
      "src/app/lib/sender-keys.ts",
      "src/app/lib/shared-contact-profiles.ts",
      "src/app/lib/signal/local-bundle-mirror.ts",
      "src/app/lib/slot-requests.ts",
      "src/app/lib/space-chat-files.ts",
      "src/app/lib/space-chat-unread.ts",
      "src/app/lib/space-chats.ts",
      "src/app/lib/space-cloud-delegation-policy.ts",
      "src/app/lib/space-cloud-folder-share-policy.ts",
      "src/app/lib/space-cloud-index-sync.ts",
      "src/app/lib/space-death.ts",
      "src/app/lib/space-download-entitlements.ts",
      "src/app/lib/space-download-vault.ts",
      "src/app/lib/space-helper.ts",
      "src/app/lib/space-image-refs.ts",
      "src/app/lib/space-join-guardian.ts",
      "src/app/lib/space-look.ts",
      "src/app/lib/space-member-al-id.ts",
      "src/app/lib/space-member-bundles.ts",
      "src/app/lib/space-member-devices-sync.ts",
      "src/app/lib/space-member-gate.ts",
      "src/app/lib/space-member-seen.ts",
      "src/app/lib/space-purge.ts",
      "src/app/lib/space-removal-sync.ts",
      "src/app/lib/space-room-rights-sync.ts",
      "src/app/lib/space-wake.ts",
      "src/app/lib/spaces-api.ts",
      "src/app/lib/spaces-domain.ts",
      "src/app/lib/sync-backfill.ts",
      "src/app/lib/task-invitations.ts",
      "src/app/lib/tasks.ts",
      "src/app/lib/theme.ts",
      "src/app/lib/timetable.ts",
      "src/app/lib/transfer-gate.ts",
      "src/app/lib/ui-restore.ts",
      "src/app/lib/version-sync.ts",
      "src/app/lib/weather.ts",
      "src/app/lib/web-push.ts",
      "src/app/lib/week-plan.ts",
      "src/app/screen-chunks.ts",
    ],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "setItem",
          message:
            "Nicht direkt in den Speicher schreiben: `writeLocal`/`writeLocalList` aus `src/app/lib/local-store.ts` benutzen — die melden, ob es wirklich geklappt hat (1409).",
        },
        {
          object: "localStorage",
          property: "getItem",
          message:
            "Do not read storage raw: use `readLocal`/`readLocalList` from `src/app/lib/local-store.ts` — they also see the value on the catch-up shelf that a full store refused (2943).",
        },
      ],
    },
  },
  {
    // ── The send bolts (2148j) — see `sendBolts` above ─────────────────────
    files: ["src/**/*.{ts,tsx}"],
    plugins: { send: sendBolts },
    rules: {
      "send/no-own-fetch": "error",
      "send/no-own-websocket": "error",
      "send/no-own-data-channel": "error",
      "send/no-disable": "error",
    },
  },
  {
    // ── Allowed: the data channel (2148j) ───────────────────────────────────
    // A p2p send to a person goes through the `P2PManager` primitive and its
    // wire-tag table (`outbound-p2p.ts`). That every channel send inside the
    // manager sends a sealed frame was held by a smoke the cut 2870a69d
    // deleted; this rule is what is left of that guard.
    files: [
      // The pair line: builds the channel, and every send way seals through the primitive.
      "src/app/lib/p2p-manager.ts",
      // The line between my own devices (device sync), not to another person.
      "src/app/lib/device-sync-mesh.ts",
      // A 1:1 call's media connection; it opens no data channel.
      "src/app/lib/call-manager.ts",
      // A house call's media connection; it opens no data channel.
      "src/app/lib/space-call-manager.ts",
      // 5586: the Nest relay probe — relay-only gathering against the own Nest's TURN;
      // its channel only makes the offer gather, nothing is ever sent, the line is closed at once.
      "src/app/lib/nest/nest-call-relay.ts",
    ],
    rules: { "send/no-own-data-channel": "off" },
  },
  {
    // ── Allowed: a socket of its own (2148j) ────────────────────────────────
    files: [
      // The one shared signaling line (rooms, relay, presence).
      "src/app/lib/signaling-mux.ts",
      // The main inbox line of this device.
      "src/app/hooks/use-inbox-listener.ts",
      // One short line per message to another device's inbox (`relayToInbox`).
      "src/app/lib/inbox-relay.ts",
      // The house line (space chat, version probe, join) and the house admin line.
      "src/app/components/SpacesScreen.tsx",
      // The line into a house room for MLS commits.
      "src/app/lib/mls/commit-broadcast.ts",
      // 5524a: the line to a house's own node (card 6.73) — the house kinds move onto it from our server.
      "src/app/lib/house-line.ts",
      // The house call's signaling line.
      "src/app/lib/space-call-manager.ts",
      // The house helper's subscribe line.
      "src/app/lib/space-helper.ts",
      // The unauthenticated line of a public calendar subscription.
      "src/app/lib/calendar-subscription-socket.ts",
      // Test mode, dev only: a scenario's own line to see a pair room come up (2955iu).
      "src/app/lib/testmode/catalog.ts",
      // Test mode, dev only: the scenario accounts' proven lines (2955iz).
      "src/app/lib/testmode/virtual-accounts.ts",
    ],
    rules: { "send/no-own-websocket": "off" },
  },
  {
    // ── Allowed: requests to a server (2148j) ───────────────────────────────
    // By module, not by call site. Most of these are requests from the person
    // in front (P20/P14 answer there); a module that starts sending on its own
    // lands here with one line saying what it sends.
    files: [
      // Wrappers around `fetch` itself: they pass requests on, they send nothing of their own.
      "src/app/auth/device-lock.ts", // holds requests while the device is locked
      "src/app/lib/bundle-integrity.ts", // checks the bundle's own files
      "src/app/lib/licences.ts", // the bundle's own `licences.json` (3640m), never the server
      "src/app/lib/diagnostics.ts", // the network probe counts requests
      "src/app/screen-chunks.ts", // a HEAD on the page's own address — does the server answer before a hung piece reloads (4156); no data goes out
      "src/sw.ts", // the service worker passes the page's requests on
      // Identity and device of this account.
      "src/app/App.tsx", // `/whoami` at start
      "src/app/auth/account-deletion.ts", // `/account/delete`
      "src/app/auth/crypto.ts", // `/attestation/challenge`
      "src/app/auth/device-revocation.ts", // `/identity/revoke`, `…-check`, `/identity/revocation-clear`
      "src/app/auth/device-suspension.ts", // `/identity/suspend`, `…-check`, `…-clear`
      "src/app/auth/device-trust.ts", // `/identity/confirm-device`
      "src/app/auth/identity.ts", // `/identity/*`, `/eudi/*`
      "src/app/auth/recovery-copy-deposit.ts", // `/identity/recovery-copy` — the recovery copy sealed to the recovery key, unreadable for us (5356ax)
      "src/app/auth/recovery-copy-requests.ts", // `/recovery-copy/request`, `…/fetch`, `…/requests`, `…/cancel` — asking for the sealed copy, own devices' „Nein" (5356bf)
      "src/app/auth/security-lock.ts", // `/version`
      "src/app/auth/share.ts", // `/code` (pairing code)
      "src/app/components/ProfileScreen.tsx", // `/whoami`
      "src/app/components/OwnQrCodeCard.tsx", // `/whoami` (own AL-ID under the own code)
      "src/app/components/settings/ShowThisDeviceCodePanel.tsx", // `/identity/unlink`
      "src/app/lib/account-existence.ts", // `/whoami/<id>`
      "src/app/lib/account-truth.ts", // `/whoami/<id>`
      "src/app/lib/device-hold.ts", // `/identity/device-hold`, `/child-settings/device-holds`, `/whoami`
      "src/app/lib/gdpr-export.ts", // `/account/export`
      "src/app/lib/nest-pairing.ts", // `/code/<code>`
      "src/app/lib/profiles.ts", // `/identity/separate`, `/identity/unlink`
      "src/app/lib/passwords/vault-device-api.ts", // `/identity/list` (vault devices), `/identity/link-vault`, `/identity/unlink-vault` (597am)
      "src/app/lib/version-sync.ts", // `/version`
      "src/app/lib/testmode/catalog.ts", // test mode (3461e): a scenario's own probe, `/version`
      "src/app/lib/testmode/report.ts", // test mode, dev only: each scenario's result, `/testgeraete/ergebnis` (3461f)
      "src/app/lib/testmode/watch.ts", // test app only (3653ac): wraps the page's own fetch to count hosts — starts no request of its own
      "src/app/lib/testmode/roles-api.ts", // test mode, dev only: the roles `/testgeraete/rollen`, taking one `/testgeraete/rolle` (3461ac), the partners `/testgeraete/partner` (3461g)
      "src/app/lib/testmode/virtual-accounts.ts", // test mode, dev only: the scenario accounts' own requests as their app would send them — `/whoami`, `/fsk/self-set`, `/child-link`, `/testgeraete/rolle`, the guardian and house doors of 4.57/4.26/6.22 (2955iz) and the join path of 6.7/6.14/6.91 (3511)
      "src/public-root.ts", // `/public-root`, `/public-space`, `/404.html` (2961h)
      // Contacts and blocks.
      "src/app/lib/contact-bans.ts", // `/contact-ban`
      "src/app/lib/contact-pairing.ts", // the contact order (`postWithRetry`)
      "src/app/lib/contact-request-policy.ts", // `/contact-request-policy`
      "src/app/lib/soft-blocks.ts", // `/soft-block`
      // Guardian and child settings.
      "src/app/components/settings/FamilyTab.tsx", // `/child-settings/*`, `/child-unlink`, `/child-remove-*`
      "src/app/lib/child-account-anchor.ts", // `/child-settings/account-anchor`
      "src/app/lib/child-link-requests.ts", // `/child-link`
      "src/app/lib/child-switches-send.ts", // `/child-settings`
      "src/app/lib/contact-grants.ts", // `/child-settings/approve-contact`
      "src/app/lib/fsk-actions.ts", // `/fsk/self-set`
      "src/app/lib/eudi-sandbox.ts", // `/eudi/sandbox/info|start|status/<id>` — the EUDI round trip (3304); the wallet talks to the server itself
      "src/app/lib/guardian-settings-send.ts", // `/child-settings/update`
      "src/app/lib/space-join-approval.ts", // `/child-settings/approve-space-join`
      // Houses.
      "src/app/components/PublicSpace.tsx", // `/public-space/<slug>` — the house page, served by the house's node since 3400eo
      "src/app/components/SpacesScreen.tsx", // `/invite`, `/space-call/<id>/info`, `/public-space`
      "src/app/lib/house-actions.ts", // `/invite/<code>` — the core's invite lookup through `apiUrl` (3511b); `/spaces/join-identity/<id>` — the house's current „Beitritts-Angaben" right before a join is sealed (5925)
      "src/app/lib/node-sender-keys.ts", // `/space-node/olm` — a member's sealed 1:1 Olm message to the house's node: channel keys (3510co) and the house state (3510cu)
      "src/app/lib/sender-key-distribution.ts", // `/space-sender-key-share`
      "src/app/lib/space-admission.ts", // `/space-admission` — the node admission ticket (3299)
      "src/app/lib/call-cap-ticket.ts", // `/call-cap-ticket` — the server-signed call cap ticket of this identity, session token only (5714a)
      "src/app/lib/space-bans.ts", // `/space-ban`
      "src/app/lib/space-leave-sync.ts", // `/space-sync` as the identity that signed a parked leave request (3386) — its Haus binding is gone by then
      "src/app/lib/space-member-continue.ts", // `/space-member-continue/verify` — a member's signed continuation onto a new identity (3301cr)
      "src/app/lib/space-nodes.ts", // `/space-node`, and since 2702x `/space-node-label` and the sealed `/space-node-send`
      "src/app/lib/space-truth.ts", // `/spaces/<id>/subscription`
      "src/app/lib/spaces-api.ts", // the house API, `/space-sync` among it (its answer: 2149)
      // Cloud, attachments, backup.
      "src/app/components/BoundDownloadViewer.tsx", // a bound download
      "src/app/lib/cloud-api.ts", // `/user-cloud-file/*`
      "src/app/lib/cloud-backup-transfer.ts", // backup bytes to the configured bucket
      "src/app/lib/cloud-oauth-pkce.ts", // the cloud provider's token endpoint
      "src/app/lib/cloud-storage-adapter.ts", // the configured cloud provider
      "src/app/lib/nest/nest-auth.ts", // the own nest — `/nest/health` (signs?) and every authenticated request (`/nest/settings`, `/nest/objects`, `/nest/upload`, `/nest/object`, `/nest/recovery`, `/nest/sync`), and a guest's claim of a place on someone else's nest (`/nest/place/claim`, body sealed with the claim's key, 5738)
      "src/app/lib/nest/nest-byte-transport.ts", // a `no-cors` `/nest/health` after a failed Nest call — does the device answer at all (4225); no token, the answer is never read
      "src/app/lib/nest/nest-recovery.ts", // the own nest (`/nest/recovery`)
      "src/app/lib/nest/nest-secret-handover.ts", // the own nest — `/nest/rotate`: the rotated account secret, sealed to the Nest's key and device-signed (2949f)
      "src/app/lib/space-cloud-api.ts", // `/space-cloud-file/*`
      // Push and wake.
      "src/app/lib/reminder-sync.ts", // `/push/reminders`
      "src/app/lib/signal/guardian-targets.ts", // `/call/guardian-targets`
      "src/app/lib/signal/push-wakeup.ts", // `/push/*` (wake, call, accept, reject, cancel)
      "src/app/lib/web-push.ts", // `/push/register`, `/push/vapid-public-key`
      "src/app/lib/turn-credentials.ts", // `/turn-credentials` — the TURN login for calls and the pair line, session token only (moved out of p2p-manager, 3724a)
      // Support.
      "src/app/lib/support-message.ts", // `/support/message` — the support window (2729); since 3295n `/support/followup`, since 3303o `/support/done`
      "src/app/lib/report-send.ts", // `/support/report` — „Melden" (3375bi); also reads the media originals by their own blob:/data: URLs
      "src/app/lib/report-proof.ts", // `/support/report-proof` — the confirmation of a saved report's fingerprint (3375bk)
      "src/app/lib/page-report-net.ts", // 3400: a public page's report — to the founder through the house's node (`<node>/report`), to us without account (`/public-report`), the evidence stamp/check (`/evidence/*`), and the node's page for „Melden" in the house search
      "src/app/lib/support-outside-net.ts", // 3480: „Schreib uns“ without the app — `/support-outside/challenge` and the sealed `/support-outside/send`
      "src/app/lib/bedienung-found.ts", // `/support/found` — „Hast du gefunden, was du suchst?", counts without identity (3295o)
      "src/app/lib/support-tickets.ts", // `/support/answers` and its receipt (2729x)
      "src/app/lib/diagnostics-auto-send.ts", // `/support/diagnostics` — the daily diagnostics, development phase only (2166)
      // Outside our server, read only.
      "src/app/lib/link-safety-lists.ts", // public phishing and malware domain lists
      "src/app/lib/weather.ts", // Open-Meteo weather, air quality, marine, climate
      "src/app/lib/recipe-import.ts", // Kochen „Im Netz suchen": de.wikibooks.org straight from the device — the search word, then the title of a recipe taken over (3428l); the link import goes through native/http.ts
    ],
    rules: { "send/no-own-fetch": "off" },
  },
);
