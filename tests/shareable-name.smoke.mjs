// Prüflauf: ein Name, der das Gerät verlässt, geht durch die Sende-Kaskade
// (0 App Module.md 0.1.60 „Wie ein Mensch heißt", Deckblatt 1727).
//
// DER FALL. Der Spitzname, den ich einem Kontakt gebe (`contact-notes.ts`), ist
// rein lokal. Die Anzeige-Kaskade stellt ihn vorn hin, die Sende-Kaskade lässt ihn
// weg — und beide lieferten einen gewöhnlichen Text. Gemessen standen fünf Stellen
// im Bestand, an denen der Anzeige-Wert in etwas wanderte, das hinausgeht:
// Kosten-Ausgleich und Ausgabe im Kreis, Empfänger eines Moments, der
// Familien-Rückbau (Mitglieder-Liste und Karten-Name) und die Kontakt-Freigabe
// ans Kind im Verwalter-Tab. Von außen sieht das niemand; der Kontakt liest, wie
// ich ihn bei mir nenne.
//
// DIE REGEL HÄLT DER COMPILER, NICHT DIESER LAUF (S12). Jedes Namens-Feld eines
// Datensatzes, der zu einem anderen Menschen reist, trägt die Marke
// `ShareableName` (`src/app/lib/shareable-name.ts`). Ein Anzeige-Wert ist ein
// gewöhnlicher Text und übersetzt dort nicht — `pnpm typecheck` in Phase 0 des
// Gates ist rot. Geeicht an den gemessenen Stellen: mit der Marke und vor dem
// Umstellen stand `tsc` an genau diesen fünf rot, dazu an allen Stellen, die den
// Platzhalter „Unbekannt" oder den rohen Identitäts-Namen einfroren.
//
// DIESER LAUF HÄLT DIE MARKE SELBST — die vier Wege, auf denen der Compiler still
// grün würde, ohne dass etwas gehalten ist:
//
//   1. Die Marke ist keine mehr (`type ShareableName = string`). Dann übersetzt
//      jeder Text — ein Probe-Programm muss an genau einer Zeile rot sein.
//   2. Eine Anzeige-Fassung stellt die Marke aus (`resolveSenderDisplayName`
//      liefert `ShareableName`). Dann ginge der Spitzname mit Siegel hinaus.
//   3. Jemand stellt die Marke von Hand aus (`as ShareableName`) — außerhalb der
//      Türen in `app-helpers.ts` und `shareable-name.ts`. Oder er wäscht einen
//      Anzeige-Wert durch `wireName(…)`, die Tür fürs EINLESEN.
//   4. Ein neuer gesendeter Datensatz trägt sein Namens-Feld als `string`. Welche
//      Felder gemeint sind, wird abgeleitet, nicht aufgezählt: ein Namens-Feld
//      neben seiner Geräte-Kennung (`name`/`displayName` neben `deviceId`,
//      `payerName` neben `payerDeviceId` …) — genau die Form, die 0.1.60 für jeden
//      Datensatz verlangt, der einen Namen trägt. Ein solches Feld hat die Marke
//      ODER eine Antwort unten, warum es das Gerät nicht verlässt. Die Liste darf
//      schrumpfen; eine Antwort, die nichts mehr trifft, ist rot.
//
// WAS ER NICHT MISST, und das gehört dazu gelesen:
//   * Eine Nutzlast, die als `JSON.stringify` oder `CustomEvent`-`detail` ohne Typ
//     gebaut wird, sieht der Compiler nicht. Geht dort ein Name hinaus, hält ihn
//     nur, dass der Datensatz vorher schon getypt war.
//   * `as any`, `as never` und `// @ts-ignore` heben jede Marke auf.
//   * Ein Namens-Feld OHNE Geräte-Kennung daneben fällt aus Regel 4 heraus. Das
//     verletzt 0.1.60 schon für sich; dieser Lauf findet es nicht.
//   * `.tsx`-Dateien stehen nicht in Regel 4: dort liegen Anzeige-Props. Ein
//     Datensatz, der hinausgeht, liegt in `lib/`, `hooks/`, `auth/` oder
//     `types.ts` — und ein Bildschirm, der ihn baut, muss dessen Marke erfüllen.
//   * Ob die Sende-Kaskade selbst richtig rechnet (Spitzname weg, Selbst-Name
//     bleibt), misst `tests/menschen-build.smoke.mjs`, nicht dieser Lauf.
//   * Die Anzeige-Seite (roher Name ohne Kaskade) ist statisch nicht zu trennen
//     von einem aufgelösten Wert und wird hier nicht geprüft.
//
// Gelesen wird über `git ls-files` und `readFileSync` — nicht über ripgrep. Drei
// Quelldateien trugen ein rohes NUL-Byte (`spaces-domain.ts`, `space-role-matrix-
// signature.ts`, `ui/motion.tsx`), und ein baumweites `rg` schnitt dort ab oder
// ließ sie stumm weg. Seit 1843w steht dort die Escape-Folge, und
// ein Smoke hielt den ganzen Baum frei (im Schnitt 2870a69d gelöscht). Regel 0 prüft
// darum jetzt beides: die Haus-Domäne ist NUL-frei, und der Lauf sieht sie ganz.
//
// Läuft als:  npx tsx tests/shareable-name.smoke.mjs
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// The work tree as it stands: new files not yet committed count, deleted ones
// do not (a seat edits without committing until CC does it at closing).
const files = execSync("git ls-files -co --exclude-standard 'src/*.ts' 'src/*.tsx'", { cwd: root, encoding: "utf8" })
  .trim().split("\n").filter(Boolean).filter((rel) => existsSync(path.join(root, rel)));
