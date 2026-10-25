/**
 * Gemeinsamer Grund-Bestand des UI-Standard-Pruefers (Doku 0.1.8).
 *
 * Die Faelle des Pruefers liegen nach MODUL-BEREICHEN getrennt in eigenen
 * Dateien (`ui-standard-audit.<bereich>.mount.ts`) — so faehrt Playwright sie
 * parallel und zwei Leute, die gleichzeitig an verschiedenen Modulen messen,
 * fassen nie dieselbe Datei an. Was alle Bereiche BRAUCHEN, steht darum hier an
 * EINER Stelle: die Test-Identitaet mit echtem Schluesselpaar, `seedStorage()`,
 * der Einhaeng-Punkt und das Auf-/Abbauen eines Falls. Vier Kopien davon liefen
 * garantiert auseinander.
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so loesen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild: `text-field.mount.ts`.
 */
import type { ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { whenCards } from '@/app/lib/core/app-core';
import i18n from '@/i18n/i18n';
import { applyTheme, loadTheme, saveTheme } from '@/app/lib/theme';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { ensureAccountKey } from '@/app/lib/account-key';
import { generateBoundGroupId } from '@/app/lib/group-founder-binding';
import { AUDIT_HOST_ID, type AuditModus } from './ui-standard-audit';

/**
 * Der Einhaeng-Punkt. Die Kennung kommt aus `ui-standard-audit.ts` — dort ist
 * sie zugleich die Wurzel des Ansichts-Modus, und zwei Schreibweisen desselben
 * Wertes waeren genau die Art Fehler, die man erst beim leeren Bericht merkt.
 */
export const HOST_ID = AUDIT_HOST_ID;

export const NOOP = (): void => undefined;

/**
 * Die Kopf-Rueckrufe, die praktisch jeder Schirm verlangt (Zurueck, Profil,
 * QR-Code, Einstellungen, Hilfe). Einmal hier statt in jedem Fall neu.
 */
export const NAV = {
  onBack: NOOP,
  onOpenProfile: NOOP,
  onOpenQRCode: NOOP,
  onOpenSettings: NOOP,
  onOpenHelp: NOOP,
};

/** Ein Testkontakt mit gueltigem Schluessel-Platzhalter. */
export const PUBLIC_KEY_JWK = {
  kty: 'EC',
  crv: 'P-256',
  x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU',
  y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0',
} as JsonWebKey;

/**
 * Die eigene Identitaet — mit ECHTEM Schluesselpaar.
 *
 * Ein blosser oeffentlicher Schluessel reicht nicht: mehrere Schirme (Haus,
 * Kreis, Haus-Wolke, Gruppen-Profil, Chat) holen sich beim Aufbau den
 * Signatur-Schluessel und brechen ohne privaten Teil mit
 * `software_identity_missing_private_key` ab — sie rendern dann GAR NICHTS.
 * Das sieht man dem Dokument nicht an: „Zurueck" und „Menue" stehen trotzdem
 * da, aber die kommen aus der ausgeblendeten App im `#root`, nicht aus dem
 * gemessenen Fall.
 *
 * Die Geraete-Kennung bleibt bewusst die feste Test-Kennung (statt aus dem
 * Schluessel abgeleitet): Kontakte, Haus-Mitglieder und Gruenderschaft zeigen
 * alle darauf, und ein bei jedem Lauf anderer Wert wuerde diese Bezuege
 * zerreissen.
 */
export const IDENTITY: {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk?: JsonWebKey;
  createdAt: string;
  keyType: string;
} = {
  deviceId: 'AL-TEST-SELBST-0001',
  displayName: 'Ich selbst',
  publicKeyJwk: PUBLIC_KEY_JWK,
  createdAt: '2026-01-01T08:00:00.000Z',
  keyType: 'jwk',
};

/** Einmal je Seite erzeugt und dann wiederverwendet — Schluessel sind teuer. */
let keyPairReady: Promise<void> | null = null;
function ensureRealKeyPair(): Promise<void> {
  keyPairReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    IDENTITY.publicKeyJwk = publicKeyJwk;
    IDENTITY.privateKeyJwk = privateKeyJwk;
  })();
  return keyPairReady;
}

