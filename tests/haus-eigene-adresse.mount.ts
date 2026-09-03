/**
 * Test-Helfer zu `haus-eigene-adresse.spec.ts` (Deckblatt 1545aq, Card 6.111).
 *
 * **Was hier gemessen wird, ist nicht die Unterschrift, sondern der WEG.** Der
 * Server konnte eine mitgebrachte Haus-Adresse seit 1545j vollständig —
 * eintragen, nachweisen, abnehmen —, und `domain-claim` stand im ganzen Baum in
 * genau zwei Dateien: `server.js` und dem Server-Prüflauf. Kein Mensch kam hin
 * (**P5**). Die Server-Hälfte war dabei durchgehend grün, und ihre Grünfärbung
 * sagt über den Weg dorthin nichts. Genau diese Form ist in diesem Deckblatt
 * ZWEIMAL aufgetreten (1545q, 1545aq) — ein Lauf, der nur die Bibliothek ruft,
 * fängt sie nicht: er wäre auch grün, wenn die Sektion den Aufruf nie zeigte.
 *
 * Darum wird die ECHTE Sektion gemountet und wie ein Mensch bedient: tippen,
 * drücken, und dann nachsehen, was hinausgegangen ist.
 *
 * `fetch` ist vorgetäuscht — geprüft wird, was die App abschickt und was sie
 * anzeigt. Ob der Server richtig prüft, hängt an
 * `signaling-server/antrag-kennung.smoke.mjs` (Punkt 14).
 *
 * Vorbild: `public-space-report.mount.ts` (echte Komponente, vorgetäuschter
 * Server) und `action-row-disabled-reason.mount.ts` (am gerenderten Baustein
 * gemessen, nicht am Quelltext).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import WebsiteSection from '@/app/components/spaces/WebsiteSection';
import type { HausAdresse } from '@/app/lib/space-site-publish';

export const HOST_ID = 'haus-eigene-adresse-host';

const HAUS = 'space-msqh7bih';
const AL_H = 'AL-H-1001D';
/** Die Adresse, die im Feld getippt wird. Reist bis in den Rumpf durch. */
export const GETIPPT = 'meinverein.de';

interface Abgeschickt { url: string; body: Record<string, unknown> }

let gesendet: Abgeschickt[] = [];
let root: Root | null = null;
let echterFetch: typeof window.fetch | null = null;
let pruefSchluessel: CryptoKey | null = null;

function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    el.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg,#fff);z-index:99999';
    document.body.appendChild(el);
  }
  return el;
}

/** Ein echtes Gerät mit echtem Schlüssel — die Bibliothek lädt es selbst. */
async function kontoAnlegen(): Promise<void> {
  const paar = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  ) as CryptoKeyPair;
  pruefSchluessel = paar.publicKey;
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'AL-TEST-1545AQ',
    keyType: 'jwk',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
    createdAt: new Date().toISOString(),
  }));
}

/**
 * Der vorgetäuschte Server. Er antwortet auf die vier Adress-Wege mit der
 * Liste, die der Fall gerade braucht — sonst mit einem leeren Ja.
 */
function fetchVortaeuschen(liste: () => unknown[]): void {
  if (!echterFetch) echterFetch = window.fetch;
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe
      : eingabe instanceof URL ? eingabe.toString() : eingabe.url;
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* Rohform reicht nicht */ }
    gesendet.push({ url, body });
    return new Response(JSON.stringify({ ok: true, domains: liste() }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;
}

function base64ZuBytes(b64: string): Uint8Array {
  const roh = atob(b64);
  const bytes = new Uint8Array(roh.length);
  for (let i = 0; i < roh.length; i++) bytes[i] = roh.charCodeAt(i);
  return bytes;
}

async function traegtUeber(signatur: unknown, kanonisch: string): Promise<boolean> {
  if (!pruefSchluessel || typeof signatur !== 'string' || !signatur) return false;
  try {
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, pruefSchluessel,
      base64ZuBytes(signatur), new TextEncoder().encode(kanonisch),
    );
  } catch { return false; }
}

/** Eine eingetragene Adresse, wie der Server sie ausliefert. */
function zeile(domain: string, nachgewiesen: boolean) {
  return {
    domain,
    record_name: `_aregoland-verify.${domain}`,
    record_value: `aregoland-verify=beleg-${domain.replace(/\W/g, '')}`,
    verified_at: nachgewiesen ? '2026-09-03T08:00:00.000Z' : null,
  };
}

/** Die feste AL-H-ID-Adresse — sie steht IMMER daneben (Aras, 1545h). */
const ADRESSE_AL_H: HausAdresse = { slug: AL_H, art: 'al_h_id', laeuftBis: '2027-08-27T00:00:00.000Z' };