const parse = (rel) => ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true,
  rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const DOOR_FILE = "src/app/lib/shareable-name.ts";
const HELPERS = "src/app/lib/app-helpers.ts";

/** Die Anzeige-Fassungen: sie dürfen meinen Spitznamen oder den Platzhalter tragen. */
const DISPLAY = [
  "resolveSenderDisplayName", "resolveKnownSenderName", "resolveMemberName", "resolveKnownMemberName",
  "resolvePeerLabel", "localContactNickname", "ownDisplayName", "resolveContactRequestName",
  "resolveKnownContactRequestName", "resolveGroupSenderName",
];
/** Anzeige-Hüllen außerhalb von `app-helpers.ts` — für Regel 3 (`wireName`). */
const DISPLAY_WRAPPERS = ["memberDisplayName", "memberNameInfo", "pickerLabel"];
/** Die Sende-Fassungen: die einzigen Funktionen, die die Marke ausstellen. */
const MINTS = ["resolveShareableSenderName", "resolveKnownShareableName", "resolvePeerName", "ownKnownDisplayName", "ownShareableName"];
/** Wo `as ShareableName` stehen darf: Datei → Funktionen (`null` = Datei-Ebene). */
const CAST_DOORS = {
  [DOOR_FILE]: new Set(["NO_NAME", "wireName"]),
  [HELPERS]: new Set(["resolveShareableSenderName", "resolveKnownShareableName", "resolvePeerName", "ownKnownDisplayName"]),
};

/** Name der nächsten benannten Deklaration um einen Knoten. */
function ownerOf(node) {
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isInterfaceDeclaration(n)
      || ts.isTypeAliasDeclaration(n) || ts.isVariableDeclaration(n) || ts.isClassDeclaration(n)
      || ts.isPropertyAssignment(n) || ts.isPropertySignature(n)) && n.name && ts.isIdentifier(n.name)) {
      return n.name.text;
    }
  }
  return "(Datei)";
}

// ── Regel 0: der Lauf liest die ganze Datei, auch hinter einem NUL ──────────
{
  const rel = "src/app/lib/spaces-domain.ts";
  ok(files.includes(rel), `${rel} steht nicht in der Datei-Liste`);
  const raw = readFileSync(path.join(root, rel));
  const nul = raw.indexOf(0);
  const behind = raw.indexOf(Buffer.from("export function memberDisplayName"));
  ok(nul === -1, `${rel}: trägt wieder ein rohes NUL-Byte (Byte ${nul}) — als Escape-Folge schreiben (1843w)`);
  ok(behind > 0, `${rel}: Messpunkt \`memberDisplayName\` nicht gefunden — den Messpunkt neu wählen`);
  const src = parse(rel);
  let seen = false;
  const visit = (n) => { if (ts.isFunctionDeclaration(n) && n.name?.text === "memberDisplayName") seen = true; ts.forEachChild(n, visit); };
  visit(src);
  ok(seen, `${rel}: der Parser sieht \`memberDisplayName\` nicht — der Lauf läse die Haus-Domäne nur halb`);
}