export const CONTACTS = [
  { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', publicKeyJwk: PUBLIC_KEY_JWK, addedAt: '2026-02-01T08:00:00.000Z', alId: 'AL-TEST-ANNA-0002' },
  { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen', publicKeyJwk: PUBLIC_KEY_JWK, addedAt: '2026-02-02T08:00:00.000Z', alId: 'AL-TEST-BENE-0003' },
  { deviceId: 'AL-TEST-CARO-0004', displayName: 'Caro Delfs', publicKeyJwk: PUBLIC_KEY_JWK, addedAt: '2026-02-03T08:00:00.000Z', alId: 'AL-TEST-CARO-0004' },
];

export const SPACE = {
  id: 'space-1',
  name: 'Familie Wilkat',
  description: 'Unser Haus fuer alles Familiaere.',
  template: 'family',
  color: 'blue',
  founderId: 'AL-TEST-SELBST-0001',
  members: [
    { deviceId: 'AL-TEST-SELBST-0001', displayName: 'Ich selbst', role: 'founder', roles: ['founder'], joinedAt: '2026-01-02T08:00:00.000Z' },
    { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', role: 'admin', roles: ['admin'], joinedAt: '2026-01-03T08:00:00.000Z' },
    { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen', role: 'member', roles: [], joinedAt: '2026-01-04T08:00:00.000Z' },
  ],
  posts: [],
  channels: [
    {
      id: 'chan-1', spaceId: 'space-1', name: 'Allgemein', isGlobal: true,
      readRoles: [], writeRoles: [], createdAt: '2026-01-02T08:00:00.000Z',
    },
  ],
  rooms: [
    {
      id: 'room-1', spaceId: 'space-1', name: 'Wohnzimmer', creatorId: 'AL-TEST-SELBST-0001',
      memberIds: ['AL-TEST-SELBST-0001', 'AL-TEST-ANNA-0002'], channels: [],
      createdAt: '2026-01-05T08:00:00.000Z',
    },
  ],
  customRoles: [],
  tags: [],
  createdAt: '2026-01-02T08:00:00.000Z',
  visibility: 'private',
  fsk: 6,
};

/**
 * Heute als `YYYY-MM-DD`. Die Tages-Ansicht zeigt nur, was auf den GERADE
 * gewaehlten Tag faellt — und der ist beim Aufschlagen heute. Mit einem festen
 * Datum im Bestand steht dort gar keine Zeile, an der ein Halte-Menue haengen
 * koennte; genau daran scheiterte der erste Anlauf.
 */
export function heute(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Eine freistehende Aufgabe, faellig heute.
 *
 * `status: 'open'` ist der Punkt, an dem der erste Anlauf haengenblieb. Der
 * Bestand trug frueher ein `done: false` — ein Feld, das es an `Task` GAR NICHT
 * gibt (dort fuehrt `status: 'open' | 'snoozed' | 'done'`). `loadTasks()` gab
 * die Aufgabe darum brav heraus, aber die Tages-Ansicht baut ihre Liste in
 * `dayTaskItems` (DayView.tsx) und fragt dort auf HEUTE `t.status === "open"`
 * ab. Ein fehlendes Feld ist weder `open` noch `snoozed` noch `done` — die
 * Aufgabe fiel durch jeden Zweig und die Ansicht meldete „0 offen · 0 insg",
 * obwohl der Bestand richtig dastand. Genau das war der gesuchte dritte Filter.
 *
 * Auch `notes` und `priority: 'normal'` waren erfunden: die Notiz heisst
 * `description`, und `priority` ist eine ZAHL (Mittelwert, wenn sie fehlt).
 * Erfundene Felder sind hier nicht harmlos — sie sehen im Bestand vollstaendig
 * aus und verdecken, dass das echte Feld fehlt.
 */
export const TASK = {
  id: 'task-1',
  title: 'Brot holen',
  status: 'open',
  createdAt: '2026-03-02T09:00:00.000Z',
  updatedAt: '2026-03-02T09:00:00.000Z',
  dueDate: heute(),
  description: 'Vollkorn, beim Baecker in der Hauptstrasse.',
};

/** Zustand, den die Dialoge beim Rendern aus dem Speicher lesen. */
export function seedStorage(): void {
  localStorage.setItem('aregoland_identity', JSON.stringify(IDENTITY));
  localStorage.setItem('aregoland_contacts', JSON.stringify(CONTACTS));
  localStorage.setItem('aregoland_al_id', 'AL-TEST-SELBST-0001');
  // Ohne EUDI-Anker zeigen mehrere Einstellungs-Seiten statt ihres Inhalts nur
  // ein Tor („Zur FSK-Sektion") — dahinter gaebe es keinen Dialog zu messen.
  localStorage.setItem('aregoland_eudi_hash', 'ui-standard-audit-anker');
  localStorage.setItem('aregoland_device_trusted', 'true');
  localStorage.setItem(
    'aregoland_fsk',
    JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'ui-standard-audit' }),
  );
  localStorage.setItem(
    'aregoland_contact_categories',
    JSON.stringify({ 'AL-TEST-ANNA-0002': ['friends'], 'AL-TEST-BENE-0003': ['work'] }),
  );
  // Ein volles Haus, nicht nur Name und Kennung: der Haus-Schirm liest Mitglieder,
  // Kanaele und Raeume und zeigt ohne die nur Zurueck und Menue.
  localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE]));
  // Eine freistehende Aufgabe, faellig heute — die Zeile, an der das Halte-Menue
  // der Tages-Ansicht haengt. Sie MUSS `status: 'open'` tragen, sonst zeigt die
  // Ansicht „0 offen · 0 insg" (siehe TASK).
  localStorage.setItem('aregoland_tasks', JSON.stringify([TASK]));
  // Eine Gruppe mit Mitgliedern — das Gruppen-Profil liest Meta und Mitglieder
  // aus zwei getrennten Toepfen und zeigt ohne beide nichts.
  localStorage.setItem(
    'aregoland_group_meta',
    JSON.stringify({ 'group-1': { id: 'group-1', name: 'Wandergruppe', createdAt: '2026-02-10T08:00:00.000Z' } }),
  );
  localStorage.setItem(
    'aregoland_group_members',
    JSON.stringify({
      'group-1': [
        { deviceId: 'AL-TEST-SELBST-0001', displayName: 'Ich selbst', role: 'owner' },
        { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann' },
        { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen' },
      ],
    }),
  );
  // Verknuepfte Kinder — ohne die zeigen Familien-Gruppen und der
  // Familien-Reiter gar nichts an.
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: 'AL-TEST-KIND-0009', displayName: 'Mia Wilkat', firstName: 'Mia', lastName: 'Wilkat', alId: 'AL-TEST-KIND-0009', fsk: 6 },
      // ZWEITES Kind mit Absicht: „Kind hinzufuegen" in den Familien-Gruppen
      // ist GESPERRT, solange jedes bekannte Kind schon in der Gruppe sitzt —
      // der Knopf steht dann zwar da, laesst sich aber nicht druecken.
      { childId: 'AL-TEST-KIND-0010', displayName: 'Noah Wilkat', firstName: 'Noah', lastName: 'Wilkat', alId: 'AL-TEST-KIND-0010', fsk: 12 },
    ]),
  );
  // Ohne Vorlage bleibt der Vorlagen-Bereich im Haus leer — dann gibt es auch
  // kein Anwenden-Blatt zu oeffnen.
  localStorage.setItem(
    'aregoland_room_task_templates_space-1',
    JSON.stringify([
      {
        id: 'tpl-1',
        spaceId: 'space-1',
        name: 'Wochen-Putzplan',
        description: 'Jede Woche dasselbe — einmal anlegen, immer wieder anwenden.',
        items: [
          { title: 'Bad putzen', relativeDueDays: 0, defaultRole: 'Kassenwart' },
          { title: 'Muell rausbringen', relativeDueDays: 2 },
        ],
        createdAt: '2026-03-01T09:00:00.000Z',
        updatedAt: '2026-03-01T09:00:00.000Z',
        createdBy: 'AL-TEST-SELBST-0001',
      },
    ]),
  );
  // Ohne Eintrag hat das Tagebuch nichts zum Aufschlagen — die Lese-Ansicht
  // ginge gar nicht auf und die Messung liefe ins Leere.
  localStorage.setItem(
    'aregoland_diary_entries',
    JSON.stringify([
      {
        id: 'diary-1',
        date: '2026-03-14',
        title: 'Ein langer Tag',
        text: 'Heute war viel los. Erst der Einkauf, dann das Treffen mit Anna im Park.',
        mood: 'good',
        photos: [],
        voices: [],
        createdAt: '2026-03-14T19:00:00.000Z',
        updatedAt: '2026-03-14T19:00:00.000Z',
      },
    ]),
  );
}