/**
 * Auf einen ZUSTAND warten, nicht auf die Uhr.
 *
 * Ein fester Schlaf ist eine Vorbedingung, die der Lauf sich selbst legt: auf
 * einer kalten oder ausgelasteten Maschine reicht er nicht, und der Lauf wird
 * rot, ohne dass etwas kaputt ist. Umgekehrt wartet er auf einer schnellen
 * immer die volle Zeit. Beides ist vermeidbar — die Bedingung ist bekannt.
 */
async function bisWahr(pruef: () => boolean, maxMs: number): Promise<boolean> {
  const ende = Date.now() + maxMs;
  for (;;) {
    if (pruef()) return true;
    if (Date.now() >= ende) return false;
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function abraeumen(): Promise<void> {
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  document.querySelectorAll('[role="dialog"]').forEach((el) => el.remove());
  gesendet = [];
}

async function zeichnen(adressen: HausAdresse[], eigene: unknown[], ruht = false): Promise<void> {
  await abraeumen();
  fetchVortaeuschen(() => eigene);
  root = createRoot(host());
  root.render(React.createElement(WebsiteSection, {
    spaceId: HAUS,
    slug: '',
    adressen,
    bausteine: {},
    onGeaendert: () => { /* der Aufrufer holt neu — hier ohne Wirkung */ },
    laeuftBis: '2027-08-27T00:00:00.000Z',
    ruht,
  }));
  // Gewartet wird, bis die Sektion WIRKLICH steht: das Eingabefeld ist da, die
  // Auskunft ist geholt, und jede erwartete Adresse hat ihre Zeile. Ein fester
  // Schlaf reicht auf einer kalten Maschine nicht — und der erste Lauf nach dem
  // Start des Dev-Servers ist der Regelfall, nicht die Ausnahme
  // (`playwright.config.ts`, `reuseExistingServer`).
  const erwartet = (eigene as { domain: string }[]).map((e) => e.domain);
  const steht = await bisWahr(() => {
    const w = document.getElementById(HOST_ID);
    if (!w?.querySelector('input[inputmode="url"]')) return false;
    if (!gesendet.some((g) => g.url.endsWith('/domains'))) return false;
    const texte = Array.from(w.querySelectorAll('p')).map((el) => el.textContent?.trim());
    return erwartet.every((d) => texte.includes(d));
  }, 20000);
  // Kommt sie nicht zustande, soll der Lauf das SAGEN statt still weiterzulaufen
  // und die Schuld beim gemessenen Code abzuladen.
  if (!steht) throw new Error('Die Sektion ist nicht fertig geworden (20 s).');
}

/**
 * In das Feld tippen, in das ein Mensch seine Adresse tippt.
 *
 * **Gesucht wird über `inputmode="url"`, nicht über eine Beschriftung.** Ein
 * Lauf, der an „Deine Adresse" oder am Platzhalter hängt, wird beim nächsten
 * Umformulieren rot, ohne dass etwas kaputt ist — und ein Eintrag, der bei
 * harmlosen Umbauten rot wird, wird irgendwann weggeklickt statt gelesen
 * (1575c). `inputmode` ist dagegen kein Name, sondern Verhalten: es bestimmt,
 * welche Tastatur auf dem Handy aufgeht.
 */
function tippen(wert: string): boolean {
  const feld = document.querySelector<HTMLInputElement>(`#${HOST_ID} input[inputmode="url"]`);
  if (!feld) return false;
  // React hört auf das native Setzen, nicht auf `.value = …` allein.
  const setzer = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setzer?.call(feld, wert);
  feld.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/**
 * Knöpfe der Reihe nach drücken, bis der gesuchte Weg herausgeht.
 *
 * **Auch das hängt an keiner Beschriftung** — gemessen wird die Wirkung, nicht
 * die Aufschrift. Gedrückt wird in DOM-Reihenfolge; dabei kann unterwegs ein
 * anderer Aufruf abgehen (er ist vorgetäuscht und folgenlos), gezählt wird nur
 * der gesuchte. `.click()` wird direkt am Element ausgelöst und geht darum auch
 * durch eine offene Dialog-Hülle hindurch.
 */
async function drueckenBis(
  pfad: string,
  /**
   * Führt der Weg über eine Rückfrage? Beim Abnehmen ja — es ist die einzige
   * Handlung hier, die etwas wegnimmt. Bei den anderen beiden nicht; eine dort
   * aufgehende Rückfrage (der Abnehmen-Knopf steht in derselben Zeile) wird
   * weggeschickt statt bedient, sonst räumte der Lauf sich die Zeile weg,
   * die er gerade misst.
   */
  ueberRueckfrage = false,
): Promise<{ gesendet: Abgeschickt | null; rueckfrageKam: boolean }> {
  const treffer = () => gesendet.find((g) => g.url.includes(`/${pfad}`)) ?? null;
  // BEIDE Rollen: eine Rückfrage, die etwas wegnimmt, meldet sich der
  // Sprachausgabe als `alertdialog` (0.1.8). Wer nur nach `dialog` sucht,
  // findet ausgerechnet die zerstörenden nicht — und merkt es nicht, weil der
  // Lauf dann einfach weiterklickt.
  const rueckfrage = () =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"]'))
      // `data-state="closed"` heißt: sie läuft gerade aus. Sie steht dann noch
      // im Dokument (die Hülle blendet aus), ihr Bestätigen-Knopf ist aber
      // schon folgenlos — er merkt sich beim Zeichnen, WORAUF er sich bezieht,
      // und das ist beim Schließen weggefallen. Ein Lauf, der sie mitzählt,
      // drückt ins Leere und hält das für „der Weg fehlt".
      .find((d) => d.getAttribute('data-state') !== 'closed') ?? null;
  const frei = (wo: ParentNode | null) =>
    Array.from(wo?.querySelectorAll<HTMLButtonElement>('button') ?? []).filter((k) => !k.disabled);
  // Nach einem Druck wird auf eine WIRKUNG gewartet, nicht auf eine feste
  // Zeitspanne — und auf die JEWEILS erwartete. Ein pauschales „warte, bis
  // etwas ist" wäre hier falsch: nach dem Druck IM Dialog ist er im selben
  // Augenblick noch offen, die Bedingung träfe sofort zu, und der nächste
  // Durchgang drückte auf eine Rückfrage, die gerade zugeht — genau der
  // folgenlose Druck, der diesen Lauf schon einmal falsch rot gemacht hat.
  //
  // Tut ein Knopf gar nichts (die meisten hier), fällt der Lauf nach dem Deckel
  // durch und macht mit dem nächsten weiter.
  /** Nach einem Druck im Wirt: kam der Aufruf, oder ging eine Rückfrage auf? */
  const warteAufWirkung = () => bisWahr(() => !!treffer() || !!rueckfrage(), 1200);
  /** Nach einem Druck IN der Rückfrage: kam der Aufruf, oder ist sie zu? */
  const warteAufSchluss = () => bisWahr(() => !!treffer() || !rueckfrage(), 1200);

  const gedrueckt = new WeakSet<HTMLButtonElement>();
  // NICHT „irgendwann ging eine Rückfrage auf" — das wäre auch beim Nachweisen
  // wahr (der Abnehmen-Knopf steht in derselben Zeile und wird unterwegs
  // gedrückt). Gemessen wird, ob der Aufruf AUS einer Rückfrage heraus kam.
  let rueckfrageKam = false;
  // Wie viele Knöpfe der Rückfrage schon vergeblich versucht wurden. Geht sie
  // ohne Wirkung zu (der Abbrechen-Knopf), wird ihr Öffner erneut gedrückt und
  // der NÄCHSTE genommen. So hängt der Lauf weder an der Reihenfolge der Knöpfe
  // noch an ihrer Aufschrift.
  let versuche = 0;
  let oeffner: HTMLButtonElement | null = null;

  for (let schritt = 0; schritt < 60 && !treffer(); schritt++) {
    const offen = rueckfrage();
    if (offen) {
      if (!ueberRueckfrage) {
        offen.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        oeffner = null; versuche = 0;
        await warteAufSchluss();
        continue;
      }
      const k = frei(offen)[versuche];
      if (!k) {  // alle durch — weiter mit dem nächsten Knopf des Wirts
        offen.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        oeffner = null; versuche = 0;
        await warteAufSchluss();
        continue;
      }
      versuche++;
      k.click();
      await warteAufSchluss();
      if (treffer()) rueckfrageKam = true;
      continue;
    }
    if (oeffner?.isConnected && !oeffner.disabled && versuche > 0) {
      oeffner.click();   // die Rückfrage ging ohne Wirkung zu — noch einmal
      await warteAufWirkung();
      continue;
    }
    const k = frei(document.getElementById(HOST_ID)).find((b) => !gedrueckt.has(b));
    if (!k) break;
    gedrueckt.add(k);
    oeffner = k; versuche = 0;
    k.click();
    await warteAufWirkung();
  }
  return { gesendet: treffer(), rueckfrageKam };
}

export interface WegBefund {
  /** Gibt es überhaupt ein Feld, in das getippt werden kann? */
  feldDa: boolean;
  /** Ist der gesuchte Aufruf wirklich abgegangen? DAS ist der Kern. */
  aufgerufen: boolean;
  /** Und an DEM Haus — steht die Kennung im Pfad, nicht nur im Rumpf? */
  adresseTraegtHaus: boolean;
  /** Die Adresse reist im Rumpf mit; von dort liest der Server sie. */
  domainImRumpf: boolean;
  hatUnterschrift: boolean;
  zeitstempelIstZahl: boolean;
  zeitstempelFrisch: boolean;
  publicKeyMitgeschickt: boolean;
  traegtUeberKanonisch: boolean;
  /**
   * Kam der Aufruf AUS einer Rückfrage heraus? Nur beim Abnehmen erwartet —
   * es ist die einzige Handlung hier, die etwas wegnimmt.
   */
  rueckfrageKam: boolean;
  /** Gegenprobe: über einem anderen String darf sie NICHT tragen. */
  traegtUeberFremdem: boolean;
  /** Die Unterschrift deckt die ADRESSE mit — sonst wird sie unterschoben. */
  traegtUeberAndererAdresse: boolean;
  /** Und die HANDLUNG — sonst wird aus einem Eintragen ein Entfernen. */
  traegtUeberAndererHandlung: boolean;
}

async function pruefeWeg(
  g: Abgeschickt | null, rueckfrageKam: boolean,
  feldDa: boolean, handlung: string, pfad: string, domain: string,
): Promise<WegBefund> {
  const b = g?.body ?? {};
  const ts = b.timestamp;
  const zahl = Number(ts);
  const kanonisch = `space-domain|${handlung}|${HAUS}|${domain}|${b.sender_id}|${ts}`;
  const andereHandlung = handlung === 'drop' ? 'claim' : 'drop';
  return {
    feldDa,
    aufgerufen: !!g,
    adresseTraegtHaus: (g?.url ?? '').includes(`/spaces/${HAUS}/${pfad}`),
    domainImRumpf: b.domain === domain,
    hatUnterschrift: typeof b.signature === 'string' && b.signature.length > 0,
    zeitstempelIstZahl: typeof ts === 'number' && Number.isFinite(ts),
    zeitstempelFrisch: Number.isFinite(zahl) && Math.abs(Date.now() - zahl) < 5 * 60 * 1000,
    publicKeyMitgeschickt: !!b.public_key_jwk,
    rueckfrageKam,
    traegtUeberKanonisch: await traegtUeber(b.signature, kanonisch),
    traegtUeberFremdem: await traegtUeber(b.signature, `${kanonisch}|extra`),
    traegtUeberAndererAdresse: await traegtUeber(
      b.signature, `space-domain|${handlung}|${HAUS}|fremd.example|${b.sender_id}|${ts}`),
    traegtUeberAndererHandlung: await traegtUeber(
      b.signature, `space-domain|${andereHandlung}|${HAUS}|${domain}|${b.sender_id}|${ts}`),
  };
}

/** Eine eigene Adresse EINTRAGEN — der Weg, den es bis 1545aq nicht gab. */
export async function eintragen(): Promise<WegBefund> {
  await kontoAnlegen();
  await zeichnen([ADRESSE_AL_H], []);
  const feldDa = tippen(GETIPPT);
  const r = feldDa ? await drueckenBis('domain-claim') : { gesendet: null, rueckfrageKam: false };
  return pruefeWeg(r.gesendet, r.rueckfrageKam, feldDa, 'claim', 'domain-claim', GETIPPT);
}

/** NACHWEISEN — die eingetragene Adresse gehört wirklich diesem Haus. */
export async function nachweisen(): Promise<WegBefund> {
  await kontoAnlegen();
  await zeichnen([ADRESSE_AL_H], [zeile(GETIPPT, false)]);
  const r = await drueckenBis('domain-verify');
  return pruefeWeg(r.gesendet, r.rueckfrageKam, true, 'verify', 'domain-verify', GETIPPT);
}

/** ABNEHMEN — aufhören muss so einfach sein wie anfangen (**R6**). */
export async function abnehmen(): Promise<WegBefund> {
  await kontoAnlegen();
  await zeichnen([ADRESSE_AL_H], [zeile(GETIPPT, true)]);
  const r = await drueckenBis('domain-drop', true);
  return pruefeWeg(r.gesendet, r.rueckfrageKam, true, 'drop', 'domain-drop', GETIPPT);
}

export interface ZustandBefund {
  /** Der Eintrag zum Abschreiben steht bei der noch nicht nachgewiesenen da. */
  belegBeiNeu: boolean;
  /** Und NICHT mehr bei einer, die längst im Netz steht. */
  belegBeiSteht: boolean;
  /** Der Satz an der wartenden Adresse, solange sie NICHT ausgeliefert ist. */
  wartendVorher: string;
  /** Derselbe Satz, nachdem dieselbe Adresse ausgeliefert wurde. */
  wartendNachher: string;
  /** Der Satz an der Adresse, die schon im Netz steht. */
  stehendSatz: string;
  /** Derselbe wartende Eintrag, wenn der ganze Auftritt ruht. */
  wartendBeiRuhe: string;
  /** Und der stehende im selben Fall — er hängt an der Ruhe NICHT. */
  stehendBeiRuhe: string;
  /** Steht die feste AL-H-ID-Adresse weiter daneben? (Aras, 1545h) */
  alHDaneben: boolean;
}

/** Der Satz, der an einer Adresse steht — direkt hinter ihrem Namen. */
function satzZu(domain: string): string {
  const name = Array.from(document.querySelectorAll('p'))
    .find((el) => el.textContent?.trim() === domain);
  return name?.nextElementSibling?.textContent?.trim() ?? '';
}

function belegSichtbar(domain: string): boolean {
  return (document.getElementById(HOST_ID)?.textContent ?? '')
    .includes(`aregoland-verify=beleg-${domain.replace(/\W/g, '')}`);
}

/**
 * **Nachgewiesen ist NICHT im Netz** — der Zwischenzustand aus 1545aq.
 *
 * Er ist gewollt und dauert bis zu einer Viertelstunde: der Abgleich auf dem
 * Wirt holt erst das Zertifikat. Ohne ihn hält der Gründer eine funktionierende
 * Sache für kaputt und trägt sie ein zweites Mal ein.
 *
 * Gemessen wird eine BEZIEHUNG, nicht ein Wortlaut: DIESELBE Adresse wird
 * zweimal gezeichnet — einmal ohne, einmal mit Zeile in der Adress-Liste des
 * Hauses. Ihr Satz muss sich dabei ändern UND danach der einer Adresse
 * gleichen, die wirklich steht. Eine Prüfung auf einen Satzanfang wäre beim
 * ersten Umformulieren rot; eine Prüfung auf blosse Ungleichheit bliebe grün,
 * wenn jemand die beiden Zustände vertauscht.
 */
export async function zustaende(): Promise<ZustandBefund> {
  await kontoAnlegen();
  const steht: HausAdresse = { slug: 'steht.example', art: 'domain', laeuftBis: '2027-08-27T00:00:00.000Z' };
  const eigene = [zeile('neu.example', false), zeile('wartet.example', true), zeile('steht.example', true)];

  await zeichnen([ADRESSE_AL_H, steht], eigene);
  const belegBeiNeu = belegSichtbar('neu.example');
  const belegBeiSteht = belegSichtbar('steht.example');
  const wartendVorher = satzZu('wartet.example');
  const stehendSatz = satzZu('steht.example');
  const alHDaneben = (document.getElementById(HOST_ID)?.textContent ?? '').includes(`aregoland.eu/${AL_H}`);

  // Und jetzt dieselbe Adresse, nur ausgeliefert.
  const wartetLive: HausAdresse = { slug: 'wartet.example', art: 'domain', laeuftBis: '2027-08-27T00:00:00.000Z' };
  await zeichnen([ADRESSE_AL_H, steht, wartetLive], eigene);
  const wartendNachher = satzZu('wartet.example');

  // Und derselbe Ausgangsstand mit RUHENDEM Auftritt. Das ist der Anker gegen
  // ein Vertauschen der beiden Zustände: eine wartende Adresse hängt an der
  // Ruhe (sie kommt nicht ins Netz, solange der Auftritt ruht — **P14**), eine
  // stehende nicht. Wer die beiden Sätze vertauscht, vertauscht damit auch,
  // welcher von der Ruhe abhängt.
  await zeichnen([ADRESSE_AL_H, steht], eigene, true);
  const wartendBeiRuhe = satzZu('wartet.example');
  const stehendBeiRuhe = satzZu('steht.example');

  return {
    belegBeiNeu, belegBeiSteht, wartendVorher, wartendNachher, stehendSatz,
    wartendBeiRuhe, stehendBeiRuhe, alHDaneben,
  };
}

/** Alles zurück — Wirt, Wurzel, `fetch` und das Testkonto. */
export async function aufraeumen(): Promise<void> {
  await abraeumen();
  if (echterFetch) { window.fetch = echterFetch; echterFetch = null; }
  localStorage.removeItem('aregoland_identity');
}