// ── Regel 1: die Marke ist eine Marke ───────────────────────────────────────
{
  const probeRel = "src/app/lib/__shareable-name-probe.ts";
  const probe = [
    'import { wireName, NO_NAME, type ShareableName } from "./shareable-name";',
    "const text: string = 'Tante Rita';",
    "export const roh: ShareableName = text;",
    "export const eingelesen: ShareableName = wireName(text);",
    "export const leer: ShareableName = NO_NAME;",
  ].join("\n");
  const abs = (rel) => path.join(root, rel);
  const host = ts.createCompilerHost({ strict: true, noEmit: true });
  const orig = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, lang, ...rest) =>
    path.resolve(fileName) === abs(probeRel) ? ts.createSourceFile(fileName, probe, lang) : orig(fileName, lang, ...rest);
  const origExists = host.fileExists.bind(host);
  host.fileExists = (f) => path.resolve(f) === abs(probeRel) || origExists(f);
  const program = ts.createProgram([abs(probeRel)], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [] }, host);
  const diags = ts.getPreEmitDiagnostics(program).filter((d) => d.file && path.resolve(d.file.fileName) === abs(probeRel));
  const lines = diags.map((d) => d.file.getLineAndCharacterOfPosition(d.start).line + 1);
  ok(diags.length === 1 && lines[0] === 3,
    `Marke: erwartet genau einen Fehler in Zeile 3 (roher Text in ein Sende-Feld), bekommen ${diags.length} in Zeilen [${lines}] — ` +
    diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")).join(" | "));
}

// ── Regel 2: Anzeige-Fassungen stellen keine Marke aus ──────────────────────
{
  const src = parse(HELPERS);
  const fns = new Map();
  src.forEachChild((n) => { if (ts.isFunctionDeclaration(n) && n.name) fns.set(n.name.text, n); });
  for (const name of DISPLAY) {
    const fn = fns.get(name);
    ok(!!fn, `${HELPERS}: Anzeige-Fassung \`${name}\` nicht gefunden — umbenannt? Die Liste in diesem Lauf nachziehen`);
    if (!fn) continue;
    ok(!/ShareableName/.test(fn.type?.getText(src) ?? ""), `${HELPERS}: \`${name}\` liefert die Marke — eine Anzeige-Fassung trägt meinen Spitznamen oder den Platzhalter`);
    ok(!/ShareableName/.test(fn.body?.getText(src) ?? ""), `${HELPERS}: \`${name}\` stellt in ihrem Rumpf eine Marke aus`);
  }
  for (const name of MINTS) {
    const fn = fns.get(name);
    ok(!!fn && /ShareableName/.test(fn.type?.getText(src) ?? ""), `${HELPERS}: Sende-Fassung \`${name}\` fehlt oder liefert keine Marke`);
  }
}