/** Die Gruppe, die `seedStorage()` anlegt — noch mit einer Kennung ALTER Sorte. */
export const GRUND_GRUPPE = 'group-1';

/**
 * Die Grund-Gruppe auf eine GEBUNDENE Kennung umschreiben (`group-g<Anker>…`)
 * und diese zurueckgeben. Muss jeder Aufbau rufen, der sich auf die
 * Gruppen-Kennung VERLAESST — und zwar nach `seedStorage()`.
 *
 * WARUM ES DAS GIBT (Deckblaetter 1448/1449). Neben jedem Aufbau laeuft die
 * ECHTE App weiter — sie liegt im `#root` nur unsichtbar darunter und teilt
 * sich mit dem Aufbau den `localStorage`. Seit dem Gruppen-Umzug (1414) zieht
 * sie beim Start jede Bestandsgruppe, in der ich die Gruenderin bin, auf eine
 * gebundene Kennung um (`migrateGroupsToBoundIds`) — und `seedStorage()` legt
 * mich in `group-1` als `owner` an. Die gesaete Kennung heisst also nach
 * wenigen hundert Millisekunden anders: `initialOpenGroupId` zeigt ins Leere,
 * die Gruppen-Karte steht zu, und ein Aufbau, der auf sie klickt, laeuft in den
 * Zeitablauf. Genau so wurden `kreis-zuweisen-personen` (7 von 7) und
 * `kreis-anlegen-rueckkehr` (1 von 8) rot und hielten den Deploy an.
 *
 * Eine gebundene Kennung laesst der Umzug in Ruhe (`isBoundGroupId` → weiter),
 * und sie ist zugleich die Form, die eine heute angelegte Gruppe ohnehin
 * traegt: der Aufbau wird dadurch nicht kuenstlicher, sondern aktueller. Der
 * Anker ist der ECHTE Fingerabdruck des Konto-Schluessels dieses Laufs — eine
 * ausgedachte Kennung wuerde vom Umzug zwar auch in Ruhe gelassen, aber jede
 * Gruender-Pruefung (`isMyBoundGroup`) fiele still durch, und ein Aufbau, in
 * dem ich heimlich NICHT die Gruenderin bin, misst irgendwann etwas anderes,
 * als er zu messen glaubt.
 *
 * Umgeschrieben werden die Toepfe, in denen die alte Kennung ueberhaupt stehen
 * kann: `seedStorage()` fuellt Meta und Mitglieder, der Bereichs-Schalter kommt
 * je nach Aufbau dazu. Die Gruppen-KARTE kommt dagegen aus den Chats — die saet
 * jeder Aufbau selbst und traegt den Rueckgabewert dort ein.
 */
export async function bindeGrundGruppe(): Promise<string> {
  // Erst der Konto-Schluessel, dann die Kennung: der Anker IST sein
  // Fingerabdruck. Die echte App legt denselben Schluessel beim Start an — wer
  // zuerst da ist, gewinnt (`ensureAccountKey` prueft nach dem Erzeugen noch
  // einmal nach), danach lesen beide Seiten denselben Wert.
  await ensureAccountKey();
  const neu = await generateBoundGroupId();
  // KEIN stiller Rueckfall auf die alte Kennung: die zoege der Umzug sofort um,
  // der Aufbau waere wieder der rote aus 1448 — und die Ursache stuende
  // nirgends. Lieber hier laut abbrechen.
  if (!neu) throw new Error('kein Konto-Schluessel — ohne ihn gibt es keine gebundene Gruppen-Kennung');
  let mitgliederUmgeschrieben = false;
  for (const topf of ['aregoland_group_meta', 'aregoland_group_members', 'aregoland_group_area_config']) {
    let alle: Record<string, unknown>;
    try { alle = JSON.parse(localStorage.getItem(topf) ?? '{}') as Record<string, unknown>; }
    catch { continue; }
    if (!alle || typeof alle !== 'object' || !(GRUND_GRUPPE in alle)) continue;
    if (topf === 'aregoland_group_members') mitgliederUmgeschrieben = true;
    const eintrag = alle[GRUND_GRUPPE];
    delete alle[GRUND_GRUPPE];
    // Die Kennung steht bei Meta und Bereichs-Schalter auch IM Eintrag; bliebe
    // sie dort stehen, zeigte der Eintrag auf eine Gruppe, die es nicht gibt.
    if (eintrag && typeof eintrag === 'object' && !Array.isArray(eintrag)) {
      const feld = eintrag as Record<string, unknown>;
      if (feld.id === GRUND_GRUPPE) feld.id = neu;
      if (feld.groupId === GRUND_GRUPPE) feld.groupId = neu;
    }
    alle[neu] = eintrag;
    localStorage.setItem(topf, JSON.stringify(alle));
  }
  // Der Riegel gegen das stille Auseinanderlaufen: `GRUND_GRUPPE` steht hier,
  // die Kennung selbst schreibt `seedStorage()` weiter oben als Text hin. Driften
  // die beiden auseinander, findet die Schleife nichts — und zwar OHNE dass
  // etwas auffiele: die Aufbauten saeen ihre Mitglieder ohnehin selbst, liefen
  // also weiter gruen, waehrend die Grund-Gruppe unter der alten Kennung liegen
  // bliebe und vom Umzug wieder eingesammelt wuerde. Genau die Bauart, gegen die
  // dieser Helfer ueberhaupt gebaut ist. Gefragt wird nach den MITGLIEDERN, weil
  // der Umzug seine Kandidaten dort sucht (`ownUnboundGroupIds`): steht die
  // Kennung da nicht mehr, hat der Helfer nichts mehr zu schuetzen.
  if (!mitgliederUmgeschrieben) {
    throw new Error(`bindeGrundGruppe: '${GRUND_GRUPPE}' steht nicht in aregoland_group_members — `
      + 'seedStorage() und GRUND_GRUPPE sind auseinandergelaufen');
  }
  return neu;
}