// ── Regel 3: die Marke entsteht nur an den Türen ────────────────────────────
{
  const displayCall = new RegExp(`\\b(${[...DISPLAY, ...DISPLAY_WRAPPERS].join("|")})\\s*\\(`);
  for (const rel of files) {
    const text = read(rel);
    if (!/ShareableName|wireName\s*\(/.test(text)) continue;
    const src = parse(rel);
    const decls = new Map();
    const collect = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        const list = decls.get(n.name.text) ?? [];
        list.push(n.initializer.getText(src));
        decls.set(n.name.text, list);
      }
      ts.forEachChild(n, collect);
    };
    collect(src);
    const visit = (n) => {
      const where = () => `${rel}:${src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1}`;
      if ((ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) && /\bShareableName\b/.test(n.type.getText(src))) {
        const allowed = CAST_DOORS[rel];
        ok(!!allowed && allowed.has(ownerOf(n)),
          `${where()}: Marke von Hand ausgestellt (\`${n.getText(src).slice(0, 80)}\`) — Namen, die hinausgehen, kommen aus der Sende-Kaskade (\`resolveShareableSenderName\`, \`resolvePeerName\`, \`ownShareableName\`) oder beim Einlesen aus \`wireName\``);
      }
      if (rel !== DOOR_FILE && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "wireName") {
        const arg = n.arguments.map((a) => a.getText(src)).join(",");
        const direct = displayCall.test(arg);
        const viaLocal = [...arg.matchAll(/\b[A-Za-z_$][\w$]*\b/g)]
          .some(([id]) => (decls.get(id) ?? []).some((init) => displayCall.test(init)));
        ok(!direct && !viaLocal,
          `${where()}: \`wireName(${arg.slice(0, 60)})\` wäscht einen Anzeige-Wert — \`wireName\` ist die Tür fürs Einlesen, gesendet wird aus der Sende-Kaskade`);
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }
}

// ── Regel 4: jedes Namens-Feld neben seiner Kennung trägt die Marke ─────────
//
// Schlüssel: `Datei|Besitzer.Feld`. Besitzer ist die nächste benannte
// Deklaration — Zeilennummern wandern, Namen nicht.
const STAYS = {
  // 3375bi–bl, „Melden" (0.1.104): a report goes to US — the support intake, as an issue only Aras opens —
  // or stays on this device (a saved report). It never reaches the reported person or anyone else. The name is
  // the one this device shows, so the reporter recognises it; who it is, the server says by the AL-ID it
  // resolves from the Aregoland-ID itself.
  // 6023: „Wen lädst du ein?" (5739/5354g) — the name labels the place on the owner's OWN Nest guest list;
  // the offer to the contact carries only `ownerName` (ownShareableName), never this name.
  "src/app/components/cloud/nest-state.ts|GuestCandidate.name":
    "Name eines Platzes auf der Gästeliste des EIGENEN Nests (5739) — geht nur ans eigene Nest; das Angebot an den Kontakt trägt nur `ownerName`.",
  "src/app/lib/report-send.ts|ReportTarget.name":
    "Meldung an Aregoland (Support-Eingang, 3375bi) — nie zu einem anderen Menschen; der Name ist der, unter dem der Meldende die Person kennt, die AL-ID löst der Server selbst auf.",
  "src/app/lib/report-send.ts|ReportMessage.senderName":
    "Meldung an Aregoland (3375bi) — der Absender einer gemeldeten Nachricht, wie dieses Gerät ihn zeigt; geht an uns, nie an einen anderen Menschen.",
  "src/app/lib/report-send.ts|ReportItem.name":
    "Meldung an Aregoland bzw. gespeicherte Meldung (3375bi/bj) — an uns oder auf diesem Gerät, nie zu einem anderen Menschen.",
  "src/app/lib/report-send.ts|messages.name":
    "„Änderung an uns senden“ (3384, postReportAmend) — die Nachrichten einer gesendeten Meldung, wie sie jetzt stehen; geht an uns auf dasselbe Ticket, nie zu einem anderen Menschen.",
  "src/app/lib/saved-reports.ts|SavedReportMessage.name":
    "Gespeicherte Meldung (3375bj) — versiegelt auf diesem Gerät, reist nirgendwohin; gesendet wird sie über report-send.ts an uns.",
  "src/app/auth/contacts.ts|StoredContact.displayName":
    "Kontaktspeicher (Stufe 3 der Kaskade); reist nur auf die eigenen Geräte. Wer ihn sendet, nimmt `resolveShareableSenderName`.",
  "src/app/lib/identities/identity-contacts.ts|IdentityContact.displayName":
    "Kontaktspeicher einer weiteren eigenen Identität (3301 H4c); bleibt auf diesem Gerät. Gesendet wird der Spitzname der Identität, nie dieser Eintrag.",
  "src/app/auth/crypto.ts|createWebAuthnCredential.userName":
    "der EIGENE Name an die Passkey-Schnittstelle dieses Geräts — nie ein fremder Mensch.",
  "src/app/auth/identity.ts|UserIdentity.displayName":
    "der rohe eigene Name im Identitäts-Blob; gesendet wird `ownShareableName()`.",
  "src/app/auth/share.ts|ContactSharePayload.displayName":
    "der EIGENE Name im eigenen QR bzw. Link, aus dem Identitäts-Blob — nie ein fremder Mensch.",
  "src/app/hooks/use-inbox-listener.ts|shareDisplayName.displayName":
    "Eingabe einer Anzeige-Auflösung.",
  "src/app/hooks/use-inbox-listener.ts|familyContactsList.displayName":
    "Einlese-Form von der Leitung, vor der Prüfung.",
  // 4016m: the share sheet's picker (4317aj) lists this device's contacts to tap on; what goes out is the
  // shared item to the chosen contact, never this name.
  "src/app/lib/send-targets.ts|SendTargetContact.displayName":
    "Auswahl-Liste des Teilen-Dialogs (4317) — die Kontakte dieses Geräts zum Antippen; gesendet wird das Geteilte an den Kontakt, nie dieser Name.",
  // 4016m: the birthdays of my contacts in my own calendar (4169d): the core gets the name this device shows,
  // for this device's day view only.
  "src/app/lib/calendar-birthday-sources.ts|contactSources.name":
    "Geburtstage der Kontakte im eigenen Kalender (4169d) — der Name, den dieses Gerät zeigt, für die eigene Tagesansicht; reist nirgendwohin.",
  "src/app/lib/app-helpers.ts|resolveContactRequestName.displayName":
    "Eingabe der Anzeige-Kaskade.",
  "src/app/lib/app-helpers.ts|resolveKnownContactRequestName.displayName":
    "Eingabe der Anzeige-Kaskade.",
  "src/app/lib/calls.ts|CallLogEntry.contactName":
    "Anrufliste, bleibt auf dem Gerät (`aregoland_call_log`, `stays: unserved`). Reist sie je, gehört das Feld auf die Marke.",
  "src/app/lib/contact-grants.ts|CallGrant.contactDisplayName":
    "Freigabe-Liste des Verwalters; reist nur auf seine eigenen Geräte (Topf `call_grant`).",
  "src/app/lib/contact-grants.ts|adoptReportedGrant.contactDisplayName":
    "Eingang in dieselbe Verwalter-Liste (`CallGrant`).",
  "src/app/lib/contact-link.ts|ensureContactChat.displayName":
    "legt nur den eigenen Chat-Eintrag an.",
  "src/app/lib/contact-outbox.ts|ContactOutboxItem.targetDisplayName":
    "nur die Hinweis-Karte des Absenders; die Warteschlange bleibt hier (`transport`).",
  "src/app/lib/cross-owner-delivery.ts|CrossOwnerOutboxItem.recipientName":
    "nur die Absender-Anzeige; die Warteschlange bleibt hier (`transport`).",
  "src/app/lib/cross-owner-delivery.ts|sendCrossOwnerCopy.recipientName":
    "Eingang in dieselbe Absender-Warteschlange.",
  "src/app/lib/device-roster-share.ts|PeerProfileRow.name":
    "Name eines GERÄTS, kein Mensch.",
  "src/app/lib/guardian-bitten.ts|ContactBitte.displayName":
    "die eigenen Bitten des Kindes, bleiben auf dem Gerät (`aregoland_child_guardian_bitten`, `stays: transport`). Reist es je, gehört das Feld auf die Marke.",
  "src/app/lib/media-retrieval.ts|MediaHolderDevice.name":
    "Name eines GERÄTS, kein Mensch.",
  "src/app/lib/menschen.ts|guardianBitteEntry.displayName":
    "Eingabe der Anzeige-Kaskade (`resolvePeerLabel`) für die eigene Menschen-Zeile einer Kontakt-Bitte (2758).",
  "src/app/lib/menschen.ts|MenschenAsk.displayName":
    "Eingabe der Anzeige-Kaskade (`resolveContactRequestName`), die der Listen-Bau beim Bau fragt (3882x).",
  "src/app/lib/menschen.ts|buildMenschenFrom.displayName":
    "dieselbe Frage, wie sie vom Kern zurückkommt — Eingabe der Anzeige-Kaskade (3882x).",
  "src/app/lib/node-pairing.ts|NodePairInfo.name":
    "Name eines GERÄTS (Haus-Knoten), kein Mensch.",
  "src/app/lib/moment-labels.ts|MomentPerson.name":
    "„Nur bei dir“ (1490bg) — wer auf einem Moment ist, bleibt auf diesem Gerät (`aregoland_moments_labels`, `stays: device`). Reist es je, gehört das Feld auf die Marke.",
  "src/app/lib/moment-hidden.ts|HiddenPerson.name":
    "ausgeblendete Personen der Momente, eine Ansicht dieses Geräts (`aregoland_moments_hidden`, `stays: device`).",
  "src/app/lib/nest-pairing.ts|NestPairInfo.name":
    "Name eines GERÄTS (Speicher-Nest), kein Mensch.",
  "src/app/lib/p2p-manager.ts|peerProfiles.name":
    "Namen für GERÄTE, die der Verwalter vergibt, kein Mensch.",
  "src/app/lib/peer-device-names.ts|PeerDeviceName.name":
    "Name eines GERÄTS, kein Mensch.",
  "src/app/lib/profiles.ts|ProfileMeta.name":
    "Name eines eigenen Profils, kein Mensch.",
  "src/app/lib/spaces-domain.ts|memberNameInfo.displayName":
    "Eingabe der Haus-Anzeige.",
  "src/app/lib/spaces-domain.ts|memberDisplayName.displayName":
    "Eingabe der Haus-Anzeige.",
  "src/app/types.ts|TimetableEntry.teacherName":
    "von Hand getippter Freitext im Stundenplan, keine Auflösung.",
  "src/app/types.ts|TimetableEntry.substituteTeacherName":
    "von Hand getippter Freitext im Stundenplan, keine Auflösung.",
  "src/demo/demo-kreis.ts|Member.displayName":
    "Vorführ-Daten, gehen nirgends hin.",
};

/** Dinge, deren `xId` KEIN Mensch ist — `spaceName` neben `spaceId` ist kein Namens-Feld eines Menschen. */
const OBJECT_NOUNS = new Set(["space", "sourceSpace", "group", "chat", "room", "block", "show", "list", "folder", "file", "device", "channel", "template"]);

function pairedId(prop, siblings) {
  if (prop === "name" || prop === "displayName") return siblings.find((s) => s === "deviceId" || s === "memberId");
  const m = /^([a-z][A-Za-z]*?)(Display)?Name$/.exec(prop);
  if (!m) return undefined;
  return siblings.find((s) => s === `${m[1]}DeviceId` || (!OBJECT_NOUNS.has(m[1]) && s === `${m[1]}Id`));
}

{
  const open = [];
  const seenKeys = new Set();
  let branded = 0;
  for (const rel of files.filter((f) => f.endsWith(".ts"))) {
    const src = parse(rel);
    const visit = (n) => {
      if (ts.isInterfaceDeclaration(n) || ts.isTypeLiteralNode(n)) {
        const props = n.members.filter((m) => ts.isPropertySignature(m) && m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)) && m.type);
        const names = props.map((p) => p.name.text);
        for (const p of props) {
          const prop = p.name.text;
          if (!/^(name|displayName|[a-z][A-Za-z]*Name)$/.test(prop)) continue;
          const id = pairedId(prop, names);
          const type = p.type.getText(src);
          if (!id || !/\bstring\b|ShareableName/.test(type)) continue;
          const owner = ts.isInterfaceDeclaration(n) ? n.name.text : ownerOf(n);
          const key = `${rel}|${owner}.${prop}`;
          if (/\bShareableName\b/.test(type)) { branded++; continue; }
          seenKeys.add(key);
          if (!STAYS[key]) open.push(`${rel}:${src.getLineAndCharacterOfPosition(p.getStart(src)).line + 1} ${owner}.${prop} (neben \`${id}\`): ${type}`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }
  ok(open.length === 0,
    `Namens-Felder neben ihrer Kennung ohne Marke:\n    ${open.join("\n    ")}\n  ` +
    "Geht der Datensatz zu einem anderen Menschen: Feld auf `ShareableName`. Bleibt er hier: Antwort mit Grund in STAYS.");
  const stale = Object.keys(STAYS).filter((k) => !seenKeys.has(k));
  ok(stale.length === 0, `Antworten, die nichts mehr treffen (Feld markiert, umbenannt oder weg): ${stale.join(", ")}`);
  ok(branded > 0, "kein einziges markiertes Feld gefunden — der Lauf misst nichts");
}

console.log(`shareable-name: ${pass} ok, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