/**
 * Ein Schritt auf dem Weg zum Dialog: ein Auswahl-Pfad zum Druecken, ein Feld,
 * das erst gefuellt werden muss, oder etwas, das lange GEHALTEN werden muss.
 */
export type AuditStep = string | { fill: string; text: string } | { hold: string };

/** Ein gemessener Fall. */
export interface AuditCase {
  /** Modul-Deckblatt, aus dem der Fall stammt. */
  deck: string;
  /**
   * Was an diesem Fall gemessen wird — Standard ist `portal`.
   *
   * `portal`  — Dialog, Blatt oder Menue. Der Fall wird aufgebaut, ueber `open`
   *             aufgeklappt, und gemessen wird die Portal-Ebene.
   * `ansicht` — der Schirm bzw. die Liste selbst. Gemessen wird der
   *             Einhaeng-Punkt; ein `open` braucht so ein Fall meist gar nicht.
   *             Es bleibt trotzdem erlaubt: manche Ansicht liegt hinter einem
   *             Reiter oder einer aufklappbaren Karte, und der Weg dorthin ist
   *             derselbe Handgriff wie der Weg zu einem Dialog.
   *
   * Ein Bereich haelt beide Sorten in DERSELBEN Datei — die Trennung laeuft
   * ueber das Modul, nicht ueber die Messart.
   */
  modus?: AuditModus;
  /**
   * Baut den echten Schirm auf. Die Eigenschaften gehen bewusst als `as never`
   * hinein — ein Mess-Fall stellt den Schirm hin, er baut seine Typen nicht
   * nach. Darum steht hier `ReactElement<any, any>`: bei manchen Komponenten
   * faellt `createElement` dadurch auf `FunctionComponentElement<never>`, was
   * das engere `ReactElement` ablehnt. Ein Element MUSS es trotzdem sein —
   * gaebe ein Fall Text oder nichts zurueck, faellt er weiter durch.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  render: () => ReactElement<any, any>;
  /**
   * Weg zum Dialog: Schritte, die der Reihe nach abgearbeitet werden.
   *
   * Meist ein Auswahl-Pfad zum DRUECKEN. Ein Schritt darf stattdessen ein Feld
   * FUELLEN (`{ fill, text }`) — noetig, wo der Knopf davor gesperrt bleibt, bis
   * etwas eingetippt ist: „Kanal anlegen" prueft `channelName.trim()` und tut
   * ohne Namen gar nichts, der Dialog dahinter waere sonst unerreichbar.
   *
   * Oder etwas lange HALTEN (`{ hold }`) — der Ausloeser des Halte-Menues
   * (0.1.33). Ein Klick oeffnet es NICHT: es horcht auf einen Finger, der
   * liegen bleibt.
   */
  open?: AuditStep[];
  /**
   * Nachschlag auf den Grund-Bestand, nur fuer diesen Fall. Fuer Schirme, die
   * genau das Gegenteil des Normalfalls brauchen — der Geraete-Bestaetigungs-
   * Balken zum Beispiel zeigt sich NUR auf einem noch unbestaetigten Geraet und
   * verschwindet stumm, solange `aregoland_device_trusted` auf `true` steht.
   */
  /**
   * Darf `async` sein. Ein Aufbau, der seine Gruppen-Kennung ueber
   * `bindeGrundGruppe()` binden muss, kann das sonst nicht — und griffe
   * ersatzweise zur alten Kennung, die der Umzug wieder einsammelt (1472).
   */
  seed?: () => void | Promise<void>;
}

/** Alle Faelle eines Bereichs. Schluessel ist die Kennung im Bericht. */
export type AuditCases = Record<string, AuditCase>;

/** Was eine Bereichs-Datei nach aussen gibt; die Spec ruft genau das auf. */
export interface CaseApi {
  mountCase: (caseId: string, dark: boolean) => Promise<void>;
  caseTrigger: (caseId: string) => AuditStep[];
  /** Portal-Ebene oder Ansicht? Entscheidet, was die Spec messen laesst. */
  caseModus: (caseId: string) => AuditModus;
  caseIds: () => string[];
  unmountCase: () => Promise<void>;
}

let root: Root | null = null;

/**
 * Einen Fall aufbauen und anzeigen.
 *
 * Die echte App wird ausgeblendet statt entfernt — sonst liegt sie unter dem
 * Dialog und faengt Klicks ab (Vorbild `restore-choice-dialog.mount.ts`).
 */
async function mountCase(cases: AuditCases, caseId: string, dark: boolean): Promise<void> {
  const entry = cases[caseId];
  if (!entry) throw new Error(`Unbekannter Fall: ${caseId}`);

  await ensureRealKeyPair();
  seedStorage();
  // Abgewartet, damit ein Aufbau seine Kennung binden kann, bevor gemessen wird.
  await entry.seed?.();
  await i18n.changeLanguage('de');
  // Erst SPEICHERN, dann anwenden. Die App laeuft im ausgeblendeten `#root`
  // weiter und wendet ihr gespeichertes Theme beim Hochfahren selbst an —
  // wuerde hier nur angewendet, ueberschriebe sie den ersten Fall wieder mit
  // ihrem Standard (dunkel) und der „Hell"-Durchgang maesse in Wahrheit Dunkel.
  const cfg = { ...loadTheme(), mode: (dark ? 'dark' : 'light') as const };
  saveTheme(cfg);
  applyTheme(cfg);

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  await unmountCase();
  const host = document.createElement('div');
  host.id = HOST_ID;
  // Dieselbe Hoehen-Bindung, die die echte App ihrem `#root` gibt
  // (`src/styles/app-lock.css`): `height: 100%` als Bezug fuer die `h-full`-Kette
  // der Schirme, `overflow: hidden` dagegen, dass etwas darunter herausquillt.
  //
  // Ohne sie hat der nackte Einhaeng-Punkt gar keine Hoehe, die `h-full`-Kette
  // loest ins Leere auf und ein ganzer Schirm waechst auf seine INHALTS-Hoehe:
  // die Tages-Ansicht mass 1228 px in einem 844 px hohen Fenster. Ihre eigene
  // Roll-Flaeche (`flex-1 overflow-y-auto`) wuchs mit statt zu rollen — das
  // untere Drittel des Schirms war damit weder sichtbar noch erreichbar, und
  // jeder Druckpunkt dort unten lag AUSSERHALB des Fensters. Ein Menue, das sich
  // an so einen Punkt haengt, ragt selbstverstaendlich heraus; der Ueberlauf-
  // Befund waere frei erfunden.
  host.style.height = '100%';
  host.style.overflow = 'hidden';
  document.body.appendChild(host);
  // 3642x: card 11 (the Kreis) runs in the core's cards module — mount it
  // once that module stands, as the screen's chunk loader does in the app.
  await whenCards();
  root = createRoot(host);
  root.render(entry.render());
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/** Aufraeumen zwischen zwei Faellen — sonst stapeln sich die Portal-Ebenen. */
async function unmountCase(): Promise<void> {
  if (root) {
    root.unmount();
    root = null;
  }
  document.getElementById(HOST_ID)?.remove();

  // Den Nachlass des Dialog-Primitivs wegräumen. Solange ein Dialog offen ist,
  // legt es `pointer-events: none` auf den Dokument-Rumpf (damit nichts
  // dahinter anklickbar ist) und versteckt die Geschwister vor der
  // Sprachausgabe. Beides raeumt es beim SCHLIESSEN wieder weg — wird der Baum
  // aber mitten im offenen Zustand abgebaut, laeuft dieses Aufraeumen nie.
  //
  // Folge, und die war teuer zu finden: der Rumpf bleibt fuer immer
  // klick-taub. Jeder spaetere Fall scheiterte dann still am ersten echten
  // Klick und fiel auf das blosse Klick-Ereignis zurueck — das oeffnet ein
  // Menue nicht, weil das auf `pointerdown` horcht. Einzeln lief jeder Fall,
  // im Durchgang gingen genau die Menue-Faelle nicht auf.
  document.body.style.pointerEvents = '';
  document.body.removeAttribute('data-scroll-locked');
  for (const el of Array.from(document.querySelectorAll('[aria-hidden="true"]'))) {
    if (el.parentElement === document.body) el.removeAttribute('aria-hidden');
  }
  // Verwaiste Portal-Ebenen (Menue/Dialog), die ohne ihren Baum stehen blieben.
  for (const el of Array.from(document.body.children)) {
    if (el.matches('[data-app-overlay]') || el.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) {
      if (el.id !== 'root' && el.id !== 'boot-splash' && el.tagName !== 'SCRIPT') el.remove();
    }
  }

  await new Promise((resolve) => setTimeout(resolve, 60));
}

/**
 * Die vier Aufrufe, die jede Bereichs-Datei nach aussen gibt — gebunden an ihre
 * eigenen Faelle. Eine Zeile am Ende jeder `*.mount.ts`:
 *
 *   export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
 */
export function makeCaseApi(cases: AuditCases): CaseApi {
  return {
    mountCase: (caseId, dark) => mountCase(cases, caseId, dark),
    /**
     * Weg zum Dialog: die Ausloeser, die der Reihe nach gedrueckt werden muessen.
     *
     * Meist einer (der Knopf, der den Dialog aufmacht), manchmal zwei — steckt
     * der Knopf in einer zugeklappten Karte, muss erst die Karte auf. Gedrueckt
     * wird von der Spec aus mit ECHTEN Klicks: `element.click()` reicht nicht,
     * das Menue-Primitiv horcht auf `pointerdown`.
     */
    caseTrigger: (caseId) => cases[caseId]?.open ?? [],
    caseModus: (caseId) => cases[caseId]?.modus ?? 'portal',
    caseIds: () => Object.keys(cases),
    unmountCase,
  };
}
